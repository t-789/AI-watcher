import { DatabaseSync } from "node:sqlite";
import { createPerspectiveStorage } from "../features/perspectives/storage.js";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

const DEFAULT_PROFILE_ID = "local-default";
const JSON_FIELDS = ["comments", "tags", "topics", "facets", "value_notes", "annotation"];
// 核验进度的存储上限：超出丢最早的，只保留末尾这么多条（PLAN-VERIFY-IMPROVEMENTS §5.2 / §8）。
// 必须 > 每条内容的字幕上限（upsertSegments 的 maxPerContent=2000）：否则确认集合比字幕集合还小，
// 日志/诊断淘汰后会被确定性地重新当成待处理（审核 F09）。
const VERIFY_PROGRESS_MAX_PROCESSED = 4000;
const VERIFY_PROGRESS_MAX_PENDING = 20;

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS debug_records (id TEXT PRIMARY KEY, kind TEXT NOT NULL, content_id TEXT, at INTEGER NOT NULL, payload TEXT NOT NULL);",
  "CREATE INDEX IF NOT EXISTS idx_debug_content ON debug_records(content_id, at);",
  "CREATE TABLE IF NOT EXISTS items (",
  "  content_id TEXT PRIMARY KEY, platform TEXT NOT NULL, canonical_key TEXT NOT NULL,",
  "  title TEXT, url TEXT, source_id TEXT, source_name TEXT,",
  "  duration_s REAL, view_count INTEGER, danmaku_count INTEGER,",
  "  published_at INTEGER, fetched_at INTEGER,",
  "  desc_text TEXT, comments TEXT, tags TEXT, topics TEXT, facets TEXT,",
  "  value_notes TEXT, origin TEXT, annotation TEXT",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_items_canonical ON items (platform, canonical_key);",
  "CREATE TABLE IF NOT EXISTS exposures (",
  "  exposure_id TEXT PRIMARY KEY, profile_id TEXT, session_id TEXT, content_id TEXT,",
  "  exposed_at INTEGER, page_context TEXT, observable_rank INTEGER, origin TEXT",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_exposures_at ON exposures (exposed_at);",
  "CREATE TABLE IF NOT EXISTS actions (",
  "  action_id TEXT PRIMARY KEY, profile_id TEXT, session_id TEXT, exposure_id TEXT,",
  "  content_id TEXT, topic_id TEXT, action_type TEXT, occurred_at INTEGER,",
  "  watch_seconds REAL, origin TEXT",
  ");",
  "CREATE INDEX IF NOT EXISTS idx_actions_at ON actions (occurred_at);",
  "CREATE TABLE IF NOT EXISTS goal (",
  "  profile_id TEXT PRIMARY KEY, goal_text TEXT, intent_mode TEXT, goal_topics TEXT,",
  "  exclusions TEXT, exploration_level REAL, updated_at INTEGER, version INTEGER, source TEXT",
  ");",
  "CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT);",
  // 契约 §11：屏幕上显示过的字幕句 + 用户真的播放过的区间。不计曝光、不计行为。
  "CREATE TABLE IF NOT EXISTS transcript_segments (",
  "  content_id TEXT NOT NULL, t_ms INTEGER NOT NULL, t_end_ms INTEGER, text TEXT,",
  "  observed_at INTEGER, origin TEXT, source TEXT DEFAULT 'cc', PRIMARY KEY (content_id, t_ms)",
  ");",
  "CREATE TABLE IF NOT EXISTS watch_coverage (",
  "  content_id TEXT PRIMARY KEY, intervals TEXT, duration_s REAL, subtitle_seen INTEGER, updated_at INTEGER",
  ");",
  // 契约 §12：核验结论（每条断言一行）与用户对弹出结论的反馈（wrong=判错了 / mute=不再提示这类）
  // 契约 §11.2.1：每次视频页访问的播放秒数（session_id + content_id 一行，取最大值）
  "CREATE TABLE IF NOT EXISTS watch_visits (",
  "  session_id TEXT NOT NULL, content_id TEXT NOT NULL, watched_s REAL, duration_s REAL, first_at INTEGER, last_at INTEGER, origin TEXT,",
  "  PRIMARY KEY (session_id, content_id)",
  ");",
  "CREATE TABLE IF NOT EXISTS verifications (",
  "  content_id TEXT NOT NULL, claim_text TEXT NOT NULL, claim_kind TEXT, claim_t REAL, verdict TEXT, reason TEXT,",
  "  result TEXT, thresholds_used TEXT, checked_at INTEGER, model TEXT, search_provider TEXT,",
  "  PRIMARY KEY (content_id, claim_text)",
  ");",
  "CREATE TABLE IF NOT EXISTS verify_feedback (",
  "  feedback_id INTEGER PRIMARY KEY AUTOINCREMENT, content_id TEXT NOT NULL, claim_text TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER",
  ");",
  // PLAN-VERIFY-IMPROVEMENTS §5.2 / §8：每条内容的核验输入进度 + 本轮没安排上的候选待办（有界，只存不判断）
  "CREATE TABLE IF NOT EXISTS verify_progress (",
  "  content_id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at INTEGER",
  ");",
].join("\n");

const ITEM_COLUMNS = [
  "content_id", "platform", "canonical_key", "title", "url", "source_id", "source_name",
  "duration_s", "view_count", "danmaku_count", "published_at", "fetched_at",
  "desc_text", "comments", "tags", "topics", "facets", "value_notes", "origin", "annotation",
];

