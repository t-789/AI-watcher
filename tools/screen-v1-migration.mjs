// 只读筛选脚本：盘点 authored-bocha-v1 中可直接无损迁移进 v2 的黄金家族、部分可迁家族、
// 转入轨道 B 的全三档家族，以及对照 PLAN-EVAL-V2-DETAILED §二配额的精确缺口账本。
// 严格只读，绝不修改 authored-bocha-v1 中任何文件。
// 用法：node tools/screen-v1-migration.mjs [--dir <v1目录>] [--out <JSON>] [--json]
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { VERIFY } from "../src/core/constants.js";
import { factSourceFor } from "../src/core/fact-sources.js";
import { hostOf, registrableDomain } from "../src/core/sources.js";
import { factSourceCatalog } from "../src/server/fact-source-catalog.js";
import { V2_QUOTAS } from "./check-authored-dataset-v2.mjs";
import { bodyUrlSha1, normaliseBodyUrl } from "./lib/locked-input-v2.mjs";

function readJsonl(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((l) => l.trim())
    .map((l) => JSON.parse(l));
}

function loadSnapshots(dir) {
  const snaps = new Map();
  const snapDir = join(dir, "snapshots");
  if (!existsSync(snapDir)) return snaps;
  for (const name of readdirSync(snapDir).sort()) {
    if (!name.endsWith(".json") || name === "index.json") continue;
    const id = name.slice(0, -5);
    snaps.set(id, JSON.parse(readFileSync(join(snapDir, name), "utf8")));
  }
  return snaps;
}

