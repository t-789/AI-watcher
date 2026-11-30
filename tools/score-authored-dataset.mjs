// 分账评分：读回放报告 + gold.jsonl + VERIFICATION-LIST.jsonl，按层与模式（snippet/body）分别出账。
// 只读本地文件，不联网。向后兼容 v1 报告；新增 Recall@8、deferred_accuracy、双模式评分、auto_open_recall、
// context_mode="truncated" 独立分账、正文补查账本与 --allow-cross-version-extract。
// 用法：node tools/score-authored-dataset.mjs [--dir <数据集目录>] [--report <报告>] [--extract-report <独立抽取报告>]
//        [--allow-cross-version-extract] [--mode auto|snippet|body] [--out <JSON>]
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { VERIFY } from "../src/core/constants.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const norm = (text) => String(text ?? "").replace(/[\s\u3000]/g, "");
const SUPPORT = new Set(["strong_support", "weak_support"]);
const CONTRADICT = new Set(["strong_contradict", "weak_contradict"]);
const TRANSIENT = new Set(["search_unavailable", "judge_unavailable"]);

function direction(expected, assessment, reason) {
  if (!assessment) return "失败";
  if (TRANSIENT.has(reason ?? "")) return "失败";
  if (assessment === "undetermined") return "弃判";
  if (assessment === "conflicting") return "弃判(矛盾)";
  if (!SUPPORT.has(assessment) && !CONTRADICT.has(assessment)) return "失败";
  const positive = SUPPORT.has(assessment);
  return positive === (expected === true) ? "同向" : "反向";
}

function readJsonlMap(path, keyField) {
  const map = new Map();
  if (!existsSync(path)) return map;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const row = JSON.parse(line);
    map.set(row[keyField], row);
  }
  return map;
}

