// mine 存储层：独立 SQLite 文件（默认 <dataDir>/mine.db），不碰主模块的任何一张表。
// 为什么另开一个库：主模块的 store.js 一行都不用改，两个库互不污染（counter/04 §4）。
//
// 三张核心表：
//   mine_items  内容元数据（跨 run 复用，tid 不会变，终身缓存）
//   mine_events 本次运行的原始事件（曝光/打开/搜索），按 run 隔离
//   mine_plays  播放累计（按 run+session+bvid 取最大值）
//   mine_runs   每次运行的汇总快照（不可变）

import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { normalizeGoal } from "../../core/stream-analysis/goal.js";
import { hashGoal } from "../../core/stream-analysis/models/glue.js";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS mine_items (
  bvid TEXT PRIMARY KEY,
  url TEXT,
  title TEXT,
  up_mid TEXT,
  up_name TEXT,
  duration_s REAL,
  view_count INTEGER,
  danmaku_count INTEGER,
  pubdate_raw TEXT,
  pubdate_ts INTEGER,
  is_ad INTEGER NOT NULL DEFAULT 0,
  cat_tid INTEGER,
  cat_tid_v2 INTEGER,
  cat_l1 TEXT,
  cat_source TEXT,
  cat_conf REAL,
  taxonomy_version INTEGER,
  status TEXT NOT NULL DEFAULT 'ok',
  first_seen INTEGER,
  last_seen INTEGER,
  enriched_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_mine_items_cat ON mine_items (cat_l1);

CREATE TABLE IF NOT EXISTS mine_events (
  event_id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  bvid TEXT,
  session_id TEXT,
  page_context TEXT,
  at INTEGER NOT NULL,
  visible_ms INTEGER,
  visible_ratio REAL,
  gazed INTEGER,
  focused INTEGER,
  rank INTEGER,
  entry_index INTEGER,
  keyword TEXT
);
CREATE INDEX IF NOT EXISTS idx_mine_events_run ON mine_events (run_id, at);
CREATE INDEX IF NOT EXISTS idx_mine_events_bvid ON mine_events (bvid);

CREATE TABLE IF NOT EXISTS mine_plays (
  run_id TEXT NOT NULL,
  session_id TEXT,
  bvid TEXT NOT NULL,
  at INTEGER,
  play_seconds REAL,
  progress_ratio REAL,
  PRIMARY KEY (run_id, session_id, bvid)
);

CREATE TABLE IF NOT EXISTS mine_runs (
  run_id TEXT PRIMARY KEY,
  started_at INTEGER,
  ended_at INTEGER,
  summary TEXT,
  config_hash TEXT,
  code_ver TEXT,
  taxonomy_version INTEGER
);

CREATE TABLE IF NOT EXISTS mine_meta (
  key TEXT PRIMARY KEY,
  value TEXT
);

-- G-2 目标版本史（兼容增补，不动旧表）：每个用户保存版本一行，只存不判。
-- 同一保存版本下的异步主题识别完成后只更新该行，不再追加伪版本。
-- 旧库没有这张表的内容 → 视为"只有一个版本"，不报错。
CREATE TABLE IF NOT EXISTS goal_history (
  profile_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  effective_from INTEGER,
  goal_text TEXT,
  intent_mode TEXT,
  goal_topics TEXT,
  exclusions TEXT,
  exploration_level REAL,
  reduce_time INTEGER,
  override INTEGER,
  content_hash TEXT,
  updated_at INTEGER,
  source TEXT,
  PRIMARY KEY (profile_id, version)
);
`;

const ITEM_COLUMNS = [
  "bvid", "url", "title", "up_mid", "up_name", "duration_s", "view_count", "danmaku_count",
  "pubdate_raw", "pubdate_ts", "is_ad", "cat_tid", "cat_tid_v2", "cat_l1", "cat_source",
  "cat_conf", "taxonomy_version", "status", "first_seen", "last_seen", "enriched_at",
];

export function createStreamAnalysisStore(file) {
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA busy_timeout = 2000");
  db.exec(SCHEMA);

  const selectItem = db.prepare("SELECT * FROM mine_items WHERE bvid = ?");
  const insertItem = db.prepare(
    `INSERT INTO mine_items (${ITEM_COLUMNS.join(",")}) VALUES (${ITEM_COLUMNS.map(() => "?").join(",")})`,
  );
  const updateItem = db.prepare(
    `UPDATE mine_items SET ${ITEM_COLUMNS.filter((c) => c !== "bvid" && c !== "first_seen")
      .map((c) => `${c} = ?`).join(", ")} WHERE bvid = ?`,
  );
  const insertEvent = db.prepare(
    "INSERT OR IGNORE INTO mine_events (event_id, run_id, kind, bvid, session_id, page_context, at, visible_ms, visible_ratio, gazed, focused, rank, entry_index, keyword) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
  );
  // 曝光是"可以反复结算"的量：卡片一直挂在视口里时，每几秒上报一次累计停留；
  // 同一条曝光（event_id 相同）只把可见时长/比值/注视按最大值更新，绝不重复计数。
  const upsertImpression = db.prepare(
    `INSERT INTO mine_events (event_id, run_id, kind, bvid, session_id, page_context, at, visible_ms, visible_ratio, gazed, focused, rank, entry_index, keyword)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(event_id) DO UPDATE SET
       visible_ms = MAX(COALESCE(mine_events.visible_ms, 0), COALESCE(excluded.visible_ms, 0)),
       visible_ratio = MAX(COALESCE(mine_events.visible_ratio, 0), COALESCE(excluded.visible_ratio, 0)),
       gazed = MAX(COALESCE(mine_events.gazed, 0), COALESCE(excluded.gazed, 0)),
       focused = MAX(COALESCE(mine_events.focused, 0), COALESCE(excluded.focused, 0))`,
  );
  const insertPlay = db.prepare(
    `INSERT INTO mine_plays (run_id, session_id, bvid, at, play_seconds, progress_ratio) VALUES (?,?,?,?,?,?)
     ON CONFLICT(run_id, session_id, bvid) DO UPDATE SET
       play_seconds = MAX(COALESCE(mine_plays.play_seconds, 0), COALESCE(excluded.play_seconds, 0)),
       progress_ratio = MAX(COALESCE(mine_plays.progress_ratio, 0), COALESCE(excluded.progress_ratio, 0)),
       at = COALESCE(mine_plays.at, excluded.at)`,
  );
  const selectRun = db.prepare("SELECT * FROM mine_runs WHERE run_id = ?");
  const selectRecentRuns = db.prepare(
    "SELECT run_id, started_at, ended_at, summary FROM mine_runs ORDER BY started_at DESC LIMIT ?",
  );
  const updateRunSummary = db.prepare("UPDATE mine_runs SET summary = ? WHERE run_id = ?");
  const insertRun = db.prepare(
    "INSERT INTO mine_runs (run_id, started_at, ended_at, summary, config_hash, code_ver, taxonomy_version) VALUES (?,?,?,?,?,?,?) ON CONFLICT(run_id) DO UPDATE SET ended_at = excluded.ended_at, summary = excluded.summary",
  );
  const selectLatestGoalHistory = db.prepare(
    "SELECT * FROM goal_history WHERE profile_id = ? ORDER BY version DESC LIMIT 1",
  );
  const insertGoalHistory = db.prepare(
    `INSERT OR IGNORE INTO goal_history (profile_id, version, effective_from, goal_text, intent_mode, goal_topics, exclusions, exploration_level, reduce_time, override, content_hash, updated_at, source)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
  );
  const updateGoalHistory = db.prepare(
    `UPDATE goal_history SET goal_text=?, intent_mode=?, goal_topics=?, exclusions=?, exploration_level=?, reduce_time=?, override=?, content_hash=?, updated_at=?, source=?
     WHERE profile_id=? AND version=?`,
  );

  const LOOKUP = new Map(["open", "search"].map((k) => [k, true]));

  /** 合并写入一条内容：已存在的字段不因新来的 null 被清空（补全信息只增不减）。 */
  function upsertItem(next, now) {
    const prev = selectItem.get(next.bvid);
    const merged = { ...next };
    if (prev) {
      for (const col of ITEM_COLUMNS) {
        if (merged[col] == null && prev[col] != null) merged[col] = prev[col];
      }
      merged.first_seen = prev.first_seen ?? now;
    } else {
      merged.first_seen = merged.first_seen ?? now;
    }
    merged.last_seen = now;
    merged.status = merged.status ?? "ok";
    merged.is_ad = merged.is_ad ? 1 : 0;
    if (prev) {
      const values = ITEM_COLUMNS.filter((c) => c !== "bvid" && c !== "first_seen").map((c) => (merged[c] === undefined ? null : merged[c]));
      updateItem.run(...values, merged.bvid);
      return false;
    }
    insertItem.run(...ITEM_COLUMNS.map((c) => (merged[c] === undefined ? null : merged[c])));
    return true;
  }

  return {
    /** 批量写内容；返回新建条数。 */
    upsertItems(items, now) {
      let created = 0;
      db.exec("BEGIN");
      try {
        for (const it of items ?? []) if (it && it.bvid) created += upsertItem(it, now) ? 1 : 0;
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
      return created;
    },

    /** 追加事件；返回 {accepted, deduped}。event_id 由调用方保证稳定。 */
    addEvents(rows) {
      let accepted = 0;
      let deduped = 0;
      db.exec("BEGIN");
      try {
        for (const r of rows ?? []) {
          if (!r || !r.event_id) continue;
          if (LOOKUP.has(r.kind) && r.play_seconds != null) continue;
          const stmt = r.kind === "impression" ? upsertImpression : insertEvent;
          const info = stmt.run(
            r.event_id, r.run_id, r.kind, r.bvid ?? null, r.session_id ?? null, r.page_context ?? null,
            r.at, r.visible_ms ?? null, r.visible_ratio ?? null, r.gazed ? 1 : 0, r.focused ? 1 : 0,
            r.rank ?? null, r.entry_index ?? null, r.keyword ?? null,
          );
          if (info.changes > 0) accepted += 1;
          else deduped += 1;
        }
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
      return { accepted, deduped };
    },

    /** 播放累计：同一 (run, session, bvid) 只保留最大值。 */
    upsertPlays(rows) {
      let n = 0;
      db.exec("BEGIN");
      try {
        for (const r of rows ?? []) {
          if (!r || !r.bvid) continue;
          insertPlay.run(r.run_id, r.session_id ?? null, r.bvid, r.at ?? null, r.play_seconds ?? null, r.progress_ratio ?? null);
          n += 1;
        }
        db.exec("COMMIT");
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
      return n;
    },

    getItems() {
      return db.prepare("SELECT * FROM mine_items").all();
    },

    getItem(bvid) {
      return selectItem.get(bvid) ?? null;
    },

    __unusedMarkEnriched(bvid, patch, now) {
      db.prepare(
        `UPDATE mine_items SET cat_tid = ?, cat_tid_v2 = ?, cat_l1 = ?, cat_source = ?, cat_conf = ?, taxonomy_version = ?, pubdate_ts = COALESCE(?, pubdate_ts), enriched_at = ? WHERE bvid = ?`,
      ).run(
        patch.cat_tid ?? null, patch.cat_tid_v2 ?? null, patch.cat_l1 ?? null, patch.cat_source ?? null,
        patch.cat_conf ?? null, patch.taxonomy_version ?? null, patch.pubdate_ts ?? null, now, bvid,
      );
    },

    getImpressions(runId) {
      return db.prepare(
        "SELECT event_id, bvid, session_id, page_context, at, visible_ms, visible_ratio, gazed, focused, rank, entry_index FROM mine_events WHERE run_id = ? AND kind = 'impression' ORDER BY at ASC",
      ).all(runId);
    },

    // 2026-12-14（观察窗口改为"最近 N 天"）：按时间取，不按 run 取。
    // 起因是真实数据：用户的库里有 13 个 run（每次重启服务开一个），最大的一个只有 112 条曝光、0 点开，
    // 于是面板永远只能说"记录还太少"。13 个 run 合起来才是一段完整的浏览。
    getImpressionsSince(since) {
      return db.prepare(
        "SELECT event_id, bvid, session_id, page_context, at, visible_ms, visible_ratio, gazed, focused, rank, entry_index FROM mine_events WHERE kind = 'impression' AND at >= ? ORDER BY at ASC",
      ).all(since);
    },

    getEvents(runId, kind) {
      return db.prepare(
        "SELECT event_id, bvid, session_id, page_context, at, keyword FROM mine_events WHERE run_id = ? AND kind = ? ORDER BY at ASC",
      ).all(runId, kind);
    },

    getEventsSince(kind, since) {
      return db.prepare(
        "SELECT event_id, bvid, session_id, page_context, at, keyword FROM mine_events WHERE kind = ? AND at >= ? ORDER BY at ASC",
      ).all(kind, since);
    },

    getPlays(runId) {
      return db.prepare(
        "SELECT bvid, session_id, at, play_seconds, progress_ratio FROM mine_plays WHERE run_id = ? ORDER BY at ASC",
      ).all(runId);
    },

    getPlaysSince(since) {
      return db.prepare(
        "SELECT bvid, session_id, at, play_seconds, progress_ratio FROM mine_plays WHERE at >= ? ORDER BY at ASC",
      ).all(since);
    },

    getRun(runId) {
      return selectRun.get(runId) ?? null;
    },

    /**
     * G-2：把当前目标写成一行版本史。
     * 同 content_hash 不写新行（避免"重复保存"被算成一次变更）；返回 {inserted, version}。
     * 同一用户保存（updated_at 与其他用户输入都相同）的异步主题识别完成后，只更新该行的
     * topics/source，不再制造第二个“目标版本”，否则 defer_analysis 会让 D9 误判目标在窗内改过。
     * 失败由调用方 try/catch：写不进去不影响分析，只是 goal_version 标 null。
     */
    recordGoalHistory(row) {
      const goal = normalizeGoal(row);
      if (!goal) return null;
      const profileId = goal.profile_id ?? "local-default";
      const hash = hashGoal(goal);
      const latest = selectLatestGoalHistory.get(profileId) ?? null;
      if (latest && latest.content_hash === hash) return { inserted: false, version: latest.version };
      const sameUserSave = Boolean(latest)
        && Number.isFinite(goal.effective_from)
        && Number(latest.effective_from) === goal.effective_from
        && latest.goal_text === goal.text
        && latest.intent_mode === goal.intent_mode
        && latest.exclusions === JSON.stringify(goal.exclusions ?? [])
        && Number(latest.exploration_level) === goal.exploration_level
        && (latest.reduce_time ? 1 : 0) === (goal.reduce_time ? 1 : 0)
        && (latest.override ? 1 : 0) === (goal.override ? 1 : 0);
      if (sameUserSave) {
        updateGoalHistory.run(
          goal.text,
          goal.intent_mode,
          JSON.stringify(goal.topics ?? []),
          JSON.stringify(goal.exclusions ?? []),
          goal.exploration_level,
          goal.reduce_time ? 1 : 0,
          goal.override ? 1 : 0,
          hash,
          goal.effective_from,
          goal.source,
          profileId,
          latest.version,
        );
        return { inserted: false, version: latest.version };
      }
      const version = (latest?.version ?? 0) + 1;
      insertGoalHistory.run(
        profileId,
        version,
        goal.effective_from,
        goal.text,
        goal.intent_mode,
        JSON.stringify(goal.topics ?? []),
        JSON.stringify(goal.exclusions ?? []),
        goal.exploration_level,
        goal.reduce_time ? 1 : 0,
        goal.override ? 1 : 0,
        hash,
        goal.effective_from,
        goal.source,
      );
      return { inserted: true, version };
    },

    getGoalHistory(profileId = "local-default") {
      return db
        .prepare("SELECT * FROM goal_history WHERE profile_id = ? ORDER BY version ASC")
        .all(profileId);
    },

    latestGoalVersion(profileId = "local-default") {
      return selectLatestGoalHistory.get(profileId)?.version ?? null;
    },

    /**
     * 最近若干次运行（按开始时间倒序）。
     * 跨天事件（E17/E18）靠它拿到历史时长与判定快照。
     */
    getRecentRuns(limit = 30) {
      const n = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 200) : 30;
      return selectRecentRuns.all(n);
    },

    /**
     * 写入本次运行的判定快照（JSON 字符串）。
     * 复用 summary 列，避免表结构变更（counter/12 §5）。
     */
    setRunSummary(runId, text) {
      const info = updateRunSummary.run(text == null ? null : String(text), runId);
      return (info?.changes ?? 0) > 0;
    },

    saveRun(row) {
      insertRun.run(row.run_id, row.started_at ?? null, row.ended_at ?? null, row.summary ?? null, row.config_hash ?? null, row.code_ver ?? null, row.taxonomy_version ?? null);
    },

    /** 只清本次 run 的事件与播放；内容元数据保留（重建太贵）。 */
    resetRun(runId) {
      const a = db.prepare("DELETE FROM mine_events WHERE run_id = ?").run(runId);
      const b = db.prepare("DELETE FROM mine_plays WHERE run_id = ?").run(runId);
      const c = db.prepare("DELETE FROM mine_runs WHERE run_id = ?").run(runId);
      return { events: a.changes ?? 0, plays: b.changes ?? 0, runs: c.changes ?? 0 };
    },

    /**
     * 清掉**所有**事件与播放，内容元数据与目标版本史保留。
     * 2026-12-14：观察窗口改成"最近 N 天跨 run"之后，用户点"清空"期望的是"面板上没东西了"，
     * 而只清当前 run 会留下别的 run 的几百条曝光——清完还看得见数据，那是骗人。所以清全部。
     */
    resetAllObservations() {
      const a = db.prepare("DELETE FROM mine_events").run();
      const b = db.prepare("DELETE FROM mine_plays").run();
      const c = db.prepare("DELETE FROM mine_runs").run();
      return { events: a.changes ?? 0, plays: b.changes ?? 0, runs: c.changes ?? 0 };
    },

    resetAll() {
      db.exec("DELETE FROM mine_events; DELETE FROM mine_plays; DELETE FROM mine_runs; DELETE FROM mine_items; DELETE FROM goal_history;");
    },

    stats() {
      const one = (sql) => db.prepare(sql).get()?.n ?? 0;
      return {
        items: one("SELECT COUNT(*) AS n FROM mine_items"),
        events: one("SELECT COUNT(*) AS n FROM mine_events"),
        plays: one("SELECT COUNT(*) AS n FROM mine_plays"),
        runs: one("SELECT COUNT(*) AS n FROM mine_runs"),
        unclassified: one("SELECT COUNT(*) AS n FROM mine_items WHERE cat_l1 IS NULL"),
        goal_versions: one("SELECT COUNT(*) AS n FROM goal_history"),
      };
    },

    metaGet(key) {
      return db.prepare("SELECT value FROM mine_meta WHERE key = ?").get(key)?.value ?? null;
    },

    metaSet(key, value) {
      db.prepare(
        "INSERT INTO mine_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      ).run(key, String(value));
    },

    /** 导出：JSONL 四表 + 本次 run 的行 + 目标版本史。 */
    exportRows(runId) {
      return {
        items: this.getItems(),
        impressions: this.getImpressions(runId),
        opens: this.getEvents(runId, "open"),
        searches: this.getEvents(runId, "search"),
        plays: this.getPlays(runId),
        runs: db.prepare("SELECT * FROM mine_runs ORDER BY started_at DESC LIMIT 50").all(),
        // G-2：回放/审计要能读回版本史，否则旧结论对不上目标版本。
        goal_history: db.prepare("SELECT * FROM goal_history ORDER BY profile_id ASC, version ASC").all(),
      };
    },

    close() {
      try {
        db.close();
      } catch {
        /* 已经关掉就算了 */
      }
    },
  };
}
