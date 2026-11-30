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