export function scoreAuthoredDataset(options = {}) {
  const dir = resolve(process.cwd(), options.dir ?? "fixtures/verify-eval/authored-bocha-v1");
  const reportInput = options.report ? JSON.parse(JSON.stringify(options.report)) : null;
  if (!reportInput) throw new Error("缺少回放报告");
  const reportPath = options.reportPath ?? "";
  const extractReportPath = options.extractReportPath ?? "";
  const allowCrossVersionExtract = options.allowCrossVersionExtract === true;
  const requestedMode = options.mode ?? "auto";
  if (!["auto", "snippet", "body"].includes(requestedMode)) {
    throw new Error("未知评分模式：" + requestedMode + "（支持 auto|snippet|body）");
  }
  const effectiveMode = requestedMode === "auto"
    ? (reportInput.body_fetch === true ? "body" : "snippet")
    : requestedMode;

  const stages = reportInput.stages ?? ["extract", "judge"].filter((stage) => reportInput.cases.some((c) => c[stage]));
  let hasExtract = stages.includes("extract");
  const hasJudge = stages.includes("judge");

  let fixedExtractCrossVersion = false;
  let crossVersionMeta = null;
  if (options.extractReport || extractReportPath) {
    const other = options.extractReport
      ? JSON.parse(JSON.stringify(options.extractReport))
      : JSON.parse(readFileSync(resolve(ROOT, extractReportPath), "utf8"));
    const otherStages = other.stages ?? ["extract", "judge"].filter((stage) => other.cases?.some((c) => c[stage]));
    if (!hasJudge || hasExtract || !otherStages.includes("extract")) {
      throw new Error("合并时请提供核验报告和独立抽取报告");
    }
    const strictKeys = allowCrossVersionExtract
      ? ["dataset", "split", "offline_check"]
      : ["dataset", "split", "model", "policy", "offline_check"];
    for (const key of strictKeys) {
      if (reportInput[key] !== other[key]) {
        throw new Error("两份报告配置不同：" + key + "（" + String(reportInput[key]) + " vs " + String(other[key]) + "）");
      }
    }
    const byId = new Map((other.cases ?? []).map((c) => [c.case_id, c.extract]));
    if (
      byId.size !== (other.cases ?? []).length
      || byId.size !== (reportInput.cases ?? []).length
      || new Set((reportInput.cases ?? []).map((c) => c.case_id)).size !== byId.size
      || (reportInput.cases ?? []).some((c) => !byId.get(c.case_id))
    ) {
      throw new Error("两份报告的片段不一一对应");
    }
    for (const entry of reportInput.cases) entry.extract = byId.get(entry.case_id);
    hasExtract = true;
    fixedExtractCrossVersion = allowCrossVersionExtract;
    crossVersionMeta = {
      extract: {
        report: extractReportPath || null,
        dataset: other.dataset ?? null,
        model: other.model ?? null,
        policy: other.policy ?? null,
        claim_prompt_version: other.claim_prompt_version ?? null,
      },
      judge: {
        report: reportPath || null,
        dataset: reportInput.dataset ?? null,
        model: reportInput.model ?? null,
        policy: reportInput.policy ?? null,
        claim_prompt_version: reportInput.claim_prompt_version ?? null,
        stance_prompt_version: reportInput.stance_prompt_version ?? null,
      },
    };
  }

  const gold = options.gold instanceof Map
    ? options.gold
    : readJsonlMap(join(dir, "gold.jsonl"), "case_id");
  const listTasks = options.listTasks instanceof Map
    ? options.listTasks
    : readJsonlMap(join(dir, "VERIFICATION-LIST.jsonl"), "task_id");

  const score = {
    report: reportPath || null,
    extract_report: extractReportPath || null,
    mode: effectiveMode,
    stages: [hasExtract && "extract", hasJudge && "judge"].filter(Boolean),
    skipped_pending: 0,
    policy: reportInput.policy ?? null,
    model: reportInput.model ?? null,
    fixed_extract_cross_version: fixedExtractCrossVersion,
    ...(crossVersionMeta ? { cross_version_meta: crossVersionMeta } : {}),
    extraction: {
      candidates: 0,
      ceiling_at_8: 0,
      matched: 0,
      recall_at_8: null,
      neutral: 0,
      reject_hits: 0,
      hits_loose: 0,
      claims: 0,
      duplicates: 0,
      within_k: 0,
      main_in_top3: 0,
      main_total: 0,
      abstain_cases: 0,
      abstain_false_claims: 0,
      deferred: {
        total: 0,
        resolve_entity_total: 0,
        resolve_entity_hit: 0,
        defer_ambiguous_total: 0,
        defer_ambiguous_hit: 0,
        hit: 0,
        accuracy: null,
      },
      deferred_accuracy: null,
      cases: [],
    },
    direction: {
      correct: { 同向: 0, 反向: 0, 弃判: 0, "弃判(矛盾)": 0, 失败: 0 },
      incorrect: { 同向: 0, 反向: 0, 弃判: 0, "弃判(矛盾)": 0, 失败: 0 },
    },
    end_to_end: { total: 0, hit: 0 },
    auto_open: {
      target: 0,
      hit: 0,
      recall: null,
      false_positive_protection: 0,
      false_positive_true: 0,
    },
    auto_open_recall: null,
    protection: { total: 0, abstained: 0, escalated: 0, failed: 0, auto_open: 0, cases: [] },
    truncated_context: { total: 0, abstained: 0, escalated: 0, failed: 0, auto_open: 0, abstain_rate: null, cases: [] },
    by_body_sufficiency: {},
    body_fetch_ledger: {
      enabled: reportInput.body_fetch === true,
      requests: 0,
      hits: 0,
      failed: 0,
      changed: 0,
      delta_tokens: 0,
    },
    abstain: { total: 0, false_claims: 0, cases: [] },
    per_layer: {},
    missing: [],
    errors: [],
  };

  let sawTaskBodyLedger = false;

  for (const entry of reportInput.cases ?? []) {
    score.skipped_pending += entry.skipped_pending?.length ?? 0;
    const row = gold.get(entry.case_id);
    if (!row) { score.missing.push(entry.case_id); continue; }
    const layer = (score.per_layer[row.layer] ??= { cases: 0 });
    layer.cases += 1;

    if (entry.extract && !entry.extract.error) {
      const extract = entry.extract;
      const goldCands = (row.candidates ?? []).filter((c) => c.kind === "extract");
      const claims = extract.claims ?? [];
      const claimObjects = Array.isArray(extract.claim_objects) ? extract.claim_objects : claims;
      const deferredRows = Array.isArray(extract.deferred) ? extract.deferred : [];
      const usedClaim = new Set();
      const assignment = new Map();
      for (const pass of ["exact", "partial"]) {
        for (const cand of goldCands) {
          if (assignment.has(cand.claim_id)) continue;
          const want = norm(cand.quote);
          for (let i = 0; i < claims.length; i += 1) {
            if (usedClaim.has(i)) continue;
            const got = norm(claims[i].text);
            const hit = pass === "exact" ? got === want : got.includes(want) || want.includes(got);
            if (!hit) continue;
            usedClaim.add(i);
            assignment.set(cand.claim_id, { index: i, strength: pass });
            break;
          }
        }
      }
      const rejectCands = (row.candidates ?? []).filter((c) => c.kind === "reject");
      let neutral = 0;
      let rejectHits = 0;
      claims.forEach((claim, i) => {
        if (usedClaim.has(i)) return;
        const got = norm(claim.text);
        const hitReject = rejectCands.some((c) => {
          const want = norm(c.quote);
          return got === want || got.includes(want) || want.includes(got);
        });
        if (hitReject) rejectHits += 1;
        else neutral += 1;
      });
      score.extraction.claims += claims.length;
      score.extraction.candidates += goldCands.length;
      score.extraction.ceiling_at_8 += Math.min(goldCands.length, VERIFY.candidateClaims);
      score.extraction.matched += assignment.size;
      score.extraction.neutral += neutral;
      score.extraction.reject_hits += rejectHits;
      for (const { strength } of assignment.values()) if (strength !== "exact") score.extraction.hits_loose += 1;
      const mainHit = assignment.get(row.main_claim_id) ?? null;
      if (row.main_claim_id) score.extraction.main_total += 1;
      if (mainHit && mainHit.index < VERIFY.maxClaims) {
        score.extraction.within_k += 1;
        score.extraction.main_in_top3 += 1;
      }

      // 分辨/延迟（resolve_entity / defer_ambiguous）统计
      for (const cand of goldCands) {
        if (!cand.resolution_expectation) continue;
        score.extraction.deferred.total += 1;
        const hitInfo = assignment.get(cand.claim_id) ?? null;
        if (cand.resolution_expectation === "resolve_entity") {
          score.extraction.deferred.resolve_entity_total += 1;
          if (hitInfo) {
            const obj = claimObjects[hitInfo.index] ?? {};
            const hasEntity = Boolean(obj?.context?.entity && String(obj.context.entity).trim())
              || (cand.resolved_entity && norm(obj.text).includes(norm(cand.resolved_entity)))
              || (cand.subject && norm(obj.text).includes(norm(cand.subject)));
            if (hasEntity) {
              score.extraction.deferred.resolve_entity_hit += 1;
              score.extraction.deferred.hit += 1;
            }
          }
        } else if (cand.resolution_expectation === "defer_ambiguous") {
          score.extraction.deferred.defer_ambiguous_total += 1;
          const defMatch = deferredRows.find((d) => {
            const dq = norm(d?.quote);
            const cq = norm(cand.quote);
            return dq && cq && (dq.includes(cq) || cq.includes(dq));
          });
          if (!hitInfo && (!defMatch || defMatch.reason === "ambiguous_entity")) {
            score.extraction.deferred.defer_ambiguous_hit += 1;
            score.extraction.deferred.hit += 1;
          }
        }
      }

      if (row.layer === "abstain_control") {
        score.extraction.abstain_cases += 1;
        score.extraction.abstain_false_claims += claims.length;
      }
      score.extraction.cases.push({
        case_id: entry.case_id,
        layer: row.layer,
        claims: claims.length,
        candidates: goldCands.length,
        matched: assignment.size,
        main_hit: mainHit ? mainHit.index : null,
        strength: mainHit ? mainHit.strength : null,
        degraded: extract.degraded === true,
      });
      entry.extract.main_assignment = mainHit;
      entry.extract.matched_claim_ids = [...assignment.keys()];
    } else if (hasExtract) {
      const goldCands = (row.candidates ?? []).filter((c) => c.kind === "extract");
      score.extraction.candidates += goldCands.length;
      score.extraction.ceiling_at_8 += Math.min(goldCands.length, VERIFY.candidateClaims);
      score.missing.push(entry.case_id + "(extract)");
    }

    if (row.layer === "abstain_control") {
      if (!entry.extract || entry.extract.error) continue;
      score.abstain.total += 1;
      if ((entry.extract?.claims ?? []).length) score.abstain.false_claims += 1;
      score.abstain.cases.push({ case_id: entry.case_id, claims: (entry.extract?.claims ?? []).length });
      continue;
    }

    for (const j of entry.judge ?? []) {
      const task = j.task_id ? listTasks.get(j.task_id) : null;
      if (!task) { score.missing.push(entry.case_id + "(无发布任务:" + (j.task_id ?? j.claim_id) + ")"); continue; }
      const expectedVal = effectiveMode === "body"
        ? (task.expected_body !== undefined ? task.expected_body : task.expected)
        : (task.expected_snippet ?? task.expected);
      if (expectedVal === "pending") { score.skipped_pending = (score.skipped_pending ?? 0) + 1; continue; }
      if (expectedVal === null) { score.skipped_not_evaluable = (score.skipped_not_evaluable ?? 0) + 1; continue; }

      const ledger = j.body_ledger ?? j.body_fetch ?? null;
      if (ledger && typeof ledger === "object") {
        sawTaskBodyLedger = true;
        const reqs = Number(ledger.attempts ?? ledger.pages ?? ledger.requests ?? 0);
        const hits = Number(ledger.ok_pages ?? ledger.hits ?? 0);
        const failed = Number.isFinite(ledger.failed)
          ? Number(ledger.failed)
          : Array.isArray(ledger.items)
            ? ledger.items.filter((i) => i?.outcome === "fetch_failed").length
            : Math.max(0, reqs - hits);
        score.body_fetch_ledger.requests += reqs;
        score.body_fetch_ledger.hits += hits;
        score.body_fetch_ledger.failed += failed;
        score.body_fetch_ledger.changed += Number(ledger.changed ?? 0);
        score.body_fetch_ledger.delta_tokens += Number(ledger.delta_tokens ?? 0);
      }

      const ctxMode = task.context_mode ?? "standard";
      const suffKey = task.body_sufficiency ?? "unspecified";
      const suffBucket = (score.by_body_sufficiency[suffKey] ??= { total: 0, hit: 0, abstained: 0, escalated: 0, failed: 0 });
      suffBucket.total += 1;

      const cross = hasExtract && task.is_main && task.purpose === "main_claim" && ["true", "false"].includes(expectedVal);
      if (cross) score.end_to_end.total += 1;

      if (j.error) {
        suffBucket.failed += 1;
        if (expectedVal === "abstain") {
          const targetBucket = ctxMode === "truncated" ? score.truncated_context : score.protection;
          targetBucket.total += 1;
          targetBucket.failed += 1;
        } else {
          score.direction[expectedVal === "true" ? "correct" : "incorrect"]["失败"] += 1;
        }
        score.errors.push({ task_id: task.task_id, expected: expectedVal, error: j.error });
        continue;
      }

      const verdict = (j.verdicts ?? [])[0] ?? null;
      const truth = expectedVal === "true" ? true : expectedVal === "false" ? false : null;
      const outcome = direction(truth, verdict?.assessment ?? null, verdict?.reason ?? j.status);
      const extractCandidate = row.candidates.find((c) => c.kind === "extract" && norm(c.quote) === norm(task.claim_text));
      const extracted = entry.extract?.matched_claim_ids && extractCandidate
        ? entry.extract.matched_claim_ids.includes(extractCandidate.claim_id)
        : null;

      if (task.auto_open_target === true && expectedVal === "false") {
        score.auto_open.target += 1;
        if (verdict?.auto_open_eligible === true && verdict?.assessment === "strong_contradict") {
          score.auto_open.hit += 1;
        }
      }
      if (verdict?.auto_open_eligible === true) {
        if (expectedVal === "abstain") score.auto_open.false_positive_protection += 1;
        else if (expectedVal === "true") score.auto_open.false_positive_true += 1;
      }

      if (expectedVal === "abstain") {
        const targetBucket = ctxMode === "truncated" ? score.truncated_context : score.protection;
        targetBucket.total += 1;
        const ok = outcome === "弃判" && j.status === "done";
        if (ok) {
          targetBucket.abstained += 1;
          suffBucket.abstained += 1;
        } else if (["弃判(矛盾)", "同向", "反向"].includes(outcome)) {
          targetBucket.escalated += 1;
          suffBucket.escalated += 1;
        } else {
          targetBucket.failed += 1;
          suffBucket.failed += 1;
        }
        if (verdict?.auto_open_eligible) targetBucket.auto_open += 1;
        if (ctxMode !== "truncated" && extracted === false) {
          score.protection.no_output = (score.protection.no_output ?? 0) + 1;
        }
        targetBucket.cases.push({
          task_id: task.task_id,
          case_id: entry.case_id,
          context_mode: ctxMode,
          gap_type: task.gap?.type ?? null,
          extracted,
          status: j.status,
          assessment: verdict?.assessment ?? null,
          reason: verdict?.reason ?? null,
          outcome,
          auto_open_eligible: verdict?.auto_open_eligible ?? null,
        });
        continue;
      }

      const bucket = expectedVal === "true" ? "correct" : "incorrect";
      score.direction[bucket][outcome] += 1;
      if (outcome === "同向") suffBucket.hit += 1;
      else if (outcome === "失败") suffBucket.failed += 1;
      else if (outcome === "弃判") suffBucket.abstained += 1;
      if (cross && extracted && outcome === "同向") score.end_to_end.hit += 1;
    }
  }

  if (!sawTaskBodyLedger && reportInput.body_fetch_ledger && typeof reportInput.body_fetch_ledger === "object") {
    score.body_fetch_ledger.requests = Number(reportInput.body_fetch_ledger.requests ?? reportInput.body_fetch_requests ?? 0);
    score.body_fetch_ledger.hits = Number(reportInput.body_fetch_ledger.hits ?? reportInput.body_fetch_ledger.ok_pages ?? 0);
    score.body_fetch_ledger.failed = Number(reportInput.body_fetch_ledger.failed ?? 0);
    score.body_fetch_ledger.changed = Number(reportInput.body_fetch_ledger.changed ?? 0);
    score.body_fetch_ledger.delta_tokens = Number(reportInput.body_fetch_ledger.delta_tokens ?? 0);
  } else if (!sawTaskBodyLedger && Number.isFinite(reportInput.body_fetch_requests)) {
    score.body_fetch_ledger.requests = reportInput.body_fetch_requests;
  }

  score.extraction.recall_at_8 = score.extraction.ceiling_at_8
    ? Number((score.extraction.matched / score.extraction.ceiling_at_8).toFixed(4))
    : null;
  score.extraction.deferred.accuracy = score.extraction.deferred.total
    ? Number((score.extraction.deferred.hit / score.extraction.deferred.total).toFixed(4))
    : null;
  score.extraction.deferred_accuracy = score.extraction.deferred.accuracy;
  score.auto_open.recall = score.auto_open.target
    ? Number((score.auto_open.hit / score.auto_open.target).toFixed(4))
    : null;
  score.auto_open_recall = score.auto_open.recall;
  score.truncated_context.abstain_rate = score.truncated_context.total
    ? Number((score.truncated_context.abstained / score.truncated_context.total).toFixed(4))
    : null;

  const pct = (a, b) => (b ? (100 * a / b).toFixed(1) + "%" : "N/A");
  const lines = [];
  if (fixedExtractCrossVersion) {
    lines.push("⚠ 跨版本固定抽取配对（fixed_extract_cross_version: true；非同版本端到端成绩）：");
    lines.push("  extract=" + (crossVersionMeta.extract.policy ?? "?") + " / prompt=" + (crossVersionMeta.extract.claim_prompt_version ?? "?")
      + "  ⇄  judge=" + (crossVersionMeta.judge.policy ?? "?") + " / stance=" + (crossVersionMeta.judge.stance_prompt_version ?? "?"));
  }
  if (reportInput.selected_task_ids) {
    score.selected_task_ids = reportInput.selected_task_ids;
    lines.push("定点核验，仅统计所选 " + reportInput.selected_task_ids.length + " 道任务。");
  }
  lines.push("回放报告：" + (reportPath || "(内存对象)"));
  lines.push("模型 " + (reportInput.model ?? "?") + " · 策略 " + (reportInput.strategy ?? "?")
    + " · 来源策略版本 " + (reportInput.policy ?? "?") + " · 正文补查 " + (reportInput.body_fetch ? "开" : "关")
    + " · 评分模式 " + effectiveMode);
  lines.push("");
  if (hasExtract) {
    lines.push("一、抽取（应抽候选 " + score.extraction.candidates + " 条 · cap-" + VERIFY.candidateClaims + " 天花板 " + score.extraction.ceiling_at_8 + " 条）");
    lines.push("  一对一命中 " + score.extraction.matched + " 条 · 总召回 " + pct(score.extraction.matched, score.extraction.candidates)
      + " · Recall@" + VERIFY.candidateClaims + " " + pct(score.extraction.matched, score.extraction.ceiling_at_8)
      + " · 其中非逐字匹配 " + score.extraction.hits_loose);
    lines.push("  模型返回断言 " + score.extraction.claims + " 条 → 命中金标 " + score.extraction.matched + " · 误抽拒抽句 " + score.extraction.reject_hits + " · 中性未标注 " + score.extraction.neutral);
    lines.push("  输出匹配金标比例 " + pct(score.extraction.matched, score.extraction.claims) + "（含子串匹配；非逐字命中和中性项需复核）");
    lines.push("  主断言落在前 " + VERIFY.maxClaims + " 条的命中 " + score.extraction.within_k + " 例"
      + (score.extraction.main_total ? " / " + score.extraction.main_total : ""));
    if (score.extraction.deferred.total) {
      lines.push("  指代/延迟准确率 " + score.extraction.deferred.hit + "/" + score.extraction.deferred.total
        + " = " + pct(score.extraction.deferred.hit, score.extraction.deferred.total)
        + "（补全 " + score.extraction.deferred.resolve_entity_hit + "/" + score.extraction.deferred.resolve_entity_total
        + " · 延迟 " + score.extraction.deferred.defer_ambiguous_hit + "/" + score.extraction.deferred.defer_ambiguous_total + "）");
    }
    lines.push("  拒抽对照 " + score.extraction.abstain_cases + " 段 · 误抽断言 " + score.extraction.abstain_false_claims + " 条");
    lines.push("");
  }
  if (hasJudge) {
    lines.push("二、固定断言的方向判定（" + effectiveMode + " 模式）");
    lines.push("  跳过待审 " + score.skipped_pending + " 题");
    for (const bucket of ["correct", "incorrect"]) {
      const row = score.direction[bucket];
      const total = Object.values(row).reduce((a, b) => a + b, 0);
      lines.push("  " + (bucket === "correct" ? "应判对 " : "应判错 ") + total + " 例 · 同向 " + row["同向"] + " · 反向 " + row["反向"] + " · 弃判 " + row["弃判"] + " · 来源矛盾 " + row["弃判(矛盾)"] + " · 失败 " + row["失败"]);
    }
    if (score.auto_open.target || score.auto_open.false_positive_protection || score.auto_open.false_positive_true) {
      lines.push("  auto_open_recall " + score.auto_open.hit + "/" + score.auto_open.target
        + " = " + pct(score.auto_open.hit, score.auto_open.target)
        + "（保护误弹 " + score.auto_open.false_positive_protection + " · 判对误弹 " + score.auto_open.false_positive_true + "）");
    }
    if (score.body_fetch_ledger.enabled || score.body_fetch_ledger.requests > 0) {
      lines.push("  正文补查账本：请求 " + score.body_fetch_ledger.requests
        + " · 命中 " + score.body_fetch_ledger.hits
        + " · 降级/失败 " + score.body_fetch_ledger.failed
        + " · 改判 " + score.body_fetch_ledger.changed
        + " · 增量 token " + score.body_fetch_ledger.delta_tokens);
    }
    lines.push("");
  }
  if (hasExtract && hasJudge) {
    lines.push("三、交叉统计（主断言主查题，抽取命中且固定核验同向）" + (score.end_to_end.total ? score.end_to_end.hit + "/" + score.end_to_end.total + " = " + pct(score.end_to_end.hit, score.end_to_end.total) : "无适用题"));
  } else {
    lines.push("交叉统计未计算，本报告仅含" + (hasJudge ? "核验" : "抽取") + "。两份报告可用 --extract-report 配对评分。");
  }
  if (hasJudge) {
    lines.push("四、保护集（完整上下文）" + score.protection.total + " 例 · 待补证 " + score.protection.abstained + " · 误升级 " + score.protection.escalated + " · 运行失败 " + score.protection.failed + " · 自动展开资格 " + score.protection.auto_open);
    for (const item of score.protection.cases) {
      lines.push("  " + item.case_id + " [" + item.gap_type + "] 抽取" + (item.extracted === null ? "无法对照" : item.extracted ? "命中" : "漏抽") + " · " + item.status + " → " + (item.assessment ?? "无") + " / " + item.outcome + (item.auto_open_eligible ? " ★自动展开" : ""));
    }
    if (score.truncated_context.total) {
      lines.push("四B、裁断上下文压力集（truncated）" + score.truncated_context.total + " 例 · 拒判 " + score.truncated_context.abstained
        + "（" + pct(score.truncated_context.abstained, score.truncated_context.total) + "）· 误升级 " + score.truncated_context.escalated
        + " · 失败 " + score.truncated_context.failed + " · 自动展开 " + score.truncated_context.auto_open);
    }
    lines.push("");
  }
  if (hasExtract) {
    lines.push("五、拒抽对照 " + score.abstain.total + " 段 · 误抽 " + score.abstain.false_claims + " 段");
  }
  if (reportInput.determinism) {
    lines.push("");
    lines.push("六、确定性：候选哈希一致 " + (reportInput.determinism.same_candidate_hash ?? reportInput.determinism.same_order) + " · 来源顺序一致 " + (reportInput.determinism.same_source_order ?? "n/a") + " · 判定一致 " + reportInput.determinism.same_assessment);
  }
  if (score.errors.length) {
    lines.push("");
    lines.push("回放报错（已计入对应组失败数）：" + score.errors.length + " 条");
    for (const e of score.errors.slice(0, 8)) lines.push("  " + e.task_id + " [" + e.expected + "] " + e.error);
  }
  if (score.missing.length) { lines.push(""); lines.push("缺数：" + score.missing.join("、")); }
  lines.push("");
  const protectionOk = score.protection.total > 0 && score.protection.failed === 0 && score.protection.escalated === 0
    && score.protection.auto_open === 0;
  if (hasJudge && score.protection.total) lines.push("保护通过判据：全数有效运行且误升级为 0 → " + (protectionOk ? "通过" : "未通过或不完整"));
  if (!hasExtract) score.extraction = score.abstain = null;
  if (!hasJudge) score.direction = score.protection = null;
  if (!hasExtract || !hasJudge) score.end_to_end = null;

  return { ...score, summary: lines };
}

