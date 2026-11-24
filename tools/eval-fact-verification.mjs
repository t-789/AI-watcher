// 在本机只读回放冻结的核验结果和检索缓存，标准输出只含汇总数字。
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SEARCH } from "../src/core/constants.js";
import { factSourceFor, mergeSearchResults, selectFactSources } from "../src/core/fact-sources.js";
import { aggregateFactVerification, aggregateVerdict, groupFactEvidence, hasAssessment, pickPopup } from "../src/core/verify.js";
import { factSourceCatalog } from "../src/server/fact-source-catalog.js";
import { cleanQuery } from "../src/server/search.js";

// --rows=<路径>：另写逐条 JSONL（每条断言的四组结果），标准输出不变。
const flags = process.argv.slice(2).filter((arg) => arg.startsWith("--rows="));
const [snapshotPath, cacheDir, auditDir] = process.argv.slice(2).filter((arg) => !arg.startsWith("--rows="));
if (!snapshotPath || !cacheDir) throw new Error("用法：node tools/eval-fact-verification.mjs <快照库> <冻结缓存目录> [本地审查目录] [--rows=<随行 JSONL>]");
const rowsPath = flags.length ? flags[0].slice("--rows=".length) : null;
const rowLog = [];
const read = (path) => JSON.parse(readFileSync(path, "utf8"));
const keyFor = (query, provider) => createHash("sha1").update(provider + "|" + query).digest("hex");
const cache = new Map();
for (const file of ["search-cache-bocha.jsonl", "search-cache.jsonl"]) {
  const path = join(cacheDir, file);
  if (!existsSync(path)) continue;
  for (const line of readFileSync(path, "utf8").trim().split("\n")) {
    if (!line) continue;
    const row = JSON.parse(line);
    if (typeof row.k !== "string" || !Array.isArray(row.results)) continue;
    if (!cache.has(row.k)) cache.set(row.k, []);
    cache.get(row.k).push(row);
  }
}
for (const rows of cache.values()) rows.sort((a, b) => b.at - a.at);

const VALID_STANCES = new Set(["support", "contradict", "irrelevant"]);
const AUDIT_STANCES = new Map([["支持", "support"], ["反驳", "contradict"], ["无关", "irrelevant"], ["相关但不足", "irrelevant"]]);
const LEGACY_VERDICTS = new Set(["contradicted", "partially_off", "consistent", "undetermined"]);
const SERVICE_FAILURES = new Set(["search_unavailable", "judge_unavailable"]);
const audit = new Map();
if (auditDir) {
  const dossiers = read(join(auditDir, "dossiers.json")).dossiers;
  const labels = new Map([1, 2, 3, 4].flatMap((shard) => read(join(auditDir, "labels-shard-" + shard + ".json"))).map((record) => [record.sid, record]));
  for (const row of dossiers.filter((record) => record.batch === "A" || record.batch === "C")) {
    const label = labels.get(row.sid);
    if (!label) continue;
    const map = new Map();
    const auditPages = (row.blind.cache ?? []).flatMap((batch) => batch.results ?? []);
    const record = (url, entry, source) => {
      const stance = AUDIT_STANCES.get(entry.label);
      if (!url || !stance) return;
      const matching = auditPages.filter((page) => page.url === url);
      const variant = new Set(matching.map(({ title, snippet }) => JSON.stringify([title, snippet])));
      const cached = variant.size === 1 ? matching[0] : null;
      map.set(url, { title: source?.title ?? cached?.title, snippet: source?.snippet || cached?.snippet,
        stance, quote: entry.quote ?? null });
    };
    for (const entry of label.sent_labels) {
      const source = row.blind.sent_sources.find((s) => s.source_id === entry.n);
      record(source?.url, entry, source);
    }
    for (const entry of label.unsent_labels) {
      record(entry.url, entry);
    }
    audit.set(row.content_id + "\0" + row.claim_text, map);
  }
}

