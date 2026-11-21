// 把 2026-11-21 人工核验的现场材料冻成可复现的回归用例（不进版本控制的部分 + 可分享版本）。
// 只读现场库（先复制到临时目录再只读打开）；不联网、不需要 key、不读用户 data/。
// 用法：node tools/freeze-evidence.mjs [--from <dataDir>] [--out-ignore <dir>] [--out-fixture <dir>] [--worksheet <path>]
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { TARGET_CASES, QUIET_DEFAULT, anchorsOf, buildReplayInput, prepareCodeTree, readJsonl, writeJsonl } from "./lib/evidence-core.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const allowed = new Set(["--from", "--out-ignore", "--out-fixture", "--worksheet", "--code-ref"]);
const options = {};
for (let i = 0; i < args.length; i += 1) {
  const key = args[i];
  if (!allowed.has(key)) throw new Error("未知参数：" + key);
  const value = args[i + 1];
  if (!value || value.startsWith("--")) throw new Error(key + " 缺值");
  options[key] = value;
  i += 1;
}

const fromDir = resolve(root, options["--from"] ?? "ignore/temp/e2e-manual-MqGrnv/data");
const outIgnore = resolve(root, options["--out-ignore"] ?? "ignore/baseline-2026-11-21");
const outFixture = resolve(root, options["--out-fixture"] ?? "fixtures/verify-eval/evidence-2026-11-21");
const worksheetPath = resolve(root, options["--worksheet"] ?? "docs/ANNOTATION-WORKSHEET-2026-11-21.md");
const origin = "field-2026-11-21";

// 现场库与两份缓存（博查检索缓存、模型缓存）
const sourceDb = join(fromDir, "aiwatcher.db");
const sourceSearch = join(fromDir, "search-cache-bocha.jsonl");
const sourceAi = join(fromDir, "ai-cache.jsonl");
for (const path of [sourceDb, sourceSearch, sourceAi]) {
  if (!existsSync(path)) throw new Error("现场材料缺失：" + path);
}

// 只读副本：不动原件（含 -wal）。
const scratch = mkdtempSync(join(tmpdir(), "aw-freeze-"));
copyFileSync(sourceDb, join(scratch, "aiwatcher.db"));
for (const suffix of ["-wal", "-shm"]) {
  if (existsSync(sourceDb + suffix)) copyFileSync(sourceDb + suffix, join(scratch, "aiwatcher.db" + suffix));
}
const db = new DatabaseSync(join(scratch, "aiwatcher.db"), { readOnly: true });
const rowSql = "select rowid, content_id, claim_text, claim_kind, claim_t, verdict, reason, result, thresholds_used, checked_at, model, search_provider from verifications";
const verifications = db.prepare(rowSql).all();
const items = new Map(db.prepare("select content_id, title from items").all().map((item) => [item.content_id, item.title]));
const roundStatuses = {};
for (const record of db.prepare("select payload from debug_records where kind = 'verify_round'").all()) {
  const payload = JSON.parse(record.payload ?? "{}");
  const status = String(payload.status ?? "unknown");
  roundStatuses[status] = (roundStatuses[status] ?? 0) + 1;
}
db.close();

const searchEntries = readJsonl(sourceSearch);
const aiEntries = readJsonl(sourceAi);
const aiByKey = new Map(aiEntries.map((entry) => [entry.k, entry]));

// join 必须用「当时的代码」算键：ai.js 的 STANCE_PROMPT_VERSION 已经会随修复上调（HEAD=v11，工作区已 v12），
// 用工作区算键会整体落空。所以取 --code-ref（默认 HEAD）对应的代码树，复用它的 selectForJudgement 与
// stanceCacheKey，保证「URL 集合 + 缓存键」与 11/21 现场同源。
const codeTree = prepareCodeTree({ root, ref: options["--code-ref"] ?? "HEAD", dir: join(tmpdir(), "aw-freeze-code") });
const sourcesMod = await import(join(codeTree.dir, "src/core/sources.js"));
const aiMod = await import(join(codeTree.dir, "src/server/ai.js"));
const planMod = await import(join(codeTree.dir, "src/core/verify-plan.js"));
const HARD_ANCHOR_KINDS = planMod.HARD_ANCHOR_KINDS;

