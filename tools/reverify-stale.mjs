// 批量重核旧结论：把 source_policy_version 落后于当前策略的结论按轮重跑，并给出跑前后逐条对照。
// 用法（DEEPSEEK_API_KEY 在环境里）：
//   node tools/reverify-stale.mjs --data-dir <人工测试库目录> [--content <content_id 前缀>]... [--max-rounds 20]
//                                  [--report <json>] [--markdown <md>] [--fetch-body] [--all]
//   --all：不看策略版本，把选中的视频整体重跑一遍（用于整体体检）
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
import { hasAssessment } from "../src/core/verify.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const options = { contents: [], maxRounds: 20, fetchBody: false };
for (let i = 0; i < args.length; i += 1) {
  const key = args[i];
  if (key === "--fetch-body") { options.fetchBody = true; continue; }
  if (key === "--all") { options.all = true; continue; }
  if (key === "--intro") { options.intro = args[i + 1]; i += 1; continue; }
  if (key === "--refresh") { options.refresh = true; continue; }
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
const stanceOf = (s) => s.stance + (s.fact_exclusion ? "/" + s.fact_exclusion : "") + (s.downgraded ? "/" + s.downgraded : "") + (s.basis ? "(" + s.basis + ")" : "") + (s.evidence === "web_body" ? "·正文" : "");
const verdictOf = (v) => {
  if (!v) return "-";
  const reason = v.assessment ? v.assessment_reason : v.reason;
  return (v.assessment ?? v.verdict) + (reason ? " / " + reason : "");
};
const supportVotes = (value) => (value?.sources ?? []).filter((source) => source.stance === "support" && source.fact_vote !== false);
function resultSummary(value) {
  const current = hasAssessment(value);
  const sources = (current ? value.assessment_sources : value?.sources) ?? [];
  return {
    policy_version: value?.source_policy_version ?? null,
    ...(current ? { assessment: value.assessment, assessment_reason: value.assessment_reason } : {}),
    sources: sources.map(({ source_id, url, title, stance, downgraded, basis, evidence, fact_vote, fact_exclusion }) =>
      ({ source_id, url, title, stance, downgraded, basis, evidence, fact_vote, fact_exclusion })),
  };
}

function renderMarkdown({ at, policyVersion, dbNote, rounds, rows, summary, intro = "" }) {
  const lines = ["# 全库核验复跑：跑前 / 跑后逐条状态", "",
    "时间：" + at + "；策略版本 " + policyVersion + "；每轮最多 3 条断言；" + dbNote + "。",
    ...(rows[0]?.refreshed
      ? ["「状态」列（刷新模式）：**当前规则** = 这条结论现在已是当前策略版本；**仍是旧记录** = 还没轮到。", ""]
      : ["「状态」列：**本次重核** = 这一趟按新规则重算；**已是当前规则** = 上一趟已重算过（无需再跑）；**仍是旧记录** = 没排到（或超出轮次上限）。", ""]),
    "标签（只回述判定依据，不判断对错）：**multi_repost** 判「一致」但支持来源不足 2 个域名（转载存疑）· **derived** 比例由材料算出 · **partial** 有时点/排他说法被降级 · **identity** 靠对象归一/标题补对象 · **conflict** 材料间不一致 · **body** 用了网页正文 · **unavailable** 检索或判断不可用。",
    "已知限制：旧四档记录的来源独立性按当时规则记录。新结论按可识别的原件归组，无法识别的转载关系仍需复核。", "",
    "## 汇总", "", "| 项 | 数量 |", "| --- | ---: |",
    "| 复核结论 | " + summary.total + " |",
    "| 本次重核 | " + summary.revalidated + " |",
    "| 已是当前规则（上一趟重核） | " + (summary.already_current ?? 0) + " |",
    "| 仍是旧记录 | " + summary.still_old + " |",
    "| 新出现支持票 | " + summary.recovered_support + " |",
    "| 整句档位变化 | " + summary.verdict_changed + " |", "",
    ...(intro ? [intro.trim(), ""] : []),
    "## 轮次记账", "",
    "| 视频 | 轮 | 状态 | 已核 | 剩余旧结论 | 耗时 |", "| --- | ---: | --- | ---: | ---: | ---: |"];
  for (const round of rounds) lines.push("| " + clip(round.title, 22) + " | " + round.round + " | " + (round.error ? "失败 " + round.error : round.status ?? "-") + " | " + (round.checked ?? "-") + " | " + round.remaining + " | " + round.elapsed_s + "s |");
  lines.push("", "## 逐条对照", "");
  for (const video of [...new Set(rows.map((row) => row.title))]) {
    lines.push("### " + clip(video, 34), "", "| 断言 | 跑前 | 跑后 | 来源变化 | 标签 | 状态 |", "| --- | --- | --- | --- | --- | --- |");
    for (const row of rows.filter((item) => item.title === video)) {
      const changes = row.srcDiff ?? row.sources ?? [];
      const state = row.refreshed
        ? (row.after?.policy_version === policyVersion ? "当前规则" : "仍是旧记录")
        : row.changed ? "本次重核" : row.after?.policy_version === policyVersion ? "已是当前规则" : "仍是旧记录";
      lines.push("| " + clip(row.claim, 30) + " | " + verdictOf(row.before) + " | " + verdictOf(row.after) + " | " + (changes.join("；") || "无来源判定变化") + " | " + ((row.flags ?? []).join(" ") || "-") + " | " + state + " |");
    }
    lines.push("");
  }
  return lines.join("\n").replace(/\n+$/, "") + "\n";
}

// 扫读标签：只把判定依据回述成短标签，不判断对错（对错留给人工）
const FLAGS = [
  ["multi_repost", (row) => !row.after?.assessment && row.after?.verdict === "consistent" && new Set((row.after?.sources ?? []).filter((s) => s.stance === "support").map((s) => (s.url ?? "").replace(/^https?:\/\/([^/]+).*$/, "$1"))).size < 2],
  ["derived", (row) => (row.after?.sources ?? []).some((s) => s.basis === "derived_ratio")],
  ["partial", (row) => (row.after?.sources ?? []).some((s) => s.downgraded === "partial_coverage")],
  ["identity", (row) => (row.after?.sources ?? []).some((s) => ["cjk_number", "anchor_in_quote", "policy_specifier", "corroborated_case_name", "title"].includes(s.basis))],
  ["conflict", (row) => (row.after?.sources ?? []).some((s) => s.downgraded === "evidence_conflict" || s.downgraded === "ratio_mismatch" || s.downgraded === "metric_mismatch")],
  ["body", (row) => (row.after?.sources ?? []).some((s) => s.evidence === "web_body")],
  ["unavailable", (row) => ["only_low_tier", "no_sources", "judge_unavailable", "search_unavailable", "engines_unresponsive"].includes(row.after?.assessment ? row.after.assessment_reason : row.after?.reason)],
];
const flagsOf = (row) => FLAGS.filter(([, test]) => test(row)).map(([name]) => name);

function summarize(rows, policyVersion = VERIFY.sourcePolicyVersion) {
  const count = (predicate) => rows.filter(predicate).length;
  const current = (row) => row.after?.policy_version === policyVersion;
  return {
    total: rows.length,
    revalidated: count((row) => row.changed),
    already_current: count((row) => !row.changed && current(row)),
    still_old: count((row) => !row.changed && !current(row)),
    recovered_support: count((row) => row.changed && supportVotes(row.after).length > 0 && supportVotes(row.before).length === 0),
    verdict_changed: count((row) => row.changed && verdictOf(row.before) !== verdictOf(row.after)),
  };
}

// ---- 刷新：按当前库重算 after（只读，不跑模型）----
if (options.refresh) {
  if (!options.fromReport || !options.dataDir) throw new Error("--refresh 需要 --from-report 与 --data-dir");
  const report = JSON.parse(readFileSync(resolve(options.fromReport), "utf8"));
  const dir = resolve(options.dataDir);
  const dbPath = statSync(dir).isDirectory() ? join(dir, "aiwatcher.db") : dir;
  const live = (() => {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    const out = new Map();
    for (const row of db.prepare("select content_id, claim_text, verdict, reason, checked_at, result from verifications").all()) {
      let result = null;
      try { result = JSON.parse(row.result); } catch {}
      out.set(row.content_id + "|" + row.claim_text, {
        claim_text: row.claim_text, verdict: row.verdict, reason: row.reason, checked_at: Number(row.checked_at),
        ...resultSummary(result),
      });
    }
    db.close();
    return out;
  })();
  const rows = (report.rows ?? []).map((row) => {
    const key = row.before.content_id + "|" + row.claim;
    const after = live.get(key) ?? null;
    const srcDiff = [];
    for (const a of row.before.sources ?? []) {
      const b = (after?.sources ?? []).find((s) => s.url === a.url) ?? null;
      if (!b) { srcDiff.push(clip(a.title, 14) + "：" + stanceOf(a) + " → 本轮未再出现"); continue; }
      if (stanceOf(a) === stanceOf(b)) continue;
      srcDiff.push(clip(a.title, 14) + "：" + stanceOf(a) + " → " + stanceOf(b));
    }
    const next = { ...row, after, srcDiff, refreshed: true };
    next.flags = flagsOf({ after });
    return next;
  });
  const summary = summarize(rows, report.policy_version ?? VERIFY.sourcePolicyVersion);
  const at = report.at ?? new Date().toISOString();
  if (options.report) writeFileSync(resolve(options.report), JSON.stringify({ ...report, refreshed_at: new Date().toISOString(), rows, summary }, null, 1));
  if (options.markdown) {
    const intro = options.intro ? readFileSync(resolve(options.intro), "utf8") : "";
    mkdirSync(dirname(resolve(options.markdown)), { recursive: true });
    writeFileSync(resolve(options.markdown), renderMarkdown({ at, policyVersion: report.policy_version ?? VERIFY.sourcePolicyVersion, dbNote: (report.db ?? "-") + "；表内「跑后」为当前库状态", rounds: report.rounds ?? [], rows, summary, intro }));
    console.log("对照：" + resolve(options.markdown));
  }
  console.log("汇总：" + JSON.stringify(summary));
  process.exit(0);
}

// ---- 只重建表格：不跑模型 ----
if (options.fromReport) {
  const report = JSON.parse(readFileSync(resolve(options.fromReport), "utf8"));
  const rows = report.rows ?? [];
  const summary = summarize(rows, report.policy_version ?? VERIFY.sourcePolicyVersion);
  if (options.markdown) {
    mkdirSync(dirname(resolve(options.markdown)), { recursive: true });
    const intro = options.intro ? readFileSync(resolve(options.intro), "utf8") : "";
    writeFileSync(resolve(options.markdown), renderMarkdown({ at: report.at ?? new Date().toISOString(), policyVersion: report.policy_version ?? VERIFY.sourcePolicyVersion, dbNote: report.db ?? "-", rounds: report.rounds ?? [], rows, summary, intro }));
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
      ...resultSummary(result),
    });
  }
  db.close();
  return out;
}

