import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { dayKey, unitsToCredits, USERNAME_RE } from "./config.js";
import { forwardBochaSearch, forwardBochaJev, forwardDeepSeekSearch, forwardChatCompletions } from "./upstream.js";
import { renderAdminHtml } from "./admin-page.js";
import { loadReleasesManifest, serveDownloadFile } from "./releases.js";
import { renderAboutHtml, renderDownloadHtml, renderHomeHtml } from "./site-pages.js";
import { renderDemoHtml } from "./demo-page.js";
import { createDemoService } from "./demo-engine.js";
import { streamFile } from "./stream-file.js";

const SITE_ASSETS_DIR = fileURLToPath(new URL("./assets", import.meta.url));
const SAFE_SITE_ASSET_RE = /^[a-z0-9][a-z0-9._-]{0,80}\.(webp|jpg|jpeg|png|svg|woff2)$/i;
const SITE_ASSET_MIME = {
  webp: "image/webp",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  svg: "image/svg+xml",
  woff2: "font/woff2",
};

function serveSiteAsset(res, method, filename) {
  if (!SAFE_SITE_ASSET_RE.test(filename)) {
    sendError(res, 404, "not_found", "未找到静态资源");
    return;
  }
  let rootReal;
  let fileReal;
  let st;
  try {
    rootReal = realpathSync(SITE_ASSETS_DIR);
    fileReal = realpathSync(join(rootReal, filename));
    if (!fileReal.startsWith(rootReal + "/") && !fileReal.startsWith(rootReal + "\\")) {
      sendError(res, 403, "forbidden", "禁止越界访问");
      return;
    }
    st = statSync(fileReal);
    if (!st.isFile()) {
      sendError(res, 404, "not_found", "未找到静态资源");
      return;
    }
  } catch {
    sendError(res, 404, "not_found", "未找到静态资源");
    return;
  }
  const ext = filename.slice(filename.lastIndexOf(".") + 1).toLowerCase();
  res.writeHead(200, {
    "content-type": SITE_ASSET_MIME[ext] || "application/octet-stream",
    "content-length": String(st.size),
    "cache-control": "public, max-age=86400",
    "x-content-type-options": "nosniff",
  });
  if (method === "HEAD") {
    res.end();
    return;
  }
  streamFile(res, fileReal);
}

function sha256Buf(value) {
  return createHash("sha256").update(String(value ?? "")).digest();
}

function sameSecret(a, b) {
  return timingSafeEqual(sha256Buf(a), sha256Buf(b));
}

function sendJson(res, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    ...extraHeaders,
  });
  res.end(payload);
}

function sendError(res, status, code, message, extra = {}) {
  sendJson(res, status, { ok: false, error: { code, message, ...extra } });
}

// 上游状态映射为中转站自己的错误码与提示，不透传上游响应体（可能含 Key 或内部信息）。
function upstreamErrorForStatus(status) {
  if (status === 429) {
    return { status: 429, code: "upstream_rate_limited", message: "上游服务请求过于频繁，请稍后重试" };
  }
  if (status === 401) {
    return { status: 502, code: "upstream_auth_error", message: "上游服务鉴权失败，请联系管理员检查上游配置" };
  }
  if (status === 402 || status === 403) {
    return { status: 502, code: "upstream_quota", message: "上游服务额度不足，请稍后重试或联系管理员" };
  }
  if (status === 400 || status === 422) {
    return { status: 400, code: "invalid_request", message: "请求内容不符合上游要求，请检查输入后重试" };
  }
  return { status: 502, code: "upstream_error", message: "上游服务拒绝了本次请求" };
}

function logUpstreamFailure({ route, provider, model = null, status = 0, category, latencyMs = 0, timeout = false, aborted = false, count = 0 }) {
  console.warn(
    `[relay] upstream_failure route=${route} provider=${provider} model=${model ?? "-"} status=${status || 0} category=${category} category_count=${count} timeout=${timeout ? 1 : 0} aborted=${aborted ? 1 : 0} latency_ms=${latencyMs}`,
  );
}

function responseGone(res) {
  return Boolean(res.destroyed || res.writableEnded || res.closed);
}

class PayloadTooLargeError extends Error {}
class InvalidJsonError extends Error {}

async function readJsonBody(req, maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      req.destroy();
      throw new PayloadTooLargeError();
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text.trim()) return {};
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new InvalidJsonError();
    }
    return parsed;
  } catch {
    throw new InvalidJsonError();
  }
}

function clientIp(req) {
  const xRealIp = typeof req.headers["x-real-ip"] === "string" ? req.headers["x-real-ip"].trim() : "";
  if (xRealIp) return xRealIp;
  const xff = typeof req.headers["x-forwarded-for"] === "string" ? req.headers["x-forwarded-for"].split(",")[0].trim() : "";
  if (xff) return xff;
  return req.socket?.remoteAddress || "unknown";
}

function bearerToken(req) {
  const auth = String(req.headers.authorization ?? "");
  const m = auth.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : "";
}

function countMessagesChars(messages) {
  let chars = 0;
  for (const msg of messages) {
    if (!msg || typeof msg !== "object") continue;
    if (typeof msg.content === "string") {
      chars += msg.content.length;
    } else if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (typeof part?.text === "string") chars += part.text.length;
      }
    }
  }
  return chars;
}

function isValidDay(str) {
  return typeof str === "string" && /^\d{4}-\d{2}-\d{2}$/.test(str);
}

const JEV_MODEL = "bocha-jev-v1";
const JEV_QUESTION_TYPES = new Set(["noul", "choice", "score"]);
const JEV_TOP_FIELDS = new Set(["model", "state", "questions"]);
const JEV_QUESTION_FIELDS = new Set(["type", "instructions", "criteria"]);

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

