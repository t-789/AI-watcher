import { manualCase, regression } from "../../../reuse.mjs";
const card = "tests/datasets/user-tasks/TASK/TASK-05/README.md";
export const cases = [
  regression("TASK-05-01", "UX-05 未配对、不可用与连接失败的设置反馈", "tests/ext/service-settings.test.js",
    "未配对时显示配对区并说明配对码在终端；凭据库不可用时如实说明",
    "测试连接失败：按 reason 给文案，冷却给 429 文案，会话失效回配对区"),
  manualCase("TASK-05-02", "UX-05 真人识别未配置或离线并恢复", card),
  manualCase("TASK-05-03", "UX-05 真人暂停导出、预先复述清空范围并走取消及确认", card),
];
