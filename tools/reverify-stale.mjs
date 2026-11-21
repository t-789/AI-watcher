// 批量重核旧结论：把 source_policy_version 落后于当前策略的结论按轮重跑，并给出跑前后逐条对照。
// 用法（DEEPSEEK_API_KEY 在环境里）：
//   node tools/reverify-stale.mjs --data-dir <人工测试库目录> [--content <content_id 前缀>]... [--max-rounds 20]
//                                  [--report <json>] [--markdown <md>] [--fetch-body]
//   node tools/reverify-stale.mjs --from-report <json> --markdown <md>     # 只用已有报告重建表格，不重跑
// 只读打开数据库做快照；写回仍走产品自己的 store/verifier。拒绝在仓库根的 data/ 上运行。
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createStore } from "../src/server/store.js";
import { createAI } from "../src/server/ai.js";
import { createSearch, createSearchChain, createPageReader } from "../src/server/search.js";
import { createVerifier } from "../src/server/verifier.js";
import { VERIFY } from "../src/core/constants.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const options = { contents: [], maxRounds: 20, fetchBody: false };
for (let i = 0; i < args.length; i += 1) {
  const key = args[i];
  if (key === "--fetch-body") { options.fetchBody = true; continue; }
  if (!["--data-dir", "--content", "--max-rounds", "--report", "--markdown", "--from-report"].includes(key)) throw new Error("未知参数：" + key);
  const value = args[i + 1];
  if (!value || value.startsWith("--")) throw new Error(key + " 缺值");
  i += 1;
  if (key === "--data-dir") options.dataDir = value;
  else if (key === "--content") options.contents.push(value);
  else if (key === "--max-rounds") options.maxRounds = Math.max(1, Math.min(60, Number(value) || 20));
  else if (key === "--report") options.report = value;
  else if (key === "--markdown") options.markdown = value;
  else if (key === "--from-report") options.fromReport = value;
}

const clip = (value, max) => { const chars = [...String(value ?? "").replace(/\s+/g, " ").trim()]; return chars.length > max ? chars.slice(0, max).join("") + "…" : chars.join(""); };
const stanceOf = (s) => s.stance + (s.downgraded ? "/" + s.downgraded : "") + (s.basis ? "(" + s.basis + ")" : "") + (s.evidence === "web_body" ? "·正文" : "");
const verdictOf = (v) => (v ? v.verdict + (v.reason ? " / " + v.reason : "") : "-");

function renderMarkdown({ at, policyVersion, dbNote, rounds, rows, summary }) {
  const lines = ["# 旧结论批量重核：跑前 / 跑后逐条状态", "",
    "时间：" + at + "；策略版本 " + policyVersion + "；每轮最多 3 条断言；" + dbNote + "。",
    "「状态」列：**已重核** = 这条结论已按新规则重算；**仍是旧记录** = 这一轮没排到（或超出轮次上限）。",
    "已知限制：同一份通报被多家转载时仍按站点去重，独立来源数可能偏高——本表的「一致」档位也要按这条读。", "",
    "## 汇总", "", "| 项 | 数量 |", "| --- | ---: |",
    "| 待重核结论 | " + summary.total + " |",
    "| 已重核 | " + summary.revalidated + " |",
    "| 仍是旧记录 | " + summary.still_old + " |",
    "| 新出现支持票 | " + summary.recovered_support + " |",
    "| 整句档位变化 | " + summary.verdict_changed + " |", "",
    "## 轮次记账", "",
    "| 视频 | 轮 | 状态 | 已核 | 剩余旧结论 | 耗时 |", "| --- | ---: | --- | ---: | ---: | ---: |"];
  for (const round of rounds) lines.push("| " + clip(round.title, 22) + " | " + round.round + " | " + (round.error ? "失败 " + round.error : round.status ?? "-") + " | " + (round.checked ?? "-") + " | " + round.remaining + " | " + round.elapsed_s + "s |");
  lines.push("", "## 逐条对照", "");
  for (const video of [...new Set(rows.map((row) => row.title))]) {
    lines.push("### " + clip(video, 34), "", "| 断言 | 跑前 | 跑后 | 来源变化 | 状态 |", "| --- | --- | --- | --- | --- |");
    for (const row of rows.filter((item) => item.title === video)) {
      const changes = row.srcDiff ?? row.sources ?? [];
      lines.push("| " + clip(row.claim, 30) + " | " + verdictOf(row.before) + " | " + verdictOf(row.after) + " | " + (changes.join("；") || "无来源判定变化") + " | " + (row.changed ? "已重核" : "仍是旧记录") + " |");
    }
    lines.push("");
  }
  return lines.join("\n").replace(/\n+$/, "") + "\n";
}

