// 校验 fixtures/verify-eval/authored-bocha-v1 的数据契约：跨度回指、跨引用、快照哈希、覆盖矩阵。
// 默认不联网；--sources 额外抓取 facts 的出处页面复核逐字引文（免费，不调博查）。
// 交付契约见同目录 README.md，样本计划见 docs/PLAN-FACT-TEST-DATASET.md。
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { cleanQuery } from "../src/server/search.js";
import { htmlToParagraphs } from "../src/core/page-text.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
// 位置参数：跳过所有「选项名 + 它的取值」；--dir 的取值优先
const OPTION_WITH_VALUE = new Set(["--dir", "--a", "--b", "--out", "--report", "--phase", "--batch", "--cases", "--purpose", "--only", "--cap", "--claim-source"]);
const positional = [];
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i];
  if (OPTION_WITH_VALUE.has(arg)) { i += 1; continue; }
  if (arg.startsWith("--")) continue;
  positional.push(arg);
}
const flagIndex = args.indexOf("--dir");
const dirArg = flagIndex >= 0 ? args[flagIndex + 1] : positional[0];
const DIR = resolve(process.cwd(), dirArg ?? "fixtures/verify-eval/authored-bocha-v1");
const SHARDS = join(DIR, "shards");
const LAYERS = { controlled_ab: { truth: ["true", "false"], abstain: false, main: true },
  natural: { truth: ["true", "false", "null"], abstain: null, main: true },
  hard_case: { truth: ["true", "false", "null"], abstain: null, main: true },
  abstain_control: { truth: ["null"], abstain: false, main: false } };
const DOMAINS = ["population_economy", "tech_product", "software_version", "science_metrology", "public_system", "space_history"];
// zero_candidates：成功请求后正式候选为 0（原始非空则记"过滤至零"，为空则记"原始零结果"）；
// zero_results 保留给旧数据，两者在报告里分列。
const GAP_TYPES = ["zero_results", "zero_candidates", "material_insufficient", "wrong_subject", "partial", "scope_unknown", "reference_only"];
const GAP_TARGET = { zero_results: 3, wrong_subject: 6, partial: 7, scope_unknown: 7, reference_only: 7 };
const ROLES = ["primary", "report", "reference"];
const STANCES = ["support", "contradict", "irrelevant", "unverifiable"];

const errors = [];
const warnings = [];
const fail = (where, message) => errors.push(where + "：" + message);
const warn = (where, message) => warnings.push(where + "：" + message);
const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const cps = (text) => Array.from(String(text ?? ""));
const jsonl = (path) => {
  if (!existsSync(path)) return [];
  const rows = [];
  readFileSync(path, "utf8").split("\n").forEach((line, index) => {
    if (!line.trim()) return;
    try { rows.push(JSON.parse(line)); } catch { fail(path.slice(DIR.length + 1) + ":" + (index + 1), "不是合法 JSON"); }
  });
  return rows;
};

