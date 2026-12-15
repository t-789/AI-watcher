// 我们自己的推荐观察/浏览分析使用的读取过滤。
//
// 只改变送入分析的数据内容，不新增字段、不改变数据形状：
//   · 首页只取顶部 6 条（observable_rank / rank 1..6）；
//   · 视频页相关推荐不作为平台推荐曝光；
//   · 搜索曝光保留，继续走原有的“搜索单列”口径。
// 采样器、数据库和组员读取的原始数据不变。
export const PRIMARY_HOME_RANK_MAX = 6;

export function isPrimaryRecommendationExposure(exposure) {
  if (!exposure) return false;
  if (exposure.page_context === "search") return true;
  if (exposure.page_context !== "home") return false;
  const rawRank = exposure.observable_rank ?? exposure.rank;
  // 旧数据/测试桩没有位置字段时保留原行为；实采首页卡片始终带 1..6 的位置。
  if (rawRank == null) return true;
  const rank = Number(rawRank);
  if (!Number.isFinite(rank) || rank <= 0) return true;
  return rank <= PRIMARY_HOME_RANK_MAX;
}
