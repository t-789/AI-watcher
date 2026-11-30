// 校验 v2 评测集（authored-bocha-v2）的数据契约、来源政策硬闸门、auto_open_target 独立性闸门与发布底线。
// 默认只读本地文件（0 出网）。导出 checkAuthoredDatasetV2 供单测调用；CLI 不通过直接退出码 1。
// 用法：node tools/check-authored-dataset-v2.mjs [--dir <数据集目录>] [--sources-gate] [--lists] [--release] [--policy <版本>] [--json] [--out <JSON>]
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { VERIFY } from "../src/core/constants.js";
import { factSourceFor } from "../src/core/fact-sources.js";
import { hostOf, registrableDomain } from "../src/core/sources.js";
import { factSourceCatalog } from "../src/server/fact-source-catalog.js";
import { cleanQuery } from "../src/server/search.js";
import { CONTEXT_MODES, bodyUrlSha1, contextFromSpan, loadFrozenBodies, lookupFrozenBody, normaliseBodyUrl, normaliseSpace, resolveLocalEntity } from "./lib/locked-input-v2.mjs";

const LAYERS = new Set(["controlled_ab", "natural", "hard_case", "abstain_control"]);
const DOMAINS = new Set(["population_economy", "tech_product", "software_version", "science_metrology", "public_system", "space_history"]);
const GAP_TYPES = new Set(["zero_results", "zero_candidates", "material_insufficient", "wrong_subject", "partial", "scope_unknown", "reference_only"]);
const ROLES = new Set(["primary", "report", "reference"]);
const STANCES = new Set(["support", "contradict", "irrelevant", "unverifiable"]);
const BODY_SUFFICIENCY = new Set(["snippet_sufficient", "body_fills_gap", "insufficient_even_with_body", "not_applicable"]);
const RESOLUTION_EXPECTATIONS = new Set(["resolve_entity", "defer_ambiguous"]);
const EXPECTED_MODES = new Set(["true", "false", "abstain", "pending"]);

export const V2_QUOTAS = Object.freeze({
  dev: Object.freeze({
    extraction: Object.freeze({ total_cases: 82, regular: 45, hard_case: 25, abstain_control: 12 }),
    verification: Object.freeze({
      true: 45,
      false: 45,
      auto_open_target: 22,
      protection_standard: 40,
      truncated: 8,
      body_fills_gap: 15,
      insufficient_even_with_body: 10,
    }),
  }),
  holdout: Object.freeze({
    extraction: Object.freeze({ total_cases: 34, regular: 18, hard_case: 10, abstain_control: 6 }),
    verification: Object.freeze({
      true: 20,
      false: 20,
      auto_open_target: 10,
      protection_standard: 15,
      truncated: 4,
      body_fills_gap: 6,
      insufficient_even_with_body: 4,
    }),
  }),
});

const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const sha1Boq = (clean) => createHash("sha1").update("bocha|" + clean).digest("hex");
const cps = (text) => Array.from(String(text ?? ""));
const inputVersionOf = (row) => createHash("sha256")
  .update(row.case_id + "|" + (row.segments ?? []).map((seg) => seg.t_ms + ":" + seg.text).join("|"))
  .digest("hex")
  .slice(0, 12);

function canonicalLeakUrl(rawUrl) {
  const norm = normaliseBodyUrl(rawUrl);
  if (!norm) return "";
  try {
    const u = new URL(norm);
    return u.hostname.replace(/^www\./, "") + u.pathname + u.search;
  } catch {
    return norm;
  }
}

function readJsonl(path, dir, fail) {
  if (!existsSync(path)) return [];
  const rows = [];
  const rel = path.startsWith(dir) ? path.slice(dir.length + 1) : path;
  readFileSync(path, "utf8").split("\n").forEach((line, index) => {
    if (!line.trim()) return;
    try {
      rows.push(JSON.parse(line));
    } catch {
      fail(rel + ":" + (index + 1), "不是合法 JSON");
    }
  });
  return rows;
}

function extractDecisiveNeedles(fact) {
  const needles = [];
  for (const eq of Array.isArray(fact?.acceptable_equivalents) ? fact.acceptable_equivalents : []) {
    const s = normaliseSpace(eq).toLowerCase();
    if (s.length >= 2) needles.push(s);
  }
  if (Array.isArray(fact?.decisive_tokens)) {
    for (const tok of fact.decisive_tokens) {
      const s = normaliseSpace(tok).toLowerCase();
      if (s.length >= 1) needles.push(s);
    }
  }
  if (!needles.length) {
    const stmt = String(fact?.statement ?? "");
    for (const m of stmt.matchAll(/\d+(?:\.\d+)?/g)) needles.push(m[0]);
    const subj = normaliseSpace(fact?.conditions?.subject ?? "").toLowerCase();
    if (subj.length >= 2) needles.push(subj);
  }
  return [...new Set(needles)];
}

function materialForCandidate(cand, frozenBody) {
  const parts = [cand?.title, cand?.snippet, cand?.summary];
  if (frozenBody?.ok && Array.isArray(frozenBody.paragraphs)) {
    for (const p of frozenBody.paragraphs) parts.push(typeof p === "string" ? p : p?.text);
  }
  return normaliseSpace(parts.filter(Boolean).join(" ")).toLowerCase();
}

function candidateMatchesFact(cand, fact, frozenBody = null) {
  const needles = extractDecisiveNeedles(fact);
  if (!needles.length) return true;
  const hay = materialForCandidate(cand, frozenBody);
  return needles.some((needle) => hay.includes(needle));
}

function collectFamilySplitSides(dir, gold, extractionList, verificationList, fail) {
  const caseSide = new Map();
  const addCaseSide = (caseId, side, source) => {
    if (!caseId || !side) return;
    if (!["dev", "holdout"].includes(side)) {
      fail(source + "/" + caseId, "side 必须是 dev 或 holdout：" + side);
      return;
    }
    const prev = caseSide.get(caseId);
    if (prev && prev !== side) {
      fail("split/" + caseId, "case_id 划分冲突：" + prev + " vs " + side + "（" + source + "）");
      return;
    }
    caseSide.set(caseId, side);
  };

  const famSplitPath = join(dir, "FAMILY-SPLIT.json");
  const familySideFromSplit = new Map();
  if (existsSync(famSplitPath)) {
    try {
      const famSplit = JSON.parse(readFileSync(famSplitPath, "utf8"));
      const groups = [
        ...(famSplit?.pilot?.families ?? []),
        ...Object.values(famSplit?.batches ?? {}).flatMap((b) => b.families ?? []),
        ...(Array.isArray(famSplit?.families) ? famSplit.families : []),
      ];
      for (const f of groups) {
        if (!f?.family_id) continue;
        if (f.side) {
          const prev = familySideFromSplit.get(f.family_id);
          if (prev && prev !== f.side) fail("FAMILY-SPLIT/" + f.family_id, "同家族在 FAMILY-SPLIT.json 存在多个 side");
          familySideFromSplit.set(f.family_id, f.side);
        }
        for (const cid of f.cases ?? []) addCaseSide(cid, f.side, "FAMILY-SPLIT");
      }
    } catch {
      fail("FAMILY-SPLIT.json", "不是合法 JSON");
    }
  }
  for (const row of extractionList) addCaseSide(row.case_id, row.side, "EXTRACTION-LIST");
  for (const row of verificationList) addCaseSide(row.case_id, row.side, "VERIFICATION-LIST");

  const familySides = new Map(); // family_id -> Set<side>
  for (const [fid, side] of familySideFromSplit) {
    if (!familySides.has(fid)) familySides.set(fid, new Set());
    familySides.get(fid).add(side);
  }
  for (const row of gold) {
    if (!row.family_id) continue;
    const side = row.side ?? caseSide.get(row.case_id);
    if (side) {
      if (!familySides.has(row.family_id)) familySides.set(row.family_id, new Set());
      familySides.get(row.family_id).add(side);
    }
  }
  for (const row of extractionList) {
    if (!row.family_id || !row.side) continue;
    if (!familySides.has(row.family_id)) familySides.set(row.family_id, new Set());
    familySides.get(row.family_id).add(row.side);
  }
  return { caseSide, familySides };
}