function recordedSearches(result, checkedAt) {
  const notes = result.search_notes ?? {};
  if (Array.isArray(notes.search_runs)) return notes.search_runs.filter((run) => run.ok === true && run.results > 0);

  const primary = notes.steps?.find((step) => step.step === "search") ?? {};
  const query = primary.query ?? notes.plan?.query ?? result.claim.query;
  const attempts = Array.isArray(notes.attempts) ? notes.attempts : [];
  const positive = attempts.filter((attempt) => attempt.ok === true && attempt.results > 0);
  const providers = String(result.search_provider ?? "").split("+").filter(Boolean);
  const merge = notes.steps?.find((step) => step.step === "merge");
  const refine = notes.steps?.find((step) => step.step === "refine_search");
  const added = notes.refine?.added ?? merge?.added ?? refine?.results;
  const refineSucceeded = (refine?.ok ?? notes.refine?.ok) === true;
  const usedRefine = Boolean(merge) || (refineSucceeded && (added > 0 || (added == null && notes.stop_reason !== "no_added_evidence")));

  if (usedRefine) {
    const primaryEmpty = primary.ok === false || primary.results === 0 || notes.gap === "no_sources";
    // 老格式仅按顺序记录成功且有候选的调用。主查为空时，唯一这样的调用应属于补查。
    const attributable = positive.length === (primaryEmpty ? 1 : 2);
    const soleProvider = providers.length === 1 ? providers[0] : null;
    const first = attributable && !primaryEmpty ? positive[0] : null;
    const second = attributable ? positive.at(-1) : null;
    const timed = primary.from_cache === false && refine?.from_cache === false &&
      Number.isFinite(primary.at_ms) && Number.isFinite(refine?.at_ms);
    const runs = primaryEmpty ? [] : [{
      query, provider: primary.provider ?? first?.provider ?? soleProvider ?? (positive.length === 0 ? providers[0] : null),
      results: primary.results ?? first?.results, fetched_at: primary.fetched_at,
    }];
    runs.push({
      query: refine?.query ?? notes.refine?.query ?? merge?.queries?.[1],
      provider: refine?.provider ?? notes.refine?.provider ?? second?.provider ?? soleProvider ?? (positive.length === 0 ? providers.at(-1) : null),
      results: Number.isInteger(added) && added > 0 ? added : second?.results,
      fetched_at: refine?.fetched_at,
      latest_at: timed ? checkedAt + Math.max(0, refine.at_ms - primary.at_ms) : checkedAt,
    });
    return runs;
  }

  if (notes.escalation?.added > 0) {
    const runs = positive.map(({ provider, results }) => ({ query, provider, results }));
    // 只凭候选数和服务商名称无法确定备用调用的结果时，保留一个待恢复的调用。
    if (runs.length < 2 && (runs[0]?.provider === notes.escalation.from || runs[0]?.results !== notes.escalation.added)) {
      const extra = providers.filter((provider) => provider !== notes.escalation.from);
      runs.push({ query, provider: extra.length === 1 ? extra[0] : null, results: notes.escalation.added });
    }
    return runs;
  }
  if (positive.length) return positive.map(({ provider, results }) => ({ query, provider, results }));
  if (attempts.length || reasonOf(result) === "no_sources" || primary.ok === false || primary.results === 0) return [];
  return [{ query, provider: primary.provider ?? providers[0], results: primary.results, fetched_at: primary.fetched_at }];
}

function recoverSearch(run, checkedAt, multiple) {
  const query = cleanQuery(run.query);
  if (!run.provider || !query || !Number.isFinite(checkedAt)) return null;
  const entries = cache.get(keyFor(query, run.provider)) ?? [];
  const exact = Number.isFinite(run.fetched_at);
  const upper = run.latest_at ?? checkedAt;
  const window = exact ? entries.filter((row) => row.at === run.fetched_at)
    : entries.filter((row) => row.at <= upper && row.at >= checkedAt - SEARCH.cacheTtlMs);
  const byTime = (at) => window.filter((row) => row.at === at);
  const atReportedTime = !exact && !multiple ? byTime(window[0]?.at) : window;
  const compatible = atReportedTime.filter((row) => !Number.isInteger(run.results) || row.results.length === run.results);
  if (!compatible.length || new Set(compatible.map((row) => JSON.stringify(row.results))).size !== 1) return null;
  return compatible[0].results;
}

