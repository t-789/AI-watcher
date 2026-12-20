import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export const USAGE_TIMEZONE = "Asia/Shanghai";
export const USAGE_FEATURES = Object.freeze([
  "label",
  "verify",
  "perspectives",
  "narrative",
  "stream_analysis",
  "other",
]);
export const MAX_SEARCH_DAILY_BUDGET = 100000;

const BEIJING_DAY_FORMATTER = new Intl.DateTimeFormat("en-CA", {
  timeZone: USAGE_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/**
 * 将时间戳格式化为北京时间（Asia/Shanghai）的 YYYY-MM-DD 自然日键。
 */
export function beijingDayKey(nowMs = Date.now()) {
  const ts = Number.isFinite(nowMs) ? nowMs : Date.now();
  return BEIJING_DAY_FORMATTER.format(new Date(ts));
}

/**
 * 返回指定时间戳对应的下一个北京时间 00:00:00 的毫秒时间戳。
 */
export function nextBeijingMidnightMs(nowMs = Date.now()) {
  const today = beijingDayKey(nowMs);
  const [y, m, d] = today.split("-").map(Number);
  // 北京时间固定 UTC+8（无夏令时），次日 00:00:00+08:00 等价于前一日 16:00:00 UTC。
  return Date.UTC(y, m - 1, d + 1) - 8 * 3600_000;
}

/**
 * 返回截至指定北京时间自然日（含当天）的最近 days 个自然日，按升序排列。
 */
export function recentBeijingDays(days = 7, nowMs = Date.now()) {
  const count = Number.isInteger(days) ? Math.min(90, Math.max(1, days)) : 7;
  const today = beijingDayKey(nowMs);
  const [y, m, d] = today.split("-").map(Number);
  const out = [];
  for (let i = count - 1; i >= 0; i -= 1) {
    out.push(new Date(Date.UTC(y, m - 1, d - i)).toISOString().slice(0, 10));
  }
  return out;
}

/**
 * 解析并校验博查每日检索上限（仅接受 0 ~ 100000 整数；0 表示不设限制）。
 */
export function parseSearchDailyBudget(value) {
  if (typeof value === "number") {
    return Number.isInteger(value) && value >= 0 && value <= MAX_SEARCH_DAILY_BUDGET ? value : null;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const num = Number(trimmed);
    return Number.isSafeInteger(num) && num >= 0 && num <= MAX_SEARCH_DAILY_BUDGET ? num : null;
  }
  return null;
}

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS usage_daily (",
  "  day TEXT NOT NULL,",
  "  kind TEXT NOT NULL,",
  "  feature TEXT NOT NULL,",
  "  provider TEXT NOT NULL DEFAULT '',",
  "  model TEXT NOT NULL DEFAULT '',",
  "  requests INTEGER NOT NULL DEFAULT 0,",
  "  cache_hits INTEGER NOT NULL DEFAULT 0,",
  "  prompt_cache_hit_tokens INTEGER NOT NULL DEFAULT 0,",
  "  prompt_cache_miss_tokens INTEGER NOT NULL DEFAULT 0,",
  "  completion_tokens INTEGER NOT NULL DEFAULT 0,",
  "  updated_at INTEGER NOT NULL,",
  "  PRIMARY KEY (day, kind, feature, provider, model)",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_usage_daily_day ON usage_daily(day);",
].join("\n");

function emptyBucket(day = null) {
  return {
    ...(day ? { day } : {}),
    llm: {
      requests: 0,
      cache_hits: 0,
      prompt_cache_hit_tokens: 0,
      prompt_cache_miss_tokens: 0,
      completion_tokens: 0,
      total_tokens: 0,
    },
    search: {
      requests: 0,
      cache_hits: 0,
    },
  };
}

function emptyFeatureBucket(feature) {
  return { feature, ...emptyBucket() };
}

function nonNegInt(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return 0;
  const int = Math.trunc(num);
  return Number.isSafeInteger(int) ? int : 0;
}

function cleanLabel(value, maxLen) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed || /:\/\/|\s|\bsk-[A-Za-z0-9_-]{4,}/i.test(trimmed)) return "";
  return trimmed.slice(0, maxLen);
}

function accumulateRow(bucket, row) {
  if (row.kind === "llm") {
    const hit = nonNegInt(row.prompt_cache_hit_tokens);
    const miss = nonNegInt(row.prompt_cache_miss_tokens);
    const comp = nonNegInt(row.completion_tokens);
    bucket.llm.requests += nonNegInt(row.requests);
    bucket.llm.cache_hits += nonNegInt(row.cache_hits);
    bucket.llm.prompt_cache_hit_tokens += hit;
    bucket.llm.prompt_cache_miss_tokens += miss;
    bucket.llm.completion_tokens += comp;
    bucket.llm.total_tokens += hit + miss + comp;
  } else if (row.kind === "search") {
    bucket.search.requests += nonNegInt(row.requests);
    bucket.search.cache_hits += nonNegInt(row.cache_hits);
  }
}

