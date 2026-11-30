import { manualCase } from "../../../reuse.mjs";
const card = "tests/datasets/user-tasks/TASK/TASK-01/README.md";
export const cases = [
  manualCase("TASK-01-01", "UX-01 编辑时刷新并验证草稿、焦点和保存反馈", card),
  manualCase("TASK-01-02", "UX-01 目标保存后指认推荐、来源与理由并复述", card),
  manualCase("TASK-01-03", "UX-01 点开与改目标后的更新时间观察", card),
];
