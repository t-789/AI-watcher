// 内容脚本：只描述"这一页现在长什么样"。不归类、不生成 content_id、不猜主题（契约 §5）。
// 与 overlay.js 共享同一 isolated world，状态挂在 globalThis.__aiWatcher 上。
(() => {
  const SCAN_MS = 1500;
  const WATCH_MIN_SECONDS = 5;
  const WATCH_SAMPLE_MS = 1000;
  const WATCH_SEEK_GUARD = 3;
  // 字幕 / 观看覆盖：只记屏幕上此刻显示的那一句 + 用户真的连续播放过的区间（契约 §11）。
  const TRANSCRIPT_FLUSH_MS = 15000;
  const TRANSCRIPT_MAX_SEGMENTS = 120;
  const TRANSCRIPT_MAX_INTERVALS = 200;
  const TRANSCRIPT_MERGE_GAP = 1.5;
  const EXTRACT_URL = chrome.runtime.getURL("extract.js");
  const state = {
    sessionId: newSessionId(),
    visitSeq: 1,
    href: location.href,
    pageContext: contextOf(location.href),
    reported: new Map(),
    pageSent: null,
    count: 0,
    lastReportAt: 0,
    paused: false,
    stopping: false,
    extractor: null,
    loadFailed: false,
    sendFailures: 0,
    lastError: null,
    pageTitle: "",
    actionsSent: new Set(),
    pendingActions: [],
    actionsCount: 0,
    watch: null,
    tr: null,
  };
  const listeners = new Set();

  function newSessionId() {
    return crypto.randomUUID ? crypto.randomUUID() : "s-" + Date.now() + "-" + Math.random().toString(16).slice(2);
  }

  function contextOf(href) {
    try {
      const u = new URL(href);
      if (u.hostname === "search.bilibili.com") return "search";
      if (/^\/video\/|^\/bangumi\/play\//.test(u.pathname)) return "video_related";
      return "home";
    } catch {
      return "home";
    }
  }

  function emit() {
    for (const fn of listeners) {
      try {
        fn(snapshot());
      } catch {
        /* 单个订阅者出错不影响采集 */
      }
    }
  }

  function snapshot() {
    return {
      sessionId: state.sessionId,
      visitSeq: state.visitSeq,
      pageContext: state.pageContext,
      count: state.count,
      lastReportAt: state.lastReportAt,
      paused: state.paused,
      ready: !!state.extractor,
      loadFailed: state.loadFailed,
      sendFailures: state.sendFailures,
      lastError: state.lastError,
    };
  }

  function signature(card) {
    return [card.title, card.author, card.duration_s, card.view_count, card.danmaku_count].join("|");
  }

  function freshCards(cards) {
    const out = [];
    for (const card of cards) {
      if (!card || !card.url || !card.title) continue;
      const sig = signature(card);
      if (state.reported.get(card.url) === sig) continue;
      out.push(card);
    }
    return out;
  }

  // 这里只影响悬浮球显示的“推荐曝光”数；原始上报仍按原样发送，组员功能不受影响。
  function primaryCardCount(body) {
    if (body?.page_context !== "home") return 0;
    return (Array.isArray(body.cards) ? body.cards : []).filter((card) => {
      const rank = Number(card?.rank);
      return Number.isFinite(rank) && rank >= 1 && rank <= 6;
    }).length;
  }

  async function send(body) {
    if (state.paused) return true;
    try {
      const res = await chrome.runtime.sendMessage({ type: "ingest", body: { ...body, capture: progress() } });
      if (res && res.ok) {
        if (state.paused || res.data?.paused) return true;
        state.lastError = null;
        state.lastReportAt = Date.now();
        state.count += primaryCardCount(body);
        state.actionsCount += (body.actions || []).length;
        emit();
        return true;
      }
      state.sendFailures++;
      state.lastError = "ingest_failed";
      return false;
    } catch {
      state.sendFailures++;
      state.lastError = "worker_unavailable";
      /* service worker 暂时不可用：下一轮扫描会自然重试，不刷屏 */
      return false;
    }
  }

  // ---- 行为上报（契约 §2 Action）----
  // 只报用户真的做过的三件事：点开视频(open)、真的播放过(watch)、发起搜索(search)。
  // 不点赞、不收藏、不投币：这些需要点平台按钮，扩展不代劳。
  function canonicalOf(url) {
    try {
      const mod = state.extractor;
      return mod && mod.canonicalizeUrl ? mod.canonicalizeUrl(url) : String(url || "");
    } catch {
      return String(url || "");
    }
  }

  function partKeyOf(url) {
    const base = canonicalOf(url);
    if (!base) return "";
    try {
      const p = (new URL(url, location.href).searchParams.get("p") || "").trim();
      const part = /^\d+$/.test(p) ? Number(p) : 1;
      return part >= 2 ? base + "?p=" + part : base;
    } catch {
      return base;
    }
  }

  function queueAction(action) {
    if (!action || !action.action_type) return false;
    const key = action.action_type + "|" + (action.url ? canonicalOf(action.url) : action.title || "");
    if (state.actionsSent.has(key)) return false;
    state.actionsSent.add(key);
    state.pendingActions.push(action);
    dirty = true;
    return true;
  }

  function keywordOf(href) {
    try {
      const kw = new URL(href).searchParams.get("keyword");
      return kw ? kw.trim().slice(0, 60) : "";
    } catch {
      return "";
    }
  }

  // 搜索页只报关键词本身，其它页面文本一律不碰。
  function reportPageActions(page) {
    if (state.pageContext === "search") {
      const kw = keywordOf(location.href);
      if (kw) queueAction({ action_type: "search", title: kw, at: Date.now() });
      return;
    }
    if (!page || !page.title) return;
    state.pageTitle = page.title;
    queueAction({ action_type: "open", url: page.url || location.href, title: page.title, at: Date.now() });
  }

  const PLAYER_VIDEO_SELECTORS = [
    "#bilibili-player video, .bpx-player-container video, .bilibili-player-video video",
    ".bpx-player-video-wrap video",
    ".bwp-video video",
  ];
  let playerMissingLogged = false;
  // 播放器类名变化时退回通用 video 选择器；完全找不到播放器时只告警一次。
  function playerVideos() {
    for (const selector of PLAYER_VIDEO_SELECTORS) {
      try {
        const found = document.querySelectorAll(selector);
        if (found.length) return found;
      } catch { /* 当前环境不支持该选择器时继续尝试下一个 */ }
    }
    try {
      return document.querySelectorAll("video");
    } catch {
      return [];
    }
  }
  function activeVideo() {
    let best = null;
    let bestScore = -1;
    const videos = playerVideos();
    if (!videos.length) {
      if (!playerMissingLogged) {
        playerMissingLogged = true;
        console.warn("[ai-watcher] 未找到 B 站播放器 video 元素，字幕与播放状态采集暂不可用");
      }
      return null;
    }
    for (const v of videos) {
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

  function fallbackVideoTitle() {
    if (state.pageTitle) return state.pageTitle;
    try {
      return String(document.title || "").replace(/_哔哩哔哩.*$/, "").trim().slice(0, 120);
    } catch {
      return "";
    }
  }


  // ---- 字幕与观看覆盖（契约 §11）----
  // 只在用户真的在看的视频页、且未暂停采集时记录；不取字幕文件、不读音视频流。
  function newTranscript(key) {
    return {
      key,
      url: location.href,
      segments: [],
      watched: [],
      cur: null,
      lastT: null,
      lastAt: 0,
      duration_s: null,
      subtitleSeen: false,
      sentIdx: 0,
      lastFlush: Date.now(),
      dirty: false,
      ended: false,
      endedAt: null,
    };
  }

  function closeInterval(tr) {
    if (!tr.cur) return;
    const [a, b] = tr.cur;
    tr.cur = null;
    if (!(b > a)) return;
    const last = tr.watched[tr.watched.length - 1];
    if (last && a <= last[1] + TRANSCRIPT_MERGE_GAP && a >= last[0]) last[1] = Math.max(last[1], b);
    else tr.watched.push([a, b]);
    if (tr.watched.length > TRANSCRIPT_MAX_INTERVALS) tr.watched.shift();
  }

  function trackTranscript(video, key, now) {
    if (!state.extractor) return;
    if (location.href !== state.href) return; // 路由刚变：等 scan 先把旧视频的尾巴冲出去
    let tr = state.tr;
    if (!tr || tr.key !== key) {
      tr = state.tr = newTranscript(key);
    }
    const t = video.currentTime;
    if (Number.isFinite(video.duration) && video.duration > 0) tr.duration_s = Math.round(video.duration);
    if (tr.lastT !== null) {
      const dt = Math.max(0, (now - tr.lastAt) / 1000);
      const dT = t - tr.lastT;
      const playing = !video.paused && !video.seeking && dt <= 3 && dT > 0 && dT <= Math.max(WATCH_SEEK_GUARD, dt * (video.playbackRate || 1) + 1);
      if (playing) {
        if (tr.cur) tr.cur[1] = t;
        else tr.cur = [tr.lastT, t];
        tr.dirty = true;
      } else if (tr.cur) {
        closeInterval(tr); // 暂停或拖动进度条：区间在这里断开
        tr.dirty = true;
      }
    }
    tr.lastT = t;
    tr.lastAt = now;
    recordSubtitle(video, tr);
    if (tr.dirty && now - tr.lastFlush >= TRANSCRIPT_FLUSH_MS) dirty = true; // 唤醒 scan 去上报
  }

  function recordSubtitle(video, tr) {
    const t = video.currentTime;
    let line = "";
    try {
      line = state.extractor.extractSubtitleLine ? state.extractor.extractSubtitleLine(document) : "";
    } catch {
      line = "";
    }
    if (line) {
      tr.subtitleSeen = true;
      const last = tr.segments[tr.segments.length - 1];
      if (last && last.text === line && t >= last.t && t - last.t_end <= 3) {
        if (t > last.t_end) {
          last.t_end = t;
          tr.dirty = true;
        }
      } else {
        tr.segments.push({ t, t_end: t, text: line });
        tr.dirty = true;
      }
    }
  }

  // 短字幕可能完整落在两次 1 秒采样之间；DOM 更新时立即读当前字幕。
  // 只补字幕，不累计观看时长，避免页面频繁变动改变观看区间口径。
  function sampleSubtitle() {
    if (!state.extractor || state.paused || state.stopping || document.visibilityState === "hidden"
      || state.pageContext !== "video_related" || location.href !== state.href) return;
    const video = activeVideo();
    if (!video) return;
    const key = partKeyOf(location.href);
    if (!state.tr || state.tr.key !== key) state.tr = newTranscript(key);
    recordSubtitle(video, state.tr);
  }

  // 视频播放结束：立即断开观看区间并冲出最后 0–15 秒积压字幕（不等 TRANSCRIPT_FLUSH_MS）。
  function markEnded() {
    const tr = state.tr;
    if (!tr || tr.ended || state.paused || state.stopping) return;
    tr.ended = true;
    tr.endedAt = Date.now();
    closeInterval(tr);
    tr.dirty = true;
    dirty = true;
    const taken = takeTranscript(true);
    if (!taken) return;
    void serial(async () => {
      const ok = await send({ session_id: state.sessionId, page_context: state.pageContext, url: state.href, observed_at: Date.now(), cards: [], transcript: taken.payload });
      if (!ok) taken.restore();
    });
  }

  // force=true 用于换页前把尾巴冲出去。返回 null 表示这拍没有要报的。
  function takeTranscript(force) {
    const tr = state.tr;
    if (!tr || !tr.dirty) return null;
    const now = Date.now();
    if (!force && now - tr.lastFlush < TRANSCRIPT_FLUSH_MS) return null;
    const start = tr.sentIdx;
    const segments = tr.segments.slice(start, start + TRANSCRIPT_MAX_SEGMENTS);
    const watched = tr.cur ? [...tr.watched, [tr.cur[0], tr.cur[1]]] : tr.watched.slice();
    const prev = { sentIdx: tr.sentIdx, lastFlush: tr.lastFlush };
    if (segments.length) tr.sentIdx = start + segments.length - 1; // 最后一句可能还在延长，下次连它一起重发
    tr.lastFlush = now;
    tr.dirty = start + segments.length < tr.segments.length; // 还有积压就保持 dirty
    return {
      payload: {
        url: tr.url,
        segments: segments.map((s) => ({ t: Math.round(s.t * 10) / 10, t_end: Math.round(s.t_end * 10) / 10, text: s.text })),
        watched: watched.map(([a, b]) => [Math.round(a * 10) / 10, Math.round(b * 10) / 10]),
        duration_s: tr.duration_s,
        subtitle_seen: tr.subtitleSeen,
      },
      restore() {
        if (state.tr === tr) {
          tr.sentIdx = prev.sentIdx;
          tr.lastFlush = prev.lastFlush;
          tr.dirty = true;
        }
      },
    };
  }

  // ---- 播放状态上报（本地可选语音增强门控信使，只报状态，不取音频）----
  // 与桌面端 ASR controller 的 1000ms tick 对齐，避免心跳/轮询错拍导致时间戳回拉。
  const PLAYBACK_HEARTBEAT_MS = 1000;
  let lastPlaybackReportAt = 0;
  let lastPlaybackSig = "";

  function bvidOf(href) {
    const m = String(href || "").match(/\/video\/(BV[0-9A-Za-z]{10})/i);
    return m ? "BV" + m[1].slice(2) : null;
  }

  function reportPlaybackState(force = false, explicitPaused = null) {
    if (state.paused || state.stopping) return;
    const isVideo = state.pageContext === "video_related";
    if (!isVideo && !force) return;
    const video = isVideo ? activeVideo() : null;
    const bvid = isVideo ? bvidOf(location.href) : null;
    const visible = document.visibilityState === "visible";
    const paused = explicitPaused !== null ? explicitPaused : (!video || video.paused === true || !visible || !isVideo);
    const muted = video ? video.muted === true || video.volume === 0 : false;
    const playbackRate = video && Number.isFinite(video.playbackRate) && video.playbackRate > 0 ? video.playbackRate : 1;
    const currentTime = video && Number.isFinite(video.currentTime) ? Math.round(video.currentTime * 10) / 10 : null;
    const durationS = video && Number.isFinite(video.duration) && video.duration > 0 ? Math.round(video.duration) : null;
    const hasCcSubtitle = state.tr?.subtitleSeen === true;
    const partKey = partKeyOf(location.href);
    const sig = [bvid || "", partKey || "", paused, muted, playbackRate, visible, hasCcSubtitle].join("|");
    const now = Date.now();
    if (!force && sig === lastPlaybackSig && now - lastPlaybackReportAt < PLAYBACK_HEARTBEAT_MS) return;
    lastPlaybackSig = sig;
    lastPlaybackReportAt = now;
    void chrome.runtime.sendMessage({
      type: "playbackState",
      body: {
        session_id: state.sessionId,
        url: location.href,
        bvid,
        part_key: partKey,
        title: fallbackVideoTitle(),
        current_time: currentTime,
        duration_s: durationS,
        playback_rate: playbackRate,
        paused,
        muted,
        visible,
        has_cc_subtitle: hasCcSubtitle,
        at: now,
      },
    }).catch(() => {});
  }

  let endedVideo = null;
  function bindEnded(video) {
    if (!video || endedVideo === video || typeof video.addEventListener !== "function") return;
    endedVideo = video;
    video.addEventListener("ended", () => {
      if (activeVideo() !== video) return;
      markEnded();
    });
  }

  // 观看时长按"可见播放的前进量"累计：拖动进度条造成的跳变不计入，且不超过视频时长。
  function tickWatch() {
    if (state.paused || state.stopping || document.visibilityState === "hidden" || state.pageContext !== "video_related") {
      if (state.tr) { closeInterval(state.tr); state.tr.lastT = null; }
      if (state.watch) state.watch.lastT = null;
      // 播放心跳只由前台可见的视频页发送；隐藏标签页或首页/搜索页不周期性上报，
      // 否则会把其他标签页正在播放的视频状态覆盖成 paused。
      return;
    }
    const video = activeVideo();
    const now = Date.now();
    if (!video) {
      state.watch = null;
      reportPlaybackState(false, true);
      return;
    }
    const key = canonicalOf(location.href);
    trackTranscript(video, partKeyOf(location.href), now);
    bindEnded(video);
    // 兜底信号：某些播放器场景 ended 事件不触发时，播到末尾且已暂停也算结束。
    const durForEnd = Number(video.duration);
    if (Number.isFinite(durForEnd) && durForEnd > 0 && video.currentTime >= durForEnd - 1.5 && video.paused) markEnded();
    reportPlaybackState(false);
    let w = state.watch;
    if (!w || w.key !== key) {
      state.watch = { key, seconds: 0, lastT: video.currentTime, lastAt: now, video };
      return;
    }
    if (w.video !== video || w.lastT === null) {
      w.video = video;
      w.lastT = video.currentTime;
      w.lastAt = now;
      return;
    }
    const dt = Math.max(0, (now - w.lastAt) / 1000);
    const dT = video.currentTime - w.lastT;
    w.lastT = video.currentTime;
    w.lastAt = now;
    if (!video.paused && !video.seeking && dt <= 3 && dT > 0 && dT <= Math.max(WATCH_SEEK_GUARD, dt * (video.playbackRate || 1) + 1)) w.seconds += dT;
    if (w.seconds < WATCH_MIN_SECONDS) return;
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : null;
    queueAction({
      action_type: "watch",
      url: location.href,
      title: fallbackVideoTitle(),
      at: now,
      watch_seconds: Math.round(dur ? Math.min(w.seconds, dur) : w.seconds),
    });
  }

  let operation = Promise.resolve();
  function serial(fn) {
    const next = operation.then(fn);
    operation = next.catch(() => {});
    return next;
  }
  const tails = [];
  let scanJob = null;
  function scan() {
    if (scanJob) return scanJob;
    scanJob = serial(scanOnce).finally(() => { scanJob = null; });
    return scanJob;
  }
  async function scanOnce() {
    if (state.paused || state.stopping || !state.extractor) return;
    if (location.href !== state.href) {
      // SPA 路由变化：先把旧视频的字幕/覆盖尾巴冲出去（用旧会话上报），再开新会话
      const tail = takeTranscript(true);
      const actions = state.pendingActions.splice(0);
      if (tail || actions.length) {
        const body = { session_id: state.sessionId, page_context: state.pageContext, url: state.href,
          observed_at: Date.now(), cards: [], page: null, actions, transcript: tail?.payload };
        if (!(await send(body))) tails.push(body);
      }
      state.tr = null;
      // SPA 路由变化：新会话 + visit 序号推进，去重表清空（契约里的 visit_seq 语义）
      state.href = location.href;
      state.sessionId = newSessionId();
      state.visitSeq += 1;
      state.pageContext = contextOf(state.href);
      state.reported.clear();
      state.pageSent = null;
      state.pageTitle = "";
      state.actionsSent.clear();
      state.watch = null;
      reportPlaybackState(true, true);
      emit();
    }
    if (tails.length && await send(tails[0])) tails.shift();
    if (state.paused) return;
    if (tails.length > 50) tails.shift(); // 内存重试有界；页面关闭前仍离线的采集可能丢失
    const mod = state.extractor;
    let cards = [];
    let page = null;
    try {
      if (state.pageContext === "video_related") {
        const info = mod.extractVideoPage(document);
        const { related, ...rest } = info;
        cards = related || [];
        if (rest.title && state.pageSent !== JSON.stringify(rest)) {
          page = rest;
        }
      } else if (state.pageContext === "search") {
        cards = mod.extractSearch(document);
      } else {
        cards = mod.extractHomeFeed(document);
      }
    } catch {
      return;
    }
    reportPageActions(page);
    const changed = freshCards(cards);
    const actions = state.pendingActions.splice(0);
    const taken = state.pageContext === "video_related" ? takeTranscript(false) : null;
    if (changed.length === 0 && !page && actions.length === 0 && !taken) return;
    const ok = await send({
      session_id: state.sessionId,
      page_context: state.pageContext,
      url: location.href,
      observed_at: Date.now(),
      cards: changed,
      actions,
      page: page || null,
      transcript: taken ? taken.payload : undefined,
    });
    if (ok) {
      for (const card of changed) state.reported.set(card.url, signature(card));
      if (page) state.pageSent = JSON.stringify(page);
    } else dirty = true;
    if (!ok && actions.length) state.pendingActions.unshift(...actions);
    if (!ok && taken) taken.restore();
  }

  // 平台自己的 SPA 路由由页面主世界执行，isolated world 里 patch history 看不到，
  // 所以在扫描节拍里比对 location.href。
  let dirty = false;
  const observer = new MutationObserver(() => {
    dirty = true;
    sampleSubtitle();
  });
  try {
    observer.observe(document.documentElement, { childList: true, characterData: true, subtree: true });
  } catch {
    /* documentElement 还没就绪时下一拍再来 */
  }
  setInterval(() => {
    if (!dirty && !tails.length) return;
    dirty = false;
    scan();
  }, SCAN_MS);
  setInterval(() => {
    if (location.href !== state.href) {
      dirty = true;
    }
  }, SCAN_MS);
  // 播放进度变化不产生 DOM 变更，所以 watch 必须自己按节拍采样。
  setInterval(tickWatch, WATCH_SAMPLE_MS);
  if (typeof document.addEventListener === "function") {
    document.addEventListener("visibilitychange", () => {
      if (state.pageContext !== "video_related") return;
      if (document.visibilityState === "hidden") reportPlaybackState(true, true);
      else reportPlaybackState(true);
    });
  }

  const PAUSE_KEY = "aiwatcher_paused";
  let localPaused = false;
  let serverPaused = false;
  let pauseChanged = false;
  function applyPause() {
    const paused = localPaused || serverPaused;
    if (state.paused === paused) return;
    state.paused = paused;
    if (paused) {
      state.watch = null;
      state.tr = null;
      state.pendingActions.length = 0;
      tails.length = 0;
      if (state.extractor) {
        void chrome.runtime.sendMessage({
          type: "playbackState",
          body: { session_id: state.sessionId, url: location.href, paused: true, visible: false, at: Date.now() },
        }).catch(() => {});
      }
    }
    emit();
    if (!paused) scan();
  }

  const storage = globalThis.chrome?.storage;
  storage?.onChanged?.addListener?.((changes, area) => {
    if (area !== "local" || !changes[PAUSE_KEY]) return;
    pauseChanged = true;
    localPaused = changes[PAUSE_KEY].newValue === true;
    applyPause();
  });
  const initialPause = Promise.resolve(storage?.local?.get(PAUSE_KEY)).then((values) => {
    if (pauseChanged) return;
    localPaused = values?.[PAUSE_KEY] === true;
    applyPause();
  }).catch(() => {});

  initialPause.then(() => import(EXTRACT_URL))
    .then((mod) => {
      state.extractor = mod;
      emit();
      scan();
    })
    .catch(() => {
      state.loadFailed = true;
      if (!state.loadFailedLogged) {
        state.loadFailedLogged = true;
        console.warn("[ai-watcher] 抽取模块加载失败，采集已停止");
      }
      emit();
    });

  function progress() {
    const tr = state.tr;
    const intervals = tr ? [...tr.watched, ...(tr.cur ? [tr.cur] : [])].sort((a, b) => a[0] - b[0]) : [];
    let end = -1, seconds = 0;
    for (const [a, b] of intervals) { seconds += Math.max(0, b - Math.max(a, end)); end = Math.max(end, b); }
    // 自动核验按「正在播放」节流：暂停或播完时不启动普通自动轮次。
    const video = state.pageContext === "video_related" ? activeVideo() : null;
    const playing = Boolean(video && video.paused !== true && video.ended !== true);
    return { capture_version: "2026-11-18.1", watched_s: seconds, duration_s: tr?.duration_s ?? null, chars: tr?.segments.reduce((n, s) => n + s.text.length, 0) ?? 0,
      segments: tr?.segments.length ?? 0, subtitle_seen: tr?.subtitleSeen === true, pending_segments: tr ? Math.max(0, tr.segments.length - tr.sentIdx) : 0,
      ended: Boolean(tr?.ended), ended_at: tr?.endedAt ?? null,
      visibility: document.visibilityState === "hidden" ? "hidden" : "visible", playing, send_failures: state.sendFailures, last_error: state.lastError };
  }
  // 先确认采集/元信息，再串行冲完字幕；失败时不启动核验。
  async function flushForVerify() {
    await scan();
    return serial(flushTranscript);
  }
  async function flushTranscript() {
    const href = location.href;
    if (state.paused || state.stopping || href !== state.href) return false;
    for (let i = 0; i < 20; i++) {
      const taken = takeTranscript(true);
      if (!taken) return !state.lastError && href === location.href;
      const ok = await send({ session_id: state.sessionId, page_context: state.pageContext, url: state.href, observed_at: Date.now(), cards: [], transcript: taken.payload });
      if (!ok) { taken.restore(); return false; }
      if (href !== location.href) return false;
    }
    return false;
  }

  globalThis.__aiWatcher = {
    getState: snapshot,
    progress,
    flushForVerify,
    async reportIssue(category = "other", note = "", phase = null) {
      const url = new URL(location.href);
      return chrome.runtime.sendMessage({ type: "issue", body: { id: newSessionId(), url: url.origin + url.pathname,
        title: String(document.title || "").slice(0, 120), category, note: String(note).slice(0, 500), phase,
        observed_at: Date.now(), capture: progress() } });
    },
    // 核验浮层用：当前视频已经真的播放了多少秒（与 watch 行为同一口径：拖动不计、暂停不计）
    watchSeconds() {
      const w = state.watch;
      return w && w.key === canonicalOf(location.href) ? w.seconds : 0;
    },
    subscribe(fn) {
      listeners.add(fn);
      fn(snapshot());
      return () => listeners.delete(fn);
    },
    setPaused(paused) {
      localPaused = paused === true;
      applyPause();
    },
    setServerPaused(paused) {
      serverPaused = paused === true;
      applyPause();
    },
    scanNow() {
      dirty = true;
      return scan();
    },
    stop() {
      state.stopping = true;
      observer.disconnect();
    },
  };
})();
