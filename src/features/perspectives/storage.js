// 复用主连接，仅新增表，不接触既有表语义。
import { LIMITS, AUTO } from "./config.js";
export function createPerspectiveStorage(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS perspective_runs (
    run_id TEXT PRIMARY KEY, content_id TEXT NOT NULL, updated_at INTEGER NOT NULL, record TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_perspective_content ON perspective_runs(content_id,updated_at);
    CREATE TABLE IF NOT EXISTS perspective_feedback (
    id TEXT PRIMARY KEY, content_id TEXT NOT NULL, run_id TEXT NOT NULL, at INTEGER NOT NULL, record TEXT NOT NULL);`);
  const parse = (row) => { try { return row ? JSON.parse(row.record) : null; } catch { return null; } };
  const readAuto = () => { try { const value = JSON.parse(db.prepare("SELECT value FROM config WHERE key='perspectives_auto'").get()?.value || "[]"); return Array.isArray(value) ? value : []; } catch { return []; } };
  return {
    getPerspectiveAuto(id) { return readAuto().find((s) => s.content_id === id) ?? null; },
    putPerspectiveAuto(record) {
      const records = [record, ...readAuto().filter((s) => s.content_id !== record.content_id)].slice(0, AUTO.maxContents);
      db.prepare("INSERT INTO config (key,value) VALUES ('perspectives_auto',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(records));
    },
    putPerspectiveRun(record) {
      db.prepare("INSERT OR REPLACE INTO perspective_runs VALUES (?,?,?,?)").run(record.run_id, record.content_id, record.updated_at, JSON.stringify(record));
      db.prepare("DELETE FROM perspective_runs WHERE content_id=? AND run_id NOT IN (SELECT run_id FROM perspective_runs WHERE content_id=? ORDER BY updated_at DESC,rowid DESC LIMIT ?)").run(record.content_id, record.content_id, LIMITS.maxRuns);
      db.prepare("DELETE FROM perspective_runs WHERE run_id NOT IN (SELECT run_id FROM perspective_runs ORDER BY updated_at DESC,rowid DESC LIMIT 1000)").run();
    },
    getPerspectiveRuns(contentId) {
      return db.prepare("SELECT record FROM perspective_runs WHERE content_id=? ORDER BY updated_at DESC,rowid DESC").all(contentId).map(parse).filter(Boolean);
    },
    getPerspectiveRun(id) { return parse(db.prepare("SELECT record FROM perspective_runs WHERE run_id=?").get(id)); },
    addPerspectiveFeedback(record) {
      db.prepare("INSERT OR IGNORE INTO perspective_feedback VALUES (?,?,?,?,?)").run(record.id, record.content_id, record.run_id, record.at, JSON.stringify(record));
      db.prepare("DELETE FROM perspective_feedback WHERE id NOT IN (SELECT id FROM perspective_feedback ORDER BY at DESC,rowid DESC LIMIT ?)").run(LIMITS.maxFeedback);
    },
    exportPerspectives() {
      return [ ...db.prepare("SELECT record FROM perspective_runs ORDER BY updated_at,run_id").all().map(parse).filter(Boolean).map((r) => ({ ...r, type: "perspective_run" })),
        ...db.prepare("SELECT record FROM perspective_feedback ORDER BY at,id").all().map(parse).filter(Boolean).map((r) => ({ ...r, type: "perspective_feedback" })) ];
    },
    clearPerspectives() { db.exec("DELETE FROM perspective_feedback; DELETE FROM perspective_runs; DELETE FROM config WHERE key='perspectives_auto';"); },
  };
}
