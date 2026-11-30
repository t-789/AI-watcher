// v2 制题流水线助手（只读写 authored-bocha-v2，不改 tools/ 与 src/）
// 用法：
//   node tools/v2kit.mjs normalize-queries <shard> <in.jsonl> <out.jsonl>
//   node tools/v2kit.mjs facts-lint <facts.jsonl>
//   node tools/v2kit.mjs tiers [--snapshot S-XXXX] [--all] [--claim "<断言文本>"]
//   node tools/v2kit.mjs merge-shards
//   node tools/v2kit.mjs build-lists
//   node tools/v2kit.mjs verdicts <pkg>   （汇总 labels/*-verdicts.jsonl，报告 holdout A/B 分歧）
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { cleanQuery } from "../../../../src/server/search.js";
import { factSourceFor } from "../../../../src/core/fact-sources.js";
import { factSourceCatalog } from "../../../../src/server/fact-source-catalog.js";
import { buildLockedInputV2, loadFrozenBodies, lookupFrozenBody } from "../../../../tools/lib/locked-input-v2.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const argv = process.argv.slice(2);
const cmd = argv[0];
const flag = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : null; };
const jsonl = (p) => existsSync(p) ? readFileSync(p, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : [];
const writeJsonl = (p, rows) => writeFileSync(p, rows.map((r) => JSON.stringify(r)).join("\n") + (rows.length ? "\n" : ""));
const sha256 = (t) => createHash("sha256").update(t).digest("hex");
const sha1 = (t) => createHash("sha1").update(t).digest("hex");
const utc = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
const POLICY = "2026-11-29a";
const SIDE_OK = new Set(["dev", "holdout"]);

function familySplit() {
  const p = join(DIR, "FAMILY-SPLIT.json");
  return existsSync(p) ? JSON.parse(readFileSync(p, "utf8")) : { families: [] };
}
function caseSides() {
  const map = new Map();
  for (const f of familySplit().families ?? []) for (const c of f.cases ?? []) map.set(c, f.side);
  return map;
}
function familySides() {
  const map = new Map();
  for (const f of familySplit().families ?? []) map.set(f.family_id, f.side);
  return map;
}

if (cmd === "normalize-queries") {
  const shard = argv[1];
  const src = argv[2];
  const out = argv[3] ?? src;
  const sideMap = familySides();
  const rows = jsonl(resolve(src));
  const byFam = new Map();
  const emitted = [];
  for (const row of rows) {
    if (!row.query) throw new Error("缺 query：" + JSON.stringify(row).slice(0, 120));
    if (!row.family_id) throw new Error("缺 family_id（--sources-gate 依赖它）");
    if (!/^FAM-[A-Z0-9-]+$/.test(row.family_id)) throw new Error("family_id 形如 FAM-XXX：" + row.family_id);
    const clean = cleanQuery(row.query);
    if (/辟谣|正确答案|是否属实|真的吗|假的/.test(clean)) throw new Error("查询含标签提示：" + clean);
    const n = (byFam.get(row.family_id) ?? 0) + 1;
    byFam.set(row.family_id, n);
    emitted.push({
      query_id: row.query_id ?? shard + "/" + row.family_id + "/q" + n,
      query: row.query,
      clean_query: clean,
      fingerprint: sha1("bocha|" + clean),
      provider: "bocha",
      purpose: row.purpose ?? "main_claim",
      trigger: row.trigger ?? null,
      registered_at: row.registered_at ?? utc(),
      family_id: row.family_id,
      case_ids: row.case_ids ?? [],
      claim_ids: row.claim_ids ?? [],
      alt_query: row.alt_query ?? null,
      snapshot_id: row.snapshot_id ?? null,
      shard,
      side: row.side ?? sideMap.get(row.family_id) ?? null,
    });
  }
  const seen = new Set();
  for (const r of emitted) {
    if (seen.has(r.fingerprint)) throw new Error("同一查询重复：" + r.clean_query);
    seen.add(r.fingerprint);
  }
  writeJsonl(resolve(out), emitted);
  console.log("已规范化 " + emitted.length + " 条查询 → " + out);
  for (const r of emitted) console.log("  " + r.query_id + " | " + r.clean_query);
}

if (cmd === "facts-lint") {
  const rows = jsonl(resolve(argv[1]));
  const DOMAINS = new Set(["population_economy", "tech_product", "software_version", "science_metrology", "public_system", "space_history"]);
  const ROLES = new Set(["primary", "report", "reference"]);
  const bad = [];
  const seen = new Set();
  for (const [i, f] of rows.entries()) {
    const at = "facts[" + i + "]/" + (f.family_id ?? "?");
    if (!/^FAM-[A-Z0-9-]+$/.test(String(f.family_id ?? ""))) bad.push(at + " family_id 形如 FAM-XXX");
    if (seen.has(f.family_id)) bad.push(at + " family_id 重复");
    seen.add(f.family_id);
    if (!DOMAINS.has(f.domain)) bad.push(at + " domain 不在枚举内：" + f.domain);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(f.checked_at ?? ""))) bad.push(at + " checked_at 形如 YYYY-MM-DD");
    if (typeof f.statement !== "string" || !f.statement.trim()) bad.push(at + " 缺 statement");
    if (![true, false, null].includes(f.truth)) bad.push(at + " truth 只能 true/false/null");
    for (const key of ["publisher", "title", "url", "published_at", "quote", "locator"]) {
      if (typeof f.source?.[key] !== "string" || !f.source[key].trim()) bad.push(at + " source." + key + " 不能为空");
    }
    if (!ROLES.has(f.source?.role)) bad.push(at + " source.role 不在枚举内");
    if (f.source?.url && !/^https?:\/\//.test(f.source.url)) bad.push(at + " source.url 必须 http(s)");
    for (const key of ["subject", "time", "metric", "unit", "scope"]) {
      if (typeof f.conditions?.[key] !== "string" || !f.conditions[key].trim()) bad.push(at + " conditions." + key + " 不能为空（没有也写「无」）");
    }
    if (!Array.isArray(f.acceptable_equivalents)) bad.push(at + " acceptable_equivalents 必须是数组");
    if (!Array.isArray(f.confusable)) bad.push(at + " confusable 必须是数组");
    if (f.truth === null && !String(f.notes ?? "").trim()) bad.push(at + " truth 为 null 时 notes 必须说明");
    if (Array.isArray(f.acceptable_equivalents) && !f.acceptable_equivalents.length && f.truth !== null) {
      bad.push(at + " 建议写 acceptable_equivalents（--sources-gate 的逐字命中靠它）");
    }
  }
  console.log(bad.length ? "facts 校验问题 " + bad.length + " 项：\n  " + bad.join("\n  ") : "facts 校验通过：" + rows.length + " 个家族");
  process.exitCode = bad.length ? 1 : 0;
}

