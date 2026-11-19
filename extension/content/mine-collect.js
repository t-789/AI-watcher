// mine 采集器：只做"这一页现在长什么样 + 我有没有在看"，不归类、不判断。
//
// 与主模块的关系：
//   · 基础字段复用 src/adapters/bilibili/extract.js（不维护第二份抽取规则）
//   · 额外只读两样他的抽取器没有的：发布时间文本、广告标记
//   · 会话身份复用 globalThis.__aiWatcher.getState()（sessionId/visitSeq/pageContext），
//     这样两边的数据能用 session_id 直接对上
//   · 与 capture.js 并行运行（他有 1.5s 轮询，我们走 IntersectionObserver 事件驱动）
//
// 关键口径（counter/02 §3）：
//   impression = 可见面积 ≥50% ∧ 连续可见 ≥300ms
//   gazed      = impression ∧ 连续可见 ≥1000ms ∧ 前台 ∧ 可见期间有输入事件
//   两者分开算，否则"平台给了什么"和"你看了什么"会变成同一张图。

(() => {
  if (window.top !== window) return; // 只在顶层文档采集
  const NS = (globalThis.__aiWatcherMine = globalThis.__aiWatcherMine || {});

  const SCAN_MS = 1500;
  const FLUSH_MS = 2000;
  const WATCH_MS = 1000;
  const MAX_BATCH = 200;
  const LEAVE_GAP_MS = 5000;

  // 门槛从配置来（拉不到就用 counter/02 的默认值，但绝不"凭感觉"）
  const cfg = (NS.cfg = NS.cfg || {
    visibleRatioMin: 0.5,
    visibleMsMin: 300,
    gazeMsMin: 1000,
    leaveGapMs: LEAVE_GAP_MS,
  });

  const state = {
    sessionId: null,
    visitSeq: 1,
    pageContext: "home",
    href: location.href,
    extractor: null,
    extractFailed: false,
    lastInputAt: 0,
    anyHover: false,
    anyInput: false,
    pointer: null,
    pointerOnCard: false,
    items: new Map(), // bvid -> item payload（本页见过就发一次）
    events: [],
    sentItems: new Set(),
    observations: new Map(), // bvid -> { el, enteredAt, visibleMs, ratioMax, inputWhileVisible, entryIndex, lastLeftAt }
    play: null, // { bvid, lastT, lastAt, seconds, progress }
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

  // ---------- 与主模块共享会话身份 ----------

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

  /** 从 URL 里取 bvid；取不到返回 ""。 */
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

  function isAdCard(el) {
    if (!el) return false;
    try {
      if (el.className && /\bis-ad\b|\bis_ad\b/.test(String(el.className))) return true;
      if (el.querySelector && el.querySelector('a[href*="cm.bilibili.com"]')) return true;
      if (el.querySelector && el.querySelector('[class*="info--ad"]')) return true;
      const badge = el.querySelector && el.querySelector('[class*="ad-tag"], [class*="adBadge"]');
      if (badge) return true;
      return false;
    } catch {
      return false;
    }
  }

  /** 补充字段：他的抽取器没有发布时间与广告标记。 */
  function extrasOf(el) {
    const dateEl = el.querySelector ? el.querySelector(".bili-video-card__info--date") : null;
    const raw = text(dateEl).replace(/^[·\s]+/, "");
    return {
      pubdate_raw: raw || null,
      is_ad: isAdCard(el) ? true : false,
    };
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

    // 元素顺序即卡片顺序；用 URL 反查基础字段
    const out = [];
    const seen = new Set();
    const nodes = document.querySelectorAll(".bili-video-card, .bili-video-card__wrap, .video-page-card-small, .feed-card");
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
          title: card.title || text(el.querySelector && el.querySelector(".bili-video-card__info--tit")) || attr(link, "title") || null,
          up_mid: midMatch ? midMatch[1] : null,
          up_name: card.author || text(el.querySelector && el.querySelector(".bili-video-card__info--author")) || null,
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

  /** "9.3万" / "1.2亿" / "816" → 数字；认不出返回 null。 */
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

  // ---------- 可见性观测 ----------

  const observer = new IntersectionObserver(
    (entries) => {
      const ts = now();
      for (const entry of entries) {
        const el = entry.target;
        const bvid = el.__mineBvid;
        if (!bvid) continue;
        const obs = state.observations.get(bvid);
        if (!obs) continue;
        if (entry.isIntersecting && entry.intersectionRatio >= cfg.visibleRatioMin) {
          if (!obs.enteredAt) obs.enteredAt = ts;
          obs.ratioMax = Math.max(obs.ratioMax, entry.intersectionRatio);
        } else if (entry.isIntersecting) {
          // 部分可见但不够：不算曝光，但也不立刻结束（滚回来看得见一点）
          obs.ratioMax = Math.max(obs.ratioMax, entry.intersectionRatio);
        } else if (obs.enteredAt) {
          // 完全离开视口 → 结账
          closeObservation(bvid, ts, obs);
        }
      }
    },
    { threshold: [0, 0.5, 0.75, 1] },
  );

  // 注视判定：桌面端能拿到的"注意力"证据其实只有"鼠标在哪张卡上"。
  //   有鼠标行为时：只有被悬停过的卡才算注视（网格一屏 6–9 张，不分就全成了"看了"）；
  //   完全没鼠标时（键盘/自动化）：退化成"前台且连续可见 ≥3 倍门槛"，否则会一律算出 0%。
  function isGazed(obs, visibleMs, focused) {
    if (!focused || visibleMs < cfg.gazeMsMin) return false;
    // 有指针时：**指针下面那张卡**才算被看（网格一屏 6–9 张，不分就全成了"看了"）。
    // 指针不在任何卡上（比如停侧边栏）时，退化成"长时间可见"这一粗判据，
    // 否则会出现"明明在看却算出 0%"的坏结果。
    if (state.pointerOnCard) return pointerOnCard(obs.el);
    return visibleMs >= cfg.gazeMsMin * 3;
  }

  /** 指针此刻是不是落在这张卡上（用坐标实时算，不依赖 mousemove 事件频率）。 */
  function pointerOnCard(el) {
    if (!el || !state.pointer) return false;
    try {
      const hit = document.elementFromPoint(state.pointer.x, state.pointer.y);
      return !!(hit && (hit === el || el.contains(hit)));
    } catch {
      return false;
    }
  }

  function closeObservation(bvid, ts, obs) {
    const visibleMs = Math.max(0, ts - (obs.enteredAt || ts));
    const lastLeftAt = obs.lastLeftAt || 0;
    if (visibleMs >= cfg.visibleMsMin && obs.ratioMax >= cfg.visibleRatioMin) {
      // 5 秒内离开又回来 = 同一次曝光；超过则 entry_index +1
      if (lastLeftAt && ts - lastLeftAt > cfg.leaveGapMs) obs.entryIndex += 1;
      const focused = typeof document.hasFocus === "function" ? document.hasFocus() : true;
      const gazed = isGazed(obs, visibleMs, focused);
      state.events.push({
        kind: "impression",
        bvid,
        at: obs.enteredAt,
        visible_ms: Math.round(visibleMs),
        visible_ratio: Number(obs.ratioMax.toFixed(2)),
        gazed: !!gazed,
        focused: !!focused,
        rank: obs.rank,
        entry_index: obs.entryIndex,
      });
    }
    obs.enteredAt = null;
    obs.visibleMs = 0;
    obs.ratioMax = 0;
    obs.inputWhileVisible = false;
    obs.lastLeftAt = ts;
  }

  // 仍在视口里的卡片也要定期结算：否则用户不滚动时，屏幕上的内容永远不上报。
  // 服务端对同一条曝光做 upsert（可见时长取最大值），所以重复上报不会重复计数。
  function checkpoint() {
    const ts = now();
    const focused = typeof document.hasFocus === "function" ? document.hasFocus() : true;
    for (const [bvid, obs] of state.observations) {
      if (!obs.enteredAt) continue;
      const visibleMs = ts - obs.enteredAt;
      if (visibleMs < cfg.visibleMsMin) continue;
      const gazed = isGazed(obs, visibleMs, focused);
      state.events.push({
        kind: "impression",
        bvid,
        at: obs.enteredAt,
        visible_ms: Math.round(visibleMs),
        visible_ratio: Number(obs.ratioMax.toFixed(2)),
        gazed: !!gazed,
        focused: !!focused,
        rank: obs.rank,
        entry_index: obs.entryIndex,
      });
    }
  }

  function scan() {
    if (!state.extractor) return;
    syncSession();
    if (location.href !== state.href) {
      state.href = location.href;
      state.observations.clear();
      state.play = null;
      observer.disconnect();
      syncSession();
    }
    const cards = readCards();
    for (const { el, item, index } of cards) {
      if (!el || !item.bvid) continue;
      if (!state.items.has(item.bvid)) {
        state.items.set(item.bvid, item);
        state.observations.set(item.bvid, {
          el,
          enteredAt: null,
          visibleMs: 0,
          hovered: false,
          ratioMax: 0,
          inputWhileVisible: false,
          entryIndex: 0,
          lastLeftAt: 0,
          rank: index + 1,
        });
        el.__mineBvid = item.bvid;
        try {
          observer.observe(el);
        } catch {
          /* 元素不可观测 */
        }
      }
    }
    updateContext();
  }

  /** 页面上下文用于区分"首页推荐 / 搜索结果 / 视频页相关"。 */
  function updateContext() {
    const host = location.hostname;
    if (host === "search.bilibili.com") state.pageContext = "search";
    else if (/^\/video\/|^\/bangumi\/play\//.test(location.pathname)) state.pageContext = "video_related";
    else state.pageContext = "home";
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
    let p = state.play;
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

  const opened = new Set();
  function detectOpen() {
    const bvid = bvidOf(location.href);
    if (!bvid) return;
    // 同一会话里同一个 bvid 只记一次"打开"
    if (opened.has(bvid)) return;
    // 只有真的在视频页（已经在播或页面标题就是这条）才记，避免把"相关推荐里出现"误当打开
    if (!/\/video\//.test(location.pathname)) return;
    opened.add(bvid);
    state.events.push({ kind: "open", bvid, at: now() });
  }

  function detectSearch() {
    if (location.hostname !== "search.bilibili.com") return;
    try {
      const kw = new URL(location.href).searchParams.get("keyword");
      if (!kw) return;
      const key = "search:" + kw;
      if (state.sentItems.has(key)) return;
      state.sentItems.add(key);
      state.events.push({ kind: "search", keyword: kw.trim().slice(0, 60), at: now() });
    } catch {
      /* 忽略 */
    }
  }

  // ---------- 上报 ----------

  async function flush(force = false) {
    if (!state.extractor) return;
    if (state.events.length === 0 && state.items.size === 0) return;
    const items = [];
    for (const [bvid, item] of state.items) {
      if (state.sentItems.has(bvid)) continue;
      state.sentItems.add(bvid);
      items.push({
        bvid: item.bvid,
        url: item.url,
        title: item.title,
        up_mid: item.up_mid,
        up_name: item.up_name,
        duration_s: item.duration_s,
        view_count: item.view_count,
        danmaku_count: item.danmaku_count,
        pubdate_raw: item.pubdate_raw,
        is_ad: item.is_ad,
      });
    }
    const events = state.events.splice(0, MAX_BATCH);
    if (items.length === 0 && events.length === 0) return;
    const body = {
      session_id: ensureSession(),
      page_context: state.pageContext,
      url: location.href,
      observed_at: now(),
      items,
      events,
    };
    try {
      const res = await chrome.runtime.sendMessage({ type: "mineIngest", body });
      if (!res || !res.ok) {
        // 失败就把事件放回去，下一拍重试（但不超过上限，避免内存膨胀）
        state.events.unshift(...events.slice(0, MAX_BATCH));
        if (force) log("上报失败", res && res.error);
      }
    } catch {
      state.events.unshift(...events.slice(0, MAX_BATCH));
    }
  }

  // ---------- 输入活跃度（判断"人在不在"） ----------

  function markInput() {
    state.lastInputAt = now();
    state.anyInput = true;
    for (const obs of state.observations.values()) {
      if (obs.enteredAt) obs.inputWhileVisible = true;
    }
  }

  /** 鼠标落在哪张卡上 = 这次最可能的"在看哪条"。只记录，不触发任何平台行为。 */
  function markHover(event) {
    markInput();
    if (typeof event.clientX === "number" && typeof event.clientY === "number") {
      state.pointer = { x: event.clientX, y: event.clientY };
    }
    const target = event && event.target;
    if (!target || typeof target.closest !== "function") return;
    const card = target.closest(".bili-video-card, .bili-video-card__wrap, .video-page-card-small, .feed-card");
    if (!card || !card.__mineBvid) {
      state.pointerOnCard = false;
      return;
    }
    const obs = state.observations.get(card.__mineBvid);
    state.pointerOnCard = true;
    state.anyHover = true;
    if (!obs) return;
    obs.hovered = true;
    if (obs.enteredAt) obs.inputWhileVisible = true;
  }

  // ---------- 启动 ----------

  function boot() {
    syncSession();
    updateContext();
    const url = chrome.runtime.getURL("extract.js");
    import(url)
      .then((mod) => {
        state.extractor = mod;
        scan();
      })
      .catch((e) => {
        state.extractFailed = true;
        log("抽取模块加载失败", e && e.message);
      });

    for (const evt of ["mousemove", "wheel", "keydown", "scroll", "touchstart"]) {
      window.addEventListener(evt, markInput, { passive: true });
    }
    // mousemove/mouseover 再挂一次：除了记"有输入"，还要算"鼠标在哪张卡上"
    window.addEventListener("mousemove", markHover, { passive: true });
    window.addEventListener("mouseover", markHover, { passive: true });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) {
        checkpoint();
        const ts = now();
        for (const [bvid, obs] of state.observations) {
          if (obs.enteredAt) closeObservation(bvid, ts, obs);
        }
        flush(true).catch(() => {});
      }
    });

    state.timers.push(setInterval(scan, SCAN_MS));
    state.timers.push(setInterval(tickPlay, WATCH_MS));
    state.timers.push(setInterval(() => checkpoint(), 4000));
    state.timers.push(setInterval(detectOpen, 800));
    state.timers.push(setInterval(detectSearch, 1500));
    state.timers.push(
      setInterval(() => {
        flush().catch(() => {});
      }, FLUSH_MS),
    );
  }

  // 对外暴露一点状态，便于面板显示"采集是否正常"
  NS.collector = {
    getState: () => ({
      sessionId: state.sessionId,
      pageContext: state.pageContext,
      items: state.items.size,
      pending: state.events.length,
      extractFailed: state.extractFailed,
    }),
    flush: () => flush(true),
    scan: () => scan(),
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }
})();
