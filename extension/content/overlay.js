// 悬浮窗：Shadow DOM 隔离，样式自包含；只读服务端 JSON，不做任何归类或结论外推。
(() => {
  const HOST_ID = "ai-watcher-host";
  if (document.getElementById(HOST_ID)) return;

  const TOPIC_LABELS = {
    tech: "科技·AI·数码", science: "科学·科普", game: "游戏", anime: "动画·二次元",
    film_tv: "影视·剧集", music: "音乐", study: "学习·考试·求职", life: "生活·美食·旅行",
    sports: "体育·健身", news: "时事·社会·财经",
  };
  const BALL_TOPIC_LABELS = {
    tech: "科技", science: "科普", game: "游戏", anime: "动画", film_tv: "影视",
    music: "音乐", study: "学习", life: "生活", sports: "体育", news: "时事",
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
  --aw-scale: 1;
  --aw-title-size: calc(20px * var(--aw-scale));
  --aw-heading: calc(17px * var(--aw-scale));
  --aw-text: calc(15px * var(--aw-scale));
  --aw-small: calc(13px * var(--aw-scale));
  --aw-bg: #f6f8fa;
  --aw-surface: #fff;
  --aw-ink: #172136;
  --aw-secondary: #4e5d71;
  --aw-accent: #2550aa;
  --aw-line: #b9c5d4;
  --aw-hover: #e9eef5;
  --aw-control-line: #697b92;
  --aw-blue-wash: #eef5ff;
  --aw-blue-panel: #e4efff;
  --aw-blue-line: #a9bedc;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  font-size: var(--aw-text); line-height: 1.6; color: var(--aw-ink); text-align: left;
}
.aw-wrap[data-text-size="large"] { --aw-scale: 1.15; }
.aw-wrap[data-text-size="largest"] { --aw-scale: 1.3; }
.aw-fixed { position: absolute; right: var(--ball-right, 18px); bottom: var(--ball-bottom, 18px); pointer-events: none; }
.aw-fixed[data-open="1"] { visibility: hidden; }
.aw-caption {
  visibility: hidden; position: fixed;
  right: clamp(8px, var(--ball-right, 18px), max(8px, calc(100vw - 364px)));
  bottom: calc(var(--ball-bottom, 18px) + 73px); width: max-content; max-width: min(356px, calc(100vw - 16px));
  pointer-events: none; background: rgba(20, 24, 32, 0.82); color: #e9edf5; border-radius: 999px;
  padding: 4px 8px; font-size: var(--aw-small); overflow-wrap: anywhere; backdrop-filter: blur(4px); font-variant-numeric: tabular-nums;
}
.aw-fixed[data-caption-below="1"] .aw-caption { top: calc(var(--ball-top) + 73px); bottom: auto; }
.aw-fixed:not([data-open="1"]):has(.aw-ball:focus-visible) .aw-caption { visibility: visible; }
@media (hover: hover) {
  .aw-fixed:not([data-dragging="1"]):not([data-open="1"]):has(.aw-ball:hover) .aw-caption { visibility: visible; }
}
.aw-ball {
  position: relative; touch-action: none; user-select: none; pointer-events: auto; cursor: pointer; width: 66px; height: 66px; border-radius: 50%; border: 0;
  --aw-ball-ring: #a6c9ff;
  background: radial-gradient(circle at 30% 25%, #4f8cff, #2b5dd7 60%, #1f43a3);
  color: #fff; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px;
  box-shadow: 0 6px 18px #1f43a34d; font-size: 14px;
}
.aw-ball::before { content: ""; position: absolute; inset: 4px; border: 1px solid var(--aw-ball-ring); border-radius: 50%; pointer-events: none; }
/* 建议只改外观：值得看 = 实心蓝环；不值得看 = 灰色虚线环。不给文字、不给提示、不加角标。 */
.aw-ball[data-advice="good"]::before { border: 2px solid #ffffff; box-shadow: 0 0 0 2px #12327a inset; }
.aw-ball[data-advice="bad"]::before { border: 2px dashed #aab6c8; }
.aw-ball:hover { background: radial-gradient(circle at 30% 25%, #6198ff, #2b5dd7 60%, #1f43a3); }
.aw-fixed[data-dragging="1"] .aw-ball, .aw-title-row[data-dragging="1"] { cursor: grabbing; }
.aw-ball[data-state="paused"] { --aw-ball-ring: #c5d0e1; background: radial-gradient(circle at 30% 25%, #7286a3, #4b6181 60%, #364967); }
.aw-ball[data-state="connecting"]::before { border-style: dotted; }
.aw-ball[data-state="offline"] { --aw-ball-ring: #d0d6df; background: radial-gradient(circle at 30% 25%, #788497, #546174 60%, #404d60); }
.aw-ball[data-state="offline"]::before { border-inline-color: transparent; }
/* 未配置模型 Key：入口转灰但仍可打开（采集与基础分类照常工作）。 */
.aw-ball[data-state="nokey"] { --aw-ball-ring: #c9d2de; background: radial-gradient(circle at 30% 25%, #7d8797, #586373 60%, #414b59); }
.aw-ball[data-verify="1"]::after { content: ""; position: absolute; top: 4px; right: 5px; width: 11px; height: 11px; border-radius: 50%; background: #ffd179; border: 2px solid #234a9e; animation: aw-result-arrived .48s ease-out 1; }
@keyframes aw-result-arrived { 0% { transform: scale(.65); } 55% { transform: scale(1.3); } 100% { transform: scale(1); } }
.aw-ball-count { font-size: 21px; font-weight: 730; line-height: 1.1; font-variant-numeric: tabular-nums; }
.aw-ball[data-value="999+"] .aw-ball-count { font-size: 17px; }
.aw-ball-topic { white-space: nowrap; font-size: 11px; line-height: 1.35; }
.aw-drawer {
  position: absolute; right: var(--drawer-right, 0px); bottom: 0; width: min(var(--drawer-width, 396px), 100vw); height: 100vh; height: 100dvh; background: var(--aw-bg);
  border-left: 1px solid var(--aw-line); box-shadow: -4px 0 16px rgba(24, 28, 36, .08);
  display: flex; flex-direction: column; pointer-events: auto; z-index: 2; overflow-wrap: anywhere; container: aw-drawer / inline-size;
}
.aw-drawer[hidden] { display: none; }
.aw-resize { position: absolute; inset: 0 auto 0 -5px; width: 10px; z-index: 1; cursor: ew-resize; touch-action: none; }
.aw-resize:hover, .aw-resize[data-resizing], .aw-resize:focus-visible { background: var(--aw-blue-line); }
.aw-head { background: var(--aw-blue-wash); color: var(--aw-ink); padding: 10px 16px 0; border-bottom: 1px solid var(--aw-blue-line); }
.aw-title-row { cursor: grab; touch-action: none; user-select: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.aw-title { font-size: var(--aw-title-size); line-height: 1.35; font-weight: 760; }
.aw-brand-kicker { color: #45628c; font-size: var(--aw-small); line-height: 1.25; }
.aw-close { border: 0; background: transparent; cursor: pointer; font: inherit; font-size: var(--aw-title-size); color: var(--aw-ink); min-width: 36px; min-height: 36px; }
.aw-chips { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 5px; }
/* 缺配置时的常驻提示：文字说明影响与下一步，颜色只是辅助（设计规范 §3、§6）。 */
.aw-note { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 8px 0 0; padding: 6px 8px; border: 1px solid var(--aw-blue-line); border-radius: 6px; background: #fff; font-size: var(--aw-small); color: var(--aw-ink); }
.aw-note[hidden] { display: none; }
.aw-note-text { flex: 1 1 190px; }
.aw-note-btn { background: transparent; border: 0; color: var(--aw-accent); font: inherit; min-height: 32px; padding: 0 4px; cursor: pointer; text-decoration: underline; }
.aw-chips:empty { display: none; }
.aw-chip { border-radius: 4px; padding: 1px 6px; font-size: var(--aw-small); background: var(--aw-hover); color: var(--aw-secondary); font-variant-numeric: tabular-nums; }
.aw-chip[data-mode="synthetic"] { background: #fde4c8; color: #8a4a08; }
.aw-chip[data-mode="mixed"] { background: #e6e0fb; color: #45318f; }
.aw-chip[data-tone="warn"] { background: #ffe1d6; color: #9a3412; }
.aw-body { flex: 1; min-height: 0; overflow-y: auto; overscroll-behavior: contain; padding: 16px 16px 24px; }
.aw-sec { padding: 0 0 16px; margin: 0 0 16px; border-bottom: 1px solid var(--aw-line); }
.aw-sec > h2 { font-size: var(--aw-heading); line-height: 1.42; font-weight: 700; margin-bottom: 8px; text-wrap: balance; }
.aw-kv { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.9fr); gap: 4px 12px; font-variant-numeric: tabular-nums; }
.aw-kv dt { color: var(--aw-secondary); }
.aw-kv dd { color: #262c36; word-break: break-word; }
.aw-muted { color: var(--aw-secondary); }
/* 等接口时的骨架：先把框架立住，别让这一块是空的（概览页的三块来自 mine profile）。 */
.aw-skel { display: flex; flex-direction: column; gap: 8px; margin-top: 6px; }
.aw-skel-line { height: 12px; border-radius: 4px; background: linear-gradient(90deg, #e3ebf6 25%, #f2f6fb 37%, #e3ebf6 63%); background-size: 400% 100%; animation: awSkelShimmer 1.4s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) { .aw-skel-line { animation: none; } }
@keyframes awSkelShimmer { 0% { background-position: 100% 0; } 100% { background-position: 0 0; } }
.aw-warn { color: #9a3412; }
.aw-bar-row, .aw-diff { display: grid; grid-template-columns: minmax(0, 1fr) minmax(20px, 1fr) auto; align-items: center; gap: 8px; margin: 4px 0; }
.aw-bar-label { color: var(--aw-ink); }
.aw-bar-track { background: var(--aw-hover); border-radius: 3px; height: 9px; overflow: hidden; }
.aw-bar-fill { height: 100%; background: var(--aw-accent); border-radius: 3px; }
.aw-bar-val { text-align: right; color: var(--aw-secondary); font-variant-numeric: tabular-nums; white-space: nowrap; }
.aw-diff-mid { position: relative; height: 9px; background: var(--aw-hover); border-radius: 3px; }
.aw-diff-mid::after { content: ""; position: absolute; left: 50%; top: -2px; bottom: -2px; width: 1px; background: var(--aw-control-line); }
.aw-diff-pos, .aw-diff-neg { position: absolute; top: 0; height: 100%; border-radius: 3px; }
.aw-diff-pos { background: #4c9a63; left: 50%; }
.aw-diff-neg { background: #c6663f; right: 50%; }
.aw-alert { border-left: 3px solid #e0b34a; padding: 5px 0 5px 8px; margin-bottom: 7px; }
.aw-alert[data-sev="warn"] { border-color: #c9622f; }
.aw-alert-title { font-weight: 700; }
.aw-alert-detail { color: var(--aw-secondary); }
.aw-alert-sug { color: #2c5f43; margin-top: 2px; }
.aw-ev { display: flex; flex-direction: column; gap: 1px; margin-top: 3px; }
.aw-ev a { color: var(--aw-accent); text-decoration: underline; overflow-wrap: anywhere; }
.aw-ev a:hover { text-decoration: underline; }
.aw-notes { background: var(--aw-hover); border-radius: 6px; padding: 6px 8px; color: var(--aw-secondary); }
.aw-notes li { margin-left: 14px; }
.aw-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.aw-field { display: flex; flex-direction: column; gap: 5px; }
.aw-input, .aw-select {
  width: 100%; max-width: 100%; min-height: 36px; border: 1px solid var(--aw-control-line); border-radius: 6px; padding: 4px 8px;
  font: inherit; background: var(--aw-surface); color: var(--aw-ink); resize: vertical;
}
.aw-btn {
  border: 1px solid var(--aw-control-line); background: #fff; color: #2c323c; border-radius: 6px; padding: 4px 9px;
  font: inherit; min-height: 36px; cursor: pointer;
}
.aw-btn:hover { background: var(--aw-hover); }
.aw-btn[data-primary="1"] { background: var(--aw-accent); border-color: var(--aw-accent); color: #fff; }
.aw-btn[data-primary="1"]:hover { background: #1e438f; }
.aw-btn[data-danger="1"] { color: #9a3412; border-color: #e8c3b1; }
.aw-btn:disabled { opacity: .55; cursor: default; }
.aw-status { margin-top: 8px; font-size: var(--aw-small); color: var(--aw-secondary); }
.aw-status:empty { margin: 0; }
.aw-sug-item { border-top: 1px dashed var(--aw-line); padding-top: 5px; margin-top: 5px; }
.aw-sug-title { font-weight: 700; }
.aw-foot { font-size: var(--aw-small); color: var(--aw-secondary); margin-top: 4px; }
.aw-body[hidden] { display: none; }
.aw-tabs { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
.aw-tabs[hidden] { display: none; }
.aw-tab { flex: 1 1 auto; max-width: 100%; }
.aw-verify-pane { padding: 0; overflow: hidden; }
.aw-recent { list-style: none; }
.aw-recent li + li { border-top: 1px solid var(--aw-line); }
.aw-recent-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 10px; align-items: center; padding: 9px 4px; color: var(--aw-ink); }
a.aw-recent-row { text-decoration: none; }
a.aw-recent-row:hover, a.aw-recent-row:focus-visible { background: var(--aw-hover); }
.aw-recent-title { font-weight: 650; }
.aw-recent-meta { grid-column: 1; color: var(--aw-secondary); font-size: var(--aw-small); }
.aw-recent-arrow { grid-column: 2; grid-row: 1 / span 2; color: var(--aw-secondary); }
.aw-goal-edit { margin-top: 7px; }
.aw-kv code { font-size: inherit; }
.aw-api-help { margin-top: 6px; overflow-wrap: anywhere; }
.aw-tab { border: 0; border-bottom: 2px solid transparent; background: transparent; color: var(--aw-secondary); padding: 4px 8px; font: inherit; font-size: var(--aw-small); min-height: 36px; cursor: pointer; }
.aw-tab[data-active="1"] { border-color: var(--aw-accent); color: var(--aw-accent); font-weight: 700; }
.aw-head [data-role="tabs"] .aw-tab:not([data-active="1"]) { color: #45628c; }
.aw-head [data-role="observationTabs"] { background: var(--aw-bg); margin: 0 -16px; padding: 2px 16px 0; }
.aw-head [data-role="tabs"] :focus-visible, .aw-head .aw-close:focus-visible { outline-offset: -2px; }
.aw-wrap :focus-visible { outline: 2px solid var(--aw-accent); outline-offset: 2px; }
.aw-size-options { border: 0; margin-top: 8px; }
.aw-size-options legend { margin-bottom: 8px; }
.aw-size-options label { display: inline-flex; gap: 8px; align-items: center; min-height: 36px; padding: 0 8px; cursor: pointer; }
.aw-size-options input { accent-color: var(--aw-accent); }
.aw-context { font-size: var(--aw-small); color: var(--aw-secondary); margin-bottom: 12px; }
.aw-explanation { margin: 4px 0 12px; color: var(--aw-secondary); font-size: var(--aw-small); }
.aw-comparison + .aw-comparison { margin-top: 16px; }
.aw-observation { background: var(--aw-blue-panel); color: var(--aw-ink); border: 1px solid var(--aw-line); border-block-start: 3px solid #88aff0; padding: 16px; margin: 8px 0 24px; }
.aw-observation > h2 { color: #45628c; font-size: var(--aw-small); font-weight: 650; }
.aw-observation .aw-btn { margin-top: 10px; background: var(--aw-blue-wash); border-color: var(--aw-control-line); color: var(--aw-accent); }
.aw-observation .aw-btn:hover { background: var(--aw-hover); }
.aw-observation-freshness { margin-top: 4px; }
.aw-observation-freshness:not(:empty) { color: var(--aw-secondary); }
.aw-detail-body .aw-sec > h2 { padding-bottom: 8px; border-bottom: 1px solid var(--aw-line); }
.aw-detail-body .aw-sec:focus { outline: 2px solid var(--aw-accent); outline-offset: -2px; }
.aw-detail-body .aw-kv { row-gap: 8px; }
.aw-detail-body .aw-kv + .aw-explanation { margin-top: 8px; }
.aw-service-frame { display: block; width: 100%; height: 190px; border: 1px solid var(--aw-line); margin-top: 8px; }
.aw-page-title { font-size: calc(26px * var(--aw-scale)); line-height: 1.3; margin: 4px 0 12px; }
.aw-evidence-return { background: transparent; border: 0; color: var(--aw-accent); font: inherit; min-height: 36px; cursor: pointer; }
.aw-evidence-index { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 12px; }
.aw-evidence-index .aw-btn { font-size: var(--aw-small); background: transparent; }
.aw-evidence-top { display: none; width: 36px; height: 36px; border: 0; border-radius: 6px; background: transparent; color: var(--aw-accent); font: inherit; font-size: 17px; cursor: pointer; }
.aw-evidence-top:hover { background: var(--aw-hover); }
.aw-footer[data-evidence] { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px; padding-block: 4px; }
.aw-footer[data-evidence] .aw-evidence-top { display: block; visibility: hidden; }
.aw-footer[data-evidence][data-scrolled] .aw-evidence-top { visibility: visible; }
.aw-evidence-pane [data-evidence] { scroll-margin-block-start: 12px; }
.aw-metric-guide + .aw-metric-guide { border-top: 1px solid var(--aw-line); }
.aw-metric-guide summary { cursor: pointer; padding-block: 8px; min-height: 36px; font-weight: 650; }
.aw-metric-guide .aw-kv { margin-bottom: 12px; }
@container aw-drawer (max-width: 360px) {
  .aw-bar-row, .aw-diff { grid-template-columns: minmax(0, 1fr) auto; }
  .aw-bar-track, .aw-diff-mid { grid-column: 1 / -1; grid-row: 2; }
}
@media (prefers-reduced-motion: reduce) { .aw-ball { transition: none; } .aw-ball::after { animation: none !important; } }

.aw-ev a[data-role="search-link"] { color: #8a4a08; border-bottom: 1px dashed #c9a06a; }
`;

  const ui = {
    open: false, status: null, profile: null, online: null, goalBusy: false, actionMsg: "",
    goalDraft: "", goalMode: null, goalEditing: false, goalMessage: "", savedGoal: null,
    profileSeq: 0, profileBusy: false, profileUnavailable: false, refreshBusy: false,
    renderedFp: "", renderSeq: 0, drawing: false,
    // 建议外观：值来自 /api/mine/ball 的 ball，约束（可见时长/冷却）也由那条响应下发
    advice: null, adviceKey: null, adviceSince: 0, advicePolicy: null,
    adviceShownItems: null, adviceSessionCount: 0, adviceLastAt: 0,
    adviceBusy: false, adviceTimer: null,
    streamOverview: null, streamOverviewAt: 0, overviewPromise: null,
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
    ".aw-concl { font-size: calc(22px * var(--aw-scale)); font-weight: 750; line-height: 1.45; text-wrap: balance; }",
    ".aw-concl.aw-muted { font-weight: 400; margin-top: 4px; }",
    ".aw-details { border-block: 1px solid var(--aw-line); margin-bottom: 16px; }",
    ".aw-details > summary { cursor: pointer; padding: 8px 0; min-height: 36px; color: var(--aw-accent); font-weight: 700; }",
    ".aw-detail-body { padding: 8px 0 16px; }",
    ".aw-detail-body .aw-sec { padding: 16px 12px; margin: 0 0 20px; background: var(--aw-surface); border: 1px solid var(--aw-line); }",
    ".aw-detail-body .aw-sec:last-child { margin-bottom: 0; }",
    ".aw-rec { border-top: 1px dashed var(--aw-line); padding-top: 6px; margin-top: 6px; }",
    ".aw-rec a { display: block; color: var(--aw-ink); text-decoration: none; font-weight: 700; font-size: var(--aw-text); overflow-wrap: anywhere; }",
    ".aw-rec a:hover, .aw-rec a:focus-visible { background: var(--aw-hover); }",
    ".aw-rec-src { font-size: var(--aw-small); color: var(--aw-secondary); margin-top: 4px; }",
    ".aw-rec-why { margin-top: 4px; }",
    ".aw-footer { border-top: 1px solid var(--aw-line); color: var(--aw-secondary); font-size: var(--aw-small); padding: 8px 16px; }",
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
    '<div class="aw-resize" data-role="resizeHandle" role="separator" aria-orientation="vertical" aria-label="调整抽屉宽度" aria-controls="aw-drawer" tabindex="0"></div>' +
    '<div class="aw-head">' +
    '<div class="aw-title-row" data-role="dragHandle"><div><p class="aw-brand-kicker">推荐与内容观察</p><h1 class="aw-title" translate="no">AI Watcher</h1></div>' +
    '<button class="aw-close" data-role="close" type="button" aria-label="收起">×</button></div>' +
    '<div class="aw-chips" data-role="chips"></div>' +
    '<p class="aw-note" data-role="clientNotice" hidden></p>' +
    '<nav class="aw-tabs" aria-label="观察窗页面" data-role="tabs"></nav>' +
    '<nav class="aw-tabs" aria-label="推荐观察视图" data-role="observationTabs" hidden></nav>' +
    "</div>" +
    '<div class="aw-body" data-role="profilePane"><div data-role="body"></div></div>' +
    '<div class="aw-body" data-role="analysisPane" hidden></div>' +
    '<div class="aw-body aw-evidence-pane" data-role="evidencePane" hidden></div>' +
    '<div class="aw-body aw-verify-pane" data-role="verifyPane" hidden></div>' +
    '<div class="aw-body" data-role="settingsPane" hidden><div data-role="goalSlot"></div><div data-role="displaySlot"></div><div data-role="verifyReminderSlot"></div><div data-role="apiSlot"></div><div data-role="dataSlot"></div><div data-role="feedbackSlot"></div></div>' +
    '<div class="aw-footer" data-role="footer"><span data-role="footerText"></span>' +
    '<button class="aw-evidence-top" data-role="evidence-top" type="button" aria-label="返回顶部" title="返回顶部">↑</button></div>' +
    "</aside>";

  for (const el of wrap.querySelectorAll("[data-role]")) nodes[el.dataset.role] = el;

  const textSizes = { standard: "标准", large: "大", largest: "特大" };
  const textSizeKey = "aiwatcher_text_size";
  const textSizeManualKey = "aiwatcher_text_size_manual";
  const verifyModeKey = "aiwatcher_verify_mode";
  const verifyModes = {
    light: { label: "轻度", desc: "仅在悬浮球显示数量，不自动弹出，减少打扰。" },
    standard: { label: "标准", desc: "发现明确有出入或来源矛盾时自动展开提醒。" },
    guardian: { label: "强护航", desc: "更早开始核验、大字号与白话提示，发现可疑说法及时展开。" },
  };

  function renderVerifyReminderSettings() {
    const key = "aiwatcher_verify_muted_kinds";
    const sec = section("事实核验提醒");
    const choices = h("fieldset", "aw-size-options");
    choices.appendChild(h("legend", null, "允许自动展开的说法"));
    const status = h("p", "aw-status");
    status.setAttribute("role", "status");
    const inputs = new Map();
    let muted = [];
    const apply = (value) => {
      muted = Array.isArray(value) ? value : [];
      for (const [kind, input] of inputs) input.checked = !muted.includes(kind);
    };
    for (const [kind, name] of [["number", "数字"], ["time", "时间"], ["event", "事件"], ["causal", "因果"], ["quote", "引述"]]) {
      const label = h("label");
      const input = h("input");
      input.type = "checkbox";
      input.value = kind;
      inputs.set(kind, input);
      label.append(input, document.createTextNode(name));
      choices.appendChild(label);
    }
    choices.disabled = true;
    choices.addEventListener("change", async ({ target }) => {
      choices.disabled = true;
      try {
        const saved = (await chrome.storage.local.get(key))[key];
        const next = new Set(Array.isArray(saved) ? saved : []);
        if (target.checked) next.delete(target.value);
        else next.add(target.value);
        await chrome.storage.local.set({ [key]: [...next] });
        apply([...next]);
        status.textContent = "提醒设置已保存";
      } catch {
        apply(muted);
        status.textContent = "提醒设置保存失败，请重试";
      } finally {
        choices.disabled = false;
      }
    });
    chrome.storage.local.get(key).then((data) => {
      apply(data[key]);
      choices.disabled = false;
    }).catch(() => { status.textContent = "暂时无法读取提醒设置"; });
    chrome.storage.onChanged?.addListener((changes, area) => {
      if (area === "local" && changes[key]) apply(changes[key].newValue);
    });
    sec.append(choices, status);
    nodes.verifyReminderSlot.appendChild(sec);
  }

  function renderDisplaySettings() {
    const sec = section("显示设置");
    const choices = h("fieldset", "aw-size-options");
    choices.appendChild(h("legend", null, "文字大小"));
    const status = h("p", "aw-status");
    status.setAttribute("role", "status");

    const modeChoices = h("fieldset", "aw-size-options");
    modeChoices.dataset.role = "verify-mode-options";
    modeChoices.appendChild(h("legend", null, "核验护航模式"));
    const modeDesc = h("p", "aw-explanation");
    modeDesc.dataset.role = "verify-mode-desc";
    const modeStatus = h("p", "aw-status");
    modeStatus.setAttribute("role", "status");

    let textSizeManual = false;
    let lastServerTextSize = null;
    let currentVerifyMode = "standard";
    const linkedSizeFor = (mode) => (mode === "guardian" ? "large" : "standard");

    function apply(size) {
      const valid = Object.hasOwn(textSizes, size) ? size : "standard";
      wrap.dataset.textSize = valid;
      serviceEditor?.frame.contentWindow?.postMessage({ type: "aw-service-size", size: valid }, serviceEditor.origin);
      for (const input of choices.querySelectorAll("input")) input.checked = input.value === valid;
    }
    function applyVerifyMode(mode) {
      const valid = Object.hasOwn(verifyModes, mode) ? mode : "standard";
      currentVerifyMode = valid;
      for (const input of modeChoices.querySelectorAll("input")) input.checked = input.value === valid;
      modeDesc.textContent = verifyModes[valid].desc;
    }
    for (const [size, name] of Object.entries(textSizes)) {
      const label = h("label");
      const input = h("input");
      Object.assign(input, { type: "radio", name: "aw-text-size", value: size });
      label.append(input, document.createTextNode(name));
      choices.appendChild(label);
    }
    for (const [mode, meta] of Object.entries(verifyModes)) {
      const label = h("label");
      const input = h("input");
      Object.assign(input, { type: "radio", name: "aw-verify-mode", value: mode });
      label.append(input, document.createTextNode(meta.label));
      modeChoices.appendChild(label);
    }
    let changed = false;
    let modeChanged = false;
    choices.addEventListener("change", async (event) => {
      const size = event.target.value;
      changed = true;
      textSizeManual = true;
      lastServerTextSize = size;
      apply(size);
      status.textContent = "";
      try {
        await chrome.storage.local.set({ [textSizeKey]: size, [textSizeManualKey]: true });
      } catch {
        if (wrap.dataset.textSize === size) status.textContent = "文字大小已调整，暂时无法保存。";
      }
      void send({ type: "displaySettingsSet", text_size: size });
    });
    async function setVerifyMode(mode) {
      const valid = Object.hasOwn(verifyModes, mode) ? mode : "standard";
      modeChanged = true;
      applyVerifyMode(valid);
      const storagePatch = { [verifyModeKey]: valid };
      if (textSizeManual !== true) {
        const linked = linkedSizeFor(valid);
        apply(linked);
        storagePatch[textSizeKey] = linked;
      }
      modeStatus.textContent = "";
      let localOk = true;
      try {
        await chrome.storage.local.set(storagePatch);
      } catch {
        localOk = false;
      }
      const res = await send({ type: "verifySettingsSet", mode: valid });
      if (res?.ok) {
        modeStatus.textContent = localOk ? "护航模式已保存" : "护航模式已更新，本地存储写入失败";
      } else {
        modeStatus.textContent = localOk ? "护航模式已保存，本地服务暂未同步" : "护航模式切换失败，请重试";
      }
      return res;
    }
    applyVerifyModeSetting = setVerifyMode;
    modeChoices.addEventListener("change", (event) => {
      void setVerifyMode(event.target.value);
    });
    apply("standard");
    applyVerifyMode("standard");
    Promise.all([
      chrome.storage?.local?.get(textSizeKey).catch(() => ({})),
      chrome.storage?.local?.get(textSizeManualKey).catch(() => ({})),
      chrome.storage?.local?.get(verifyModeKey).catch(() => ({})),
    ]).then(async ([sizeSaved, manualSaved, modeSaved]) => {
      if (manualSaved?.[textSizeManualKey] === true) textSizeManual = true;
      const hasSavedMode = Object.hasOwn(verifyModes, modeSaved?.[verifyModeKey]);
      const hasSavedSize = Object.hasOwn(textSizes, sizeSaved?.[textSizeKey]);
      if (!modeChanged && hasSavedMode) applyVerifyMode(modeSaved[verifyModeKey]);
      if (!changed) {
        if (hasSavedSize) apply(sizeSaved[textSizeKey]);
        else if (textSizeManual !== true && hasSavedMode) apply(linkedSizeFor(modeSaved[verifyModeKey]));
      }
      const remote = await send({ type: "verifySettingsGet" });
      if (!remote?.ok || !Object.hasOwn(verifyModes, remote.data?.mode)) return;
      if (modeChanged || hasSavedMode) {
        if (remote.data.mode !== currentVerifyMode) void send({ type: "verifySettingsSet", mode: currentVerifyMode });
        return;
      }
      applyVerifyMode(remote.data.mode);
      const patch = { [verifyModeKey]: remote.data.mode };
      if (textSizeManual !== true && !changed && !hasSavedSize) {
        const linked = linkedSizeFor(remote.data.mode);
        apply(linked);
        patch[textSizeKey] = linked;
      }
      try { await chrome.storage?.local?.set(patch); } catch { /* 忽略同步缓存失败 */ }
    }).catch(() => {});
    chrome.storage?.onChanged?.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes[textSizeManualKey]) textSizeManual = changes[textSizeManualKey].newValue === true;
      if (changes[textSizeKey]) apply(changes[textSizeKey].newValue);
      if (changes[verifyModeKey]) {
        const nextMode = changes[verifyModeKey].newValue;
        applyVerifyMode(nextMode);
        if (textSizeManual !== true && !changes[textSizeKey]) apply(linkedSizeFor(nextMode));
      }
    });
    syncDisplaySizeFromServer = async () => {
      const res = await send({ type: "displaySettingsGet" });
      const next = res?.ok ? res.data?.text_size : null;
      if (!Object.hasOwn(textSizes, next) || next === lastServerTextSize) return;
      lastServerTextSize = next;
      if (wrap.dataset.textSize !== next) {
        apply(next);
        try { await chrome.storage?.local?.set({ [textSizeKey]: next }); } catch {}
      }
    };
    void syncDisplaySizeFromServer();
    sec.append(choices, status, modeChoices, modeDesc, modeStatus);
    nodes.displaySlot.appendChild(sec);
  }

  let selectedTab = "profile";
  let observationView = "profile";
  let profileScroll = 0;
  let evidencePageScroll = 0;
  let renderVerify = null;
  let applyVerifyModeSetting = null;
  let syncDisplaySizeFromServer = null;
  const verifyCloseListeners = new Set();
  let serviceEditor = null;
  let serviceEditorPending = false;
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
    const evidenceWasHidden = nodes.evidencePane.hidden;
    const hideEvidence = !observing || observationView !== "evidence";
    if (!evidenceWasHidden && hideEvidence) evidencePageScroll = nodes.evidencePane.scrollTop;
    nodes.evidencePane.hidden = hideEvidence;
    if (evidenceWasHidden && !hideEvidence) nodes.evidencePane.scrollTop = evidencePageScroll;
    nodes.footer.toggleAttribute("data-evidence", !hideEvidence);
    updateEvidenceTop();
    nodes.settingsPane.hidden = id !== "settings";
    if (id !== "settings") closeServiceEditor();
    nodes.verifyPane.hidden = id !== "verify";
    updateNav(tabs, id);
    updateNav(observationTabs, observationView);
    // 切回概览：这块上次可能因为"看不见"没有取数，这时补一次（取过就不再取）
    if (ui.open && id === "profile" && observationView === "profile") {
      const overviewHost = nodes.body.querySelector('[data-role="stream-overview"]');
      if (overviewHost && overviewHost.dataset.present !== "1") void fillStreamOverview(overviewHost);
    }
    try {
      if (showingAnalysis) analysisApi.render(nodes.analysisPane);
      else analysisApi?.stop?.();
    } catch { /* 浏览分析出错时其它页面仍可用 */ }
    if (ui.open && id === "verify") renderVerify?.();
  }

  tabButton(nodes.tabs, tabs, "profile", "推荐观察", () => switchTab("profile"));
  tabButton(nodes.tabs, tabs, "verify", "内容核验", () => switchTab("verify"));
  tabButton(nodes.tabs, tabs, "settings", "用户设置", () => switchTab("settings"));
  for (const [id, label] of [["profile", "概览"], ["analysis", "浏览分析"], ["evidence", "统计依据"]]) {
    if (id === "analysis" && typeof analysisApi?.render !== "function") continue;
    tabButton(nodes.observationTabs, observationTabs, id, label, () => {
      observationView = id;
      switchTab("profile");
    });
  }
  switchTab("profile");

  globalThis.__aiWatcherDrawer = {
    mountVerify(render) { renderVerify = render; },
    isVerifyVisible: () => ui.open && selectedTab === "verify",
    openVerify: () => setOpen(true, "verify"),
    onCloseVerify(listener) {
      if (typeof listener === "function") verifyCloseListeners.add(listener);
    },
    setVerifyMode(mode) {
      return applyVerifyModeSetting ? applyVerifyModeSetting(mode) : Promise.resolve({ ok: false });
    },
    setVerifyCount(count) {
      const badge = count ? "1" : "0";
      if (nodes.ball.dataset.verify !== badge) {
        nodes.ball.dataset.verify = badge;
        renderBall();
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

  const pct = (x) => Number.isFinite(x) ? Number((x * 100).toFixed(2)) + "%" : "—";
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
    if (title && a.textContent !== a.title) a.setAttribute("aria-label", a.title);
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
  const DATA_LABELS = { real: "真实记录", synthetic: "演示数据", mixed: "含演示数据", empty: "暂无记录" };
  const observationByRule = {
    output_concentration: ["最近的推荐主要集中在少数主题。", "distribution"],
    goal_gap: ["最近的推荐和你设置的目标有些不同。", "comparison"],
    behavior_gap: ["最近的推荐与你主动浏览的内容有所不同。", "comparison"],
    repeat_heavy: ["最近的推荐里多次出现相同的内容。", "metrics"],
    source_concentration: ["最近的推荐较多来自同一来源。", "metrics"],
    narrowing: ["与前一段时间相比，最近的推荐主题更集中。", "alerts"],
  };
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

  // ---- 缺配置提示 ----
  // 只看状态接口给的凭据状态（missing/locked/configured/disabled），不涉及密钥本身。
  function credentialState() {
    const credentials = ui.status?.ai?.credentials;
    return { model: credentials?.model ?? "unknown", search: credentials?.search ?? "unknown" };
  }
  const needsModelKey = () => ["missing", "locked"].includes(credentialState().model);

  function openCredentialSettings() {
    switchTab("settings");
    if (ui.status?.managed_by_app === true) {
      const help = nodes.apiSlot?.querySelector('[data-role="service-help"]');
      if (help) {
        help.open = true;
        help.querySelector("summary")?.focus?.();
        help.scrollIntoView?.({ block: "nearest" });
        return;
      }
    }
    const entry = nodes.apiSlot?.querySelector('[data-role="open-service-settings"]');
    entry?.focus?.();
  }

  // 抽屉顶部常驻提示：只在确实缺配置时出现，说明影响了什么、下一步做什么。
  function renderClientNotice() {
    const note = nodes.clientNotice;
    if (!note) return;
    const { model, search } = credentialState();
    const managed = ui.status?.managed_by_app === true;
    const text = managed
      ? (model === "locked" ? "模型服务凭据暂不可用，请回到 AI Watcher 桌面端「服务连接」重新配置。"
        : model === "missing" ? "还没配置模型服务：标注与叙述暂用基础分类，请回到 AI Watcher 桌面端「服务连接」配置。"
          : search === "locked" ? "来源检索凭据暂不可用，请回到 AI Watcher 桌面端「服务连接」重新配置。"
            : search === "missing" ? "检索未配置：内容核验多半只能给出「待补证」，请回到 AI Watcher 桌面端「服务连接」配置。"
              : "")
      : (model === "locked" ? "模型 Key 已保存，但本机密钥不可用，需要重新录入。"
        : model === "missing" ? "还没配置模型 Key：标注与叙述暂用关键词分析。"
          : search === "locked" ? "检索 Key 已保存，但本机密钥不可用，需要重新录入。"
            : search === "missing" ? "检索未配置：内容核验多半只能给出「待补证」。"
              : "");
    if (!text) {
      if (!note.hidden) note.replaceChildren();
      note.hidden = true;
      delete note.dataset.text;
      return;
    }
    note.hidden = false;
    const cacheKey = (managed ? "app:" : "cli:") + text;
    if (note.dataset.text === cacheKey) return;
    const button = h("button", "aw-note-btn", managed ? "查看说明" : "去配置");
    button.type = "button";
    button.addEventListener("click", openCredentialSettings);
    note.replaceChildren(h("span", "aw-note-text", text), button);
    note.dataset.text = cacheKey;
  }

  // ---- ball ----
  // 建议外观（看/不看）只改环的边框，不写文字、不加角标。
  // 只读 /api/mine/ball：服务端在那条路径上不算说话层（LLM），所以可以按秒级轮询。
  // 页面上"这条够不够格表态"由服务端把关（只对当前这条曝光给值，且要求 visible_ms ≥ 3000）。
  const ADVICE_ACTIVE_MS = 1200; // 视频页、还没表态：证据可能马上到
  const ADVICE_WARMUP_MS = 400; // 球刚出现、还没到最短可见时长
  const ADVICE_IDLE_MS = 5000; // 已经显示 / 页面不适用

  function adviceWhyOff() {
    if (!ui.online) return "offline";
    if (ui.open) return "drawer_open";
    if (isPaused()) return "paused";
    if (!/\/video\/[Bb][Vv]/.test(location.pathname + location.search)) return "not_video_page";
    return null;
  }

  function adviceAllowedAt() {
    // 播放进度不作为判据：B 站视频页会自动播放，按进度判会把整条路挡死。
    return adviceWhyOff() === null;
  }

  function setAdvice(value) {
    const ball = nodes.ball;
    if (value) ball.dataset.advice = value;
    else delete ball.dataset.advice;
    ui.advice = value || null;
  }

  function adviceMinVisible() {
    return ui.advicePolicy?.ball_min_visible_ms ?? 3000;
  }

  function advicePollDelay() {
    if (ui.advice || adviceWhyOff()) return ADVICE_IDLE_MS;
    const waited = Date.now() - (ui.adviceSince ?? 0);
    return waited < adviceMinVisible() ? ADVICE_WARMUP_MS : ADVICE_ACTIVE_MS;
  }

  async function refreshAdvice() {
    if (ui.adviceBusy) return; // 上一轮还没回来：不叠加请求
    const why = adviceWhyOff();
    if (why) {
      // 只清外观，不清"这一页已经待了多久"：抽屉一开一关不该让它重新等 3 秒。
      host.dataset.adviceDebug = why;
      setAdvice(null);
      return;
    }
    const key = location.pathname;
    if (ui.adviceKey !== key) {
      ui.adviceKey = key;
      ui.adviceSince = Date.now();
    }
    // 球要先在页面上显示够久（默认 3000ms），不满足就等下一拍
    if (Date.now() - (ui.adviceSince ?? 0) < adviceMinVisible()) {
      host.dataset.adviceDebug = "warming";
      return;
    }

    ui.adviceBusy = true;
    try {
      const bvMatch = location.pathname.match(/\/video\/(BV[0-9A-Za-z]+)/i);
      const res = await send({ type: "mineBall", bvid: bvMatch ? bvMatch[1] : null }).catch(() => null);
      const data = res && res.ok ? res.data : null;
      if (data?.advice) ui.advicePolicy = data.advice;
      // 诊断用：判定三态 + 原因，写在宿主元素上，不写进界面
      host.dataset.adviceVerdict = (data?.verdict?.state ?? "?") + "/" + (data?.verdict?.reason ?? "?");
      if (data?.current) host.dataset.adviceVisible = String(data.current.visible_ms ?? "");

      const ballValue = data?.ball ?? null;
      if (!ballValue) {
        // 这一页已经给过（冷却内）：保持现状，不因为"当前这张卡换了"就把环摘掉——
        // 摘掉再戴上会闪，用户会以为结论变了。
        if (!ui.advice) host.dataset.adviceDebug = data ? "no_ball" : "no_service";
        return;
      }

      // 冷却：同一条内容 24 小时内只给一次；一轮会话最多 N 次；两次之间至少 GAP 秒
      const policy = ui.advicePolicy ?? {};
      const now = Date.now();
      const cooldownMs = (policy.cooldown_h ?? 24) * 3600000;
      const gapMs = (policy.min_gap_s ?? 60) * 1000;
      const shownItems = ui.adviceShownItems ?? (ui.adviceShownItems = new Map());
      const lastAt = shownItems.get(key);
      if (lastAt && now - lastAt < cooldownMs) {
        if (!ui.advice) host.dataset.adviceDebug = "cooldown";
        return;
      }
      if (ui.adviceSessionCount >= (policy.per_session_max ?? 5)) {
        if (!ui.advice) host.dataset.adviceDebug = "session_limit";
        return;
      }
      if (ui.adviceLastAt && now - ui.adviceLastAt < gapMs) {
        if (!ui.advice) host.dataset.adviceDebug = "gap";
        return;
      }
      setAdvice(ballValue);
      host.dataset.adviceDebug = "shown";
      ui.adviceShownItems.set(key, now);
      ui.adviceSessionCount = (ui.adviceSessionCount ?? 0) + 1;
      ui.adviceLastAt = now;
    } finally {
      ui.adviceBusy = false;
    }
  }

  // 自己调度而不是固定节拍：页面前几秒用 400ms 追，证据没到用 1.2s 追；
  // 数据刚落库（采集器上报成功）可以立刻插一次，不必等下一拍。
  function scheduleAdvice(delay) {
    if (ui.adviceTimer) clearTimeout(ui.adviceTimer);
    ui.adviceTimer = setTimeout(() => {
      refreshAdvice()
        .catch(() => {})
        .finally(() => {
          if (!ui.adviceBusy) scheduleAdvice(advicePollDelay());
        });
    }, Math.max(0, Number(delay) || 0));
  }

  function kickAdvice() {
    // 已经戴着环：这一页不会再给第二次（24 小时冷却），插队没有意义，
    // 也不去动那根 5 秒的计时器（动了就会被采集节拍一直推后，永远轮不到）。
    if (ui.advice) return;
    scheduleAdvice(0);
  }

  function renderBall() {
    const online = ui.online === true;
    const cap = captureState();
    const ball = nodes.ball;
    ball.dataset.offline = online ? "0" : "1";
    const noKey = needsModelKey();
    const state = ui.online === null ? "connecting" : !online ? "offline"
      : isPaused() ? "paused" : cap?.loadFailed ? "offline" : noKey ? "nokey" : "online";
    renderClientNotice();
    if (ball.dataset.state !== state) ball.dataset.state = state;
    const stateMark = { connecting: ["…", "连接中"], offline: ["–", online ? "采集异常" : "未连接"], paused: ["Ⅱ", "已暂停"] }[state];
    const visibleCount = Number(cap?.count) || 0;
    const countText = stateMark?.[0] ?? (visibleCount > 999 ? "999+" : String(visibleCount));
    const topic = ui.profile?.exposure?.available ? ui.profile.exposure.topics?.[0] : null;
    const ballText = stateMark?.[1] ?? (topic ? BALL_TOPIC_LABELS[topic.t] || "其他" : "待样本");
    if (ball.dataset.value !== countText || ball.dataset.label !== ballText) {
      ball.dataset.value = countText;
      ball.dataset.label = ballText;
      ball.replaceChildren(h("span", "aw-ball-count", countText), h("span", "aw-ball-topic", ballText));
    }
    const status = ui.online === null ? "正在连接本地服务…" : !online ? "本地服务未连接"
      : isPaused() ? "采集已暂停" : cap?.loadFailed ? "暂时无法记录浏览，请刷新页面" : "采集中";
    const mode = ui.profile?.data_mode ?? ui.status?.data_mode;
    const win = ui.profile?.window ?? ui.status?.window;
    const sampleCount = ui.profile?.window?.exposure_count ?? (mode === "empty" ? 0 : null);
    const hasVerification = ball.dataset.verify === "1";
    const mainTopic = state === "online" && topic ? " · 主要主题：" + label(topic.t) : "";
    ball.setAttribute("aria-label", "打开 AI Watcher，" + status + mainTopic + (noKey ? "，未配置模型 Key" : "") + (hasVerification ? "，有内容核验结果" : ""));
    nodes.caption.textContent = (online && mode
      ? status + " · " + (DATA_LABELS[mode] || "来源未知") + " · " + count(sampleCount) + " 次推荐曝光 · 近 " + (win?.days ?? 7) + " 天"
      : status) + mainTopic + (hasVerification ? " · 有核验结果" : "");
  }

  // ---- header chips ----
  function renderChips() {
    nodes.chips.textContent = "";
    const p = ui.profile;
    const hint = ui.online === false ? (p ? "本地服务未连接，正在显示上次结果" : "本地服务未连接")
      : isPaused() ? "采集已暂停" : captureState()?.loadFailed ? "暂时无法记录浏览，请刷新页面"
      : ui.profileUnavailable && p ? "暂时无法更新，正在显示上次结果" : "";
    if (hint) {
      const c = h("span", "aw-chip", hint);
      c.dataset.tone = "warn";
      nodes.chips.appendChild(c);
    }
    if (p?.window?.exposure_count && p.ai?.degraded) {
      const c = h("span", "aw-chip", "当前使用基础分类");
      c.dataset.tone = "warn";
      nodes.chips.appendChild(c);
    }
  }

  // ---- 观察条件 ----
  function renderConditions(body) {
    const p = ui.profile;
    const sec = section("观察条件");
    sec.dataset.evidence = "samples";
    if (!p) {
      sec.appendChild(h("div", "aw-muted", ui.online === false ? "本地服务未启动：没有可展示的观察条件。" : "暂时无法读取统计数据。"));
      body.appendChild(sec);
      return;
    }
    const w = p.window || {};
    sec.appendChild(kv([
      ["数据来源", (DATA_LABELS[p.data_mode] || "来源未知") + " · " + (p.data_mode || "—")],
      ["观察窗口", count(w.days) + " 天 · " + localTime(w.start) + " 至 " + localTime(w.end)],
      ["推荐样本", count(w.exposure_count) + " 次推荐曝光 · " + count(w.unique_items) + " 个不同内容"],
      ["会话数", count(w.session_count)],
      ["行为样本", count(w.action_count)],
      ["已识别主题", pct(w.known_topic_ratio) + " · 未识别 " + pct(w.unknown_topic_ratio)],
      ["页面来源", "首页 " + count(w.page_contexts && w.page_contexts.home) + " / 视频页 " + count(w.page_contexts && w.page_contexts.video_related) + " / 搜索 " + count(w.page_contexts && w.page_contexts.search)],
    ]));
    sec.appendChild(h("p", "aw-explanation", "推荐曝光统计首页和视频相关推荐中已记录的卡片。搜索结果另计，曝光次数不等于实际观看次数。"));
    sec.appendChild(h("div", "aw-foot", "生成时间 " + localTime(p.generated_at)));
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
    const status = h("div", "aw-status", [ui.goalMessage, goal?.analysis_pending && "正在更新目标对照…"].filter(Boolean).join(" "));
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
      sec.appendChild(status);
      body.appendChild(sec);
      return;
    }
    const form = h("div", "aw-field");
    const area = h("textarea", "aw-input");
    area.rows = 2;
    area.id = "aw-goal-text";
    area.name = "goal_text";
    area.dataset.role = "goal-input";
    area.setAttribute("aria-label", "想看什么");
    area.placeholder = "例如：两周内搞懂注意力机制";
    area.value = ui.goalDraft;
    area.addEventListener("input", () => { ui.goalDraft = area.value; });
    const row = h("div", "aw-row");
    const sel = h("select", "aw-select");
    sel.id = "aw-goal-intent";
    sel.name = "intent_mode";
    sel.setAttribute("aria-label", "浏览意图");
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
        status.textContent = "请输入目标。";
        return;
      }
      ui.goalBusy = true;
      for (const control of [area, sel, btn, cancel]) control.disabled = true;
      status.textContent = "正在保存…";
      const res = await send({ type: "goal", body: { goal_text: text, intent_mode: ui.goalMode, defer_analysis: true } });
      ui.goalBusy = false;
      if (res && res.ok) {
        const saved = res.data;
        // 请求中途取得的旧画像不能盖掉刚保存的目标。
        ui.profileSeq += 1;
        ui.profileBusy = false;
        ui.savedGoal = { present: true, text: saved.goal_text, intent_mode: saved.intent_mode,
          analysis_pending: saved.analysis_pending };
        ui.goalMessage = "目标已保存。";
        ui.goalEditing = false;
        ui.goalDraft = "";
        renderGoalSlot();
        nodes.goalSlot.querySelector('[data-role="edit-goal"]')?.focus({ preventScroll: true });
        await refreshProfile({ force: true });
      } else {
        ui.goalMessage = res?.status === 0 ? "暂时无法确认是否保存，请检查连接后刷新。草稿已保留。"
          : "未能保存，草稿已保留。请重试。";
        renderGoalSlot();
        nodes.goalSlot.querySelector('[data-role="goal-input"]')?.focus({ preventScroll: true });
      }
    });
    row.appendChild(btn);
    row.appendChild(cancel);
    const textLabel = h("label", null, "想看什么");
    textLabel.htmlFor = area.id;
    const intentLabel = h("label", null, "浏览意图");
    intentLabel.htmlFor = sel.id;
    form.append(textLabel, area, intentLabel, sel);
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
    sec.dataset.evidence = "distribution";
    const e = p && p.exposure;
    if (!p || !e || !e.available) {
      const why = (p && p.notes && p.notes[0]) || "样本还不够看分布";
      sec.appendChild(h("div", "aw-muted", profileNoteText(why)));
      body.appendChild(sec);
      return;
    }
    sec.appendChild(h("p", "aw-explanation", "这些占比显示已识别主题的推荐分布。条形按最高占比缩放，请以旁边的百分比为准。"));
    const rows = e.topics || [];
    sec.appendChild(bars(rows, "w"));
    body.appendChild(sec);
  }


  // ---- 对照 ----
  function diffRows(cmp, comparedName, comparedKey) {
    const box = h("div");
    box.appendChild(h("p", "aw-explanation", "每行用平台推荐的主题占比减去" + comparedName + "的占比。正值表示该主题在平台推荐中占比更高。"));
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
      row.appendChild(h("span", "aw-bar-val", (diff > 0 ? "+" : "") + Number((diff * 100).toFixed(2)) + " 个百分点"));
      mid.setAttribute("aria-hidden", "true");
      box.appendChild(row);
      box.appendChild(h("p", "aw-explanation", "平台推荐 " + pct(r.p) + " · " + comparedName + " " + pct(r[comparedKey])));
    }
    return box;
  }

  function renderCompare(body) {
    const p = ui.profile;
    const sec = section("浏览与推荐对照");
    sec.dataset.evidence = "comparison";
    if (!p) {
      sec.appendChild(h("div", "aw-muted", "暂时无法读取统计数据。"));
      body.appendChild(sec);
      return;
    }
    sec.appendChild(h("p", "aw-explanation", "主题分布差异用总变差距离 D 表示，范围是 0 到 1。0 表示两组主题占比相同，越接近 1，重合越少。"));
    const comparisons = [
      ["主动浏览", "u", p.behavior_cmp, p.behavior?.reason || "行为或主题样本不足，暂不能比较。"],
      ["用户目标", "g", p.goal_cmp, p.goal?.present ? "目标或主题样本不足，暂不能比较。" : "设置目标后可查看对照。"],
    ];
    for (const [name, key, comparison, reason] of comparisons) {
      const group = h("div", "aw-comparison");
      group.appendChild(h("strong", null, name + "与平台推荐"));
      if (name === "用户目标" && p.goal?.analysis_pending) {
        group.appendChild(h("p", "aw-explanation", "正在更新目标对照。"));
      }
      if (typeof comparison?.D === "number") {
        group.append(kv([["主题分布差异 D", count(comparison.D)]]), diffRows(comparison, name, key));
      } else {
        group.appendChild(h("p", "aw-explanation", reason));
      }
      sec.appendChild(group);
    }
    body.appendChild(sec);
  }

  // ---- 提醒 + 建议 ----
  function profileNoteText(note) {
    if (note.startsWith("阈值为演示校准值（")) return "结论仅适用于已记录的样本，不构成心理或社会诊断。";
    if (note.startsWith("前一窗口曝光不足")) return "上一统计时段的推荐记录不足或主题识别率过低，暂时无法比较变化。";
    if (note.startsWith("未启用前一窗口")) return "本次统计仅覆盖当前时段。";
    if (note.startsWith("未设置目标")) return "设置目标后，可以查看推荐内容与目标的对照。";
    if (note.startsWith("目标未匹配到已知主题")) return "暂未识别出目标对应的主题，无法与推荐内容对照。";
    return note
      .replace(/：(?:曝光画像|主题分布)不可用，.*不评估。$/, "，暂时无法分析推荐主题。")
      .replace(/：behavior_gap 不评估。$/, "。")
      .replace(/（你自己主动搜的），按契约 §10\.1 不计入曝光画像 P、熵、重复率与来源集中度。$/, "，搜索结果单独统计。");
  }

  function renderAlerts(body) {
    const p = ui.profile;
    const sec = section("统计口径与提醒依据");
    sec.dataset.evidence = "alerts";
    const alerts = (p && p.alerts) || [];
    const notes = (p?.notes || []).map(profileNoteText);
    if (alerts.length === 0) {
      sec.appendChild(h("div", "aw-muted", "当前没有触发提醒。"));
      if (notes.length === 0) {
        sec.appendChild(h("div", "aw-muted", p ? "当前没有可展示的提醒。" : "暂时无法读取统计数据。"));
      } else {
        const ul = h("ul", "aw-notes");
        for (const note of notes) ul.appendChild(h("li", null, note));
        sec.appendChild(ul);
      }
    } else {
      for (const alert of alerts) {
        const box = h("div", "aw-alert");
        box.dataset.sev = alert.severity || "info";
        box.appendChild(h("div", "aw-alert-title", alert.title || "提醒"));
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
        sec.appendChild(box);
      }
    }
    if (alerts.length > 0 && notes.length) {
      const ul = h("ul", "aw-notes");
      for (const note of notes) ul.appendChild(h("li", null, note));
      sec.appendChild(ul);
    }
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
          ui.actionMsg = "浏览记录已导出。";
      } else {
          ui.actionMsg = "无法导出浏览记录，请检查本地服务后重试。";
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
      ui.actionMsg = res?.ok ? "浏览记录与目标已清空。" : "清空未完成，请检查本地服务后重试。";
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

  function closeServiceEditor({ restoreFocus = false } = {}) {
    if (!serviceEditor) return;
    const { frame, trigger, close, status } = serviceEditor;
    serviceEditor = null;
    frame.remove();
    close.remove();
    trigger.hidden = false;
    trigger.setAttribute("aria-expanded", "false");
    status.textContent = "";
    if (restoreFocus) trigger.focus();
  }

  window.addEventListener("message", (event) => {
    if (!serviceEditor || event.source !== serviceEditor.frame.contentWindow || event.origin !== serviceEditor.origin) return;
    if (event.data?.type === "aw-service-resize" && Number.isFinite(event.data.height)) {
      serviceEditor.status.textContent = "";
      serviceEditor.frame.style.height = Math.min(760, Math.max(150, event.data.height)) + "px";
    } else if (event.data?.type === "aw-service-close") {
      closeServiceEditor({ restoreFocus: true });
    } else if (event.data?.type === "aw-service-saved") {
      void refreshStatus();
    }
  });

  function renderApiStatus() {
    if (serviceEditor || serviceEditorPending) return;
    const sec = section("服务状态");
    const st = ui.status;
    const ai = { live: "已配置", degraded: "当前使用基础分类", off: "未启用" }[st?.ai?.mode];
    const providers = { bocha: "博查" };
    const search = st?.search;
    const names = search?.provider?.split(">").map((name) => providers[name] || name).join(" → ");
    const searchStatus = search?.mode === "live" ? "可用" : "未启用";
    const unreachable = ui.online === false ? "服务未连接" : "正在读取";
    sec.appendChild(kv([
        ["内容分析", st ? ai || "状态未知" : unreachable],
      ["检索服务", st ? searchStatus : unreachable],
    ]));
    const managed = st?.managed_by_app === true;
    const openSettings = h("button", "aw-btn", managed ? "查看连接状态" : "配置服务连接");
    openSettings.dataset.role = "open-service-settings";
    const settingsStatus = h("p", "aw-status");
    settingsStatus.setAttribute("role", "status");
    openSettings.type = "button";
    openSettings.setAttribute("aria-expanded", "false");
    openSettings.addEventListener("click", async (event) => {
      if (!event.isTrusted || serviceEditor || serviceEditorPending) return;
      serviceEditorPending = true;
      openSettings.setAttribute("aria-disabled", "true");
      settingsStatus.textContent = managed ? "正在读取连接状态…" : "正在打开服务连接…";
      const response = await send({ type: "openServiceSettings" });
      serviceEditorPending = false;
      openSettings.removeAttribute("aria-disabled");
      if (!response?.ok || !response.url) {
        settingsStatus.textContent = "无法打开服务设置，请重载扩展后重试。";
        return;
      }
      if (!ui.open || selectedTab !== "settings") {
        settingsStatus.textContent = "";
        return;
      }
      settingsStatus.textContent = managed ? "正在加载连接状态…" : "正在加载配置表单…";
      const frame = h("iframe", "aw-service-frame");
      frame.title = managed ? "服务连接状态" : "配置服务连接";
      frame.src = response.url;
      // Chrome 扩展 URL 在 Chromium 上可以有非标准的 URL.origin 序列化。
      const origin = "chrome-extension://" + new URL(response.url).host;
      const close = h("button", "aw-btn", managed ? "收起状态" : "收起配置");
      close.type = "button";
      close.addEventListener("click", () => closeServiceEditor({ restoreFocus: true }));
      serviceEditor = { frame, trigger: openSettings, close, origin, status: settingsStatus };
      frame.addEventListener("load", () => {
        if (serviceEditor?.frame === frame) {
          frame.contentWindow?.postMessage({ type: "aw-service-init", token: response.token, size: wrap.dataset.textSize }, origin);
        }
      });
      openSettings.hidden = true;
      openSettings.setAttribute("aria-expanded", "true");
      settingsStatus.after(close, frame);
      setTimeout(() => {
        if (serviceEditor?.frame === frame && settingsStatus.textContent) {
          settingsStatus.textContent = managed ? "连接状态未能加载，请收起后重试。" : "配置表单未能加载，请收起后重试。";
        }
      }, 4500);
      close.focus();
    });
    sec.append(openSettings, settingsStatus);
    const help = h("details", "aw-details");
    help.dataset.role = "service-help";
    help.open = nodes.apiSlot.querySelector("details")?.open ?? false;
    if (managed) {
      help.append(h("summary", null, "查看配置说明"),
        h("p", "aw-foot", "检索服务：" + (names || "未配置")),
        h("p", "aw-api-help aw-foot", "服务连接、远程账号登录与 API Key 由 AI Watcher 桌面端统一管理，扩展内不直接修改。请回到 AI Watcher 桌面应用（窗口关闭时可点击系统托盘或菜单栏中的 AI Watcher 图标打开），在左侧「服务连接」中修改；保存后无需重启扩展。"),
        h("p", "aw-api-help aw-foot", "点上方「查看连接状态」可核对当前模式、模型名称与来源检索状态。"));
    } else {
      help.append(h("summary", null, "查看配置说明"),
        h("p", "aw-foot", "检索服务：" + (names || "未配置")),
        h("p", "aw-api-help aw-foot", "点上方「配置服务连接」打开设置页：内容分析可填 API 基址、模型名称和 API Key，来源检索只填博查的 API Key。Key 由本机服务保存，不写入扩展存储；保存后从下一次调用生效，无需重启。"),
        h("p", "aw-api-help aw-foot", "首次连接需要一次性配对码，它只出现在启动本地服务的终端里。"));
    }
    sec.appendChild(help);
    if (!sec.isEqualNode(nodes.apiSlot.firstChild) && !nodes.apiSlot.contains(shadow.activeElement)) {
      nodes.apiSlot.replaceChildren(sec);
    }
  }

  function renderRecent(body, title, rows, emptyText, describe) {
    const sec = section(title);
    if (rows.length) {
      const list = h("ul", "aw-recent");
      for (const entry of rows) {
        const item = h("li");
        const origin = entry.origin === "synthetic" ? " · 演示数据" : entry.origin && entry.origin !== "real" ? " · 参考数据" : "";
        const video = link(entry.url, entry.title);
        const row = video || h("div");
        row.className = "aw-recent-row";
        row.replaceChildren(h("span", "aw-recent-title", entry.title || entry.url || "视频"),
          h("span", "aw-recent-meta", describe(entry) + " · " + localTime(entry.at) + origin));
        if (video) {
          const arrow = h("span", "aw-recent-arrow", "↗");
          arrow.setAttribute("aria-hidden", "true");
          row.appendChild(arrow);
        }
        item.appendChild(row);
        list.appendChild(item);
      }
      sec.appendChild(list);
    } else sec.appendChild(h("div", "aw-muted", emptyText));
    body.appendChild(sec);
  }

  // 首屏只呈现已触发规则对应的现象，专业指标由统计依据展示。
  function renderConclusion(body) {
    const p = ui.profile;
    const sec = section("观察结论");
    sec.classList.add("aw-observation");
    const observation = (p.alerts ?? []).map((alert) => observationByRule[alert.rule_id]).find(Boolean);
    const conclusion = observation?.[0] || (p.exposure?.available
      ? "近期记录里暂未发现需要特别留意的推荐变化。" : "推荐记录还不够，暂时看不出分布特点。");
    sec.appendChild(h("p", "aw-concl", conclusion));
    sec.appendChild(h("p", "aw-foot aw-observation-freshness"));
    const more = h("button", "aw-btn", "查看统计依据");
    more.type = "button";
    more.dataset.role = "observation-evidence";
    more.addEventListener("click", () => {
      observationView = "evidence";
      switchTab("profile");
      focusEvidence(observation?.[1] || "samples", true);
    });
    sec.appendChild(more);
    body.appendChild(sec);
    renderObservationFreshness();
  }

  function renderObservationFreshness() {
    const status = nodes.body.querySelector(".aw-observation-freshness");
    if (!status) return;
    const at = ui.profile?.generated_at;
    const text = ui.online === false || ui.profileUnavailable
      ? "正在显示上次结果" + (at ? " · " + localTime(at) : "") : "";
    if (status.textContent !== text) status.textContent = text;
  }

  // ---- 首屏 3：建议（最多 3 条，链接显示视频标题）----
  function renderSuggestions(body) {
    const p = ui.profile;
    const sec = section("建议");
    const list = (p && p.ai && p.ai.suggestions) || [];
    if (!list.length) return;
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
    const sec = section("延伸浏览");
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
    const sec = section("重复内容、主题与来源");
    sec.dataset.evidence = "metrics";
    const e = p && p.exposure;
    if (!e || !e.available) {
      sec.appendChild(h("div", "aw-muted", "样本不足，指标不计算。"));
      body.appendChild(sec);
      return;
    }
    const src = e.top_source;
    sec.appendChild(kv([
      ["主题分散程度", count(e.entropy)],
      ["重复曝光率", pct(e.repeat_rate)],
      ["单一来源占比", src ? (src.name || src.id || "未知") + " " + pct(src.share) + "（" + count(src.n) + " 次）" : "—"],
      ["内容数 / 来源数", count(e.unique_items) + " / " + count(e.source_count)],
    ]));
    sec.appendChild(h("p", "aw-explanation", "主题分散程度使用归一化熵，越接近 1，已识别主题的占比越均匀。重复曝光率是重复出现的次数占全部推荐曝光的比例。单一来源占比表示出现最多的来源占推荐样本的比例。这些指标描述的是本观察窗口。"));
    body.appendChild(sec);
  }

  // 观看时长：只客观描述，不下结论（ARCHITECTURE §5.4）
  function renderDwell(body) {
    const dw = ui.profile && ui.profile.dwell;
    if (!dw) return;
    const sec = section("观看时长");
    sec.dataset.evidence = "dwell";
    const th = dw.thresholds_used || {};
    const clock = (t) => {
      const d = new Date(t);
      return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
    };
    const line = (st) =>
      st.videos + " 个视频产生播放记录，其中 " + st.short_count + " 个播放不到 " + th.shortSeconds + " 秒。播放时长中位数 " +
      Math.round(st.median_watched_s) + " 秒" +
      (st.median_completion != null ? "，完播率中位数 " + Math.round(st.median_completion * 100) + "%" : "") + "。";
    if (!dw.available) {
      sec.appendChild(h("div", "aw-muted", dw.reason || "播放记录还不够，暂不描述。"));
    } else {
      if (dw.recent) sec.appendChild(h("div", null, "最近一段连续浏览（" + clock(dw.recent.start) + "–" + clock(dw.recent.end) + "）：" + line(dw.recent)));
      sec.appendChild(h("div", null, "近 " + ((ui.profile.window && ui.profile.window.days) || 7) + " 天：" + line(dw.window)));
    }
    sec.appendChild(h("p", "aw-explanation", "中位数是按播放时长排序后的中间值。未播放的视频不计入。间隔超过 " + count(th.gapMinutes) + " 分钟划为下一段，分段和短播放阈值用于演示校准。"));
    body.appendChild(sec);
  }

  function focusEvidence(key, scroll = false) {
    const target = [...nodes.evidencePane.querySelectorAll("[data-evidence]")].find((el) => el.dataset.evidence === key);
    if (!target) return;
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
    if (scroll) target.scrollIntoView({ block: "start" });
  }

  function renderMetricGuide(body) {
    const sec = section("指标解析");
    sec.dataset.evidence = "guide";
    for (const [name, meaning, read, limit] of [
      ["推荐曝光", "在首页和视频相关推荐中记录到的卡片次数。同一内容可以出现多次。", "结合不同内容数，可以判断推荐里有多少内容重复出现。", "这个数字不代表播放次数，也不代表内容一定被你看见。"],
      ["重复曝光率", "推荐曝光中，同一内容首次出现以外的次数所占比例。", "数值越高，当前窗口里重复出现的内容越多。", "按窗口计算，无法据此判断平台为什么重复推荐。"],
      ["主题分散程度", "用归一化熵衡量能识别主题的推荐分布。", "越接近 1，各主题占比越均匀。较低时，推荐相对集中于少数主题。", "未识别主题不进入分布；需要结合主题识别比例与样本数。"],
      ["单一来源占比", "出现最多的来源占全部推荐样本的比例。", "数值越高，来自该来源的推荐越多。", "来源集中与主题集中是两个不同现象。"],
      ["主题分布差异 D", "把两个主题分布逐项相减，取绝对值求和后除以 2。", "0 表示两组主题占比相同。数值越接近 1，两个分布重合越少。", "D 不显示差异方向；用下方逐主题占比判断哪一边更高。样本不足时不计算。"],
      ["播放时长中位数", "将有播放记录的视频按时长排序，取中间位置对应的数值。", "少量特别长的播放对它的影响比对平均值小。", "没有播放的视频不计入，时长也不能直接用来判断兴趣或注意力。"],
    ]) {
      const item = h("details", "aw-metric-guide");
      item.dataset.metric = name;
      item.append(h("summary", null, name), kv([["含义", meaning], ["怎么读", read], ["使用限制", limit]]));
      sec.appendChild(item);
    }
    body.appendChild(sec);
  }

  function renderDetails(body) {
    const travel = h("button", "aw-evidence-return", "‹ 返回概览");
    travel.type = "button";
    travel.dataset.role = "evidence-back";
    travel.addEventListener("click", () => {
      observationView = "profile";
      switchTab("profile");
      (nodes.body.querySelector('[data-role="observation-evidence"]') || observationTabs.get("profile"))?.focus({ preventScroll: true });
    });
    const heading = h("h2", "aw-page-title", "统计依据");
    heading.tabIndex = -1;
    heading.dataset.role = "evidence-heading";
    body.append(travel, heading);
    const inner = h("div", "aw-detail-body");
    if (!ui.profile) {
      inner.appendChild(h("div", "aw-muted", "暂时无法读取统计数据。"));
    } else {
      renderConditions(inner);
      renderExposure(inner);
      renderExposureMetrics(inner);
      renderCompare(inner);
      renderDwell(inner);
      renderAlerts(inner);
    }
    renderMetricGuide(inner);
    const index = h("nav", "aw-evidence-index");
    index.setAttribute("aria-label", "统计依据目录");
    for (const [key, label] of [["samples", "样本"], ["distribution", "主题"], ["metrics", "推荐指标"], ["comparison", "对照"], ["dwell", "观看"], ["alerts", "统计口径"], ["guide", "指标解析"]]) {
      if (!inner.querySelector('[data-evidence="' + key + '"]')) continue;
      const item = h("button", "aw-btn", label);
      item.type = "button";
      item.dataset.evidenceLink = key;
      item.addEventListener("click", () => focusEvidence(key, true));
      index.appendChild(item);
    }
    body.append(index, inner);
  }

  function updateEvidenceTop() {
    nodes.footer.toggleAttribute("data-scrolled", nodes.evidencePane.scrollTop > 80);
  }

  nodes.evidencePane.addEventListener("scroll", updateEvidenceTop);
  nodes["evidence-top"].addEventListener("click", () => {
    nodes.evidencePane.scrollTop = 0;
    nodes.evidencePane.querySelector('[data-role="evidence-heading"]')?.focus({ preventScroll: true });
    updateEvidenceTop();
  });

  // 数据来源和样本量在抽屉打开期间始终可见。
  function renderFooter() {
    const el = nodes.footerText;
    if (!el) return;
    const p = ui.profile;
    const bits = [DATA_LABELS[p?.data_mode ?? ui.status?.data_mode] || "数据来源未确认",
      count(p?.window?.exposure_count ?? (ui.status?.data_mode === "empty" ? 0 : null)) + " 次推荐曝光"];
    let reason = "";
    if (p?.behavior && p.behavior.available === false && p.behavior.reason) reason = p.behavior.reason;
    else if (!(p?.alerts || []).length && p?.notes?.[0]) reason = profileNoteText(p.notes[0]);
    if (reason) bits.push(reason);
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

  // ---- 概览页（来自浏览分析 profile 的新逻辑字段）----
  // 只在「概览」页出现；缓存 15 秒，避免每 2 秒轮询都打一次 mine 接口。
  // 等接口的那一段先画骨架：框架立住，数据回来只替换内容，不整块空着。
  function renderOverviewSkeleton(host) {
    if (!host) return;
    host.dataset.present = "1";
    host.dataset.loading = "1";
    const sec = section("概览");
    const note = h("div", "aw-muted", "正在读取这次浏览分析的概览…");
    note.dataset.role = "overview-loading";
    note.setAttribute("role", "status");
    sec.appendChild(note);
    const lines = h("div", "aw-skel");
    for (const width of ["78%", "62%", "69%"]) {
      const line = h("div", "aw-skel-line");
      line.style.width = width;
      lines.appendChild(line);
    }
    sec.appendChild(lines);
    host.replaceChildren(sec);
  }

  async function fillStreamOverview(host) {
    const api = globalThis.__aiWatcherStreamAnalysis;
    if (!host || !api || typeof api.renderOverviewInto !== "function") return;
    // 抽屉没开就不用取：内容看不见，取回来还要占一次接口（开的时候再取，代价是骨架一闪）。
    if (!ui.open) return;
    // 看不见就不取（用户在看「浏览分析」或设置页时不占这一次接口）
    if (selectedTab !== "profile" || observationView !== "profile") return;
    // 一个打开周期只取一次：原来按 15 秒判旧，抽屉开着就反复打 /api/mine/profile
    const stale = !ui.streamOverview;
    if (stale) {
      if (!ui.streamOverview) renderOverviewSkeleton(host);
      // 同一时间只发一个请求：后画的容器等同一个 promise，不重复打接口。
      ui.overviewPromise = ui.overviewPromise ?? (async () => {
        const res = await send({ type: "mineProfile" }).catch(() => null);
        // 概览现在读的是新逻辑字段（advice / supply.coverage / normative），所以整份 profile 留着。
        ui.streamOverview = res && res.ok && res.data ? res.data : ui.streamOverview ?? null;
        ui.streamOverviewAt = Date.now();
      })().finally(() => { ui.overviewPromise = null; });
      await ui.overviewPromise;
    }
    if (!host.isConnected) return;
    const drawn = api.renderOverviewInto(host, ui.streamOverview);
    host.dataset.present = drawn ? "1" : "0";
    host.dataset.loading = "0";
    if (!drawn) host.replaceChildren();
  }

  function render() {
    if (ui.drawing) return;
    ui.drawing = true;
    try {
      const body = nodes.body;
      const pane = nodes.profilePane;
      const scroll = pane.scrollTop;
      const evidencePane = nodes.evidencePane;
      const evidenceScroll = evidencePane.scrollTop;
      const active = shadow.activeElement;
      const evidenceFocus = evidencePane.contains(active) ? active?.dataset.evidence : null;
      const evidenceLink = evidencePane.contains(active) ? active?.dataset.evidenceLink : null;
      const evidenceControl = ["evidence-back", "evidence-heading"].find((role) => role === active?.dataset.role);
      const focusedMetric = active?.closest("[data-metric]")?.dataset.metric;
      const openMetrics = new Set([...evidencePane.querySelectorAll("details[open][data-metric]")].map((el) => el.dataset.metric));
      const restoreEvidenceButton = active?.dataset.role === "observation-evidence";
      ui.renderSeq += 1;
      host.dataset.renderSeq = String(ui.renderSeq);
      renderChips();
      body.textContent = "";
      const hasSamples = ui.profile?.window?.exposure_count > 0;
      const activity = ui.profile?.recent?.activity ?? [];
      if (hasSamples || activity.length) {
        body.appendChild(h("p", "aw-context", "近 " + (ui.profile?.window?.days ?? 7) + " 天的浏览记录"));
      }
      if (hasSamples) renderConclusion(body);
      if (hasSamples || activity.length) {
        renderRecent(body, "最近点开或播放", activity, "这个窗口里还没有记录到点开或播放的视频。",
          (entry) => entry.action_type === "watch" ? "播放过" : "点开过");
      }
      if (hasSamples) {
        renderRecent(body, "B 站最近推荐", ui.profile.recent?.recommendations ?? [], "这个窗口里还没有可展示的推荐视频。",
          (entry) => CONTEXT_LABELS[entry.page_context] || "推荐");
      } else {
        const empty = section(ui.profile ? "等待推荐样本" : "推荐观察");
        const message = h("div", "aw-muted");
        message.dataset.role = "empty-message";
        message.setAttribute("role", "status");
        empty.appendChild(message);
        body.appendChild(empty);
        renderEmptyMessage();
      }
      evidencePane.replaceChildren();
      renderDetails(evidencePane);
      if (hasSamples) {
        renderSuggestions(body);
        renderRecommendations(body);
      }
      if (!ui.goalEditing || !nodes.goalSlot.firstChild) renderGoalSlot();
      // 概览三块（建议搜索 / 可以点开看看 / 目标完成度）归「概览」页，数据来自 mine profile 的 overview
      const overviewHost = h("div", "aw-overview-stream");
      overviewHost.dataset.role = "stream-overview";
      body.appendChild(overviewHost);
      void fillStreamOverview(overviewHost);
      nodes.dataSlot.replaceChildren();
      renderActions(nodes.dataSlot);
      renderFooter();
      for (const detail of evidencePane.querySelectorAll("[data-metric]")) {
        detail.open = openMetrics.has(detail.dataset.metric);
        if (focusedMetric === detail.dataset.metric) detail.firstElementChild?.focus({ preventScroll: true });
      }
      if (evidenceFocus) focusEvidence(evidenceFocus);
      if (evidenceLink) evidencePane.querySelector('[data-evidence-link="' + evidenceLink + '"]')?.focus({ preventScroll: true });
      if (evidenceControl) evidencePane.querySelector('[data-role="' + evidenceControl + '"]')?.focus({ preventScroll: true });
      if (!evidencePane.hidden) evidencePane.scrollTop = evidenceScroll;
      updateEvidenceTop();
      if (restoreEvidenceButton) body.querySelector('[data-role="observation-evidence"]')?.focus({ preventScroll: true });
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
    if (res?.ok) {
      globalThis.__aiWatcher?.setServerPaused?.(res.data.server_paused ?? res.data.paused);
      void syncDisplaySizeFromServer?.();
    }
    renderBallOnly();
    if (ui.open) {
      renderChips();
      renderFooter();
    }
    renderApiStatus();
    renderEmptyMessage();
    renderObservationFreshness();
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
      renderObservationFreshness();
      return res;
    }
    render();
    return res;
  }

  function setOpen(open, tab = selectedTab) {
    const changed = ui.open !== open;
    ui.open = open;
    if (open) {
      setAdvice(null); // 抽屉一开就不给建议外观
      // 只有"真的从关到开"才算新的一轮
      if (changed) {
        ui.streamOverview = null;
        ui.streamOverviewAt = 0;
        try { analysisApi?.newSession?.(); } catch { /* 面板没加载也不影响打开 */ }
      }
    } else {
      // 关抽屉回到视频页：立刻按新状态再判一次，不等轮询
      kickAdvice();
    }
    nodes.drawer.hidden = !open;
    nodes.launcher.dataset.open = open ? "1" : "0";
    nodes.ball.setAttribute("aria-expanded", String(open));
    if (open) {
      positionDrawer();
      updateDrawerResizeRange();
      switchTab(tab);
      if (changed) render();
      if (changed) void refreshStatus().then(() => refreshProfile());
    } else {
      if (changed && selectedTab === "verify") {
        for (const listener of verifyCloseListeners) {
          try { listener(); } catch { /* 回调异常不影响收起 */ }
        }
      }
      closeServiceEditor();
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

  function drawerResizeRange() {
    const rect = nodes.drawer.getBoundingClientRect();
    const max = Math.floor(rect.right);
    return { width: Math.round(rect.width), min: Math.min(320, max), max };
  }

  function updateDrawerResizeRange() {
    if (nodes.drawer.hidden) return;
    const { width, min, max } = drawerResizeRange();
    nodes.resizeHandle.setAttribute("aria-valuemin", String(min));
    nodes.resizeHandle.setAttribute("aria-valuemax", String(max));
    nodes.resizeHandle.setAttribute("aria-valuenow", String(width));
    nodes.resizeHandle.setAttribute("aria-valuetext", width + " 像素");
  }

  function enableDrawerResize() {
    const handle = nodes.resizeHandle;
    const storageKey = "aiwatcher_drawer_width";
    let gesture = null;
    let changed = false;

    function apply(width) {
      wrap.style.setProperty("--drawer-width", width + "px");
      positionDrawer();
      updateDrawerResizeRange();
    }

    function save() {
      try {
        void chrome.storage.local.set({ [storageKey]: nodes.drawer.offsetWidth }).catch(() => {});
      } catch { /* 扩展重载后仍可调整宽度 */ }
    }

    handle.addEventListener("pointerdown", (event) => {
      if (gesture || !event.isPrimary || event.button !== 0) return;
      gesture = { id: event.pointerId, x: event.clientX, width: drawerResizeRange().width };
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener("pointermove", (event) => {
      if (event.pointerId !== gesture?.id || (!handle.dataset.resizing && event.clientX === gesture.x)) return;
      const { min, max } = drawerResizeRange();
      changed = true;
      handle.dataset.resizing = "1";
      apply(Math.max(min, Math.min(max, gesture.width + gesture.x - event.clientX)));
    });
    function finish(event) {
      if (event.pointerId !== gesture?.id) return;
      gesture = null;
      if (!handle.dataset.resizing) return;
      delete handle.dataset.resizing;
      if (!nodes.drawer.hidden) save();
    }
    for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) handle.addEventListener(name, finish);

    handle.addEventListener("keydown", (event) => {
      const { width, min, max } = drawerResizeRange();
      const next = { ArrowLeft: width + 24, ArrowRight: width - 24, Home: min, End: max }[event.key];
      if (!Number.isFinite(next)) return;
      event.preventDefault();
      event.stopPropagation();
      changed = true;
      apply(Math.max(min, Math.min(max, next)));
      save();
    });
    handle.addEventListener("focus", updateDrawerResizeRange);
    window.addEventListener("resize", updateDrawerResizeRange);
    try {
      void chrome.storage.local.get(storageKey).then((data) => {
        if (!changed && !gesture && Number.isFinite(data[storageKey])) apply(Math.max(320, data[storageKey]));
      }).catch(() => {});
    } catch { /* 未读到设置时沿用默认宽度 */ }
  }

  nodes.ball.addEventListener("click", () => {
    setOpen(true);
    tabs.get(selectedTab).focus({ preventScroll: true });
  });
  nodes.close.addEventListener("click", () => setOpen(false));
  shadow.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !ui.open) return;
    event.stopPropagation();
    if (serviceEditor) {
      closeServiceEditor({ restoreFocus: true });
      return;
    }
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
  enableDrawerResize();

  renderFeedback(nodes.feedbackSlot);
  renderDisplaySettings();
  renderVerifyReminderSettings();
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
  // 建议外观单独调度：只读 /api/mine/ball，命中冷却就什么都不做（不弹提示、不写文字）。
  scheduleAdvice(600);
  // 采集器每次上报成功后打一声招呼：数据刚落库，立刻试一次，不等下一拍。
  globalThis.__aiWatcherMineFlushed = () => kickAdvice();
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
