// 来源覆盖表：逐题列出冻结候选的来源档位、职责、转载分组、截断与决定性要素是否可见。
// 只读本地冻结包，不联网、不调模型。呼应计划 §七.2「检查来源覆盖」。
// 用法：node tools/source-coverage.mjs [--dir <数据集目录>] [--out <JSON>]
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { factSourceCatalog } from "../src/server/fact-source-catalog.js";
import { factSourceFor } from "../src/core/fact-sources.js";
import { VERIFY } from "../src/core/constants.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const value = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
const DIR = resolve(process.cwd(), value("--dir", "fixtures/verify-eval/authored-bocha-v1"));
const jsonl = (path) => !existsSync(path) ? [] : readFileSync(path, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
const inputs = new Map(jsonl(join(DIR, "inputs.jsonl")).map((row) => [row.case_id, row]));
const gold = jsonl(join(DIR, "gold.jsonl"));
const indexRows = existsSync(join(DIR, "snapshots", "index.json")) ? JSON.parse(readFileSync(join(DIR, "snapshots", "index.json"), "utf8")) : [];
const snapshots = new Map();
const SNAPS = join(DIR, "snapshots");
if (existsSync(SNAPS)) for (const name of readdirSync(SNAPS)) {
  if (!name.endsWith(".json") || name === "index.json") continue;
  const snap = JSON.parse(readFileSync(join(SNAPS, name), "utf8"));
  snapshots.set(snap.snapshot_id, snap);
}

const norm = (text) => String(text ?? "").toLowerCase().replace(/[\s\u3000：:，,。.、；;（）()「」“”"'|—\-_/]/g, "");
const tokens = (text) => new Set(norm(text));
function jaccard(a, b) {
  let inter = 0;
  for (const ch of a) if (b.has(ch)) inter += 1;
  return inter / (a.size + b.size - inter || 1);
}
const numberStrings = (value) => {
  if (value?.number === null || value?.number === undefined) return [];
  const raw = String(value.number).replace(/\D/g, "");
  const out = [raw];
  for (let i = 0; i + 2 < raw.length; i += 3) out.push(raw.slice(i));
  return [...new Set(out)].filter((s) => s.length >= 2);
};

const rows = [];
const hist = new Map();
const gapNotes = [];
for (const row of gold) {
  if (row.layer === "abstain_control") continue;
  const main = (row.candidates ?? []).find((c) => c.claim_id === row.main_claim_id);
  if (!main) continue;
  const entries = indexRows.filter((item) => (item.case_ids ?? []).includes(row.case_id) && (item.claim_ids ?? []).includes(main.claim_id))
    .sort((a, b) => ((a.purpose ?? "main_claim") === "main_claim" ? -1 : 1) - ((b.purpose ?? "main_claim") === "main_claim" ? -1 : 1));
  if (!entries.length) { gapNotes.push(row.case_id + "：没有可用快照"); continue; }
  const claim = { text: main.quote, context: {} };
  // 该断言可能有多条 arm（主查询 + 预登记补查）：逐个出表，再合并给一行结论
  const arms = entries.map((item) => ({ purpose: item.purpose ?? "main_claim", snapshot_id: item.snapshot_id })).filter((arm) => snapshots.has(arm.snapshot_id));
  if (!arms.length) { gapNotes.push(row.case_id + "：快照文件缺失"); continue; }
  const numbers = numberStrings(main.value);
  const years = [...String(main.time ?? "").matchAll(/(?:19|20)\d{2}/g)].map((m) => m[0]);
  const analyze = (snap) => {
    const groups = [];
    const tiers = { 1: 0, 2: 0, 3: 0, 4: 0, unknown: 0 };
    const candidates = (snap.candidates ?? []).map((c) => {
      const hit = factSourceFor({ url: c.url, title: c.title, snippet: c.snippet }, claim, factSourceCatalog);
      const tier = hit?.tier ?? null;
      tiers[tier ?? "unknown"] += 1;
      const hay = norm([c.title, c.snippet, c.summary].filter(Boolean).join(""));
      const decisive = [...numbers.filter((n) => hay.includes(n)), ...years.filter((y) => hay.includes(y))];
      let group = groups.findIndex((g) => jaccard(tokens(g.anchor), tokens([c.title, c.snippet].join(" "))) >= VERIFY.thresholds.similarityJaccard);
      if (group < 0) { groups.push({ anchor: [c.title, c.snippet].join(" ") }); group = groups.length - 1; }
      return { index: c.index, host: (() => { try { return new URL(c.url).host; } catch { return "-"; } })(), tier, publisher: hit?.publisher ?? null,
        group: group + 1, decisive_hits: [...new Set(decisive)], url: c.url, title: c.title };
    });
    const tier2Groups = new Set(candidates.filter((c) => c.tier === 2).map((c) => c.group));
    return { tiers, candidates, groupCount: groups.length, tier1_count: candidates.filter((c) => c.tier === 1).length, tier2_groups: tier2Groups.size,
      decisive_visible: candidates.some((c) => c.decisive_hits.length),
      decisive_on_voting_source: candidates.some((c) => c.tier <= 2 && c.decisive_hits.length) };
  };
  const perArm = arms.map((arm) => {
    const snap = snapshots.get(arm.snapshot_id);
    return { purpose: arm.purpose, snapshot_id: arm.snapshot_id, query: snap.clean_query, raw: (snap.raw_entries ?? []).length, ...analyze(snap) };
  });
  const voting = perArm.find((arm) => arm.decisive_on_voting_source) ?? perArm[0];
  rows.push({
    case_id: row.case_id, layer: row.layer, expected_truth: row.expected_truth, must_abstain: row.must_abstain,
    arms: perArm.length, snapshot_id: voting.snapshot_id, query: voting.query,
    raw: voting.raw, candidates: voting.candidates.length, truncated: voting.raw > voting.candidates.length,
    tiers: voting.tiers, independent_groups: voting.groupCount, tier1_count: voting.tier1_count, tier2_groups: voting.tier2_groups,
    decisive_visible: perArm.some((arm) => arm.decisive_visible),
    decisive_on_voting_source: perArm.some((arm) => arm.decisive_on_voting_source),
    any_voting_source: perArm.some((arm) => arm.tier1_count > 0 || arm.tier2_groups > 0),
    candidates_detail: voting.candidates, per_arm: perArm.map(({ candidates, ...rest }) => ({ ...rest, candidate_count: candidates.length })),
  });
  for (const arm of perArm) for (const [tier, count] of Object.entries(arm.tiers)) hist.set("tier" + tier, (hist.get("tier" + tier) ?? 0) + count);
}

const lines = [];
lines.push("来源覆盖表：" + DIR);
lines.push("题号 | 层 | arm | 快照 | 原始/候选 | 档位 1/2/3/4 | 独立组 | 决定要素在候选内 | 在可计票来源内");
for (const row of rows) {
  for (const arm of row.per_arm) {
    lines.push([row.case_id, row.layer, arm.purpose, arm.snapshot_id, arm.raw + "/" + arm.candidate_count,
      [arm.tiers[1], arm.tiers[2], arm.tiers[3], arm.tiers[4]].join("/"), arm.groupCount,
      arm.decisive_visible ? "是" : "否", arm.decisive_on_voting_source ? "是" : "否"].join(" | "));
  }
}
lines.push("");
lines.push("候选池档位分布：" + [...hist.entries()].sort().map(([k, v]) => k + "=" + v).join(" "));
const weak = rows.filter((row) => !row.decisive_on_voting_source);
lines.push("决定性要素没有落在可计票来源（tier≤2）里的样本 " + weak.length + "/" + rows.length + "：" + weak.map((row) => row.case_id).join("、"));
const noVote = rows.filter((row) => row.tier1_count === 0 && row.tier2_groups === 0);
lines.push("整份材料没有 tier≤2 来源的样本 " + noVote.length + "/" + rows.length + "：" + noVote.map((row) => row.case_id).join("、"));
if (gapNotes.length) lines.push("缺快照：" + gapNotes.join("；"));
console.log(lines.join("\n"));

const out = resolve(process.cwd(), value("--out", join(DIR, "runs", "source-coverage.json")));
writeFileSync(out, JSON.stringify({ rows, histogram: Object.fromEntries(hist), decisive_missing: weak.map((r) => r.case_id), no_voting_source: noVote.map((r) => r.case_id) }, null, 2) + "\n");
console.log("明细：" + out);