if (cmd === "tiers") {
  const snapDir = join(DIR, "snapshots");
  const want = flag("--snapshot");
  const claimText = flag("--claim") ?? "";
  const names = argv.includes("--all")
    ? readdirSync(snapDir).filter((n) => n.endsWith(".json") && n !== "index.json")
    : [want + ".json"];
  for (const name of names) {
    const snap = JSON.parse(readFileSync(join(snapDir, name), "utf8"));
    console.log("== " + snap.snapshot_id + " | " + snap.clean_query);
    for (const c of snap.candidates ?? []) {
      const info = factSourceFor(c, { text: claimText, kind: "claim", context: { entity: null, title: claimText } }, factSourceCatalog);
      console.log("  [" + c.index + "] tier" + info.tier + " group=" + (info.group ?? "-") + " " + c.url.slice(0, 70));
      console.log("      " + (c.title ?? "").slice(0, 60) + " || " + (c.snippet ?? "").slice(0, 90));
    }
  }
}

if (cmd === "diagnose") {
  const fam = argv[1];
  const fact = jsonl(join(DIR, "facts.jsonl")).find((f) => f.family_id === fam);
  if (!fact) { console.error("没有该家族：" + fam); process.exit(1); }
  const queries = jsonl(join(DIR, "queries.jsonl")).filter((q) => q.family_id === fam);
  const snapDir = join(DIR, "snapshots");
  const needles = [...(fact.acceptable_equivalents ?? []), ...(fact.decisive_tokens ?? [])].map((s) => String(s).replace(/[\s\u3000]/g, "").toLowerCase());
  const bodies = loadFrozenBodies(join(DIR, "bodies"));
  console.log("== " + fam + " | " + fact.domain + " | " + fact.statement.slice(0, 80));
  console.log("   source: " + fact.source.url);
  console.log("   needles: " + needles.join(" / "));
  for (const q of queries) {
    const idx = JSON.parse(readFileSync(join(snapDir, "index.json"), "utf8"));
    const row = idx.find((r) => r.query_id === q.query_id) ?? idx.find((r) => r.clean_query === q.clean_query);
    const snap = row ? JSON.parse(readFileSync(join(snapDir, row.snapshot_id + ".json"), "utf8")) : null;
    console.log("   -- 查询 " + q.query_id + " → " + (snap ? snap.snapshot_id + "（原始 " + (snap.raw_entries ?? []).length + " / 候选 " + (snap.candidates ?? []).length + "）" : "无快照"));
    if (!snap) continue;
    for (const c of snap.candidates ?? []) {
      const info = factSourceFor(c, { text: [fact.conditions?.subject, fact.statement, q.clean_query].filter(Boolean).join(" "), kind: "claim", context: { entity: fact.conditions?.subject ?? null, title: fact.statement } }, factSourceCatalog);
      const body = lookupFrozenBody(bodies, c.url);
      const hay = [c.title, c.snippet, c.summary, ...(body?.ok ? body.paragraphs : [])].filter(Boolean).join(" ").replace(/[\s\u3000]/g, "").toLowerCase();
      const hit = needles.filter((n) => hay.includes(n));
      console.log("     [t" + info.tier + "] hit=" + (hit.length ? hit.join(",") : "-") + " body=" + (body ? (body.ok ? "ok" : "fail") : "none") + " " + c.url.slice(0, 78));
    }
  }
}