function frozenCandidates(result, checkedAt) {
  const runs = recordedSearches(result, checkedAt);
  const restored = runs.map((run) => recoverSearch(run, checkedAt, runs.length > 1)).filter(Boolean);
  const pool = restored.length > 1 ? restored.reduce((all, pages) => mergeSearchResults(all, pages)) : restored[0] ?? [];
  const candidates = new Map(pool.map((candidate) => [candidate.url, candidate]));
  const observed = [...storedSources(result), ...storedRelated(result)];
  const incomplete = restored.length !== runs.length || observed.some((source) => !candidates.has(source.url));
  return {
    candidates, cacheJoined: restored.length > 0,
    poolMissing: incomplete ? (restored.length > 0 ? "partial" : "missing") : null,
  };
}

function storedSources(result) {
  return (hasAssessment(result) ? result.assessment_sources : result.sources) ?? [];
}

function storedRelated(result) {
  return (hasAssessment(result) ? result.assessment_related : result.related) ?? [];
}

const normalizeMaterial = (value) => typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";

function alignsMaterial(source, prior) {
  const expectedTitle = normalizeMaterial(prior.title);
  const expectedSnippet = normalizeMaterial(prior.snippet);
  const expectedQuote = normalizeMaterial(prior.quote);
  const title = normalizeMaterial(source.title);
  const snippet = normalizeMaterial(source.snippet);
  if ((expectedTitle && title !== expectedTitle) || (expectedSnippet && !snippet.startsWith(expectedSnippet))) return false;
  if ((prior.evidence ?? prior.evidence_type) === "web_body") {
    const paragraph = prior.paragraph;
    return Boolean(expectedQuote && Number.isInteger(paragraph?.index) && paragraph?.url &&
      normalizeMaterial(paragraph.clause).includes(expectedQuote));
  }
  if (expectedQuote) return title.includes(expectedQuote) || snippet.includes(expectedQuote);
  return prior.stance === "irrelevant" && Boolean(expectedTitle || expectedSnippet);
}

function fixedStances(sources, evidence, reselect) {
  const judged = [];
  let unread = 0;
  let unmatched = 0;
  for (const source of sources) {
    const prior = evidence.get(source.url);
    if (!VALID_STANCES.has(prior?.stance)) {
      unread++;
      continue;
    }
    if (reselect && !alignsMaterial(source, prior)) {
      unmatched++;
      continue;
    }
    const { stance, quote, scope, downgraded, evidence: type, evidence_type, paragraph, uncovered, unit_note } = prior;
    judged.push({ ...source, stance, quote, scope, downgraded, evidence: type ?? evidence_type, paragraph, uncovered, unit_note });
  }
  return { judged, unread, unmatched };
}

function projectedOldRules({ claim, judged, related, search, judgeOk }) {
  // 只改选源：新一、二档都可给票。旧高档资格仍用旧 tier≤2。
  const independent = groupFactEvidence(judged).flatMap((sources) => {
    const votes = sources.filter((source) => source.stance === "support" || source.stance === "contradict");
    if (new Set(votes.map((source) => source.stance)).size > 1) return [{ ...sources[0], stance: "irrelevant" }];
    const chosen = votes.sort((a, b) => a.tier - b.tier)[0] ?? sources[0];
    return [{ ...chosen, tier: Math.min(chosen.tier, 3) }];
  });
  return aggregateVerdict({ claim, judged: independent, related, search, judgeOk });
}

const outcome = (result) => hasAssessment(result) ? result.assessment : LEGACY_VERDICTS.has(result?.verdict) ? result.verdict : null;
const reasonOf = (result) => hasAssessment(result) ? result.assessment_reason : result?.reason;

