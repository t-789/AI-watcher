import { DatabaseSync } from "node:sqlite";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

function sha256Hex(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(String(password), salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

function verifyPassword(password, stored) {
  const parts = String(stored ?? "").split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hex] = parts;
  if (!salt || !hex) return false;
  const derived = scryptSync(String(password), salt, 64);
  const expected = Buffer.from(hex, "hex");
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

export function createRelayDb({ file, now = () => Date.now() } = {}) {
  if (!file) throw new TypeError("createRelayDb requires file");
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL,
      username_lower TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      disabled INTEGER NOT NULL DEFAULT 0,
      daily_limit_units INTEGER NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL,
      revoked INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

    CREATE TABLE IF NOT EXISTS daily_usage (
      day TEXT NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      used_units INTEGER NOT NULL DEFAULT 0,
      llm_count INTEGER NOT NULL DEFAULT 0,
      bocha_count INTEGER NOT NULL DEFAULT 0,
      prompt_tokens INTEGER NOT NULL DEFAULT 0,
      completion_tokens INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      last_used_at INTEGER,
      PRIMARY KEY (day, user_id)
    );

    CREATE TABLE IF NOT EXISTS global_daily_usage (
      day TEXT PRIMARY KEY,
      used_units INTEGER NOT NULL DEFAULT 0,
      llm_count INTEGER NOT NULL DEFAULT 0,
      bocha_count INTEGER NOT NULL DEFAULT 0,
      prompt_tokens INTEGER NOT NULL DEFAULT 0,
      completion_tokens INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS usage_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      day TEXT NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      route TEXT NOT NULL,
      cost_units INTEGER NOT NULL,
      status TEXT NOT NULL,
      http_status INTEGER,
      latency_ms INTEGER,
      provider TEXT,
      model TEXT,
      prompt_tokens INTEGER NOT NULL DEFAULT 0,
      completion_tokens INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_ledger_day_user ON usage_ledger(day, user_id);

    CREATE TABLE IF NOT EXISTS verify_feedback (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      username TEXT NOT NULL,
      bvid TEXT NOT NULL DEFAULT '',
      claim_text TEXT NOT NULL,
      claim_kind TEXT NOT NULL DEFAULT '',
      assessment TEXT NOT NULL DEFAULT '',
      assessment_label TEXT NOT NULL DEFAULT '',
      feedback_kind TEXT NOT NULL DEFAULT 'wrong',
      note TEXT NOT NULL DEFAULT '',
      app_version TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_verify_feedback_created ON verify_feedback(created_at DESC);

    CREATE TABLE IF NOT EXISTS admin_audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      admin_user_id INTEGER,
      admin_username TEXT NOT NULL,
      action TEXT NOT NULL,
      target_username TEXT NOT NULL DEFAULT '',
      detail TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit_log(created_at DESC);
  `);

  // 旧站点原表就地增补，博查历史计数及统计含义不变；Jev 兜底独立计数。
  for (const table of ["daily_usage", "global_daily_usage"]) {
    const columns = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name));
    if (!columns.has("deepseek_search_count")) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN deepseek_search_count INTEGER NOT NULL DEFAULT 0`);
    }
    if (!columns.has("jev_count")) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN jev_count INTEGER NOT NULL DEFAULT 0`);
    }
  }

  const stmts = {
    getUserByLower: db.prepare("SELECT * FROM users WHERE username_lower = ?"),
    getUserById: db.prepare("SELECT * FROM users WHERE id = ?"),
    insertUser: db.prepare(
      "INSERT INTO users (username, username_lower, password_hash, role, disabled, daily_limit_units, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?)",
    ),
    syncAdmin: db.prepare(
      "UPDATE users SET username = ?, password_hash = ?, role = 'admin', disabled = 0, updated_at = ? WHERE id = ?",
    ),
    insertSession: db.prepare(
      "INSERT INTO sessions (token_hash, user_id, expires_at, revoked, created_at) VALUES (?, ?, ?, 0, ?)",
    ),
    getSessionByHash: db.prepare(
      "SELECT s.token_hash, s.user_id, s.expires_at, s.revoked, u.username, u.role, u.disabled, u.daily_limit_units FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?",
    ),
    revokeSession: db.prepare("UPDATE sessions SET revoked = 1 WHERE token_hash = ?"),
    revokeUserSessions: db.prepare("UPDATE sessions SET revoked = 1 WHERE user_id = ?"),
    updateUserPassword: db.prepare("UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?"),
    countEnabledAdmins: db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0"),
    insertAdminAudit: db.prepare(
      "INSERT INTO admin_audit_log (admin_user_id, admin_username, action, target_username, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    ),
    listAdminAudit: db.prepare(
      "SELECT id, admin_user_id, admin_username, action, target_username, detail, created_at FROM admin_audit_log ORDER BY created_at DESC, id DESC LIMIT ?",
    ),
    getUserDaily: db.prepare("SELECT * FROM daily_usage WHERE day = ? AND user_id = ?"),
    getGlobalDaily: db.prepare("SELECT * FROM global_daily_usage WHERE day = ?"),
    upsertUserReserve: db.prepare(
      "INSERT INTO daily_usage (day, user_id, used_units, llm_count, bocha_count, deepseek_search_count, jev_count, last_used_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT(day, user_id) DO UPDATE SET used_units = used_units + excluded.used_units, llm_count = llm_count + excluded.llm_count, bocha_count = bocha_count + excluded.bocha_count, deepseek_search_count = deepseek_search_count + excluded.deepseek_search_count, jev_count = jev_count + excluded.jev_count, last_used_at = excluded.last_used_at",
    ),
    upsertGlobalReserve: db.prepare(
      "INSERT INTO global_daily_usage (day, used_units, llm_count, bocha_count, deepseek_search_count, jev_count) VALUES (?, ?, ?, ?, ?, ?) " +
      "ON CONFLICT(day) DO UPDATE SET used_units = used_units + excluded.used_units, llm_count = llm_count + excluded.llm_count, bocha_count = bocha_count + excluded.bocha_count, deepseek_search_count = deepseek_search_count + excluded.deepseek_search_count, jev_count = jev_count + excluded.jev_count",
    ),
    insertLedger: db.prepare(
      "INSERT INTO usage_ledger (day, user_id, route, cost_units, status, provider, model, created_at) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?)",
    ),
    getLedgerById: db.prepare("SELECT * FROM usage_ledger WHERE id = ?"),
    settleLedger: db.prepare(
      "UPDATE usage_ledger SET status = ?, http_status = ?, latency_ms = ?, prompt_tokens = ?, completion_tokens = ?, total_tokens = ? WHERE id = ?",
    ),
    addUserTokens: db.prepare(
      "UPDATE daily_usage SET prompt_tokens = prompt_tokens + ?, completion_tokens = completion_tokens + ?, total_tokens = total_tokens + ? WHERE day = ? AND user_id = ?",
    ),
    addGlobalTokens: db.prepare(
      "UPDATE global_daily_usage SET prompt_tokens = prompt_tokens + ?, completion_tokens = completion_tokens + ?, total_tokens = total_tokens + ? WHERE day = ?",
    ),
    refundUserUsage: db.prepare(
      "UPDATE daily_usage SET used_units = MAX(0, used_units - ?), llm_count = MAX(0, llm_count - ?), bocha_count = MAX(0, bocha_count - ?), deepseek_search_count = MAX(0, deepseek_search_count - ?), jev_count = MAX(0, jev_count - ?) WHERE day = ? AND user_id = ?",
    ),
    refundGlobalUsage: db.prepare(
      "UPDATE global_daily_usage SET used_units = MAX(0, used_units - ?), llm_count = MAX(0, llm_count - ?), bocha_count = MAX(0, bocha_count - ?), deepseek_search_count = MAX(0, deepseek_search_count - ?), jev_count = MAX(0, jev_count - ?) WHERE day = ?",
    ),
    activeUsersCount: db.prepare("SELECT COUNT(*) AS n FROM daily_usage WHERE day = ? AND (llm_count > 0 OR bocha_count > 0 OR deepseek_search_count > 0 OR jev_count > 0)"),
    totalUsersCount: db.prepare("SELECT COUNT(*) AS n FROM users"),
    listAdminUsers: db.prepare(
      "SELECT u.id, u.username, u.role, u.disabled, u.daily_limit_units, u.created_at, " +
      "COALESCE(d.used_units, 0) AS today_units, COALESCE(d.llm_count, 0) AS today_llm, COALESCE(d.bocha_count, 0) AS today_bocha, COALESCE(d.deepseek_search_count, 0) AS today_deepseek_search, COALESCE(d.jev_count, 0) AS today_jev, " +
      "COALESCE(d.prompt_tokens, 0) AS today_prompt_tokens, COALESCE(d.completion_tokens, 0) AS today_completion_tokens, d.last_used_at AS today_last_used_at, " +
      "COALESCE(t.total_units, 0) AS total_units, COALESCE(t.total_prompt_tokens, 0) AS total_prompt_tokens, COALESCE(t.total_completion_tokens, 0) AS total_completion_tokens, t.last_used_at AS last_used_at " +
      "FROM users u " +
      "LEFT JOIN daily_usage d ON d.user_id = u.id AND d.day = ? " +
      "LEFT JOIN (SELECT user_id, SUM(used_units) AS total_units, SUM(prompt_tokens) AS total_prompt_tokens, SUM(completion_tokens) AS total_completion_tokens, MAX(last_used_at) AS last_used_at FROM daily_usage GROUP BY user_id) t ON t.user_id = u.id " +
      "ORDER BY today_units DESC, total_units DESC, u.id ASC",
    ),
    updateUserAdmin: db.prepare(
      "UPDATE users SET disabled = ?, daily_limit_units = ?, updated_at = ? WHERE id = ?",
    ),
    insertVerifyFeedback: db.prepare(
      "INSERT INTO verify_feedback (user_id, username, bvid, claim_text, claim_kind, assessment, assessment_label, feedback_kind, note, app_version, created_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    ),
    listVerifyFeedback: db.prepare(
      "SELECT id, user_id, username, bvid, claim_text, claim_kind, assessment, assessment_label, feedback_kind, note, app_version, created_at " +
      "FROM verify_feedback ORDER BY created_at DESC, id DESC LIMIT ?",
    ),
    countVerifyFeedback: db.prepare("SELECT COUNT(*) AS n FROM verify_feedback"),
  };

  function ensureAdminUser({ username, password, dailyLimitUnits }) {
    const lower = username.toLowerCase();
    const ts = now();
    const existing = stmts.getUserByLower.get(lower);
    const pwHash = hashPassword(password);
    if (!existing) {
      stmts.insertUser.run(username, lower, pwHash, "admin", dailyLimitUnits, ts, ts);
    } else {
      stmts.syncAdmin.run(username, pwHash, ts, existing.id);
    }
    return stmts.getUserByLower.get(lower);
  }

  function createUser({ username, password, dailyLimitUnits }) {
    const lower = username.toLowerCase();
    const existing = stmts.getUserByLower.get(lower);
    if (existing) return null;
    const ts = now();
    const info = stmts.insertUser.run(username, lower, hashPassword(password), "user", dailyLimitUnits, ts, ts);
    return stmts.getUserById.get(Number(info.lastInsertRowid));
  }

  function authenticateUser(username, password) {
    const user = stmts.getUserByLower.get(String(username ?? "").trim().toLowerCase());
    if (!user) return { ok: false, reason: "invalid_credentials" };
    if (!verifyPassword(password, user.password_hash)) return { ok: false, reason: "invalid_credentials" };
    if (user.disabled) return { ok: false, reason: "user_disabled" };
    return { ok: true, user };
  }

  function createSession(userId, ttlMs) {
    const token = "awr_" + randomBytes(32).toString("base64url");
    const ts = now();
    const expiresAt = ts + ttlMs;
    stmts.insertSession.run(sha256Hex(token), userId, expiresAt, ts);
    return { token, expires_at: expiresAt };
  }

  function verifySession(token) {
    if (!token) return null;
    const row = stmts.getSessionByHash.get(sha256Hex(token));
    if (!row || row.revoked || row.expires_at <= now()) return null;
    if (row.disabled) return { disabled: true, user_id: row.user_id, username: row.username };
    return {
      disabled: false,
      token_hash: row.token_hash,
      user_id: row.user_id,
      username: row.username,
      role: row.role,
      daily_limit_units: row.daily_limit_units,
      expires_at: row.expires_at,
    };
  }

  function revokeSession(token) {
    if (!token) return;
    stmts.revokeSession.run(sha256Hex(token));
  }

  function getUserUsage(userId, day) {
    const row = stmts.getUserDaily.get(day, userId);
    return {
      used_units: row?.used_units ?? 0,
      llm_count: row?.llm_count ?? 0,
      bocha_count: row?.bocha_count ?? 0,
      deepseek_search_count: row?.deepseek_search_count ?? 0,
      jev_count: row?.jev_count ?? 0,
      prompt_tokens: row?.prompt_tokens ?? 0,
      completion_tokens: row?.completion_tokens ?? 0,
      total_tokens: row?.total_tokens ?? 0,
      last_used_at: row?.last_used_at ?? null,
    };
  }

  function getUserByUsername(username) {
    return stmts.getUserByLower.get(String(username ?? "").trim().toLowerCase()) ?? null;
  }

  function countEnabledAdmins() {
    return stmts.countEnabledAdmins.get()?.n ?? 0;
  }

  function reserveQuota({ userId, day, route, costUnits, globalCapUnits, provider, model }) {
    const ts = now();
    const isLlm = route === "llm";
    const isBocha = route === "bocha";
    const isJev = route === "bocha_jev";
    const deepseekInc = route === "deepseek_search" ? 1 : 0;
    const llmInc = isLlm ? 1 : 0;
    // 记账按 route 精确归类：Jev 兜底只记 jev_count，不再计入博查检索次数。
    const bochaInc = isBocha ? 1 : 0;
    const jevInc = isJev ? 1 : 0;
    db.exec("BEGIN IMMEDIATE");
    try {
      const user = stmts.getUserById.get(userId);
      if (!user) {
        db.exec("ROLLBACK");
        return { ok: false, status: 401, code: "invalid_token" };
      }
      if (user.disabled) {
        db.exec("ROLLBACK");
        return { ok: false, status: 403, code: "user_disabled" };
      }
      const userDaily = stmts.getUserDaily.get(day, userId);
      const currentUserUnits = userDaily?.used_units ?? 0;
      if (currentUserUnits + costUnits > user.daily_limit_units) {
        db.exec("ROLLBACK");
        return { ok: false, status: 403, code: "quota_exhausted", scope: "user" };
      }
      const globalDaily = stmts.getGlobalDaily.get(day);
      const currentGlobalUnits = globalDaily?.used_units ?? 0;
      if (currentGlobalUnits + costUnits > globalCapUnits) {
        db.exec("ROLLBACK");
        return { ok: false, status: 403, code: "quota_exhausted", scope: "global" };
      }
      stmts.upsertUserReserve.run(day, userId, costUnits, llmInc, bochaInc, deepseekInc, jevInc, ts);
      stmts.upsertGlobalReserve.run(day, costUnits, llmInc, bochaInc, deepseekInc, jevInc);
      const info = stmts.insertLedger.run(day, userId, route, costUnits, provider ?? null, model ?? null, ts);
      db.exec("COMMIT");
      return {
        ok: true,
        ledgerId: Number(info.lastInsertRowid),
        usedUserUnits: currentUserUnits + costUnits,
        dailyLimitUnits: user.daily_limit_units,
      };
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch {}
      throw error;
    }
  }

  function settleQuota({ ledgerId, status = "settled", httpStatus = 200, latencyMs = 0, promptTokens = 0, completionTokens = 0, totalTokens = 0 }) {
    const pt = Math.max(0, Math.trunc(Number(promptTokens) || 0));
    const ct = Math.max(0, Math.trunc(Number(completionTokens) || 0));
    const tt = Math.max(0, Math.trunc(Number(totalTokens) || (pt + ct)));
    db.exec("BEGIN IMMEDIATE");
    try {
      const row = stmts.getLedgerById.get(ledgerId);
      if (!row || row.status !== "pending") {
        db.exec("COMMIT");
        return false;
      }
      stmts.settleLedger.run(status, httpStatus, Math.max(0, Math.trunc(latencyMs)), pt, ct, tt, ledgerId);
      if (pt || ct || tt) {
        stmts.addUserTokens.run(pt, ct, tt, row.day, row.user_id);
        stmts.addGlobalTokens.run(pt, ct, tt, row.day);
      }
      db.exec("COMMIT");
      return true;
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch {}
      throw error;
    }
  }

  function refundQuota({ ledgerId, httpStatus = 502, latencyMs = 0 }) {
    db.exec("BEGIN IMMEDIATE");
    try {
      const row = stmts.getLedgerById.get(ledgerId);
      if (!row || row.status !== "pending") {
        db.exec("COMMIT");
        return false;
      }
      const isLlm = row.route === "llm";
      const isBocha = row.route === "bocha";
      const isJev = row.route === "bocha_jev";
      const isDeepseek = row.route === "deepseek_search";
      stmts.refundUserUsage.run(row.cost_units, isLlm ? 1 : 0, isBocha ? 1 : 0, isDeepseek ? 1 : 0, isJev ? 1 : 0, row.day, row.user_id);
      stmts.refundGlobalUsage.run(row.cost_units, isLlm ? 1 : 0, isBocha ? 1 : 0, isDeepseek ? 1 : 0, isJev ? 1 : 0, row.day);
      stmts.settleLedger.run("refunded", httpStatus, Math.max(0, Math.trunc(latencyMs)), 0, 0, 0, ledgerId);
      db.exec("COMMIT");
      return true;
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch {}
      throw error;
    }
  }

  function getAdminOverview(day, globalCapUnits) {
    const globalRow = stmts.getGlobalDaily.get(day);
    const activeRow = stmts.activeUsersCount.get(day);
    const totalRow = stmts.totalUsersCount.get();
    const usedUnits = globalRow?.used_units ?? 0;
    return {
      day,
      used_units: usedUnits,
      global_cap_units: globalCapUnits,
      remaining_units: Math.max(0, globalCapUnits - usedUnits),
      llm_count: globalRow?.llm_count ?? 0,
      bocha_count: globalRow?.bocha_count ?? 0,
      deepseek_search_count: globalRow?.deepseek_search_count ?? 0,
      jev_count: globalRow?.jev_count ?? 0,
      prompt_tokens: globalRow?.prompt_tokens ?? 0,
      completion_tokens: globalRow?.completion_tokens ?? 0,
      total_tokens: globalRow?.total_tokens ?? 0,
      active_users: activeRow?.n ?? 0,
      total_users: totalRow?.n ?? 0,
    };
  }

  function getAdminUsers(day) {
    return stmts.listAdminUsers.all(day);
  }

  function updateUserByUsername(username, patch = {}) {
    const user = stmts.getUserByLower.get(String(username ?? "").trim().toLowerCase());
    if (!user) return null;
    const disabled = typeof patch.disabled === "boolean" ? (patch.disabled ? 1 : 0) : user.disabled;
    const dailyLimitUnits = Number.isInteger(patch.dailyLimitUnits) && patch.dailyLimitUnits >= 0
      ? patch.dailyLimitUnits
      : user.daily_limit_units;
    stmts.updateUserAdmin.run(disabled, dailyLimitUnits, now(), user.id);
    return stmts.getUserById.get(user.id);
  }

  function resetUserPasswordByUsername(username, newPassword) {
    const user = stmts.getUserByLower.get(String(username ?? "").trim().toLowerCase());
    if (!user) return null;
    const passwordHash = hashPassword(newPassword);
    const ts = now();
    db.exec("BEGIN IMMEDIATE");
    try {
      stmts.updateUserPassword.run(passwordHash, ts, user.id);
      stmts.revokeUserSessions.run(user.id);
      db.exec("COMMIT");
    } catch (error) {
      try { db.exec("ROLLBACK"); } catch {}
      throw error;
    }
    return stmts.getUserById.get(user.id);
  }

  function recordAdminAudit({ adminUserId = null, adminUsername, action, targetUsername = "", detail = "" }) {
    const info = stmts.insertAdminAudit.run(
      adminUserId,
      String(adminUsername ?? ""),
      String(action ?? ""),
      String(targetUsername ?? ""),
      String(detail ?? ""),
      now(),
    );
    return { id: Number(info.lastInsertRowid) };
  }

  function listAdminAudit(limit = 100) {
    const safeLimit = Math.max(1, Math.min(500, Math.trunc(Number(limit) || 100)));
    return stmts.listAdminAudit.all(safeLimit);
  }

  function insertVerifyFeedback({
    userId,
    username,
    bvid = "",
    claimText,
    claimKind = "",
    assessment = "",
    assessmentLabel = "",
    feedbackKind = "wrong",
    note = "",
    appVersion = "",
  }) {
    const ts = now();
    const info = stmts.insertVerifyFeedback.run(
      userId,
      String(username ?? ""),
      String(bvid ?? ""),
      String(claimText ?? ""),
      String(claimKind ?? ""),
      String(assessment ?? ""),
      String(assessmentLabel ?? ""),
      String(feedbackKind ?? "wrong"),
      String(note ?? ""),
      String(appVersion ?? ""),
      ts,
    );
    return { id: Number(info.lastInsertRowid), created_at: ts };
  }

  function listVerifyFeedback(limit = 100) {
    const safeLimit = Math.max(1, Math.min(500, Math.trunc(Number(limit) || 100)));
    return stmts.listVerifyFeedback.all(safeLimit);
  }

  function countVerifyFeedback() {
    return stmts.countVerifyFeedback.get()?.n ?? 0;
  }

  function close() {
    db.close();
  }

  return {
    ensureAdminUser,
    createUser,
    authenticateUser,
    createSession,
    verifySession,
    revokeSession,
    getUserUsage,
    reserveQuota,
    settleQuota,
    refundQuota,
    getAdminOverview,
    getAdminUsers,
    updateUserByUsername,
    getUserByUsername,
    countEnabledAdmins,
    resetUserPasswordByUsername,
    recordAdminAudit,
    listAdminAudit,
    insertVerifyFeedback,
    listVerifyFeedback,
    countVerifyFeedback,
    close,
  };
}