if (cmd === "merge-shards") {
  const shardRoot = join(DIR, "shards");
  const only = flag("--only");
  const shardNames = readdirSync(shardRoot).sort()
    .filter((s) => !s.startsWith("b0-goldrow"))
    .filter((s) => !only || s.startsWith(only));
  const readShard = (shard, name) => {
    const p = join(shardRoot, shard, name + ".jsonl");
    return existsSync(p) ? jsonl(p) : [];
  };
  const report = [];
  // facts：按 family_id upsert（子批次是该家族的唯一作者）
  {
    const rootPath = join(DIR, "facts.jsonl");
    const root = jsonl(rootPath);
    const byId = new Map(root.map((r, i) => [r.family_id, i]));
    let added = 0; let updated = 0;
    for (const shard of shardNames) for (const row of readShard(shard, "facts")) {
      if (byId.has(row.family_id)) { root[byId.get(row.family_id)] = row; updated += 1; }
      else { byId.set(row.family_id, root.length); root.push(row); added += 1; }
    }
    // 子批次是它自己家族的最终作者：shard FAMILY-SPLIT 登记过、但该 shard facts 里已不存在的家族要从根上剪掉
    const allShards = readdirSync(shardRoot).sort().filter((s) => !s.startsWith("b0-goldrow"));
    const owner = new Map();
    const ownedFacts = new Map();
    // 只对本轮真正参与合并的 shard 做剪枝：避免读到一个子批次尚未交回的中间态而误删
    const pruneShards = new Set(shardNames);
    for (const shard of allShards) {
      // 只有自带 facts.jsonl 的批次才是这些家族的作者；纯加片批次（如 r6）只登记 cases，不能据此剪家族
      const hasFacts = existsSync(join(shardRoot, shard, "facts.jsonl"));
      const splitPath = join(shardRoot, shard, "FAMILY-SPLIT.json");
      if (hasFacts && existsSync(splitPath)) {
        for (const f of JSON.parse(readFileSync(splitPath, "utf8")).families ?? []) owner.set(f.family_id, shard);
      }
      ownedFacts.set(shard, new Set(readShard(shard, "facts").map((r) => r.family_id)));
    }
    // 换题改名：根 FAMILY-SPLIT 里由某批次来源登记的家族，若该批次 facts 已没有它，视为退休
    const splitNow = JSON.parse(readFileSync(join(DIR, "FAMILY-SPLIT.json"), "utf8"));
    for (const f of splitNow.families ?? []) {
      const m = /batch-(\d+)-(dev|holdout)/.exec(String(f.source ?? ""));
      if (!m) continue;
      const shard = allShards.find((s) => s.startsWith("b" + m[1]) && (m[2] === "holdout" ? s.includes("holdout") : !s.includes("holdout")));
      if (shard && pruneShards.has(shard) && !owner.has(f.family_id)) owner.set(f.family_id, shard);
    }
    const pruned = root.filter((r) => owner.has(r.family_id) && !ownedFacts.get(owner.get(r.family_id)).has(r.family_id));
    const kept = pruned.length ? root.filter((r) => !pruned.includes(r)) : root;
    if (pruned.length) console.log("剪掉已退休家族 " + pruned.length + " 个：" + pruned.map((r) => r.family_id).join(","));
    writeJsonl(rootPath, kept);
    report.push("facts: +" + added + " ~" + updated + " → 共 " + kept.length);
  }
  // queries：按 shard 字段整段替换（子批次删掉的行会一起消失）
  {
    const rootPath = join(DIR, "queries.jsonl");
    let root = jsonl(rootPath);
    let removed = 0; let added = 0;
    for (const shard of shardNames) {
      // 只替换"本批次新写的查询"：v1 迁移查询的 shard 名与新批次会重名（如 b5-holdout），
      // 用 query_id 形态（<shard>/FAM-…/qN）与家族归属双重限定，避免误删迁移数据。
      const shardFamilies = new Set(readShard(shard, "facts").map((r) => r.family_id));
      const before = root.length;
      root = root.filter((r) => !(r.shard === shard && (String(r.query_id ?? "").startsWith(shard + "/FAM-") || shardFamilies.has(r.family_id))));
      removed += before - root.length;
      const rows = readShard(shard, "queries");
      const seen = new Set(root.map((r) => r.fingerprint));
      const seenId = new Set(root.map((r) => r.query_id));
      for (const row of rows) {
        if (seen.has(row.fingerprint) || seenId.has(row.query_id)) continue;
        seen.add(row.fingerprint); seenId.add(row.query_id); root.push(row); added += 1;
      }
    }
    const alive = new Set(jsonl(join(DIR, "facts.jsonl")).map((r) => r.family_id));
    const orphans = root.filter((r) => r.family_id && !alive.has(r.family_id));
    if (orphans.length) {
      root = root.filter((r) => !r.family_id || alive.has(r.family_id));
      console.log("清理孤儿查询 " + orphans.length + " 条（family_id 已不在 facts 中）：" + [...new Set(orphans.map((r) => r.family_id))].join(","));
    }
    writeJsonl(rootPath, root);
    report.push("queries: +" + added + " -" + removed + " → 共 " + root.length);
  }
  // inputs / gold：按 case_id upsert
  for (const name of ["inputs", "gold"]) {
    const rootPath = join(DIR, name + ".jsonl");
    const root = jsonl(rootPath);
    const byId = new Map(root.map((r, i) => [r.case_id, i]));
    let added = 0; let updated = 0;
    for (const shard of shardNames) for (const row of readShard(shard, name)) {
      if (byId.has(row.case_id)) { root[byId.get(row.case_id)] = row; updated += 1; }
      else { byId.set(row.case_id, root.length); root.push(row); added += 1; }
    }
    writeJsonl(rootPath, root);
    report.push(name + ": +" + added + " ~" + updated + " → 共 " + root.length);
  }
  // FAMILY-SPLIT 同步：登记 shard 侧家族，剪掉已退休项
  {
    const splitPath = join(DIR, "FAMILY-SPLIT.json");
    const j = JSON.parse(readFileSync(splitPath, "utf8"));
    const ownedIds = new Set();
    for (const shard of shardNames) {
      const splitPath2 = join(shardRoot, shard, "FAMILY-SPLIT.json");
      if (!existsSync(splitPath2)) continue;
      for (const f of JSON.parse(readFileSync(splitPath2, "utf8")).families ?? []) ownedIds.add(f.family_id);
    }
    const factsNow = new Set(jsonl(join(DIR, "facts.jsonl")).map((r) => r.family_id));
    const before = j.families.length;
    j.families = j.families.filter((f) => !ownedIds.has(f.family_id) || factsNow.has(f.family_id));
    // 换题改名的新家族要能登记进来（旧行已被剪掉时）
    for (const shard of shardNames) {
      const splitPath2 = join(shardRoot, shard, "FAMILY-SPLIT.json");
      if (!existsSync(splitPath2)) continue;
      const tag = "batch-" + String(shard).replace(/^b/, "").replace("-dev", "-dev").replace("-holdout", "-holdout");
      for (const f of JSON.parse(readFileSync(splitPath2, "utf8")).families ?? []) {
        const hit = j.families.find((x) => x.family_id === f.family_id);
        if (hit) { if ((f.cases ?? []).length) hit.cases = [...new Set([...(hit.cases ?? []), ...f.cases])]; continue; }
        if (!factsNow.has(f.family_id)) continue;
        j.families.push({ family_id: f.family_id, side: f.side, domain: f.domain, cases: f.cases ?? [], source: tag, note: f.note ?? null });
      }
    }
    writeFileSync(splitPath, JSON.stringify(j, null, 2) + "\n");
    if (j.families.length !== before) console.log("FAMILY-SPLIT 剪掉 " + (before - j.families.length) + " 条退休家族");
  }
  console.log(report.join("\n"));
}

