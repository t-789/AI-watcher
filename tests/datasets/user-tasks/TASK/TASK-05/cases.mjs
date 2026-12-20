import { manualCase, regression } from "../../../reuse.mjs";
const card = "tests/datasets/user-tasks/TASK/TASK-05/README.md";
export const cases = [
  manualCase("TASK-05-02", "UX-05 真人识别未配置或离线并恢复", card),
  manualCase("TASK-05-03", "UX-05 真人暂停导出、预先复述清空范围并走取消及确认", card),
];
