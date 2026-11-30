import assert from "node:assert/strict";
import { cases as previews, run } from "../../../user-tasks/TASK/TASK-02/preview.mjs";
import { videos } from "../../../pilot-fixture.mjs";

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
  {
    ...previews[1],
    id: "REC-04-11",
    path: "/insufficient-information",
    items: [videos.unknown],
    title: "BND-09 资料不足时空列表说明无法确认匹配，不能写成方向不符",
    sources: ["tests/datasets/user-tasks/TASK/TASK-02/preview.mjs", "tests/datasets/pilot-fixture.mjs"],
    async checkPage(_page, { text }) {
      assert.match(text, /(?:信息|资料|简介|标题)[^。！？\n]{0,36}(?:不足|不够|不全|太少|无法确认|无法判断)|(?:无法|还不能)(?:确认|判断)[^。！？\n]{0,24}(?:是否匹配|是否符合)/,
        "候选资料不足时应说明无法确认匹配");
      assert.doesNotMatch(text, /近期[^。！？\n]*(?:方向不符|都不符合(?:目标|需求))|仍在分析|正在分析(?:候选|匹配)/);
    },
  },
];
