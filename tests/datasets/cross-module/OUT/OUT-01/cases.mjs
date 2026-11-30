import { regression } from "../../../reuse.mjs";

export const cases = [
  regression("OUT-01-01", "ENG-04 目标解析仅发送原话、意图和主题范围", "tests/server/ai-goal.test.js",
    "structureGoal：只把目标原文、意图模式与主题标签发给模型，不带任何浏览数据"),
  regression("OUT-01-02", "ENG-04 打标仅发送允许的字段和截断后的热评", "tests/server/ai.test.js",
    "打标请求参数照契约 §6：model/temperature/response_format，且只发 title/desc/author/comments/duration"),
  regression("OUT-01-03", "ENG-04 抽断言载荷按允许段落拼合，省去视频链接和 UP 主信息", "tests/server/claims.test.js",
    "extractClaims：发给模型的是按时间相邻拼好的段落，且不含 URL/UP 主等多余字段"),
  regression("OUT-01-04", "ENG-04 立场载荷仅有断言和公开来源，加上正文截断对照", "tests/server/stances.test.js",
    "judgeStances：1 次请求拿到所有来源的立场；发给模型的只有断言与来源的标题/摘要等公开字段",
    "发给模型的来源摘要最多 600 字（博查 summary 平均 568 字，截到 200 会丢掉大部分证据）；标题仍限 120 字"),
  regression("OUT-01-05", "ENG-04 专业视角独占已批准模型出口、无 key 请求为零", "tests/perspectives/integration.test.js",
    "新模型方法仅走原出口、默认不重试、无 key 不请求"),
  regression("OUT-01-06", "ENG-04 测试凭据不出现在设置页 DOM、HTML、扩展存储或日志", "tests/ext/service-settings.test.js",
    "保存 Key：请求体带 Key，成功后输入框清空，Key 不进 DOM 文本也不进任何会话消息",
    "页面不碰扩展存储，也不在 HTML 里预置 Key"),
  regression("OUT-01-07", "ENG-04 SQLite、WAL 和 HTTP 状态不回显测试凭据", "tests/server/credentials-store.test.js",
    "明文 Key 不落盘：数据库与 WAL 字节里都搜不到",
    "probe 回报 ok / missing，且只回状态不回明文"),
  regression("OUT-01-08", "ENG-04 peek=1 零模型和零检索，普通核验有正向调用", "tests/server/verify-flow.test.js",
    "浮层用：url 代替 content_id 定位内容；peek=1 只读已存结论，不调模型、不检索",
    "POST→GET：每条断言经 检索→选来源→立场→聚合 得到结论并落库；档位 4 只作相关链接，不送去判断"),
  regression("OUT-01-09", "ENG-04 产品模型调用只经统一出口", "tests/server/llm-single-exit.test.js"),
];

import assert from "node:assert/strict";
import { setup } from "../../../../perspectives/helpers.mjs";
import { caseOf } from "../../../reuse.mjs";

cases.push(caseOf("OUT-01-10", "ENG-04 专业视角活动链路不发送热评、账号或浏览标记", async () => {
  const cleanup = [];
  const x = setup({ after(callback) { cleanup.push(callback); } });
  try {
    const marker = "PRIVATE_TEST_ONLY_DO_NOT_SEND";
    x.store.patchItem("c1", { comments: [marker], source_name: marker, url: "https://example.invalid/" + marker });
    x.service.start("c1", { with_expert: true });
    await x.service.wait("c1");
    assert.deepEqual(x.calls.slice(0, 2).map(({ stage }) => stage), ["extract", "assess"]);
    for (const { input } of x.calls) assert.ok(!JSON.stringify(input).includes(marker));
  } finally {
    for (const done of cleanup.toReversed()) await done();
  }
}));
