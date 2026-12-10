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
  const impressions = [0, 1, 0, 1, 0, 1, 2, 2].map((index, i) => ({
    bvid: items[index].bvid, session_id, at: now - 120_000 + i * 5_000,
    page_context: i < 6 ? "home" : "video_related", visible_ms: 3500, visible_ratio: 0.75, entry_index: i,
  }));
  const opens = [{ bvid: "BVdirect01", session_id, at: now - 25_000 }];
  const plays = [{ bvid: "BVdirect01", session_id, at: now - 5_000, play_seconds: 20, progress_ratio: 0.2 }];
  const searches = [{ session_id, at: now - 40_000, query: "公开课程" }];
  return { now, items, impressions, opens, plays, searches, currentBvid: "BVdirect01" };
}

export function expressionFixture() {
  const sheet = { claims: [
    { id: "C09", proposition: "同一个类目连着出现", strength: "hint", stats: [{ id: "C09.run", text: "同类连着出现 6 条", tokens: ["6"] }] },
    { id: "C11", proposition: "这段记录里的条目时长偏短", strength: "hint", stats: [{ id: "C11.duration", text: "时长中位数 75 秒", tokens: ["75"] }] },
  ] };
  const good = {
    readout: ["同类条目有连续出现的迹象，同时这段记录里的条目时长偏短。"],
    readout_claims: ["C09", "C11"],
    evidence: [
      { claim_id: "C09", text: "同类连着出现 6 条。" },
      { claim_id: "C11", text: "时长中位数为 75 秒。" },
    ],
  };
  return { sheet, good };
}