export function screenV1Migration(targetDir, options = {}) {
  const dir = resolve(process.cwd(), targetDir ?? "fixtures/verify-eval/authored-bocha-v1");
  const catalog = options.catalog ?? factSourceCatalog;
  const policyVersion = options.policy ?? VERIFY.sourcePolicyVersion;

  const inputs = readJsonl(join(dir, "inputs.jsonl"));
  const facts = readJsonl(join(dir, "facts.jsonl"));
  const gold = readJsonl(join(dir, "gold.jsonl"));
  const extractionList = readJsonl(join(dir, "EXTRACTION-LIST.jsonl"));
  const verificationList = readJsonl(join(dir, "VERIFICATION-LIST.jsonl"));
  const labels = readJsonl(join(dir, "evidence-labels.jsonl"));
  const snapshots = loadSnapshots(dir);

  const sideByCase = new Map();
  for (const row of extractionList) if (row.case_id && row.side) sideByCase.set(row.case_id, row.side);
  for (const row of verificationList) if (row.case_id && row.side && !sideByCase.has(row.case_id)) sideByCase.set(row.case_id, row.side);

  const goldByCase = new Map(gold.map((g) => [g.case_id, g]));
  const factByFamily = new Map(facts.map((f) => [f.family_id, f]));
  const tasksByCase = new Map();
  for (const t of verificationList) {
    if (!tasksByCase.has(t.case_id)) tasksByCase.set(t.case_id, []);
    tasksByCase.get(t.case_id).push(t);
  }
  const labelsByTask = new Map();
  for (const l of labels) {
    const key = l.case_id + "/" + l.claim_id + "/" + l.snapshot_id;
    if (!labelsByTask.has(key)) labelsByTask.set(key, []);
    labelsByTask.get(key).push(l);
  }

  // 按 family_id 聚合 case（abstain_control 单独清点）
  const familyCases = new Map();
  const abstainControlCases = [];
  for (const row of gold) {
    if (row.layer === "abstain_control" || !row.family_id) {
      abstainControlCases.push({
        case_id: row.case_id,
        side: sideByCase.get(row.case_id) ?? "dev",
        layer: row.layer,
        reject_count: (row.candidates ?? []).filter((c) => c.kind === "reject").length,
      });
      continue;
    }
    if (!familyCases.has(row.family_id)) familyCases.set(row.family_id, []);
    familyCases.get(row.family_id).push(row.case_id);
  }

  const migrateDirect = [];
  const migratePartial = [];
  const dropOrRedo = [];
  const bodyUrlsNeeded = new Map(); // url_sha1 -> { url, tier, family_ids: Set }

  for (const [familyId, caseIds] of [...familyCases.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const fact = factByFamily.get(familyId) ?? null;
    const sides = new Set(caseIds.map((cid) => sideByCase.get(cid) ?? "dev"));
    const crossSplit = sides.size > 1;
    const side = [...sides][0] ?? "dev";

    const famTasks = caseIds.flatMap((cid) => tasksByCase.get(cid) ?? []);
    const taskReports = [];
    const blockReasons = new Set();

    for (const task of famTasks) {
      const snap = task.snapshot_id ? snapshots.get(task.snapshot_id) : null;
      const cands = snap?.candidates ?? [];
      const claimForPolicy = { text: task.claim_text, kind: "claim", context: task.context ?? null };
      const candInfos = cands.map((c) => ({ cand: c, fs: factSourceFor(c, claimForPolicy, catalog) }));
      const tier12Cands = candInfos.filter((x) => x.fs.tier <= 2);

      const isPending = task.expected === "pending";
      const isGoldRow = task.expected_source === "gold-row";
      const isDirectional = task.expected === "true" || task.expected === "false";
      const isAbstain = task.expected === "abstain";
      const taskLabels = labelsByTask.get(task.task_id) ?? [];

      let hasTier12Evidence = false;
      let autoOpenV2 = false;
      let autoOpenCGe2 = false;

      if (isDirectional) {
        const wantStance = task.expected === "true" ? "support" : "contradict";
        const dirLabels = taskLabels.filter((l) => l.stance === wantStance);
        const tier1Groups = new Set();
        const tier2Groups = new Set();
        for (const l of dirLabels) {
          const hit = candInfos.find((x) => x.cand.index === l.entry_index);
          if (!hit || hit.fs.tier > 2) continue;
          hasTier12Evidence = true;
          const group = String(l.independent_group ?? "").trim()
            || hit.fs.group
            || registrableDomain(hostOf(hit.cand.url))
            || hit.cand.url;
          if (hit.fs.tier === 1) tier1Groups.add(group);
          else if (hit.fs.tier === 2) tier2Groups.add(group);
        }
        if (task.expected === "false") {
          const distinctT2Only = [...tier2Groups].filter((g) => !tier1Groups.has(g));
          const allGroups = new Set([...tier1Groups, ...tier2Groups]);
          autoOpenV2 = tier1Groups.size >= 1 || distinctT2Only.length >= 2;
          autoOpenCGe2 = allGroups.size >= 2;
        }
      }

      let taskReason = null;
      if (isPending) taskReason = "pending";
      else if (isGoldRow) taskReason = "gold_row";
      else if (isDirectional && !tier12Cands.length) taskReason = "only_low_tier";
      else if (isDirectional && !hasTier12Evidence) {
        const wantStance = task.expected === "true" ? "support" : "contradict";
        const hasDirLabels = taskLabels.some((l) => l.stance === wantStance);
        taskReason = hasDirLabels ? "only_tier3_evidence" : "missing_directional_labels";
      }

      const ready = taskReason === null && (isDirectional || isAbstain);
      if (taskReason) blockReasons.add(taskReason);

      if (ready || (isDirectional && tier12Cands.length > 0)) {
        for (const { cand, fs } of tier12Cands) {
          const sha = bodyUrlSha1(cand.url);
          if (!bodyUrlsNeeded.has(sha)) {
            bodyUrlsNeeded.set(sha, { url: cand.url, norm_url: normaliseBodyUrl(cand.url), url_sha1: sha, tier: fs.tier, family_ids: new Set() });
          }
          bodyUrlsNeeded.get(sha).family_ids.add(familyId);
        }
      }

      taskReports.push({
        task_id: task.task_id,
        case_id: task.case_id,
        claim_id: task.claim_id,
        purpose: task.purpose,
        expected: task.expected,
        expected_source: task.expected_source,
        has_tier12_candidate: tier12Cands.length > 0,
        has_tier12_evidence: hasTier12Evidence,
        auto_open_v2: autoOpenV2,
        auto_open_c_ge_2: autoOpenCGe2,
        ready,
        block_reason: taskReason,
      });
    }

    const readyTasks = taskReports.filter((t) => t.ready);
    const hasPotentialT12 = taskReports.some((t) => t.has_tier12_candidate);
    const layers = {};
    for (const cid of caseIds) {
      const layer = goldByCase.get(cid)?.layer ?? "unknown";
      layers[layer] = (layers[layer] ?? 0) + 1;
    }

    const famSummary = {
      family_id: familyId,
      domain: fact?.domain ?? null,
      side,
      cross_split: crossSplit,
      cases: caseIds,
      layers,
      task_total: taskReports.length,
      ready_tasks: readyTasks.length,
      ready_true: readyTasks.filter((t) => t.expected === "true").length,
      ready_false: readyTasks.filter((t) => t.expected === "false").length,
      ready_abstain: readyTasks.filter((t) => t.expected === "abstain").length,
      ready_auto_open_v2: readyTasks.filter((t) => t.auto_open_v2).length,
      ready_auto_open_c_ge_2: readyTasks.filter((t) => t.auto_open_c_ge_2).length,
      block_reasons: [...blockReasons].sort(),
      tasks: taskReports,
    };

    if (!crossSplit && taskReports.length > 0 && readyTasks.length === taskReports.length) {
      migrateDirect.push(famSummary);
    } else if (!crossSplit && (readyTasks.length > 0 || hasPotentialT12)) {
      migratePartial.push(famSummary);
    } else {
      dropOrRedo.push(famSummary);
    }
  }

  const coverageFor = (famList, includeAbstainControl = true, readyOnly = true) => {
    const out = {
      dev: { cases: 0, regular: 0, hard_case: 0, abstain_control: 0, true: 0, false: 0, auto_open_target: 0, protection_standard: 0, domains: {} },
      holdout: { cases: 0, regular: 0, hard_case: 0, abstain_control: 0, true: 0, false: 0, auto_open_target: 0, protection_standard: 0, domains: {} },
    };
    for (const fam of famList) {
      const b = out[fam.side];
      if (!b) continue;
      if (fam.domain) b.domains[fam.domain] = (b.domains[fam.domain] ?? 0) + 1;
      const pickedTasks = readyOnly ? fam.tasks.filter((t) => t.ready) : fam.tasks;
      const activeCases = readyOnly ? new Set(pickedTasks.map((t) => t.case_id)) : new Set(fam.cases);
      for (const cid of activeCases) {
        const layer = goldByCase.get(cid)?.layer ?? "natural";
        b.cases += 1;
        if (layer === "natural" || layer === "controlled_ab") b.regular += 1;
        else if (layer === "hard_case") b.hard_case += 1;
      }
      for (const t of pickedTasks) {
        if (t.expected === "true") b.true += 1;
        else if (t.expected === "false") {
          b.false += 1;
          if (t.auto_open_v2) b.auto_open_target += 1;
        } else if (t.expected === "abstain") {
          b.protection_standard += 1;
        }
      }
    }
    if (includeAbstainControl) {
      for (const c of abstainControlCases) {
        const b = out[c.side];
        if (!b) continue;
        b.cases += 1;
        b.abstain_control += 1;
      }
    }
    return out;
  };

  const directCov = coverageFor(migrateDirect, true, true);
  const directPlusPartialReadyCov = coverageFor([...migrateDirect, ...migratePartial], true, true);

  const buildGapTable = (cov) => {
    const gaps = {};
    for (const side of ["dev", "holdout"]) {
      const qExt = V2_QUOTAS[side].extraction;
      const qVer = V2_QUOTAS[side].verification;
      const a = cov[side];
      gaps[side] = {
        extraction: {
          total_cases: { have: a.cases, min: qExt.total_cases, gap: Math.max(0, qExt.total_cases - a.cases) },
          regular: { have: a.regular, min: qExt.regular, gap: Math.max(0, qExt.regular - a.regular) },
          hard_case: { have: a.hard_case, min: qExt.hard_case, gap: Math.max(0, qExt.hard_case - a.hard_case) },
          abstain_control: { have: a.abstain_control, min: qExt.abstain_control, gap: Math.max(0, qExt.abstain_control - a.abstain_control) },
        },
        verification: {
          true: { have: a.true, min: qVer.true, gap: Math.max(0, qVer.true - a.true) },
          false: { have: a.false, min: qVer.false, gap: Math.max(0, qVer.false - a.false) },
          auto_open_target: { have: a.auto_open_target, min: qVer.auto_open_target, gap: Math.max(0, qVer.auto_open_target - a.auto_open_target) },
          protection_standard: { have: a.protection_standard, min: qVer.protection_standard, gap: Math.max(0, qVer.protection_standard - a.protection_standard) },
          truncated: { have: 0, min: qVer.truncated, gap: qVer.truncated },
          body_fills_gap: { have: 0, min: qVer.body_fills_gap, gap: qVer.body_fills_gap },
          insufficient_even_with_body: { have: 0, min: qVer.insufficient_even_with_body, gap: qVer.insufficient_even_with_body },
        },
      };
    }
    return gaps;
  };

  const trackBCandidates = dropOrRedo.map((f) => ({
    family_id: f.family_id,
    domain: f.domain,
    side: f.side,
    statement: factByFamily.get(f.family_id)?.statement ?? null,
    cases: f.cases,
    block_reasons: f.block_reasons,
  }));

  const summary = [
    "v1 只读迁移筛选报告（来源政策 " + policyVersion + " · 目录 " + dir + "）",
    "v1 总量：片段 " + inputs.length + " · 家族 " + facts.length + "（+ " + abstainControlCases.length + " 个 abstain_control）· 任务 " + verificationList.length,
    "家族分类：",
    "  1) migrate_direct（可无损直迁）：" + migrateDirect.length + " 家族（dev " + migrateDirect.filter((f) => f.side === "dev").length + " / holdout " + migrateDirect.filter((f) => f.side === "holdout").length + "）",
    "  2) migrate_partial（部分任务可迁/待清理 pending 或 gold-row）：" + migratePartial.length + " 家族（dev " + migratePartial.filter((f) => f.side === "dev").length + " / holdout " + migratePartial.filter((f) => f.side === "holdout").length + "）",
    "  3) drop_or_redo（全三档或无 tier<=2 实证，转入轨道 B 候选）：" + dropOrRedo.length + " 家族（dev " + dropOrRedo.filter((f) => f.side === "dev").length + " / holdout " + dropOrRedo.filter((f) => f.side === "holdout").length + "）",
    "可迁移候选拟冻结正文 URL（去重）：" + bodyUrlsNeeded.size + " 条",
    "直迁覆盖 vs v2 底线缺口（含 " + abstainControlCases.length + " 段 dev abstain_control）：",
  ];
  const directGaps = buildGapTable(directCov);
  const combinedGaps = buildGapTable(directPlusPartialReadyCov);
  for (const side of ["dev", "holdout"]) {
    const gE = directGaps[side].extraction;
    const gV = directGaps[side].verification;
    summary.push(
      "  [" + side + " 仅直迁] 抽取：总段 " + gE.total_cases.have + "/" + gE.total_cases.min + "(缺" + gE.total_cases.gap + ")"
      + " · 常规 " + gE.regular.have + "/" + gE.regular.min + "(缺" + gE.regular.gap + ")"
      + " · 难例 " + gE.hard_case.have + "/" + gE.hard_case.min + "(缺" + gE.hard_case.gap + ")"
      + " · 拒抽 " + gE.abstain_control.have + "/" + gE.abstain_control.min + "(缺" + gE.abstain_control.gap + ")",
    );
    summary.push(
      "  [" + side + " 仅直迁] 核验：true " + gV.true.have + "/" + gV.true.min + "(缺" + gV.true.gap + ")"
      + " · false " + gV.false.have + "/" + gV.false.min + "(缺" + gV.false.gap + ")"
      + " · auto_open " + gV.auto_open_target.have + "/" + gV.auto_open_target.min + "(缺" + gV.auto_open_target.gap + ")"
      + " · 保护 " + gV.protection_standard.have + "/" + gV.protection_standard.min + "(缺" + gV.protection_standard.gap + ")"
      + " · truncated 0/" + gV.truncated.min
      + " · body_fills_gap 0/" + gV.body_fills_gap.min
      + " · insufficient_body 0/" + gV.insufficient_even_with_body.min,
    );
    const cV = combinedGaps[side].verification;
    summary.push(
      "  [" + side + " 直迁+部分可迁已审任务] 核验：true " + cV.true.have + "/" + cV.true.min + "(缺" + cV.true.gap + ")"
      + " · false " + cV.false.have + "/" + cV.false.min + "(缺" + cV.false.gap + ")"
      + " · auto_open " + cV.auto_open_target.have + "/" + cV.auto_open_target.min + "(缺" + cV.auto_open_target.gap + ")"
      + " · 保护 " + cV.protection_standard.have + "/" + cV.protection_standard.min + "(缺" + cV.protection_standard.gap + ")",
    );
  }

  return {
    dir,
    policy: policyVersion,
    totals: {
      cases: inputs.length,
      families: facts.length,
      abstain_control_cases: abstainControlCases.length,
      tasks: verificationList.length,
      migrate_direct_families: migrateDirect.length,
      migrate_partial_families: migratePartial.length,
      drop_or_redo_families: dropOrRedo.length,
      body_urls_to_freeze: bodyUrlsNeeded.size,
    },
    abstain_control_cases: abstainControlCases,
    migrate_direct: migrateDirect,
    migrate_partial: migratePartial,
    drop_or_redo: dropOrRedo,
    track_b_candidates: trackBCandidates,
    body_urls: [...bodyUrlsNeeded.values()].map((u) => ({ ...u, family_ids: [...u.family_ids].sort() })),
    coverage: { direct: directCov, direct_plus_partial_ready: directPlusPartialReadyCov },
    quota_gaps: { direct: directGaps, direct_plus_partial_ready: combinedGaps },
    summary,
  };
}

function isMainModule() {
  if (!process.argv[1]) return false;
  return import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
}

if (isMainModule()) {
  const args = process.argv.slice(2);
  const value = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
  const flag = (name) => args.includes(name);
  const dir = value("--dir", "fixtures/verify-eval/authored-bocha-v1");
  const result = screenV1Migration(dir, { policy: value("--policy", VERIFY.sourcePolicyVersion) });
  const outPath = value("--out", "");
  if (outPath) {
    writeFileSync(resolve(process.cwd(), outPath), JSON.stringify(result, null, 2) + "\n");
  }
  if (flag("--json")) console.log(JSON.stringify(result, null, 2));
  else console.log(result.summary.join("\n"));
}
