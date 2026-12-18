// 所有到 127.0.0.1 的请求都从这里发出：内容脚本没有 cross-origin 权限，
// 服务端也不该收到页面上下文里的请求（契约 §5 的唯一采集入口）。
const BASE = "http://127.0.0.1:3789";
const TIMEOUT_MS = 3000;
const PAUSE_KEY = "aiwatcher_paused";
let offlineWarned = false;
let captureChange = Promise.resolve();
const SERVICE_GRANT_PREFIX = "aiwatcher_service_grant_";
// 扩展存储里只允许出现用户标识与会话凭证；API Key 一律不落地（契约「凭据与会话」）。
const SERVICE_SESSION_KEY = "aiwatcher_service_session";
const SERVICE_USER_ID = "local";
const BROWSE_TIMER_KEY = "aiwatcher_browse_timer";
const BROWSE_BREAK_RESET_MS = 5 * 60 * 1000;
const BROWSE_LIMIT_FALLBACK = 0;

let browseTimerMem = {
  activeStartAt: null,
  accumulatedMs: 0,
  lastActiveAt: null,
  triggeredAt: null,
  acknowledgedUntil: 0,
  limitMinutes: BROWSE_LIMIT_FALLBACK,
};
let browseTimerQueue = Promise.resolve();

async function readBrowseTimer() {
  try {
    if (chrome.storage?.session?.get) {
      const got = await chrome.storage.session.get(BROWSE_TIMER_KEY);
      const saved = got?.[BROWSE_TIMER_KEY];
      if (saved && typeof saved === "object") {
        browseTimerMem = { ...browseTimerMem, ...saved };
      }
    }
  } catch { /* 忽略 session 读取失败，回退内存态 */ }
  return { ...browseTimerMem };
}

async function writeBrowseTimer(next) {
  browseTimerMem = { ...browseTimerMem, ...next };
  try {
    if (chrome.storage?.session?.set) {
      await chrome.storage.session.set({ [BROWSE_TIMER_KEY]: browseTimerMem });
    }
  } catch { /* 忽略 session 写入失败 */ }
  return { ...browseTimerMem };
}

function runBrowseTimerOp(fn) {
  browseTimerQueue = browseTimerQueue.catch(() => {}).then(fn);
  return browseTimerQueue;
}

function formatBrowseReminder(st) {
  const limitMinutes = Number.isInteger(st.limitMinutes) && st.limitMinutes >= 0 ? st.limitMinutes : 0;
  const accumulatedMs = Number.isFinite(st.accumulatedMs) && st.accumulatedMs >= 0 ? st.accumulatedMs : 0;
  const elapsedMinutes = Math.floor(accumulatedMs / 60000);
  const limitMs = limitMinutes * 60000;
  const ackUntil = Number.isFinite(st.acknowledgedUntil) ? st.acknowledgedUntil : 0;
  const active = limitMinutes > 0 && accumulatedMs >= limitMs && accumulatedMs >= ackUntil;
  return {
    active,
    elapsedMinutes,
    limitMinutes,
    accumulatedMs,
    triggeredAt: active ? st.triggeredAt : null,
  };
}

async function hasAudibleBilibiliTab() {
  try {
    if (!chrome.tabs?.query) return false;
    const audible = await chrome.tabs.query({ audible: true });
    if (!Array.isArray(audible)) return false;
    return audible.some((tab) => {
      const u = typeof tab?.url === "string" ? tab.url : "";
      return /^https?:\/\/(?:[^./]+\.)*bilibili\.com(?:\/|$)/i.test(u);
    });
  } catch {
    return false;
  }
}

async function syncBrowseLimit(minutes) {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > 240) return;
  await runBrowseTimerOp(async () => {
    const st = await readBrowseTimer();
    if (st.limitMinutes === minutes) return;
    const next = { ...st, limitMinutes: minutes };
    if (minutes === 0) {
      next.triggeredAt = null;
      next.acknowledgedUntil = 0;
    } else if (st.accumulatedMs < minutes * 60000) {
      next.triggeredAt = null;
      if (st.acknowledgedUntil > minutes * 60000) next.acknowledgedUntil = 0;
    }
    await writeBrowseTimer(next);
  });
}