function sortFeatureBuckets(map) {
  return [...map.values()]
    .filter((entry) => (
      entry.llm.requests > 0
      || entry.llm.cache_hits > 0
      || entry.llm.total_tokens > 0
      || entry.search.requests > 0
      || entry.search.cache_hits > 0
    ))
    .sort((a, b) => (
      b.llm.total_tokens - a.llm.total_tokens
      || b.search.requests - a.search.requests
      || b.llm.requests - a.llm.requests
      || (a.feature < b.feature ? -1 : a.feature > b.feature ? 1 : 0)
    ));
}

/**
 * 创建独立用量账本存储（<dataDir>/usage.db），按北京时间自然日与功能模块聚合计数。
 */
export function createUsageStore(options = {}) {
  const file = options.file ?? ":memory:";
  const now = typeof options.now === "function" ? options.now : () => Date.now();
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });

  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA busy_timeout = 2000");
  db.exec(SCHEMA);

  const upsertStmt = db.prepare(
    "INSERT INTO usage_daily (day, kind, feature, provider, model, requests, cache_hits, prompt_cache_hit_tokens, prompt_cache_miss_tokens, completion_tokens, updated_at) " +
    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
    "ON CONFLICT(day, kind, feature, provider, model) DO UPDATE SET " +
    "requests = usage_daily.requests + excluded.requests, " +
    "cache_hits = usage_daily.cache_hits + excluded.cache_hits, " +
    "prompt_cache_hit_tokens = usage_daily.prompt_cache_hit_tokens + excluded.prompt_cache_hit_tokens, " +
    "prompt_cache_miss_tokens = usage_daily.prompt_cache_miss_tokens + excluded.prompt_cache_miss_tokens, " +
    "completion_tokens = usage_daily.completion_tokens + excluded.completion_tokens, " +
    "updated_at = MAX(usage_daily.updated_at, excluded.updated_at)",
  );
  const queryRangeStmt = db.prepare(
    "SELECT day, kind, feature, provider, model, requests, cache_hits, prompt_cache_hit_tokens, prompt_cache_miss_tokens, completion_tokens, updated_at " +
    "FROM usage_daily WHERE day >= ? AND day <= ? ORDER BY day ASC",
  );

  function record(entry = {}) {
    if (!entry || (entry.kind !== "llm" && entry.kind !== "search")) return false;
    try {
      const ts = Number.isFinite(entry.at) ? entry.at : now();
      const day = typeof entry.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(entry.day)
        ? entry.day
        : beijingDayKey(ts);
      const feature = USAGE_FEATURES.includes(entry.feature) ? entry.feature : "other";
      const provider = cleanLabel(entry.provider, 40);
      const model = entry.kind === "llm" ? cleanLabel(entry.model, 80) : "";
      const requests = nonNegInt(entry.requests);
      const cacheHits = nonNegInt(entry.cache_hits);
      const hitTokens = entry.kind === "llm" ? nonNegInt(entry.prompt_cache_hit_tokens) : 0;
      const missTokens = entry.kind === "llm" ? nonNegInt(entry.prompt_cache_miss_tokens) : 0;
      const compTokens = entry.kind === "llm" ? nonNegInt(entry.completion_tokens) : 0;
      const updatedAt = Math.trunc(Number.isFinite(ts) ? ts : Date.now());
      upsertStmt.run(
        day,
        entry.kind,
        feature,
        provider,
        model,
        requests,
        cacheHits,
        hitTokens,
        missTokens,
        compTokens,
        updatedAt,
      );
      return true;
    } catch {
      return false;
    }
  }

  function query(opts = {}) {
    const rawDays = Number(opts?.days ?? 7);
    const days = Number.isFinite(rawDays) ? Math.min(90, Math.max(1, Math.trunc(rawDays))) : 7;
    const nowMs = Number.isFinite(opts?.nowMs) ? opts.nowMs : now();
    const dayList = recentBeijingDays(days, nowMs);
    const startDay = dayList[0];
    const todayDay = dayList[dayList.length - 1];

    const dailyMap = new Map(dayList.map((d) => [d, emptyBucket(d)]));
    const totals = emptyBucket();
    const today = emptyBucket(todayDay);
    const byFeature = new Map();
    const byFeatureToday = new Map();

    const rows = queryRangeStmt.all(startDay, todayDay);
    for (const row of rows) {
      const dayBucket = dailyMap.get(row.day);
      if (dayBucket) accumulateRow(dayBucket, row);
      accumulateRow(totals, row);

      const feature = USAGE_FEATURES.includes(row.feature) ? row.feature : "other";
      let featureBucket = byFeature.get(feature);
      if (!featureBucket) {
        featureBucket = emptyFeatureBucket(feature);
        byFeature.set(feature, featureBucket);
      }
      accumulateRow(featureBucket, row);

      if (row.day === todayDay) {
        accumulateRow(today, row);
        let todayFeature = byFeatureToday.get(feature);
        if (!todayFeature) {
          todayFeature = emptyFeatureBucket(feature);
          byFeatureToday.set(feature, todayFeature);
        }
        accumulateRow(todayFeature, row);
      }
    }

    return {
      timezone: USAGE_TIMEZONE,
      days,
      today,
      totals,
      daily: dayList.map((d) => dailyMap.get(d)),
      by_feature: sortFeatureBuckets(byFeature),
      by_feature_today: sortFeatureBuckets(byFeatureToday),
    };
  }

  return {
    file,
    record,
    query,
    close: () => db.close(),
  };
}