function summarize(rows) {
  const count = (predicate) => rows.filter(predicate).length;
  return {
    total: rows.length,
    revalidated: count((row) => row.changed),
    still_old: count((row) => !row.changed),
    recovered_support: count((row) => row.changed && (row.after?.sources ?? []).some((s) => s.stance === "support") && !(row.before.sources ?? []).some((s) => s.stance === "support")),
    verdict_changed: count((row) => row.changed && (row.before.verdict !== row.after?.verdict || row.before.reason !== row.after?.reason)),
  };
}

// ---- 只重建表格：不跑模型 ----
if (options.fromReport) {
  const report = JSON.parse(readFileSync(resolve(options.fromReport), "utf8"));
  const rows = report.rows ?? [];
  const summary = summarize(rows);
  if (options.markdown) {
    mkdirSync(dirname(resolve(options.markdown)), { recursive: true });
    writeFileSync(resolve(options.markdown), renderMarkdown({ at: report.at ?? new Date().toISOString(), policyVersion: report.policy_version ?? VERIFY.sourcePolicyVersion, dbNote: report.db ?? "-", rounds: report.rounds ?? [], rows, summary }));
    console.log("对照：" + resolve(options.markdown));
  }
  console.log("汇总：" + JSON.stringify(summary));
  process.exit(0);
}

if (!options.dataDir) throw new Error("需要 --data-dir（人工测试库目录，不是仓库根的 data/）");
const dir = resolve(options.dataDir);
if (dir === join(root, "data") || dir === join(root, "data", "aiwatcher.db")) throw new Error("拒绝在用户真实库 data/ 上运行");
const dbPath = statSync(dir).isDirectory() ? join(dir, "aiwatcher.db") : dir;
if (!existsSync(dbPath)) throw new Error("找不到数据库：" + dbPath);
if (!process.env.DEEPSEEK_API_KEY) throw new Error("没有 DEEPSEEK_API_KEY：请在已配置 key 的环境里运行");

function snapshot() {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const titles = new Map(db.prepare("select content_id, title from items").all().map((row) => [row.content_id, row.title]));
  const out = new Map();
  for (const row of db.prepare("select content_id, claim_text, verdict, reason, checked_at, result from verifications").all()) {
    let result = null;
    try { result = JSON.parse(row.result); } catch {}
    out.set(row.content_id + "|" + row.claim_text, {
      content_id: row.content_id, title: titles.get(row.content_id) ?? null, claim_text: row.claim_text,
      verdict: row.verdict, reason: row.reason, checked_at: Number(row.checked_at),
      policy_version: result?.source_policy_version ?? null,
      sources: (result?.sources ?? []).map((s) => ({ source_id: s.source_id, url: s.url, title: s.title, stance: s.stance, downgraded: s.downgraded ?? null, basis: s.basis ?? null, evidence: s.evidence ?? null })),
    });
  }
  db.close();
  return out;
}

const before = snapshot();
const staleRows = [...before.values()].filter((entry) => entry.policy_version !== VERIFY.sourcePolicyVersion
  && (!options.contents.length || options.contents.some((prefix) => entry.content_id.startsWith(prefix))));
const staleIds = [...new Set(staleRows.map((entry) => entry.content_id))];
if (!staleIds.length) {
  console.log("没有需要重核的旧结论（策略版本 " + VERIFY.sourcePolicyVersion + "）。");
  process.exit(0);
}
console.log("策略版本 " + VERIFY.sourcePolicyVersion + "；待重核视频 " + staleIds.length + " 条、结论 " + staleRows.length + " 条；每轮最多 3 条断言。");