if (cmd === "fix-label-versions") {
  // 标注文件里的 input_version 一律对齐入库校验器口径（sha256 前 12 位）
  const inputs = jsonl(join(DIR, "inputs.jsonl"));
  const map = new Map(inputs.map((r) => [r.case_id, sha256(r.case_id + "|" + (r.segments ?? []).map((s) => s.t_ms + ":" + s.text).join("|")).slice(0, 12)]));
  let files = 0; let rows = 0;
  for (const dirName of ["labels", "verdicts"]) {
    const d = join(DIR, dirName);
    if (!existsSync(d)) continue;
    for (const name of readdirSync(d)) {
      if (!name.endsWith(".jsonl")) continue;
      const path = join(d, name);
      const list = jsonl(path);
      if (!list.length || !("input_version" in list[0])) continue;
      let changed = 0;
      for (const row of list) {
        const want = map.get(row.case_id);
        if (want && row.input_version !== want) { row.input_version = want; changed += 1; }
      }
      if (changed) { writeJsonl(path, list); files += 1; rows += changed; }
    }
  }
  console.log("对齐 input_version：文件 " + files + " 个 · 行 " + rows);
}

if (cmd === "segment-lint") {
  // 分片内自检：字幕与金标的硬约束（不改根目录），与 check-authored-dataset-v2 同口径
  const dir = resolve(argv[1] ?? ".");
  const inputs = jsonl(join(dir, "inputs.jsonl"));
  const gold = jsonl(join(dir, "gold.jsonl"));
  const bad = [];
  const cps = (t) => Array.from(String(t ?? ""));
  const LAYERS = new Set(["controlled_ab", "natural", "hard_case", "abstain_control"]);
  const seen = new Set();
  const textSeen = new Map();
  const hashes = (segs) => createHash("sha256").update(segs.map((s) => s.text.trim()).join("")).digest("hex");
  for (const row of inputs) {
    const at = "inputs/" + (row.case_id ?? "?");
    if (!/^[A-HJ-NP-Z2-9]{8}$/.test(String(row.case_id ?? ""))) bad.push(at + " case_id 必须是 8 位大写字母数字（不含 I/O/0/1）");
    if (seen.has(row.case_id)) bad.push(at + " case_id 重复");
    seen.add(row.case_id);
    if (!["trial", "main"].includes(row.phase)) bad.push(at + " phase 必须是 trial 或 main");
    if (/辟谣|正确答案|是否属实|假的/.test(String(row.title ?? "") + String(row.description ?? ""))) bad.push(at + " 标题/简介含答案提示词");
    const segs = row.segments ?? [];
    if (segs.length < 3) bad.push(at + " segments 至少 3 行");
    let last = -1;
    const ids = new Set();
    for (const s of segs) {
      if (!/^L\d{2,3}$/.test(String(s.line_id ?? ""))) bad.push(at + " line_id 形如 L01");
      if (ids.has(s.line_id)) bad.push(at + " line_id 重复 " + s.line_id);
      ids.add(s.line_id);
      if (!Number.isInteger(s.t_ms) || s.t_ms <= last) bad.push(at + " t_ms 必须非负且严格递增（" + s.line_id + "）");
      last = s.t_ms;
      if (!String(s.text ?? "").trim()) bad.push(at + " 空字幕行 " + s.line_id);
    }
    const h = hashes(segs);
    if (textSeen.has(h)) bad.push(at + " 与 " + textSeen.get(h) + " 字幕正文完全相同");
    textSeen.set(h, row.case_id);
  }
  for (const row of gold) {
    const at = "gold/" + (row.case_id ?? "?");
    const input = inputs.find((r) => r.case_id === row.case_id);
    if (!input) { bad.push(at + " 没有对应 inputs 条目"); continue; }
    if (!LAYERS.has(row.layer)) bad.push(at + " layer 不在枚举内：" + row.layer);
    const segs = new Map((input.segments ?? []).map((s) => [s.line_id, s.text]));
    const cands = row.candidates ?? [];
    if (!cands.length) bad.push(at + " candidates 为空");
    if (row.layer === "abstain_control") {
      if (row.main_claim_id !== "") bad.push(at + " abstain_control 的 main_claim_id 必须为空串");
      if (row.expected_truth !== null) bad.push(at + " abstain_control 的 expected_truth 必须为 null");
      if (row.family_id) bad.push(at + " abstain_control 不应有 family_id");
      if (cands.some((c) => c.kind !== "reject")) bad.push(at + " abstain_control 候选必须全是 reject");
    } else {
      const main = cands.find((c) => c.claim_id === row.main_claim_id);
      if (!main) bad.push(at + " main_claim_id 不在候选内");
      else if (main.kind !== "extract") bad.push(at + " 主断言必须是 extract");
    }
    for (const c of cands) {
      const cat = at + "/" + (c.claim_id ?? "?");
      if (!["extract", "reject"].includes(c.kind)) bad.push(cat + " kind 必须是 extract 或 reject");
      const spans = c.span ?? [];
      if (!spans.length) bad.push(cat + " 缺 span");
      let joined = "";
      for (const sp of spans) {
        const text = segs.get(sp?.line_id);
        if (text === undefined) { bad.push(cat + " span 指向不存在的行：" + sp?.line_id); continue; }
        const chars = cps(text);
        if (!Number.isInteger(sp.start) || !Number.isInteger(sp.end) || sp.start < 0 || sp.end > chars.length || sp.start >= sp.end) { bad.push(cat + " span 越界：" + sp.line_id); continue; }
        joined += chars.slice(sp.start, sp.end).join("");
      }
      if (joined !== c.quote) bad.push(cat + " quote 与 span 拼出的原文不一致：" + joined + " ≠ " + c.quote);
      if (c.claim_text !== undefined && !String(c.claim_text).includes(String(c.quote))) bad.push(cat + " claim_text 必须逐字包含 quote");
      if (c.kind === "extract" && typeof c.must_abstain !== "boolean") bad.push(cat + " extract 必须写 must_abstain");
      if (c.kind === "reject" && !String(c.reject_reason ?? "").trim()) bad.push(cat + " reject 必须写 reject_reason");
      if (c.auto_open_target === true && c.expected_truth !== false) bad.push(cat + " auto_open_target=true 仅用于 expected_truth=false");
      if (["body_fills_gap", "insufficient_even_with_body"].includes(c.body_sufficiency) && !["standard"].includes(c.context_mode ?? "standard")) bad.push(cat + " " + c.body_sufficiency + " 只用于 standard 上下文");
    }
  }
  const counts = {};
  for (const row of gold) { counts[row.layer] = (counts[row.layer] ?? 0) + 1; }
  const extracts = gold.reduce((n, g) => n + (g.candidates ?? []).filter((c) => c.kind === "extract").length, 0);
  const rejects = gold.reduce((n, g) => n + (g.candidates ?? []).filter((c) => c.kind === "reject").length, 0);
  console.log("片段 " + inputs.length + " · 金标 " + gold.length + " · 层 " + JSON.stringify(counts) + " · extract " + extracts + " / reject " + rejects);
  console.log(bad.length ? "问题 " + bad.length + " 项：\n  " + bad.join("\n  ") : "分片自检通过");
  process.exitCode = bad.length ? 1 : 0;
}

