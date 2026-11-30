import assert from "node:assert/strict";
import { caseOf } from "../../../reuse.mjs";
import { NOW, action, exposure, kernelGoal, recommendThroughApi, videos } from "../../../pilot-fixture.mjs";

const start = NOW - 7 * 86_400_000;
const { kernel } = videos;
const points = [
  { name: "起点前 1ms", at: start - 1, inside: false },
  { name: "起点", at: start, inside: true },
  { name: "终点前 1ms", at: NOW - 1, inside: true },
  { name: "终点", at: NOW, inside: false },
];

export const cases = ["曝光", "open", "watch"].flatMap((kind, block) =>
  points.map(({ name, at, inside }, index) =>
    caseOf("REC-05-" + String(block * points.length + index + 1).padStart(2, "0"),
      "BND-03 " + kind + "在" + name, async () => {
        const movingExposure = kind === "曝光";
        const result = await recommendThroughApi({
          items: [kernel],
          exposures: [{ ...exposure(kernel, 0), exposed_at: movingExposure ? at : start }],
          actions: movingExposure ? [] : [{ ...action(kernel, kind, 0), occurred_at: at }],
          goal: kernelGoal,
        });
        const allowed = movingExposure ? inside : !inside;
        assert.deepEqual(result.recommendations.map(({ content_id }) => content_id), allowed ? [kernel.content_id] : []);
      })));

cases.push(caseOf("REC-05-13", "BND-03 跨上下文重复曝光遇到窗外和窗内行为，按内容去重并排除", async () => {
  const { secondKernel, network } = videos;
  const profile = await recommendThroughApi({
    items: [kernel, secondKernel, network],
    exposures: [
      { ...exposure(kernel, 0), exposed_at: start },
      { ...exposure(kernel, 1, "search"), exposed_at: NOW - 1 },
      { ...exposure(secondKernel, 2), exposed_at: NOW - 1 },
      { ...exposure(network, 3), exposed_at: NOW },
    ],
    actions: [
      { ...action(kernel, "open", 0), occurred_at: start - 1 },
      { ...action(kernel, "watch", 1), occurred_at: NOW },
      { ...action(secondKernel, "open", 2), occurred_at: start },
      { ...action(secondKernel, "watch", 3), occurred_at: NOW - 1 },
    ],
    goal: kernelGoal,
  });
  assert.deepEqual(profile.recommendations.map(({ content_id }) => content_id), [kernel.content_id]);
}));
