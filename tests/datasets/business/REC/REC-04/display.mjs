import assert from "node:assert/strict";
import { cases as previews, run } from "../../../user-tasks/TASK/TASK-02/preview.mjs";

export { run };

export const cases = [
  {
    ...previews[0],
    id: "REC-04-07",
    path: "/unique-match",
    title: "BND-02 唯一匹配页解释为什么只推荐一条",
    sources: ["tests/datasets/user-tasks/TASK/TASK-02/preview.mjs"],
    async checkPage(_page, { text }) {
      assert.match(text, /(?:符合|匹配|适合)[^。\n]*(?:不多|较少|只有一条|只有 1 条)|(?:仅|只)(?:找到|有|推荐)[^。\n]*(?:一条|1 条)/);
    },
  },
  {
    ...previews[1],
    id: "REC-04-08",
    path: "/unrelated",
    title: "BND-09 无关候选页解释目标方向不符，并提供搜索",
    sources: ["tests/datasets/user-tasks/TASK/TASK-02/preview.mjs"],
    async checkPage(_page, { text }) {
      assert.match(text, /方向不符|未找到[^。\n]*(?:符合|匹配)|没有[^。\n]*符合[^。\n]*(?:目标|需求)/);
    },
  },
];