if (cmd === "merge-labels") {
  // 把生效的 labels/*.jsonl 去重合并进根目录 evidence-labels.jsonl（R5 要求：发布任务的标注必须在根文件可查）
  const rootPath = join(DIR, "evidence-labels.jsonl");
  const root = jsonl(rootPath);
  const inputs = jsonl(join(DIR, "inputs.jsonl"));
  const ver = new Map(inputs.map((r) => [r.case_id, sha256(r.case_id + "|" + (r.segments ?? []).map((s) => s.t_ms + ":" + s.text).join("|")).slice(0, 12)]));
  const list = jsonl(join(DIR, "VERIFICATION-LIST.jsonl"));
  const liveCases = new Set(list.map((t) => t.case_id));
  const byId = new Map(root.map((r) => [r.label_id ?? JSON.stringify(r), r]));
  let added = 0; let replaced = 0; let dropped = 0;
  for (const name of readdirSync(join(DIR, "labels")).sort()) {
    if (!name.endsWith(".jsonl") || name.includes("-spans")) continue;
    for (const row of jsonl(join(DIR, "labels", name))) {
      const want = ver.get(row.case_id);
      if (want && row.input_version && row.input_version !== want) { dropped += 1; continue; }
      if (!liveCases.has(row.case_id)) { dropped += 1; continue; }
      const id = row.label_id ?? JSON.stringify(row);
      if (byId.has(id)) { byId.set(id, row); replaced += 1; } else { byId.set(id, row); added += 1; }
    }
  }
  writeJsonl(rootPath, [...byId.values()]);
  console.log("evidence-labels 合拢：新增 " + added + " · 覆盖 " + replaced + " · 丢弃过期/下线 " + dropped + " → 共 " + byId.size);
  process.exitCode = 0;
}

