// 只推荐本地已记录的相关内容，不宣称它们持有不同立场。
export function rankRelated(anchor, items = [], exposures = [], actions = []) {
  const watched = new Set(actions.filter((a) => ["open", "watch"].includes(a.action_type)).map((a) => a.content_id));
  const seen = new Set(exposures.filter((e) => e.page_context === "video_related").map((e) => e.content_id));
  const topics = new Set((anchor.topics ?? []).map((t) => t.t));
  return items.filter((i) => i.content_id !== anchor.content_id && seen.has(i.content_id) && !watched.has(i.content_id)
    && safeUrl(i.url) && i.title && (i.topics ?? []).some((t) => topics.has(t.t)))
    .map((i) => ({ content_id: i.content_id, title: i.title, url: i.url, why: "已记录的同主题相关内容",
      score: (i.topics ?? []).reduce((n, t) => n + (topics.has(t.t) ? t.w || 0 : 0), 0) }))
    .sort((a, b) => b.score - a.score || a.content_id.localeCompare(b.content_id)).slice(0, 2);
}
export function safeUrl(value) {
  try { const u = new URL(value); return ["https:", "http:"].includes(u.protocol) && !u.username && !u.password; } catch { return false; }
}