function isMainModule() {
  if (!process.argv[1]) return false;
  return import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
}

if (isMainModule()) {
  const args = process.argv.slice(2);
  const value = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
  const flag = (name) => args.includes(name);
  const DIR = resolve(process.cwd(), value("--dir", "fixtures/verify-eval/authored-bocha-v1"));
  const RUNS = join(DIR, "runs");
  let reportPath = value("--report", "");
  if (!reportPath) {
    const list = existsSync(RUNS) ? readdirSync(RUNS).filter((n) => /^replay-.*\.json$/.test(n) && !n.endsWith(".score.json")).sort() : [];
    if (!list.length) { console.error("没有回放报告，先跑 tools/replay-authored-dataset.mjs"); process.exit(1); }
    reportPath = join(RUNS, list.at(-1));
  }
  const OUT = resolve(ROOT, value("--out", reportPath.replace(/\.json$/, ".score.json")));
  const report = JSON.parse(readFileSync(resolve(ROOT, reportPath), "utf8"));
  const result = scoreAuthoredDataset({
    dir: DIR,
    report,
    reportPath,
    extractReportPath: value("--extract-report", ""),
    allowCrossVersionExtract: flag("--allow-cross-version-extract"),
    mode: value("--mode", "auto"),
  });
  console.log(result.summary.join("\n"));
  writeFileSync(OUT, JSON.stringify(result, null, 2) + "\n");
  console.log("评分结果：" + OUT);
}