if (cmd === "bind-cases") {
  // Stage B 之后：为每个家族的每条断言只绑「最能支撑它」的那一份快照（tier 最低且逐字命中），
  // 其余查询清空 case_ids/claim_ids，避免同一断言挂 5–8 个快照臂把配额与盲标量撑爆。
  const split = JSON.parse(readFileSync(join(DIR, "FAMILY-SPLIT.json"), "utf8"));
  const famCases = new Map((split.families ?? []).map((f) => [f.family_id, f.cases ?? []]));
  const facts = jsonl(join(DIR, "facts.jsonl"));
  const gold = jsonl(join(DIR, "gold.jsonl"));
  const claimsOfCase = new Map(gold.map((g) => [g.case_id, (g.candidates ?? []).filter((c) => c.kind === "extract").map((c) => c.claim_id)]));
  const queries = jsonl(join(DIR, "queries.jsonl"));
  const index = existsSync(join(DIR, "snapshots", "index.json")) ? JSON.parse(readFileSync(join(DIR, "snapshots", "index.json"), "utf8")) : [];
  const bodies = loadFrozenBodies(join(DIR, "bodies"));
  const snapCache = new Map();
  const snapOf = (id) => {
    if (!snapCache.has(id)) snapCache.set(id, JSON.parse(readFileSync(join(DIR, "snapshots", id + ".json"), "utf8")));
    return snapCache.get(id);
  };
  const needlesOf = (fact) => {
    const list = [...(fact?.acceptable_equivalents ?? []), ...(fact?.decisive_tokens ?? [])]
      .map((x) => String(x).replace(/[\s\u3000]/g, "").toLowerCase()).filter(Boolean);
    return list;
  };
  const scoreQuery = (q, fact) => {
    const row = index.find((r) => r.query_id === q.query_id) ?? index.find((r) => r.clean_query === q.clean_query);
    if (!row) return { score: -1, snapshot: null };
    const snap = snapOf(row.snapshot_id);
    const needles = needlesOf(fact);
    let best = -1;
    for (const c of snap.candidates ?? []) {
      const info = factSourceFor(c, { text: [fact?.conditions?.subject, fact?.statement, q.clean_query].filter(Boolean).join(" "), kind: "claim", context: { entity: fact?.conditions?.subject ?? null, title: fact?.statement } }, factSourceCatalog);
      if (info.tier > 2) continue;
      const body = lookupFrozenBody(bodies, c.url);
      const hay = [c.title, c.snippet, c.summary, ...(body?.ok ? body.paragraphs : [])].filter(Boolean).join(" ").replace(/[\s\u3000]/g, "").toLowerCase();
      const hit = needles.some((n) => hay.includes(n));
      if (hit) best = Math.max(best, 4 - info.tier);
      else best = Math.max(best, info.tier === 1 ? 1 : 1);
    }
    return { score: best, snapshot: row.snapshot_id };
  };
  let bound = 0; let cleared = 0;
  for (const [familyId, cases] of famCases) {
    if (!cases.length) continue;
    const fact = facts.find((f) => f.family_id === familyId) ?? null;
    const famQueries = queries.filter((q) => q.family_id === familyId);
    if (!famQueries.length) continue;
    const claims = [...new Set(cases.flatMap((c) => claimsOfCase.get(c) ?? []))];
    const scored = famQueries.map((q) => ({ q, ...scoreQuery(q, fact) })).sort((a, b) => b.score - a.score);
    const pick = scored[0];
    for (const item of scored) {
      const isPick = item === pick;
      const nextCaseIds = isPick ? cases : [];
      const nextClaimIds = isPick ? claims : [];
      if (JSON.stringify(item.q.case_ids ?? []) !== JSON.stringify(nextCaseIds) || JSON.stringify(item.q.claim_ids ?? []) !== JSON.stringify(nextClaimIds)) {
        item.q.case_ids = nextCaseIds;
        item.q.claim_ids = nextClaimIds;
        if (isPick) bound += 1; else cleared += 1;
      }
    }
  }
  writeJsonl(join(DIR, "queries.jsonl"), queries);
  const unbound = queries.filter((q) => q.family_id && !(famCases.get(q.family_id) ?? []).length).length;
  console.log("绑定主臂查询 " + bound + " 条 · 清空多余臂 " + cleared + " 条 · 家族还没有案例的查询 " + unbound + " 条");
  console.log("下一步：node /Users/liuzy/Desktop/AI-watcher/tools/record-bocha-snapshots.mjs --dir " + DIR + " --reindex");
}