chrome.tabs?.onRemoved?.addListener((id) => {
  void chrome.storage?.session?.remove?.(SERVICE_GRANT_PREFIX + id)?.catch?.(() => {});
});

function changeCaptureState(operation) {
  captureChange = captureChange.catch(() => {}).then(operation);
  return captureChange;
}

async function request(path, init = {}, timeoutMs = TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(BASE + path, {
      ...init,
      signal: ctrl.signal,
      headers: { "content-type": "application/json", "x-ai-watcher-client": "extension", ...(init.headers || {}) },
    });
    const type = res.headers.get("content-type") || "";
    const data = type.includes("json") ? await res.json() : await res.text();
    if (!res.ok) {
      const err = (data && data.error) || {};
      return { ok: false, status: res.status, error: { code: err.code || "http_" + res.status, message: err.message || "请求失败" } };
    }
    return { ok: true, status: res.status, data };
  } catch (e) {
    if (!offlineWarned) {
      offlineWarned = true;
      console.warn("[ai-watcher] 本地服务未响应（127.0.0.1:3789），悬浮窗转为离线态");
    }
    return { ok: false, status: 0, error: { code: "offline", message: "本地服务未启动或超时" } };
  } finally {
    clearTimeout(timer);
  }
}

// 设置页的请求要同时对上「发起打开的标签页 → 该页的 iframe → 一次性授权」。
// 这是扩展侧的校验；服务端另按 Origin 与配对会话独立校验，两边都不放行无名请求。
async function settingsGrant(sender, token) {
  if (!sender || sender.url !== chrome.runtime.getURL("service-settings.html") || !Number.isInteger(sender.tab?.id)
    || !Number.isInteger(sender.frameId) || sender.frameId <= 0) return null;
  const key = SERVICE_GRANT_PREFIX + sender.tab.id;
  const grant = (await chrome.storage.session.get(key))[key];
  if (!grant || grant.token !== token || grant.expires <= Date.now()
    || (grant.frameId !== null && grant.frameId !== sender.frameId)) return null;
  if (grant.frameId === null) {
    await chrome.storage.session.set({ [key]: { ...grant, frameId: sender.frameId } });
  }
  return grant;
}

// 读配对会话凭证：过期的当作没有，页面回到配对区。
// 读取本地会话凭证的三种结果：拿到 / 明确没有（null）/ 读失败（下面这个哨兵）。
// 把读失败当成"没有会话"会发出不带会话头的请求，服务端回 401、页面清本地凭证，
// 而服务端会话其实仍然有效——这是退出配对时的真实缺陷，必须分开。
const SESSION_READ_FAILED = Symbol("session-read-failed");

async function serviceSession() {
  try {
    const got = await chrome.storage.local.get(SERVICE_SESSION_KEY);
    const saved = got?.[SERVICE_SESSION_KEY];
    if (!saved || typeof saved.token !== "string" || !saved.token) return null;
    if (Number.isFinite(saved.expires_at) && saved.expires_at <= Date.now()) return null;
    return saved;
  } catch {
    return SESSION_READ_FAILED;
  }
}

async function isPaused() {
  try {
    if (!chrome.storage?.local?.get) return false;
    const got = await chrome.storage.local.get(PAUSE_KEY);
    return got?.[PAUSE_KEY] === true;
  } catch {
    return false;
  }
}

