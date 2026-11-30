import assert from "node:assert/strict";
import { action, kernelGoal, recommendThroughApi, videos } from "../../../pilot-fixture.mjs";

const { kernel, secondKernel, game, news, unknown } = videos;
const scenarios = [
  { id: "REC-04-01", title: "BND-01 空库", items: [], expected: [] },
  {
    id: "REC-04-02", title: "BND-01 全部已点开或播放",
    items: [kernel, secondKernel],
    actions: [action(kernel, "open", 1), action(secondKernel, "watch", 2)],
    expected: [],
  },
  {
    id: "REC-04-03", title: "BND-02 唯一明确匹配",
    items: [kernel, secondKernel, game],
    actions: [action(secondKernel, "open", 1)],
    expected: [kernel.content_id],
  },
  { id: "REC-04-04", title: "BND-09 全无关", items: [game, news], expected: [] },
  { id: "REC-04-05", title: "BND-09 元数据不足", items: [unknown], expected: [] },
  {
    id: "REC-04-06", title: "BND-01 正向对照：多个明确匹配",
    items: [kernel, secondKernel],
    expected: [kernel.content_id, secondKernel.content_id],
  },
];

export const cases = scenarios.map(({ id, title, items, actions, expected }) => ({
  id,
  title,
  async check() {
    const profile = await recommendThroughApi({ items, actions, goal: kernelGoal });
    const ids = profile.recommendations.map(({ content_id }) => content_id);
    assert.deepEqual(ids.toSorted(), expected.toSorted(), "实际推荐顺序：" + JSON.stringify(ids));
  },
}));
