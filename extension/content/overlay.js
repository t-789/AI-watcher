// 悬浮窗：Shadow DOM 隔离，样式自包含；只读服务端 JSON，不做任何归类或结论外推。
(() => {
  const HOST_ID = "ai-watcher-host";
  if (document.getElementById(HOST_ID)) return;

  const TOPIC_LABELS = {
    tech: "科技·AI·数码", science: "科学·科普", game: "游戏", anime: "动画·二次元",
    film_tv: "影视·剧集", music: "音乐", study: "学习·考试·求职", life: "生活·美食·旅行",
    sports: "体育·健身", news: "时事·社会·财经",
  };
  const INTENT_MODES = [
    ["relax", "放松 / 消磨"],
    ["learn_event", "了解事件"],
    ["skill", "学技能"],
    ["exam", "考试准备"],
    ["cure", "戒断 / 收缩"],
  ];
  const STYLE = `
:host { all: initial; }
.aw-wrap, .aw-wrap * { box-sizing: border-box; margin: 0; padding: 0; }
.aw-wrap {
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  font-size: 14px; line-height: 1.5; color: #1b1f27; text-align: left;
}
.aw-fixed { position: absolute; right: var(--ball-right, 18px); bottom: var(--ball-bottom, 18px); pointer-events: none; }
.aw-fixed[data-open="1"] { visibility: hidden; }
.aw-ball[data-verify="1"]::after { content: ""; position: absolute; top: 2px; right: 3px; width: 9px; height: 9px; border-radius: 50%; background: #f3de94; border: 1px solid #fff; }
.aw-caption {
  visibility: hidden; position: fixed;
  right: clamp(8px, var(--ball-right, 18px), max(8px, calc(100vw - 364px)));
  bottom: calc(var(--ball-bottom, 18px) + 73px); width: max-content; max-width: min(356px, calc(100vw - 16px));
  pointer-events: none; background: rgba(20, 24, 32, 0.82); color: #e9edf5; border-radius: 999px;
  padding: 3px 9px; font-size: 12px; letter-spacing: .2px; overflow-wrap: anywhere; backdrop-filter: blur(4px); font-variant-numeric: tabular-nums;
}
.aw-fixed[data-caption-below="1"] .aw-caption { top: calc(var(--ball-top) + 73px); bottom: auto; }
@media (hover: hover) {
  .aw-fixed:not([data-dragging="1"]):not([data-open="1"]):has(.aw-ball:hover) .aw-caption { visibility: visible; }
}
.aw-ball {
  position: relative; touch-action: none; user-select: none; pointer-events: auto; cursor: pointer; width: 66px; height: 66px; border-radius: 50%; border: 0;
  background: radial-gradient(circle at 30% 25%, #4f8cff, #2b5dd7 60%, #1f43a3);
  color: #fff; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px;
  box-shadow: 0 8px 24px rgba(31, 67, 163, .35); font-size: 14px; transition: background .2s ease;
}
.aw-ball:hover { background: radial-gradient(circle at 30% 25%, #6198ff, #2b5dd7 60%, #1f43a3); }
.aw-fixed[data-dragging="1"] .aw-ball, .aw-title-row[data-dragging="1"] { cursor: grabbing; }
.aw-ball[data-offline="1"] { background: radial-gradient(circle at 30% 25%, #9aa3af, #6b7482 60%, #4f5765); box-shadow: 0 6px 18px rgba(60, 66, 78, .3); }
.aw-ball-count { font-size: 22px; font-weight: 700; line-height: 1; font-variant-numeric: tabular-nums; }
.aw-ball-topic { max-width: 58px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; opacity: .9; }
.aw-ball-off { font-size: 13px; font-weight: 600; text-align: center; line-height: 1.25; }
.aw-drawer {
  position: absolute; right: var(--drawer-right, 0px); bottom: 0; width: min(396px, 100vw); height: 100vh; height: 100dvh; background: #fffdfa;
  border-left: 1px solid #e6e1d8; box-shadow: -12px 0 32px rgba(24, 28, 36, .12);
  display: flex; flex-direction: column; pointer-events: auto; z-index: 2;
}
.aw-drawer[hidden] { display: none; }
.aw-head { padding: 10px 14px; border-bottom: 1px solid #ece7de; background: #f7f3ec; }
.aw-title-row { cursor: grab; touch-action: none; user-select: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.aw-title { font-size: 15px; font-weight: 700; }
.aw-close { border: 0; background: transparent; cursor: pointer; font-size: 17px; color: #6d6558; padding: 2px 4px; }
.aw-chips { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 5px; }
.aw-chip { border-radius: 4px; padding: 1px 6px; font-size: 12px; background: #ece6da; color: #4a4438; font-variant-numeric: tabular-nums; }
.aw-chip[data-mode="synthetic"] { background: #fde4c8; color: #8a4a08; }
.aw-chip[data-mode="mixed"] { background: #e6e0fb; color: #45318f; }
.aw-chip[data-tone="warn"] { background: #ffe1d6; color: #9a3412; }
.aw-body { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 10px 14px 18px; }
.aw-sec { border: 1px solid #ece7de; border-radius: 8px; padding: 9px 10px; margin-bottom: 9px; background: #fff; }
.aw-sec > h2 { font-size: 13px; font-weight: 700; color: #6d6558; letter-spacing: .6px; margin-bottom: 6px; }
.aw-kv { display: grid; grid-template-columns: 84px 1fr; gap: 2px 8px; font-variant-numeric: tabular-nums; }
.aw-kv dt { color: #857c6c; }
.aw-kv dd { color: #262c36; word-break: break-word; }
.aw-muted { color: #857c6c; }
.aw-warn { color: #9a3412; }
.aw-bar-row { display: grid; grid-template-columns: minmax(0, 104px) minmax(0, 1fr) 54px; align-items: center; gap: 6px; margin: 3px 0; }
.aw-bar-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #40453f; }
.aw-bar-track { background: #f0ece3; border-radius: 3px; height: 9px; overflow: hidden; }
.aw-bar-fill { height: 100%; background: linear-gradient(90deg, #5b8def, #3454c8); border-radius: 3px; }
.aw-bar-val { text-align: right; color: #6d6558; font-variant-numeric: tabular-nums; white-space: nowrap; }
.aw-diff { display: grid; grid-template-columns: minmax(0, 104px) minmax(0, 1fr) 54px; align-items: center; gap: 6px; margin: 3px 0; }
.aw-diff-mid { position: relative; height: 9px; background: #f4f1ea; border-radius: 3px; }
.aw-diff-mid::after { content: ""; position: absolute; left: 50%; top: -2px; bottom: -2px; width: 1px; background: #d7d2c7; }
.aw-diff-pos, .aw-diff-neg { position: absolute; top: 0; height: 100%; border-radius: 3px; }
.aw-diff-pos { background: #4c9a63; left: 50%; }
.aw-diff-neg { background: #c6663f; right: 50%; }
.aw-alert { border-left: 3px solid #e0b34a; padding: 5px 0 5px 8px; margin-bottom: 7px; }
.aw-alert[data-sev="warn"] { border-color: #c9622f; }
.aw-alert-title { font-weight: 700; }
.aw-alert-detail { color: #4a4438; }
.aw-alert-sug { color: #2c5f43; margin-top: 2px; }
.aw-ev { display: flex; flex-direction: column; gap: 1px; margin-top: 3px; }
.aw-ev a { color: #2b5dd7; text-decoration: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.aw-ev a:hover { text-decoration: underline; }
.aw-notes { background: #f7f3ec; border-radius: 6px; padding: 6px 8px; color: #4a4438; }
.aw-notes li { margin-left: 14px; }
.aw-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.aw-field { display: flex; flex-direction: column; gap: 5px; }
.aw-input, .aw-select {
  width: 100%; border: 1px solid #ddd6c8; border-radius: 6px; padding: 5px 7px; font-size: 14px;
  font-family: inherit; background: #fff; color: #1b1f27; resize: vertical;
}
.aw-btn {
  border: 1px solid #cfc7b7; background: #fff; color: #2c323c; border-radius: 6px; padding: 4px 9px;
  font-size: 13px; cursor: pointer; font-family: inherit;
}
.aw-btn:hover { background: #f4f1ea; }
.aw-btn[data-primary="1"] { background: #2b5dd7; border-color: #2b5dd7; color: #fff; }
.aw-btn[data-primary="1"]:hover { background: #244fb8; }
.aw-btn[data-danger="1"] { color: #9a3412; border-color: #e8c3b1; }
.aw-btn:disabled { opacity: .55; cursor: default; }
.aw-status { margin-top: 6px; font-size: 13px; color: #6d6558; min-height: 15px; }
.aw-sug-item { border-top: 1px dashed #ece7de; padding-top: 5px; margin-top: 5px; }
.aw-sug-title { font-weight: 700; }
.aw-foot { font-size: 12px; color: #99917f; margin-top: 4px; }
.aw-body[hidden] { display: none; }
.aw-tabs { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
.aw-tabs[hidden] { display: none; }
.aw-tab { flex: 1; white-space: nowrap; }
.aw-verify-pane { padding: 0; overflow: hidden; }
.aw-recent { list-style: none; }
.aw-recent li + li { border-top: 1px solid #ece7de; margin-top: 6px; padding-top: 6px; }
.aw-recent a { color: #2b5dd7; text-underline-offset: .15em; }
.aw-goal-edit { margin-top: 7px; }
.aw-kv code { font-size: inherit; }
.aw-api-help { margin-top: 6px; overflow-wrap: anywhere; }
.aw-tab { border: 1px solid #ddd6c8; background: #fff; color: #4a4438; border-radius: 6px; padding: 3px 10px; font-size: 13px; cursor: pointer; font-family: inherit; }
.aw-tab[data-active="1"] { background: #2b5dd7; border-color: #2b5dd7; color: #fff; }

.aw-ev a[data-role="search-link"] { color: #8a4a08; border-bottom: 1px dashed #c9a06a; }
`;

  const ui = {
    open: false, status: null, profile: null, online: null, goalBusy: false, actionMsg: "",
    goalDraft: "", goalMode: null, goalEditing: false, goalMessage: "", savedGoal: null,
    profileSeq: 0, profileBusy: false, profileUnavailable: false, refreshBusy: false,
    renderedFp: "", renderSeq: 0, drawing: false,
  };

  const host = document.createElement("div");
  host.id = HOST_ID;
  host.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;z-index:2147483000;";
  host.dataset.renderSeq = "0";
  const shadow = host.attachShadow({ mode: "open" });
  const styleEl = document.createElement("style");
  styleEl.textContent = STYLE;
  shadow.appendChild(styleEl);

  const styleEl2 = document.createElement("style");
  styleEl2.textContent = [
    ".aw-concl { font-size: 15px; font-weight: 700; line-height: 1.45; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }",
    ".aw-concl.aw-muted { font-weight: 400; font-size: 14px; }",
    ".aw-details { border: 1px solid #ece7de; border-radius: 8px; background: #fff; margin-bottom: 9px; }",
    ".aw-details > summary { cursor: pointer; padding: 8px 10px; font-size: 13px; color: #6d6558; font-weight: 700; letter-spacing: .4px; list-style: none; }",
    ".aw-details > summary::-webkit-details-marker { display: none; }",
    ".aw-details > summary::before { content: '\\25B8  '; }",
    ".aw-details[open] > summary::before { content: '\\25BE  '; }",
    ".aw-detail-body { padding: 0 10px 10px; }",
    ".aw-detail-body .aw-sec { border: 0; padding: 0 0 8px; margin-bottom: 8px; border-bottom: 1px dashed #ece7de; }",
    ".aw-detail-body .aw-sec:last-child { border-bottom: 0; margin-bottom: 0; padding-bottom: 0; }",
    ".aw-rec { border-top: 1px dashed #ece7de; padding-top: 6px; margin-top: 6px; }",
    ".aw-rec a { display: block; color: #2b5dd7; text-decoration: none; font-weight: 700; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
    ".aw-rec a:hover { text-decoration: underline; }",
    ".aw-rec-src { font-size: 12px; color: #6d6558; margin-top: 1px; }",
    ".aw-rec-why { font-size: 13px; margin-top: 1px; }",
    ".aw-footer { border-top: 1px solid #ece7de; background: #f7f3ec; color: #857c6c; font-size: 12px; padding: 6px 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }",
  ].join("\n");
  shadow.appendChild(styleEl2);

  const wrap = document.createElement("div");
  wrap.className = "aw-wrap";
  shadow.appendChild(wrap);

  const nodes = {};
  wrap.innerHTML =
    '<div class="aw-fixed" data-role="launcher">' +
    '<div class="aw-caption" data-role="caption" id="aw-caption">正在连接本地服务…</div>' +
    '<button class="aw-ball" data-role="ball" type="button" aria-label="打开 AI Watcher" aria-describedby="aw-caption" aria-expanded="false" aria-controls="aw-drawer" data-offline="1"></button>' +
    "</div>" +
    '<aside class="aw-drawer" id="aw-drawer" data-role="drawer" aria-label="AI Watcher" hidden>' +
    '<div class="aw-head">' +
    '<div class="aw-title-row" data-role="dragHandle"><span class="aw-title">AI Watcher · 观察窗</span>' +
    '<button class="aw-close" data-role="close" type="button" aria-label="收起">×</button></div>' +
    '<div class="aw-chips" data-role="chips"></div>' +
    '<nav class="aw-tabs" aria-label="观察窗页面" data-role="tabs"></nav>' +
    '<nav class="aw-tabs" aria-label="推荐观察视图" data-role="observationTabs" hidden></nav>' +
    "</div>" +
    '<div class="aw-body" data-role="profilePane"><div data-role="body"></div><div data-role="perspectives-slot"></div></div>' +
    '<div class="aw-body" data-role="analysisPane" hidden></div>' +
    '<div class="aw-body aw-verify-pane" data-role="verifyPane" hidden></div>' +
    '<div class="aw-body" data-role="settingsPane" hidden><div data-role="goalSlot"></div><div data-role="apiSlot"></div><div data-role="feedbackSlot"></div><div data-role="dataSlot"></div></div>' +
    '<div class="aw-footer" data-role="footer"></div>' +
    "</aside>";

  for (const el of wrap.querySelectorAll("[data-role]")) nodes[el.dataset.role] = el;

  let selectedTab = "profile";
  let observationView = "profile";
  let profileScroll = 0;
  let renderVerify = null;
  const analysisApi = globalThis.__aiWatcherStreamAnalysis;
  const tabs = new Map();
  const observationTabs = new Map();

  function tabButton(container, map, id, label, onClick) {
    const btn = h("button", "aw-tab", label);
    btn.type = "button";
    btn.dataset.tab = id;
    btn.addEventListener("click", onClick);
    map.set(id, btn);
    container.appendChild(btn);
    return btn;
  }

  function updateNav(map, active) {
    for (const [id, btn] of map) {
      btn.dataset.active = id === active ? "1" : "0";
      btn.setAttribute("aria-pressed", String(id === active));
    }
  }

  function switchTab(id) {
    selectedTab = id;
    const observing = id === "profile";
    const showingAnalysis = ui.open && observing && observationView === "analysis";
    nodes.observationTabs.hidden = !observing || !observationTabs.size;
    const wasHidden = nodes.profilePane.hidden;
    const hideProfile = !observing || observationView !== "profile";
    if (!wasHidden && hideProfile) profileScroll = nodes.profilePane.scrollTop;
    nodes.profilePane.hidden = hideProfile;
    if (wasHidden && !hideProfile) nodes.profilePane.scrollTop = profileScroll;
    nodes.analysisPane.hidden = !showingAnalysis;
    nodes.settingsPane.hidden = id !== "settings";
    nodes.verifyPane.hidden = id !== "verify";
    updateNav(tabs, id);
    updateNav(observationTabs, observationView);
    try {
      if (showingAnalysis) analysisApi.render(nodes.analysisPane);
      else analysisApi?.stop?.();
    } catch { /* 浏览分析出错时其它页面仍可用 */ }
    if (ui.open && id === "verify") renderVerify?.();
  }

  tabButton(nodes.tabs, tabs, "profile", "推荐观察", () => switchTab("profile"));
  tabButton(nodes.tabs, tabs, "verify", "内容核验", () => switchTab("verify"));
  tabButton(nodes.tabs, tabs, "settings", "用户设置", () => switchTab("settings"));
  if (typeof analysisApi?.render === "function") {
    for (const [id, label] of [["profile", "推荐概览"], ["analysis", "浏览分析"]]) {
      tabButton(nodes.observationTabs, observationTabs, id, label, () => {
        observationView = id;
        switchTab("profile");
      });
    }
  }
  switchTab("profile");

  globalThis.__aiWatcherDrawer = {
    mountVerify(render) { renderVerify = render; },
    isVerifyVisible: () => ui.open && selectedTab === "verify",
    openVerify: () => setOpen(true, "verify"),
    setVerifyCount(count) {
      const badge = count ? "1" : "0";
      if (nodes.ball.dataset.verify !== badge) {
        nodes.ball.dataset.verify = badge;
        nodes.ball.setAttribute("aria-label", count ? "打开 AI Watcher，有内容核验结果" : "打开 AI Watcher");
      }
      const text = count ? "内容核验（" + count + "）" : "内容核验";
      const tab = tabs.get("verify");
      if (tab.textContent !== text) tab.textContent = text;
    },
  };

  function h(tag, cls, textValue) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (textValue != null) el.textContent = String(textValue);
    return el;
  }

  function section(title) {
    const sec = h("section", "aw-sec");
    sec.appendChild(h("h2", null, title));
    return sec;
  }

  function kv(rows) {
    const dl = h("dl", "aw-kv");
    for (const [k, v] of rows) {
      dl.appendChild(h("dt", null, k));
      const dd = h("dd", null, v == null || v === "" ? "—" : v);
      dl.appendChild(dd);
    }
    return dl;
  }

  const pct = (x) => (typeof x === "number" && isFinite(x) ? (x * 100).toFixed(0) + "%" : "—");
  const fixed = (x, n = 2) => (typeof x === "number" && isFinite(x) ? x.toFixed(n) : "—");
  const count = (x) => (typeof x === "number" && isFinite(x) ? String(x) : "—");
  const label = (t) => TOPIC_LABELS[t] || t || "未知";
  const trunc = (s, n) => {
    const t = String(s == null ? "" : s).replace(/\s+/g, " ").trim();
    return t.length > n ? t.slice(0, n) + "…" : t;
  };
  // 所有外链一律显示视频标题，标题缺失才回退到 URL（用户反馈：裸链接不知道是什么）。
  function link(url, title) {
    if (!url) return null;
    const a = h("a", null, trunc(title || url, 26));
    a.href = url;
    a.target = "_blank";
    a.rel = "noreferrer noopener";
    a.title = title ? String(title) : String(url);
    return a;
  }
  function titleMap(p) {
    const map = new Map();
    for (const alert of (p && p.alerts) || []) {
      for (const ev of alert.evidence || []) {
        if (ev && ev.content_id && ev.url) map.set(ev.content_id, { url: ev.url, title: ev.title });
      }
    }
    return map;
  }
  const CONTEXT_LABELS = { home: "首页推荐", search: "搜索结果", video_related: "相关推荐" };
  function firstSentence(text) {
    const s = String(text || "").trim();
    if (!s) return "";
    const m = s.split(/[。！？!?；;]/)[0];
    return m ? trunc(m, 42) : "";
  }
  const localTime = (ms) => {
    if (!ms) return "—";
    const d = new Date(ms);
    return isNaN(d.getTime()) ? "—" : d.getMonth() + 1 + "/" + d.getDate() + " " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  };

  function send(msg) {
    try {
      return Promise.resolve(chrome.runtime.sendMessage(msg)).catch(() => ({ ok: false, status: 0, error: { code: "offline", message: "本地服务未启动" } }));
    } catch {
      return Promise.resolve({ ok: false, status: 0, error: { code: "offline", message: "本地服务未启动" } });
    }
  }

  function captureState() {
    const api = globalThis.__aiWatcher;
    return api && typeof api.getState === "function" ? api.getState() : null;
  }

  function isPaused() {
    return ui.status?.paused === true || captureState()?.paused === true;
  }

  // ---- ball ----
  function renderBall() {
    const online = ui.online === true;
    const cap = captureState();
    const ball = nodes.ball;
    ball.dataset.offline = online ? "0" : "1";
    ball.textContent = "";
    if (!online) {
      ball.appendChild(h("span", "aw-ball-off", "服务"));
      ball.appendChild(h("span", "aw-ball-off", ui.online === null ? "连接中" : "未连接"));
    } else {
      ball.appendChild(h("span", "aw-ball-count", cap ? cap.count : 0));
      const topics = ui.profile && ui.profile.exposure && ui.profile.exposure.available ? ui.profile.exposure.topics : null;
      const top = topics && topics.length ? label(topics[0].t) : "待样本";
      ball.appendChild(h("span", "aw-ball-topic", top));
    }
    const status = ui.online === null ? "正在连接本地服务…" : !online ? "本地服务未连接"
      : isPaused() ? "采集已暂停" : cap?.loadFailed ? "采集模块加载失败，请刷新页面" : "采集中";
    const mode = ui.profile?.data_mode ?? ui.status?.data_mode;
    const win = ui.profile?.window ?? ui.status?.window;
    const sampleCount = ui.profile?.window?.exposure_count ?? (mode === "empty" ? 0 : null);
    nodes.caption.textContent = online && mode
      ? status + " · data_mode " + mode + " · 样本 " + count(sampleCount) + " · 窗口 " + (win?.days ?? 7) + " 天"
      : status;
  }

  // ---- header chips ----
  function renderChips() {
    nodes.chips.textContent = "";
    const p = ui.profile;
    const source = { synthetic: "演示数据", mixed: "含演示数据" }[p?.data_mode];
    if (source) {
      const chip = h("span", "aw-chip", source);
      chip.dataset.mode = p.data_mode;
      nodes.chips.appendChild(chip);
    }
    const hint = ui.online === false ? (p ? "本地服务未连接，正在显示上次结果" : "本地服务未连接")
      : isPaused() ? "采集已暂停" : captureState()?.loadFailed ? "采集模块加载失败，请刷新页面"
      : ui.profileUnavailable && p ? "暂时无法更新，正在显示上次结果" : "";
    if (hint) {
      const c = h("span", "aw-chip", hint);
      c.dataset.tone = "warn";
      nodes.chips.appendChild(c);
    }
    if (p?.window?.exposure_count && p.ai?.degraded) {
      const c = h("span", "aw-chip", "AI 降级（关键词兜底）");
      c.dataset.tone = "warn";
      nodes.chips.appendChild(c);
    }
  }

  // ---- 观察条件 ----
  function renderConditions(body) {
    const p = ui.profile;
    const sec = section("观察条件");
    if (!p) {
      sec.appendChild(h("div", "aw-muted", ui.online === false ? "本地服务未启动：没有可展示的观察条件。" : "尚未取到 /api/profile。"));
      body.appendChild(sec);
      return;
    }
    const w = p.window || {};
    sec.appendChild(kv([
      ["data_mode", p.data_mode],
      ["观察窗口", count(w.days) + " 天（" + localTime(w.start) + " → " + localTime(w.end) + "）"],
      ["样本数", count(w.exposure_count) + " 次曝光 / " + count(w.unique_items) + " 个内容"],
      ["会话数", count(w.session_count)],
      ["行为样本", count(w.action_count)],
      ["主题已知率", pct(w.known_topic_ratio) + "（未知 " + pct(w.unknown_topic_ratio) + "）"],
      ["页面来源", "首页 " + count(w.page_contexts && w.page_contexts.home) + " / 视频页 " + count(w.page_contexts && w.page_contexts.video_related) + " / 搜索 " + count(w.page_contexts && w.page_contexts.search)],
    ]));
    sec.appendChild(h("div", "aw-foot", "生成于 " + localTime(p.generated_at) + " · schema " + count(p.schema_version)));
    body.appendChild(sec);
  }

  // ---- 我的目标 ----
  function renderGoalSlot() {
    const focused = shadow.activeElement?.dataset.role === "edit-goal";
    nodes.goalSlot.replaceChildren();
    renderGoal(nodes.goalSlot);
    if (focused) nodes.goalSlot.querySelector('[data-role="edit-goal"]')?.focus({ preventScroll: true });
  }

  function renderGoal(body) {
    const sec = section("我的目标");
    const goal = ui.savedGoal || ui.profile?.goal;
    if (goal?.present && !ui.goalEditing) {
      const modeName = (INTENT_MODES.find((m) => m[0] === goal.intent_mode) || [goal.intent_mode, goal.intent_mode])[1];
      sec.appendChild(h("div", null, goal.text));
      if (modeName) sec.appendChild(h("div", "aw-muted", modeName));
      if (goal.unmatched_hint) sec.appendChild(h("div", "aw-muted", goal.unmatched_hint));
    }
    const status = h("div", "aw-status", ui.goalMessage || (goal?.analysis_pending ? "正在理解目标…" : ""));
    status.setAttribute("role", "status");
    if (!ui.goalEditing) {
      const edit = h("button", "aw-btn aw-goal-edit", goal?.present ? "修改目标" : "设置目标");
      edit.type = "button";
      edit.dataset.role = "edit-goal";
      edit.addEventListener("click", () => {
        ui.goalEditing = true;
        ui.goalDraft = goal?.text || "";
        ui.goalMode = goal?.intent_mode || "relax";
        ui.goalMessage = "";
        renderGoalSlot();
        nodes.goalSlot.querySelector('[data-role="goal-input"]')?.focus();
      });
      sec.appendChild(edit);
      if (status.textContent) sec.appendChild(status);
      body.appendChild(sec);
      return;
    }
    const form = h("div", "aw-field");
    const area = h("textarea", "aw-input");
    area.rows = 2;
    area.dataset.role = "goal-input";
    area.setAttribute("aria-label", "想看什么");
    area.placeholder = "例如：两周内搞懂注意力机制";
    area.value = ui.goalDraft;
    area.addEventListener("input", () => { ui.goalDraft = area.value; });
    const row = h("div", "aw-row");
    const sel = h("select", "aw-select");
    sel.setAttribute("aria-label", "浏览意图");
    sel.style.maxWidth = "150px";
    for (const [value, textValue] of INTENT_MODES) {
      const opt = h("option", null, textValue);
      opt.value = value;
      sel.appendChild(opt);
    }
    sel.value = ui.goalMode || "relax";
    sel.addEventListener("change", () => { ui.goalMode = sel.value; });
    const btn = h("button", "aw-btn", "保存目标");
    btn.dataset.role = "save-goal";
    btn.type = "button";
    btn.dataset.primary = "1";
    const cancel = h("button", "aw-btn", "取消");
    cancel.type = "button";
    cancel.dataset.role = "cancel-goal";
    cancel.addEventListener("click", () => {
      ui.goalEditing = false;
      ui.goalMessage = "";
      renderGoalSlot();
      nodes.goalSlot.querySelector('[data-role="edit-goal"]')?.focus();
    });
    for (const control of [area, sel, btn, cancel]) control.disabled = ui.goalBusy;
    btn.addEventListener("click", async () => {
      const text = area.value.trim();
      if (!text) {
        status.textContent = "先写一句目标再保存。";
        return;
      }
      ui.goalBusy = true;
      for (const control of [area, sel, btn, cancel]) control.disabled = true;
      status.textContent = "提交中…";
      const res = await send({ type: "goal", body: { goal_text: text, intent_mode: ui.goalMode, defer_analysis: true } });
      ui.goalBusy = false;
      if (res && res.ok) {
        const saved = res.data;
        // 请求中途取得的旧画像不能盖掉刚保存的目标。
        ui.profileSeq += 1;
        ui.profileBusy = false;
        ui.savedGoal = { present: true, text: saved.goal_text, intent_mode: saved.intent_mode,
          analysis_pending: saved.analysis_pending };
        ui.goalMessage = "";
        ui.goalEditing = false;
        ui.goalDraft = "";
        renderGoalSlot();
        nodes.goalSlot.querySelector('[data-role="edit-goal"]')?.focus({ preventScroll: true });
        await refreshProfile({ force: true });
      } else {
        ui.goalMessage = res?.status === 0 ? "暂时无法确认是否保存，请检查连接后刷新。草稿已保留。"
          : "未能保存：" + (res?.error?.message || "请重试");
        renderGoalSlot();
        nodes.goalSlot.querySelector('[data-role="goal-input"]')?.focus({ preventScroll: true });
      }
    });
    row.appendChild(sel);
    row.appendChild(btn);
    row.appendChild(cancel);
    form.appendChild(area);
    form.appendChild(row);
    form.appendChild(status);
    sec.appendChild(form);
    body.appendChild(sec);
  }

  // ---- 曝光画像 ----
  function bars(rows, key) {
    const box = h("div");
    const max = rows.reduce((m, r) => Math.max(m, r[key] || 0), 0) || 1;
    for (const r of rows) {
      const row = h("div", "aw-bar-row");
      row.appendChild(h("span", "aw-bar-label", label(r.t)));
      const track = h("div", "aw-bar-track");
      const fill = h("div", "aw-bar-fill");
      fill.style.width = Math.max(1, Math.round(((r[key] || 0) / max) * 100)) + "%";
      track.appendChild(fill);
      row.appendChild(track);
      row.appendChild(h("span", "aw-bar-val", pct(r[key])));
      box.appendChild(row);
    }
    return box;
  }

  function renderExposure(body) {
    const p = ui.profile;
    const sec = section("主题分布");
    const e = p && p.exposure;
    if (!p || !e || !e.available) {
      const why = (p && p.notes && p.notes[0]) || "样本还不够看分布";
      sec.appendChild(h("div", "aw-muted", why));
      body.appendChild(sec);
      return;
    }
    const rows = (e.topics || []).slice(0, 6);
    sec.appendChild(bars(rows, "w"));
    body.appendChild(sec);
  }


  // ---- 对照 ----
  function diffRows(cmp, leftKey, leftName, rightName) {
    const box = h("div");
    box.appendChild(h("div", "aw-muted", leftName + "（左） vs " + rightName + "（右）· 每行是该主题的差值"));
    const rows = (cmp && cmp.by_topic) || [];
    for (const r of rows) {
      const row = h("div", "aw-diff");
      row.appendChild(h("span", "aw-bar-label", label(r.t)));
      const mid = h("div", "aw-diff-mid");
      const diff = typeof r.diff === "number" ? r.diff : 0;
      const bar = h("div", diff >= 0 ? "aw-diff-pos" : "aw-diff-neg");
      bar.style.width = Math.min(50, Math.abs(diff) * 100) + "%";
      mid.appendChild(bar);
      row.appendChild(mid);
      row.appendChild(h("span", "aw-bar-val", (diff >= 0 ? "+" : "") + fixed(diff)));
      box.appendChild(row);
    }
    return box;
  }

  function renderCompare(body) {
    const p = ui.profile;
    const sec = section("行为 vs 曝光 · 目标 vs 曝光");
    if (!p) {
      sec.appendChild(h("div", "aw-muted", "尚未取到画像。"));
      body.appendChild(sec);
      return;
    }
    const bc = p.behavior_cmp;
    const gc = p.goal_cmp;
    sec.appendChild(h("div", "aw-muted", "行为 vs 曝光"));
    if (bc && typeof bc.D === "number") {
      sec.appendChild(kv([["D 值", fixed(bc.D)]]));
      sec.appendChild(diffRows(bc, "u", "行为", "曝光"));
    } else {
      const why = p.behavior && p.behavior.reason ? p.behavior.reason : "行为样本或主题样本不足";
      sec.appendChild(h("div", "aw-muted", "不计算：" + why));
    }
    sec.appendChild(h("div", "aw-muted", "目标 vs 曝光"));
    if (gc && typeof gc.D === "number") {
      sec.appendChild(kv([["D 值", fixed(gc.D)]]));
      sec.appendChild(diffRows(gc, "g", "目标", "曝光"));
    } else {
      sec.appendChild(h("div", "aw-muted", p.goal && p.goal.present ? "不计算：目标或主题样本不足" : "不计算：尚未设置目标"));
    }
    body.appendChild(sec);
  }

  // ---- 提醒 + 建议 ----
  function renderAlerts(body) {
    const p = ui.profile;
    const sec = section("提醒 · 建议");
    const alerts = (p && p.alerts) || [];
    if (alerts.length === 0) {
      sec.appendChild(h("div", "aw-muted", "为什么不下结论："));
      const notes = (p && p.notes) || [];
      if (notes.length === 0) {
        sec.appendChild(h("div", "aw-muted", p ? "服务端未返回 notes，暂不生成结论。" : "尚未取到画像。"));
      } else {
        const ul = h("ul", "aw-notes");
        for (const note of notes) ul.appendChild(h("li", null, note));
        sec.appendChild(ul);
      }
    } else {
      for (const alert of alerts) {
        const box = h("div", "aw-alert");
        box.dataset.sev = alert.severity || "info";
        box.appendChild(h("div", "aw-alert-title", alert.title || alert.rule_id || "提醒"));
        if (alert.detail) box.appendChild(h("div", "aw-alert-detail", alert.detail));
        if (alert.suggestion) box.appendChild(h("div", "aw-alert-sug", "建议：" + alert.suggestion));
        const evs = alert.evidence || [];
        if (evs.length) {
          const list = h("div", "aw-ev");
          for (const ev of evs.slice(0, 5)) {
            if (ev && ev.url) {
              const a = link(ev.url, ev.title);
              a.title = "回到原视频：" + (ev.title || ev.url);
              list.appendChild(a);
            } else if (ev && ev.title) {
              list.appendChild(h("span", "aw-muted", ev.title));
            }
          }
          if (list.childNodes.length) box.appendChild(list);
        }
        if (alert.thresholds_used) {
          const used = Object.entries(alert.thresholds_used).map(([k, v]) => k + "=" + v).join(" ");
          box.appendChild(h("div", "aw-foot", "阈值：" + used + "（演示用阈值，非学术标准）"));
        }
        sec.appendChild(box);
      }
    }
    const notes = (p && p.notes) || [];
    if (alerts.length > 0 && notes.length) {
      const ul = h("ul", "aw-notes");
      for (const note of notes) ul.appendChild(h("li", null, note));
      sec.appendChild(ul);
    }
    const ai = p && p.ai;
    if (ai) sec.appendChild(h("div", "aw-foot", "AI " + (ai.model || "—") + (ai.degraded ? "（降级：关键词兜底）" : "") + (ai.cached ? "（缓存命中）" : "")));
    body.appendChild(sec);
  }

  // ---- 操作 ----
  function renderActions(body) {
    const sec = section("数据管理");
    const paused = isPaused();
    const row = h("div", "aw-row");
    const pauseBtn = h("button", "aw-btn", paused ? "继续采集" : "暂停采集");
    pauseBtn.type = "button";
    pauseBtn.dataset.role = "pause";
    pauseBtn.addEventListener("click", async () => {
      pauseBtn.disabled = true;
      const next = !isPaused();
      const res = await send({ type: "pause", paused: next });
      pauseBtn.disabled = false;
      const api = globalThis.__aiWatcher;
      if (res?.ok || res?.data?.paused === true) {
        api?.setPaused?.(next);
        if (res.ok) api?.setServerPaused?.(next);
        ui.status = { ...(ui.status || {}), paused: next };
      }
      ui.actionMsg = res?.ok ? (next ? "采集已暂停。" : "采集已恢复。")
        : res?.data?.paused ? "浏览器已暂停采集，本地服务暂未响应。" : "未能切换采集状态，请检查本地服务。";
      render();
    });
    const refreshBtn = h("button", "aw-btn", "刷新");
    refreshBtn.type = "button";
    refreshBtn.dataset.role = "refresh";
    refreshBtn.addEventListener("click", async () => {
      if (ui.refreshBusy) return;
      ui.refreshBusy = true;
      const goalFocused = nodes.goalSlot.contains(shadow.activeElement);
      refreshBtn.disabled = true;
      refreshBtn.textContent = "刷新中…";
      void refreshStatus();
      const res = await refreshProfile({ force: true });
      ui.refreshBusy = false;
      ui.actionMsg = res?.ok ? "已刷新。" : ui.profile ? "刷新失败，正在显示上次结果。" : "刷新失败，请检查本地服务。";
      render();
      if (goalFocused && ui.goalEditing) nodes.goalSlot.querySelector('[data-role="goal-input"]')?.focus({ preventScroll: true });
    });
    refreshBtn.disabled = ui.refreshBusy;
    if (ui.refreshBusy) refreshBtn.textContent = "刷新中…";
    const exportBtn = h("button", "aw-btn", "导出 JSONL");
    exportBtn.type = "button";
    exportBtn.addEventListener("click", async () => {
      exportBtn.disabled = true;
      const res = await send({ type: "export" });
      exportBtn.disabled = false;
      if (res && res.ok) {
        const blob = new Blob([typeof res.data === "string" ? res.data : JSON.stringify(res.data)], { type: "text/plain" });
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = "ai-watcher-" + new Date().toISOString().replace(/[:.]/g, "-") + ".jsonl";
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        ui.actionMsg = "已导出 JSONL。";
      } else {
        ui.actionMsg = "导出失败：" + ((res && res.error && res.error.message) || "服务未启动");
      }
      render();
    });
    const resetBtn = h("button", "aw-btn", "清空数据");
    resetBtn.type = "button";
    resetBtn.dataset.danger = "1";
    resetBtn.disabled = ui.goalBusy;
    resetBtn.addEventListener("click", async () => {
      if (ui.goalBusy || !window.confirm("清空本地所有曝光/行为/目标记录？此操作不可撤销。")) return;
      resetBtn.disabled = true;
      const res = await send({ type: "reset" });
      resetBtn.disabled = false;
      ui.actionMsg = res && res.ok ? "已清空。" : "清空失败：" + ((res && res.error && res.error.message) || "服务未启动");
      if (res?.ok) {
        ui.savedGoal = null;
        ui.goalDraft = "";
        ui.goalEditing = false;
        ui.goalMessage = "";
        ui.profile = null;
        globalThis.__aiWatcher?.setServerPaused?.(false);
      }
      await refreshProfile({ force: true });
    });
    row.appendChild(pauseBtn);
    row.appendChild(refreshBtn);
    row.appendChild(exportBtn);
    row.appendChild(resetBtn);
    const reportBtn = h("button", "aw-btn", "导出测试报告");
    reportBtn.addEventListener("click", async () => {
      const res = await send({ type: "diagnostics" });
      if (!res?.ok) { ui.actionMsg = "导出失败，请检查服务连接。"; render(); return; }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([res.data], { type: "text/markdown;charset=utf-8" }));
      a.download = "ai-watcher-diagnostics.md";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    });
    row.appendChild(reportBtn);
    sec.appendChild(row);
    if (ui.actionMsg) {
      const status = h("div", "aw-status", ui.actionMsg);
      status.setAttribute("role", "status");
      sec.appendChild(status);
    }
    body.appendChild(sec);
  }

  function renderFeedback(body) {
    const sec = section("问题反馈");
    const issueRow = h("div", "aw-field");
    const category = h("select", "aw-select");
    category.setAttribute("aria-label", "问题类型");
    for (const [value, label] of [["other", "其他问题"], ["capture", "采集/广告问题"], ["layout", "界面遮挡"], ["timing", "核验时机"], ["claim", "断言/上下文"], ["verdict", "结论/来源"]]) {
      const option = h("option", null, label); option.value = value; category.appendChild(option);
    }
    const note = h("textarea", "aw-input"); note.setAttribute("aria-label", "补充说明"); note.placeholder = "补充说明（选填，不填也能记录）"; note.maxLength = 500;
    const issueBtn = h("button", "aw-btn", "记录当前页面问题");
    issueBtn.addEventListener("click", async () => {
      issueBtn.disabled = true;
      const submittedNote = note.value;
      const res = await globalThis.__aiWatcher?.reportIssue?.(category.value, submittedNote);
      issueBtn.textContent = res?.ok ? (res.data?.queued ? "已暂存，连接服务后补交" : "已记录，浏览信息已自动附上") : "记录失败，点击重试";
      if (res?.ok && note.value === submittedNote) note.value = "";
      issueBtn.disabled = false;
    });
    issueRow.append(category, note, issueBtn);
    sec.appendChild(issueRow);
    body.appendChild(sec);
  }

  function renderApiStatus() {
    const sec = section("API 配置");
    const st = ui.status;
    const ai = { live: "已配置", degraded: "未配置密钥（降级中）", off: "未启用" }[st?.ai?.mode];
    const providers = { bocha: "博查", searxng: "SearXNG" };
    const search = st?.search;
    const names = search?.provider?.split(">").map((name) => providers[name] || name).join(" → ");
    const searchStatus = names ? names + (search.mode === "live" ? " · 已启用" : " · 未启用") : "未启用";
    const unreachable = ui.online === false ? "服务未连接" : "正在读取";
    sec.appendChild(kv([
      ["DeepSeek", st ? (ai || "状态未知") + (st.ai?.model && ai === "已配置" ? " · " + st.ai.model : "") : unreachable],
      ["检索服务", st ? searchStatus : unreachable],
    ]));
    sec.appendChild(h("p", "aw-api-help aw-muted", "在启动本地服务的终端设置 DEEPSEEK_API_KEY。检索可配置 BOCHA_API_KEY，或设置 SEARXNG_URL 使用 SearXNG。可用 SEARCH_PROVIDER 选择 auto、bocha、searxng 或 none。修改后重启本地服务。"));
    if (!sec.isEqualNode(nodes.apiSlot.firstChild)) nodes.apiSlot.replaceChildren(sec);
  }

  function renderRecent(body, title, rows, emptyText, describe) {
    const sec = section(title);
    if (rows.length) {
      const list = h("ul", "aw-recent");
      for (const entry of rows) {
        const item = h("li");
        const origin = entry.origin === "synthetic" ? " · 演示数据" : entry.origin && entry.origin !== "real" ? " · 参考数据" : "";
        item.append(link(entry.url, entry.title) || h("div", null, entry.title),
          h("div", "aw-muted", describe(entry) + " · " + localTime(entry.at) + origin));
        list.appendChild(item);
      }
      sec.appendChild(list);
    } else sec.appendChild(h("div", "aw-muted", emptyText));
    body.appendChild(sec);
  }

  // ---- 首屏结论（提醒标题合并 + 叙述首句，最多两行）----
  function renderConclusion(body) {
    const p = ui.profile;
    const sec = section("结论");
    if (!p) {
      sec.appendChild(h("div", "aw-muted", ui.online === false ? "本地服务未启动。" : "正在取画像…"));
      body.appendChild(sec);
      return;
    }
    const titles = [];
    for (const a of p.alerts || []) {
      const t = a.title || a.rule_id;
      if (t && titles.indexOf(t) < 0) titles.push(t);
    }
    sec.appendChild(h("div", "aw-concl", titles.length ? titles.slice(0, 2).join("；")
      : p.exposure?.available ? "当前可评估的提醒均未触发" : "样本暂不足以评估推荐分布"));
    const sent = firstSentence(p.ai && p.ai.narrative);
    if (sent) sec.appendChild(h("div", "aw-concl aw-muted", sent));
    body.appendChild(sec);
  }

  // ---- 首屏 3：建议（最多 3 条，链接显示视频标题）----
  function renderSuggestions(body) {
    const p = ui.profile;
    const sec = section("建议");
    const list = (p && p.ai && p.ai.suggestions) || [];
    if (!list.length) {
      sec.appendChild(h("div", "aw-muted", ui.online === false ? "服务未启动，暂时没有建议。" : "暂时没有建议。"));
      body.appendChild(sec);
      return;
    }
    const map = titleMap(p);
    for (const sug of list.slice(0, 3)) {
      const item = h("div", "aw-sug-item");
      item.appendChild(h("div", "aw-sug-title", trunc(sug.title || "建议", 20)));
      if (sug.why) item.appendChild(h("div", "aw-muted", trunc(sug.why, 60)));
      const links = h("div", "aw-ev");
      const resolved = Array.isArray(sug.evidence) && sug.evidence.length ? sug.evidence : null;
      for (const id of sug.evidence_ids || []) {
        const hit = resolved ? resolved.find((row) => row.content_id === id) ?? null : map.get(id);
        if (hit && hit.url) links.appendChild(link(hit.url, hit.title));
        else if (hit && hit.title) links.appendChild(h("span", "aw-muted", trunc(hit.title, 26)));
      }
      // 与视频链接刻意区分：这是"去搜索"，不是你看过的内容。窗口里没有该主题内容时才出现。
      if (sug.search && sug.search.url) {
        const search = link(sug.search.url, "去搜索：" + (sug.search.keyword || "相关主题"));
        if (search) {
          search.dataset.role = "search-link";
          search.title = "去 B 站搜索「" + (sug.search.keyword || "") + "」（不是你看过的内容）";
          links.appendChild(search);
        }
      }
      if (links.childNodes.length) item.appendChild(links);
      sec.appendChild(item);
    }
    body.appendChild(sec);
  }

  // ---- 首屏 4：可以点开看看（recommendations 为空时整块不出现）----
  function recWhy(rec) {
    if (rec && rec.why) return trunc(rec.why, 40);
    const b = (rec && rec.basis) || {};
    const parts = [];
    if (typeof b.goal_match === "number" && b.goal_match >= 0.6) parts.push("和你目标相关");
    if (typeof b.fills_gap === "number" && b.fills_gap >= 0.6) parts.push("这个主题你刷得少");
    if (typeof b.source_diversity === "number" && b.source_diversity >= 0.6) parts.push("换个来源");
    if (typeof b.novelty === "number" && b.novelty >= 0.6) parts.push("以前没刷到");
    return parts.length ? parts.slice(0, 2).join("；") : "你的推荐流里出现过，但你没点开";
  }

  function renderRecommendations(body) {
    const recs = (ui.profile && ui.profile.recommendations) || [];
    if (!recs.length) return;
    const sec = section("可以点开看看");
    const g = ui.profile && ui.profile.goal;
    if (g && g.present && !g.unmatched_hint) sec.appendChild(h("div", "aw-muted", "按你的目标，从刷到过、还没点开的内容里挑选"));
    for (const rec of recs.slice(0, 3)) {
      const item = h("div", "aw-rec");
      const a = link(rec.url, rec.title || rec.content_id);
      if (a) item.appendChild(a);
      else item.appendChild(h("div", "aw-sug-title", trunc(rec.title || "—", 26)));
      const src = rec.source_name || "未知来源";
      item.appendChild(h("div", "aw-rec-src", src + (rec.page_context ? " · " + (CONTEXT_LABELS[rec.page_context] || rec.page_context) : "")));
      item.appendChild(h("div", "aw-rec-why aw-muted", recWhy(rec)));
      sec.appendChild(item);
    }
    body.appendChild(sec);
  }

  // ---- 折叠区（首屏之后）：指标、阈值、不下结论的理由 ----
  function renderExposureMetrics(body) {
    const p = ui.profile;
    const sec = section("曝光指标");
    const e = p && p.exposure;
    if (!e || !e.available) {
      sec.appendChild(h("div", "aw-muted", "样本不足，指标不计算。"));
      body.appendChild(sec);
      return;
    }
    const src = e.top_source;
    sec.appendChild(kv([
      ["归一化熵", fixed(e.entropy) + "（越接近 1 越分散）"],
      ["重复曝光率", pct(e.repeat_rate)],
      ["单一来源占比", src ? (src.name || src.id || "未知") + " " + pct(src.share) + "（" + count(src.n) + " 次）" : "—"],
      ["内容数 / 来源数", count(e.unique_items) + " / " + count(e.source_count)],
    ]));
    body.appendChild(sec);
  }

  // 观看时长：只客观描述，不下结论（ARCHITECTURE §5.4）
  function renderDwell(body) {
    const dw = ui.profile && ui.profile.dwell;
    if (!dw) return;
    const sec = section("观看时长");
    const th = dw.thresholds_used || {};
    const clock = (t) => {
      const d = new Date(t);
      return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
    };
    const line = (st) =>
      "看了 " + st.videos + " 个视频，其中 " + st.short_count + " 个播放不到 " + th.shortSeconds + " 秒；播放时长中位数 " +
      Math.round(st.median_watched_s) + " 秒" +
      (st.median_completion != null ? "，完播率中位数 " + Math.round(st.median_completion * 100) + "%" : "") + "。";
    if (!dw.available) {
      sec.appendChild(h("div", "aw-muted", dw.reason || "播放记录还不够，暂不描述。"));
    } else {
      if (dw.recent) sec.appendChild(h("div", null, "最近一段连续浏览（" + clock(dw.recent.start) + "–" + clock(dw.recent.end) + "）：" + line(dw.recent)));
      sec.appendChild(h("div", null, "近 " + ((ui.profile.window && ui.profile.window.days) || 7) + " 天：" + line(dw.window)));
    }
    sec.appendChild(h("div", "aw-muted", "只描述播放时长，不评价内容或你的状态；打开后完全没播放的视频不计入；间隔超过 " + th.gapMinutes + " 分钟算新的一段；数字是演示值。"));
    body.appendChild(sec);
  }

  function renderDetails(body) {
    const d = document.createElement("details");
    d.className = "aw-details";
    const s = document.createElement("summary");
    s.textContent = "展开细节（指标、阈值、不下结论的理由）";
    d.appendChild(s);
    const inner = h("div", "aw-detail-body");
    d.appendChild(inner);
    if (!ui.profile) {
      inner.appendChild(h("div", "aw-muted", "尚未取到画像。"));
    } else {
      renderConditions(inner);
      renderExposure(inner);
      renderExposureMetrics(inner);
      renderCompare(inner);
      renderDwell(inner);
      renderAlerts(inner);
    }
    body.appendChild(d);
  }

  // 数据来源和样本量在抽屉打开期间始终可见。
  function renderFooter() {
    const el = nodes.footer;
    if (!el) return;
    const p = ui.profile;
    const bits = ["data_mode " + (p?.data_mode ?? ui.status?.data_mode ?? "—"),
      count(p?.window?.exposure_count ?? (ui.status?.data_mode === "empty" ? 0 : null)) + " 次推荐曝光"];
    let reason = "";
    if (p?.behavior && p.behavior.available === false && p.behavior.reason) reason = p.behavior.reason;
    else if (!(p?.alerts || []).length && p?.notes?.[0]) reason = p.notes[0];
    if (reason) bits.push(trunc(reason, 24));
    el.textContent = bits.join(" · ");
    el.title = reason || "";
  }

  // 指纹：只有这些字段变了才值得重绘；数据没变就不碰 DOM。
  function profileFingerprint(p) {
    if (!p) return "";
    const w = p.window || {};
    return JSON.stringify([
      p.data_mode,
      w.days, w.exposure_count, w.unique_items, w.action_count,
      w.session_count, w.known_topic_ratio, w.page_contexts,
      p.exposure, p.behavior, p.behavior_cmp, p.goal_cmp, p.alerts, p.notes,
      p.ai?.narrative, p.ai?.suggestions, p.ai?.degraded,
      p.recommendations, p.goal, p.dwell, p.recent,
    ]);
  }

  // 用户正在输入/选择时不许重绘，否则文字会被清空。
  function isEditing() {
    const el = shadow.activeElement;
    if (!el || !el.tagName) return false;
    return el.tagName === "TEXTAREA" || el.tagName === "INPUT" || el.tagName === "SELECT";
  }

  function renderEmptyMessage() {
    const message = nodes.body.querySelector('[data-role="empty-message"]');
    if (!message) return;
    const text = ui.online === false ? "启动本地服务后可以开始采集。"
      : isPaused() ? "恢复采集后，继续浏览 B 站即可积累样本。"
      : captureState()?.loadFailed ? "请刷新 B 站页面，重新加载采集模块。"
      : ui.profileUnavailable ? "暂时无法读取数据，可在「用户设置」中刷新。"
      : ui.profile ? "继续浏览 B 站首页或视频推荐，收集到样本后就能看到分布。"
      : "正在读取数据…";
    if (message.textContent !== text) message.textContent = text;
  }

  function render() {
    if (ui.drawing) return;
    ui.drawing = true;
    try {
      const body = nodes.body;
      const pane = nodes.profilePane;
      const scroll = pane.scrollTop;
      const prevDetails = body.querySelector("details");
      const detailsOpen = prevDetails ? prevDetails.open : false;
      ui.renderSeq += 1;
      host.dataset.renderSeq = String(ui.renderSeq);
      renderChips();
      body.textContent = "";
      const hasSamples = ui.profile?.window?.exposure_count > 0;
      const activity = ui.profile?.recent?.activity ?? [];
      if (hasSamples || activity.length) {
        renderRecent(body, "最近点开或播放", activity, "这个窗口里还没有记录到点开或播放的视频。",
          (entry) => entry.action_type === "watch" ? "播放过" : "点开过");
      }
      if (hasSamples) {
        renderRecent(body, "B 站最近推荐", ui.profile.recent?.recommendations ?? [], "这个窗口里还没有可展示的推荐视频。",
          (entry) => CONTEXT_LABELS[entry.page_context] || "推荐");
        renderConclusion(body);
        renderSuggestions(body);
        renderRecommendations(body);
      } else {
        const empty = section(ui.profile ? "等待推荐样本" : "推荐观察");
        const message = h("div", "aw-muted");
        message.dataset.role = "empty-message";
        message.setAttribute("role", "status");
        empty.appendChild(message);
        body.appendChild(empty);
        renderEmptyMessage();
      }
      if (hasSamples || activity.length) renderDetails(body);
      if (!ui.goalEditing || !nodes.goalSlot.firstChild) renderGoalSlot();
      nodes.dataSlot.replaceChildren();
      renderActions(nodes.dataSlot);
      renderFooter();
      const nextDetails = body.querySelector("details");
      if (nextDetails) nextDetails.open = detailsOpen;
      if (!pane.hidden) pane.scrollTop = scroll;
      ui.renderedFp = profileFingerprint(ui.profile);
      renderBall();
    } finally {
      ui.drawing = false;
    }
  }

  function renderBallOnly() {
    renderBall();
  }

  async function refreshStatus() {
    const res = await send({ type: "status" });
    ui.online = !!(res && res.ok);
    ui.status = res && res.ok ? res.data : null;
    if (res?.ok) globalThis.__aiWatcher?.setServerPaused?.(res.data.server_paused ?? res.data.paused);
    renderBallOnly();
    if (ui.open) {
      renderChips();
      renderFooter();
    }
    renderApiStatus();
    renderEmptyMessage();
    const pauseBtn = nodes.dataSlot.querySelector('[data-role="pause"]');
    if (pauseBtn) pauseBtn.textContent = isPaused() ? "继续采集" : "暂停采集";
    return ui.online;
  }

  async function refreshProfile(options) {
    const force = !!(options && options.force);
    if (ui.profileBusy && !force) return;
    const seq = ++ui.profileSeq;
    ui.profileBusy = true;
    const res = await send({ type: "profile", days: 7 });
    if (seq !== ui.profileSeq) return res;
    ui.profileBusy = false;
    const unavailable = !res?.ok;
    const availabilityChanged = ui.profileUnavailable !== unavailable;
    ui.profileUnavailable = unavailable;
    if (res?.ok) {
      ui.profile = res.data;
      ui.savedGoal = null;
    }
    const fp = profileFingerprint(ui.profile);
    // 指纹没变、或用户正在编辑 → 完全不碰 DOM（球上的数字照常刷新）。
    if (ui.goalEditing || isEditing() || (!force && !availabilityChanged && fp === ui.renderedFp)) {
      renderBall();
      renderChips();
      renderEmptyMessage();
      return res;
    }
    render();
    return res;
  }

  function setOpen(open, tab = selectedTab) {
    const changed = ui.open !== open;
    ui.open = open;
    nodes.drawer.hidden = !open;
    nodes.launcher.dataset.open = open ? "1" : "0";
    nodes.ball.setAttribute("aria-expanded", String(open));
    if (open) {
      positionDrawer();
      switchTab(tab);
      if (changed) render();
      if (changed) void refreshStatus().then(() => refreshProfile());
    } else {
      try { analysisApi?.stop?.(); } catch { /* 抽屉仍可关闭 */ }
      nodes.ball.focus({ preventScroll: true });
    }
  }

  // 保持抽屉全高，只允许水平移动。球可在视口内自由移动，位置保存在扩展存储。
  function makeDraggable(handle, element, axes, defaults, storageKey, place) {
    let position = defaults;
    let gesture = null;
    let moved = false;
    let suppressClick = false;

    function clamp(right, bottom) {
      return {
        right: Math.max(0, Math.min(right, document.documentElement.clientWidth - element.offsetWidth)),
        bottom: axes === "both" ? Math.max(0, Math.min(bottom, window.innerHeight - element.offsetHeight)) : 0,
      };
    }

    function apply() {
      place(clamp(position.right, position.bottom));
    }

    handle.addEventListener("pointerdown", (event) => {
      if (gesture || !event.isPrimary || event.button !== 0) return;
      if (axes === "horizontal" && event.target.closest("button")) return;
      suppressClick = false;
      const start = clamp(position.right, position.bottom);
      gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, start, dragging: false };
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener("pointermove", (event) => {
      if (event.pointerId !== gesture?.id) return;
      const dx = event.clientX - gesture.x;
      const dy = axes === "both" ? event.clientY - gesture.y : 0;
      if (!gesture.dragging && Math.hypot(dx, dy) < 5) return;
      gesture.dragging = true;
      moved = true;
      handle.dataset.dragging = "1";
      element.dataset.dragging = "1";
      position = clamp(gesture.start.right - dx, gesture.start.bottom - dy);
      apply();
    });
    function finish(event) {
      if (event.pointerId !== gesture?.id) return;
      const { dragging } = gesture;
      gesture = null;
      delete handle.dataset.dragging;
      delete element.dataset.dragging;
      if (!dragging) return;
      suppressClick = true;
      try { void chrome.storage.local.set({ [storageKey]: position }).catch(() => {}); } catch { /* 扩展重载后仍可拖动 */ }
    }
    for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) {
      handle.addEventListener(name, finish);
    }
    handle.addEventListener("click", (event) => {
      if (!suppressClick || event.detail === 0) return;
      suppressClick = false;
      event.stopImmediatePropagation();
    }, true);

    window.addEventListener("resize", apply);
    apply();
    try {
      void chrome.storage.local.get(storageKey).then((data) => {
        const saved = data[storageKey];
        if (moved || gesture || !Number.isFinite(saved?.right) || !Number.isFinite(saved?.bottom)) return;
        position = saved;
        apply();
      }).catch(() => {});
    } catch { /* 未读到设置时沿用默认位置 */ }
    return apply;
  }

  nodes.ball.addEventListener("click", () => {
    setOpen(true);
    tabs.get(selectedTab).focus({ preventScroll: true });
  });
  nodes.close.addEventListener("click", () => setOpen(false));
  shadow.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !ui.open) return;
    event.stopPropagation();
    setOpen(false);
  });

  host.style.display = "block";
  document.documentElement.appendChild(host);
  makeDraggable(nodes.ball, nodes.launcher, "both", { right: 18, bottom: 18 }, "aiwatcher_ball_position", ({ right, bottom }) => {
    const top = window.innerHeight - nodes.launcher.offsetHeight - bottom;
    wrap.style.setProperty("--ball-right", right + "px");
    wrap.style.setProperty("--ball-bottom", bottom + "px");
    wrap.style.setProperty("--ball-top", top + "px");
    nodes.launcher.dataset.captionBelow = top < 54 ? "1" : "0";
  });
  const positionDrawer = makeDraggable(nodes.dragHandle, nodes.drawer, "horizontal", { right: 0, bottom: 0 },
    "aiwatcher_drawer_position", ({ right }) => wrap.style.setProperty("--drawer-right", right + "px"));

  renderFeedback(nodes.feedbackSlot);
  renderApiStatus();
  renderBallOnly();
  refreshStatus()
    .then(() => {
      if (ui.online) return refreshProfile();
      return null;
    })
    .catch(() => {});

  // 抽屉关着时只刷球上的数字（5s，不重绘）；抽屉打开时画像 20s 一次，且受指纹与编辑态约束。
  setInterval(() => {
    refreshStatus().catch(() => {});
  }, 5000);
  setInterval(() => {
    if (!ui.open) return;
    refreshProfile().catch(() => {});
  }, 20000);

  const api = globalThis.__aiWatcher;
  if (api && typeof api.subscribe === "function") {
    api.subscribe(() => {
      renderBallOnly();
      renderEmptyMessage();
    });
  }
})();
