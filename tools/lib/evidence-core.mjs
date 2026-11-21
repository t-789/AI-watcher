// 冻结 2026-11-21 现场材料与 A/B 回放共用的纯函数与常量（无网络、无 key、不读系统时钟）。
// 现场读取与落盘在 tools/freeze-evidence.mjs；逐例回放在 tools/eval-evidence.mjs。
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync } from "node:fs";

// ---- 目标用例（docs/PLAN-VERIFY-EVIDENCE-2026-11-21.md 的验收表） ----
// claim_text 是库里 verifications.claim_text 的原文，用于精确定位现场记录。
export const TARGET_CASES = [
  {
    id: "pop-2024-954w",
    category: "population_2024_954w",
    label: "人口 954万 / 6.77‰",
    claim_text: "全年新出生人口是954万 比上一年增加了52万 人口出生率是6.77‰",
    expected: {
      verdict_after_fix: "undetermined",
      reason_after_fix: "single_source",
      forbidden_verdicts: ["consistent", "contradicted", "partially_off"],
      sources: { s1: "support" },
      statement: "搜狐摘要含「我国」「954万人」「6.77‰」「52万人」→ 该来源不再 subject_mismatch，可记支持；整句只有这一条独立支持，仍是 single_source（单一来源支持·待补证）。",
    },
  },
  {
    id: "chang-e-6-return",
    category: "chang_e_6_return",
    label: "嫦娥六号 采样返回",
    claim_text: "中国月球探测器在返回地球的途中 在月球采集土壤和岩石样本后 这将使中国成为第一个从月球背面返回样本的国家",
    expected: {
      verdict_after_fix: "undetermined",
      forbidden_verdicts: ["consistent"],
      sources: { s1: "not_subject_mismatch", s2: "not_subject_mismatch" },
      statement: "subject=嫦娥六号 的来源不再 subject_mismatch（中国嫦娥6号 与 嫦娥六号 同一任务）；但整句含两件事，着陆报道只覆盖「第一个」→ 整句仍不得 consistent。",
    },
  },
  {
    id: "ebike-11-01",
    category: "ebike_11_01",
    label: "电动自行车 一车一电 一充一码",
    claim_text: "11月1日以后生产的电动自行车 将会实行一车一电 一充一码绑定",
    expected: {
      verdict_after_fix: "undetermined",
      forbidden_verdicts: ["consistent", "contradicted"],
      sources: { s1: "not_subject_mismatch" },
      clauses: [
        { clause: "一充一码", status: "matched", note: "来源写「一车一池一充一码」" },
        { clause: "一车一电", status: "suspected_transcription_diff", note: "来源写「一车一池」" },
        { clause: "11月1日", status: "pending", note: "生效日与生产日期不是同一件事" },
      ],
      statement: "subject=电动自行车CCC认证新规 不再直接拒绝，条款逐项核对：一充一码 matched；一车一电 vs 来源一车一池 记疑似转写差异；11月1日（生效日 vs 生产日期）待确认 → 不得整句 support。",
    },
  },
  {
    id: "py36-fstring",
    category: "python_3_6_fstring",
    label: "Python 3.6 f-string",
    claim_text: "它是Python在3.6版本中新增的一种 字符串格式化方法",
    expected: {
      verdict_after_fix: "undetermined",
      reason_after_fix: "single_source",
      forbidden_verdicts: ["consistent", "contradicted", "partially_off"],
      sources: { s1: "support" },
      statement: "腾讯摘要逐字含「它是python在3.6版本中新增的一种字符串格式化方法」→ support；整句 single_source。",
    },
  },
  {
    id: "py312-fstring-ext",
    category: "python_3_12_fstring_ext",
    label: "Python 3.12 f-string 扩展",
    claim_text: "python3.12的新特性之一 就是扩展了f string的语法",
    expected: {
      verdict_after_fix: "undetermined",
      forbidden_verdicts: ["consistent", "contradicted", "partially_off"],
      sources: { s1: "not_support" },
      statement: "腾讯 3.6 摘要只能是「题目相关，缺少对应证据」，不得 support/contradict。",
    },
  },
  {
    id: "korea-2024-births",
    category: "korea_2024_births",
    label: "韩国 2024 新生儿 24.2万",
    claim_text: "根据行国行政安全部发布的数据 2024年新生儿人数是24.2万 比前一年增长了3.1%",
    expected: {
      verdict_after_fix: "undetermined",
      reason_after_fix: "single_source",
      forbidden_verdicts: ["consistent", "contradicted", "partially_off"],
      sources: { s1: "unchanged", s2: "support" },
      statement: "回归对照：support 一条 + 其余无关，判定不变。",
    },
  },
];

