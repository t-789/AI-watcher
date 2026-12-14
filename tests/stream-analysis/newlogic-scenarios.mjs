// 仓库内的合成开发对照。组员独立标注的场景库仍由其负责人维护。
const now = Date.parse("2026-12-08T14:00:00+08:00");
const session_id = "fixed-session";

export function supplyTrace() {
  const items = [
    { bvid: "BVtrace001", cat_l1: "知识", up_mid: "up-a", duration_s: 300 },
    { bvid: "BVtrace002", cat_l1: "知识", up_mid: "up-a", duration_s: 300 },
    { bvid: "BVtrace003", cat_l1: "科技", up_mid: "up-b", duration_s: 300 },
    { bvid: "BVdirect01", cat_l1: "科技", up_mid: "up-c", duration_s: 300 },
  ];
  const sequence = [
    ...Array.from({ length: 15 }, (_, i) => i % 2),
    ...Array.from({ length: 5 }, () => 2),
  ];
  const impressions = sequence.map((index, i) => ({
    bvid: items[index].bvid, session_id, at: now - 180_000 + i * 5_000,
    page_context: i < 15 ? "home" : "video_related", visible_ms: 3500, visible_ratio: 0.75, entry_index: i,
  }));
  const opens = [{ bvid: "BVdirect01", session_id, at: now - 25_000 }];
  const plays = [{ bvid: "BVdirect01", session_id, at: now - 5_000, play_seconds: 20, progress_ratio: 0.2 }];
  const searches = [{ session_id, at: now - 40_000, query: "公开课程" }];
  return { now, items, impressions, opens, plays, searches, currentBvid: "BVdirect01" };
}

export function expressionFixture() {
  const sheet = {
    claims: [
      { id: "C09", proposition: "同一个类目连着出现", strength: "hint", stats: [{ id: "C09.run", text: "同类连着出现 6 条", tokens: ["6"] }] },
      { id: "C11", proposition: "这段记录里的条目时长偏短", strength: "hint", stats: [{ id: "C11.duration", text: "时长中位数 75 秒", tokens: ["75"] }] },
    ],
    judgements: {
      main: [
        { id: "C09", name: "重复供给" },
        { id: "C11", name: "节奏偏快" },
      ],
      support: [],
    },
    stages: {
      verdict: {
        main_type: "skim",
        mechanism_ok: false,
        mechanism: null,
      },
    },
  };
  const good = {
    readout: [
      "这段时间你点开的不多，大多数内容看过封面就划走了。",
      "平台推给你的内容里，知识类的视频连续出现，而且整体时长偏短。",
      "把两边放在一起看，它连续给的节奏和你点开的节奏是一致的。",
      "这段时间更像在顺着推荐流翻看。这一次还说不清具体环节，也没有什么内容让你停下来细看。",
    ],
    evidence: [
      { claim_id: "C09", text: "同类连着出现 6 条。" },
      { claim_id: "C11", text: "这段记录里的视频时长为 75 秒。" },
    ],
  };
  return { sheet, good };
}