const search = (() => {
  const make = (name) => createSearch({ provider: name, baseUrl: name === "searxng" ? process.env.SEARXNG_URL || undefined : undefined, cachePath: join(dir, name === "bocha" ? "search-cache-bocha.jsonl" : "search-cache.jsonl") });
  return process.env.BOCHA_API_KEY ? createSearchChain([make("bocha"), make("searxng")]) : make("searxng");
})();
const ai = createAI({ cachePath: join(dir, "ai-cache.jsonl") });
const store = createStore({ file: dbPath, profileId: "ai-watcher" });
// 让"已处理字幕"与历史轮次不挡路：从全部已存字幕重新抽取；旧结论自身也会被 verifier 恢复成候选。
const fresh = { ...store, getVerifyProgress: () => null, getDebug: (kind, id) => (kind === "verify_round" ? [] : store.getDebug(kind, id)) };
const verifier = createVerifier({ store: fresh, ai, search, pageReader: options.fetchBody ? createPageReader() : null, now: () => Date.now() });
const remainingFor = (contentId) => [...snapshot().values()].filter((entry) => entry.content_id === contentId && entry.policy_version !== VERIFY.sourcePolicyVersion).length;

const rounds = [];
for (const contentId of staleIds) {
  const title = before.get([...before.keys()].find((key) => key.startsWith(contentId + "|")))?.title ?? contentId;
  let remaining = remainingFor(contentId);
  for (let round = 1; round <= options.maxRounds && remaining > 0; round += 1) {
    const started = Date.now();
    let error = null;
    try { await verifier.run(contentId, { force: true, trigger: "manual" }); }
    catch (e) { error = String(e?.message ?? e).slice(0, 200); }
    // verifier 的 peek 被屏蔽了，轮次状态从真实库里读
    const last = (store.getDebug?.("verify_round", contentId) ?? []).at(-1) ?? null;
    remaining = remainingFor(contentId);
    rounds.push({ content_id: contentId, title, round, status: last?.status ?? null, checked: last?.checked ?? null, body_fetch: last?.body_fetch ?? null, remaining, elapsed_s: Math.round((Date.now() - started) / 1000), error });
    console.log("  " + String(title ?? "").slice(0, 24) + " · 第 " + round + " 轮 → " + (error ? "失败 " + error : (last?.status ?? "-") + " · 已核 " + (last?.checked ?? "-")) + " · 剩 " + remaining + " 条");
    if (error) break;
  }
}
console.log("模型请求：" + JSON.stringify(ai.stats()));

const after = snapshot();
const rows = staleRows.map((old) => {
  const now = after.get(old.content_id + "|" + old.claim_text) ?? null;
  const changed = Boolean(now) && now.policy_version === VERIFY.sourcePolicyVersion;
  const srcDiff = [];
  for (const a of old.sources ?? []) {
    const b = (now?.sources ?? []).find((s) => s.url === a.url) ?? null;
    if (!b) { srcDiff.push(clip(a.title, 14) + "：" + stanceOf(a) + " → 本轮未再出现"); continue; }
    if (stanceOf(a) === stanceOf(b)) continue;
    srcDiff.push(clip(a.title, 14) + "：" + stanceOf(a) + " → " + stanceOf(b));
  }
  return { title: old.title, claim: old.claim_text, changed, before: old, after: now, srcDiff };
});
const summary = summarize(rows);
const at = new Date().toISOString();
const dbNote = "数据目录 " + dbPath + (options.fetchBody ? "（正文补查开启）" : "（正文补查关闭）");
console.log("汇总：" + JSON.stringify(summary));

if (options.report) {
  mkdirSync(dirname(resolve(options.report)), { recursive: true });
  writeFileSync(resolve(options.report), JSON.stringify({ at, policy_version: VERIFY.sourcePolicyVersion, db: dbNote, rounds, rows, summary }, null, 1));
  console.log("报告：" + resolve(options.report));
}
if (options.markdown) {
  mkdirSync(dirname(resolve(options.markdown)), { recursive: true });
  writeFileSync(resolve(options.markdown), renderMarkdown({ at, policyVersion: VERIFY.sourcePolicyVersion, dbNote, rounds, rows, summary }));
  console.log("对照：" + resolve(options.markdown));
}