function replay(row, result, evidence, { candidates, poolMissing }) {
  const claim = { ...result.claim, plan: result.search_notes?.plan ?? null };
  const oldSet = storedSources(result).map((source, rank) => {
    const cached = candidates.get(source.url);
    const material = cached && alignsMaterial(cached, source) ? { ...source, ...cached } : { ...source, snippet: source.snippet || source.quote };
    const url = (source.evidence ?? source.evidence_type) === "web_body" ? source.paragraph?.url ?? source.url : source.url;
    return { ...material, rank, fact_source: source.fact_source ?? factSourceFor({ ...material, url }, claim, factSourceCatalog) };
  });
  const oldRelated = storedRelated(result).map((source) => ({ ...source, fact_source: factSourceFor(source, claim, factSourceCatalog) }));
  const selected = selectFactSources([...candidates.values()], claim, factSourceCatalog);
  const reason = reasonOf(result);
  const base = {
    claim, checkedAt: row.checked_at, now: row.checked_at,
    search: { ok: reason !== "search_unavailable", reason: result.detail },
    judgeOk: reason !== "judge_unavailable",
  };
  const oldEligible = oldSet.filter((source) => source.fact_source.tier <= 2);
  const oldReference = [...oldRelated, ...oldSet.filter((source) => source.fact_source.tier === 3)];
  const unavailable = SERVICE_FAILURES.has(reason);
  function run(sources, related, aggregate, reselect = false) {
    const { judged, unread, unmatched } = fixedStances(sources, evidence, reselect);
    const missing = reselect ? poolMissing : null;
    // 正式记录了服务失败的样本仍按待补证统计，缺立场的正常样本保持未知。
    if (unavailable) return { result };
    if (unread || unmatched || missing) return { result: null, unread, unmatched, poolMissing: missing };
    return { result: aggregate({ ...base, judged, related }) };
  }
  // 旧选源＋旧聚合的重建：用于和原库实际落下的旧结论逐条对账（来源分档已按新名单，属已知漂移）。
  let rebuilt = null;
  if (!unavailable) {
    const { judged } = fixedStances(oldEligible, evidence, false);
    rebuilt = aggregateVerdict({ ...base, judged, related: oldReference });
  }
  return {
    rebuilt,
    arms: [
      { result },
      run(selected.judged, selected.related, projectedOldRules, true),
      run(oldEligible, oldReference, aggregateFactVerification),
      run(selected.judged, selected.related, aggregateFactVerification, true),
    ],
    newPageCount: selected.judged.filter((source) => !oldSet.some((old) => old.url === source.url)).length,
  };
}

const groupNames = ["基线", "仅选源", "仅聚合", "选源与聚合"];
const summaries = new Map();
const empty = () => ({ total: 0, pending: 0, unknown: 0, unread: 0, unmatched: 0, missing_pool: 0, partial_pool: 0, service_failure: 0,
  no_relevant: 0, added: 0, returned_pending: 0, weakened: 0, popup_candidate: 0 });
function tally(group, arms, { blocked, newPageCount = 0, cacheJoined = false } = {}) {
  if (!summaries.has(group)) summaries.set(group, { rows: groupNames.map(empty), newPages: 0, cacheJoined: 0 });
  const summary = summaries.get(group);
  summary.newPages += newPageCount;
  summary.cacheJoined += Number(cacheJoined);
  const before = outcome(arms[0].result);
  for (const [index, { result, unread = 0, unmatched = 0, poolMissing = null }] of arms.entries()) {
    const dest = summary.rows[index];
    dest.total++;
    dest.unread += unread;
    dest.unmatched += unmatched;
    dest.missing_pool += Number(poolMissing !== null);
    dest.partial_pool += Number(poolMissing === "partial");
    const state = outcome(result);
    if (!state) {
      dest.unknown++;
      continue;
    }
    const pending = state === "undetermined";
    dest.pending += Number(pending);
    dest.service_failure += Number(SERVICE_FAILURES.has(reasonOf(result)));
    dest.no_relevant += Number(reasonOf(result) === "no_relevant");
    dest.added += Number(before === "undetermined" && !pending);
    dest.returned_pending += Number(Boolean(before) && before !== "undetermined" && pending);
    dest.weakened += Number(Boolean(before) && before !== "undetermined" && ["weak_support", "weak_contradict"].includes(state));
    dest.popup_candidate += Number(!blocked && pickPopup([result]) !== null);
  }
}