const sameList = (a, b) => a.length === b.length && a.every((entry, index) => entry === b[index]);

function joinCase(row) {
  const result = JSON.parse(row.result ?? "{}");
  const claim = result.claim ?? {};
  const anchors = anchorsOf(claim, HARD_ANCHOR_KINDS);
  const storedUrls = (result.sources ?? []).map((source) => source.url).filter(Boolean).sort();
  const candidates = [];
  for (const entry of searchEntries) {
    const judged = sourcesMod.selectForJudgement(entry.results, claim).judged;
    const urls = judged.map((source) => source.url).sort();
    if (sameList(urls, storedUrls)) candidates.push({ entry, judged, key: aiMod.stanceCacheKey(claim, judged, anchors) });
  }
  for (const candidate of candidates) {
    const cache = aiByKey.get(candidate.key);
    if (cache && Array.isArray(cache.v?.stances)) {
      return {
        joined: true,
        claim,
        anchors,
        judged: candidate.judged,
        search_at: candidate.entry.at ?? null,
        cache_key: candidate.key,
        cache,
        url_match_candidates: candidates.length,
      };
    }
  }
  return {
    joined: false,
    claim,
    anchors,
    judged: candidates[0]?.judged ?? [],
    url_match_candidates: candidates.length,
    keys: candidates.map((candidate) => candidate.key),
    reason: candidates.length ? "键未命中 ai-cache（重建的 anchors/选源与当时不一致）" : "检索缓存里没有 URL 集合一致的 results",
  };
}

const cases = [];
const misses = [];
for (const [index, target] of TARGET_CASES.entries()) {
  const row = verifications.find((entry) => entry.claim_text === target.claim_text);
  if (!row) throw new Error("现场库里没有这条断言：" + target.claim_text);
  const result = JSON.parse(row.result ?? "{}");
  const joined = joinCase(row);
  const recordedSources = Array.isArray(result.sources) ? result.sources : [];
  const cachedStances = joined.cache?.v?.stances ?? [];
  const replay = buildReplayInput({ claim: result.claim, anchors: joined.anchors, judged: joined.judged, recordedSources, cachedStances });
  if (!joined.joined) misses.push({ case_id: target.id, reason: joined.reason, url_match_candidates: joined.url_match_candidates });
  cases.push({
    case_id: target.id,
    category: target.category,
    label: target.label,
    origin,
    origin_index: index,
    expected: target.expected,
    recorded: {
      content_id: row.content_id,
      content_title: items.get(row.content_id) ?? null,
      claim: result.claim ?? null,
      verdict: row.verdict,
      reason: row.reason ?? null,
      detail: result.detail ?? null,
      counts: result.counts ?? null,
      checked_at: row.checked_at,
      checked_date: new Date(row.checked_at).toISOString().slice(0, 10),
      model: row.model ?? null,
      search_provider: row.search_provider ?? null,
      source_policy_version: result.source_policy_version ?? null,
      gate_override: result.gate_override === true,
      thresholds_used: result.thresholds_used ?? null,
      sources: recordedSources,
      related: Array.isArray(result.related) ? result.related : [],
      rendered_text: result.text ?? null,
    },
    join: {
      status: joined.joined ? "hit" : "miss",
      method: "selectForJudgement(results, result.claim) 的 URL 集合匹配 + stanceCacheKey(claim, judged, anchorsOf(claim))",
      anchors: joined.anchors,
      cache_key: joined.cache_key ?? null,
      search_cache_at: joined.search_at ?? null,
      ai_cache_at: joined.cache?.at ?? null,
      ai_cache_model: joined.cache?.model ?? null,
      url_match_candidates: joined.url_match_candidates,
      ...(joined.joined ? {} : { reason: joined.reason }),
    },
    recorded_conclusions: cachedStances,
    replay_input: replay,
  });
}