// 第 7 类：安静默认对照。库里没有可冻结的记录，按要求记为缺失，不合成。
export const QUIET_DEFAULT = {
  id: "quiet-default",
  category: "quiet_default",
  label: "安静默认对照（门控 not_applicable / gate_override）",
  status: "missing_not_synthesised",
  requirement: "至少 2 条安静默认对照：门控 not_applicable（娱乐/vlog/观点）或 gate_override 记录。",
  reason: "门控结论不落库：verifications 只存通过门控的断言；43 条 verify_round 的 status 只有 done 与 no_claims；items 未保存门控判定。库里仅有的痕迹是 2 条 gate_override=true 的结论（同一条「11.16全网炸锅…」的两条断言，现已无法得知当时的门控状态与原因），它们不是「静默跳过」的对照。按要求记为缺失，未合成。",
};

export const EXPECTED_CATEGORIES = TARGET_CASES.map((entry) => entry.category);

export function targetOf(category) {
  return TARGET_CASES.find((entry) => entry.category === category) ?? null;
}

// ---- 旧版代码树：回放 A 阶段与冻结 join 键都要用「当时的代码」，不是工作区 ----
// 用 git archive 取出 ref（默认 HEAD）到临时目录；不改动 .git，不依赖工作区是否干净。
export function prepareCodeTree({ root, ref = "HEAD", dir }) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  let archive;
  try {
    archive = execFileSync("git", ["-C", root, "archive", ref], { maxBuffer: 256 * 1024 * 1024 });
  } catch (error) {
    throw new Error("取不到旧版代码树（git archive " + ref + "）：" + String(error.message ?? error).split("\n")[0]);
  }
  execFileSync("tar", ["-x", "-C", dir], { input: archive });
  return { dir, method: "git archive " + ref + " 到临时目录", ref };
}

// ---- 基础工具 ----
export function normaliseSpace(value) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

export function readJsonl(path) {
  return String(readFileSync(path, "utf8")).split("\n").filter((line) => line.trim()).map((line, index) => {
    try {
      return JSON.parse(line);
    } catch {
      throw new Error(path + ":" + (index + 1) + " 不是合法 JSON");
    }
  });
}

export function writeJsonl(rows) {
  return rows.map((row) => JSON.stringify(row)).join("\n") + "\n";
}

// anchorsOf 照抄 src/server/verifier.js:68-90（该函数未导出）。抄写正确与否由「键能命中 ai-cache」自证：
// 少抄或多抄一项，stanceCacheKey 的 sha1 就对不上，join 会整体落空。
export function anchorsOf(claim, hardAnchorKinds) {
  const out = [];
  const seen = new Set();
  const push = (kind, quote, extra = {}) => {
    const text = typeof quote === "string" ? quote.trim() : "";
    if (!text || seen.has(text)) return;
    seen.add(text);
    out.push({ kind, quote: text, ...extra });
  };
  if (claim?.context?.entity) push("entity", claim.context.entity);
  for (const qualifier of Array.isArray(claim?.context?.qualifiers) ? claim.context.qualifiers : []) {
    const text = typeof qualifier === "string" ? qualifier.trim() : "";
    if (!text) continue;
    push(/^(?:19|20)\d{2}$/.test(text) ? "year" : "condition", text);
  }
  for (const anchor of Array.isArray(claim?.plan?.anchors) ? claim.plan.anchors : []) {
    if (hardAnchorKinds.includes(anchor?.kind) && anchor.quote) {
      push(anchor.kind, anchor.quote, { from: anchor.from ?? null, t: Number.isFinite(anchor.t) ? anchor.t : null });
    }
  }
  return out;
}

// ---- 引文重建：只在「模型原文未落库」时使用，规则确定性、不按用例调参 ----
const SENTENCE_BREAK = /[。！？；!?;\n]/;

// 包含全部 needles 的最短逐字窗口（起止都落在 hay 的字符边界上）。
export function verbatimWindow(hay, needles) {
  const spans = [];
  for (const needle of needles) {
    const starts = [];
    let from = 0;
    while (from <= hay.length - needle.length) {
      const at = hay.indexOf(needle, from);
      if (at < 0) break;
      starts.push(at);
      from = at + 1;
    }
    if (!starts.length) return null;
    spans.push({ length: needle.length, starts });
  }
  if (!spans.length) return null;
  let best = null;
  const starts = [...new Set(spans.flatMap((span) => span.starts))].sort((a, b) => a - b);
  for (const start of starts) {
    let end = -1;
    for (const span of spans) {
      const covering = span.starts.find((at) => at + span.length > start);
      if (covering === undefined) { end = -1; break; }
      end = Math.max(end, covering + span.length);
    }
    if (end < 0) continue;
    if (!best || end - start < best.end - best.start) best = { start, end };
  }
  return best;
}

