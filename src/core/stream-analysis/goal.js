// 目标行的归一化（原 facts.js 里的 normalizeGoal，旧判定管线删除后单独留在这里）。
//
// store.js 读写 mine.db 的 goal 行都经过它：缺失字段按 null，不补默认；数组/对象/JSON 串都认。

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

/** goal_topics / exclusions 可能是数组、对象或 JSON 字符串（与主模块存储形态对齐）。 */
function asArray(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  if (raw && typeof raw === "object") return Object.entries(raw).map(([t, w]) => ({ t, w }));
  return [];
}

export function normalizeGoal(row) {
  if (!row || typeof row !== "object") return null;
  const topics = asArray(row.goal_topics ?? row.topics);
  const exclusions = asArray(row.exclusions).map((x) => (typeof x === "string" ? x : x?.t ?? x?.name ?? "")).filter(Boolean);
  const text = typeof row.goal_text === "string" ? row.goal_text : "";
  const override = row.override === true || row.override === 1;
  const reduceRaw = row.reduce_time;
  const reduce_time =
    reduceRaw === true || reduceRaw === 1 || reduceRaw === "true"
      ? true
      : row.intent_mode === "cure" || row.intent_mode === "exam";
  const present = topics.length > 0 || text.trim().length > 0 || override;
  return Object.freeze({
    present,
    profile_id: row.profile_id ?? null,
    text: text.slice(0, 4000),
    intent_mode: typeof row.intent_mode === "string" ? row.intent_mode : null,
    topics: topics
      .map((t) => ({ t: String(t?.t ?? t?.topic ?? t?.name ?? ""), w: isNum(t?.w ?? t?.weight) ? (t.w ?? t.weight) : 1 }))
      .filter((t) => t.t),
    exclusions,
    exploration_level: isNum(row.exploration_level) ? clamp01(row.exploration_level) : 0.5,
    override,
    reduce_time,
    effective_from: isNum(row.updated_at) ? row.updated_at : null,
    version: isNum(row.version) ? row.version : null,
    source: row.source ?? null,
  });
}
