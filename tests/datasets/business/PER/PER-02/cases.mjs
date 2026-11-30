import { regression } from "../../../reuse.mjs";

export const cases = [
  regression("PER-02-01", "BND-07 无具体事件及仅私人体验时零检索", "tests/perspectives/service.test.js",
    "没有任何材料本地结束，无事件提取后零检索", "experience单独出现且没有事件时不强行检索"),
  regression("PER-02-02", "BND-07 只有通用背景或错事件证据不生成事件评价", "tests/perspectives/events.test.js",
    "只有通用背景或错事件来源不能启动事件评价；角色评价不得指向不存在的事实"),
  regression("PER-02-03", "BND-07 正向事件有出处可以提供资料与角色评价", "tests/perspectives/events.test.js",
    "新闻转述、没有观点归属：先补事件，再按模板提供有依据的专业评价",
    "一条检索失败仍可保留有出处的补充，并允许按需专业评价"),
];