// Jev 接口只接受白名单字段，避免中转站被当作通用上游代理滥用。
function validateJevPayload(body) {
  for (const key of Object.keys(body)) {
    if (!JEV_TOP_FIELDS.has(key)) return { ok: false, message: `请求包含不支持的字段：${key}` };
  }
  if (body.model !== undefined && body.model !== JEV_MODEL) {
    return { ok: false, message: `model 仅支持 ${JEV_MODEL}` };
  }

  let state;
  if (typeof body.state === "string") {
    state = body.state.trim();
    if (!state) return { ok: false, message: "state 必须是非空字符串、非空对象或非空数组" };
  } else if (Array.isArray(body.state)) {
    if (body.state.length === 0) return { ok: false, message: "state 必须是非空字符串、非空对象或非空数组" };
    state = body.state;
  } else if (isPlainObject(body.state)) {
    if (Object.keys(body.state).length === 0) return { ok: false, message: "state 必须是非空字符串、非空对象或非空数组" };
    state = body.state;
  } else {
    return { ok: false, message: "state 必须是非空字符串、非空对象或非空数组" };
  }

  if (!isPlainObject(body.questions)) {
    return { ok: false, message: "questions 必须是包含 1–8 个问题的对象" };
  }
  const questionKeys = Object.keys(body.questions);
  if (questionKeys.length < 1 || questionKeys.length > 8) {
    return { ok: false, message: "questions 必须是包含 1–8 个问题的对象" };
  }
  for (const qKey of questionKeys) {
    if (!qKey.trim()) return { ok: false, message: "questions 的键必须是非空字符串" };
    const question = body.questions[qKey];
    if (!isPlainObject(question)) {
      return { ok: false, message: `问题 ${qKey} 必须是对象` };
    }
    for (const field of Object.keys(question)) {
      if (!JEV_QUESTION_FIELDS.has(field)) {
        return { ok: false, message: `问题 ${qKey} 包含不支持的字段：${field}` };
      }
    }
    if (!JEV_QUESTION_TYPES.has(question.type)) {
      return { ok: false, message: `问题 ${qKey} 的 type 仅支持 noul / choice / score` };
    }
    if (question.instructions !== undefined && question.instructions !== null) {
      const instructions = question.instructions;
      if (typeof instructions === "string") {
        if (instructions.length > 8192) {
          return { ok: false, message: `问题 ${qKey} 的 instructions 不能超过 8192 字` };
        }
      } else if (!isPlainObject(instructions) && !Array.isArray(instructions)) {
        return { ok: false, message: `问题 ${qKey} 的 instructions 必须是字符串、对象、数组或 null` };
      }
    }
    const criteria = question.criteria;
    if (question.type === "choice") {
      if (!isPlainObject(criteria)) {
        return { ok: false, message: `问题 ${qKey} 的 choice 必须提供对象形式的 criteria` };
      }
      const criteriaKeys = Object.keys(criteria);
      if (criteriaKeys.length < 2 || criteriaKeys.length > 255) {
        return { ok: false, message: `问题 ${qKey} 的 choice criteria 需包含 2–255 个选项` };
      }
    } else if (question.type === "score") {
      if (!Array.isArray(criteria) || criteria.length < 1 || criteria.length > 10) {
        return { ok: false, message: `问题 ${qKey} 的 score criteria 需为长度 1–10 的数组` };
      }
    } else if (criteria !== undefined && criteria !== null) {
      if (!isPlainObject(criteria)) {
        return { ok: false, message: `问题 ${qKey} 的 noul criteria 只能是省略、null 或仅含 false/true 键的对象` };
      }
      for (const criteriaKey of Object.keys(criteria)) {
        if (criteriaKey !== "false" && criteriaKey !== "true") {
          return { ok: false, message: `问题 ${qKey} 的 noul criteria 只能包含 false/true 键` };
        }
      }
    }
  }
  return { ok: true, state, questions: body.questions };
}