// ---- 可分享版本：删 content_id、毫秒时间戳与渲染文案，只留公开材料 ----
function shareableCase(entry) {
  const recorded = entry.recorded;
  return {
    case_id: entry.case_id,
    category: entry.category,
    label: entry.label,
    origin: entry.origin,
    origin_index: entry.origin_index,
    expected: entry.expected,
    recorded: {
      content_title: recorded.content_title,
      claim: recorded.claim,
      verdict: recorded.verdict,
      reason: recorded.reason,
      detail: recorded.detail,
      counts: recorded.counts,
      checked_date: recorded.checked_date,
      model: recorded.model,
      search_provider: recorded.search_provider,
      source_policy_version: recorded.source_policy_version,
      gate_override: recorded.gate_override,
      thresholds_used: recorded.thresholds_used,
      sources: recorded.sources,
      related: recorded.related,
    },
    join: {
      status: entry.join.status,
      method: entry.join.method,
      url_match_candidates: entry.join.url_match_candidates,
    },
    recorded_conclusions: entry.recorded_conclusions,
    replay_input: entry.replay_input,
  };
}

const coverageNote = {
  kind: "coverage_note",
  origin,
  missing_categories: [{
    id: QUIET_DEFAULT.id,
    category: QUIET_DEFAULT.category,
    label: QUIET_DEFAULT.label,
    requirement: QUIET_DEFAULT.requirement,
    status: QUIET_DEFAULT.status,
    reason: QUIET_DEFAULT.reason,
  }],
};

const ignoreRows = cases;
const fixtureRows = [...cases.map(shareableCase), coverageNote];

function stub(value, fallback) {
  return value === null || value === undefined || value === "" ? fallback : String(value);
}

function joinTable(rows) {
  const out = ["| 用例 | join | 检索缓存命中 | 键命中 ai-cache | URL 集合一致的候选数 |", "| --- | --- | --- | --- | ---: |"];
  for (const entry of rows) {
    out.push("| " + entry.case_id + " | " + entry.join.status + " | " + (entry.join.search_cache_at ? "是" : "否") + " | " + (entry.join.ai_cache_at ? "是" : "否") + " | " + entry.join.url_match_candidates + " |");
  }
  return out.join("\n");
}

function recordedConclusionTable(entry) {
  const out = ["| 来源 | 站点 | 档位 | 校验后 stance | 降级码 | subject |", "| --- | --- | ---: | --- | --- | --- |"];
  for (const source of entry.recorded.sources) {
    out.push("| " + source.source_id + " | " + stub(source.site, "-") + " | " + stub(source.tier, "-") + " | " + stub(source.stance, "-") + " | " + stub(source.downgraded, "-") + " | " + stub(source.subject, "-") + " |");
  }
  return out.join("\n");
}

const rulesLines = Object.entries(cases[0].replay_input.rules).map((entry) => "- " + entry[0] + "：" + entry[1]);