function sentenceBounds(text, start, end) {
  let left = 0;
  for (let i = start - 1; i >= 0; i -= 1) {
    if (SENTENCE_BREAK.test(text[i])) { left = i + 1; break; }
  }
  let right = text.length;
  for (let i = end; i < text.length; i += 1) {
    if (SENTENCE_BREAK.test(text[i])) { right = i + 1; break; }
  }
  return { start: left, end: right };
}

// 引文重建：snippet（无则 title）中同时包含 subject 与已记录 matched 条件的最短逐字窗口，再扩到句末标点。
// 返回 { quote, field } 或 null（覆盖不到就不补编）。
export function reconstructQuote({ subject, matched = [], source = {} }) {
  const needles = [normaliseSpace(subject), ...matched.map((entry) => normaliseSpace(entry))].filter((text) => text.length >= 2);
  if (!needles.length) return null;
  for (const field of ["snippet", "title"]) {
    const hay = normaliseSpace(source[field]);
    if (!hay) continue;
    const window = verbatimWindow(hay, needles);
    if (!window) continue;
    const bounds = sentenceBounds(hay, window.start, window.end);
    return { quote: hay.slice(bounds.start, bounds.end), field };
  }
  return null;
}

// 回放输入：把现场记录与被校验后的立场还原成「模型输出」形状（validateStances 的入参）。
// 被降级来源的 quote 在落库与缓存里都是 null，只能按 recorded.subject 与来源原文重建逐字引文。
export function buildReplayInput({ claim, anchors, judged, recordedSources = [], cachedStances = [] }) {
  const notes = [];
  const stances = judged.map((source) => {
    const recorded = recordedSources.find((entry) => entry.source_id === source.source_id) ?? {};
    const cached = cachedStances.find((entry) => entry.source_id === source.source_id) ?? {};
    const downgraded = Boolean(recorded.downgraded || cached.downgraded);
    if (downgraded) {
      const rebuilt = reconstructQuote({ subject: recorded.subject ?? cached.subject ?? "", matched: recorded.scope?.matched ?? cached.scope?.matched ?? [], source });
      notes.push({
        source_id: source.source_id,
        stance_origin: "reconstructed_support_side",
        quote_origin: rebuilt ? rebuilt.field : "none",
        recorded_downgraded: recorded.downgraded ?? cached.downgraded ?? null,
      });
      return { source_id: source.source_id, stance: "support", quote: rebuilt?.quote ?? null, subject: recorded.subject ?? cached.subject ?? null, diff: null };
    }
    const stance = cached.stance === "support" || cached.stance === "contradict" ? cached.stance : "irrelevant";
    notes.push({
      source_id: source.source_id,
      stance_origin: "recorded_validated",
      quote_origin: cached.quote ? "recorded_validated" : "none",
      recorded_downgraded: null,
    });
    return { source_id: source.source_id, stance, quote: cached.quote ?? null, subject: cached.subject ?? null, diff: cached.diff ?? null };
  });
  return {
    reconstruction: true,
    anchors,
    sources: judged.map((entry) => ({
      source_id: entry.source_id,
      title: entry.title,
      url: entry.url,
      snippet: entry.snippet ?? "",
      site: entry.site ?? null,
      published_at: entry.published_at ?? null,
      tier: entry.tier ?? null,
    })),
    stances,
    notes,
    rules: {
      stance: "记录里有 downgraded 的来源：模型原文 stance 未落库，按 support 侧回放（档位只看是否被降级）。",
      quote: "记录里有 downgraded 的来源：取来源 snippet（无则 title）中同时包含 recorded.subject 与 recorded.scope.matched 的最短逐字窗口，再扩到最近句末标点；不做人工挑选。",
      caveat: "原始模型引文未落库；replay_input 是按已记录的 subject/立场与来源原文重建的逐字引文，重建不等于原始模型输出。",
    },
  };
}

// ---- fixture 校验（--check 用：不联网、不需要 key） ----
export function casesOf(rows) {
  return rows.filter((row) => row?.kind !== "coverage_note");
}

export function coverageNotes(rows) {
  return rows.filter((row) => row?.kind === "coverage_note");
}