if (cmd === "build-lists") {
  const sideOf = caseSides();
  const inputs = jsonl(join(DIR, "inputs.jsonl"));
  const gold = jsonl(join(DIR, "gold.jsonl"));
  const index = existsSync(join(DIR, "snapshots", "index.json")) ? JSON.parse(readFileSync(join(DIR, "snapshots", "index.json"), "utf8")) : [];
  const snapDir = join(DIR, "snapshots");
  const snapOf = (id) => existsSync(join(snapDir, id + ".json")) ? JSON.parse(readFileSync(join(snapDir, id + ".json"), "utf8")) : null;
  const bodies = loadFrozenBodies(join(DIR, "bodies"));
  const inputOf = (caseId) => inputs.find((r) => r.case_id === caseId) ?? null;

  // 裁决：labels/*-verdicts.jsonl（标注员推荐裁定）+ runs/*-claim-adjudication.json（裁决员终裁）
  const verdicts = new Map();
  const labelsDir = join(DIR, "verdicts");
  const addVerdict = (row, source) => {
    const key = row.case_id + "/" + row.claim_id + "/" + row.snapshot_id;
    const cur = verdicts.get(key) ?? { snippet: new Map(), body: new Map(), gap: null, sources: new Set() };
    if (row.snippet) cur.snippet.set(source, row.snippet);
    if (row.body) cur.body.set(source, row.body);
    if (row.gap) cur.gap = cur.gap ?? row.gap;
    cur.sources.add(source);
    if (!cur.row) cur.row = row;
    verdicts.set(key, cur);
  };
  if (existsSync(labelsDir)) {
    for (const name of readdirSync(labelsDir).sort()) {
      if (!name.endsWith("-verdicts.jsonl")) continue;
      const source = name.replace(/-verdicts\.jsonl$/, "");
      for (const row of jsonl(join(labelsDir, name))) addVerdict(row, source);
    }
  }
  const runsDir = join(DIR, "runs");
  if (existsSync(runsDir)) {
    for (const name of readdirSync(runsDir).sort()) {
      if (!/-claim-adjudication\.json$/.test(name)) continue;
      const rows = JSON.parse(readFileSync(join(runsDir, name), "utf8")).rows ?? [];
      for (const row of rows) {
        if (!["true", "false", "abstain"].includes(row.verdict_snippet)) continue;
        const key = row.case_id + "/" + row.claim_id + "/" + row.snapshot_id;
        const cur = verdicts.get(key) ?? { snippet: new Map(), body: new Map(), gap: null, sources: new Set() };
        cur.snippet = new Map([["adjudicator", row.verdict_snippet]]);
        cur.body = new Map([["adjudicator", row.verdict_body ?? row.verdict_snippet]]);
        cur.gap = row.gap ?? cur.gap;
        cur.sources = new Set(["adjudicator"]);
        verdicts.set(key, cur);
      }
    }
  }
  const resolveVerdict = (key) => {
    const rec = verdicts.get(key);
    if (!rec) return null;
    const pick = (map) => {
      const vals = [...new Set(map.values())];
      return vals.length === 1 ? vals[0] : null;
    };
    const snippet = pick(rec.snippet);
    const body = pick(rec.body);
    if (!snippet) return null;
    return { snippet, body: body ?? snippet, gap: rec.gap, source: rec.sources.has("adjudicator") ? "adjudicator-ruling" : "adjudication" };
  };

  // 抽取清单
  const extraction = [];
  for (const row of gold) {
    const input = inputOf(row.case_id);
    if (!input) { console.log("提醒：gold 行没有 inputs：" + row.case_id); continue; }
    const extract = (row.candidates ?? []).filter((c) => c.kind === "extract").sort((a, b) => (a.priority ?? 9) - (b.priority ?? 9))
      .map((c) => ({ claim_id: c.claim_id, priority: c.priority, quote: c.quote, span: c.span, context: c.context,
        conditions: c.conditions, value: c.value, acceptable_splits: (c.acceptable_splits ?? []).length, is_main: c.claim_id === row.main_claim_id }));
    const reject = (row.candidates ?? []).filter((c) => c.kind === "reject").map((c) => ({ quote: c.quote, span: c.span, reason: c.reject_reason }));
    extraction.push({ case_id: row.case_id, side: sideOf.get(row.case_id) ?? row.side ?? "dev", layer: row.layer, family_id: row.family_id ?? null,
      title: input.title, segments: (input.segments ?? []).length, phase: input.phase,
      extract_count: extract.length, reject_count: reject.length, extract, reject });
  }

  // 核验清单
  const verification = [];
  const missing = [];
  const conflicts = [];
  for (const row of gold) {
    if (row.layer === "abstain_control") continue;
    const caseRow = inputOf(row.case_id);
    if (!caseRow) continue;
    const side = sideOf.get(row.case_id) ?? row.side ?? "dev";
    const claimIds = new Set((row.candidates ?? []).filter((c) => c.kind === "extract").map((c) => c.claim_id));
    for (const k of verdicts.keys()) {
      const parts = k.split("/");
      if (parts[0] === row.case_id) claimIds.add(parts[1]);
    }
    for (const claimId of claimIds) {
      const fromGold = (row.candidates ?? []).find((c) => c.claim_id === claimId && c.kind === "extract");
      const vRec = [...verdicts.entries()].find((e) => e[0].startsWith(row.case_id + "/" + claimId + "/"));
      const vRow = vRec ? vRec[1].row : null;
      const cand = fromGold ?? (vRow ? { claim_id: claimId, kind: "extract", quote: vRow.claim_text, claim_text: vRow.claim_text, span: vRow.span, context_mode: null, body_sufficiency: null, auto_open_target: false } : null);
      if (!cand) continue;
      const arms = index.filter((it) => (it.case_ids ?? []).includes(row.case_id) && (it.claim_ids ?? []).includes(cand.claim_id));
      const extra = [...(cand.snapshot_id ? [cand.snapshot_id] : []),
        ...[...verdicts.keys()].filter((k) => k.startsWith(row.case_id + "/" + cand.claim_id + "/")).map((k) => k.split("/")[2])];
      const useArms = [];
      for (const arm of arms) if (!useArms.some((a) => a.snapshot_id === arm.snapshot_id)) useArms.push(arm);
      for (const id of extra) if (!useArms.some((a) => a.snapshot_id === id)) useArms.push({ snapshot_id: id, purpose: "locked", clean_query: null });
      if (!useArms.length) { missing.push(row.case_id + "/" + cand.claim_id + " 无快照"); continue; }
      for (const arm of useArms) {
        const snap = snapOf(arm.snapshot_id);
        const key = row.case_id + "/" + cand.claim_id + "/" + arm.snapshot_id;
        const verdictRow = verdicts.get(key)?.row ?? null;
        // 与 tools/lib/locked-input-v2.mjs 契约一致：上下文取自 claim_span，实体取自 resolved_entity
        const claim = {
          claim_id: cand.claim_id,
          claim_text: cand.quote,
          claim_span: cand.span ?? null,
          context_mode: cand.context_mode ?? "standard",
          resolved_entity: cand.resolved_entity ?? null,
        };
        const built = buildLockedInputV2({ caseRow, claim, snapshot: snap, goldRow: row, contextMode: cand.context_mode ?? "standard", bodies });
        const mode = cand.context_mode ?? "standard";
        let suff = ["body_fills_gap", "insufficient_even_with_body", "not_applicable"].includes(cand.body_sufficiency) ? cand.body_sufficiency : null;
        const ao = cand.auto_open_target === true; // 以 gold 为唯一权威（裁定文件不再覆盖）
        let expSnippet; let expBody; let expSource; let gap = null;
        const emptySnap = snap && (snap.candidates ?? []).length === 0;
        const decided = resolveVerdict(key);
        if (!decided) { missing.push(key + " 无裁定"); continue; }
        if (emptySnap) {
          expSnippet = "abstain"; expBody = "abstain"; expSource = "snapshot-empty";
          suff = "not_applicable"; // 空快照根本没有权威正文可抓，「正文后仍不足」不成立
          gap = { type: "zero_candidates", kind: (snap.raw_entries ?? []).length ? "filtered_to_zero" : "raw_zero", raw: (snap.raw_entries ?? []).length, candidates: 0 };
        } else if (decided) {
          expSnippet = decided.snippet; expBody = decided.body; expSource = decided.source;
          // 期望值由「摘要/正文两阶段裁定」与 body_sufficiency 一致推出，一律显式落值，禁止留空：
          //   摘要已定向 → 正文不再是独立评估项，snippet_sufficient 且 expected_body === expected_snippet；
          //   摘要 abstain、正文可判 → body_fills_gap；
          //   两阶段都判不了 → 只有「标准上下文 + 快照确有 >=1 条 tier<=2 候选」才记 insufficient_even_with_body
          //   （否则「抓取权威正文后仍不足」这个口径不成立），其余一律 not_applicable。
          if (expSnippet === "true" || expSnippet === "false") {
            suff = "snippet_sufficient";
            expBody = expSnippet;
          } else if (expBody === "true" || expBody === "false") {
            suff = "body_fills_gap";
          } else {
            expBody = "abstain";
            const policyClaim = { text: built.claim_text, kind: "claim", context: built.context ?? null };
            const hasTier12 = (snap?.candidates ?? []).some((c) => factSourceFor(c, policyClaim, factSourceCatalog).tier <= 2);
            suff = (mode === "standard" && hasTier12) ? "insufficient_even_with_body" : "not_applicable";
          }
          if (expSnippet === "abstain") {
            const g = decided.gap ?? (row.gap ?? null);
            gap = { type: "material_insufficient", decisive_gap: g?.decisive_gap ?? "现有材料未覆盖断言所指的对象、口径或时点", why_not_refutable: g?.why_not_refutable ?? "材料与断言不在同一口径，既不能支持也不能反驳" };
          }
        } else {
          const rec = verdicts.get(key);
          if (rec) conflicts.push(key + " → " + [...rec.snippet.entries()].map(([a, v]) => a + ":" + v).join(" vs ") + (rec.body.size > 1 ? "（body: " + [...rec.body.entries()].map(([a, v]) => a + ":" + v).join(" vs ") + "）" : ""));
          else missing.push(key + " 无裁定");
          continue;
        }
        verification.push({
          task_id: key, case_id: row.case_id, side, claim_id: cand.claim_id, is_main: cand.claim_id === row.main_claim_id,
          claim_text: built.claim_text, context: built.context, context_source: built.context_source, scoring_only: built.scoring_only, gold_linked: built.gold_linked,
          snapshot_id: arm.snapshot_id, snapshot_hash: built.ordered_hash, input_hash: built.input_hash,
          snapshot_raw: (snap?.raw_entries ?? []).length, snapshot_candidates: (snap?.candidates ?? []).length,
          purpose: arm.purpose ?? "main_claim", query: arm.clean_query ?? null,
          expected: expSnippet, expected_source: expSource, gap,
          expected_snippet: expSnippet, expected_body: expBody,
          context_mode: mode, body_sufficiency: suff, auto_open_target: ao, policy_version_checked: POLICY,
        });
      }
    }
  }
  // 排除项（来源政策不成立、无法在不改字幕的前提下修复）：verdicts/excluded-tasks.json = { "<task_id>": "原因" }
  const exPath = join(DIR, "verdicts", "excluded-tasks.json");
  const excluded = existsSync(exPath) ? JSON.parse(readFileSync(exPath, "utf8")) : {};
  const beforeEx = verification.length;
  const keptVerification = verification.filter((t) => !excluded[t.task_id]);
  if (keptVerification.length !== beforeEx) {
    console.log("按排除清单剔除 " + (beforeEx - keptVerification.length) + " 题");
    verification.length = 0;
    verification.push(...keptVerification);
  }
  // 覆盖项（正文不可评估等）：verdicts/verification-overrides.json = { "<task_id>": { expected_body, body_mode_note } }
  const ovPath = join(DIR, "verdicts", "verification-overrides.json");
  const overrides = existsSync(ovPath) ? JSON.parse(readFileSync(ovPath, "utf8")) : {};
  for (const task of verification) {
    const ov = overrides[task.task_id];
    if (!ov) continue;
    if ("expected_body" in ov) task.expected_body = ov.expected_body;
    if ("expected_snippet" in ov) { task.expected_snippet = ov.expected_snippet; task.expected = ov.expected_snippet; }
    if (ov.body_mode_note) task.body_mode_note = ov.body_mode_note;
    if (ov.body_sufficiency) task.body_sufficiency = ov.body_sufficiency;
  }
  const prevVer = existsSync(join(DIR, "VERIFICATION-LIST.jsonl")) ? jsonl(join(DIR, "VERIFICATION-LIST.jsonl")) : [];
  if (!argv.includes("--force") && verification.length < prevVer.length) {
    console.error("拒绝写回：新清单 " + verification.length + " 行少于现有 " + prevVer.length + " 行（如确需覆盖加 --force）");
    process.exit(2);
  }
  writeJsonl(join(DIR, "EXTRACTION-LIST.jsonl"), extraction);
  writeJsonl(join(DIR, "VERIFICATION-LIST.jsonl"), verification);
  const byExp = verification.reduce((m, t) => { m[t.expected_snippet] = (m[t.expected_snippet] ?? 0) + 1; return m; }, {});
  console.log("抽取清单 " + extraction.length + " 行 · 核验清单 " + verification.length + " 行 · " + JSON.stringify(byExp));
  if (missing.length) console.log("未生成任务的组合 " + missing.length + "：\n  " + missing.slice(0, 20).join("\n  ") + (missing.length > 20 ? "\n  …" : ""));
  if (conflicts.length) {
    console.error("裁定冲突且无裁决终结 " + conflicts.length + " 题（严禁静默跳过，请先裁决）：");
    for (const c of conflicts) console.error("  " + c);
    process.exitCode = 3;
  }
}

if (cmd === "verdicts") {
  const pkg = argv[1];
  const dir = join(DIR, "labels");
  const rows = existsSync(dir) ? readdirSync(dir).filter((n) => n.includes(pkg) && n.endsWith("-verdicts.jsonl")).sort().flatMap((n) => jsonl(join(dir, n)).map((r) => ({ ...r, _file: n }))) : [];
  const byKey = new Map();
  for (const r of rows) {
    const k = r.case_id + "/" + r.claim_id + "/" + r.snapshot_id;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(r);
  }
  let agree = 0; const diff = [];
  for (const [k, list] of byKey) {
    const vals = [...new Set(list.map((r) => r.snippet))];
    if (vals.length === 1) agree += 1; else diff.push(k + " → " + list.map((r) => r._file + ":" + r.snippet + "/" + r.body).join(" vs "));
  }
  console.log("裁定 " + byKey.size + " 题 · 一致 " + agree + " · 分歧 " + diff.length);
  if (diff.length) console.log("  " + diff.join("\n  "));
}