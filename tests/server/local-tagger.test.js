import assert from "node:assert/strict";
import test from "node:test";
import { loadStreamAnalysisConfig } from "../../src/server/stream-analysis/config.js";
import { createLocalLabel, LOCAL_LABEL_VERSION } from "../../src/server/local-label.js";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";

test("createLocalLabel 配合真实 4 层静态配置，能通过分区与标题识别 10 主题与内容类型", () => {
  const loaded = loadStreamAnalysisConfig();
  const localLabel = createLocalLabel(loaded);

  // 分区名命中
  const byTname = localLabel({
    content_id: "bili:BV1tname0001",
    title: "一个标题不明显的视频",
    tname: "科学科普",
  });
  assert.equal(byTname.source, "local");
  assert.equal(byTname.cat_l1, "知识");
  assert.deepEqual(byTname.topics.map((x) => x.t).sort(), ["science", "study"]);
  assert.equal(byTname.content_type, "资讯");

  // 标题命中
  const byTitle = localLabel({
    content_id: "bili:BV1title0002",
    title: "深度评测 RTX 5090 显卡架构与 AI 大模型推理算力实测",
    source_name: "硬件极客实验室",
  });
  assert.equal(byTitle.source, "local");
  assert.ok(byTitle.topics.some((t) => t.t === "tech"));
  assert.equal(byTitle.content_type, "评测");
});

test("verifier 注入 localLabel 后，pending 视频可即时补标并立即过门控", async (t) => {
  const store = createStore();
  t.after(() => store.close());

  const localLabel = createLocalLabel(loadStreamAnalysisConfig());
  const verifier = createVerifier({
    store,
    localLabel,
    localVersion: LOCAL_LABEL_VERSION,
    ai: {
      isLive: () => false,
      extractClaims: async () => ({ claims: [], degraded: true }),
      judgeStances: async () => ({ stances: [], degraded: true }),
    },
    search: { isLive: () => false },
    now: () => 1_760_000_000_000,
  });

  // 游戏类 pending 视频：即时补标为 game → 门控立即返回 not_applicable，而非 pending
  store.upsertItem({
    content_id: "bili:BV1game00001",
    platform: "bilibili",
    canonical_key: "bilibili:video:BV1game00001",
    title: "原神深渊满星通关攻略",
    tname: "单机游戏",
    annotation: { status: "pending" },
  });
  const gamePeek = verifier.peek("bili:BV1game00001");
  assert.equal(gamePeek.gate.status, "not_applicable");
  assert.equal(store.getItem("bili:BV1game00001").annotation.status, "local");

  // 科学科普 pending 视频：即时补标后立即通过门控，不卡 pending
  store.upsertItem({
    content_id: "bili:BV1sci000002",
    platform: "bilibili",
    canonical_key: "bilibili:video:BV1sci000002",
    title: "芯片光刻机原理科普解析",
    tname: "科学科普",
    annotation: { status: "pending" },
  });
  const sciPeek = verifier.peek("bili:BV1sci000002");
  assert.equal(sciPeek.gate.status, "eligible");
  const updatedSci = store.getItem("bili:BV1sci000002");
  assert.equal(updatedSci.annotation.status, "local");
  assert.equal(updatedSci.annotation.label_version, LOCAL_LABEL_VERSION);
  assert.equal(updatedSci.value_notes?.content_type, "资讯");
});
