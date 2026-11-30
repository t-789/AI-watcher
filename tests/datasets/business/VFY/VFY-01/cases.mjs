import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { aggregateFactVerification } from "../../../../../src/core/verify.js";
import { prepareClaimSources, validateClaims, validateStances } from "../../../../../src/server/ai.js";
import { caseOf, manualCase, regression, runNode, script } from "../../../reuse.mjs";

const resultsRoot = fileURLToPath(new URL("../../../results/", import.meta.url));
const frozenTool = "tools/replay-authored-dataset.mjs";
const frozenSources = ["fixtures/verify-eval/authored-bocha-v1/EXTRACTION-LIST.jsonl",
  "fixtures/verify-eval/authored-bocha-v1/VERIFICATION-LIST.jsonl", "fixtures/verify-eval/authored-bocha-v1/release-v1.json"];
const replaySources = [...frozenSources, frozenTool, "tools/score-authored-dataset.mjs"];
const readRows = (file) => readFileSync(new URL("../../../../../" + file, import.meta.url), "utf8").trim().split("\n").map((line) => JSON.parse(line));

function frozenBatch(side, model) {
  return async () => {
    if (model && !process.env.DEEPSEEK_API_KEY?.trim()) throw new Error("需要 DEEPSEEK_API_KEY 才能运行真实模型回放");
    const tasks = readRows(frozenSources[1]);
    const bySide = new Set(readRows(frozenSources[0]).filter((row) => row.side === side).map((row) => row.case_id));
    const expected = tasks.filter((task) => bySide.has(task.case_id) && task.expected !== "pending");
    assert.ok(expected.length > 0);
    mkdirSync(resultsRoot, { recursive: true });
    const directory = mkdtempSync(join(resultsRoot, "vfy-replay-"));
    const out = join(directory, "replay.json");
    try {
      const flags = model ? ["--stage", "extract,judge"] : ["--stage", "judge", "--offline-check"];
      const command = await runNode([frozenTool, "--split", side, ...flags, "--out", out, "--cache", join(directory, "cache.jsonl")], process.env, model ? 30 * 60_000 : 120_000);
      if (command.code !== 0) throw new Error((command.stderr || command.stdout).trim().slice(-2000));
      const report = JSON.parse(readFileSync(out, "utf8"));
      const evaluated = report.cases.flatMap((row) => row.judge ?? []);
      const pending = report.cases.flatMap((row) => row.skipped_pending ?? []);
      assert.deepEqual(evaluated.map(({ task_id }) => task_id).sort(), expected.map(({ task_id }) => task_id).sort());
      assert.deepEqual(pending.sort(), tasks.filter((task) => bySide.has(task.case_id) && task.expected === "pending").map(({ task_id }) => task_id).sort());
      assert.equal(report.search_requests, 0);
      assert.equal(report.body_fetch_requests, 0);
      if (!model) {
        assert.equal(report.usage.http_attempts, 0);
        assert.deepEqual(evaluated.filter(({ error }) => error), [], "固定核验任务应可走通");
        return "离线回放 " + evaluated.length + " 道；待审 " + pending.length + " 道";
      }
      const failed = evaluated.filter(({ error, verdicts }) => error || !verdicts?.length);
      if (failed.length || !report.usage.http_attempts) throw new Error("模型未完成全部固定任务：" + failed.map(({ task_id }) => task_id).join("、"));
      const extracts = report.cases.filter(({ extract }) => extract && !extract.error);
      const withGold = extracts.filter(({ extract }) => extract.main_hit && Object.hasOwn(extract.main_hit, "index"));
      const hit = withGold.filter(({ extract }) => extract.main_hit.index != null);
      console.log("固定任务 " + evaluated.length + " 道；待审 " + pending.length + " 道；主断言命中 " + hit.length + "／" + withGold.length + "；模型 " + report.model);
      // 由仓库的事实核验计分工具按发布清单计算档位/证据分母，原回执供人工复核。
      const kept = join(resultsRoot, "vfy-" + side + "-" + Date.now() + ".json");
      copyFileSync(out, kept);
      const scoreFile = kept.replace(/\.json$/, ".score.json");
      const scoring = await runNode(["tools/score-authored-dataset.mjs", "--report", kept, "--out", scoreFile]);
      if (scoring.code !== 0) throw new Error((scoring.stderr || scoring.stdout).trim());
      const metrics = JSON.parse(readFileSync(scoreFile, "utf8"));
      assert.equal(metrics.protection?.escalated ?? 0, 0, "保护组误升级。评分明细 " + scoreFile);
      assert.equal(metrics.protection?.auto_open ?? 0, 0, "保护组误自动展开。评分明细 " + scoreFile);
      return "模型回执 " + kept + "；评分明细 " + scoreFile;
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  };
}

export const cases = [
  regression("VFY-01-01", "FUN-04 原句、归属与问句／转述反例验证", "tests/server/verify-guards.test.js",
    "B1 createAI.extractClaims：问句/猜测/作者否定的引用/对象不明的句子都不进断言，正常主张照常抽出"),
  regression("VFY-01-02", "FUN-04 固定断言经过立场、证据与聚合后落库", "tests/server/verify-flow.test.js",
    "POST→GET：每条断言经 检索→选来源→立场→聚合 得到结论并落库；档位 4 只作相关链接，不送去判断"),
  script("VFY-01-03", "FUN-04 冻结发布清单、计分和待审标记通过校验", "tools/check-fact-eval-release.mjs",
    [], { sources: replaySources }),
  caseOf("VFY-01-04", "FUN-04 开发集离线回放核对已执行任务、待审标记和零外部调用", frozenBatch("dev", false), { split: "dev", sources: replaySources }),
  caseOf("VFY-01-05", "FUN-04 保留集离线回放核对已执行任务、待审标记和零外部调用", frozenBatch("holdout", false), { split: "holdout", sources: replaySources }),
  caseOf("VFY-01-06", "FUN-04 dev 真实抽取与立场回放", frozenBatch("dev", true), { split: "dev", mode: "model", sources: replaySources }),
  caseOf("VFY-01-07", "FUN-04 holdout 真实抽取与立场回放", frozenBatch("holdout", true), { split: "holdout", mode: "model", sources: replaySources }),
  caseOf("VFY-01-08", "FUN-04 同一片段中的价值判断与可被反证的运营日期分别处理", () => {
    const title = "青岩图书馆晚间开放调整";
    const opinion = "我觉得青岩图书馆的晚间开放安排不公平";
    const factual = "青岩图书馆在2026年11月12日开始延长晚间开放";
    const input = prepareClaimSources({ title, segments: [{ t: 10, text: opinion }, { t: 13, text: factual }] });
    // 模拟模型对原句的分类，检查产品校验与计票。
    const stats = {};
    const claims = validateClaims([
      { text: opinion, kind: "event", is_opinion: true },
      { text: factual, kind: "event", entity: "青岩图书馆", expression: "assertion", attitude: "endorsed", object_state: "resolved" },
    ], input, { stats });
    assert.equal(stats.opinion, 1);
    assert.deepEqual(claims.map(({ text, source, t }) => ({ text, source, t })), [{ text: factual, source: "transcript", t: 13 }]);

    const quote = "青岩图书馆于2026年11月18日开始延长晚间开放。";
    const notice = { source_id: "notice", url: "https://library.example.org/notice/20261118", title, snippet: quote,
      fact_source: { tier: 1, group: "青岩图书馆公告" } };
    const [judgment] = validateStances([{ source_id: notice.source_id, stance: "contradict", subject: "青岩图书馆", quote, diff: "date" }],
      [notice], { claimText: factual, anchors: [{ kind: "entity", quote: "青岩图书馆" }] });
    assert.equal(judgment.stance, "contradict", judgment.downgraded);
    const result = aggregateFactVerification({ claim: claims[0], judged: [{ ...notice, ...judgment }] });
    assert.equal(result.assessment, "strong_contradict", result.assessment_reason);
    assert.deepEqual(result.assessment_counts.contradict, { tier1: 1, tier2: 0 });
    assert.equal(result.auto_open_eligible, false);
  }),
  manualCase("VFY-01-09", "FUN-04 纯观点、事实混述及片面材料推广的同事件评测",
    "tests/datasets/business/VFY/VFY-01/README.md"),
];