function keysDeep(value, found = new Set()) {
  if (Array.isArray(value)) {
    for (const entry of value) keysDeep(entry, found);
  } else if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      found.add(key);
      keysDeep(entry, found);
    }
  }
  return found;
}

const PRIVATE_KEYS = ["content_id", "session", "session_id", "checked_at", "account"];

export function validateFixture(rows, options = {}) {
  if (!Array.isArray(rows) || !rows.length) throw new Error("fixture 为空");
  const cases = casesOf(rows);
  const notes = coverageNotes(rows);
  const ids = new Set();
  const seenCategories = new Set();
  for (const row of cases) {
    const fail = (why) => { throw new Error((row.case_id ?? row.id ?? "未命名用例") + "：" + why); };
    if (typeof row.case_id !== "string" || !row.case_id.trim()) fail("缺 case_id");
    if (ids.has(row.case_id)) fail("case_id 重复");
    ids.add(row.case_id);
    const target = targetOf(row.category);
    if (!target) fail("category 不在目标用例表：" + String(row.category));
    seenCategories.add(row.category);
    if (typeof row.origin !== "string" || !row.origin.trim()) fail("缺 origin");
    const recorded = row.recorded ?? {};
    if (typeof recorded.claim?.text !== "string" || !recorded.claim.text.trim()) fail("缺 recorded.claim.text");
    if (typeof recorded.verdict !== "string" || !recorded.verdict.trim()) fail("缺 recorded.verdict");
    if (!Array.isArray(recorded.sources)) fail("缺 recorded.sources");
    for (const source of recorded.sources) {
      if (typeof source.source_id !== "string" || typeof source.title !== "string" || typeof source.url !== "string") fail("recorded.sources 缺 source_id/title/url");
    }
    const replay = row.replay_input ?? {};
    if (replay.reconstruction !== true) fail("replay_input.reconstruction 必须为 true（重建输入要标记）");
    if (!Array.isArray(replay.anchors)) fail("缺 replay_input.anchors");
    if (!Array.isArray(replay.sources) || !replay.sources.length) fail("缺 replay_input.sources");
    if (!Array.isArray(replay.stances) || replay.stances.length !== replay.sources.length) fail("replay_input.stances 与 sources 数量不一致");
    const byId = new Map(replay.sources.map((source) => [source.source_id, source]));
    for (const stance of replay.stances) {
      const source = byId.get(stance.source_id);
      if (!source) fail("stances 引用了不存在的 source_id：" + String(stance.source_id));
      if (!["support", "contradict", "irrelevant"].includes(stance.stance)) fail("stance 非法：" + String(stance.stance));
      if (stance.quote === null || stance.quote === undefined) continue;
      const hay = [normaliseSpace(source.title), normaliseSpace(source.snippet)].join(" ");
      if (!hay.includes(stance.quote)) fail("引文不是来源标题/摘要的逐字子串：" + stance.source_id);
    }
    if (!row.expected || !Array.isArray(row.expected.forbidden_verdicts)) fail("缺 expected.forbidden_verdicts");
    if (options.shareable) {
      const keys = keysDeep(row);
      const bad = PRIVATE_KEYS.filter((key) => keys.has(key));
      if (bad.length) fail("可分享版本含用户侧字段：" + bad.join(","));
    }
  }
  for (const category of EXPECTED_CATEGORIES) {
    if (!seenCategories.has(category)) throw new Error("缺目标用例：" + category);
  }
  const quiet = notes.flatMap((note) => Array.isArray(note.missing_categories) ? note.missing_categories : []).find((entry) => entry?.id === QUIET_DEFAULT.id);
  if (!quiet) throw new Error("缺「安静默认对照」的缺失说明（覆盖说明 missing_categories 里的 " + QUIET_DEFAULT.id + "）");
  if (quiet.status !== "missing_not_synthesised") throw new Error("安静默认对照必须标为 missing_not_synthesised，不得合成");
  return { cases, coverage: notes, quiet };
}

// ---- A/B 对照：把某个阶段的逐来源判定整理成可比对的形状 ----
export const COMPARED_FIELDS = ["stance", "downgraded", "subject", "basis", "diff", "scope"];

export function fieldValue(entry, field) {
  if (!entry) return null;
  if (field === "scope") return JSON.stringify(entry.scope ?? null);
  return entry[field] ?? null;
}

export function sourceDiff(before, after) {
  const out = [];
  for (const field of COMPARED_FIELDS) {
    const a = fieldValue(before, field);
    const b = fieldValue(after, field);
    if (a !== b) out.push({ field, field_recorded: a, stage: b });
  }
  return out;
}