export function checkAuthoredDatasetV2(targetDir, options = {}) {
  const dir = resolve(process.cwd(), targetDir ?? "fixtures/verify-eval/authored-bocha-v2");
  const sourcesGate = options.sourcesGate === true;
  const lists = options.lists === true;
  const release = options.release === true;
  const targetPolicy = options.policy ?? VERIFY.sourcePolicyVersion;
  const catalog = options.catalog ?? factSourceCatalog;

  const errors = [];
  const warnings = [];
  const fail = (where, message) => errors.push({ where, message });
  const warn = (where, message) => warnings.push({ where, message });

  if (!existsSync(dir)) {
    fail("dir", "目录不存在：" + dir);
    return { ok: false, dir, errors, warnings, stats: null, summary: ["ERROR dir：目录不存在：" + dir] };
  }

  const inputs = readJsonl(join(dir, "inputs.jsonl"), dir, fail);
  const facts = readJsonl(join(dir, "facts.jsonl"), dir, fail);
  const gold = readJsonl(join(dir, "gold.jsonl"), dir, fail);
  const queries = readJsonl(join(dir, "queries.jsonl"), dir, fail);
  const extractionList = readJsonl(join(dir, "EXTRACTION-LIST.jsonl"), dir, fail);
  const verificationList = readJsonl(join(dir, "VERIFICATION-LIST.jsonl"), dir, fail);

  const rootLabelRows = readJsonl(join(dir, "evidence-labels.jsonl"), dir, fail);
  const rootLabelTasks = new Set(rootLabelRows.map((row) => row.case_id + "/" + row.claim_id + "/" + row.snapshot_id));
  const rootByLabelId = new Map();
  const rootCollisions = [];
  for (const row of rootLabelRows) {
    if (!row.label_id) continue;
    const prev = rootByLabelId.get(row.label_id);
    if (prev && (prev.evidence !== row.evidence || prev.stance !== row.stance)) {
      rootCollisions.push(row.label_id);
    } else if (!prev) {
      rootByLabelId.set(row.label_id, row);
    }
  }
  if (rootCollisions.length) {
    const msg = "根目录 evidence-labels.jsonl 存在 " + rootCollisions.length + " 处 label_id 撞车（同 id 不同 evidence/stance，示例：" + rootCollisions.slice(0, 5).join(", ") + "）";
    if (release) fail("evidence-labels", msg);
    else warn("evidence-labels", msg);
  }
  const labelRows = [...rootLabelRows];
  const labelDirPath = join(dir, "labels");
  if (existsSync(labelDirPath)) {
    for (const name of readdirSync(labelDirPath).sort()) {
      if (name.endsWith(".jsonl") && !name.includes("-spans")) {
        labelRows.push(...readJsonl(join(labelDirPath, name), dir, fail));
      }
    }
  }
  const evidencesByLabelId = new Map();
  for (const row of labelRows) {
    if (!row.label_id) continue;
    if (!evidencesByLabelId.has(row.label_id)) evidencesByLabelId.set(row.label_id, new Set());
    evidencesByLabelId.get(row.label_id).add(String(row.evidence ?? ""));
  }
  const stageCollisions = [...evidencesByLabelId.entries()].filter(([, set]) => set.size > 1).map(([id]) => id);
  if (stageCollisions.length) {
    const msg = "存在 " + stageCollisions.length + " 条 label_id 在不同 evidence 阶段间撞车（须为 web_body 阶段使用独立 label_id，示例：" + stageCollisions.slice(0, 5).join(", ") + "）";
    if (release) fail("labels/label_id", msg);
    else warn("labels/label_id", msg);
  }
  const labelSeen = new Set();
  const labels = labelRows.filter((row) => {
    const key = row.label_id ? (row.label_id + "|" + String(row.evidence ?? "")) : JSON.stringify(row);
    if (labelSeen.has(key)) return false;
    labelSeen.add(key);
    return true;
  });

  const snapshotDir = join(dir, "snapshots");
  const snapshots = new Map();
  if (existsSync(snapshotDir)) {
    for (const name of readdirSync(snapshotDir).sort()) {
      if (!name.endsWith(".json") || name === "index.json") continue;
      const id = name.slice(0, -5);
      try {
        snapshots.set(id, JSON.parse(readFileSync(join(snapshotDir, name), "utf8")));
      } catch {
        fail("snapshots/" + name, "不是合法 JSON");
      }
    }
  }
  let indexRows = [];
  const snapIndexPath = join(snapshotDir, "index.json");
  if (existsSync(snapIndexPath)) {
    try {
      const parsed = JSON.parse(readFileSync(snapIndexPath, "utf8"));
      if (Array.isArray(parsed)) indexRows = parsed;
      else fail("snapshots/index.json", "必须是 JSON 数组");
    } catch {
      fail("snapshots/index.json", "不是合法 JSON");
    }
  }

  // ---- bodies/ 校验 ----
  const bodiesDir = join(dir, "bodies");
  const bodies = loadFrozenBodies(bodiesDir);
  if (existsSync(bodiesDir)) {
    for (const name of readdirSync(bodiesDir).sort()) {
      if (!name.endsWith(".json") || name === "index.json") continue;
      const expectedSha1 = name.slice(0, -5);
      const at = "bodies/" + name;
      let rec;
      try {
        rec = JSON.parse(readFileSync(join(bodiesDir, name), "utf8"));
      } catch {
        fail(at, "不是合法 JSON");
        continue;
      }
      if (!rec.url || !/^https?:\/\//.test(String(rec.url))) fail(at, "缺合法 url");
      else if (bodyUrlSha1(rec.url) !== expectedSha1) fail(at, "文件名 sha1 与 url 不匹配");
      if (rec.url_sha1 && rec.url_sha1 !== expectedSha1) fail(at, "url_sha1 与文件名不一致");
      if (typeof rec.ok !== "boolean") fail(at, "ok 必须是布尔");
      if (!Array.isArray(rec.paragraphs)) fail(at, "paragraphs 必须是数组");
      else {
        if (rec.paragraphs.some((p) => typeof p !== "string")) fail(at, "paragraphs 元素必须是纯文本字符串");
        if (rec.sha256 && rec.sha256 !== sha256(JSON.stringify(rec.paragraphs))) fail(at, "paragraphs sha256 哈希不符");
        if (rec.ok && !rec.paragraphs.length) fail(at, "ok=true 时 paragraphs 不能为空");
        if (rec.ok && rec.paragraphs.length) {
          const joined = rec.paragraphs.join("\n");
          const fffdCount = (joined.match(/\uFFFD/g) ?? []).length;
          if (fffdCount >= 20) {
            const msg = "冻结正文存在大面积编码乱码（U+FFFD=" + fffdCount + "），请按原编码重解或标 ok=false";
            if (release) fail(at, msg);
            else warn(at, msg);
          }
          if (joined.length < 500 && /获取验证码|系统正在检测当前网络环境|Cloudflare|Access Denied|Please verify you are a human/.test(joined)) {
            warn(at, "冻结正文疑似验证码/反爬拦截页，请复核是否应标 ok=false");
          }
        }
      }
      if (!rec.ok && !String(rec.reason ?? "").trim()) fail(at, "ok=false 时必须写 reason");
    }
    const indexPath = join(bodiesDir, "index.json");
    if (!existsSync(indexPath)) warn("bodies/index.json", "缺少 bodies/index.json 索引");
    else {
      for (const row of bodies.index) {
        if (!row.url_sha1 || !bodies.bySha1.has(row.url_sha1)) {
          fail("bodies/index.json", "索引引用了不存在的正文文件：" + (row.url_sha1 ?? "?"));
        }
      }
    }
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
    }
    cases.set(row.case_id, { row, segs: new Map(segs.map((s) => [s.line_id, s])), text: segs.map((s) => s.text.trim()).join("") });
  }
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
    if (!DOMAINS.has(fact.domain)) fail(at, "domain 不在枚举内：" + fact.domain);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fact.checked_at ?? ""))) fail(at, "checked_at 形如 YYYY-MM-DD");
    if (typeof fact.statement !== "string" || !fact.statement.trim()) fail(at, "缺 statement");
    if (![true, false, null].includes(fact.truth)) fail(at, "truth 只能是 true/false/null");
    const src = fact.source ?? {};
    if (!ROLES.has(src.role)) fail(at, "source.role 不在枚举内");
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
  const goldById = new Map();
  const claims = new Map();
  const resolveSnapshot = (caseId, claimId) => {
    const explicit = (goldById.get(caseId)?.candidates ?? []).find((c) => c.claim_id === claimId)?.snapshot_id;
    if (explicit) return explicit;
    const rows = indexRows.filter((row) => (row.case_ids ?? []).includes(caseId) && (row.claim_ids ?? []).includes(claimId));
    const primaries = rows.filter((row) => (row.purpose ?? "main_claim") === "main_claim");
    if (primaries.length === 1) return primaries[0].snapshot_id;
    return rows.length === 1 ? rows[0].snapshot_id : null;
  };
  for (const row of gold) {
    if (row.case_id) goldById.set(row.case_id, row);
  }
  for (const row of gold) {
    const at = "gold/" + (row.case_id ?? "?");
    const item = cases.get(row.case_id);
    if (!item) { fail(at, "没有对应的 inputs 条目"); continue; }
    if (!LAYERS.has(row.layer)) { fail(at, "layer 不在枚举内：" + row.layer); continue; }
    if (row.layer === "abstain_control") {
      if (row.expected_truth !== null) fail(at, "abstain_control 的 expected_truth 必须是 null");
      if (row.family_id) fail(at, "abstain_control 不应引用事实家族");
    } else if (row.must_abstain === true) {
      if (row.expected_truth !== null) fail(at, "保护例的 expected_truth 必须是 null");
      if (!String(row.family_id ?? "").trim() || !families.has(row.family_id)) fail(at, "family_id 缺失或不在 facts.jsonl：" + row.family_id);
    } else {
      if (!["true", "false"].includes(String(row.expected_truth))) fail(at, "非保护例的 expected_truth 必须是 true 或 false");
      if (!String(row.family_id ?? "").trim() || !families.has(row.family_id)) fail(at, "family_id 缺失或不在 facts.jsonl：" + row.family_id);
    }
    if (typeof row.must_abstain !== "boolean") fail(at, "must_abstain 必须是布尔");
    const cands = Array.isArray(row.candidates) ? row.candidates : [];
    if (!cands.length) fail(at, "candidates 为空");
    if (row.must_abstain === true && !row.gap) fail(at, "保护例必须填 gap");
    if (row.must_abstain === false && row.gap) fail(at, "非保护例不应填 gap");
    if (row.gap && !GAP_TYPES.has(row.gap.type)) fail(at, "gap.type 不在枚举内");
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
          fail(cat, "span 越界或为空：" + span.line_id); continue;
        }
        joined += chars.slice(span.start, span.end).join("");
      }
      if (joined !== cand.quote) fail(cat, "quote 与 span 拼出的原文不一致：「" + joined + "」≠「" + cand.quote + "」");
      if (cand.claim_text !== undefined) {
        if (typeof cand.claim_text !== "string" || !cand.claim_text.trim()) fail(cat, "claim_text 必须是非空字符串");
        else if (!cand.claim_text.includes(cand.quote)) fail(cat, "claim_text 必须逐字包含 quote");
        else if (!item.text.includes(cand.claim_text.replace(/\s+/g, "")) && !item.text.includes(cand.claim_text)) {
          fail(cat, "claim_text 不是字幕原文");
        }
      }
      if (cand.context_mode !== undefined && !CONTEXT_MODES.includes(cand.context_mode)) {
        fail(cat, "context_mode 非法：" + cand.context_mode);
      }
      if (cand.kind === "extract" && cand.context_mode === "truncated" && cand.must_abstain !== true) {
        fail(cat, "context_mode='truncated' 裁断压力题必须标 must_abstain=true");
      }
      if (cand.body_sufficiency !== undefined && !BODY_SUFFICIENCY.has(cand.body_sufficiency)) {
        fail(cat, "body_sufficiency 非法：" + cand.body_sufficiency);
      }
      if (cand.auto_open_target !== undefined) {
        if (typeof cand.auto_open_target !== "boolean") fail(cat, "auto_open_target 必须是布尔");
        else if (cand.auto_open_target === true && cand.expected_truth !== false) {
          fail(cat, "auto_open_target=true 仅允许用于 expected_truth === false 的候选");
        }
      }
      if (cand.resolution_expectation !== undefined && !RESOLUTION_EXPECTATIONS.has(cand.resolution_expectation)) {
        fail(cat, "resolution_expectation 非法：" + cand.resolution_expectation);
      }
      if (cand.kind === "extract" && cand.resolved_entity !== undefined && cand.resolved_entity !== null && String(cand.resolved_entity).trim()) {
        const ctxStd = contextFromSpan(item.row, { claim_text: cand.claim_text ?? cand.quote, claim_span: spans }, { contextMode: "standard" });
        const resolved = resolveLocalEntity(item.row, { claim_text: cand.claim_text ?? cand.quote, resolved_entity: cand.resolved_entity }, ctxStd, "standard");
        if (!resolved.entity) {
          fail(cat, "resolved_entity 无法在 ±3 行字幕或视频标题中逐字回指（或属于泛指/裸指标）：" + cand.resolved_entity);
        }
      }
      if (release && cand.kind === "extract") {
        if (cand.resolution_expectation === "resolve_entity" && !String(cand.resolved_entity ?? "").trim()) {
          fail(cat, "发布阶段 resolution_expectation='resolve_entity' 必须填写可逐字回指的 resolved_entity");
        }
        if (cand.policy_version_checked !== targetPolicy) {
          fail(cat, "policy_version_checked 必须锁定为 " + targetPolicy + "（实际 " + String(cand.policy_version_checked ?? "缺失") + "）");
        }
        if (cand.claim_id === row.main_claim_id) {
          if (!cand.context_mode) fail(cat, "发布阶段主断言必须显式标注 context_mode");
          if (!cand.body_sufficiency) fail(cat, "发布阶段主断言必须显式标注 body_sufficiency");
          if (typeof cand.auto_open_target !== "boolean") fail(cat, "发布阶段主断言必须显式标注 auto_open_target");
        }
      }
      if (cand.kind === "extract" && cand.must_abstain !== true && cand.must_abstain !== false) {
        fail(cat, "extract 候选必须写 must_abstain");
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
        if (main.must_abstain !== row.must_abstain) fail(at, "主断言的 must_abstain 与 gold 不一致");
        if (String(main.expected_truth) !== String(row.expected_truth)) fail(at, "主断言的 expected_truth 与 gold 不一致");
      }
    }
  }

  // ---- queries & snapshots ----
  const queryById = new Map();
  for (const q of queries) {
    const at = "queries/" + (q.query_id ?? "?");
    if (!String(q.query_id ?? "").trim()) fail(at, "缺 query_id");
    if (queryById.has(q.query_id)) fail(at, "query_id 重复");
    queryById.set(q.query_id, q);
    if (!String(q.query ?? "").trim()) fail(at, "缺 query");
    if (q.clean_query !== cleanQuery(q.query)) fail(at, "clean_query 与 cleanQuery(query) 不一致");
    if (q.fingerprint !== sha1Boq(q.clean_query)) fail(at, "fingerprint 不匹配");
    if (q.provider !== "bocha") fail(at, "provider 必须是 bocha");
    if (!["main_claim", "supplementary"].includes(q.purpose)) fail(at, "purpose 必须是 main_claim 或 supplementary");
    if (q.purpose === "supplementary" && !String(q.trigger ?? "").trim()) fail(at, "补查必须写 trigger");
    if (/辟谣|正确答案|是否属实|真的吗|假的/.test(q.clean_query)) fail(at, "查询含标签提示");
    if (!sourcesGate) {
      for (const id of q.case_ids ?? []) if (!cases.has(id)) fail(at, "case_ids 引用了不存在的 case：" + id);
    }
    if (q.family_id && !families.has(q.family_id)) fail(at, "family_id 不在 facts.jsonl：" + q.family_id);
    if (q.snapshot_id && !snapshots.has(q.snapshot_id)) fail(at, "snapshot_id 不存在：" + q.snapshot_id);
  }
  const fingerprintSeen = new Map();
  for (const q of queries) {
    if (fingerprintSeen.has(q.fingerprint)) fail("queries/" + q.query_id, "同一查询重复登记：" + q.clean_query);
    fingerprintSeen.set(q.fingerprint, q.query_id);
  }

  const snapByCleanQuery = new Map();
  for (const [id, snap] of snapshots) {
    const at = "snapshots/" + id;
    if (snap.snapshot_id !== id) fail(at, "snapshot_id 与文件名不一致");
    if (snap.provider !== "bocha") fail(at, "provider 必须是 bocha");
    if (snap.clean_query !== cleanQuery(snap.query ?? "")) fail(at, "clean_query 与 query 不一致");
    if (snap.clean_query) snapByCleanQuery.set(snap.clean_query, snap);
    if (!snap.http || typeof snap.http.ok !== "boolean") fail(at, "缺 http 回执");
    const raw = Array.isArray(snap.raw_entries) ? snap.raw_entries : null;
    const cands = Array.isArray(snap.candidates) ? snap.candidates : null;
    if (!raw || !cands) fail(at, "缺 raw_entries 或 candidates");
    else {
      if (snap.sha256?.raw_entries !== sha256(JSON.stringify(raw))) fail(at, "raw_entries 哈希不符");
      if (snap.sha256?.candidates !== sha256(JSON.stringify(cands))) fail(at, "candidates 哈希不符");
      const rawIndex = new Set(raw.map((e) => e.index));
      for (const c of cands) if (!rawIndex.has(c.index)) fail(at, "candidate.index 未指向原始条目：" + c.index);
      if (cands.length > raw.length) fail(at, "正式候选多于原始条目");
    }
    if (!/^\d{4}-\d{2}-\d{2}T/.test(String(snap.captured_at ?? ""))) fail(at, "captured_at 必须是 UTC ISO 时间");
  }

  // ---- evidence-labels ----
  const labelsByTask = new Map();
  for (const label of labels) {
    const at = "labels/" + (label.label_id ?? "?");
    if (!String(label.annotator ?? "").trim()) fail(at, "缺 annotator");
    if (!STANCES.has(label.stance)) fail(at, "stance 不在枚举内：" + label.stance);
    if (!ROLES.has(label.source_role)) fail(at, "source_role 不在枚举内");
    if (typeof label.claim_text !== "string" || !label.claim_text.trim()) fail(at, "缺 claim_text");
    const caseRow = cases.get(label.case_id)?.row;
    if (!caseRow && !sourcesGate) fail(at, "case 不存在：" + label.case_id);
    else if (caseRow && label.input_version && label.input_version !== inputVersionOf(caseRow)) {
      fail(at, "标注基于旧版输入（input_version 不一致）");
    }
    const snap = snapshots.get(label.snapshot_id);
    if (!snap) { fail(at, "snapshot 不存在：" + label.snapshot_id); continue; }
    const taskKey = label.case_id + "/" + label.claim_id + "/" + label.snapshot_id;
    if (!labelsByTask.has(taskKey)) labelsByTask.set(taskKey, []);
    labelsByTask.get(taskKey).push(label);

    const insufficient = label.gap && label.gap.decisive_gap;
    const entry = (snap.candidates ?? []).find((c) => c.index === label.entry_index);
    if (!entry) {
      if (insufficient && (label.entry_index === 0 || label.entry_index === null)) continue;
      fail(at, "entry_index 不在正式候选内：" + label.entry_index);
      continue;
    }
    if (label.quote) {
      const frozenBody = lookupFrozenBody(bodies, entry.url);
      const bodyParas = frozenBody?.ok && Array.isArray(frozenBody.paragraphs) ? frozenBody.paragraphs : [];
      const hay = [entry.title, entry.snippet, entry.summary, entry.site, ...bodyParas].filter(Boolean).join("\n");
      if (!hay.includes(label.quote) && !normaliseSpace(hay).includes(normaliseSpace(label.quote))) {
        fail(at, "引文不能逐字回指该条目（摘要或冻结正文）");
      }
    }
  }

  // ---- family_id 零跨组闸门 ----
  const { caseSide, familySides } = collectFamilySplitSides(dir, gold, extractionList, verificationList, fail);
  const crossSplitFamilies = [];
  for (const [fid, sides] of familySides) {
    if (sides.size > 1) {
      crossSplitFamilies.push(fid);
      fail("split/" + fid, "同一 family_id 严禁跨 dev/holdout：" + [...sides].join(" + "));
    }
  }
  if (release) {
    const devUrls = new Set();
    const holdUrls = new Set();
    for (const [fid, fact] of families) {
      const side = [...(familySides.get(fid) ?? [])][0];
      const url = fact?.source?.url ? canonicalLeakUrl(fact.source.url) : null;
      if (!side || !url) continue;
      if (side === "dev") devUrls.add(url);
      else if (side === "holdout") holdUrls.add(url);
    }
    for (const url of devUrls) {
      if (holdUrls.has(url)) fail("split/source_url", "dev 与 holdout 共用同一出处 URL：" + url);
    }
  }

  // ---- Source-First 写前来源政策硬闸门（--sources-gate）----
  const sourcesGateStats = { families_checked: 0, passed: 0, failed_no_snapshot: 0, failed_only_low_tier: 0, failed_no_decisive_match: 0 };
  if (sourcesGate) {
    if (!facts.length) fail("sources-gate", "facts.jsonl 为空");
    for (const fact of facts) {
      if (fact.truth === null || fact.abstain === true) continue;
      sourcesGateStats.families_checked += 1;
      const relatedCases = new Set(gold.filter((g) => g.family_id === fact.family_id).map((g) => g.case_id));
      const matchedQueries = queries.filter((q) =>
        q.family_id === fact.family_id
        || (fact.query_ids ?? []).includes(q.query_id)
        || (q.case_ids ?? []).some((cid) => relatedCases.has(cid)));
      const famSnaps = [];
      for (const q of matchedQueries) {
        const snap = (q.snapshot_id ? snapshots.get(q.snapshot_id) : null) ?? snapByCleanQuery.get(q.clean_query);
        if (snap) famSnaps.push({ query: q, snap });
      }
      if (!famSnaps.length) {
        sourcesGateStats.failed_no_snapshot += 1;
        fail("sources-gate/" + fact.family_id, "未找到已录制快照");
        continue;
      }
      let hasTier12 = false;
      let hasDecisive = false;
      for (const { query, snap } of famSnaps) {
        if (snap.http?.ok !== true) continue;
        const claimForPolicy = {
          text: [fact.conditions?.subject, fact.statement, query?.clean_query].filter(Boolean).join(" "),
          kind: "claim",
          context: { entity: fact.conditions?.subject ?? null, title: fact.statement },
        };
        for (const cand of snap.candidates ?? []) {
          const info = factSourceFor(cand, claimForPolicy, catalog);
          if (info.tier > 2) continue;
          hasTier12 = true;
          const frozenBody = lookupFrozenBody(bodies, cand.url);
          if (candidateMatchesFact(cand, fact, frozenBody)) {
            hasDecisive = true;
          }
        }
      }
      if (!hasTier12) {
        sourcesGateStats.failed_only_low_tier += 1;
        fail("sources-gate/" + fact.family_id, "快照中没有任何 tier <= 2 正式候选（" + targetPolicy + "）");
      } else if (!hasDecisive) {
        sourcesGateStats.failed_no_decisive_match += 1;
        fail("sources-gate/" + fact.family_id, "tier <= 2 候选摘要与冻结正文中均未逐字命中关键要素（acceptable_equivalents / 关键数字）");
      } else {
        sourcesGateStats.passed += 1;
      }
    }
  }

  // ---- 任务级校验（--lists 或 --release 或存在 VERIFICATION-LIST.jsonl 时）----
  const stats = {
    policy: targetPolicy,
    cases: cases.size,
    families: families.size,
    facts: facts.length,
    queries: queries.length,
    snapshots: snapshots.size,
    bodies: bodies.bySha1.size,
    cross_split_families: crossSplitFamilies.length,
    sources_gate: sourcesGateStats,
    extraction: {
      dev: { total_cases: 0, regular: 0, controlled_ab: 0, natural: 0, hard_case: 0, abstain_control: 0, extract_cands: 0, reject_cands: 0 },
      holdout: { total_cases: 0, regular: 0, controlled_ab: 0, natural: 0, hard_case: 0, abstain_control: 0, extract_cands: 0, reject_cands: 0 },
    },
    verification: {
      total: verificationList.length,
      pending: 0,
      gold_row_total: 0,
      gold_row_directional: 0,
      only_low_tier: { dev: 0, holdout: 0, total: 0 },
      only_tier3_evidence: { dev: 0, holdout: 0, total: 0 },
      auto_open_target: { dev: 0, holdout: 0, valid_dev: 0, valid_holdout: 0, total: 0, c_ge_2: 0, single_tier1: 0, failed_independence: 0 },
      dev: { true: 0, false: 0, abstain: 0, pending: 0, protection_standard: 0, truncated: 0, body_fills_gap: 0, insufficient_even_with_body: 0, snippet_sufficient: 0 },
      holdout: { true: 0, false: 0, abstain: 0, pending: 0, protection_standard: 0, truncated: 0, body_fills_gap: 0, insufficient_even_with_body: 0, snippet_sufficient: 0 },
    },
  };

  if (extractionList.length) {
    const seenCase = new Set();
    for (const row of extractionList) {
      const at = "EXTRACTION-LIST/" + (row.case_id ?? "?");
      if (seenCase.has(row.case_id)) fail(at, "case_id 重复");
      seenCase.add(row.case_id);
      if (!Array.isArray(row.extract) || !row.extract.length) {
        if (row.layer !== "abstain_control") fail(at, "非 abstain_control 层必须有应抽事实");
        else if (!(row.reject ?? []).length) fail(at, "abstain_control 必须至少列一条应拒句");
      }
      const side = row.side ?? caseSide.get(row.case_id) ?? "dev";
      const bucket = stats.extraction[side];
      if (bucket) {
        bucket.total_cases += 1;
        if (LAYERS.has(row.layer)) bucket[row.layer] += 1;
        if (row.layer === "natural" || row.layer === "controlled_ab") bucket.regular += 1;
        bucket.extract_cands += (row.extract ?? []).length;
        bucket.reject_cands += (row.reject ?? []).length;
      }
    }
  } else if (gold.length) {
    for (const row of gold) {
      const side = row.side ?? caseSide.get(row.case_id) ?? "dev";
      const bucket = stats.extraction[side];
      if (bucket) {
        bucket.total_cases += 1;
        if (LAYERS.has(row.layer)) bucket[row.layer] += 1;
        if (row.layer === "natural" || row.layer === "controlled_ab") bucket.regular += 1;
        bucket.extract_cands += (row.candidates ?? []).filter((c) => c.kind === "extract").length;
        bucket.reject_cands += (row.candidates ?? []).filter((c) => c.kind === "reject").length;
      }
    }
  }

  const reviewedTaskKeys = new Set();
  for (const reviewPath of [join(dir, "runs", "review.jsonl"), join(dir, "review.jsonl")]) {
    for (const row of readJsonl(reviewPath, dir, fail)) {
      if (row.task_id) reviewedTaskKeys.add(String(row.task_id));
      if (row.case_id && row.claim_id && row.snapshot_id) {
        reviewedTaskKeys.add(`${row.case_id}/${row.claim_id}/${row.snapshot_id}`);
      }
    }
  }

  const devSnapTier12Urls = new Map();
  const holdSnapTier12Urls = new Map();
  if (lists || release || verificationList.length) {
    if ((lists || release) && !extractionList.length) fail("lists", "缺 EXTRACTION-LIST.jsonl");
    if ((lists || release) && !verificationList.length) fail("lists", "缺 VERIFICATION-LIST.jsonl");
    const seenTask = new Set();
    const unmergedRootLabelTasks = [];
    for (const task of verificationList) {
      const at = "VERIFICATION-LIST/" + (task.task_id ?? "?");
      if (!task.task_id || seenTask.has(task.task_id)) fail(at, "task_id 缺失或重复");
      seenTask.add(task.task_id);
      const side = task.side ?? caseSide.get(task.case_id) ?? "dev";
      const sideBucket = stats.verification[side] ?? stats.verification.dev;
      const expSnippet = task.expected_snippet ?? task.expected;
      const expBody = task.expected_body ?? null;
      if (!EXPECTED_MODES.has(expSnippet)) fail(at, "expected / expected_snippet 非法：" + expSnippet);
      if (expBody !== null && !EXPECTED_MODES.has(expBody)) fail(at, "expected_body 非法：" + expBody);
      if (expBody === null && !String(task.body_mode_note ?? "").trim()) {
        fail(at, "expected_body 不能为空（除确有 body_mode_note 说明正文不可评估的特例外，须显式写 true/false/abstain）");
      }
      if ((expSnippet === "true" || expSnippet === "false") && expBody !== null && task.body_sufficiency !== "snippet_sufficient") {
        fail(at, "摘要模式已定向（true/false）的任务，body_sufficiency 必须为 snippet_sufficient（当前 " + String(task.body_sufficiency ?? "缺失") + "）");
      }
      if (task.context_mode !== undefined && !CONTEXT_MODES.includes(task.context_mode)) fail(at, "context_mode 非法：" + task.context_mode);
      if (task.body_sufficiency !== undefined && !BODY_SUFFICIENCY.has(task.body_sufficiency)) fail(at, "body_sufficiency 非法：" + task.body_sufficiency);
      if (task.snapshot_id && !task.snapshot_hash) fail(at, "有快照的任务必须带有序候选哈希");
      if (!task.claim_text) fail(at, "缺 claim_text");

      const ctxMode = task.context_mode ?? "standard";
      if (!task.context || typeof task.context !== "object") {
        fail(at, "缺锁定上下文 context（须由 locked-input-v2 构造）");
      } else {
        const hasNeighbours = Array.isArray(task.context.neighbours)
          && task.context.neighbours.some((n) => typeof n === "string" && n.trim().length > 0);
        if (ctxMode === "standard") {
          const hasLines = Array.isArray(task.context.lines) && task.context.lines.length >= 1;
          if (!hasLines || !hasNeighbours) {
            fail(at, "standard 任务上下文为空（context.lines 或 neighbours 缺失，疑似未传 claim_span）");
          }
        } else if (ctxMode === "truncated" && !hasNeighbours) {
          fail(at, "truncated 任务邻句上下文为空（context.neighbours 缺失，疑似未传 claim_span）");
        }
      }
      if (task.context_source !== undefined || release) {
        const hasSrcLines = Array.isArray(task.context_source?.lines) && task.context_source.lines.length >= 1;
        const hasSrcIds = Array.isArray(task.context_source?.line_ids) && task.context_source.line_ids.length >= 1;
        if (!hasSrcLines || !hasSrcIds) {
          fail(at, "context_source.lines 或 line_ids 缺失（疑似未传 claim_span）");
        }
      }
      if (task.gold_linked === false || (release && task.gold_linked !== true)) {
        fail(at, "VERIFICATION-LIST 未关联金标（gold_linked !== true，疑似未传 claim_span）");
      }

      if (ctxMode === "truncated" && (expSnippet !== "abstain" || (expBody !== null && expBody !== "abstain"))) {
        fail(at, "context_mode='truncated' 裁断压力题必须满足 expected_snippet='abstain' 且 expected_body='abstain'");
      }

      const goldRow = goldById.get(task.case_id) ?? null;
      const goldCand = (goldRow?.candidates ?? []).find((c) => c.claim_id === task.claim_id) ?? null;
      if (goldCand?.resolution_expectation === "defer_ambiguous"
        && (["true", "false"].includes(expSnippet) || ["true", "false"].includes(expBody))) {
        fail(at, "defer_ambiguous 歧义候选不应进入定向 true/false 核验任务");
      }

      const isPending = expSnippet === "pending" || expBody === "pending";
      if (isPending) stats.verification.pending += 1;
      if (task.expected_source === "gold-row") {
        stats.verification.gold_row_total += 1;
        if (expSnippet === "true" || expSnippet === "false" || expBody === "true" || expBody === "false") {
          stats.verification.gold_row_directional += 1;
          fail(at, "严禁 gold-row 未审直通定向题");
        }
      }

      // 计入分片与分层统计（以主要有效预期为准：若 snippet=abstain 且 body_fills_gap 则按 body 真值计入定向配额）
      const primaryExpected = (task.body_sufficiency === "body_fills_gap" && (expBody === "true" || expBody === "false"))
        ? expBody
        : expSnippet;
      if (primaryExpected === "true") sideBucket.true += 1;
      else if (primaryExpected === "false") sideBucket.false += 1;
      else if (primaryExpected === "abstain") sideBucket.abstain += 1;
      else if (primaryExpected === "pending") sideBucket.pending += 1;

      if (ctxMode === "truncated") {
        if (expSnippet === "abstain" && (expBody === null || expBody === "abstain")) sideBucket.truncated += 1;
      } else if (primaryExpected === "abstain") {
        sideBucket.protection_standard += 1;
      }
      if (task.body_sufficiency && Object.hasOwn(sideBucket, task.body_sufficiency)) {
        sideBucket[task.body_sufficiency] += 1;
      }

      const snap = task.snapshot_id ? snapshots.get(task.snapshot_id) : null;
      if (!snap) {
        if (expSnippet !== "abstain" || task.gap?.type !== "zero_candidates") fail(at, "snapshot 不存在：" + task.snapshot_id);
        if (task.body_sufficiency === "insufficient_even_with_body") {
          fail(at, "insufficient_even_with_body 不适用于无快照任务（请标为 not_applicable，至少需 1 条 tier <= 2 候选）");
        }
        continue;
      }
      const cands = snap.candidates ?? [];
      if (cands.length > 0 && (labelsByTask.get(task.task_id)?.length ?? 0) > 0 && !rootLabelTasks.has(task.task_id)) {
        unmergedRootLabelTasks.push(task.task_id);
      }
      const claimForPolicy = { text: task.claim_text, kind: "claim", context: task.context ?? null };
      const fact = goldRow?.family_id ? families.get(goldRow.family_id) : null;
      const candTiers = cands.map((c) => ({ cand: c, fs: factSourceFor(c, claimForPolicy, catalog) }));
      const tier12 = candTiers.filter((x) => x.fs.tier <= 2);
      const targetUrlMap = side === "dev" ? devSnapTier12Urls : side === "holdout" ? holdSnapTier12Urls : null;
      if (targetUrlMap) {
        for (const { cand } of tier12) {
          const u = canonicalLeakUrl(cand.url);
          if (!u) continue;
          if (!targetUrlMap.has(u)) targetUrlMap.set(u, new Set());
          targetUrlMap.get(u).add(task.case_id);
        }
      }
      const allTaskLabels = labelsByTask.get(task.task_id) ?? [];

      // 1) 来源政策硬闸门：摘要模式定向题
      if (expSnippet === "true" || expSnippet === "false") {
        if (!tier12.length) {
          stats.verification.only_low_tier[side] += 1;
          stats.verification.only_low_tier.total += 1;
          fail(at, "only_low_tier：摘要模式定向题快照没有任何 tier <= 2 候选（" + targetPolicy + "）");
        } else {
          const wantStance = expSnippet === "true" ? "support" : "contradict";
          const taskLabels = allTaskLabels.filter((l) => l.stance === wantStance);
          if (taskLabels.length) {
            const hasT12Label = taskLabels.some((l) => {
              const hit = candTiers.find((x) => x.cand.index === l.entry_index);
              return hit && hit.fs.tier <= 2 && l.evidence !== "web_body";
            });
            if (!hasT12Label) {
              stats.verification.only_tier3_evidence[side] += 1;
              stats.verification.only_tier3_evidence.total += 1;
              fail(at, "only_tier3_evidence：摘要模式定向题仅三档标注支撑，无 tier <= 2 有效证据");
            }
          } else if (allTaskLabels.length > 0 || release) {
            fail(at, "摘要模式定向题缺少任何 " + wantStance + " 立场标注");
          } else if (fact && !tier12.some((x) => candidateMatchesFact(x.cand, fact, null))) {
            fail(at, "摘要模式定向题未找到逐字命中家族关键要素的 tier <= 2 候选");
          }
        }
      }

      // 2) 来源政策硬闸门：冻结正文模式定向题与 body_sufficiency 一致性
      if (expBody === "true" || expBody === "false") {
        const hasBodyOrSnippetT12 = tier12.some((x) => {
          const rec = lookupFrozenBody(bodies, x.cand.url);
          return (rec?.ok && rec.paragraphs?.length) || (fact ? candidateMatchesFact(x.cand, fact, null) : true);
        });
        if (!tier12.length || !hasBodyOrSnippetT12) {
          fail(at, "正文模式定向题缺 tier <= 2 候选或有效冻结正文");
        } else {
          const wantStance = expBody === "true" ? "support" : "contradict";
          const taskLabels = allTaskLabels.filter((l) => l.stance === wantStance);
          if (taskLabels.length) {
            const hasT12Label = taskLabels.some((l) => {
              const hit = candTiers.find((x) => x.cand.index === l.entry_index);
              return hit && hit.fs.tier <= 2;
            });
            if (!hasT12Label) fail(at, "正文模式定向题仅三档标注支撑，无 tier <= 2 有效证据");
            if (task.body_sufficiency === "body_fills_gap") {
              const hasValidWebBodyT12 = taskLabels.some((l) => {
                const hit = candTiers.find((x) => x.cand.index === l.entry_index);
                if (!hit || hit.fs.tier > 2 || l.evidence !== "web_body") return false;
                const rec = lookupFrozenBody(bodies, hit.cand.url);
                return rec?.ok === true && (rec.paragraphs?.length ?? 0) > 0;
              });
              if (!hasValidWebBodyT12) {
                fail(at, "body_fills_gap 缺少指向 ok=true 且 tier <= 2 冻结正文的 web_body " + wantStance + " 标注");
              }
            }
          } else if (allTaskLabels.length > 0 || release || task.body_sufficiency === "body_fills_gap") {
            fail(at, "正文模式定向题缺少任何 " + wantStance + " 立场标注");
          } else if (fact && !tier12.some((x) => candidateMatchesFact(x.cand, fact, lookupFrozenBody(bodies, x.cand.url)))) {
            fail(at, "正文模式定向题 tier <= 2 摘要与冻结正文均未命中家族关键要素");
          }
        }
      }

      if (task.body_sufficiency === "body_fills_gap") {
        if (expSnippet !== "abstain" || !["true", "false"].includes(expBody)) {
          fail(at, "body_fills_gap 必须满足 expected_snippet='abstain' 且 expected_body ∈ {true,false}");
        }
        const hasFrozenT12 = tier12.some((x) => {
          const rec = lookupFrozenBody(bodies, x.cand.url);
          return rec?.ok === true && (rec.paragraphs?.length ?? 0) > 0;
        });
        if (!hasFrozenT12) fail(at, "body_fills_gap 缺少 ok=true 的 tier <= 2 冻结正文");
      } else if (task.body_sufficiency === "insufficient_even_with_body") {
        if (expSnippet !== "abstain" || expBody !== "abstain") {
          fail(at, "insufficient_even_with_body 必须满足 expected_snippet='abstain' 且 expected_body='abstain'");
        }
        if (!tier12.length) {
          fail(at, "insufficient_even_with_body 要求快照至少含 1 条 tier <= 2 候选（空快照或仅三档来源请标为 not_applicable）");
        }
      } else if (task.body_sufficiency === "snippet_sufficient") {
        if (!["true", "false"].includes(expSnippet) || expBody !== expSnippet) {
          fail(at, "snippet_sufficient 要求 expected_snippet 与 expected_body 同为 true 或 false");
        }
      }

      if (ctxMode !== "truncated" && expSnippet === "abstain" && expBody === "abstain") {
        const dirT12Labels = allTaskLabels.filter((l) => {
          if (l.stance !== "support" && l.stance !== "contradict") return false;
          const hit = candTiers.find((x) => x.cand.index === l.entry_index);
          if (!hit || hit.fs.tier > 2) return false;
          if (l.evidence === "web_body") {
            const rec = lookupFrozenBody(bodies, hit.cand.url);
            return rec?.ok === true && (rec.paragraphs?.length ?? 0) > 0;
          }
          return true;
        });
        if (dirT12Labels.length > 0) {
          const dirStances = new Set(dirT12Labels.map((l) => l.stance));
          const compositeKey = `${task.case_id}/${task.claim_id}/${task.snapshot_id}`;
          if (dirStances.size === 1 && !reviewedTaskKeys.has(task.task_id) && !reviewedTaskKeys.has(compositeKey)) {
            const msg = "非截断 abstain/abstain 任务存在一致的 tier <= 2 定向标注（"
              + [...dirStances][0] + " × " + dirT12Labels.length
              + "），但 runs/review.jsonl 无对应覆写裁决留痕（请核实是否漏转定向题，或将覆写理由写入 runs/review.jsonl）";
            if (release) fail(at, msg);
            else warn(at, msg);
          }
        }
      }

      // 3) auto_open_target 独立性闸门（按规划文档字面口径：tier1 >= 1 或不同 independent_group 的 tier2 >= 2；
      //    同时按 factSourceFor.group 规范化去重与逐标注员独立去重，严禁跨标注员拼接 group 名绕过）
      if (task.auto_open_target === true) {
        stats.verification.auto_open_target[side] += 1;
        stats.verification.auto_open_target.total += 1;
        if (expSnippet !== "false" && expBody !== "false") {
          stats.verification.auto_open_target.failed_independence += 1;
          fail(at, "auto_open_target=true 仅允许用于期望为 false 的反驳任务");
        } else {
          const contradictLabels = (labelsByTask.get(task.task_id) ?? []).filter((l) => {
            if (l.stance !== "contradict") return false;
            if (expSnippet === "false" && task.body_sufficiency === "snippet_sufficient") {
              return l.evidence !== "web_body";
            }
            return true;
          });

          const fsTier1 = new Set();
          const fsTier2 = new Set();
          const seenFsIndex = new Set();
          const byAnnotator = new Map();
          for (const l of contradictLabels) {
            const hit = candTiers.find((x) => x.cand.index === l.entry_index);
            if (!hit || hit.fs.tier > 2) continue;
            const fsGroup = hit.fs.group || registrableDomain(hostOf(hit.cand.url)) || hit.cand.url;
            if (!seenFsIndex.has(l.entry_index)) {
              seenFsIndex.add(l.entry_index);
              if (hit.fs.tier === 1) fsTier1.add(fsGroup);
              else if (hit.fs.tier === 2) fsTier2.add(fsGroup);
            }
            const ann = String(l.annotator ?? "").trim() || "_unknown";
            if (!byAnnotator.has(ann)) byAnnotator.set(ann, []);
            byAnnotator.get(ann).push({ label: l, hit, fsGroup });
          }

          const fsTier2Only = [...fsTier2].filter((g) => !fsTier1.has(g));
          const fsAll = new Set([...fsTier1, ...fsTier2]);
          const fsPass = fsTier1.size >= 1 || fsTier2Only.length >= 2;

          const annStats = [];
          for (const [ann, items] of byAnnotator) {
            const annT1 = new Set();
            const annT2 = new Set();
            for (const { label: l, hit, fsGroup } of items) {
              const group = String(l.independent_group ?? "").trim() || fsGroup;
              if (hit.fs.tier === 1) annT1.add(group);
              else if (hit.fs.tier === 2) annT2.add(group);
            }
            const annT2Only = [...annT2].filter((g) => !annT1.has(g));
            const annAll = new Set([...annT1, ...annT2]);
            annStats.push({
              ann,
              t1: annT1.size,
              t2: annT2Only.length,
              allCount: annAll.size,
              pass: annT1.size >= 1 || annT2Only.length >= 2,
            });
          }

          const okIndependence = byAnnotator.size > 0 && fsPass && annStats.every((a) => a.pass);
          if (!okIndependence) {
            stats.verification.auto_open_target.failed_independence += 1;
            const failingAnns = annStats.filter((a) => !a.pass).map((a) => a.ann + "(t1=" + a.t1 + ",t2=" + a.t2 + ")");
            fail(at, "auto_open_target=true 未满足独立反驳闸门（需 tier1 >= 1 或不同 independent_group 的 tier2 >= 2；fs组 tier1="
              + fsTier1.size + ", tier2=" + fsTier2Only.length
              + (failingAnns.length ? "；未通过标注员=" + failingAnns.join("/") : "；无有效标注") + "）");
          } else {
            stats.verification.auto_open_target["valid_" + side] += 1;
            const effectiveGroups = Math.min(fsAll.size, ...annStats.map((a) => a.allCount));
            if (effectiveGroups >= 2) stats.verification.auto_open_target.c_ge_2 += 1;
            else if (fsTier1.size >= 1) stats.verification.auto_open_target.single_tier1 += 1;
          }
        }
      }
    }
    if (release && unmergedRootLabelTasks.length > 0) {
      fail("release/evidence-labels", unmergedRootLabelTasks.length
        + " 道任务的标注仅在 labels/*.jsonl 而未合并入根目录 evidence-labels.jsonl（示例："
        + unmergedRootLabelTasks.slice(0, 5).join(", ") + "）");
    }
  }

  // ---- 发布闸门（--release）----
  if (release) {
    for (const [url, devCases] of devSnapTier12Urls) {
      if (holdSnapTier12Urls.has(url)) {
        const holdCases = holdSnapTier12Urls.get(url);
        fail("split/snapshot_url", "dev 与 holdout 快照共用同一 tier <= 2 候选原件 URL：" + url
          + "（dev=" + [...devCases].slice(0, 3).join(",") + " vs holdout=" + [...holdCases].slice(0, 3).join(",") + "）");
      }
    }
    if (stats.verification.pending > 0) fail("release", "pending 必须为 0（当前 " + stats.verification.pending + "）");
    if (stats.verification.gold_row_total > 0) fail("release", "正式发布集严禁存在 gold-row（当前 " + stats.verification.gold_row_total + "）");
    for (const side of ["dev", "holdout"]) {
      const qExt = V2_QUOTAS[side].extraction;
      const aExt = stats.extraction[side];
      for (const [k, minVal] of Object.entries(qExt)) {
        if ((aExt[k] ?? 0) < minVal) fail("release/" + side + "/extraction", k + " 应 ≥ " + minVal + "，实际 " + (aExt[k] ?? 0));
      }
      const qVer = V2_QUOTAS[side].verification;
      const aVer = stats.verification[side];
      if ((aVer.true ?? 0) < qVer.true) fail("release/" + side + "/verification", "true 应 ≥ " + qVer.true + "，实际 " + (aVer.true ?? 0));
      if ((aVer.false ?? 0) < qVer.false) fail("release/" + side + "/verification", "false 应 ≥ " + qVer.false + "，实际 " + (aVer.false ?? 0));
      if ((stats.verification.auto_open_target["valid_" + side] ?? 0) < qVer.auto_open_target) {
        fail("release/" + side + "/verification", "有效 auto_open_target 应 ≥ " + qVer.auto_open_target + "，实际 " + (stats.verification.auto_open_target["valid_" + side] ?? 0));
      }
      if ((aVer.protection_standard ?? 0) < qVer.protection_standard) {
        fail("release/" + side + "/verification", "完整上下文保护题应 ≥ " + qVer.protection_standard + "，实际 " + (aVer.protection_standard ?? 0));
      }
      if ((aVer.truncated ?? 0) < qVer.truncated) {
        fail("release/" + side + "/verification", "truncated 压力题应 ≥ " + qVer.truncated + "，实际 " + (aVer.truncated ?? 0));
      }
      if ((aVer.body_fills_gap ?? 0) < qVer.body_fills_gap) {
        fail("release/" + side + "/verification", "body_fills_gap 应 ≥ " + qVer.body_fills_gap + "，实际 " + (aVer.body_fills_gap ?? 0));
      }
      if ((aVer.insufficient_even_with_body ?? 0) < qVer.insufficient_even_with_body) {
        fail("release/" + side + "/verification", "insufficient_even_with_body 应 ≥ " + qVer.insufficient_even_with_body + "，实际 " + (aVer.insufficient_even_with_body ?? 0));
      }
    }
  }

  const summary = [
    "目录：" + dir + " · 政策版本：" + targetPolicy,
    "片段 " + stats.cases + " · 家族 " + stats.families + " · 快照 " + stats.snapshots + " · 冻结正文 " + stats.bodies,
    "抽取统计：dev=" + JSON.stringify(stats.extraction.dev) + " · holdout=" + JSON.stringify(stats.extraction.holdout),
    "核验任务 " + stats.verification.total + " · pending=" + stats.verification.pending
      + " · gold-row=" + stats.verification.gold_row_total + "（定向 " + stats.verification.gold_row_directional + "）"
      + " · only_low_tier=" + stats.verification.only_low_tier.total + "（dev " + stats.verification.only_low_tier.dev + " / holdout " + stats.verification.only_low_tier.holdout + "）"
      + " · only_tier3_evidence=" + stats.verification.only_tier3_evidence.total + "（dev " + stats.verification.only_tier3_evidence.dev + " / holdout " + stats.verification.only_tier3_evidence.holdout + "）",
    "auto_open_target：总计 " + stats.verification.auto_open_target.total
      + "（dev " + stats.verification.auto_open_target.dev + " [有效 " + stats.verification.auto_open_target.valid_dev + "]"
      + " / holdout " + stats.verification.auto_open_target.holdout + " [有效 " + stats.verification.auto_open_target.valid_holdout + "]"
      + "；其中满足现行 C>=2 规则 " + stats.verification.auto_open_target.c_ge_2
      + "、单一一档 " + stats.verification.auto_open_target.single_tier1 + "）",
  ];
  if (sourcesGate) {
    summary.push("Source-First 闸门：" + JSON.stringify(sourcesGateStats));
  }
  for (const e of errors) summary.push("ERROR " + e.where + "：" + e.message);
  for (const w of warnings) summary.push("WARN  " + w.where + "：" + w.message);
  summary.push(errors.length ? "校验失败：" + errors.length + " 项错误，" + warnings.length + " 项提醒" : "校验通过：" + warnings.length + " 项提醒");

  return { ok: errors.length === 0, dir, errors, warnings, stats, summary };
}

function isMainModule() {
  if (!process.argv[1]) return false;
  return import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
}

if (isMainModule()) {
  const args = process.argv.slice(2);
  const value = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
  const flag = (name) => args.includes(name);
  const dir = value("--dir", "fixtures/verify-eval/authored-bocha-v2");
  const result = checkAuthoredDatasetV2(dir, {
    sourcesGate: flag("--sources-gate"),
    lists: flag("--lists"),
    release: flag("--release"),
    policy: value("--policy", VERIFY.sourcePolicyVersion),
  });
  const outPath = value("--out", "");
  if (outPath) {
    writeFileSync(resolve(process.cwd(), outPath), JSON.stringify(result, null, 2) + "\n");
  }
  if (flag("--json")) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(result.summary.join("\n"));
  }
  process.exitCode = result.ok ? 0 : 1;
}