// ---- README（现场版） ----
const readmeIgnore = [];
readmeIgnore.push("# 2026-11-21 现场核验基线（本地留存，不进版本控制）");
readmeIgnore.push("");
readmeIgnore.push("由 node tools/freeze-evidence.mjs 生成，输入是 " + fromDir + "。本目录含用户侧标识（content_id、视频标题、播放时间点），只留在 ignore/ 下；可分享的等价材料在 fixtures/verify-eval/evidence-2026-11-21/。");
readmeIgnore.push("");
readmeIgnore.push("## 覆盖");
readmeIgnore.push("");
readmeIgnore.push("目标 6 类断言各 1 条（共 " + cases.length + " 例）。第 7 类「安静默认对照」缺失，未合成：");
readmeIgnore.push("");
readmeIgnore.push("- " + QUIET_DEFAULT.reason);
readmeIgnore.push("- 现场 verify_round 状态分布：" + JSON.stringify(roundStatuses));
readmeIgnore.push("");
readmeIgnore.push("## join（现场记录的接回）");
readmeIgnore.push("");
readmeIgnore.push("做法：对每条 verification 遍历检索缓存的每条 results，用 src/core/sources.js 的 selectForJudgement(results, result.claim) 重建要送判的来源；URL 集合与 result.sources 一致即认定是当时那批；再用 src/server/ai.js 的 stanceCacheKey(claim, judged, anchors) 去 ai-cache 找条目。anchors 按 src/server/verifier.js:68-90 的 anchorsOf 照抄，claim 用 result.claim 复原；键能命中即证明抄写与复原正确。");
readmeIgnore.push("");
readmeIgnore.push(joinTable(cases));
readmeIgnore.push("");
readmeIgnore.push("算键必须用当时的代码：ai.js 的 STANCE_PROMPT_VERSION 会随修复上调，工作区已经是 v12，用工作区算键会整体落空（首版实测 0/6）。本工具默认取 --code-ref HEAD 的代码树（git archive，不动 .git）。");
readmeIgnore.push("");
readmeIgnore.push("重要限制：ai-cache 里 v.stances 存的是 src/server/ai.js:516-519 写入的校验后立场，不是模型原始输出。被降级来源的 quote 是 null，原始引文找不回来（落库与缓存里都没有）。");
readmeIgnore.push("");
for (const entry of cases) {
  readmeIgnore.push("## " + entry.case_id + " · " + entry.label);
  readmeIgnore.push("");
  readmeIgnore.push("- 断言原句：" + entry.recorded.claim.text);
  readmeIgnore.push("- 现场检索查询：" + stub(entry.recorded.claim?.query, "-"));
  readmeIgnore.push("- 现场档位：" + entry.recorded.verdict + " / " + stub(entry.recorded.reason, "-") + "（checked_at " + entry.recorded.checked_at + "）");
  readmeIgnore.push("- 视频：" + stub(entry.recorded.content_title, "-") + "（content_id " + entry.recorded.content_id + "）");
  readmeIgnore.push("");
  readmeIgnore.push(recordedConclusionTable(entry));
  readmeIgnore.push("");
  readmeIgnore.push("replay_input 重建：" + entry.replay_input.notes.map((note) => note.source_id + "=" + note.stance_origin + "/" + note.quote_origin).join("，"));
  readmeIgnore.push("");
}
readmeIgnore.push("## 重建规则（reconstruction）");
readmeIgnore.push("");
for (const line of rulesLines) readmeIgnore.push(line);
readmeIgnore.push("");
readmeIgnore.push("## 复现");
readmeIgnore.push("");
readmeIgnore.push("    node tools/freeze-evidence.mjs");
readmeIgnore.push("    node tools/eval-evidence.mjs --check");
readmeIgnore.push("    node tools/eval-evidence.mjs --stage A");
readmeIgnore.push("    node tools/eval-evidence.mjs --stage B");
readmeIgnore.push("");

