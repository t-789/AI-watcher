import assert from "node:assert/strict";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { createAI } from "../../../../../src/server/ai.js";
import { caseOf, manualCase } from "../../../reuse.mjs";
import { kernelGoal, recommendThroughApi, video } from "../../../pilot-fixture.mjs";

const dataFile = "tests/datasets/business/REC/REC-01/fit-data.json";
const data = () => JSON.parse(readFileSync(new URL("./fit-data.json", import.meta.url)));
const rubrics = new Set(["match", "partial", "irrelevant", "unknown"]);
const rubricCard = "tests/datasets/business/REC/REC-01/README.md";
const reviewedPaths = [dataFile, rubricCard, "src/server/ai.js"];

function reviewerLabels(rows) {
  const path = process.env.AIWATCHER_REC_BLIND_LABELS;
  if (!path) throw new Error("请先按 REC-01 任务卡完成 18 条人工盲评，再设置 AIWATCHER_REC_BLIND_LABELS");
  const values = JSON.parse(readFileSync(path, "utf8"));
  const ids = rows.map(({ id }) => id).sort();
  if (JSON.stringify(Object.keys(values).sort()) !== JSON.stringify(ids) ||
      Object.values(values).some((grade) => !rubrics.has(grade))) throw new Error("盲评文件必须覆盖 CAL-01 至 CAL-18，且只含评分枚举");
  return values;
}

async function evaluate(split) {
  const key = process.env.DEEPSEEK_API_KEY?.trim();
  if (!key) throw new Error("需要 DEEPSEEK_API_KEY 才能运行推荐语义评分");
  const input = data();
  const labels = reviewerLabels(input.calibration);
  const ai = createAI({ apiKey: key });

  async function judge(rows, expected) {
    const output = [];
    for (const { id, goal, title, description } of rows) {
      const judged = await ai.judgeRecommendationFit({ goal, title, description });
      output.push({ id, expected: expected[id], ...judged });
    }
    return output;
  }

  const calibration = await judge(input.calibration, labels);
  const rows = split === "calibration" ? [] : input[split];
  const expected = Object.fromEntries(rows.map(({ id, expected: grade }) => [id, grade]));
  let recommendations = [];
  if (rows.length) {
    const topic = split === "holdout" ? "sports" : "tech";
    const goals = [...new Set(rows.map(({ goal }) => goal))];
    const profiles = await Promise.all(goals.map((goal) => recommendThroughApi({
      items: rows.filter((row) => row.goal === goal).map(({ id, title, description }) => video(id, title, description, topic)),
      goal: { ...kernelGoal, goal_text: goal, goal_topics: [{ t: topic, w: 1 }] },
    })));
    recommendations = profiles.flatMap((profile) => profile.recommendations.map(({ content_id }) => content_id));
  }
  // 评估全部冻结候选的分档，并单列实际进入推荐列表的视频。
  const judged = await judge(rows, expected);
  const returned = judged.filter(({ id }) => recommendations.includes(id));
  const complete = (rows) => rows.filter(({ degraded }) => !degraded);
  const hits = (rows) => complete(rows).filter(({ expected, grade }) => expected === grade).length;
  const summary = {
    calibration: { agree: hits(calibration), scored: complete(calibration).length, total: 18 },
    evaluation: { agree: hits(judged), scored: complete(judged).length, total: judged.length },
    recommendations: {
      returned: recommendations.length,
      labeled_fit: returned.filter(({ expected }) => expected === "match" || expected === "partial").length,
      model_fit: complete(returned).filter(({ grade }) => grade === "match" || grade === "partial").length,
      exact_matches_missed: judged.filter(({ id, expected }) => expected === "match" && !recommendations.includes(id)).length,
    },
  };
  const dir = new URL("../../../results/rec-fit/", import.meta.url);
  mkdirSync(dir, { recursive: true });
  const output = new URL("judge-" + split + "-" + randomUUID() + ".json", dir);
  writeFileSync(output, JSON.stringify({ summary, calibration, judged, recommendation_ids: recommendations }, null, 2) + "\n");
  const message = `人工校准一致 ${summary.calibration.agree}/${summary.calibration.scored}，语义分档一致 ${summary.evaluation.agree}/${summary.evaluation.scored}，实返有用候选 ${summary.recommendations.labeled_fit}/${summary.recommendations.returned}；裁判理由 ${fileURLToPath(output)}`;
  if (summary.calibration.scored !== 18 || summary.evaluation.scored !== judged.length) throw new Error("部分模型输出无法评分。\n" + message);
  return message;
}

export const cases = [
  caseOf("REC-01-05", "FUN-01 holdout 独立体育家族区分同类别的具体需求", async () => {
    const first = video("rec-h-badminton-serve", "反手短发球与发球违例", "分步演示反手短发球与踩线违例", "sports");
    const distractor = video("rec-h-badminton-score", "羽毛球双打计分", "讲解双打计分和换发球区", "sports");
    const profile = await recommendThroughApi({
      items: [first, distractor],
      goal: { ...kernelGoal, goal_text: "想练羽毛球反手短发球，并了解常见违例", goal_topics: [{ t: "sports", w: 1 }] },
    });
    assert.equal(profile.recommendations[0]?.content_id, first.content_id);
  }, { split: "holdout", sources: [dataFile] }),
  caseOf("REC-01-06", "FUN-01 分档材料覆盖部分匹配、明确匹配和资料不足，盲评家族独立", () => {
    const input = data();
    assert.equal(input.calibration.length, 18);
    assert.ok(input.calibration.every((row) => !Object.hasOwn(row, "expected")));
    assert.equal(new Set(Object.values(input).flat().map(({ id }) => id)).size, 25);
    const holdout = new Set(input.holdout.map(({ goal }) => goal));
    assert.ok(input.dev.every(({ goal }) => !holdout.has(goal)));
    assert.ok(input.dev.some(({ expected }) => expected === "partial"));
    assert.ok(input.holdout.some(({ expected }) => expected === "partial"));
  }, { sources: reviewedPaths }),
  manualCase("REC-01-07", "FUN-01 18 条独立盲评校准材料及分歧记录", rubricCard),
  caseOf("REC-01-08", "FUN-01 真实模型与 18 条盲评校准的一致性", () => evaluate("calibration"), { mode: "model", sources: reviewedPaths }),
  caseOf("REC-01-09", "FUN-01 dev 部分满足与多方向可接受的真实模型分档", () => evaluate("dev"), { mode: "model", sources: reviewedPaths }),
  caseOf("REC-01-10", "FUN-01 holdout 独立家族真实模型分档", () => evaluate("holdout"), { split: "holdout", mode: "model", sources: reviewedPaths }),
];
