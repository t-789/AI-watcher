// 召回探测：用生产的 createSearch 真打一次博查，告诉你"这条查询能不能把目标权威页搜回来、判成几档"。
// 只写 /tmp 下的探测目录，不碰数据集（不计入数据集 --cap 账本）。
// 用法：zsh -ic 'node tools/probe-recall.mjs --query "…" [--expect <url包含串>] [--who b2]'
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SEARCH } from "../../../../src/core/constants.js";
import { createSearch, cleanQuery } from "../../../../src/server/search.js";
import { factSourceFor } from "../../../../src/core/fact-sources.js";
import { factSourceCatalog } from "../../../../src/server/fact-source-catalog.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const value = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const QUERY = value("--query", "");
const EXPECT = String(value("--expect", "")).trim();
const WHO = value("--who", "probe");
if (!QUERY) { console.error("用法：--query \"…\" [--expect <url包含串>] [--who <名字>]"); process.exit(1); }
const key = String(process.env.BOCHA_API_KEY ?? "").trim();
if (!key) { console.error("缺 BOCHA_API_KEY（请在 zsh -ic 下运行）"); process.exit(1); }

const OUT = resolve("/tmp", "recall-" + WHO);
mkdirSync(join(OUT, "snapshots"), { recursive: true });

let captured = null;
const fetchImpl = async (url, init) => {
  const res = await fetch(url, init);
  const text = await res.text();
  captured = { status: res.status, text };
  return { ok: res.ok, status: res.status, json: async () => JSON.parse(text) };
};
const service = createSearch({ provider: "bocha", fetchImpl, apiKey: key, dailyBudget: 0, cachePath: null });
if (service.mode !== "live") { console.error("检索不可用：" + service.status().reason); process.exit(1); }

const result = await service.search(QUERY);
if (!result.ok) { console.error("检索失败：" + (result.notes?.reason ?? "unknown")); process.exit(2); }
const clean = cleanQuery(QUERY);
const body = captured ? JSON.parse(captured.text) : null;
const rawList = body?.data?.webPages?.value ?? body?.webPages?.value ?? [];
const raw = (Array.isArray(rawList) ? rawList : []).map((item, i) => ({ index: i + 1, url: item.url ?? "", title: (item.name ?? "").slice(0, 300), snippet: item.snippet ?? "", summary: item.summary ?? "" }));
const snapId = "S-" + createHash("sha256").update(clean + "|" + Date.now()).digest("hex").slice(0, 8).toUpperCase();
const snap = {
  snapshot_id: snapId, provider: "bocha", query: QUERY, clean_query: clean,
  captured_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
  http: { ok: true, status: captured?.status ?? null },
  raw_entries: raw,
  candidates: (result.results ?? []).map((r) => {
    const idx = raw.find((e) => e.url.replace(/\/+$/, "") === String(r.url).replace(/\/+$/, ""));
    return { index: idx?.index ?? null, url: r.url, title: r.title, snippet: r.snippet, summary: r.summary ?? null, date: r.published_at ?? null, site: r.site ?? null };
  }),
};
writeFileSync(join(OUT, "snapshots", snapId + ".json"), JSON.stringify(snap, null, 2) + "\n");
appendFileSync(join(OUT, "probes.jsonl"), JSON.stringify({ at: snap.captured_at, query: QUERY, snapshot_id: snapId, candidates: snap.candidates.length }) + "\n");

const claimForPolicy = { text: QUERY, kind: "claim", context: { entity: null, title: QUERY } };
console.log("查询：" + clean + " → " + snapId + "（原始 " + raw.length + " / 候选 " + snap.candidates.length + "）");
let found = false;
for (const c of snap.candidates) {
  const info = factSourceFor(c, claimForPolicy, factSourceCatalog);
  const hit = EXPECT && String(c.url).includes(EXPECT);
  if (hit) found = true;
  console.log("  [t" + info.tier + "]" + (hit ? " <== 目标页" : "") + " " + String(c.url).slice(0, 88));
  console.log("       " + String(c.title ?? "").slice(0, 62) + " || " + String(c.snippet ?? "").slice(0, 80));
}
if (EXPECT) console.log(found ? "结果：目标页已召回" : "结果：目标页未召回（换查询或换页）");