// ---- 标注工作表 ----
const worksheet = [];
worksheet.push("# 2026-11-21 核验证据 · 第二标注者工作表");
worksheet.push("");
worksheet.push("用途：让第二位标注者在不看系统判定的前提下独立回答「这句在核对什么」「哪条来源能支持哪几个子句」。由 node tools/freeze-evidence.mjs 生成，对应 fixtures/verify-eval/evidence-2026-11-21/cases.jsonl。");
worksheet.push("");
worksheet.push("标注时不要看系统输出：本表不提供系统的 stance、降级码与最终档位；标注完成后再与别处的系统结论对照。");
worksheet.push("");
worksheet.push("填写方法：每条来源填三列——「对象是否同一」写这条来源讲的对象与断言对象是不是同一个；「引文能支持哪几个子句」只写能在摘要里逐字指出依据的子句，没有就写「不支持」；「建议判定」在 支持这句 / 与这句有出入 / 题目相关，缺少对应证据 / 对象或条件对不上 里选一个。最后在「分歧」列写你与系统结论不一致的理由，留空表示无异议。");
worksheet.push("");
worksheet.push("来源摘要为当时交给模型的原文（检索服务返回的截断摘要，未改写）。");
worksheet.push("");
for (const [index, entry] of cases.entries()) {
  const claim = entry.recorded.claim ?? {};
  worksheet.push("## " + (index + 1) + ". " + entry.label + "（case_id " + entry.case_id + "）");
  worksheet.push("");
  worksheet.push("断言原句：" + claim.text);
  worksheet.push("");
  const lines = Array.isArray(claim.context?.lines) ? claim.context.lines : [];
  worksheet.push("邻近字幕（视频时间 → 句）：");
  worksheet.push("");
  for (const line of lines) worksheet.push("- " + line.t + "s " + line.text);
  worksheet.push("");
  worksheet.push("该句在核对的对象：" + stub(claim.context?.entity, "（未给出对象）"));
  worksheet.push("");
  const qualifiers = Array.isArray(claim.context?.qualifiers) ? claim.context.qualifiers : [];
  worksheet.push("适用的条件（年份/地域/指标/数值/单位）：" + (qualifiers.length ? qualifiers.join("；") : "（未给出条件）"));
  worksheet.push("");
  worksheet.push("系统当时的检索查询（只供理解取材，不是判定）：" + stub(claim.query, "-"));
  worksheet.push("");
  worksheet.push("### 来源原文");
  worksheet.push("");
  for (const source of entry.replay_input.sources) {
    worksheet.push("来源 " + source.source_id + "｜" + stub(source.site, "-") + "｜" + source.title + "｜" + stub(source.published_at, "-"));
    worksheet.push("");
    worksheet.push("URL：" + source.url);
    worksheet.push("");
    worksheet.push("摘要原文：");
    worksheet.push("");
    worksheet.push("> " + (source.snippet || "（无摘要）").replace(/\s+/g, " "));
    worksheet.push("");
  }
  worksheet.push("### 标注表");
  worksheet.push("");
  worksheet.push("| 来源 | 对象是否同一 | 引文能支持哪几个子句 | 建议判定 | 分歧 |");
  worksheet.push("| --- | --- | --- | --- | --- |");
  for (const source of entry.replay_input.sources) worksheet.push("| " + source.source_id + " |  |  |  |  |");
  worksheet.push("");
  worksheet.push("整句建议判定（四档）：____________　理由：____________________________________");
  worksheet.push("");
}
worksheet.push("## 汇总");
worksheet.push("");
worksheet.push("| 用例 | 我的整句判定 | 与系统判定的分歧 | 备注 |");
worksheet.push("| --- | --- | --- | --- |");
for (const entry of cases) worksheet.push("| " + entry.case_id + " |  |  |  |");
worksheet.push("");
worksheet.push("标注者：____________　日期：____________");
worksheet.push("");

// ---- 写盘 ----
mkdirSync(outIgnore, { recursive: true });
mkdirSync(outFixture, { recursive: true });
mkdirSync(dirname(worksheetPath), { recursive: true });
const outputs = [
  [join(outIgnore, "cases.jsonl"), writeJsonl(ignoreRows)],
  [join(outIgnore, "README.md"), readmeIgnore.join("\n")],
  [join(outFixture, "cases.jsonl"), writeJsonl(fixtureRows)],
  [worksheetPath, worksheet.join("\n")],
];
for (const [path, text] of outputs) writeFileSync(path, text);

console.log("冻结完成：" + cases.length + " 例（join 命中 " + (cases.length - misses.length) + "/" + cases.length + "），安静默认对照：" + QUIET_DEFAULT.status);
for (const entry of cases) {
  const note = entry.join.status === "hit" ? "hit" : "MISS " + (entry.join.reason ?? "");
  const origins = entry.replay_input.notes.map((item) => item.source_id + ":" + item.quote_origin).join(" ");
  console.log("  " + entry.case_id.padEnd(20) + " " + entry.recorded.verdict + "/" + stub(entry.recorded.reason, "-") + "  join=" + note + "  引文 " + origins);
}
for (const miss of misses) console.log("  未接回：" + miss.case_id + " 原因=" + miss.reason + " 候选=" + miss.url_match_candidates);
for (const [path, text] of outputs) console.log("  写入 " + path.slice(root.length + 1) + "  " + Buffer.byteLength(text) + " 字节");