const before = snapshot();
const selected = [...before.values()].filter((entry) => options.contents.length
  ? options.contents.some((prefix) => entry.content_id.startsWith(prefix))
  : options.all || entry.policy_version !== VERIFY.sourcePolicyVersion);
const staleRows = options.all ? selected : selected.filter((entry) => entry.policy_version !== VERIFY.sourcePolicyVersion);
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
// 每一轮到底核了哪些断言：以轮次记录里的 results 为准（不靠策略版本推断，--all 时也能用）
const doneKeys = new Set();
const remainingFor = (contentId) => staleRows.filter((entry) => entry.content_id === contentId && !doneKeys.has(entry.content_id + "|" + entry.claim_text)).length;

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
    const beforeDone = doneKeys.size;
    for (const verdict of Array.isArray(last?.results) ? last.results : []) {
      const text = verdict?.claim?.text;
      if (typeof text === "string" && text) doneKeys.add(contentId + "|" + text);
    }
    const progressed = doneKeys.size > beforeDone;
    remaining = remainingFor(contentId);
    rounds.push({ content_id: contentId, title, round, status: last?.status ?? null, checked: last?.checked ?? null, body_fetch: last?.body_fetch ?? null, remaining, elapsed_s: Math.round((Date.now() - started) / 1000), error });
    console.log("  " + String(title ?? "").slice(0, 24) + " · 第 " + round + " 轮 → " + (error ? "失败 " + error : (last?.status ?? "-") + " · 已核 " + (last?.checked ?? "-")) + " · 剩 " + remaining + " 条");
    if (error) break;
    // 这一轮没把任何一条旧结论变成新规则（抽取/选择每次抽到的句子不同）就停：继续跑只是空转。
    if (!progressed) { console.log("    （本轮没有新完成的旧结论，停止该视频）"); break; }
  }
}
console.log("模型请求：" + JSON.stringify(ai.stats()));

const after = snapshot();
const rows = staleRows.map((old) => {
  const now = after.get(old.content_id + "|" + old.claim_text) ?? null;
  const changed = doneKeys.has(old.content_id + "|" + old.claim_text) && Boolean(now);
  const srcDiff = [];
  for (const a of old.sources ?? []) {
    const b = (now?.sources ?? []).find((s) => s.url === a.url) ?? null;
    if (!b) { srcDiff.push(clip(a.title, 14) + "：" + stanceOf(a) + " → 本轮未再出现"); continue; }
    if (stanceOf(a) === stanceOf(b)) continue;
    srcDiff.push(clip(a.title, 14) + "：" + stanceOf(a) + " → " + stanceOf(b));
  }
  return { title: old.title, claim: old.claim_text, changed, before: old, after: now, srcDiff, flags: flagsOf({ after: now }) };
});
const summary = summarize(rows, VERIFY.sourcePolicyVersion);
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
  const intro = options.intro ? readFileSync(resolve(options.intro), "utf8") : "";
  writeFileSync(resolve(options.markdown), renderMarkdown({ at, policyVersion: VERIFY.sourcePolicyVersion, dbNote, rounds, rows, summary, intro }));
  console.log("对照：" + resolve(options.markdown));
}