export function createRelayApp({
  config,
  db,
  rateLimiter,
  fetchImpl = globalThis.fetch,
  now = () => Date.now(),
  failDelayMs = 300,
  demo = null,
} = {}) {
  const delayFail = () => (failDelayMs > 0 ? new Promise((r) => setTimeout(r, failDelayMs)) : Promise.resolve());
  const demoService = demo ?? (config.demoEnabled !== false ? createDemoService({ config, fetchImpl, now }) : null);

  const upstreamFailureCounts = new Map();
  function reportUpstreamFailure(entry) {
    const key = entry.route + ":" + entry.category;
    const count = (upstreamFailureCounts.get(key) ?? 0) + 1;
    upstreamFailureCounts.set(key, count);
    logUpstreamFailure({ ...entry, count });
  }

  // 客户端断开时中止尚未拿到上游响应的请求；已收到上游响应后不再中止（成本已发生，仍要结算）。
  function watchClientAbort(res) {
    const controller = new AbortController();
    let responseReceived = false;
    const onClose = () => {
      if (!responseReceived && !res.writableEnded) controller.abort();
    };
    res.once?.("close", onClose);
    return {
      signal: controller.signal,
      markResponse() {
        responseReceived = true;
      },
      dispose() {
        res.off?.("close", onClose);
      },
    };
  }

  function requireAuth(req, res) {
    const token = bearerToken(req);
    if (!token) {
      sendError(res, 401, "unauthorized", "缺少访问令牌");
      return null;
    }
    const session = db.verifySession(token);
    if (!session) {
      sendError(res, 401, "invalid_token", "登录状态已失效，请重新登录");
      return null;
    }
    if (session.disabled) {
      sendError(res, 403, "user_disabled", "该账号已被停用");
      return null;
    }
    return { ...session, rawToken: token };
  }

  function requireAdmin(req, res) {
    const session = requireAuth(req, res);
    if (!session) return null;
    if (session.role !== "admin") {
      sendError(res, 403, "forbidden", "仅管理员可访问该接口");
      return null;
    }
    return session;
  }

  async function handleRegister(req, res) {
    const ip = clientIp(req);
    const ipCheck = rateLimiter.checkInviteIp(ip);
    if (!ipCheck.ok) {
      sendError(res, 429, "rate_limited", "邀请码尝试次数过多，请稍后再试", { retry_after_s: ipCheck.retryAfterSeconds });
      return;
    }
    let body;
    try {
      body = await readJsonBody(req, 16384);
    } catch (e) {
      sendError(res, e instanceof PayloadTooLargeError ? 413 : 400, "invalid_request", "请求格式不正确");
      return;
    }
    const inviteCode = String(body.invite_code ?? "").trim();
    if (!inviteCode || !sameSecret(inviteCode, config.inviteCode)) {
      rateLimiter.recordInviteFailure(ip);
      await delayFail();
      sendError(res, 403, "invalid_invite_code", "邀请码不正确");
      return;
    }
    const username = String(body.username ?? "").trim();
    if (!USERNAME_RE.test(username)) {
      sendError(res, 400, "invalid_username", "用户名需为 3–32 位字母、数字、下划线或连字符");
      return;
    }
    const password = typeof body.password === "string" ? body.password : "";
    if (password.length < 8 || password.length > 256) {
      sendError(res, 400, "invalid_password", "密码长度需在 8–256 位之间");
      return;
    }
    if (username.toLowerCase() === config.adminUsername.toLowerCase()) {
      sendError(res, 409, "username_taken", "该用户名已被使用");
      return;
    }
    const user = db.createUser({ username, password, dailyLimitUnits: config.defaultDailyUnits });
    if (!user) {
      sendError(res, 409, "username_taken", "该用户名已被使用");
      return;
    }
    const session = db.createSession(user.id, config.tokenTtlDays * 86400_000);
    const limit = unitsToCredits(user.daily_limit_units);
    sendJson(res, 201, {
      ok: true,
      token: session.token,
      expires_at: session.expires_at,
      user: {
        username: user.username,
        role: user.role,
        daily_limit: limit,
        used_today: 0,
        remaining_today: limit,
      },
    });
  }

  async function handleLogin(req, res) {
    let body;
    try {
      body = await readJsonBody(req, 16384);
    } catch (e) {
      sendError(res, e instanceof PayloadTooLargeError ? 413 : 400, "invalid_request", "请求格式不正确");
      return;
    }
    const username = String(body.username ?? "").trim();
    const password = typeof body.password === "string" ? body.password : "";
    if (!username || !password) {
      sendError(res, 400, "invalid_request", "请填写用户名和密码");
      return;
    }
    const usernameLower = username.toLowerCase();
    const lock = rateLimiter.checkLogin(usernameLower);
    if (!lock.ok) {
      sendError(res, 429, "login_locked", `连续输错密码次数过多，请 ${lock.retryAfterSeconds} 秒后再试`, {
        retry_after_s: lock.retryAfterSeconds,
      });
      return;
    }
    const auth = db.authenticateUser(username, password);
    if (!auth.ok) {
      if (auth.reason === "user_disabled") {
        sendError(res, 403, "user_disabled", "该账号已被停用");
        return;
      }
      const entry = rateLimiter.recordLoginFailure(usernameLower);
      await delayFail();
      const extra = {};
      if (entry.lockedUntil > now()) {
        extra.retry_after_s = Math.max(1, Math.ceil((entry.lockedUntil - now()) / 1000));
      }
      sendError(res, 401, "invalid_credentials", "用户名或密码不正确", extra);
      return;
    }
    rateLimiter.clearLoginFailure(usernameLower);
    const session = db.createSession(auth.user.id, config.tokenTtlDays * 86400_000);
    const day = dayKey(now(), config.quotaTimezone);
    const usage = db.getUserUsage(auth.user.id, day);
    const limitUnits = auth.user.daily_limit_units;
    sendJson(res, 200, {
      ok: true,
      token: session.token,
      expires_at: session.expires_at,
      user: {
        username: auth.user.username,
        role: auth.user.role,
        daily_limit: unitsToCredits(limitUnits),
        used_today: unitsToCredits(usage.used_units),
        remaining_today: unitsToCredits(Math.max(0, limitUnits - usage.used_units)),
      },
    });
  }

  function handleLogout(req, res) {
    const session = requireAuth(req, res);
    if (!session) return;
    db.revokeSession(session.rawToken);
    sendJson(res, 200, { ok: true });
  }

  function handleMe(req, res) {
    const session = requireAuth(req, res);
    if (!session) return;
    const day = dayKey(now(), config.quotaTimezone);
    const usage = db.getUserUsage(session.user_id, day);
    const limitUnits = session.daily_limit_units;
    sendJson(res, 200, {
      ok: true,
      username: session.username,
      role: session.role,
      day,
      timezone: config.quotaTimezone,
      daily_limit: unitsToCredits(limitUnits),
      used_today: unitsToCredits(usage.used_units),
      remaining_today: unitsToCredits(Math.max(0, limitUnits - usage.used_units)),
      llm_count_today: usage.llm_count,
      bocha_count_today: usage.bocha_count,
      deepseek_search_count_today: usage.deepseek_search_count,
      deepseek_search_enabled: Boolean(config.deepseekSearchApiKey),
      jev_enabled: Boolean(config.bochaJevEnabled),
      jev_count_today: usage.jev_count ?? 0,
      provider: config.llmProvider,
      model: config.llmModel,
    });
  }

  async function handleChatCompletions(req, res) {
    const session = requireAuth(req, res);
    if (!session) return;
    const rpm = rateLimiter.checkUserRpm(session.user_id, "llm");
    if (!rpm.ok) {
      sendError(res, 429, "rate_limited", "请求过于频繁，请稍后再试", { retry_after_s: rpm.retryAfterSeconds });
      return;
    }
    let body;
    try {
      body = await readJsonBody(req, config.maxBodyBytes);
    } catch (e) {
      if (e instanceof PayloadTooLargeError) {
        sendError(res, 413, "payload_too_large", "请求体超过大小限制");
        return;
      }
      sendError(res, 400, "invalid_request", "请求体必须是合法 JSON");
      return;
    }
    if (!Array.isArray(body.messages) || body.messages.length === 0) {
      sendError(res, 400, "invalid_request", "缺少 messages 数组");
      return;
    }
    if (countMessagesChars(body.messages) > config.maxInputChars) {
      sendError(res, 413, "payload_too_large", "输入内容字符数超过限制");
      return;
    }
    const requestedModel = typeof body.model === "string" ? body.model.trim() : "";
    const effectiveModel = config.llmAllowedModels.includes(requestedModel) ? requestedModel : config.llmModel;
    const upstreamPayload = {
      ...body,
      model: effectiveModel,
      stream: false,
    };
    if (body.max_tokens !== undefined) {
      const mt = Number(body.max_tokens);
      if (!Number.isFinite(mt) || mt < 1) {
        sendError(res, 400, "invalid_request", "max_tokens 必须是正数");
        return;
      }
      upstreamPayload.max_tokens = Math.min(Math.trunc(mt), config.maxTokensCap);
    } else {
      delete upstreamPayload.max_tokens;
    }

    const day = dayKey(now(), config.quotaTimezone);
    const reservation = db.reserveQuota({
      userId: session.user_id,
      day,
      route: "llm",
      costUnits: config.costLlmUnits,
      globalCapUnits: config.globalDailyCapUnits,
      provider: config.llmProvider,
      model: effectiveModel,
    });
    if (!reservation.ok) {
      sendError(
        res,
        reservation.status,
        reservation.code,
        reservation.code === "user_disabled"
          ? "账号已被停用"
          : reservation.scope === "global"
            ? "全站今日服务额度已达上限，北京时间 0 点恢复"
            : "今日积分已用完，北京时间 0 点恢复",
      );
      return;
    }

    const clientAbort = watchClientAbort(res);
    let result;
    try {
      result = await forwardChatCompletions(config, upstreamPayload, fetchImpl, {
        signal: clientAbort.signal,
        onResponse: () => clientAbort.markResponse(),
      });
    } finally {
      clientAbort.dispose();
    }
    if (!result.ok) {
      const status = result.timeout ? 504 : 502;
      db.refundQuota({ ledgerId: reservation.ledgerId, httpStatus: result.aborted ? 499 : status, latencyMs: result.latencyMs });
      reportUpstreamFailure({
        route: "llm",
        provider: config.llmProvider,
        model: effectiveModel,
        status: 0,
        category: result.reason ?? "upstream_unreachable",
        latencyMs: result.latencyMs,
        timeout: result.timeout,
        aborted: result.aborted,
      });
      if (result.aborted || responseGone(res)) return;
      sendError(res, status, "upstream_error", result.timeout ? "模型服务响应超时" : "无法连接模型服务");
      return;
    }
    if (result.status >= 500) {
      db.refundQuota({ ledgerId: reservation.ledgerId, httpStatus: result.status, latencyMs: result.latencyMs });
      reportUpstreamFailure({
        route: "llm",
        provider: config.llmProvider,
        model: effectiveModel,
        status: result.status,
        category: "upstream_5xx",
        latencyMs: result.latencyMs,
      });
      if (responseGone(res)) return;
      sendError(res, 502, "upstream_error", "模型服务暂时异常");
      return;
    }
    if (result.status >= 400) {
      const mapped = upstreamErrorForStatus(result.status);
      db.refundQuota({ ledgerId: reservation.ledgerId, httpStatus: result.status, latencyMs: result.latencyMs });
      reportUpstreamFailure({
        route: "llm",
        provider: config.llmProvider,
        model: effectiveModel,
        status: result.status,
        category: mapped.code,
        latencyMs: result.latencyMs,
      });
      if (responseGone(res)) return;
      sendError(res, mapped.status, mapped.code, mapped.message);
      return;
    }
    const usage = result.json?.usage ?? {};
    db.settleQuota({
      ledgerId: reservation.ledgerId,
      status: "settled",
      httpStatus: result.status,
      latencyMs: result.latencyMs,
      promptTokens: usage.prompt_tokens ?? 0,
      completionTokens: usage.completion_tokens ?? 0,
      totalTokens: usage.total_tokens ?? 0,
    });
    if (responseGone(res)) return;
    res.writeHead(result.status, { "content-type": result.contentType, "cache-control": "no-store" });
    res.end(result.text);
  }

  async function handleWebSearch(req, res, supplement = false) {
    const session = requireAuth(req, res);
    if (!session) return;
    if (supplement && !config.deepseekSearchApiKey) {
      sendError(res, 503, "search_disabled", "未启用补充检索");
      return;
    }
    // 两条路径共用检索频率上限。
    const rpm = rateLimiter.checkUserRpm(session.user_id, "bocha");
    if (!rpm.ok) {
      sendError(res, 429, "rate_limited", "检索请求过于频繁，请稍后再试", { retry_after_s: rpm.retryAfterSeconds });
      return;
    }
    let body;
    try {
      body = await readJsonBody(req, 65536);
    } catch (e) {
      if (e instanceof PayloadTooLargeError) {
        sendError(res, 413, "payload_too_large", "检索请求体过大");
        return;
      }
      sendError(res, 400, "invalid_request", "请求体必须是合法 JSON");
      return;
    }
    const query = typeof body?.query === "string" ? body.query.trim() : "";
    if (!query || query.length > 500) {
      sendError(res, 400, "invalid_request", "query 必须是非空字符串且不超过 500 字");
      return;
    }
    if (supplement && [...query].length > 128) {
      sendError(res, 400, "invalid_request", "补查关键词不能超过 128 字");
      return;
    }
    const upstreamPayload = { query };
    if (typeof body.freshness === "string" && body.freshness) upstreamPayload.freshness = body.freshness;
    if (typeof body.summary === "boolean") upstreamPayload.summary = body.summary;
    if (Number.isFinite(Number(body.count))) {
      upstreamPayload.count = Math.max(1, Math.min(50, Math.trunc(Number(body.count))));
    }
    if (Number.isFinite(Number(body.page))) {
      upstreamPayload.page = Math.max(1, Math.min(20, Math.trunc(Number(body.page))));
    }

    const day = dayKey(now(), config.quotaTimezone);
    const reservation = db.reserveQuota({
      userId: session.user_id,
      day,
      route: supplement ? "deepseek_search" : "bocha",
      costUnits: supplement ? config.costDeepseekSearchUnits : config.costBochaUnits,
      globalCapUnits: config.globalDailyCapUnits,
      provider: supplement ? "deepseek" : "bocha",
      model: null,
    });
    if (!reservation.ok) {
      sendError(
        res,
        reservation.status,
        reservation.code,
        reservation.code === "user_disabled"
          ? "账号已被停用"
          : reservation.scope === "global"
            ? "全站今日检索额度已达上限，北京时间 0 点恢复"
            : "今日积分已用完，北京时间 0 点恢复",
      );
      return;
    }

    const clientAbort = watchClientAbort(res);
    let result;
    try {
      const options = {
        signal: clientAbort.signal,
        onResponse: () => clientAbort.markResponse(),
      };
      result = supplement
        ? await forwardDeepSeekSearch(config, { query, count: upstreamPayload.count ?? 10, need_content: false }, fetchImpl, options)
        : await forwardBochaSearch(config, upstreamPayload, fetchImpl, options);
    } finally {
      clientAbort.dispose();
    }
    if (!result.ok) {
      const status = result.timeout ? 504 : 502;
      db.refundQuota({ ledgerId: reservation.ledgerId, httpStatus: result.aborted ? 499 : status, latencyMs: result.latencyMs });
      reportUpstreamFailure({
        route: supplement ? "deepseek_search" : "bocha",
        provider: supplement ? "deepseek" : "bocha",
        status: 0,
        category: result.reason ?? "upstream_unreachable",
        latencyMs: result.latencyMs,
        timeout: result.timeout,
        aborted: result.aborted,
      });
      if (result.aborted || responseGone(res)) return;
      sendError(res, status, "upstream_error", result.timeout ? "检索服务响应超时" : "无法连接检索服务");
      return;
    }
    if (supplement) {
      const valid = result.status === 200 && Array.isArray(result.json?.results);
      const rows = valid ? result.json.results : [];
      const receipt = { ledgerId: reservation.ledgerId, httpStatus: result.status, latencyMs: result.latencyMs };
      if (!valid || !rows.length) db.refundQuota(receipt);
      else db.settleQuota(receipt);
      if (!valid) {
        reportUpstreamFailure({
          route: "deepseek_search",
          provider: "deepseek",
          status: result.status,
          category: "supplement_invalid",
          latencyMs: result.latencyMs,
        });
        if (!responseGone(res)) {
          sendError(res, result.status === 429 ? 429 : 502, "upstream_error", "补充检索暂时不可用");
        }
        return;
      }
      if (responseGone(res)) return;
      // 只返回给本地选源所需的字段，避免把上游调试信息或整页内容转发给客户端。
      const field = (value, limit) => typeof value === "string" ? value.slice(0, limit) : "";
      sendJson(res, 200, { results: rows.slice(0, upstreamPayload.count ?? 10).map((r) => ({
        title: field(r?.title, 500), url: field(r?.url, 4096), snippet: field(r?.snippet, 1200),
        summary: field(r?.summary, 3000), date: field(r?.date, 50) || null,
      })) });
      return;
    }
    const bodyCode = result.json?.code !== undefined ? Number(result.json.code) : result.status;
    const effectiveStatus = Number.isFinite(bodyCode) && bodyCode !== 200 ? bodyCode : result.status;
    if (effectiveStatus >= 500) {
      db.refundQuota({ ledgerId: reservation.ledgerId, httpStatus: effectiveStatus, latencyMs: result.latencyMs });
      reportUpstreamFailure({
        route: "bocha",
        provider: "bocha",
        status: effectiveStatus,
        category: "upstream_5xx",
        latencyMs: result.latencyMs,
      });
      if (responseGone(res)) return;
      sendError(res, 502, "upstream_error", "检索服务暂时异常");
      return;
    }
    if (effectiveStatus >= 400) {
      const mapped = upstreamErrorForStatus(effectiveStatus);
      db.refundQuota({ ledgerId: reservation.ledgerId, httpStatus: effectiveStatus, latencyMs: result.latencyMs });
      reportUpstreamFailure({
        route: "bocha",
        provider: "bocha",
        status: effectiveStatus,
        category: mapped.code,
        latencyMs: result.latencyMs,
      });
      if (responseGone(res)) return;
      sendError(res, mapped.status, mapped.code, mapped.message);
      return;
    }
    db.settleQuota({
      ledgerId: reservation.ledgerId,
      status: "settled",
      httpStatus: result.status,
      latencyMs: result.latencyMs,
    });
    if (responseGone(res)) return;
    res.writeHead(result.status, { "content-type": result.contentType, "cache-control": "no-store" });
    res.end(result.text);
  }

  async function handleJevSystemOne(req, res) {
    const session = requireAuth(req, res);
    if (!session) return;
    if (!config.bochaJevEnabled) {
      sendError(res, 503, "jev_disabled", "未启用语义兜底服务");
      return;
    }
    // 语义兜底使用独立 jev 桶限流，不挤占检索与模型请求频率。
    const rpm = rateLimiter.checkUserRpm(session.user_id, "jev");
    if (!rpm.ok) {
      sendError(res, 429, "rate_limited", "语义兜底请求过于频繁，请稍后再试", { retry_after_s: rpm.retryAfterSeconds });
      return;
    }
    let body;
    try {
      body = await readJsonBody(req, 65536);
    } catch (e) {
      if (e instanceof PayloadTooLargeError) {
        sendError(res, 413, "payload_too_large", "语义兜底请求体过大");
        return;
      }
      sendError(res, 400, "invalid_request", "请求体必须是合法 JSON");
      return;
    }
    const validated = validateJevPayload(body);
    if (!validated.ok) {
      sendError(res, 400, "invalid_request", validated.message);
      return;
    }
    const upstreamPayload = { model: JEV_MODEL, state: validated.state, questions: validated.questions };

    const day = dayKey(now(), config.quotaTimezone);
    const reservation = db.reserveQuota({
      userId: session.user_id,
      day,
      route: "bocha_jev",
      costUnits: config.costJevUnits,
      globalCapUnits: config.globalDailyCapUnits,
      provider: "bocha",
      model: JEV_MODEL,
    });
    if (!reservation.ok) {
      sendError(
        res,
        reservation.status,
        reservation.code,
        reservation.code === "user_disabled"
          ? "账号已被停用"
          : reservation.scope === "global"
            ? "全站今日服务额度已达上限，北京时间 0 点恢复"
            : "今日积分已用完，北京时间 0 点恢复",
      );
      return;
    }

    const clientAbort = watchClientAbort(res);
    let result;
    try {
      result = await forwardBochaJev(config, upstreamPayload, fetchImpl, {
        signal: clientAbort.signal,
        onResponse: () => clientAbort.markResponse(),
      });
    } finally {
      clientAbort.dispose();
    }
    if (!result.ok) {
      const status = result.timeout ? 504 : 502;
      db.refundQuota({ ledgerId: reservation.ledgerId, httpStatus: result.aborted ? 499 : status, latencyMs: result.latencyMs });
      reportUpstreamFailure({
        route: "bocha_jev",
        provider: "bocha",
        model: JEV_MODEL,
        status: 0,
        category: result.reason ?? "upstream_unreachable",
        latencyMs: result.latencyMs,
        timeout: result.timeout,
        aborted: result.aborted,
      });
      if (result.aborted || responseGone(res)) return;
      sendError(res, status, "upstream_error", result.timeout ? "语义兜底服务响应超时" : "无法连接语义兜底服务");
      return;
    }
    if (result.status >= 500) {
      db.refundQuota({ ledgerId: reservation.ledgerId, httpStatus: result.status, latencyMs: result.latencyMs });
      reportUpstreamFailure({
        route: "bocha_jev",
        provider: "bocha",
        model: JEV_MODEL,
        status: result.status,
        category: "upstream_5xx",
        latencyMs: result.latencyMs,
      });
      if (responseGone(res)) return;
      sendError(res, 502, "upstream_error", "语义兜底服务暂时异常");
      return;
    }
    if (result.status >= 400) {
      const mapped = upstreamErrorForStatus(result.status);
      db.refundQuota({ ledgerId: reservation.ledgerId, httpStatus: result.status, latencyMs: result.latencyMs });
      reportUpstreamFailure({
        route: "bocha_jev",
        provider: "bocha",
        model: JEV_MODEL,
        status: result.status,
        category: mapped.code,
        latencyMs: result.latencyMs,
      });
      if (responseGone(res)) return;
      sendError(res, mapped.status, mapped.code, mapped.message);
      return;
    }
    // 仅 200 且含 answers 对象视为有效结果；其它响应一律退款且不透传上游原文。
    const answers = result.json?.answers;
    if (result.status !== 200 || !isPlainObject(answers)) {
      db.refundQuota({ ledgerId: reservation.ledgerId, httpStatus: result.status, latencyMs: result.latencyMs });
      reportUpstreamFailure({
        route: "bocha_jev",
        provider: "bocha",
        model: JEV_MODEL,
        status: result.status,
        category: "invalid_response",
        latencyMs: result.latencyMs,
      });
      if (responseGone(res)) return;
      sendError(res, 502, "upstream_error", "语义兜底服务返回异常");
      return;
    }
    const usage = result.json?.usage ?? {};
    const inputTokens = Math.max(0, Math.trunc(Number(usage.input_tokens) || 0));
    const outputTokens = Math.max(0, Math.trunc(Number(usage.output_tokens) || 0));
    db.settleQuota({
      ledgerId: reservation.ledgerId,
      status: "settled",
      httpStatus: 200,
      latencyMs: result.latencyMs,
      promptTokens: inputTokens,
      completionTokens: outputTokens,
      totalTokens: inputTokens + outputTokens,
    });
    if (responseGone(res)) return;
    const responseModel = typeof result.json?.model === "string" && result.json.model.trim()
      ? result.json.model.trim()
      : JEV_MODEL;
    sendJson(res, 200, {
      ok: true,
      model: responseModel,
      answers,
      usage: { input_tokens: inputTokens, output_tokens: outputTokens },
    });
  }

  function handleAdminOverview(req, res, url) {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const requestedDay = url.searchParams.get("date");
    const day = isValidDay(requestedDay) ? requestedDay : dayKey(now(), config.quotaTimezone);
    const ov = db.getAdminOverview(day, config.globalDailyCapUnits);
    sendJson(res, 200, {
      ok: true,
      day: ov.day,
      timezone: config.quotaTimezone,
      provider: config.llmProvider,
      model: config.llmModel,
      used_credits: unitsToCredits(ov.used_units),
      global_cap_credits: unitsToCredits(ov.global_cap_units),
      remaining_credits: unitsToCredits(ov.remaining_units),
      llm_count: ov.llm_count,
      bocha_count: ov.bocha_count,
      deepseek_search_count: ov.deepseek_search_count,
      jev_count: ov.jev_count,
      prompt_tokens: ov.prompt_tokens,
      completion_tokens: ov.completion_tokens,
      total_tokens: ov.total_tokens,
      active_users: ov.active_users,
      total_users: ov.total_users,
    });
  }

  function handleAdminUsers(req, res, url) {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const requestedDay = url.searchParams.get("date");
    const day = isValidDay(requestedDay) ? requestedDay : dayKey(now(), config.quotaTimezone);
    const rows = db.getAdminUsers(day);
    sendJson(res, 200, {
      ok: true,
      day,
      users: rows.map((u) => ({
        username: u.username,
        role: u.role,
        disabled: Boolean(u.disabled),
        daily_limit: unitsToCredits(u.daily_limit_units),
        used_today: unitsToCredits(u.today_units),
        remaining_today: unitsToCredits(Math.max(0, u.daily_limit_units - u.today_units)),
        llm_count_today: u.today_llm,
        bocha_count_today: u.today_bocha,
        deepseek_search_count_today: u.today_deepseek_search,
        jev_count_today: u.today_jev,
        total_credits: unitsToCredits(u.total_units),
        total_prompt_tokens: u.total_prompt_tokens,
        total_completion_tokens: u.total_completion_tokens,
        last_used_at: u.today_last_used_at || u.last_used_at || null,
      })),
    });
  }

  async function handleAdminPatchUser(req, res, targetUsername) {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    let body;
    try {
      body = await readJsonBody(req, 16384);
    } catch {
      sendError(res, 400, "invalid_request", "请求格式不正确");
      return;
    }
    const patch = {};
    if (body.role !== undefined) {
      sendError(res, 400, "invalid_request", "不支持修改账号角色");
      return;
    }
    if (body.disabled !== undefined) {
      if (typeof body.disabled !== "boolean") {
        sendError(res, 400, "invalid_request", "disabled 必须是布尔值");
        return;
      }
      patch.disabled = body.disabled;
    }
    if (body.daily_credits_limit !== undefined) {
      const num = Number(body.daily_credits_limit);
      const units = Math.round(num * 10);
      if (!Number.isFinite(num) || num < 0 || Math.abs(num * 10 - units) > 1e-9) {
        sendError(res, 400, "invalid_request", "daily_credits_limit 必须是非负且精确到 0.1 的数字");
        return;
      }
      patch.dailyLimitUnits = units;
    }
    if (patch.disabled === undefined && patch.dailyLimitUnits === undefined) {
      sendError(res, 400, "invalid_request", "缺少可更新字段");
      return;
    }
    const target = db.getUserByUsername(targetUsername);
    if (!target) {
      sendError(res, 404, "user_not_found", "用户不存在");
      return;
    }
    if (patch.disabled === true && target.role === "admin") {
      if (target.username.toLowerCase() === admin.username.toLowerCase()) {
        sendError(res, 403, "cannot_disable_self", "不能停用当前登录的管理员账号");
        return;
      }
      if (db.countEnabledAdmins() <= 1) {
        sendError(res, 403, "last_admin", "至少需要保留一个可用的管理员账号");
        return;
      }
    }
    const updated = db.updateUserByUsername(targetUsername, patch);
    if (!updated) {
      sendError(res, 404, "user_not_found", "用户不存在");
      return;
    }
    db.recordAdminAudit({
      adminUserId: admin.user_id,
      adminUsername: admin.username,
      action: "update_user",
      targetUsername: updated.username,
      detail: `disabled=${Boolean(updated.disabled)} daily_credits_limit=${unitsToCredits(updated.daily_limit_units)}`,
    });
    sendJson(res, 200, {
      ok: true,
      user: {
        username: updated.username,
        role: updated.role,
        disabled: Boolean(updated.disabled),
        daily_limit: unitsToCredits(updated.daily_limit_units),
      },
    });
  }

  function generateTemporaryPassword() {
    return "Aw-" + randomBytes(9).toString("base64url");
  }

  function handleAdminResetPassword(req, res, targetUsername) {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const target = db.getUserByUsername(targetUsername);
    if (!target) {
      sendError(res, 404, "user_not_found", "用户不存在");
      return;
    }
    const temporaryPassword = generateTemporaryPassword();
    // 旧会话一并吊销，重置后必须用新密码重新登录。
    const updated = db.resetUserPasswordByUsername(target.username, temporaryPassword);
    if (!updated) {
      sendError(res, 404, "user_not_found", "用户不存在");
      return;
    }
    db.recordAdminAudit({
      adminUserId: admin.user_id,
      adminUsername: admin.username,
      action: "reset_password",
      targetUsername: updated.username,
      detail: "temporary_password_issued",
    });
    sendJson(res, 200, {
      ok: true,
      username: updated.username,
      temporary_password: temporaryPassword,
    });
  }

  function handleAdminAudit(req, res, url) {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const rawLimit = Number(url.searchParams.get("limit") || 100);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(500, Math.trunc(rawLimit))) : 100;
    sendJson(res, 200, { ok: true, items: db.listAdminAudit(limit) });
  }

  const ALLOWED_FEEDBACK_CLAIM_KINDS = new Set(["number", "time", "event", "causal", "quote"]);
  const ALLOWED_FEEDBACK_ASSESSMENTS = new Set([
    "strong_contradict", "weak_contradict", "conflicting", "weak_support", "strong_support", "undetermined",
  ]);

  async function handleSubmitVerifyFeedback(req, res) {
    const session = requireAuth(req, res);
    if (!session) return;
    if (rateLimiter && typeof rateLimiter.checkUserRpm === "function") {
      const lim = rateLimiter.checkUserRpm(session.user_id, "feedback");
      if (!lim.ok) {
        sendError(res, 429, "rate_limited", "提交反馈过于频繁，请稍后再试", { retry_after_s: lim.retryAfterSeconds });
        return;
      }
    }
    let body;
    try {
      body = await readJsonBody(req, 16 * 1024);
    } catch (error) {
      if (error instanceof PayloadTooLargeError) {
        sendError(res, 413, "payload_too_large", "请求体过大");
      } else {
        sendError(res, 400, "invalid_json", "请求体不是合法 JSON");
      }
      return;
    }
    const claimText = typeof body.claim_text === "string" ? body.claim_text.trim().slice(0, 300) : "";
    if (!claimText) {
      sendError(res, 400, "invalid_feedback", "缺少断言内容");
      return;
    }
    const feedbackKind = typeof body.feedback_kind === "string" && body.feedback_kind.trim()
      ? body.feedback_kind.trim()
      : "wrong";
    if (feedbackKind !== "wrong") {
      sendError(res, 400, "invalid_feedback", "当前仅支持反馈判错（wrong）");
      return;
    }
    const rawBvid = typeof body.bvid === "string" ? body.bvid.trim() : "";
    const bvMatch = rawBvid.match(/BV[0-9A-Za-z]{10}/i);
    const bvid = bvMatch ? "BV" + bvMatch[0].slice(2) : "";
    const rawKind = typeof body.claim_kind === "string" ? body.claim_kind.trim() : "";
    const claimKind = ALLOWED_FEEDBACK_CLAIM_KINDS.has(rawKind) ? rawKind : "";
    const rawAssessment = typeof body.assessment === "string" ? body.assessment.trim() : "";
    const assessment = ALLOWED_FEEDBACK_ASSESSMENTS.has(rawAssessment) ? rawAssessment : "";
    const assessmentLabel = typeof body.assessment_label === "string" ? body.assessment_label.trim().slice(0, 32) : "";
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 300) : "";
    const appVersion = typeof body.app_version === "string" ? body.app_version.trim().slice(0, 32) : "";

    const saved = db.insertVerifyFeedback({
      userId: session.user_id,
      username: session.username,
      bvid,
      claimText,
      claimKind,
      assessment,
      assessmentLabel,
      feedbackKind,
      note,
      appVersion,
    });
    sendJson(res, 200, { ok: true, id: saved.id, created_at: saved.created_at });
  }

  function handleAdminFeedback(req, res, url) {
    const session = requireAdmin(req, res);
    if (!session) return;
    const rawLimit = Number(url.searchParams.get("limit") || 100);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(500, Math.trunc(rawLimit))) : 100;
    const items = db.listVerifyFeedback(limit);
    const total = db.countVerifyFeedback();
    sendJson(res, 200, { ok: true, total, items });
  }

  function handleAsrAsset(req, res, method, filename) {
    if (!config.asrDir) {
      sendError(res, 404, "asr_assets_disabled", "未启用语音增强包分发");
      return;
    }
    if (!filename || !/^[a-zA-Z0-9._-]+$/.test(filename) || filename.includes("..")) {
      sendError(res, 400, "invalid_asset_name", "文件名格式无效");
      return;
    }
    let rootReal;
    let fileReal;
    let st;
    try {
      rootReal = realpathSync(config.asrDir);
      fileReal = realpathSync(join(rootReal, filename));
      if (fileReal !== rootReal && !fileReal.startsWith(rootReal + "/") && !fileReal.startsWith(rootReal + "\\")) {
        sendError(res, 403, "forbidden", "禁止越界访问");
        return;
      }
      st = statSync(fileReal);
      if (!st.isFile()) {
        sendError(res, 404, "asset_not_found", "增强包文件不存在");
        return;
      }
    } catch {
      sendError(res, 404, "asset_not_found", "增强包文件不存在");
      return;
    }

    const isManifest = filename === "manifest.json";
    const contentType = isManifest
      ? "application/json; charset=utf-8"
      : filename.endsWith(".tar.gz")
        ? "application/gzip"
        : filename.endsWith(".zip")
          ? "application/zip"
          : "application/octet-stream";
    const cacheControl = isManifest ? "public, max-age=60" : "public, max-age=3600";
    const etag = `"${st.size}-${Math.trunc(st.mtimeMs)}"`;

    const rangeHeader = typeof req.headers.range === "string" ? req.headers.range.trim() : "";
    if (rangeHeader && !isManifest && st.size > 0) {
      const m = rangeHeader.match(/^bytes=(\d*)-(\d*)$/i);
      if (!m || (!m[1] && !m[2])) {
        res.writeHead(416, { "content-range": `bytes */${st.size}` });
        res.end();
        return;
      }
      let start = m[1] ? Number(m[1]) : Math.max(0, st.size - Number(m[2]));
      let end = m[2] && m[1] ? Number(m[2]) : st.size - 1;
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start >= st.size || end < start) {
        res.writeHead(416, { "content-range": `bytes */${st.size}` });
        res.end();
        return;
      }
      end = Math.min(end, st.size - 1);
      const len = end - start + 1;
      res.writeHead(206, {
        "content-type": contentType,
        "content-length": String(len),
        "content-range": `bytes ${start}-${end}/${st.size}`,
        "accept-ranges": "bytes",
        "cache-control": cacheControl,
        etag,
      });
      if (method === "HEAD") {
        res.end();
        return;
      }
      streamFile(res, fileReal, { start, end });
      return;
    }

    res.writeHead(200, {
      "content-type": contentType,
      "content-length": String(st.size),
      "accept-ranges": "bytes",
      "cache-control": cacheControl,
      etag,
    });
    if (method === "HEAD") {
      res.end();
      return;
    }
    streamFile(res, fileReal);
  }

  return async function relayHandler(req, res) {
    let method = String(req.method ?? "GET").toUpperCase();
    let path = "";
    res.on?.("error", () => {});
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      path = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : url.pathname;
      method = String(req.method ?? "GET").toUpperCase();

      if (method === "GET" && path === "/health") {
        sendJson(res, 200, { ok: true });
        return;
      }
      if ((method === "GET" || method === "HEAD") && path === "/") {
        const html = renderHomeHtml();
        res.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "content-length": String(Buffer.byteLength(html)),
          "cache-control": "public, max-age=60",
          "x-content-type-options": "nosniff",
        });
        res.end(method === "HEAD" ? undefined : html);
        return;
      }
      if ((method === "GET" || method === "HEAD") && path === "/download") {
        const html = renderDownloadHtml(loadReleasesManifest(config.downloadsDir));
        res.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "content-length": String(Buffer.byteLength(html)),
          "cache-control": "no-cache",
          "x-content-type-options": "nosniff",
        });
        res.end(method === "HEAD" ? undefined : html);
        return;
      }
      if ((method === "GET" || method === "HEAD") && path === "/about") {
        const html = renderAboutHtml();
        res.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "content-length": String(Buffer.byteLength(html)),
          "cache-control": "public, max-age=60",
          "x-content-type-options": "nosniff",
        });
        res.end(method === "HEAD" ? undefined : html);
        return;
      }
      if ((method === "GET" || method === "HEAD") && path === "/demo") {
        if (!demoService) {
          sendError(res, 404, "demo_disabled", "在线体验未启用");
          return;
        }
        const html = renderDemoHtml({
          presets: demoService.listPresets(),
          asrStatus: demoService.getAsrStatus(),
          maxSeconds: config.demoAsrMaxSeconds,
        });
        res.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "content-length": String(Buffer.byteLength(html)),
          "cache-control": "no-cache",
          "x-content-type-options": "nosniff",
        });
        res.end(method === "HEAD" ? undefined : html);
        return;
      }
      if (path.startsWith("/api/demo/")) {
        if (!demoService) {
          sendError(res, 404, "demo_disabled", "在线体验未启用");
          return;
        }
        if (method === "GET" && path === "/api/demo/presets") {
          sendJson(res, 200, {
            ok: true,
            presets: demoService.listPresets(),
            asr: demoService.getAsrStatus(),
            engine_available: demoService.getEngineAvailable(),
          });
          return;
        }
        if (method === "POST" && path === "/api/demo/session") {
          let body;
          try {
            body = await readJsonBody(req, 16384);
          } catch (e) {
            sendError(res, e instanceof PayloadTooLargeError ? 413 : 400, "invalid_request", "请求格式不正确");
            return;
          }
          const result = await demoService.createSession({
            input: body.input,
            title: body.title,
            author: body.author,
            desc: body.desc,
            ip: clientIp(req),
          });
          if (!result.ok) {
            sendError(res, 400, result.code ?? "invalid_input", result.message ?? "输入无效");
            return;
          }
          sendJson(res, 200, result);
          return;
        }
        if (method === "POST" && path === "/api/demo/asr/chunk") {
          let body;
          try {
            body = await readJsonBody(req, 786432);
          } catch (e) {
            sendError(res, e instanceof PayloadTooLargeError ? 413 : 400, "invalid_audio", "音频切片过大或格式不正确");
            return;
          }
          const result = await demoService.appendAsrChunk({
            sessionId: body.session_id,
            pcmBase64: body.pcm_base64,
            sampleRate: Number.isFinite(Number(body.sample_rate)) ? Number(body.sample_rate) : 16000,
            flush: body.flush === true,
          });
          if (!result.ok) {
            sendError(res, result.status ?? 503, result.code ?? "asr_error", result.message ?? "语音识别失败");
            return;
          }
          sendJson(res, 200, result);
          return;
        }
        if (method === "POST" && path === "/api/demo/asr/stop") {
          let body;
          try {
            body = await readJsonBody(req, 16384);
          } catch (e) {
            sendError(res, e instanceof PayloadTooLargeError ? 413 : 400, "invalid_request", "请求格式不正确");
            return;
          }
          const result = await demoService.stopAsr({ sessionId: body.session_id });
          sendJson(res, 200, result);
          return;
        }
        if (method === "POST" && path === "/api/demo/analyze") {
          let body;
          try {
            body = await readJsonBody(req, 65536);
          } catch (e) {
            sendError(res, e instanceof PayloadTooLargeError ? 413 : 400, "invalid_request", "请求体过大或格式不正确");
            return;
          }
          const result = await demoService.startAnalyze({
            sessionId: body.session_id,
            ip: clientIp(req),
            mode: body.mode,
            manualText: body.manual_text,
            title: body.title,
            author: body.author,
            desc: body.desc,
            roleId: body.role_id,
          });
          if (!result.ok) {
            sendError(res, result.status ?? 400, result.code ?? "demo_error", result.message ?? "分析请求未能受理");
            return;
          }
          sendJson(res, 200, result);
          return;
        }
        if (method === "GET" && path.startsWith("/api/demo/jobs/")) {
          const jobId = decodeURIComponent(path.slice("/api/demo/jobs/".length));
          const job = demoService.getJob(jobId);
          if (!job) {
            sendError(res, 404, "job_not_found", "分析任务不存在或已过期");
            return;
          }
          sendJson(res, 200, { ok: true, job });
          return;
        }
        if (method === "POST" && path.startsWith("/api/demo/jobs/") && path.endsWith("/role")) {
          const jobId = decodeURIComponent(path.slice("/api/demo/jobs/".length, -"/role".length));
          let body;
          try {
            body = await readJsonBody(req, 16384);
          } catch (e) {
            sendError(res, e instanceof PayloadTooLargeError ? 413 : 400, "invalid_request", "请求格式不正确");
            return;
          }
          const result = await demoService.switchJobRole({
            jobId,
            roleId: body.role_id,
            ip: clientIp(req),
          });
          if (!result.ok) {
            sendError(res, result.status ?? 400, result.code ?? "demo_error", result.message ?? "切换视角失败");
            return;
          }
          sendJson(res, 200, result);
          return;
        }
        sendError(res, 404, "not_found", "未知接口路径");
        return;
      }
      if ((method === "GET" || method === "HEAD") && path.startsWith("/assets/")) {
        const assetName = path.slice("/assets/".length);
        serveSiteAsset(res, method, assetName);
        return;
      }
      if ((method === "GET" || method === "HEAD") && path.startsWith("/downloads/")) {
        let filename = "";
        try {
          filename = decodeURIComponent(path.slice("/downloads/".length));
        } catch {
          sendError(res, 400, "invalid_asset_name", "文件名编码无效");
          return;
        }
        serveDownloadFile(req, res, method, config.downloadsDir, filename);
        return;
      }
      if (method === "GET" && path === "/admin") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(renderAdminHtml());
        return;
      }
      if (method === "POST" && path === "/v1/auth/register") {
        await handleRegister(req, res);
        return;
      }
      if (method === "POST" && path === "/v1/auth/login") {
        await handleLogin(req, res);
        return;
      }
      if (method === "POST" && path === "/v1/auth/logout") {
        handleLogout(req, res);
        return;
      }
      if (method === "GET" && path === "/v1/me") {
        handleMe(req, res);
        return;
      }
      if (method === "POST" && path === "/v1/chat/completions") {
        await handleChatCompletions(req, res);
        return;
      }
      if (method === "POST" && (path === "/v1/web-search" || path === "/v1/tools/search")) {
        await handleWebSearch(req, res, path === "/v1/tools/search");
        return;
      }
      if (method === "POST" && path === "/v1/jev/systemone") {
        await handleJevSystemOne(req, res);
        return;
      }
      if (method === "POST" && path === "/v1/feedback/verify") {
        await handleSubmitVerifyFeedback(req, res);
        return;
      }
      if (method === "GET" && path === "/v1/admin/overview") {
        handleAdminOverview(req, res, url);
        return;
      }
      if (method === "GET" && path === "/v1/admin/users") {
        handleAdminUsers(req, res, url);
        return;
      }
      if (method === "GET" && path === "/v1/admin/feedback") {
        handleAdminFeedback(req, res, url);
        return;
      }
      if (method === "GET" && path === "/v1/admin/audit") {
        handleAdminAudit(req, res, url);
        return;
      }
      if (method === "POST" && path.startsWith("/v1/admin/users/") && path.endsWith("/reset-password")) {
        let username = "";
        try {
          username = decodeURIComponent(path.slice("/v1/admin/users/".length, -"/reset-password".length));
        } catch {
          sendError(res, 400, "invalid_username", "用户名编码无效");
          return;
        }
        if (!username) {
          sendError(res, 404, "user_not_found", "用户不存在");
          return;
        }
        handleAdminResetPassword(req, res, username);
        return;
      }
      if (method === "PATCH" && path.startsWith("/v1/admin/users/")) {
        const username = decodeURIComponent(path.slice("/v1/admin/users/".length));
        if (!username) {
          sendError(res, 404, "not_found", "未找到路径");
          return;
        }
        await handleAdminPatchUser(req, res, username);
        return;
      }
      if ((method === "GET" || method === "HEAD") && path.startsWith("/v1/assets/asr/")) {
        const filename = decodeURIComponent(path.slice("/v1/assets/asr/".length));
        handleAsrAsset(req, res, method, filename);
        return;
      }
      sendError(res, 404, "not_found", "未知接口路径");
    } catch (error) {
      console.error("[relay] 500", method, path, error?.stack ?? error);
      if (!res.headersSent) {
        sendError(res, 500, "internal_error", "中转服务内部错误");
      } else if (!res.destroyed) {
        res.end();
      }
    }
  };
}