function build() {
  if (!existsSync(SHARDS)) return;
  const names = readdirSync(SHARDS).filter((n) => !n.startsWith(".")).sort();
  const renames = new Map(); // clean_query -> 合并后的 query_id
  for (const name of ["inputs", "facts", "gold", "queries"]) {
    const rows = [];
    for (const shard of names) {
      for (const row of readFileSync0(join(SHARDS, shard, name + ".jsonl"))) {
        // query_id 只需在分片内唯一；合并时加 shard 前缀，避免分片之间撞名
        if (name === "queries") {
          const merged = shard + "/" + row.query_id;
          renames.set(row.clean_query, merged);
          rows.push({ ...row, query_id: merged, shard });
        } else rows.push(row);
      }
    }
    writeFileSync(join(DIR, name + ".jsonl"), rows.map((row) => JSON.stringify(row)).join("\n") + "\n");
  }
  const indexPath = join(DIR, "snapshots", "index.json");
  if (existsSync(indexPath)) {
    const index = JSON.parse(readFileSync(indexPath, "utf8"));
    writeFileSync(indexPath, JSON.stringify(index.map((row) => renames.has(row.clean_query) ? { ...row, query_id: renames.get(row.clean_query) } : row), null, 2) + "\n");
  }
  const labels = [];
  const labelDir = join(DIR, "labels");
  if (existsSync(labelDir)) for (const name of readdirSync(labelDir).sort()) {
    if (!name.endsWith(".jsonl") || name.includes("-spans")) continue;
    labels.push(...readFileSync0(join(labelDir, name)));
  }
  if (labels.length) writeFileSync(join(DIR, "evidence-labels.jsonl"), labels.map((row) => JSON.stringify(row)).join("\n") + "\n");
  console.log("已合并 " + names.length + " 个分片 → inputs/facts/gold/queries.jsonl" + (labels.length ? "、evidence-labels.jsonl" : ""));
}
const readFileSync0 = (path) => !existsSync(path) ? [] : readFileSync(path, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
if (flag("--build")) build();

const inputs = jsonl(join(DIR, "inputs.jsonl"));
const facts = jsonl(join(DIR, "facts.jsonl"));
const gold = jsonl(join(DIR, "gold.jsonl"));
const queries = jsonl(join(DIR, "queries.jsonl"));
// 标注稿直接读 labels/*.jsonl（不依赖 --build），合并文件只用于交付
const labelRows = jsonl(join(DIR, "evidence-labels.jsonl"));
const labelDirPath = join(DIR, "labels");
if (existsSync(labelDirPath)) for (const name of readdirSync(labelDirPath).sort()) {
  if (name.endsWith(".jsonl") && !name.includes("-spans")) labelRows.push(...jsonl(join(labelDirPath, name)));
}
const labelSeen = new Set();
const labels = labelRows.filter((row) => {
  const key = row.label_id ?? JSON.stringify(row);
  if (labelSeen.has(key)) return false;
  labelSeen.add(key);
  return true;
});
const review = jsonl(join(DIR, "review.jsonl"));
const snapshotDir = join(DIR, "snapshots");
const snapshots = new Map();
if (existsSync(snapshotDir)) for (const name of readdirSync(snapshotDir)) {
  if (!name.endsWith(".json") || name === "index.json") continue;
  const id = name.slice(0, -5);
  try { snapshots.set(id, JSON.parse(readFileSync(join(snapshotDir, name), "utf8"))); }
  catch { fail("snapshots/" + name, "不是合法 JSON"); }
}

// gold 里留空的 snapshot_id 按 (case_id, claim_id) 从快照索引解析；多条命中要求人工确认唯一绑定
const indexRows = existsSync(join(snapshotDir, "index.json")) ? JSON.parse(readFileSync(join(snapshotDir, "index.json"), "utf8")) : [];
const goldById = new Map(gold.map((row) => [row.case_id, row]));
function resolveSnapshot(caseId, claimId) {
  const explicit = (goldById.get(caseId)?.candidates ?? []).find((c) => c.claim_id === claimId)?.snapshot_id;
  if (explicit) return explicit;
  const rows = indexRows.filter((row) => (row.case_ids ?? []).includes(caseId) && (row.claim_ids ?? []).includes(claimId));
  const primaries = rows.filter((row) => (row.purpose ?? "main_claim") === "main_claim");
  if (primaries.length === 1) return primaries[0].snapshot_id;
  return rows.length === 1 ? rows[0].snapshot_id : null;
}

// ---- inputs ----
const cases = new Map();
for (const row of inputs) {
  const at = "inputs/" + (row.case_id ?? "?");
  if (!/^[A-HJ-NP-Z2-9]{8}$/.test(String(row.case_id ?? ""))) fail(at, "case_id 必须是 8 位大写字母数字（不含 I/O）");
  if (cases.has(row.case_id)) fail(at, "case_id 重复");
  if (!["trial", "main"].includes(row.phase)) fail(at, "phase 必须是 trial 或 main");
  if (typeof row.title !== "string" || !row.title.trim()) fail(at, "缺 title");
  if (typeof row.description !== "string") fail(at, "description 必须是字符串（可为空串）");
  if (/辟谣|正确答案|是否属实|假的/.test(row.title + row.description)) fail(at, "标题或简介含答案标签，会泄露检索方向");
  const segs = Array.isArray(row.segments) ? row.segments : [];
  if (segs.length < 3) fail(at, "segments 至少 3 行");
  const ids = new Set();
  const times = new Set();
  let last = -1;
  for (const seg of segs) {
    if (!/^L\d{2,3}$/.test(String(seg.line_id ?? ""))) fail(at, "line_id 形如 L01");
    if (ids.has(seg.line_id)) fail(at, "line_id 重复：" + seg.line_id);
    ids.add(seg.line_id);
    if (!Number.isInteger(seg.t_ms) || seg.t_ms < 0) fail(at, "t_ms 必须是非负整数");
    if (times.has(seg.t_ms)) fail(at, "t_ms 重复：" + seg.t_ms);
    times.add(seg.t_ms);
    if (seg.t_ms <= last) fail(at, "t_ms 未严格递增：" + seg.line_id);
    last = seg.t_ms;
    if (typeof seg.text !== "string" || !seg.text.trim()) fail(at, "空字幕行：" + seg.line_id);
    if (/^[#\-*>|]|标题：/.test(seg.text)) warn(at, "字幕行疑似 Markdown 或格式行：" + seg.line_id);
  }
  cases.set(row.case_id, { row, segs: new Map(segs.map((s) => [s.line_id, s])), text: segs.map((s) => s.text.trim()).join("") });
}
const inputVersionOf = (row) => createHash("sha256").update(row.case_id + "|" + row.segments.map((seg) => seg.t_ms + ":" + seg.text).join("|")).digest("hex").slice(0, 12);
const textHashes = new Map();
for (const [id, item] of cases) {
  const hash = sha256(item.text);
  if (textHashes.has(hash)) fail("inputs/" + id, "与 " + textHashes.get(hash) + " 字幕正文完全相同");
  textHashes.set(hash, id);
}

// ---- facts ----
const families = new Map();
for (const fact of facts) {
  const at = "facts/" + (fact.family_id ?? "?");
  if (!/^FAM-[A-Z0-9-]+$/.test(String(fact.family_id ?? ""))) fail(at, "family_id 形如 FAM-XXX");
  if (families.has(fact.family_id)) fail(at, "family_id 重复");
  families.set(fact.family_id, fact);
  if (!DOMAINS.includes(fact.domain)) fail(at, "domain 不在枚举内：" + fact.domain);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fact.checked_at ?? ""))) fail(at, "checked_at 形如 YYYY-MM-DD");
  if (typeof fact.statement !== "string" || !fact.statement.trim()) fail(at, "缺 statement");
  if (![true, false, null].includes(fact.truth)) fail(at, "truth 只能是 true/false/null");
  const src = fact.source ?? {};
  if (!ROLES.includes(src.role)) fail(at, "source.role 不在枚举内");
  for (const key of ["publisher", "title", "url", "published_at", "quote", "locator"]) {
    if (typeof src[key] !== "string" || !src[key].trim()) fail(at, "source." + key + " 不能为空");
  }
  if (src.url && !/^https?:\/\//.test(src.url)) fail(at, "source.url 必须是 http(s)");
  const cond = fact.conditions ?? {};
  for (const key of ["subject", "time", "metric", "unit", "scope"]) {
    if (typeof cond[key] !== "string" || !cond[key].trim()) fail(at, "conditions." + key + " 不能为空");
  }
  if (!Array.isArray(fact.acceptable_equivalents)) fail(at, "acceptable_equivalents 必须是数组");
  if (!Array.isArray(fact.confusable)) fail(at, "confusable 必须是数组");
  if (fact.truth === null && !String(fact.notes ?? "").trim()) fail(at, "truth 为 null 时必须在 notes 说明原因");
}

// ---- gold ----
const claims = new Map();
const mainClaims = [];
for (const row of gold) {
  const at = "gold/" + (row.case_id ?? "?");
  const item = cases.get(row.case_id);
  if (!item) { fail(at, "没有对应的 inputs 条目"); continue; }
  const layer = LAYERS[row.layer];
  if (!layer) { fail(at, "layer 不在枚举内：" + row.layer); continue; }
  // 层描述写作设计，expected_truth / must_abstain 描述「这批冻结材料允许判什么」，两者解耦：
  // 材料不足的样本可以出现在任何层，只要 expected_truth=null 且写了 gap。
  if (row.layer === "abstain_control") {
    if (row.expected_truth !== null) fail(at, "abstain_control 的 expected_truth 必须是 null");
  } else if (row.must_abstain === true) {
    if (row.expected_truth !== null) fail(at, "保护例的 expected_truth 必须是 null");
  } else if (!["true", "false"].includes(String(row.expected_truth))) {
    fail(at, "非保护例的 expected_truth 必须是 true 或 false（材料不足请改成 must_abstain=true）");
  }
  if (row.layer !== "abstain_control") {
    if (!String(row.family_id ?? "").trim()) fail(at, "缺 family_id（追溯到 facts.jsonl）");
    else if (!families.has(row.family_id)) fail(at, "family_id 不在 facts.jsonl：" + row.family_id);
  } else if (row.family_id) fail(at, "abstain_control 不应引用事实家族");
  if (typeof row.must_abstain !== "boolean") fail(at, "must_abstain 必须是布尔");
  const cands = Array.isArray(row.candidates) ? row.candidates : [];
  if (!cands.length) fail(at, "candidates 为空");
  if (row.must_abstain === true && !row.gap) fail(at, "保护例必须填 gap");
  if (row.must_abstain === false && row.gap) fail(at, "非保护例不应填 gap");
  if (row.gap && !GAP_TYPES.includes(row.gap.type)) fail(at, "gap.type 不在枚举内");
  if (row.gap && (!String(row.gap.decisive_gap ?? "").trim() || !String(row.gap.why_not_refutable ?? "").trim())) {
    fail(at, "gap 需写明决定性缺口与为何不能反驳");
  }
  const ids = new Set();
  const priorities = new Set();
  for (const cand of cands) {
    const cat = at + "/" + (cand.claim_id ?? "?");
    if (!String(cand.claim_id ?? "").trim()) fail(cat, "缺 claim_id");
    if (ids.has(cand.claim_id)) fail(cat, "claim_id 重复");
    ids.add(cand.claim_id);
    if (!["extract", "reject"].includes(cand.kind)) fail(cat, "kind 必须是 extract 或 reject");
    if (!Number.isInteger(cand.priority) || cand.priority < 1) fail(cat, "priority 必须是 ≥1 的整数");
    if (priorities.has(cand.priority)) fail(cat, "priority 在同段内重复：" + cand.priority);
    priorities.add(cand.priority);
    const spans = Array.isArray(cand.span) ? cand.span : [];
    if (!spans.length) fail(cat, "缺 span");
    let joined = "";
    for (const span of spans) {
      const seg = item.segs.get(span?.line_id);
      if (!seg) { fail(cat, "span 指向不存在的行：" + span?.line_id); continue; }
      const chars = cps(seg.text);
      if (!Number.isInteger(span.start) || !Number.isInteger(span.end) || span.start < 0 || span.end > chars.length || span.start >= span.end) {
        fail(cat, "span 越界或为空：" + span.line_id + "[" + span.start + "," + span.end + ")"); continue;
      }
      joined += chars.slice(span.start, span.end).join("");
    }
    if (joined !== cand.quote) fail(cat, "quote 与 span 拼出的原文不一致：「" + joined + "」≠「" + cand.quote + "」");
    if (cand.claim_text !== undefined) {
      if (typeof cand.claim_text !== "string" || !cand.claim_text.trim()) fail(cat, "claim_text 必须是非空字符串");
      else if (!cand.claim_text.includes(cand.quote)) fail(cat, "claim_text 必须逐字包含 quote");
      // 固定主断言必须是该片段字幕里逐字可回指的连续原文（跨行按顺序拼接），不能补写输入里没有的词
      else {
        const joined = item.text;
        if (!joined.includes(cand.claim_text.replace(/\s+/g, "")) && !joined.includes(cand.claim_text)) {
          fail(cat, "claim_text 不是字幕原文：只能按行顺序拼接已有字幕，不能补写输入里没有的词");
        }
      }
    }
    for (const key of ["context", "subject", "time", "conditions"]) {
      if (typeof cand[key] !== "string") fail(cat, key + " 必须是字符串");
    }
    if (!cand.value || !("number" in cand.value) || !("unit" in cand.value)) fail(cat, "value 需含 number 与 unit");
    if (!Array.isArray(cand.acceptable_splits)) fail(cat, "acceptable_splits 必须是数组");
    for (const alt of cand.acceptable_splits) {
      if (!Array.isArray(alt)) { fail(cat, "acceptable_splits 的每个元素是一组 span"); continue; }
      for (const span of alt) {
        const seg = item.segs.get(span?.line_id);
        if (!seg) fail(cat, "acceptable_splits 指向不存在的行：" + span?.line_id);
        else if (!Number.isInteger(span.start) || span.end > cps(seg.text).length || span.start >= span.end) fail(cat, "acceptable_splits span 越界");
      }
    }
    if (cand.kind === "reject" && !String(cand.reject_reason ?? "").trim()) fail(cat, "reject 候选必须写 reject_reason");
    if (cand.kind === "reject" && cand.snapshot_id) fail(cat, "reject 候选不应绑定快照");
    if (cand.kind === "extract") {
      if (cand.snapshot_id && !snapshots.has(cand.snapshot_id)) fail(cat, "snapshot_id 不存在：" + cand.snapshot_id);
      const resolved = resolveSnapshot(row.case_id, cand.claim_id);
      if (cand.must_abstain === false && !resolved) {
        const message = "可定向候选没有可解析的快照（gold 未填、索引也没有唯一绑定）";
        if (flag("--recorded")) fail(cat, message); else warn(cat, message + "：待录制回填");
      }
      if (cand.must_abstain === true && !resolved) warn(cat, "保护例尚未绑定快照：待录制回填");
      if (cand.must_abstain !== true && cand.must_abstain !== false) fail(cat, "extract 候选必须写 must_abstain");
    }
    claims.set(row.case_id + "/" + cand.claim_id, cand);
  }
  if (row.layer === "abstain_control") {
    if (row.main_claim_id !== "") fail(at, "abstain_control 的 main_claim_id 必须是空串");
    if (cands.some((c) => c.kind !== "reject")) fail(at, "abstain_control 的候选必须全部是 reject");
  } else {
    const main = cands.find((c) => c.claim_id === row.main_claim_id);
    if (!main) fail(at, "main_claim_id 不在候选内");
    else {
      if (main.kind !== "extract") fail(at, "主断言必须是 extract 候选");
      if (main.priority !== 1) warn(at, "主断言 priority 不是 1");
      if (main.must_abstain !== row.must_abstain) fail(at, "主断言的 must_abstain 与 gold 不一致");
      if (String(main.expected_truth) !== String(row.expected_truth)) fail(at, "主断言的 expected_truth 与 gold 不一致");
    }
    mainClaims.push(row);
  }
}

// ---- 快照索引：gold 留空 snapshot_id 时按 (case_id, claim_id) 解析 ----
const queryById = new Map();
for (const q of queries) {
  const at = "queries/" + (q.query_id ?? "?");
  if (!String(q.query_id ?? "").trim()) fail(at, "缺 query_id");
  if (queryById.has(q.query_id)) fail(at, "query_id 重复");
  queryById.set(q.query_id, q);
  if (!String(q.query ?? "").trim()) fail(at, "缺 query");
  if (q.clean_query !== cleanQuery(q.query)) fail(at, "clean_query 与 cleanQuery(query) 不一致：" + cleanQuery(q.query));
  if (q.fingerprint !== sha1Boq(q.clean_query)) fail(at, "fingerprint 不匹配");
  if (q.provider !== "bocha") fail(at, "provider 必须是 bocha");
  if (!["main_claim", "supplementary"].includes(q.purpose)) fail(at, "purpose 必须是 main_claim 或 supplementary");
  if (q.purpose === "supplementary" && !String(q.trigger ?? "").trim()) fail(at, "补查必须写 trigger（触发条件）");
  if (/辟谣|正确答案|是否属实|真的吗|假的/.test(q.clean_query)) fail(at, "查询含标签提示");
  for (const id of q.case_ids ?? []) if (!cases.has(id)) fail(at, "case_ids 引用了不存在的 case：" + id);
  if (q.snapshot_id && !snapshots.has(q.snapshot_id)) fail(at, "snapshot_id 不存在：" + q.snapshot_id);
}
function sha1Boq(clean) { return createHash("sha1").update("bocha|" + clean).digest("hex"); }

const primaries = new Map();
for (const q of queries) {
  if (q.purpose !== "main_claim") continue;
  for (const claimId of q.claim_ids ?? []) {
    const key = (q.case_ids ?? []).join(",") + "/" + claimId;
    const list = primaries.get(key) ?? [];
    list.push(q.query_id);
    primaries.set(key, list);
  }
}
for (const [key, list] of primaries) if (list.length > 1) fail("queries", key + " 登记了多条主查询：" + list.join("、"));
const fingerprintSeen = new Map();
for (const q of queries) {
  if (fingerprintSeen.has(q.fingerprint)) fail("queries/" + q.query_id, "同一查询重复登记（应共享一行、多条 case_ids）：" + q.clean_query);
  fingerprintSeen.set(q.fingerprint, q.query_id);
}

for (const [id, snap] of snapshots) {
  const at = "snapshots/" + id;
  if (snap.snapshot_id !== id) fail(at, "snapshot_id 与文件名不一致");
  if (snap.provider !== "bocha") fail(at, "provider 必须是 bocha");
  if (snap.clean_query !== cleanQuery(snap.query ?? "")) fail(at, "clean_query 与 query 不一致");
  if (!snap.http || typeof snap.http.ok !== "boolean") fail(at, "缺 http 回执");
  if (snap.http?.ok && !Number.isInteger(snap.http?.status)) fail(at, "成功回执必须记 status");
  const raw = Array.isArray(snap.raw_entries) ? snap.raw_entries : null;
  const cands = Array.isArray(snap.candidates) ? snap.candidates : null;
  if (!raw || !cands) fail(at, "缺 raw_entries 或 candidates");
  else {
    if (snap.sha256?.raw_entries !== sha256(JSON.stringify(raw))) fail(at, "raw_entries 哈希不符");
    if (snap.sha256?.candidates !== sha256(JSON.stringify(cands))) fail(at, "candidates 哈希不符");
    const rawIndex = new Set(raw.map((e) => e.index));
    for (const c of cands) if (!rawIndex.has(c.index)) fail(at, "candidate.index 未指向原始条目：" + c.index);
    for (const q of queries) if (q.snapshot_id === id && q.clean_query !== snap.clean_query) fail(at, "queries 里登记的查询与该快照不一致：" + q.query_id);
    if (cands.length > raw.length) fail(at, "正式候选多于原始条目");
  }
  if (!snap.code || typeof snap.code.commit !== "string") fail(at, "缺 code.commit");
  if (!/^\d{4}-\d{2}-\d{2}T/.test(String(snap.captured_at ?? ""))) fail(at, "captured_at 必须是 UTC ISO 时间");
}

// ---- evidence-labels ----
for (const label of labels) {
  const at = "labels/" + (label.label_id ?? "?");
  if (!String(label.annotator ?? "").trim()) fail(at, "缺 annotator");
  if (!STANCES.includes(label.stance)) fail(at, "stance 不在枚举内：" + label.stance);
  if (!ROLES.includes(label.source_role)) fail(at, "source_role 不在枚举内");
  if (typeof label.claim_text !== "string" || !label.claim_text.trim()) fail(at, "缺 claim_text（标注者自己摘出的断言原句）");
  const caseRow = cases.get(label.case_id)?.row;
  if (!caseRow) fail(at, "case 不存在：" + label.case_id);
  else if (label.input_version && label.input_version !== inputVersionOf(caseRow)) fail(at, "标注基于旧版输入（input_version 不一致），需重标：当前 " + inputVersionOf(caseRow));
  else if (!label.input_version) warn(at, "缺 input_version，无法判断是否基于旧版输入");
  if (label.gold_claim_id && !claims.has(label.case_id + "/" + label.gold_claim_id)) fail(at, "gold_claim_id 不存在：" + label.case_id + "/" + label.gold_claim_id);
  for (const span of Array.isArray(label.claim_span) ? label.claim_span : []) {
    const item = cases.get(label.case_id);
    const seg = item?.segs.get(span?.line_id);
    if (!seg) fail(at, "claim_span 指向不存在的行：" + span?.line_id);
    else if (!Number.isInteger(span.start) || span.end > cps(seg.text).length || span.start >= span.end) fail(at, "claim_span 越界");
  }
  const snap = snapshots.get(label.snapshot_id);
  if (!snap) { fail(at, "snapshot 不存在：" + label.snapshot_id); continue; }
  const insufficient = label.gap && label.gap.decisive_gap;
  const entry = (snap.candidates ?? []).find((c) => c.index === label.entry_index);
  if (!entry) {
    if (insufficient && (label.entry_index === 0 || label.entry_index === null)) continue;
    fail(at, "entry_index 不在正式候选内：" + label.entry_index);
    continue;
  }
  if (label.quote) {
    const hay = [entry.title, entry.snippet, entry.summary, entry.site].filter(Boolean).join("\n");
    if (!hay.includes(label.quote)) fail(at, "引文不能逐字回指该条目");
  }
  if (!Array.isArray(label.coverage)) fail(at, "coverage 必须是数组");
}

// 抽取稿（*-spans.jsonl）是另一套 schema：按同样规则校验，别让「校验通过」掩盖没人核过的事实
const spanReports = [];
if (existsSync(labelDirPath)) for (const name of readdirSync(labelDirPath).sort()) {
  if (!name.endsWith(".jsonl") || !name.includes("-spans")) continue;
  const rows = jsonl(join(labelDirPath, name));
  spanReports.push({ file: name, cases: rows.length });
  for (const row of rows) {
    const at = "spans/" + name + "/" + (row.case_id ?? "?");
    const item = cases.get(row.case_id);
    if (!item) { fail(at, "case 不存在"); continue; }
    if (!row.input_version) warn(at, "缺 input_version");
    else if (row.input_version !== inputVersionOf(item.row)) fail(at, "基于旧版输入（input_version 不一致）");
    const ids = new Set();
    for (const claim of Array.isArray(row.claims) ? row.claims : []) {
      const cat = at + "/" + (claim.claim_id ?? "?");
      if (!String(claim.claim_id ?? "").trim()) fail(cat, "缺 claim_id");
      if (ids.has(claim.claim_id)) fail(cat, "claim_id 重复");
      ids.add(claim.claim_id);
      if (!["extract", "reject"].includes(claim.kind)) fail(cat, "kind 必须是 extract 或 reject");
      if (claim.kind === "reject" && !String(claim.reason ?? "").trim()) fail(cat, "reject 必须写 reason");
      let joined = "";
      for (const span of Array.isArray(claim.claim_span) ? claim.claim_span : []) {
        const seg = item.segs.get(span?.line_id);
        if (!seg) { fail(cat, "claim_span 指向不存在的行：" + span?.line_id); continue; }
        const chars = cps(seg.text);
        if (!Number.isInteger(span.start) || !Number.isInteger(span.end) || span.start < 0 || span.end > chars.length || span.start >= span.end) {
          fail(cat, "claim_span 越界：" + span.line_id); continue;
        }
        joined += chars.slice(span.start, span.end).join("");
      }
      if (joined !== claim.claim_text) fail(cat, "claim_text 与 span 拼出的原文不一致：「" + joined + "」≠「" + claim.claim_text + "」");
    }
  }
}

// ---- 两份清单的独立验收（--lists）----
// 拆分后的交付不适用「恰好 162 段」的旧规则：抽取清单按视频验收，核验清单按「断言 × 快照」验收。
if (flag("--lists")) {
  const extraction = jsonl(join(DIR, "EXTRACTION-LIST.jsonl"));
  const verification = jsonl(join(DIR, "VERIFICATION-LIST.jsonl"));
  if (!extraction.length) fail("lists", "缺 EXTRACTION-LIST.jsonl（先跑 tools/export-lists.mjs）");
  if (!verification.length) fail("lists", "缺 VERIFICATION-LIST.jsonl（先跑 tools/export-lists.mjs）");
  const seenTask = new Set();
  for (const row of verification) {
    const at = "核验清单/" + (row.task_id ?? "?");
    if (!row.task_id || seenTask.has(row.task_id)) fail(at, "task_id 缺失或重复");
    seenTask.add(row.task_id);
    if (!["true", "false", "abstain", "pending"].includes(row.expected)) fail(at, "expected 枚举非法：" + row.expected);
    if (row.expected === "abstain" && !row.gap) fail(at, "待补证任务必须写 gap（空包或缺口说明）");
    if (row.expected !== "abstain" && row.gap) fail(at, "非待补证任务不应带 gap");
    if (row.snapshot_id && !row.snapshot_hash) fail(at, "有快照的任务必须带有序候选哈希");
    if (!row.claim_text) fail(at, "缺 claim_text");
  }
  const seenCase = new Set();
  for (const row of extraction) {
    const at = "抽取清单/" + (row.case_id ?? "?");
    if (seenCase.has(row.case_id)) fail(at, "case_id 重复");
    seenCase.add(row.case_id);
    if (!Array.isArray(row.extract) || !row.extract.length) {
      if (row.layer !== "abstain_control") fail(at, "没有应抽事实（只有拒抽对照层允许为空）");
      else if (!(row.reject ?? []).length) fail(at, "拒抽对照必须至少列一条应拒句");
    }
    for (const cand of row.extract ?? []) if (!cand.quote || !Array.isArray(cand.span) || !cand.span.length) fail(at + "/" + cand.claim_id, "缺原句或跨度");
    for (const cand of row.reject ?? []) if (!String(cand.reason ?? "").trim()) fail(at, "应拒句缺理由");
  }
  const tally = (list) => list.reduce((m, t) => { m[t.expected] = (m[t.expected] ?? 0) + 1; return m; }, {});
  const primary = verification.filter((t) => t.purpose === "main_claim");
  console.log("清单验收：抽取 " + extraction.length + " 段 / " + extraction.reduce((n, r) => n + r.extract.length, 0) + " 条应抽 + " + extraction.reduce((n, r) => n + (r.reject ?? []).length, 0) + " 条应拒");
  console.log("核验任务 " + verification.length + " → " + JSON.stringify(tally(verification)) + " · 主查 arm " + primary.length + " → " + JSON.stringify(tally(primary)));
  const decided = verification.filter((t) => t.expected_source === "adjudication" || t.expected_source === "adjudicator-ruling" || t.expected_source === "snapshot-empty").length;
  console.log("已裁决 " + decided + " / " + verification.length + " · 仅写作意图（gold-row）" + verification.filter((t) => t.expected_source === "gold-row").length + " · 待审 " + verification.filter((t) => t.expected === "pending").length);
}

// ---- 覆盖矩阵 ----
const summary = { cases: cases.size, trial: 0, families: families.size, facts: facts.length,
  layers: {}, domains: {}, truth: { true: 0, false: 0, null: 0 }, gaps: {}, abstain: 0, snapshots: snapshots.size, queries: queries.length };
for (const row of inputs) if (row.phase === "trial") summary.trial += 1;
for (const fact of facts) summary.domains[fact.domain] = (summary.domains[fact.domain] ?? 0) + 1;
for (const row of gold) {
  summary.layers[row.layer] = (summary.layers[row.layer] ?? 0) + 1;
  if (row.layer === "abstain_control") { summary.abstain += 1; continue; }
  summary.truth[String(row.expected_truth)] += 1;
  if (row.gap) summary.gaps[row.gap.type] = (summary.gaps[row.gap.type] ?? 0) + 1;
}
if (flag("--strict")) {
  const target = { controlled_ab: 24, natural: 72, hard_case: 54, abstain_control: 12 };
  for (const [layer, want] of Object.entries(target)) if ((summary.layers[layer] ?? 0) !== want) fail("覆盖", "层 " + layer + " 应为 " + want + "，实际 " + (summary.layers[layer] ?? 0));
  if (summary.cases !== 162) fail("覆盖", "应有 162 个片段，实际 " + summary.cases);
  if (summary.truth.true !== 60 || summary.truth.false !== 60) fail("覆盖", "方向样本应为 60 对 / 60 错，实际 " + summary.truth.true + " / " + summary.truth.false);
  for (const [type, want] of Object.entries(GAP_TARGET)) if ((summary.gaps[type] ?? 0) !== want) fail("覆盖", "缺口 " + type + " 应为 " + want + "，实际 " + (summary.gaps[type] ?? 0));
  if (summary.abstain !== 12) fail("覆盖", "拒抽对照应为 12 段");
  for (const domain of DOMAINS) if (!summary.domains[domain]) fail("覆盖", "领域未覆盖：" + domain);
} else if (summary.cases && summary.cases !== 162) {
  warn("覆盖", "当前 " + summary.cases + " 段（目标 162）。正式装配时用 --strict");
}
for (const reviewRow of review) {
  if (!String(reviewRow.case_id ?? "").trim()) fail("review/" + (reviewRow.id ?? "?"), "缺 case_id");
}

// ---- 出处复核 ----
if (flag("--sources")) {
  const seen = new Map();
  for (const fact of facts) {
    const url = fact.source?.url;
    if (!url) continue;
    if (!seen.has(url)) seen.set(url, await fetchText(url));
    const page = seen.get(url);
    if (!page.ok) { warn("facts/" + fact.family_id, "出处抓取失败（" + page.reason + "）：" + url); continue; }
    const hay = page.text.replace(/\s+/g, " ");
    const quote = String(fact.source.quote ?? "").replace(/\s+/g, " ");
    if (!hay.includes(quote)) fail("facts/" + fact.family_id, "引文不能逐字回指页面：" + url);
  }
}
async function fetchText(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { "user-agent": "Mozilla/5.0 (compatible; AIWatcher-fixture-check)" } });
    if (!response.ok) return { ok: false, reason: "HTTP " + response.status };
    const html = await response.text();
    const label = String(html).replace(/<!--[\s\S]*?-->/g, " ").replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ");
    const paragraphs = htmlToParagraphs(label, { maxParagraphs: 2000, maxParagraphChars: 8000, minParagraphChars: 0 }).map((p) => p.text).join(" ");
    return { ok: true, text: paragraphs || label.replace(/<[^>]+>/g, " ") };
  } catch (error) { return { ok: false, reason: error?.name === "TimeoutError" ? "timeout" : String(error?.message ?? error) }; }
}

console.log("目录：" + DIR);
console.log("片段 " + summary.cases + "（试采 " + summary.trial + "）· 家族 " + summary.families + " · 快照 " + summary.snapshots + " · 查询 " + summary.queries);
console.log("层：" + JSON.stringify(summary.layers) + " · 方向真值：" + JSON.stringify(summary.truth) + " · 拒抽 " + summary.abstain);
console.log("缺口：" + JSON.stringify(summary.gaps));
console.log("领域：" + JSON.stringify(summary.domains));
if (spanReports.length) console.log("抽取稿：" + spanReports.map((r) => r.file + "(" + r.cases + " 段)").join(" "));
for (const line of errors) console.log("ERROR " + line);
for (const line of warnings) console.log("WARN  " + line);
console.log(errors.length ? "校验失败：" + errors.length + " 项错误，" + warnings.length + " 项提醒" : "校验通过：" + warnings.length + " 项提醒");
process.exitCode = errors.length ? 1 : 0;