const ISSUE_QUEUE = "aiwatcher_pending_issues";
let issueJob = Promise.resolve();
function issueQueue(body = null) {
  issueJob = issueJob.catch(() => {}).then(async () => {
    const saved = await chrome.storage.local.get(ISSUE_QUEUE);
    const queue = Array.isArray(saved[ISSUE_QUEUE]) ? saved[ISSUE_QUEUE] : [];
    if (body && !queue.some((i) => i.id === body.id)) {
      if (queue.length >= 100) return { ok: false, error: { message: "离线反馈已满，请连接服务后重试" } };
      queue.push(body);
      await chrome.storage.local.set({ [ISSUE_QUEUE]: queue });
    }
    while (queue.length) {
      const res = await request("/api/issues", { method: "POST", body: JSON.stringify(queue[0]) });
      if (!res.ok) return { ok: true, data: { queued: true, id: body?.id } };
      queue.shift();
      await chrome.storage.local.set({ [ISSUE_QUEUE]: queue });
    }
    return { ok: true, data: { queued: false, id: body?.id } };
  });
  return issueJob;
}

const routes = {
  async ingest(msg) {
    if (await isPaused()) return { ok: true, data: { paused: true } };
    return request("/api/ingest", { method: "POST", body: JSON.stringify(msg.body || {}) });
  },
  async playbackState(msg, sender) {
    if (await isPaused()) return { ok: true, data: { paused: true } };
    let audibleTabs = 1;
    try {
      if (chrome.tabs?.query) {
        const audible = await chrome.tabs.query({ audible: true });
        if (Array.isArray(audible)) audibleTabs = audible.length;
      }
    } catch {
      audibleTabs = 1;
    }
    const payload = {
      ...(msg.body && typeof msg.body === "object" ? msg.body : {}),
      tab_id: Number.isInteger(sender?.tab?.id) ? sender.tab.id : null,
      tab_active: sender?.tab?.active !== false,
      audible_tabs: audibleTabs,
    };
    return request("/api/playback-state", { method: "POST", body: JSON.stringify(payload) });
  },
  async status() {
    const res = await request("/api/status");
    if (res.ok) {
      const serverPaused = res.data.paused === true;
      try {
        if (chrome.storage?.local?.set) await chrome.storage.local.set({ [PAUSE_KEY]: serverPaused });
      } catch { /* 忽略同步缓存失败 */ }
      res.data = { ...res.data, server_paused: serverPaused, paused: serverPaused };
    }
    return res;
  },
  profile: (msg) => request("/api/profile?days=" + encodeURIComponent(msg.days || 7), {}, 35000),
  goal: (msg) => request("/api/goal", { method: "POST", body: JSON.stringify(msg.body || {}) }),
  async openServiceSettings(_msg, sender) {
    const tab = sender?.tab?.id;
    if (!Number.isInteger(tab) || sender.frameId !== 0 || !/^https:\/\/(?:[^./]+\.)*bilibili\.com(?:\/|$)/i.test(sender.url ?? "")) {
      return { ok: false, status: 403 };
    }
    const key = SERVICE_GRANT_PREFIX + tab;
    const token = crypto.randomUUID();
    await chrome.storage.session.set({ [key]: { token, expires: Date.now() + 15 * 60 * 1000, frameId: null } });
    return { ok: true, url: chrome.runtime.getURL("service-settings.html"), token };
  },
  async serviceCredentials(msg, sender) {
    if (!await settingsGrant(sender, msg.token)) return { ok: false, status: 403 };
    const session = await serviceSession();
    // 读不到凭证就不要发请求：否则服务端按"没带会话"回 401，页面会误清本地凭证。
    if (session === SESSION_READ_FAILED) {
      return { ok: false, status: 0, error: { code: "session_unreadable", message: "暂时读不到本机会话凭证，请重试" } };
    }
    const headers = { "x-ai-watcher-settings": "1" };
    if (session) headers["x-ai-watcher-session"] = session.token;
    // 「测试连接」背后是一次真实模型请求：后端允许 45 秒，排队还会更久。
    // 超时按动作区分，否则页面会在模型成功返回前就报"离线"，用户重试一次等于再付一次钱。
    const timeout = msg.body?.action === "test" ? 50000 : 12000;
    const res = await request("/api/local-credentials", {
      method: "POST", headers, body: JSON.stringify(msg.body || {}),
    }, timeout);
    // 服务端说会话无效（过期或已撤销）时清掉本地凭证：否则界面会反复拿同一份失效凭证重试。
    if (res?.status === 401 && session) await chrome.storage.local.remove(SERVICE_SESSION_KEY).catch(() => {});
    return res;
  },
  // 配对成功后由设置页交来会话凭证：只白名单三项写入扩展存储，其余字段（含 Key）一律丢弃。
  async serviceSession(msg, sender) {
    if (!await settingsGrant(sender, msg.token)) return { ok: false, status: 403 };
    // {clear:true}：只清本地会话凭证（退出配对/会话失效），不碰已保存的 Key，也不接受随带的其它字段。
    if (msg.clear === true) {
      try {
        await chrome.storage.local.remove(SERVICE_SESSION_KEY);
      } catch {
        return { ok: false, status: 0, error: { code: "storage_error", message: "无法清除本地会话凭证" } };
      }
      return { ok: true, status: 200, data: { paired: false } };
    }
    const token = typeof msg.session?.token === "string" ? msg.session.token.trim() : "";
    if (!token) return { ok: false, status: 400, error: { code: "invalid_session", message: "缺少会话凭证" } };
    const expires = Number(msg.session?.expires_at);
    await chrome.storage.local.set({
      [SERVICE_SESSION_KEY]: { token, expires_at: Number.isFinite(expires) ? expires : null, userId: SERVICE_USER_ID },
    });
    return { ok: true, status: 200, data: { paired: true } };
  },
  diagnostics: () => request("/api/diagnostics"),
  async displaySettingsGet() {
    const res = await request("/api/display-settings");
    if (res.ok && Number.isInteger(res.data?.browse_reminder_minutes)) {
      await syncBrowseLimit(res.data.browse_reminder_minutes);
    }
    return res;
  },
  async displaySettingsSet(msg) {
    const body = {};
    for (const key of ["text_size", "font_scale", "orb_size", "theme", "browse_reminder_minutes"]) {
      if (msg && Object.hasOwn(msg, key) && msg[key] !== undefined) body[key] = msg[key];
    }
    const res = await request("/api/display-settings", { method: "POST", body: JSON.stringify(body) });
    if (res.ok && Number.isInteger(res.data?.browse_reminder_minutes)) {
      await syncBrowseLimit(res.data.browse_reminder_minutes);
    }
    return res;
  },
  careModeGet: () => request("/api/care-mode"),
  careModeSet: (msg) => request("/api/care-mode", {
    method: "POST",
    body: JSON.stringify({ care_mode: msg?.care_mode === true }),
  }),
  browseReminderTick: (msg, sender) => runBrowseTimerOp(async () => {
    const now = Date.now();
    const paused = await isPaused();
    const st = await readBrowseTimer();
    if (Number.isInteger(msg?.limit_minutes) && msg.limit_minutes >= 0 && msg.limit_minutes <= 240) {
      st.limitMinutes = msg.limit_minutes;
      if (st.limitMinutes === 0) {
        st.triggeredAt = null;
        st.acknowledgedUntil = 0;
      }
    }
    // 离开或失焦超过 5 分钟自动重置本次连续浏览时长
    if (st.lastActiveAt && now - st.lastActiveAt > BROWSE_BREAK_RESET_MS) {
      st.activeStartAt = null;
      st.accumulatedMs = 0;
      st.lastActiveAt = null;
      st.triggeredAt = null;
      st.acknowledgedUntil = 0;
    }
    if (paused) {
      await writeBrowseTimer(st);
      return { ok: true, status: 200, data: { ...formatBrowseReminder(st), active: false, paused: true } };
    }
    const senderIsBili = /^https?:\/\/(?:[^./]+\.)*bilibili\.com(?:\/|$)/i.test(sender?.url || "");
    const tabFocused = Boolean(senderIsBili && sender?.tab?.active !== false && msg?.visible === true && msg?.focused === true);
    const tabPlaying = Boolean(senderIsBili && (msg?.playing === true || sender?.tab?.audible === true));
    const anyAudible = tabPlaying || await hasAudibleBilibiliTab();
    const counting = tabFocused || anyAudible;
    if (counting) {
      if (st.lastActiveAt && now >= st.lastActiveAt && now - st.lastActiveAt <= BROWSE_BREAK_RESET_MS) {
        // 单次心跳最大累加不超过 60s，防止休眠唤醒跳变
        const delta = Math.min(60_000, now - st.lastActiveAt);
        st.accumulatedMs = (st.accumulatedMs || 0) + delta;
      } else if (!st.activeStartAt) {
        st.activeStartAt = now;
        st.accumulatedMs = 0;
        st.triggeredAt = null;
        st.acknowledgedUntil = 0;
      }
      st.lastActiveAt = now;
      if (st.limitMinutes > 0 && st.accumulatedMs >= st.limitMinutes * 60000 && st.accumulatedMs >= (st.acknowledgedUntil || 0)) {
        if (!st.triggeredAt) st.triggeredAt = now;
      }
    }
    await writeBrowseTimer(st);
    return { ok: true, status: 200, data: formatBrowseReminder(st) };
  }),
  browseReminderAck: () => runBrowseTimerOp(async () => {
    const st = await readBrowseTimer();
    const limitMs = Math.max(1, st.limitMinutes || 1) * 60000;
    st.acknowledgedUntil = (st.accumulatedMs || 0) + limitMs;
    st.triggeredAt = null;
    await writeBrowseTimer(st);
    return { ok: true, status: 200, data: formatBrowseReminder(st) };
  }),
  issue: (msg) => issueQueue(msg.body),
  export: () => request("/api/export"),
  reset: () => changeCaptureState(async () => {
    const res = await request("/api/reset", { method: "POST", body: JSON.stringify({ confirm: true }) });
    if (res.ok) await chrome.storage.local.set({ [PAUSE_KEY]: false });
    return res;
  }),
  // 内容核验（契约 §12）：浮层只读已存结论（peek，不触发模型），启动核验与反馈按页面地址定位
  verify: (msg) => request("/api/verify?peek=1&url=" + encodeURIComponent(msg.url || "")),
  verifySettingsGet: () => request("/api/verify/settings"),
  verifySettingsSet: (msg) => {
    const body = {};
    if (Object.hasOwn(msg || {}, "mode")) body.mode = msg.mode;
    if (Object.hasOwn(msg || {}, "muted_kinds")) body.muted_kinds = msg.muted_kinds;
    return request("/api/verify/settings", { method: "POST", body: JSON.stringify(body) });
  },
  perspectives: (msg) => request("/api/perspectives?url=" + encodeURIComponent(msg.url || "")),
  perspectivesSettings: (msg) => request("/api/perspectives/settings", { method: "POST", body: JSON.stringify({ auto_enabled: msg.auto_enabled }) }),
  perspectivesAuto: (msg) => request("/api/perspectives/auto", { method: "POST", body: JSON.stringify({ url: msg.url || "",
    foreground: msg.foreground === true, watched_s: msg.watched_s, role_id: msg.role_id, consumer_id: msg.consumer_id }) }),
  perspectivesStart: (msg) => request("/api/perspectives", { method: "POST", body: JSON.stringify({
    url: msg.url || "", scope: msg.scope === "experts" ? "experts" : "core", run_id: msg.run_id,
    role_ids: msg.role_ids, event_id: msg.event_id, claim_id: msg.claim_id, with_expert: msg.with_expert === true, force: msg.force === true, consumer_id: msg.consumer_id }) }),
  perspectivesCancel: (msg) => request("/api/perspectives/cancel", { method: "POST", body: JSON.stringify({ url: msg.url || "", run_id: msg.run_id, consumer_id: msg.consumer_id }) }),
  // 启动时若已有结论，服务端会先复核一遍（可能调模型），给更长的超时；超时也不影响服务端继续跑
  // override_gate：用户手动越过门控（VERIFY-SPEC §3.2）。只有手动触发才转发，自动轮次永远不带；
  // 服务端也会再判一次 trigger，两边都不放行自动越过。
  verifyStart: (msg) => {
    const body = { url: msg.url || "", force: msg.force === true, trigger: msg.trigger === "auto" ? "auto" : "manual" };
    if (body.trigger === "manual" && msg.override_gate === true) body.override_gate = true;
    if (body.trigger === "manual" && msg.retry_failed === true) body.retry_failed = true;
    // ended：仅自动轮次转发的视频播放结束收尾信号（设计 §E2）。
    if (body.trigger === "auto" && msg.ended === true) body.ended = true;
    return request("/api/verify", { method: "POST", body: JSON.stringify(body) }, 15000);
  },
  verifyCancel: (msg) => request("/api/verify/cancel", { method: "POST", body: JSON.stringify({ url: msg.url || "" }) }),
  sourceLink: (msg) => request("/api/verify/source-link", { method: "POST", body: JSON.stringify({ url: msg.url || "", source_url: msg.source_url || "" }) }, 9000),
  verifyFeedback: (msg) => request("/api/verify/feedback", {
    method: "POST",
    body: JSON.stringify({
      url: msg.url || "",
      claim_text: msg.claim_text || "",
      kind: msg.kind,
      ...(msg.upload === true ? { upload: true } : {}),
      ...(typeof msg.note === "string" && msg.note.trim() ? { note: msg.note.trim().slice(0, 300) } : {}),
    }),
  }, 12000),
  pause: (msg) => changeCaptureState(async () => {
    const paused = msg.paused === true;
    if (paused) await chrome.storage.local.set({ [PAUSE_KEY]: true });
    const res = await request("/api/pause", { method: "POST", body: JSON.stringify({ paused }) });
    if (res.ok && !paused) await chrome.storage.local.set({ [PAUSE_KEY]: false });
    if (!res.ok && paused) return { ...res, data: { paused: true } };
    return res;
  }),
  async state() {
    return { ok: true, status: 200, data: { paused: await isPaused() } };
  },
  // ---- mine 模块（我们新增）：独立前缀 /api/mine/*，服务端另开一个库，互不影响 ----
  mineIngest: (msg) => request("/api/mine/ingest", { method: "POST", body: JSON.stringify(msg.body || {}) }, 6000),
  // fresh=1：用户主动要一次新结论（打开面板 / 点刷新）。不带就允许服务端复用上一次结果。
  mineProfile: (msg) => request("/api/mine/profile" + (msg && msg.fresh ? "?fresh=1" : ""), {}, 9000),
  // 球专用：服务端只算判定，不等说话层；超时也要短，宁可这一轮不表态也不占用后台
  mineBall: (msg) => request("/api/mine/ball" + (msg && msg.bvid ? "?bvid=" + encodeURIComponent(msg.bvid) : ""), {}, 4000),
  mineStatus: () => request("/api/mine/status"),
  mineWalkthrough: (msg) => request("/api/mine/walkthrough", { method: "POST", body: JSON.stringify(msg.body || {}) }),
  mineAi: (msg) => request("/api/mine/ai", { method: "POST", body: JSON.stringify(msg.body || {}) }, 9000),
  mineReset: () => request("/api/mine/reset", { method: "POST", body: JSON.stringify({ confirm: true }) }),
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const handler = msg && routes[msg.type];
  if (!handler) {
    sendResponse({ ok: false, status: 0, error: { code: "unknown_message", message: "未知的消息类型" } });
    return false;
  }
  handler(msg, sender)
    .then((result) => {
      if (result.ok) {
        offlineWarned = false;
        if (msg.type !== "issue") issueQueue().catch(() => {});
      }
      sendResponse(result);
    })
    .catch((e) => sendResponse({ ok: false, status: 0, error: { code: "worker_error", message: String((e && e.message) || e) } }));
  return true;
});
