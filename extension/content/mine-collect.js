// 推荐流采集器：只做"这一页现在长什么样 + 我有没有在看"，不归类、不判断。
//
// 与主模块的关系：
//   · 基础字段复用 src/adapters/bilibili/extract.js（不维护第二份抽取规则）
//   · 额外只读两样他的抽取器没有的：发布时间文本、广告标记
//   · 会话身份复用 globalThis.__aiWatcher.getState()（sessionId/visitSeq/pageContext）
//   · 可见性计时复用 content/visibility.js（纯状态机，可单测）
//   · 暂停状态复用主模块的 chrome.storage.local["aiwatcher_paused"]
//
// 口径（counter/02 §3）：
//   impression = 达标可见累计 ≥300ms 且 最大可见比 ≥0.5
//   gazed      = impression ∧ 累计 ≥1000ms ∧ 前台 ∧ 指针在那张卡上
//
// 组员审查修复点：
//   P1-1 暂停期间不再采集/上报
//   P1-3 可见时长只在"连续达标"期间累加（见 visibility.js）
//   P2-1 只有收到成功响应后才把卡片元数据标记为已发送

(() => {
  if (window.top !== window) return; // 只在顶层文档采集
  const NS = (globalThis.__aiWatcherMine = globalThis.__aiWatcherMine || {});

  const SCAN_MS = 1500;
  const FLUSH_MS = 2000;
  const TICK_MS = 500;
  const CHECKPOINT_MS = 4000;
  const WATCH_MS = 1000;
  const MAX_BATCH = 200;
  const LEAVE_GAP_MS = 5000;
  const PAUSE_KEY = "aiwatcher_paused";

  const cfg = (NS.cfg = NS.cfg || {
    visibleRatioMin: 0.5,
    visibleMsMin: 300,
    gazeMsMin: 1000,
  });

  const V = globalThis.__mineVisibility;

  const state = {
    sessionId: null,
    visitSeq: 1,
    pageContext: "home",
    href: location.href,
    extractor: null,
    paused: false,
    lastInputAt: 0,
    pointer: null,
    pointerOnCard: false,
    anyHover: false,
    items: new Map(), // bvid -> 元数据（发送成功前一直保留，便于重发）
    events: [],
    sentItems: new Set(),
    observations: new Map(), // bvid -> { el, v, lastRatio, hovered, entryIndex, lastLeftAt, rank }
    opened: new Set(),
    play: null,
    timers: [],
  };

  const now = () => Date.now();
  const log = (...args) => {
    try {
      console.warn("[mine]", ...args);
    } catch {
      /* 忽略 */
    }
  };

  // ---------- 暂停状态（P1-1） ----------

  function applyPause(paused) {
    const next = paused === true;
    if (next === state.paused) return;
    state.paused = next;
    if (next) {
      // 暂停时把"正在计时"的卡片结账掉，避免恢复后把暂停这段时间算进停留时长
      const ts = now();
      for (const [bvid, obs] of state.observations) settle(bvid, ts, obs);
      state.events.length = 0;
      state.play = null;
    }
  }

  async function refreshPause() {
    try {
      const got = await chrome.storage.local.get(PAUSE_KEY);
      applyPause(got && got[PAUSE_KEY] === true);
    } catch {
      /* storage 不可用时按未暂停处理 */
    }
  }

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes[PAUSE_KEY]) applyPause(changes[PAUSE_KEY].newValue === true);
    });
  } catch {
    /* 没有 onChanged 就靠轮询 */
  }

  // ---------- DOM 读取（只读，不点击） ----------

  function text(el) {
    return el ? String(el.textContent || "").replace(/\s+/g, " ").trim() : "";
  }
  function attr(el, name) {
    try {
      return el ? String(el.getAttribute(name) || "") : "";
    } catch {
      return "";
    }
  }
  function bvidOf(url) {
    const m = String(url || "").match(/(BV[0-9A-Za-z]{10,})/);
    return m ? m[1] : "";
  }
  function normalizeUrl(url) {
    const raw = String(url || "");
    if (!raw) return "";
    try {
      const u = new URL(raw, location.origin);
      const m = u.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/);
      if (m) return "https://www.bilibili.com/video/" + m[1] + "/";
      return u.origin + u.pathname;
    } catch {
      return raw;
    }
  }
  function parseCount(raw) {
    const s = String(raw || "").trim();
    if (!s) return null;
    const m = s.match(/^([\d.]+)\s*(万|亿)?/);
    if (!m) return null;
    const n = Number(m[1]);
    if (!Number.isFinite(n)) return null;
    if (m[2] === "万") return Math.round(n * 10000);
    if (m[2] === "亿") return Math.round(n * 100000000);
    return Math.round(n);
  }
  function isAdCard(el) {
    if (!el) return false;
    try {
      if (el.className && /\bis-ad\b|\bis_ad\b/.test(String(el.className))) return true;
      if (el.querySelector && el.querySelector('a[href*="cm.bilibili.com"]')) return true;
      if (el.querySelector && el.querySelector('[class*="info--ad"]')) return true;
      return false;
    } catch {
      return false;
    }
  }
  function extrasOf(el) {
    const dateEl = el.querySelector ? el.querySelector(".bili-video-card__info--date") : null;
    const raw = text(dateEl).replace(/^[·\s]+/, "");
    return { pubdate_raw: raw || null, is_ad: isAdCard(el) };
  }

  /** 用他的抽取器取基础字段，再用 URL 关联回元素（避免维护第二份规则）。 */
  function readCards() {
    const mod = state.extractor;
    if (!mod) return [];
    let base = [];
    try {
      if (state.pageContext === "search" && typeof mod.extractSearch === "function") base = mod.extractSearch(document) || [];
      else if (typeof mod.extractHomeFeed === "function") base = mod.extractHomeFeed(document) || [];
    } catch {
      base = [];
    }
    const byUrl = new Map();
    for (const card of base) {
      const url = normalizeUrl(card.url);
      if (url) byUrl.set(url, card);
    }

    const out = [];
    const seen = new Set();
    const nodes = document.querySelectorAll(".bili-video-card, .video-page-card-small, .feed-card");
    let index = 0;
    for (const el of nodes) {
      const link = el.querySelector && el.querySelector('a[href*="/video/"]');
      const url = normalizeUrl(attr(link, "href"));
      const bvid = bvidOf(url);
      if (!bvid || seen.has(bvid)) continue;
      seen.add(bvid);
      const card = byUrl.get(url) || {};
      const extras = extrasOf(el);
      const upLink = el.querySelector && el.querySelector('a[href*="space.bilibili.com"]');
      const midMatch = attr(upLink, "href").match(/space\.bilibili\.com\/(\d+)/);
      const stats = [];
      try {
        for (const item of el.querySelectorAll(".bili-video-card__stats--text")) stats.push(text(item));
      } catch {
        /* 忽略 */
      }
      out.push({
        el,
        index: index++,
        item: {
          bvid,
          url,
          title: card.title || text(el.querySelector(".bili-video-card__info--tit")) || attr(link, "title") || null,
          up_mid: midMatch ? midMatch[1] : null,
          up_name: card.author || text(el.querySelector(".bili-video-card__info--author")) || null,
          duration_s: typeof card.duration_s === "number" ? card.duration_s : null,
          view_count: parseCount(stats[0]),
          danmaku_count: parseCount(stats[1]),
          pubdate_raw: extras.pubdate_raw,
          is_ad: extras.is_ad,
        },
      });
    }
    return out;
  }

  // ---------- 可见性与注视 ----------

  function pointerOnCard(el) {
    if (!el || !state.pointer) return false;
    try {
      const hit = document.elementFromPoint(state.pointer.x, state.pointer.y);
      return !!(hit && (hit === el || el.contains(hit)));
    } catch {
      return false;
    }
  }

  /** 注视 = 累计达标够久 ∧ 前台 ∧ 指针落在这张卡上（无指针信息时不算，避免整屏都算"看了"）。 */
  function isGazed(obs, focused) {
    if (!focused || !V) return false;
    if (!V.gazed(obs.v, { gazeMsMin: cfg.gazeMsMin })) return false;
    if (obs.hovered) return true;
    if (state.pointerOnCard) return pointerOnCard(obs.el);
    return false;
  }

  /** 结账：够格就产生一条曝光事件，然后重置计时（下一段重新开始）。 */
  function settle(bvid, ts, obs) {
    const focused = typeof document.hasFocus === "function" ? document.hasFocus() : true;
    if (V && V.qualifies(obs.v, { visibleMsMin: cfg.visibleMsMin, ratioMin: cfg.visibleRatioMin })) {
      state.events.push({
        kind: "impression",
        bvid,
        at: obs.v.enteredAt ?? ts,
        visible_ms: Math.round(obs.v.visibleMs),
        visible_ratio: Number(obs.v.ratioMax.toFixed(2)),
        gazed: !!isGazed(obs, focused),
        focused: !!focused,
        rank: obs.rank,
        entry_index: obs.entryIndex,
      });
    }
    obs.v = V ? V.createState() : null;
    obs.lastRatio = 0;
    obs.hovered = false;
    obs.lastLeftAt = ts;
  }

  const observer = new IntersectionObserver(
    (entries) => {
      if (state.paused || !V) return;
      const ts = now();
      for (const entry of entries) {
        const el = entry.target;
        const bvid = el.__mineBvid;
        if (!bvid) continue;
        const obs = state.observations.get(bvid);
        if (!obs) continue;
        const ratio = entry.isIntersecting ? entry.intersectionRatio : 0;
        obs.lastRatio = ratio;

        // 离开超过 5 秒又回来 = 新的一次曝光（entry_index +1）
        if (ratio >= cfg.visibleRatioMin && obs.v.enteredAt == null && obs.lastLeftAt && ts - obs.lastLeftAt > LEAVE_GAP_MS) {
          obs.entryIndex += 1;
        }
        V.tick(obs.v, { ts, ratio, threshold: cfg.visibleRatioMin });

        if (!entry.isIntersecting) settle(bvid, ts, obs);
      }
    },
    { threshold: [0, 0.5, 0.75, 1] },
  );

  /** 定时采样：卡片一直挂在视口里时，也要把达标时长累加进去。 */
  function tickVisible() {
    if (state.paused || !V) return;
    const ts = now();
    for (const obs of state.observations.values()) {
      if (obs.lastRatio > 0) V.tick(obs.v, { ts, ratio: obs.lastRatio, threshold: cfg.visibleRatioMin });
    }
  }

  /** 定期把"仍在视口里"的曝光结算一次（服务端对同一曝光取最大停留，不会重复计数）。 */
  function checkpoint() {
    if (state.paused || !V) return;
    const ts = now();
    const focused = typeof document.hasFocus === "function" ? document.hasFocus() : true;
    for (const [bvid, obs] of state.observations) {
      if (!V.qualifies(obs.v, { visibleMsMin: cfg.visibleMsMin, ratioMin: cfg.visibleRatioMin })) continue;
      state.events.push({
        kind: "impression",
        bvid,
        at: obs.v.enteredAt ?? ts,
        visible_ms: Math.round(obs.v.visibleMs),
        visible_ratio: Number(obs.v.ratioMax.toFixed(2)),
        gazed: !!isGazed(obs, focused),
        focused: !!focused,
        rank: obs.rank,
        entry_index: obs.entryIndex,
      });
    }
  }

  // ---------- 会话身份与页面上下文 ----------

  function syncSession() {
    const api = globalThis.__aiWatcher;
    if (!api || typeof api.getState !== "function") return;
    try {
      const st = api.getState();
      if (!st) return;
      if (st.sessionId && st.sessionId !== state.sessionId) state.sessionId = st.sessionId;
      if (Number.isInteger(st.visitSeq)) state.visitSeq = st.visitSeq;
      if (st.pageContext) state.pageContext = st.pageContext;
    } catch {
      /* 主模块还没就绪 */
    }
  }
  function ensureSession() {
    if (state.sessionId) return state.sessionId;
    state.sessionId = "mine-" + now() + "-" + Math.random().toString(16).slice(2, 8);
    return state.sessionId;
  }
  function updateContext() {
    const host = location.hostname;
    if (host === "search.bilibili.com") state.pageContext = "search";
    else if (/^\/video\/|^\/bangumi\/play\//.test(location.pathname)) state.pageContext = "video_related";
    else state.pageContext = "home";
  }

  // ---------- 扫描 ----------

  function scan() {
    if (state.paused) return;
    if (!state.extractor || !V) return;
    syncSession();
    updateContext();
    if (location.href !== state.href) {
      state.href = location.href;
      for (const obs of state.observations.values()) {
        try {
          observer.unobserve(obs.el);
        } catch {
          /* 忽略 */
        }
      }
      state.observations.clear();
      state.play = null;
    }
    for (const entry of readCards()) {
      const { el, item, index } = entry;
      if (!item.bvid || state.observations.has(item.bvid)) continue;
      state.items.set(item.bvid, item);
      state.observations.set(item.bvid, {
        el,
        v: V.createState(),
        lastRatio: 0,
        hovered: false,
        entryIndex: 0,
        lastLeftAt: 0,
        rank: index + 1,
      });
      el.__mineBvid = item.bvid;
      try {
        observer.observe(el);
      } catch {
        /* 不可观测 */
      }
    }
  }

  // ---------- 播放与打开 ----------

  function activeVideo() {
    let best = null;
    let bestScore = -1;
    for (const v of document.querySelectorAll("video")) {
      if (!v || !(v.currentTime > 0)) continue;
      const area = (v.clientWidth || 0) * (v.clientHeight || 0);
      const score = (v.paused ? 0 : 1e9) + area;
      if (score > bestScore) {
        best = v;
        bestScore = score;
      }
    }
    return best;
  }

  function tickPlay() {
    if (state.paused) return;
    const bvid = bvidOf(location.href);
    if (!bvid) {
      state.play = null;
      return;
    }
    const video = activeVideo();
    if (!video) return;
    const ts = now();
    const t = video.currentTime;
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
    const p = state.play;
    if (!p || p.bvid !== bvid) {
      state.play = { bvid, lastT: t, lastAt: ts, seconds: 0, duration: dur };
      return;
    }
    const dt = Math.max(0, (ts - p.lastAt) / 1000);
    const dT = t - p.lastT;
    const playing = dT > 0 && dT <= Math.max(3, dt * 3);
    p.lastT = t;
    p.lastAt = ts;
    if (dur) p.duration = dur;
    if (playing) p.seconds += dT;
    if (p.seconds < 5) return;
    state.events.push({
      kind: "play",
      bvid,
      at: ts,
      play_seconds: Math.round(Math.min(p.seconds, p.duration || p.seconds)),
      progress_ratio: p.duration ? Math.min(1, p.seconds / p.duration) : null,
    });
  }

  function detectOpen() {
    if (state.paused) return;
    if (!/\/video\//.test(location.pathname)) return;
    const bvid = bvidOf(location.href);
    if (!bvid || state.opened.has(bvid)) return;
    state.opened.add(bvid);
    state.events.push({ kind: "open", bvid, at: now() });
  }

  function detectSearch() {
    if (state.paused) return;
    if (location.hostname !== "search.bilibili.com") return;
    try {
      const kw = new URL(location.href).searchParams.get("keyword");
      if (!kw) return;
      const key = "search:" + kw;
      if (state.opened.has(key)) return;
      state.opened.add(key);
      state.events.push({ kind: "search", keyword: kw.trim().slice(0, 60), at: now() });
    } catch {
      /* 忽略 */
    }
  }

  // ---------- 上报（P2-1：成功后才标记元数据已发送） ----------

  async function flush() {
    if (state.paused || !state.extractor) return;
    const pendItems = [];
    for (const [bvid, item] of state.items) {
      if (state.sentItems.has(bvid)) continue;
      pendItems.push(item);
      if (pendItems.length >= 100) break;
    }
    const events = state.events.splice(0, MAX_BATCH);
    if (pendItems.length === 0 && events.length === 0) return;

    const body = {
      session_id: ensureSession(),
      page_context: state.pageContext,
      url: location.href,
      observed_at: now(),
      items: pendItems,
      events,
    };

    let ok = false;
    try {
      const res = await chrome.runtime.sendMessage({ type: "mineIngest", body });
      ok = !!(res && res.ok);
      // 服务端处于暂停态：视为送达，丢弃这批，不重试
      if (res && res.data && res.data.paused === true) ok = true;
    } catch {
      ok = false;
    }

    if (ok) {
      for (const item of pendItems) state.sentItems.add(item.bvid);
    } else {
      state.events.unshift(...events.slice(0, MAX_BATCH));
    }
  }

  // ---------- 输入与悬停 ----------

  function markInput() {
    state.lastInputAt = now();
  }

  function markHover(event) {
    markInput();
    if (typeof event.clientX === "number" && typeof event.clientY === "number") {
      state.pointer = { x: event.clientX, y: event.clientY };
    }
    const target = event && event.target;
    if (!target || typeof target.closest !== "function") return;
    const card = target.closest(".bili-video-card, .video-page-card-small, .feed-card");
    if (!card || !card.__mineBvid) {
      state.pointerOnCard = false;
      return;
    }
    const obs = state.observations.get(card.__mineBvid);
    state.pointerOnCard = true;
    state.anyHover = true;
    if (!obs) return;
    obs.hovered = true;
  }

  // ---------- 启动 ----------

  function boot() {
    syncSession();
    updateContext();
    refreshPause();

    import(chrome.runtime.getURL("extract.js"))
      .then((mod) => {
        state.extractor = mod;
        scan();
      })
      .catch((e) => log("抽取模块加载失败", e && e.message));

    for (const evt of ["mousemove", "wheel", "keydown", "scroll", "touchstart"]) {
      window.addEventListener(evt, markInput, { passive: true });
    }
    window.addEventListener("mousemove", markHover, { passive: true });
    window.addEventListener("mouseover", markHover, { passive: true });

    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        const ts = now();
        for (const [bvid, obs] of state.observations) settle(bvid, ts, obs);
        flush().catch(() => {});
      }
    });

    state.timers.push(setInterval(scan, SCAN_MS));
    state.timers.push(setInterval(tickVisible, TICK_MS));
    state.timers.push(setInterval(checkpoint, CHECKPOINT_MS));
    state.timers.push(setInterval(tickPlay, WATCH_MS));
    state.timers.push(setInterval(detectOpen, 800));
    state.timers.push(setInterval(detectSearch, 1500));
    state.timers.push(setInterval(refreshPause, 3000));
    state.timers.push(
      setInterval(() => {
        flush().catch(() => {});
      }, FLUSH_MS),
    );
  }

  // 仅测试用：让单测能绕过动态 import 直接注入抽取器（生产路径不会调用）
  NS.__testSetExtractor = (mod) => {
    state.extractor = mod;
  };

  NS.collector = {
    getState: () => ({
      sessionId: state.sessionId,
      pageContext: state.pageContext,
      paused: state.paused,
      items: state.items.size,
      observations: state.observations.size,
      pending: state.events.length,
      sent: state.sentItems.size,
    }),
    flush: () => flush(),
    scan: () => scan(),
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();
