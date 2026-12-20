// 推荐流采集器：只做"这一页现在长什么样 + 我有没有在看"，不归类、不判断。
//
// 与主模块的关系：
//   · 基础字段复用 src/adapters/bilibili/extract.js（不维护第二份抽取规则）
//   · 额外只读两样他的抽取器没有的：发布时间文本、广告标记
//   · 会话身份复用 globalThis.__aiWatcher.getState() 的 sessionId，访问序号由本采集器管理
//   · 可见性计时复用 content/stream-analysis-visibility.js（纯状态机，可单测）
//   · 暂停状态复用主模块的 chrome.storage.local["aiwatcher_paused"]
//
// 口径（counter/02 §3）：
//   impression = 连续达标可见 ≥300ms 且 最大可见比 ≥0.5
//   gazed      = impression ∧ 连续达标 ≥1000ms ∧ 前台 ∧ 指针在那张卡上
//
// 组员审查修复点：
//   P1-1 暂停期间不再采集/上报
//   P1-3 可见时长只在"连续达标"期间累加（见 visibility.js）
//   P2-1 只有收到成功响应后才把卡片元数据标记为已发送

(() => {
  if (window.top !== window) return; // 只在顶层文档采集
  const NS = (globalThis.__aiWatcherStreamAnalysis = globalThis.__aiWatcherStreamAnalysis || {});

  const SCAN_MS = 1500;
  const FLUSH_MS = 2000;
  const TICK_MS = 500;
  const MAX_ITEMS = 200;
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

  const V = globalThis.__streamAnalysisVisibility;

  const state = {
    sessionId: null,
    visitSeq: 1,
    pageContext: "home",
    href: location.href,
    extractor: null,
    paused: false,
    pauseEpoch: 0,
    flushing: false,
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
  const visibilityNow = () => globalThis.performance ? performance.timeOrigin + performance.now() : now();
  const log = (...args) => {
    try {
      console.warn("[ai-watcher]", ...args);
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
      state.pauseEpoch += 1;
      stopObserving(false);
      state.events.length = 0;
      state.play = null;
    } else if (!document.hidden) {
      resumeObserving();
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

  /** 注视 = 连续达标够久 ∧ 前台 ∧ 指针落在这张卡上（无指针信息时不算，避免整屏都算"看了"）。 */
  function isGazed(obs, focused) {
    if (!focused || !V) return false;
    if (!V.gazed(obs.v, { gazeMsMin: cfg.gazeMsMin })) return false;
    if (obs.hovered) return true;
    if (state.pointerOnCard) return pointerOnCard(obs.el);
    return false;
  }

  function queueEvent(event) {
    state.events.push({
      event, sessionId: ensureSession(), visitSeq: state.visitSeq,
      pageContext: state.pageContext, href: state.href,
    });
  }

  function recordImpression(bvid, ts, obs, focused) {
    if (!V.qualifies(obs.v, { visibleMsMin: cfg.visibleMsMin, ratioMin: cfg.visibleRatioMin })) return;
    queueEvent({
      kind: "impression",
      bvid,
      at: obs.v.enteredAt ?? ts,
      visible_ms: Math.round(obs.v.visibleMs),
      visible_ratio: Number(obs.v.ratioMax.toFixed(2)),
      gazed: !!isGazed(obs, focused),
      focused,
      rank: obs.rank,
      entry_index: obs.entryIndex,
    });
  }

  function settle(bvid, ts, obs, record = true) {
    if (record) recordImpression(bvid, ts, obs, document.hasFocus());
    obs.v = V.createState();
    obs.lastRatio = 0;
    obs.hovered = false;
    obs.lastLeftAt = ts;
  }

  function sampleIntersections(entries) {
    if (state.paused || document.hidden || !V || location.href !== state.href) return;
    for (const entry of entries) {
      const el = entry.target;
      const bvid = el.__streamAnalysisBvid;
      const obs = state.observations.get(bvid);
      if (!obs || obs.el !== el) continue;
      const ts = Number.isFinite(entry.time) ? performance.timeOrigin + entry.time : visibilityNow();
      const ratio = entry.isIntersecting ? entry.intersectionRatio : 0;
      obs.lastRatio = ratio;

      // 离开超过 5 秒又回来，记为新的曝光。
      if (ratio >= cfg.visibleRatioMin && obs.v.enteredAt == null && obs.lastLeftAt && ts - obs.lastLeftAt > LEAVE_GAP_MS) {
        obs.entryIndex += 1;
      }
      V.tick(obs.v, { ts, ratio, threshold: cfg.visibleRatioMin, transition: true });
      if (!entry.isIntersecting) settle(bvid, ts, obs);
    }
  }

  const observer = new IntersectionObserver(sampleIntersections, { threshold: [0, 0.5, 0.75, 1] });

  function stopObserving(record) {
    const ts = visibilityNow();
    observer.disconnect();
    observer.takeRecords();
    for (const [bvid, obs] of state.observations) settle(bvid, ts, obs, record);
    state.pointer = null;
    state.pointerOnCard = false;
  }

  function resumeObserving() {
    syncPage();
    for (const obs of state.observations.values()) observer.observe(obs.el);
    scan();
  }

  /** 定时采样：卡片一直挂在视口里时，也要把达标时长累加进去。 */
  function tickVisible() {
    if (state.paused || document.hidden || !V || location.href !== state.href) return;
    sampleIntersections(observer.takeRecords());
    const ts = visibilityNow();
    for (const obs of state.observations.values()) {
      if (obs.lastRatio > 0) V.tick(obs.v, { ts, ratio: obs.lastRatio, threshold: cfg.visibleRatioMin });
    }
  }

  /** 定期把"仍在视口里"的曝光结算一次（服务端对同一曝光取最大停留，不会重复计数）。 */
  function checkpoint() {
    if (state.paused || document.hidden || !V || location.href !== state.href) return;
    tickVisible();
    const ts = now();
    const focused = document.hasFocus();
    for (const [bvid, obs] of state.observations) recordImpression(bvid, ts, obs, focused);
  }

  // ---------- 会话身份与页面上下文 ----------

  function syncSession() {
    const sessionId = globalThis.__aiWatcher?.getState?.()?.sessionId;
    if (sessionId) state.sessionId = sessionId;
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

  function syncPage() {
    if (location.href === state.href) return;
    // 先用上一页身份收尾，再开始新访问。已入队的记录继续保留原上下文。
    stopObserving(true);
    state.observations.clear();
    state.play = null;
    state.href = location.href;
    state.visitSeq += 1;
    syncSession();
    updateContext();
  }

  function scan() {
    if (state.paused || document.hidden || !state.extractor || !V) return;
    syncPage();
    if (!state.sessionId) syncSession();
    for (const entry of readCards()) {
      const { el, item, index } = entry;
      if (!item.bvid) continue;
      const existing = state.observations.get(item.bvid);
      if (existing) {
        if (existing.el && existing.el.isConnected === false && el !== existing.el) {
          existing.el = el;
          existing.rank = index + 1;
          el.__streamAnalysisBvid = item.bvid;
          try { observer.observe(el); } catch { /* 不可观测 */ }
        }
        continue;
      }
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
      el.__streamAnalysisBvid = item.bvid;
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
    if (state.paused || document.hidden) return;
    syncPage();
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
    if (!playing || p.seconds < 5) return;
    queueEvent({
      kind: "play",
      bvid,
      at: ts,
      play_seconds: Math.round(Math.min(p.seconds, p.duration || p.seconds)),
      progress_ratio: p.duration ? Math.min(1, p.seconds / p.duration) : null,
    });
  }

  /**
   * 视频页自己的元信息：页面上的这个视频不一定在推荐卡里出现过（收藏/搜索/外链直接打开），
   * 没有它账本里就没有 cat_l1，球的条目级前瞻只能 abstain。这里用同一个抽取器取标题/UP/时长，
   * 分类仍走服务端（标题推断 / 权重表），扩展不自己判类目。
   */
  function queuePageItem(bvid) {
    const mod = state.extractor;
    if (!mod || typeof mod.extractVideoPage !== "function") return;
    if (!bvid) return;
    const known = state.items.get(bvid);
    if (known && known.title) return; // 卡片那条已经在，别用更薄的页面信息覆盖它
    let info = null;
    try {
      info = mod.extractVideoPage(document);
    } catch {
      return;
    }
    if (!info || !info.title) return;
    state.items.set(bvid, {
      bvid,
      url: "https://www.bilibili.com/video/" + bvid + "/",
      title: info.title,
      up_name: info.author || null,
      up_mid: info.author_id != null ? String(info.author_id) : null,
      duration_s: typeof info.duration_s === "number" ? info.duration_s : null,
      view_count: typeof info.view_count === "number" ? info.view_count : null,
      danmaku_count: typeof info.danmaku_count === "number" ? info.danmaku_count : null,
    });
  }

  function detectOpen() {
    if (state.paused || document.hidden) return;
    syncPage();
    if (!/\/video\//.test(location.pathname)) return;
    const bvid = bvidOf(location.href);
    if (!bvid) return;
    // 标题有时比地址栏晚渲染：没有元信息就下一拍再试，别让这条永远缺类目。
    if (!state.items.get(bvid)?.title) queuePageItem(bvid);
    if (state.opened.has(bvid)) return;
    state.opened.add(bvid);
    queueEvent({ kind: "open", bvid, at: now() });
  }

  function detectSearch() {
    if (state.paused || document.hidden) return;
    syncPage();
    if (location.hostname !== "search.bilibili.com") return;
    try {
      const kw = new URL(location.href).searchParams.get("keyword");
      if (!kw) return;
      const key = "search:" + kw;
      if (state.opened.has(key)) return;
      state.opened.add(key);
      queueEvent({ kind: "search", keyword: kw.trim().slice(0, 60), at: now() });
    } catch {
      /* 忽略 */
    }
  }

  // ---------- 上报（P2-1：成功后才标记元数据已发送） ----------

  async function flush() {
    if (state.paused || state.flushing || !state.extractor) return;
    const first = state.events[0];
    let count = 0;
    while (count < MAX_BATCH && count < state.events.length) {
      const row = state.events[count];
      if (row.visitSeq !== first.visitSeq || row.sessionId !== first.sessionId) break;
      count += 1;
    }
    const batch = state.events.splice(0, count);
    const events = batch.map((row) => row.event);
    const items = new Map();
    for (const { bvid } of events) {
      if (state.items.has(bvid) && !state.sentItems.has(bvid)) items.set(bvid, state.items.get(bvid));
    }
    for (const [bvid, item] of state.items) {
      if (items.size >= MAX_ITEMS) break;
      if (!state.sentItems.has(bvid)) items.set(bvid, item);
    }
    if (items.size === 0 && events.length === 0) return;

    const body = {
      session_id: first?.sessionId ?? ensureSession(),
      page_context: first?.pageContext ?? state.pageContext,
      visit_seq: first?.visitSeq ?? state.visitSeq,
      url: first?.href ?? state.href,
      observed_at: now(),
      items: [...items.values()],
      events,
    };

    const pauseEpoch = state.pauseEpoch;
    state.flushing = true;
    try {
      const res = await chrome.runtime.sendMessage({ type: "mineIngest", body });
      if (res?.data?.paused === true) return;
      if (res?.ok) {
        for (const bvid of items.keys()) state.sentItems.add(bvid);
        return;
      }
    } catch {
      // 连接恢复后原样重试。
    } finally {
      state.flushing = false;
    }
    if (pauseEpoch === state.pauseEpoch) state.events.unshift(...batch);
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
    let card = target.closest(".bili-video-card, .video-page-card-small, .feed-card");
    while (card && !card.__streamAnalysisBvid && card.parentElement && typeof card.parentElement.closest === "function") {
      card = card.parentElement.closest(".bili-video-card, .video-page-card-small, .feed-card");
    }
    if (!card || !card.__streamAnalysisBvid) {
      state.pointerOnCard = false;
      return;
    }
    const obs = state.observations.get(card.__streamAnalysisBvid);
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
        stopObserving(!state.paused);
        state.play = null;
        flush().catch(() => {});
      } else if (!state.paused) {
        resumeObserving();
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