export function createStore(options = {}) {
  const file = options.file ?? ":memory:";
  const profileId = options.profileId ?? DEFAULT_PROFILE_ID;
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });

  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA busy_timeout = 2000");
  db.exec(SCHEMA);
  const segCols = db.prepare("PRAGMA table_info(transcript_segments)").all();
  if (!segCols.some((c) => c?.name === "source")) {
    db.exec("ALTER TABLE transcript_segments ADD COLUMN source TEXT DEFAULT 'cc'");
  }
  const itemCols = db.prepare("PRAGMA table_info(items)").all();
  if (!itemCols.some((c) => c?.name === "tags")) {
    db.exec("ALTER TABLE items ADD COLUMN tags TEXT DEFAULT '[]'");
  }
  const perspectives = createPerspectiveStorage(db);

  const stmts = {
    insertItem: db.prepare(
      "INSERT INTO items (" + ITEM_COLUMNS.join(",") + ") VALUES (" + ITEM_COLUMNS.map(() => "?").join(",") + ")" +
      " ON CONFLICT(content_id) DO UPDATE SET " +
      ITEM_COLUMNS.filter((column) => column !== "content_id").map((column) => column + "=excluded." + column).join(", "),
    ),
    getItem: db.prepare("SELECT * FROM items WHERE content_id = ?"),
    allItems: db.prepare("SELECT * FROM items ORDER BY fetched_at ASC, content_id ASC"),
    insertExposure: db.prepare(
      "INSERT OR IGNORE INTO exposures (exposure_id,profile_id,session_id,content_id,exposed_at,page_context,observable_rank,origin) VALUES (?,?,?,?,?,?,?,?)",
    ),
    allExposures: db.prepare("SELECT * FROM exposures ORDER BY exposed_at ASC, exposure_id ASC"),
    insertAction: db.prepare(
      "INSERT OR IGNORE INTO actions (action_id,profile_id,session_id,exposure_id,content_id,topic_id,action_type,occurred_at,watch_seconds,origin) VALUES (?,?,?,?,?,?,?,?,?,?)",
    ),
    allActions: db.prepare("SELECT * FROM actions ORDER BY occurred_at ASC, action_id ASC"),
    getGoal: db.prepare("SELECT * FROM goal WHERE profile_id = ?"),
    setGoal: db.prepare(
      "INSERT INTO goal (profile_id,goal_text,intent_mode,goal_topics,exclusions,exploration_level,updated_at,version,source) VALUES (?,?,?,?,?,?,?,?,?)" +
      " ON CONFLICT(profile_id) DO UPDATE SET goal_text=excluded.goal_text, intent_mode=excluded.intent_mode," +
      " goal_topics=excluded.goal_topics, exclusions=excluded.exclusions, exploration_level=excluded.exploration_level," +
      " updated_at=excluded.updated_at, version=excluded.version, source=excluded.source",
    ),
    countItems: db.prepare("SELECT COUNT(*) AS n FROM items"),
    countExposures: db.prepare("SELECT COUNT(*) AS n FROM exposures"),
    countActions: db.prepare("SELECT COUNT(*) AS n FROM actions"),
    origins: db.prepare("SELECT DISTINCT origin FROM items UNION SELECT DISTINCT origin FROM exposures"),
    allAnnotations: db.prepare("SELECT annotation FROM items"),
    clearItems: db.prepare("DELETE FROM items"),
    clearExposures: db.prepare("DELETE FROM exposures"),
    clearActions: db.prepare("DELETE FROM actions"),
    clearGoal: db.prepare("DELETE FROM goal"),
    deleteGoalForProfile: db.prepare("DELETE FROM goal WHERE profile_id = ?"),
    clearConfig: db.prepare("DELETE FROM config"),
    clearVerifications: db.prepare("DELETE FROM verifications"),
    clearVerifyFeedback: db.prepare("DELETE FROM verify_feedback"),
    upsertVerification: db.prepare(
      "INSERT INTO verifications (content_id,claim_text,claim_kind,claim_t,verdict,reason,result,thresholds_used,checked_at,model,search_provider) VALUES (?,?,?,?,?,?,?,?,?,?,?)" +
      " ON CONFLICT(content_id,claim_text) DO UPDATE SET claim_kind=excluded.claim_kind, claim_t=excluded.claim_t, verdict=excluded.verdict, reason=excluded.reason," +
      " result=excluded.result, thresholds_used=excluded.thresholds_used, checked_at=excluded.checked_at, model=excluded.model, search_provider=excluded.search_provider",
    ),
    verificationsFor: db.prepare("SELECT * FROM verifications WHERE content_id = ? ORDER BY COALESCE(claim_t, 1e12) ASC, claim_text ASC"),
    allVerifications: db.prepare("SELECT * FROM verifications ORDER BY content_id ASC, COALESCE(claim_t, 1e12) ASC, claim_text ASC"),
    insertVerifyFeedback: db.prepare("INSERT OR IGNORE INTO verify_feedback (feedback_id,content_id,claim_text,kind,at) VALUES (?,?,?,?,?)"),
    verifyFeedbackFor: db.prepare("SELECT * FROM verify_feedback WHERE content_id = ? ORDER BY feedback_id ASC"),
    allVerifyFeedback: db.prepare("SELECT * FROM verify_feedback ORDER BY feedback_id ASC"),
    getVerifyProgress: db.prepare("SELECT * FROM verify_progress WHERE content_id = ?"),
    allVerifyProgress: db.prepare("SELECT * FROM verify_progress ORDER BY content_id ASC"),
    upsertVerifyProgress: db.prepare(
      "INSERT INTO verify_progress (content_id,payload,updated_at) VALUES (?,?,?)" +
      " ON CONFLICT(content_id) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at",
    ),
    clearVerifyProgress: db.prepare("DELETE FROM verify_progress"),
    clearSegments: db.prepare("DELETE FROM transcript_segments"),
    clearCoverage: db.prepare("DELETE FROM watch_coverage"),
    clearVisits: db.prepare("DELETE FROM watch_visits"),
    upsertVisit: db.prepare(
      "INSERT INTO watch_visits (session_id,content_id,watched_s,duration_s,first_at,last_at,origin) VALUES (?,?,?,?,?,?,?)" +
      " ON CONFLICT(session_id,content_id) DO UPDATE SET watched_s=MAX(COALESCE(watch_visits.watched_s,0), excluded.watched_s)," +
      " duration_s=COALESCE(excluded.duration_s, watch_visits.duration_s), first_at=MIN(watch_visits.first_at, excluded.first_at)," +
      " last_at=MAX(watch_visits.last_at, excluded.last_at)",
    ),
    allVisits: db.prepare("SELECT * FROM watch_visits ORDER BY first_at ASC, session_id ASC, content_id ASC"),
    upsertSegment: db.prepare(
      "INSERT INTO transcript_segments (content_id,t_ms,t_end_ms,text,observed_at,origin,source) VALUES (?,?,?,?,?,?,?)" +
      " ON CONFLICT(content_id,t_ms) DO UPDATE SET" +
      " t_end_ms=CASE WHEN transcript_segments.source = 'cc' AND excluded.source = 'asr' THEN transcript_segments.t_end_ms ELSE MAX(COALESCE(transcript_segments.t_end_ms,0), excluded.t_end_ms) END," +
      " text=CASE WHEN transcript_segments.source = 'cc' AND excluded.source = 'asr' THEN transcript_segments.text ELSE excluded.text END," +
      " observed_at=CASE WHEN transcript_segments.source = 'cc' AND excluded.source = 'asr' THEN transcript_segments.observed_at ELSE excluded.observed_at END," +
      " source=CASE WHEN transcript_segments.source = 'cc' AND excluded.source = 'asr' THEN 'cc' ELSE excluded.source END",
    ),
    segmentExists: db.prepare("SELECT 1 AS x FROM transcript_segments WHERE content_id = ? AND t_ms = ?"),
    countSegments: db.prepare("SELECT COUNT(*) AS n FROM transcript_segments WHERE content_id = ?"),
    segmentsFor: db.prepare("SELECT * FROM transcript_segments WHERE content_id = ? ORDER BY t_ms ASC"),
    allSegments: db.prepare("SELECT * FROM transcript_segments ORDER BY content_id ASC, t_ms ASC"),
    getCoverage: db.prepare("SELECT * FROM watch_coverage WHERE content_id = ?"),
    allCoverage: db.prepare("SELECT * FROM watch_coverage ORDER BY content_id ASC"),
    setCoverage: db.prepare(
      "INSERT INTO watch_coverage (content_id,intervals,duration_s,subtitle_seen,updated_at) VALUES (?,?,?,?,?)" +
      " ON CONFLICT(content_id) DO UPDATE SET intervals=excluded.intervals, duration_s=COALESCE(excluded.duration_s, watch_coverage.duration_s)," +
      " subtitle_seen=MAX(watch_coverage.subtitle_seen, excluded.subtitle_seen), updated_at=excluded.updated_at",
    ),
    getConfig: db.prepare("SELECT value FROM config WHERE key = ?"),
    setConfig: db.prepare("INSERT INTO config (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value"),
  };

  function upsertItem(item) {
    if (!item || !item.content_id) throw new TypeError("item.content_id is required");
    const existing = getItem(item.content_id);
    const merged = existing ? mergeItem(existing, item) : withDefaults(item);
    stmts.insertItem.run(...ITEM_COLUMNS.map((column) => columnValue(merged, column)));
    return getItem(item.content_id);
  }

  function getItem(contentId) {
    const row = stmts.getItem.get(contentId);
    return row ? rowToItem(row) : null;
  }

  function ensureItemForObservation(observation) {
    if (!observation || !observation.content_id) throw new TypeError("observation.content_id is required");
    const existing = getItem(observation.content_id);
    upsertItem({ ...observation, annotation: { status: "pending", model: null, at: null } });
    return { content_id: observation.content_id, created: !existing };
  }

  function addExposure(exposure) {
    if (!exposure || !exposure.exposure_id) throw new TypeError("exposure.exposure_id is required");
    const result = stmts.insertExposure.run(
      exposure.exposure_id,
      exposure.profile_id ?? profileId,
      textOrNull(exposure.session_id),
      textOrNull(exposure.content_id),
      numOrNull(exposure.exposed_at),
      textOrNull(exposure.page_context),
      numOrNull(exposure.observable_rank),
      textOrNull(exposure.origin),
    );
    return result.changes > 0;
  }

  function addAction(action) {
    if (!action || !action.action_id) throw new TypeError("action.action_id is required");
    const result = stmts.insertAction.run(
      action.action_id,
      action.profile_id ?? profileId,
      textOrNull(action.session_id),
      textOrNull(action.exposure_id),
      textOrNull(action.content_id),
      textOrNull(action.topic_id),
      textOrNull(action.action_type),
      numOrNull(action.occurred_at),
      numOrNull(action.watch_seconds),
      textOrNull(action.origin),
    );
    return result.changes > 0;
  }

  function setGoal(goal) {
    if (!goal || !goal.profile_id) throw new TypeError("goal.profile_id is required");
    stmts.setGoal.run(
      goal.profile_id,
      textOrNull(goal.goal_text),
      textOrNull(goal.intent_mode),
      JSON.stringify(Array.isArray(goal.goal_topics) ? goal.goal_topics : []),
      JSON.stringify(Array.isArray(goal.exclusions) ? goal.exclusions : []),
      numOrNull(goal.exploration_level),
      numOrNull(goal.updated_at),
      numOrNull(goal.version),
      textOrNull(goal.source),
    );
    return getGoal(goal.profile_id);
  }

  function getGoal(id = profileId) {
    const row = stmts.getGoal.get(id);
    if (!row) return null;
    return {
      profile_id: row.profile_id,
      goal_text: row.goal_text ?? "",
      intent_mode: row.intent_mode ?? "relax",
      goal_topics: parseJson(row.goal_topics, []),
      exclusions: parseJson(row.exclusions, []),
      exploration_level: row.exploration_level ?? 0.5,
      updated_at: row.updated_at ?? 0,
      version: row.version ?? 0,
      source: row.source ?? "user",
    };
  }

  function clearGoal(id = profileId) {
    const result = stmts.deleteGoalForProfile.run(id);
    return result.changes > 0;
  }

  function patchItem(contentId, patch) {
    const existing = getItem(contentId);
    if (!existing) return null;
    return upsertItem({ ...existing, ...patch });
  }

  function reset() {
    const cleared = counts();
    const preservedKeys = [
      "display_text_size",
      "display_font_scale",
      "display_orb_size",
      "display_theme",
      "display_browse_reminder_minutes",
      "display_care_mode",
      "search_daily_budget",
      "verify_guard_mode",
      "perspectives_auto_enabled",
      "verify_muted_kinds",
    ];
    const preserved = preservedKeys
      .map((key) => [key, stmts.getConfig.get(key)?.value ?? null])
      .filter(([, value]) => value != null);
    db.exec("BEGIN");
    try {
      db.exec("DELETE FROM debug_records");
      stmts.clearItems.run();
      stmts.clearExposures.run();
      stmts.clearActions.run();
      stmts.clearGoal.run();
      stmts.clearConfig.run();
      for (const [key, value] of preserved) stmts.setConfig.run(key, value);
      stmts.clearSegments.run();
      stmts.clearCoverage.run();
      stmts.clearVisits.run();
      stmts.clearVerifications.run();
      stmts.clearVerifyFeedback.run();
      stmts.clearVerifyProgress.run();
      perspectives.clearPerspectives();
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return cleared;
  }


  // ---- 字幕与观看覆盖（契约 §11）----
  // 每条内容最多存 maxPerContent 句；超过的新句子直接丢（不挤掉旧的，保证先看到的先留下）。
  function upsertSegments(contentId, segments, meta = {}) {
    if (!contentId) throw new TypeError("contentId is required");
    const cap = Number.isInteger(meta.maxPerContent) ? meta.maxPerContent : 2000;
    let stored = 0;
    db.exec("BEGIN");
    try {
      let have = stmts.countSegments.get(contentId).n;
      for (const seg of Array.isArray(segments) ? segments : []) {
        const text = textOrNull(seg?.text);
        const t = Number(seg?.t);
        if (!text || !Number.isFinite(t) || t < 0) continue;
        const tEnd = Number.isFinite(Number(seg?.t_end)) && Number(seg.t_end) >= t ? Number(seg.t_end) : t;
        const tMs = Math.round(t * 1000);
        const exists = stmts.segmentExists.get(contentId, tMs);
        if (!exists && have >= cap) continue;
        const segSource = (seg?.source ?? meta.source) === "asr" ? "asr" : "cc";
        stmts.upsertSegment.run(contentId, tMs, Math.round(tEnd * 1000), text, numOrNull(meta.observed_at), textOrNull(meta.origin), segSource);
        if (!exists) have += 1;
        stored += 1;
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    return stored;
  }

  function getSegments(contentId) {
    return stmts.segmentsFor.all(contentId).map(rowToSegment);
  }

  function getCoverage(contentId) {
    const row = stmts.getCoverage.get(contentId);
    return row ? rowToCoverage(row) : null;
  }

  function setCoverage(entry) {
    if (!entry?.content_id) throw new TypeError("coverage.content_id is required");
    stmts.setCoverage.run(
      entry.content_id,
      JSON.stringify(Array.isArray(entry.intervals) ? entry.intervals : []),
      numOrNull(entry.duration_s),
      entry.subtitle_seen ? 1 : 0,
      numOrNull(entry.updated_at),
    );
    return getCoverage(entry.content_id);
  }

  function upsertVisit(entry) {
    if (!entry?.session_id || !entry?.content_id) throw new TypeError("visit.session_id and content_id are required");
    const first = numOrNull(entry.first_at) ?? numOrNull(entry.last_at) ?? 0;
    stmts.upsertVisit.run(
      String(entry.session_id),
      entry.content_id,
      numOrNull(entry.watched_s) ?? 0,
      numOrNull(entry.duration_s),
      first,
      numOrNull(entry.last_at) ?? first,
      entry.origin ?? "real",
    );
  }

  function getVisits() {
    return stmts.allVisits.all().map(rowToVisit);
  }

  // ---- 核验结论与反馈（契约 §12）----
  function upsertVerification(entry) {
    if (!entry?.content_id || !entry?.claim_text) throw new TypeError("content_id and claim_text are required");
    stmts.upsertVerification.run(
      entry.content_id,
      entry.claim_text,
      textOrNull(entry.claim_kind),
      numOrNull(entry.claim_t),
      textOrNull(entry.verdict),
      textOrNull(entry.reason),
      JSON.stringify(entry.result ?? null),
      JSON.stringify(entry.thresholds_used ?? null),
      numOrNull(entry.checked_at),
      textOrNull(entry.model),
      textOrNull(entry.search_provider),
    );
  }

  function getVerifications(contentId) {
    // 不传 contentId = 全库（诊断报告用）
    const rows = contentId ? stmts.verificationsFor.all(contentId) : stmts.allVerifications.all();
    return rows.map((row) => rowToVerification(row)); // 不能写 .map(rowToVerification)：下标会被当成 flat 参数
  }

  // 「判错了」不只是记一笔：把这条结论标成 user_disputed，之后不再自动弹（VERIFY-SPEC §9）。
  // 结论本身不改写——用户仍能点开看到它是怎么来的，以及自己标记过。
  function markVerificationDisputed(contentId, claimText, at = null) {
    const rows = stmts.verificationsFor.all(contentId);
    const row = rows.find((entry) => entry.claim_text === claimText);
    if (!row) return false;
    const result = { ...(parseJson(row.result, {}) ?? {}), user_disputed: true, user_disputed_at: numOrNull(at) };
    stmts.upsertVerification.run(contentId, row.claim_text, row.claim_kind, row.claim_t, row.verdict, row.reason,
      JSON.stringify(result), row.thresholds_used, row.checked_at, row.model, row.search_provider);
    return true;
  }

  function addVerifyFeedback(entry) {
    if (!entry?.content_id || !entry?.claim_text || !entry?.kind) throw new TypeError("content_id, claim_text and kind are required");
    const info = stmts.insertVerifyFeedback.run(entry.feedback_id ?? null, entry.content_id, entry.claim_text, entry.kind, numOrNull(entry.at));
    return info.changes > 0;
  }

  function getVerifyFeedback(contentId) {
    return (contentId ? stmts.verifyFeedbackFor.all(contentId) : stmts.allVerifyFeedback.all()).map(rowToFeedback);
  }

  // ---- 核验输入进度与候选待办（PLAN-VERIFY-IMPROVEMENTS §5.2 / §8）----
  // 只做存储：不读系统时钟、不做业务判断、不调外部服务。合并规则与上限写在本文件末尾的纯函数里。
  function putVerifyProgress(contentId, patch = {}) {
    if (!contentId) throw new TypeError("contentId is required");
    const current = getVerifyProgress(contentId);
    // 版本变化 = 确认规则变了：旧键是旧规则下确认的，不能并进新版本（审核 F10）。
    // 旧进度作为历史留在原记录里没有意义，直接以新版本重新开始；待办按条目的 policy_version 逐条判断。
    const versionChanged = Boolean(current && patch.policy_version && current.policy_version && current.policy_version !== patch.policy_version);
    const payload = {
      processed_keys: mergeProcessedKeys(versionChanged ? [] : current?.processed_keys, patch.processed_keys),
      // pending_replace=true：本次给的清单就是全部待办（用于"已排上的从待办里移除"）；缺省仍是并集
      pending: patch.pending_replace === true ? mergePending([], patch.pending) : mergePending(current?.pending, patch.pending),
      policy_version: typeof patch.policy_version === "string"
        ? textOrNull(patch.policy_version)
        : current?.policy_version ?? null,
    };
    // at 只用调用方传入的值（缺省 0，不读时钟）；重放导出行时退回行里的 updated_at，保证往返不丢时间戳。
    const updatedAt = numOrNull(patch.at) ?? numOrNull(patch.updated_at) ?? 0;
    stmts.upsertVerifyProgress.run(contentId, JSON.stringify(payload), updatedAt);
    return { content_id: contentId, ...payload, updated_at: updatedAt };
  }

  // payload 解析失败时不抛异常，按"无记录"处理（测试里固定这一选择）。
  function getVerifyProgress(contentId) {
    if (!contentId) return null;
    const row = stmts.getVerifyProgress.get(contentId);
    return row ? rowToVerifyProgress(row) : null;
  }

  function clearVerifyProgress() {
    return Number(stmts.clearVerifyProgress.run().changes ?? 0);
  }

  function counts() {
    return {
      items: stmts.countItems.get().n,
      exposures: stmts.countExposures.get().n,
      actions: stmts.countActions.get().n,
    };
  }

  function dataMode() {
    const origins = new Set(stmts.origins.all().map((row) => row.origin).filter(Boolean));
    if (!origins.size) return "empty";
    const hasReal = origins.has("real");
    // reference（人工参考资料）不是观察得到的真实曝光，与 synthetic 同属非实时数据
    const hasNonReal = [...origins].some((origin) => origin !== "real");
    if (hasReal && hasNonReal) return "mixed";
    return hasReal ? "real" : "synthetic";
  }

  // 标注进度：unknown（关键词兜底/未标）与 pending（还没跑）都算未标，界面据此说"AI 标注中"。
  // version：当前打标提示词版本。这之前标注的条目算"版本过旧"，按待标计（要重标），
  // 否则改了提示词，库里的旧判定会一直挂着不走。
  function labelCounts(version = null) {
    const tally = { labeled: 0, pending: 0, unknown: 0, manual: 0, unlabeled: 0, stale: 0 };
    for (const row of stmts.allAnnotations.all()) {
      const annotation = parseJson(row.annotation, {});
      const status = annotation?.status ?? "pending";
      const stale = Boolean(version) && status === "ai" && annotation?.prompt_version !== version;
      if (stale) {
        tally.stale += 1;
        tally.pending += 1;
      } else if (status === "ai" || status === "local") tally.labeled += 1;
      else if (status === "manual") tally.manual += 1;
      else if (status === "unknown") tally.unknown += 1;
      else tally.pending += 1;
    }
    tally.unlabeled = tally.pending + tally.unknown;
    return tally;
  }

  function stats() {
    const base = counts();
    const goal = getGoal();
    return { counts: base, data_mode: dataMode(), goal_present: Boolean(goal) };
  }

  // 有界的本地诊断记录。只接受调用方已白名单化的数据；不保存请求头、密钥或原始异常。
  function putDebug(entry) {
    if (!entry?.id || !["verify_round", "issue", "capture", "source_link"].includes(entry.kind)) throw new TypeError("invalid debug record");
    db.prepare("INSERT OR REPLACE INTO debug_records VALUES (?,?,?,?,?)").run(entry.id, entry.kind, entry.content_id ?? null, entry.at, JSON.stringify(entry));
    const cap = entry.kind === "issue" ? 500 : 2000;
    db.prepare("DELETE FROM debug_records WHERE kind=? AND id NOT IN (SELECT id FROM debug_records WHERE kind=? ORDER BY at DESC, rowid DESC LIMIT ?)").run(entry.kind, entry.kind, cap);
    return entry;
  }
  function getDebug(kind, contentId) {
    return db.prepare("SELECT payload FROM debug_records WHERE (? IS NULL OR kind=?) AND (? IS NULL OR content_id=?) ORDER BY at ASC, rowid ASC")
      .all(kind ?? null, kind ?? null, contentId ?? null, contentId ?? null).map((r) => JSON.parse(r.payload));
  }

  function exportJSONL() {
    const lines = perspectives.exportPerspectives().map((r) => JSON.stringify(r));
    for (const entry of getDebug()) lines.push(JSON.stringify({ type: "debug", ...entry }));
    for (const item of getItems()) lines.push(JSON.stringify({ type: "item", ...item }));
    for (const exposure of getExposures()) lines.push(JSON.stringify({ type: "exposure", ...exposure }));
    for (const action of getActions()) lines.push(JSON.stringify({ type: "action", ...action }));
    const goal = getGoal();
    if (goal) lines.push(JSON.stringify({ type: "goal", ...goal }));
    for (const row of stmts.allSegments.all()) lines.push(JSON.stringify({ type: "transcript", ...rowToSegment(row) }));
    for (const row of stmts.allCoverage.all()) lines.push(JSON.stringify({ type: "coverage", ...rowToCoverage(row) }));
    for (const row of stmts.allVisits.all()) lines.push(JSON.stringify({ type: "visit", ...rowToVisit(row) }));
    for (const row of stmts.allVerifications.all()) lines.push(JSON.stringify({ type: "verification", ...rowToVerification(row, true) }));
    for (const row of stmts.allVerifyFeedback.all()) lines.push(JSON.stringify({ type: "verify_feedback", ...rowToFeedback(row) }));
    for (const row of stmts.allVerifyProgress.all()) {
      const progress = rowToVerifyProgress(row);
      if (progress) lines.push(JSON.stringify({ type: "verify_progress", ...progress }));
    }
    return lines.length ? lines.join("\n") + "\n" : "";
  }

  function getItems() {
    return stmts.allItems.all().map(rowToItem);
  }

  function getExposures() {
    return stmts.allExposures.all().map((row) => ({
      exposure_id: row.exposure_id,
      profile_id: row.profile_id,
      session_id: row.session_id,
      content_id: row.content_id,
      exposed_at: row.exposed_at,
      page_context: row.page_context,
      observable_rank: row.observable_rank,
      origin: row.origin,
    }));
  }

  function getActions() {
    return stmts.allActions.all().map((row) => ({
      action_id: row.action_id,
      profile_id: row.profile_id,
      session_id: row.session_id,
      exposure_id: row.exposure_id,
      content_id: row.content_id,
      topic_id: row.topic_id,
      action_type: row.action_type,
      occurred_at: row.occurred_at,
      watch_seconds: row.watch_seconds,
      origin: row.origin,
    }));
  }

  return {
    ...perspectives,
    file,
    putDebug,
    getDebug,
    getItems,
    getItem,
    getExposures,
    getActions,
    getGoal,
    upsertItem,
    patchItem,
    addExposure,
    addAction,
    setGoal,
    clearGoal,
    ensureItemForObservation,
    upsertSegments,
    getSegments,
    getCoverage,
    setCoverage,
    upsertVisit,
    getVisits,
    upsertVerification,
    getVerifications,
    addVerifyFeedback,
    markVerificationDisputed,
    getVerifyFeedback,
    putVerifyProgress,
    getVerifyProgress,
    clearVerifyProgress,
    stats,
    counts,
    labelCounts,
    dataMode,
    exportJSONL,
    reset,
    getConfig: (key) => stmts.getConfig.get(key)?.value ?? null,
    setConfig: (key, value) => stmts.setConfig.run(key, String(value)),
    close: () => db.close(),
  };
}

function rowToSegment(row) {
  return {
    content_id: row.content_id,
    t: row.t_ms / 1000,
    t_end: (row.t_end_ms ?? row.t_ms) / 1000,
    text: row.text ?? "",
    observed_at: row.observed_at,
    origin: row.origin ?? "real",
    source: row.source === "asr" ? "asr" : "cc",
  };
}

// 默认返回完整结论对象（result）；export=true 时返回带元数据的扁平行，便于重放读回
function rowToVerification(row, flat = false) {
  const result = parseJson(row.result, null);
  if (!flat) return result;
  return {
    content_id: row.content_id,
    claim_text: row.claim_text,
    claim_kind: row.claim_kind,
    claim_t: row.claim_t,
    verdict: row.verdict,
    reason: row.reason,
    result,
    thresholds_used: parseJson(row.thresholds_used, null),
    checked_at: row.checked_at,
    model: row.model,
    search_provider: row.search_provider,
  };
}

function rowToFeedback(row) {
  return { feedback_id: row.feedback_id, content_id: row.content_id, claim_text: row.claim_text, kind: row.kind, at: row.at };
}

function rowToVisit(row) {
  return {
    session_id: row.session_id,
    content_id: row.content_id,
    watched_s: row.watched_s,
    duration_s: row.duration_s,
    first_at: row.first_at,
    last_at: row.last_at,
    origin: row.origin,
  };
}

function rowToCoverage(row) {
  return {
    content_id: row.content_id,
    intervals: parseJson(row.intervals, []),
    duration_s: row.duration_s,
    subtitle_seen: row.subtitle_seen === 1,
    updated_at: row.updated_at,
  };
}

function rowToItem(row) {
  return {
    content_id: row.content_id,
    platform: row.platform,
    canonical_key: row.canonical_key,
    title: row.title ?? "",
    url: row.url ?? "",
    source_id: row.source_id,
    source_name: row.source_name,
    duration_s: row.duration_s,
    view_count: row.view_count,
    danmaku_count: row.danmaku_count,
    published_at: row.published_at,
    fetched_at: row.fetched_at,
    desc: row.desc_text ?? "",
    comments: parseJson(row.comments, []),
    tags: parseJson(row.tags, []),
    topics: parseJson(row.topics, []),
    facets: parseJson(row.facets, []),
    value_notes: parseJson(row.value_notes, null),
    origin: row.origin ?? "real",
    annotation: parseJson(row.annotation, { status: "pending", model: null, at: null }),
  };
}

function withDefaults(item) {
  return {
    content_id: item.content_id,
    platform: item.platform ?? "bilibili",
    canonical_key: item.canonical_key ?? item.content_id,
    title: item.title ?? "",
    url: item.url ?? "",
    source_id: item.source_id ?? null,
    source_name: item.source_name ?? null,
    duration_s: item.duration_s ?? null,
    view_count: item.view_count ?? null,
    danmaku_count: item.danmaku_count ?? null,
    published_at: item.published_at ?? null,
    fetched_at: item.fetched_at ?? null,
    desc: item.desc ?? "",
    comments: Array.isArray(item.comments) ? item.comments : [],
    tags: Array.isArray(item.tags) ? item.tags : [],
    topics: Array.isArray(item.topics) ? item.topics : [],
    facets: Array.isArray(item.facets) ? item.facets : [],
    value_notes: item.value_notes ?? null,
    origin: item.origin ?? "real",
    annotation: item.annotation ?? { status: "pending", model: null, at: null },
  };
}

// 观测会反复到达（滚动上报），只允许把"更全/更新的数据"补进来；
// 已有的人工更正（annotation=manual）和模型标注不被 pending 观测覆盖。
function mergeItem(existing, incoming) {
  const manual = existing.annotation?.status === "manual";
  const incomingAnnotation = incoming.annotation;
  const annotation = manual
    ? existing.annotation
    : incomingAnnotation && incomingAnnotation.status && incomingAnnotation.status !== "pending"
      ? incomingAnnotation
      : existing.annotation;
  const incomingNotes = incoming.value_notes;
  const existingNotes = existing.value_notes;
  const valueNotes = manual
    ? existingNotes
    : incomingNotes && typeof incomingNotes === "object" && !Array.isArray(incomingNotes)
      ? {
          ...(existingNotes && typeof existingNotes === "object" && !Array.isArray(existingNotes) ? existingNotes : {}),
          ...incomingNotes,
        }
      : incomingNotes ?? existingNotes;
  return {
    content_id: existing.content_id,
    platform: exists(existing.platform) ?? "bilibili",
    canonical_key: exists(existing.canonical_key) ?? existing.content_id,
    title: nonEmpty(incoming.title) ?? existing.title,
    url: nonEmpty(incoming.url) ?? existing.url,
    source_id: incoming.source_id ?? existing.source_id,
    source_name: nonEmpty(incoming.source_name) ?? existing.source_name,
    duration_s: incoming.duration_s ?? existing.duration_s,
    view_count: incoming.view_count ?? existing.view_count,
    danmaku_count: incoming.danmaku_count ?? existing.danmaku_count,
    published_at: incoming.published_at ?? existing.published_at,
    fetched_at: incoming.fetched_at ?? existing.fetched_at,
    desc: nonEmpty(incoming.desc) ?? existing.desc,
    comments: Array.isArray(incoming.comments) && incoming.comments.length ? incoming.comments : existing.comments,
    tags: Array.isArray(incoming.tags) && incoming.tags.length ? incoming.tags : existing.tags,
    topics: manual ? existing.topics : Array.isArray(incoming.topics) && incoming.topics.length ? incoming.topics : existing.topics,
    facets: Array.isArray(incoming.facets) && incoming.facets.length ? incoming.facets : existing.facets,
    value_notes: valueNotes,
    origin: existing.origin ?? incoming.origin ?? "real",
    annotation,
  };
}

function columnValue(item, column) {
  switch (column) {
    case "desc_text":
      return textOrNull(item.desc);
    case "comments":
      return JSON.stringify(Array.isArray(item.comments) ? item.comments : []);
    case "tags":
      return JSON.stringify(Array.isArray(item.tags) ? item.tags : []);
    case "topics":
      return JSON.stringify(Array.isArray(item.topics) ? item.topics : []);
    case "facets":
      return JSON.stringify(Array.isArray(item.facets) ? item.facets : []);
    case "value_notes":
      return item.value_notes == null ? null : JSON.stringify(item.value_notes);
    case "annotation":
      return JSON.stringify(item.annotation ?? { status: "pending", model: null, at: null });
    default:
      return item[column] ?? null;
  }
}

// 核验进度的纯逻辑：合并、覆盖、截断。只处理入参，不读时钟、不碰 db。
// processed_keys 取并集且保序（已有的在前，新键追加），超上限保留末尾；pending 按 key 覆盖且保位，同样保留末尾。
function mergeProcessedKeys(existing, incoming) {
  const merged = [];
  const seen = new Set();
  for (const key of [...(Array.isArray(existing) ? existing : []), ...(Array.isArray(incoming) ? incoming : [])]) {
    if (typeof key !== "string" || !key || seen.has(key)) continue;
    seen.add(key);
    merged.push(key);
  }
  return trimOldest(merged, VERIFY_PROGRESS_MAX_PROCESSED);
}

function mergePending(existing, incoming) {
  const byKey = new Map();
  for (const entry of [...(Array.isArray(existing) ? existing : []), ...(Array.isArray(incoming) ? incoming : [])]) {
    const normalized = normalizePendingEntry(entry);
    // 同 key 覆盖内容但保留首次插入的位置，顺序因此只取决于第一次出现的顺序
    if (normalized) byKey.set(normalized.key, normalized);
  }
  return trimOldest([...byKey.values()], VERIFY_PROGRESS_MAX_PENDING);
}

// 待办条目：key/quote/reason/at 之外，还保存经过校验的候选快照与规则版本，
// 这样下一轮新字幕到来时能把候选恢复进选择集（审核 F06）。
// 上限必须容得下合法的 agent 候选（断言 + 4 个锚点 + context + plan 约 1KB，审核 N07 实测 988 字符）。
const PENDING_CLAIM_MAX_CHARS = 4000;
function normalizePendingEntry(entry) {
  if (!entry || typeof entry !== "object") return null;
  const key = textOrNull(entry.key);
  if (!key) return null;
  const claim = entry.claim && typeof entry.claim === "object" ? entry.claim : null;
  const full = claim ? JSON.stringify(claim) : null;
  // 装不下就退到"恢复最小集"（文本/对象/限定/查询），并明确标记被裁剪——绝不无声丢字段；
  // 真装不下时记 claim_unsaved，调用方与诊断能看到这条待办恢复不了（审核 N07）。
  const minimal = claim ? {
    text: textOrNull(claim.text),
    kind: textOrNull(claim.kind),
    query: textOrNull(claim.query),
    t: numOrNull(claim.t),
    ...(claim.context && typeof claim.context === "object" ? { context: claim.context } : {}),
  } : null;
  const stored = !claim
    ? {}
    : full.length <= PENDING_CLAIM_MAX_CHARS
      ? { claim, claim_state: "full" }
      : JSON.stringify(minimal).length <= PENDING_CLAIM_MAX_CHARS
        ? { claim: minimal, claim_state: "minimal" }
        : { claim_state: "unsaved" };
  return {
    key,
    quote: textOrNull(entry.quote),
    reason: textOrNull(entry.reason),
    at: numOrNull(entry.at),
    ...(textOrNull(entry.policy_version) ? { policy_version: textOrNull(entry.policy_version) } : {}),
    ...stored,
  };
}

function trimOldest(list, cap) {
  return list.length > cap ? list.slice(list.length - cap) : list;
}

// 解析失败返回 null（不抛异常），调用方按"无记录"处理；导出行据此跳过坏行。
function rowToVerifyProgress(row) {
  const payload = parseJson(row.payload, null);
  if (!payload || typeof payload !== "object") return null;
  return {
    content_id: row.content_id,
    processed_keys: mergeProcessedKeys(payload.processed_keys, []),
    pending: mergePending(payload.pending, []),
    policy_version: textOrNull(payload.policy_version),
    updated_at: numOrNull(row.updated_at) ?? 0,
  };
}

function parseJson(value, fallback) {
  if (value == null) return fallback;
  try {
    const parsed = JSON.parse(value);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function textOrNull(value) {
  return typeof value === "string" && value ? value : value == null ? null : String(value);
}

function numOrNull(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nonEmpty(value) {
  return typeof value === "string" && value.trim() ? value : null;
}

function exists(value) {
  return value == null ? null : value;
}