const db = new DatabaseSync(snapshotPath, { readOnly: true });
try {
  const records = db.prepare("SELECT content_id, claim_text, result, checked_at FROM verifications").all();
  const disputed = new Set(db.prepare("SELECT DISTINCT content_id, claim_text FROM verify_feedback WHERE kind = 'wrong'").all().map((row) => row.content_id + "\0" + row.claim_text));
  for (const row of records) {
    let result = null;
    try { result = JSON.parse(row.result); } catch { /* 保留无法解析的记录及其分母。 */ }
    const group = "库内立场回放 " + (result?.source_policy_version ?? "版本未知");
    if (!result?.claim?.text || !outcome(result)) {
      tally(group, groupNames.map(() => ({ result: null })));
      continue;
    }
    const recordKey = row.content_id + "\0" + row.claim_text;
    const frozen = frozenCandidates(result, row.checked_at);
    const evidence = new Map(storedSources(result).map((source) => [source.url, source]));
    const { arms, newPageCount, rebuilt } = replay(row, result, evidence, frozen);
    const metadata = { blocked: result.gate_override || result.user_disputed || disputed.has(recordKey),
      cacheJoined: frozen.cacheJoined, newPageCount };
    tally(group, arms, metadata);
    if (rowsPath) rowLog.push({
      content_id: row.content_id, claim_text: row.claim_text, group, policy: result.source_policy_version ?? null,
      before: { schema: hasAssessment(result) ? "v2" : "legacy", state: outcome(result), reason: reasonOf(result) },
      cache_joined: frozen.cacheJoined, pool_missing: frozen.poolMissing ?? null, new_pages: newPageCount, blocked: metadata.blocked,
      rebuilt_old: rebuilt ? { state: outcome(rebuilt), reason: reasonOf(rebuilt) } : null,
      arms: arms.map(({ result: arm, unread = 0, unmatched = 0, poolMissing = null }) => ({
        state: outcome(arm), reason: arm ? reasonOf(arm) : null, unread, unmatched, pool_missing: poolMissing,
        sources: arm ? (hasAssessment(arm) ? (arm.assessment_sources ?? []) : (arm.sources ?? [])).map((s) => ({ url: s.url, stance: s.stance, tier: s.tier })) : null,
      })),
    });
    const labels = audit.get(recordKey);
    if (!labels) continue;
    tally("漏证批次 · 库内立场", arms, metadata);
    tally("漏证批次 · 初标模拟", replay(row, result, labels, frozen).arms, metadata);
  }
} finally {
  db.close();
}
for (const [group, summary] of summaries) {
  console.log(group);
  console.log("同批缓存命中断言：" + summary.cacheJoined + "；新送判页次：" + summary.newPages);
  console.table(summary.rows.map((row, index) => ({
    组别: groupNames[index], 总数: row.total, 有效: row.total - row.unknown,
    待补证: (row.unknown ? "[" + row.pending + ", " + (row.pending + row.unknown) + "]" : String(row.pending)) + "/" + row.total,
    未知: row.unknown, 未判读页次: row.unread, 候选池缺失: row.missing_pool, 服务失败: row.service_failure,
    no_relevant: row.no_relevant, 其中部分缺失: row.partial_pool, 已知新增判断: row.added, 已知退回待补证: row.returned_pending,
    已知降为倾向: row.weakened, 已知可提醒: row.popup_candidate, 材料无法对齐页次: row.unmatched,
  })));
}
console.log("待补证区间上界包含未知项。no_relevant 和迁移只计可确定的行。候选池按实际首查、补查或备用调用恢复。缺失、命中歧义或候选数或证据材料对不上时保留未知。");
console.log("外部调用：0。初标模拟尚待人工复核。误支持、误反驳、错误弹出和线上成本无法由此次回放估计。");
if (rowsPath) {
  writeFileSync(rowsPath, rowLog.map((entry) => JSON.stringify(entry)).join("\n") + "\n");
  console.log("逐条结果：" + rowsPath + "（" + rowLog.length + " 条）");
}
