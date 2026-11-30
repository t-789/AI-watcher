import { manualCase, regression } from "../../../reuse.mjs";
const card = "tests/datasets/user-tasks/TASK/TASK-04/README.md";
export const cases = [
  regression("TASK-04-01", "UX-04 事件材料和角色切换的面板自动回归", "tests/perspectives/panel.test.js",
    "专业评价常驻于相关内容前，下拉切换只显示一位，切回缓存不请求",
    "未识别事件仍有视频线索、观看进度和所选框架的问题，不伪造专家结论"),
  manualCase("TASK-04-02", "UX-04 真人定位原句、来源并解释待补证", card),
  manualCase("TASK-04-03", "UX-04 真人回查事件资料、切角色及识别证据缺口", card),
];
