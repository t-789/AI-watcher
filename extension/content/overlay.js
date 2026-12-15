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
  --aw-title-size: calc(16px * var(--aw-scale));
  --aw-heading: calc(13.5px * var(--aw-scale));
  --aw-text: calc(13.5px * var(--aw-scale));
  --aw-small: calc(12.5px * var(--aw-scale));
  --aw-xs: calc(11.5px * var(--aw-scale));
  --aw-bg: #eef1f6;
  --aw-chassis-top: #f7f8fb;
  --aw-surface: #ffffff;
  --aw-well: #f4f6fa;
  --aw-ink: #0b1120;
  --aw-secondary: #475569;
  --aw-muted: #8492a6;
  --aw-accent: #2563eb;
  --aw-accent-hover: #1d4ed8;
  --aw-accent-soft: #eaf1ff;
  --aw-line: rgba(11, 17, 32, 0.08);
  --aw-hover: #f1f5f9;
  --aw-control-line: rgba(11, 17, 32, 0.16);
  --aw-blue-wash: #eaf1ff;
  --aw-blue-panel: #eef4ff;
  --aw-blue-line: rgba(37, 99, 235, 0.24);
  --aw-danger: #dc2626;
  --aw-danger-soft: #fef2f2;
  --aw-warn: #d97706;
  --aw-warn-soft: #fffbeb;
  --aw-ok: #059669;
  --aw-ok-soft: #ecfdf5;
  --aw-slot-shadow: 0 1px 1px rgba(11, 17, 32, 0.04), 0 3px 10px rgba(15, 23, 42, 0.045), inset 0 1px 0 rgba(255, 255, 255, 0.9);
  --aw-slot-shadow-hover: 0 2px 4px rgba(11, 17, 32, 0.06), 0 8px 20px rgba(37, 99, 235, 0.09), inset 0 1px 0 #ffffff;
  --aw-well-shadow: inset 0 1.5px 3px rgba(11, 17, 32, 0.055);
  --aw-spring: cubic-bezier(0.22, 1, 0.36, 1);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  font-size: var(--aw-text); line-height: 1.55; color: var(--aw-ink); text-align: left;
  -webkit-font-smoothing: antialiased;
}
.aw-wrap[data-text-size="large"] { --aw-scale: 1.15; }
.aw-wrap[data-text-size="largest"] { --aw-scale: 1.3; }
.aw-wrap ::selection { background: rgba(37, 99, 235, 0.16); color: var(--aw-ink); }
.aw-wrap :focus-visible { outline: 2px solid var(--aw-accent); outline-offset: 2px; }

/* ---- Signature 56px Optical Cobalt Floating Orb & Liquid Capsule ---- */
.aw-fixed {
  position: fixed;
  right: var(--ball-right, 20px);
  bottom: var(--ball-bottom, 22px);
  pointer-events: none;
  display: inline-flex;
  align-items: center;
  flex-direction: row-reverse;
  z-index: 1;
}
.aw-fixed[data-side="left"] {
  left: var(--ball-left, 20px);
  right: auto;
  flex-direction: row;
}
.aw-fixed[data-snapping="1"] {
  transition: left 240ms var(--aw-spring), right 240ms var(--aw-spring), bottom 200ms var(--aw-spring);
}
.aw-fixed[data-open="1"] { visibility: hidden; pointer-events: none; }

.aw-orb-shell {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  flex-direction: row-reverse;
  height: 56px;
  border-radius: 999px;
  background: #ffffff;
  box-shadow: 0 2px 6px rgba(11, 17, 32, 0.12), 0 12px 28px rgba(15, 23, 42, 0.18), 0 0 0 1px rgba(11, 17, 32, 0.08);
  transition: transform 140ms var(--aw-spring), box-shadow 140ms var(--aw-spring);
}
.aw-fixed[data-side="left"] .aw-orb-shell { flex-direction: row; }
.aw-orb-shell:hover {
  transform: translateY(-2px);
  box-shadow: 0 4px 12px rgba(11, 17, 32, 0.14), 0 16px 34px rgba(37, 99, 235, 0.24), 0 0 0 1px rgba(37, 99, 235, 0.22);
}
.aw-orb-shell:active { transform: scale(0.93); transition-duration: 75ms; }
.aw-fixed[data-dragging="1"] .aw-orb-shell {
  transform: scale(1.06);
  box-shadow: 0 14px 34px rgba(11, 17, 32, 0.24), 0 4px 12px rgba(37, 99, 235, 0.26), 0 0 0 1.5px rgba(37, 99, 235, 0.30);
}

/* Integrated Liquid Capsule (replaces dark tooltip) */
.aw-caption {
  pointer-events: none;
  max-width: 0;
  opacity: 0;
  overflow: hidden;
  white-space: nowrap;
  padding: 0;
  font-size: 12px;
  font-weight: 550;
  color: var(--aw-ink);
  font-variant-numeric: tabular-nums;
  transition: max-width 200ms var(--aw-spring), opacity 130ms ease, padding 200ms var(--aw-spring);
}
.aw-fixed:not([data-dragging="1"]):not([data-open="1"]):has(.aw-ball:focus-visible) .aw-caption {
  max-width: 260px; opacity: 1; padding: 0 12px 0 16px;
}
.aw-fixed[data-side="left"]:not([data-dragging="1"]):not([data-open="1"]):has(.aw-ball:focus-visible) .aw-caption {
  padding: 0 16px 0 12px;
}
@media (hover: hover) {
  .aw-fixed:not([data-dragging="1"]):not([data-open="1"]) .aw-orb-shell:hover .aw-caption {
    max-width: 260px; opacity: 1; padding: 0 12px 0 16px;
  }
  .aw-fixed[data-side="left"]:not([data-dragging="1"]):not([data-open="1"]) .aw-orb-shell:hover .aw-caption {
    padding: 0 16px 0 12px;
  }
}

.aw-ball {
  position: relative; touch-action: none; user-select: none; pointer-events: auto; cursor: pointer;
  width: 56px; height: 56px; flex: 0 0 56px; border-radius: 50%; border: 2px solid #ffffff;
  background:
    radial-gradient(66% 46% at 32% 18%, rgba(255, 255, 255, 0.48) 0%, rgba(255, 255, 255, 0.08) 48%, transparent 64%),
    radial-gradient(58% 44% at 72% 88%, rgba(56, 189, 248, 0.42) 0%, transparent 66%),
    radial-gradient(circle at 38% 30%, #3b82f6 0%, #1d4ed8 54%, #0f172a 100%);
  color: #ffffff; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px;
  box-shadow: inset 0 1px 2px rgba(255, 255, 255, 0.5), inset 0 -4px 8px rgba(11, 17, 32, 0.42);
  overflow: visible;
  transition: background 240ms ease, filter 240ms ease;
}
.aw-ball::before {
  content: ""; position: absolute; inset: -4px; border: 2px solid transparent; border-radius: 50%; pointer-events: none;
  transition: border-color 200ms ease, box-shadow 200ms ease, opacity 200ms ease;
}
/* Live optical sheen on online state */
.aw-ball[data-state="online"] .aw-ball-sheen {
  position: absolute; inset: 1px; border-radius: 50%; overflow: hidden; pointer-events: none;
}
.aw-ball[data-state="online"] .aw-ball-sheen::after {
  content: ""; position: absolute; top: -40%; left: -130%; width: 72%; height: 185%;
  background: linear-gradient(108deg, transparent 22%, rgba(255, 255, 255, 0.28) 50%, transparent 78%);
  transform: rotate(16deg); animation: awOrbSheen 3.4s ease-in-out infinite;
}
@keyframes awOrbSheen { 0%, 60% { left: -130%; opacity: 0; } 76% { opacity: 1; } 100% { left: 155%; opacity: 0; } }

/* 建议只改外观：值得看 = 钴青流光实环；不值得看 = 精密分段刻度虚环 */
.aw-ball[data-advice="good"]::before {
  border: 2.5px solid #0ea5e9;
  box-shadow: 0 0 0 2px rgba(14, 165, 233, 0.25);
  animation: awOrbRippleRing 520ms var(--aw-spring) 1;
}
.aw-ball[data-advice="bad"] {
  background:
    radial-gradient(60% 42% at 32% 18%, rgba(255, 255, 255, 0.25) 0%, transparent 60%),
    radial-gradient(circle at 40% 35%, #475569 0%, #334155 56%, #0f172a 100%);
}
.aw-ball[data-advice="bad"]::before {
  border: 2.2px dashed #94a3b8;
}
.aw-fixed[data-dragging="1"] .aw-ball, .aw-title-row[data-dragging="1"] { cursor: grabbing; }
.aw-ball[data-state="paused"] {
  background:
    radial-gradient(62% 45% at 32% 18%, rgba(255, 255, 255, 0.36) 0%, transparent 60%),
    radial-gradient(circle at 38% 32%, #94a3b8 0%, #64748b 58%, #334155 100%);
}
.aw-ball[data-state="connecting"] { animation: awOrbBreathe 1.1s ease-in-out infinite; }
.aw-ball[data-state="connecting"]::before {
  border: 2px dotted rgba(37, 99, 235, 0.72);
  animation: awOrbSpin 2.0s linear infinite;
}
.aw-ball[data-state="offline"], .aw-ball[data-state="nokey"] {
  background:
    radial-gradient(56% 40% at 34% 20%, rgba(255, 255, 255, 0.22) 0%, transparent 60%),
    radial-gradient(circle at 40% 35%, #64748b 0%, #475569 58%, #1e293b 100%);
}
.aw-ball[data-state="offline"]::before { border: 2px dashed rgba(148, 163, 184, 0.75); border-inline-color: transparent; }
.aw-ball[data-verify="1"]::after {
  content: ""; position: absolute; top: -3px; right: -3px; width: 14px; height: 14px; border-radius: 50%;
  background: linear-gradient(145deg, #fbbf24, #d97706); border: 2.5px solid #ffffff;
  box-shadow: 0 2px 6px rgba(217, 119, 6, 0.5);
  animation: aw-result-arrived 320ms var(--aw-spring) 1;
}
@keyframes aw-result-arrived { 0% { transform: scale(0); } 62% { transform: scale(1.3); } 100% { transform: scale(1); } }
@keyframes awOrbSpin { to { transform: rotate(360deg); } }
@keyframes awOrbBreathe { 0%, 100% { filter: brightness(1); } 50% { filter: brightness(0.86); } }
@keyframes awOrbRippleRing { 0% { box-shadow: 0 0 0 0 rgba(14, 165, 233, 0.55); } 100% { box-shadow: 0 0 0 10px rgba(14, 165, 233, 0); } }
.aw-ball-count { position: relative; z-index: 2; font-size: 17px; font-weight: 700; line-height: 1.05; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; text-shadow: 0 1px 2px rgba(11, 17, 32, 0.35); }
.aw-ball[data-value="999+"] .aw-ball-count { font-size: 14px; }
.aw-ball-topic { position: relative; z-index: 2; white-space: nowrap; font-size: 10px; font-weight: 500; line-height: 1.25; opacity: 0.92; }

/* ---- Sculpted Opaque Ceramic Drawer ---- */
.aw-drawer {
  position: fixed; right: var(--drawer-right, 0px); top: 0; bottom: 0;
  width: min(var(--drawer-width, 396px), 100vw); height: 100vh; height: 100dvh;
  background: linear-gradient(180deg, var(--aw-chassis-top) 0%, var(--aw-bg) 100%);
  box-shadow: -1px 0 0 rgba(11, 17, 32, 0.08), -18px 0 42px rgba(11, 17, 32, 0.14), -2px 0 8px rgba(11, 17, 32, 0.05);
  display: flex; flex-direction: column; pointer-events: auto; z-index: 2; overflow-wrap: anywhere; container: aw-drawer / inline-size;
  animation: awDrawerIn 240ms var(--aw-spring);
}
@keyframes awDrawerIn { from { opacity: 0; transform: translateX(18px); } to { opacity: 1; transform: translateX(0); } }
.aw-drawer[hidden] { display: none; }

/* Left-edge resize handle with floating 3x36px cobalt grip pill */
.aw-resize { position: absolute; inset: 0 auto 0 -6px; width: 12px; z-index: 5; cursor: ew-resize; touch-action: none; display: flex; align-items: center; justify-content: center; }
.aw-resize::after {
  content: ""; width: 3px; height: 36px; border-radius: 999px; background: rgba(37, 99, 235, 0.65);
  opacity: 0; transform: scaleY(0.55); transition: opacity 140ms ease, transform 160ms var(--aw-spring);
}
.aw-resize:hover::after, .aw-resize[data-resizing]::after, .aw-resize:focus-visible::after { opacity: 1; transform: scaleY(1); }

/* Slim Header */
.aw-head { background: #ffffff; color: var(--aw-ink); padding: 12px 16px 0; border-bottom: 1px solid var(--aw-line); box-shadow: 0 1px 2px rgba(11, 17, 32, 0.03); flex-shrink: 0; }
.aw-title-row { cursor: grab; touch-action: none; user-select: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.aw-brand { display: flex; align-items: center; gap: 9px; }
.aw-brand-mark { width: 22px; height: 22px; flex-shrink: 0; display: block; }
.aw-title { font-size: var(--aw-title-size); line-height: 1.25; font-weight: 700; letter-spacing: -0.025em; }
.aw-close {
  border: 0; background: transparent; cursor: pointer; color: var(--aw-muted);
  width: 32px; height: 32px; border-radius: 8px; display: inline-flex; align-items: center; justify-content: center;
  transition: background 120ms ease, color 120ms ease, transform 90ms ease;
}
.aw-close:hover { background: var(--aw-well); color: var(--aw-ink); }
.aw-close:active { transform: scale(0.92); }
.aw-close svg { width: 15px; height: 15px; stroke: currentColor; stroke-width: 1.9; fill: none; stroke-linecap: round; }

.aw-chips { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 6px; }
.aw-chips:empty { display: none; }
.aw-chip { border-radius: 999px; padding: 2px 8px; font-size: var(--aw-xs); font-weight: 600; background: var(--aw-well); color: var(--aw-secondary); font-variant-numeric: tabular-nums; }
.aw-chip[data-mode="synthetic"] { background: #fef3c7; color: #92400e; }
.aw-chip[data-mode="mixed"] { background: #ede9fe; color: #5b21b6; }
.aw-chip[data-tone="warn"] { background: #fff7ed; color: #c2410c; border: 1px solid rgba(234, 88, 12, 0.2); }

/* Compact single-line missing credential banner */
.aw-note { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 8px 0 0; padding: 7px 10px; border: 1px solid var(--aw-blue-line); border-radius: 8px; background: var(--aw-accent-soft); font-size: var(--aw-xs); color: #1e3a8a; }
.aw-note[hidden] { display: none; }
.aw-note-text { flex: 1 1 180px; }
.aw-note-btn { background: #ffffff; border: 1px solid var(--aw-blue-line); border-radius: 6px; color: var(--aw-accent); font: inherit; font-weight: 600; min-height: 26px; padding: 2px 8px; cursor: pointer; }
.aw-note-btn:hover { background: #f8fbff; }

/* Level-1 Tabs */
.aw-tabs { display: flex; flex-wrap: nowrap; gap: 16px; margin-top: 8px; }
.aw-tabs[hidden] { display: none; }
.aw-tab {
  position: relative; flex: 0 1 auto; max-width: 100%; border: 0; background: transparent;
  color: var(--aw-muted); padding: 7px 0 10px; font: inherit; font-size: var(--aw-small); font-weight: 500;
  min-height: 36px; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 5px;
  transition: color 140ms ease;
}
.aw-tab:hover { color: var(--aw-ink); }
.aw-tab[data-active="1"] { color: var(--aw-ink); font-weight: 650; }
.aw-tab::after {
  content: ""; position: absolute; left: 0; right: 0; bottom: -1px; height: 2px; border-radius: 999px;
  background: var(--aw-ink); transform: scaleX(0); opacity: 0; transition: transform 200ms var(--aw-spring), opacity 140ms ease;
}
.aw-tab[data-active="1"]::after { transform: scaleX(1); opacity: 1; }
.aw-tab-pill {
  display: inline-flex; align-items: center; justify-content: center; min-width: 17px; height: 17px; padding: 0 5px;
  border-radius: 999px; font-size: 10.5px; font-weight: 700; font-variant-numeric: tabular-nums;
  background: #fef3c7; color: #b45309;
}
.aw-tab[data-active="1"] .aw-tab-pill { background: var(--aw-accent); color: #ffffff; }

/* Level-2 Precision Segmented Control */
.aw-head [data-role="observationTabs"] {
  background: var(--aw-chassis-top); margin: 0 -16px; padding: 10px 16px 8px;
  gap: 3px; border-top: 1px solid var(--aw-line);
}
.aw-head [data-role="observationTabs"] .aw-tab {
  flex: 1 1 0; min-height: 30px; padding: 5px 8px; border-radius: 7px; font-size: var(--aw-xs);
  color: var(--aw-secondary); background: rgba(11, 17, 32, 0.045);
}
.aw-head [data-role="observationTabs"] .aw-tab::after { display: none; }
.aw-head [data-role="observationTabs"] .aw-tab:hover { color: var(--aw-ink); background: rgba(11, 17, 32, 0.075); }
.aw-head [data-role="observationTabs"] .aw-tab[data-active="1"] {
  background: #ffffff; color: var(--aw-ink); font-weight: 650;
  box-shadow: 0 1px 3px rgba(11, 17, 32, 0.10), 0 0 0 0.5px rgba(11, 17, 32, 0.06);
}

/* Scroll Body */
.aw-body {
  flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain; padding: 12px 16px 22px;
  scrollbar-width: thin; scrollbar-color: rgba(11, 17, 32, 0.14) transparent;
}
.aw-body::-webkit-scrollbar { width: 5px; }
.aw-body::-webkit-scrollbar-thumb { background: rgba(11, 17, 32, 0.14); border-radius: 999px; }
.aw-body[hidden] { display: none; }
.aw-verify-pane { padding: 0; overflow: hidden; }

/* Sculpted Modules & Plates */
.aw-sec {
  background: var(--aw-surface); border-radius: 13px; padding: 14px; margin: 0 0 12px;
  border: 1px solid rgba(11, 17, 32, 0.065); box-shadow: var(--aw-slot-shadow);
}
.aw-sec:last-child { margin-bottom: 0; }
.aw-sec > h2 { font-size: var(--aw-heading); line-height: 1.38; font-weight: 700; margin-bottom: 10px; color: var(--aw-ink); text-wrap: balance; }
.aw-kv { display: grid; grid-template-columns: auto 1fr; gap: 6px 14px; font-size: var(--aw-small); font-variant-numeric: tabular-nums; }
.aw-kv dt { color: var(--aw-secondary); }
.aw-kv dd { color: var(--aw-ink); font-weight: 550; text-align: right; word-break: break-word; }
.aw-muted { color: var(--aw-secondary); font-size: var(--aw-small); }
.aw-warn { color: #b91c1c; }

/* Deep Obsidian-Cobalt Focal Observation Plate */
.aw-observation {
  position: relative; overflow: hidden; border-radius: 14px; padding: 16px; margin: 0 0 14px; border: 0;
  color: #ffffff;
  background:
    radial-gradient(90% 80% at 100% 0%, rgba(59, 130, 246, 0.36) 0%, transparent 62%),
    radial-gradient(60% 60% at 0% 100%, rgba(14, 165, 233, 0.20) 0%, transparent 58%),
    linear-gradient(155deg, #0b1120 0%, #111c3a 58%, #162958 100%);
  box-shadow: 0 10px 26px rgba(15, 23, 42, 0.18), 0 2px 6px rgba(15, 23, 42, 0.10), inset 0 1px 0 rgba(255, 255, 255, 0.16);
}
.aw-observation > h2 { display: none; }
.aw-focal-goal {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding-bottom: 10px; margin-bottom: 10px; border-bottom: 1px solid rgba(255, 255, 255, 0.12);
  font-size: var(--aw-xs);
}
.aw-focal-goal-left { display: flex; align-items: center; gap: 6px; min-width: 0; color: rgba(255, 255, 255, 0.85); }
.aw-focal-goal-text { color: #ffffff; font-weight: 550; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.aw-focal-edit {
  flex-shrink: 0; border: 0; background: rgba(255, 255, 255, 0.13); color: #e2e8f0;
  font: inherit; font-size: 11px; font-weight: 600; padding: 3px 9px; border-radius: 999px; cursor: pointer;
  transition: background 120ms ease, color 120ms ease;
}
.aw-focal-edit:hover { background: rgba(255, 255, 255, 0.24); color: #ffffff; }
.aw-concl { font-size: calc(16px * var(--aw-scale)); font-weight: 650; line-height: 1.45; color: #ffffff; letter-spacing: -0.015em; }
.aw-observation-freshness { margin-top: 6px; font-size: var(--aw-xs); color: rgba(203, 213, 225, 0.86); }
.aw-observation-freshness:empty { display: none; }
.aw-observation .aw-btn {
  margin-top: 12px; background: #ffffff; border-color: #ffffff; color: #0b1120; font-weight: 650;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.22);
}
.aw-observation .aw-btn:hover { background: #f1f5f9; }

/* Sculpted Recommendation Slots */
.aw-group-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 2px 2px 8px; }
.aw-group-title { display: inline-flex; align-items: center; gap: 6px; font-size: var(--aw-xs); font-weight: 700; color: var(--aw-secondary); }
.aw-group-meta { font-size: 11px; color: var(--aw-muted); }
.aw-slot-stack { display: flex; flex-direction: column; gap: 8px; margin-bottom: 14px; }
.aw-rec-slot {
  display: grid; grid-template-columns: 28px minmax(0, 1fr) 16px; align-items: start; gap: 2px 11px;
  padding: 11px 12px; border-radius: 12px; background: var(--aw-surface);
  border: 1px solid rgba(11, 17, 32, 0.065); box-shadow: var(--aw-slot-shadow);
  text-decoration: none; color: inherit;
  transition: transform 160ms var(--aw-spring), box-shadow 160ms ease, border-color 140ms ease;
}
.aw-rec-slot:hover { transform: translateY(-1.5px); border-color: rgba(37, 99, 235, 0.30); box-shadow: var(--aw-slot-shadow-hover); }
.aw-slot-num {
  width: 28px; height: 28px; border-radius: 8px; background: var(--aw-well); box-shadow: var(--aw-well-shadow);
  display: flex; align-items: center; justify-content: center;
  font-size: 11px; font-weight: 700; color: var(--aw-secondary); font-variant-numeric: tabular-nums;
  transition: background 150ms ease, color 150ms ease;
}
.aw-rec-slot:hover .aw-slot-num { background: #0b1120; color: #ffffff; }
.aw-rec-title { font-size: var(--aw-text); font-weight: 650; color: var(--aw-ink); line-height: 1.4; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.aw-rec-src { grid-column: 2; font-size: var(--aw-xs); color: var(--aw-secondary); margin-top: 3px; }
.aw-rec-why {
  grid-column: 2; margin-top: 6px; display: inline-flex; align-items: center; gap: 5px; width: fit-content;
  font-size: 11px; font-weight: 600; color: #1d4ed8; background: var(--aw-accent-soft); padding: 2px 8px; border-radius: 999px;
}
.aw-rec-why::before { content: ""; width: 5px; height: 5px; border-radius: 50%; background: var(--aw-accent); }
.aw-rec-arrow { grid-column: 3; grid-row: 1 / span 3; align-self: center; color: var(--aw-muted); font-size: 13px; transition: transform 140ms var(--aw-spring), color 140ms ease; }
.aw-rec-slot:hover .aw-rec-arrow { transform: translate(2px, -1px); color: var(--aw-accent); }

/* Sculpted Accordion Modules */
.aw-acc {
  background: var(--aw-surface); border-radius: 12px; margin-bottom: 8px;
  border: 1px solid rgba(11, 17, 32, 0.065); box-shadow: var(--aw-slot-shadow); overflow: hidden;
  transition: border-color 140ms ease;
}
.aw-acc[open] { border-color: rgba(37, 99, 235, 0.24); }
.aw-acc > summary {
  list-style: none; display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 10px 12px; min-height: 42px; cursor: pointer; font-size: var(--aw-small); font-weight: 600; color: var(--aw-ink);
  transition: background 120ms ease;
}
.aw-acc > summary::-webkit-details-marker { display: none; }
.aw-acc > summary:hover { background: #f9fafc; }
.aw-acc-left { display: flex; align-items: center; gap: 8px; min-width: 0; }
.aw-acc-right { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.aw-acc-count { font-size: 11px; font-weight: 700; color: var(--aw-secondary); background: var(--aw-well); padding: 2px 8px; border-radius: 999px; font-variant-numeric: tabular-nums; }
.aw-acc-plus {
  width: 22px; height: 22px; border-radius: 999px; background: var(--aw-well); color: var(--aw-secondary);
  display: inline-flex; align-items: center; justify-content: center; font-size: 14px; font-weight: 600; line-height: 1;
  transition: background 140ms ease, color 140ms ease, transform 200ms var(--aw-spring);
}
.aw-acc > summary:hover .aw-acc-plus { background: #0b1120; color: #ffffff; }
.aw-acc[open] > summary .aw-acc-plus { background: var(--aw-accent); color: #ffffff; transform: rotate(45deg); }
.aw-acc-body { padding: 10px 12px 12px; border-top: 1px solid var(--aw-line); background: #fcfdff; }

/* 2x2 Swiss Instrument Metric Tiles & Topic Spectrum */
.aw-metric-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 12px; }
.aw-metric-tile {
  background: var(--aw-surface); border-radius: 12px; padding: 11px 12px;
  border: 1px solid rgba(11, 17, 32, 0.065); box-shadow: var(--aw-slot-shadow);
  display: flex; flex-direction: column; gap: 3px;
}
.aw-metric-lbl { font-size: 11px; font-weight: 600; color: var(--aw-secondary); }
.aw-metric-val { font-size: calc(19px * var(--aw-scale)); font-weight: 700; letter-spacing: -0.025em; color: var(--aw-ink); font-variant-numeric: tabular-nums; line-height: 1.2; }
.aw-metric-sub { font-size: 11px; color: var(--aw-muted); font-variant-numeric: tabular-nums; }

.aw-gauge-ticks { display: flex; justify-content: space-between; font-size: 10px; color: var(--aw-muted); font-variant-numeric: tabular-nums; margin-bottom: 4px; }
.aw-spectrum-bar {
  height: 12px; border-radius: 7px; overflow: hidden; display: flex; gap: 2px;
  background: var(--aw-well); padding: 2px; box-shadow: var(--aw-well-shadow); margin-bottom: 10px;
}
.aw-spectrum-seg { height: 100%; border-radius: 4px; cursor: pointer; transition: opacity 140ms ease, transform 160ms var(--aw-spring); }
.aw-spectrum-bar:hover .aw-spectrum-seg { opacity: 0.38; }
.aw-spectrum-bar .aw-spectrum-seg:hover, .aw-spectrum-bar .aw-spectrum-seg.is-hot { opacity: 1; transform: scaleY(1.16); }

/* Skeleton */
.aw-skel { display: flex; flex-direction: column; gap: 8px; margin-top: 6px; }
.aw-skel-line { height: 11px; border-radius: 999px; background: linear-gradient(90deg, #e5e9f0 25%, #f3f6fb 50%, #e5e9f0 75%); background-size: 200% 100%; animation: awSkelShimmer 1.4s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) { .aw-skel-line { animation: none; } }
@keyframes awSkelShimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }

/* Bars & Diff */
.aw-bar-row, .aw-diff { display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(60px, 1.2fr) auto; align-items: center; gap: 8px; margin: 5px 0; padding: 3px 6px; border-radius: 6px; transition: background 120ms ease; }
.aw-bar-row.is-hot, .aw-bar-row:hover { background: var(--aw-accent-soft); }
.aw-bar-label { color: var(--aw-ink); font-size: var(--aw-small); }
.aw-bar-track { background: var(--aw-well); border-radius: 999px; height: 6px; overflow: hidden; }
.aw-bar-fill { height: 100%; background: var(--aw-accent); border-radius: 999px; }
.aw-bar-val { text-align: right; color: var(--aw-secondary); font-size: var(--aw-xs); font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; }
.aw-diff-mid { position: relative; height: 6px; background: var(--aw-well); border-radius: 999px; }
.aw-diff-mid::after { content: ""; position: absolute; left: 50%; top: -3px; bottom: -3px; width: 1px; background: rgba(11, 17, 32, 0.25); }
.aw-diff-pos, .aw-diff-neg { position: absolute; top: 0; height: 100%; }
.aw-diff-pos { background: #059669; left: 50%; border-radius: 0 999px 999px 0; }
.aw-diff-neg { background: #ea580c; right: 50%; border-radius: 999px 0 0 999px; }

/* Alerts & Evidence */
.aw-alert { border-radius: 9px; background: var(--aw-well); padding: 10px 11px; margin-bottom: 8px; border: 1px solid var(--aw-line); }
.aw-alert[data-sev="warn"] { background: #fff7ed; border-color: rgba(234, 88, 12, 0.22); }
.aw-alert-title { font-weight: 650; font-size: var(--aw-small); }
.aw-alert-detail { color: var(--aw-secondary); font-size: var(--aw-xs); margin-top: 2px; }
.aw-alert-sug { color: #047857; font-size: var(--aw-xs); margin-top: 4px; font-weight: 550; }
.aw-ev { display: flex; flex-direction: column; gap: 3px; margin-top: 5px; }
.aw-ev a { color: var(--aw-accent); text-decoration: none; font-size: var(--aw-xs); font-weight: 550; overflow-wrap: anywhere; }
.aw-ev a:hover { text-decoration: underline; }
.aw-ev a[data-role="search-link"] { color: #b45309; }
.aw-notes { background: var(--aw-well); border-radius: 8px; padding: 8px 10px; color: var(--aw-secondary); font-size: var(--aw-xs); }
.aw-notes li { margin-left: 14px; }

/* Form & Buttons */
.aw-row { display: flex; flex-wrap: wrap; gap: 7px; align-items: center; }
.aw-field { display: flex; flex-direction: column; gap: 6px; }
.aw-input, .aw-select {
  width: 100%; max-width: 100%; min-height: 36px; border: 1px solid var(--aw-control-line); border-radius: 8px; padding: 6px 10px;
  font: inherit; font-size: var(--aw-small); background: var(--aw-well); color: var(--aw-ink); resize: vertical;
  box-shadow: var(--aw-well-shadow); transition: border-color 140ms ease, background 140ms ease, box-shadow 140ms ease;
}
.aw-input:focus, .aw-select:focus { outline: none; background: #ffffff; border-color: var(--aw-accent); box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.15); }
.aw-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  border: 1px solid var(--aw-control-line); background: #ffffff; color: var(--aw-ink); border-radius: 8px; padding: 5px 12px;
  font: inherit; font-size: var(--aw-xs); font-weight: 600; min-height: 34px; cursor: pointer;
  box-shadow: 0 1px 2px rgba(11, 17, 32, 0.04); transition: background 120ms ease, border-color 120ms ease, transform 90ms ease;
}
.aw-btn:hover:not(:disabled) { background: var(--aw-well); border-color: rgba(11, 17, 32, 0.24); }
.aw-btn:active:not(:disabled) { transform: scale(0.97); }
.aw-btn[data-primary="1"] { background: var(--aw-accent); border-color: var(--aw-accent); color: #ffffff; box-shadow: 0 1px 2px rgba(37, 99, 235, 0.24), 0 3px 8px rgba(37, 99, 235, 0.16); }
.aw-btn[data-primary="1"]:hover:not(:disabled) { background: var(--aw-accent-hover); border-color: var(--aw-accent-hover); }
.aw-btn[data-danger="1"] { color: var(--aw-danger); border-color: rgba(220, 38, 38, 0.28); }
.aw-btn[data-danger="1"]:hover:not(:disabled) { background: var(--aw-danger-soft); }
.aw-btn:disabled { opacity: .55; cursor: default; }
.aw-status { margin-top: 8px; font-size: var(--aw-xs); color: var(--aw-secondary); }
.aw-status:empty { margin: 0; }
.aw-sug-item { border-top: 1px solid var(--aw-line); padding-top: 8px; margin-top: 8px; }
.aw-sug-item:first-of-type { border-top: 0; padding-top: 0; margin-top: 0; }
.aw-sug-title { font-weight: 650; font-size: var(--aw-small); }
.aw-foot { font-size: var(--aw-xs); color: var(--aw-muted); margin-top: 6px; }

/* Recent list inside accordion */
.aw-recent { list-style: none; }
.aw-recent li + li { border-top: 1px solid var(--aw-line); }
.aw-recent-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 10px; align-items: center; padding: 8px 6px; margin: 0 -6px; border-radius: 7px; color: var(--aw-ink); transition: background 120ms ease; }
a.aw-recent-row { text-decoration: none; }
a.aw-recent-row:hover, a.aw-recent-row:focus-visible { background: var(--aw-well); }
.aw-recent-title { font-weight: 600; font-size: var(--aw-small); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.aw-recent-meta { grid-column: 1; color: var(--aw-muted); font-size: 11px; margin-top: 2px; font-variant-numeric: tabular-nums; }
.aw-recent-arrow { grid-column: 2; grid-row: 1 / span 2; color: var(--aw-accent); font-size: 12px; }
.aw-goal-edit { margin-top: 8px; }
.aw-kv code { font-size: inherit; }
.aw-api-help { margin-top: 6px; overflow-wrap: anywhere; }

/* Light Cobalt Choice Pills in Settings (Zero Harsh Black!) */
.aw-size-options { border: 0; margin-top: 10px; display: flex; flex-wrap: wrap; gap: 6px; }
.aw-size-options legend { width: 100%; margin-bottom: 6px; font-size: var(--aw-xs); color: var(--aw-secondary); font-weight: 550; }
.aw-size-options label {
  display: inline-flex; gap: 6px; align-items: center; min-height: 33px; padding: 4px 11px;
  border-radius: 8px; border: 1px solid var(--aw-control-line); background: #ffffff;
  font-size: var(--aw-xs); font-weight: 550; color: var(--aw-secondary); cursor: pointer;
  transition: background 120ms ease, border-color 120ms ease, color 120ms ease;
}
.aw-size-options label:hover { background: var(--aw-well); color: var(--aw-ink); }
.aw-size-options label:has(input:checked) {
  background: var(--aw-accent-soft); border-color: rgba(37, 99, 235, 0.42); color: #1d4ed8; font-weight: 650;
  box-shadow: 0 1px 3px rgba(37, 99, 235, 0.10);
}
.aw-size-options input { accent-color: var(--aw-accent); }

.aw-context { font-size: var(--aw-xs); color: var(--aw-muted); margin-bottom: 8px; }
.aw-explanation { margin: 6px 0 10px; color: var(--aw-secondary); font-size: var(--aw-xs); line-height: 1.55; }
.aw-comparison + .aw-comparison { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--aw-line); }
.aw-service-frame { display: block; width: 100%; height: 190px; border: 1px solid var(--aw-line); border-radius: 8px; margin-top: 8px; }
.aw-evidence-top { display: none; width: 32px; height: 32px; border: 0; border-radius: 7px; background: var(--aw-well); color: var(--aw-accent); font: inherit; font-size: 15px; cursor: pointer; }
.aw-evidence-top:hover { background: var(--aw-accent-soft); }
.aw-footer { background: #ffffff; border-top: 1px solid var(--aw-line); color: var(--aw-secondary); font-size: var(--aw-xs); padding: 9px 16px; flex-shrink: 0; font-variant-numeric: tabular-nums; }
.aw-footer[hidden] { display: none; }
.aw-footer[data-evidence] { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px; padding-block: 6px; }
.aw-footer[data-evidence] .aw-evidence-top { display: inline-flex; align-items: center; justify-content: center; visibility: hidden; }
.aw-footer[data-evidence][data-scrolled] .aw-evidence-top { visibility: visible; }
.aw-evidence-pane [data-evidence] { scroll-margin-block-start: 12px; }
.aw-metric-guide + .aw-metric-guide { border-top: 1px solid var(--aw-line); }
.aw-metric-guide summary { cursor: pointer; padding-block: 8px; min-height: 36px; font-weight: 600; font-size: var(--aw-small); }
.aw-metric-guide .aw-kv { margin-bottom: 10px; }
.aw-details { border-top: 1px solid var(--aw-line); margin-top: 10px; padding-top: 6px; }
.aw-details > summary { cursor: pointer; padding: 6px 0; min-height: 34px; color: var(--aw-accent); font-size: var(--aw-xs); font-weight: 600; }
@container aw-drawer (max-width: 360px) {
  .aw-bar-row, .aw-diff { grid-template-columns: minmax(0, 1fr) auto; }
  .aw-bar-track, .aw-diff-mid { grid-column: 1 / -1; grid-row: 2; }
}
@media (prefers-reduced-motion: reduce) {
  .aw-wrap *, .aw-wrap *::before, .aw-wrap *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; transition-duration: 0.01ms !important; }
}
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
  styleEl2.textContent = "";
  shadow.appendChild(styleEl2);

  const wrap = document.createElement("div");
  wrap.className = "aw-wrap";
  shadow.appendChild(wrap);

  const nodes = {};
  wrap.innerHTML =
    '<div class="aw-fixed" data-role="launcher" data-side="right">' +
    '<div class="aw-orb-shell">' +
    '<button class="aw-ball" data-role="ball" type="button" aria-label="打开 AI Watcher" aria-describedby="aw-caption" aria-expanded="false" aria-controls="aw-drawer" data-offline="1"></button>' +
    '<div class="aw-caption" data-role="caption" id="aw-caption">正在连接本地服务…</div>' +
    "</div>" +
    "</div>" +
    '<aside class="aw-drawer" id="aw-drawer" data-role="drawer" aria-label="AI Watcher" hidden>' +
    '<div class="aw-resize" data-role="resizeHandle" role="separator" aria-orientation="vertical" aria-label="调整抽屉宽度" aria-controls="aw-drawer" tabindex="0"></div>' +
    '<div class="aw-head">' +
    '<div class="aw-title-row" data-role="dragHandle"><div class="aw-brand"><svg class="aw-brand-mark" viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect width="24" height="24" rx="6.5" fill="#0b1120"/><circle cx="12" cy="12" r="6" stroke="#3b82f6" stroke-width="1.8"/><circle cx="12" cy="12" r="2.2" fill="#ffffff"/></svg><h1 class="aw-title" translate="no">AI Watcher</h1></div>' +
    '<button class="aw-close" data-role="close" type="button" aria-label="收起"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg></button></div>' +
    '<div class="aw-chips" data-role="chips"></div>' +
    '<p class="aw-note" data-role="clientNotice" hidden></p>' +
    '<nav class="aw-tabs" aria-label="观察窗页面" data-role="tabs"></nav>' +
    '<nav class="aw-tabs" aria-label="推荐观察视图" data-role="observationTabs" hidden></nav>' +
    "</div>" +
    '<div class="aw-body" data-role="profilePane"><div data-role="body"></div></div>' +
    '<div class="aw-body" data-role="analysisPane" hidden></div>' +
    '<div class="aw-body aw-evidence-pane" data-role="evidencePane" hidden></div>' +
    '<div class="aw-body aw-verify-pane" data-role="verifyPane" hidden></div>' +
    '<div class="aw-body" data-role="settingsPane" hidden><div data-role="goalSlot"></div><div data-role="verifyReminderSlot"></div><div data-role="displaySlot"></div><div data-role="apiSlot"></div><div data-role="dataSlot"></div><div data-role="feedbackSlot"></div></div>' +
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
    nodes.footer.hidden = !observing;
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
      const tab = tabs.get("verify");
      if (tab) {
        const key = String(count || 0);
        if (tab.dataset.count !== key) {
          tab.dataset.count = key;
          tab.replaceChildren(document.createTextNode("内容核验"));
          if (count) tab.appendChild(h("span", "aw-tab-pill", String(count)));
        }
      }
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
      ball.replaceChildren(h("span", "aw-ball-sheen"), h("span", "aw-ball-count", countText), h("span", "aw-ball-topic", ballText));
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

  // ---- 观察条件（2×2 精密读数格）----
  function renderConditions(body) {
    const p = ui.profile;
    const sec = h("section");
    sec.dataset.evidence = "samples";
    const head = h("div", "aw-group-head");
    head.append(h("span", "aw-group-title", "观察条件"));
    if (p) head.append(h("span", "aw-group-meta", (DATA_LABELS[p.data_mode] || "来源未知") + " · 近 " + count(p.window?.days ?? 7) + " 天"));
    sec.appendChild(head);
    if (!p) {
      const empty = h("div", "aw-sec");
      empty.appendChild(h("div", "aw-muted", ui.online === false ? "本地服务未启动：没有可展示的观察条件。" : "暂时无法读取统计数据。"));
      sec.appendChild(empty);
      body.appendChild(sec);
      return;
    }
    const w = p.window || {};
    const grid = h("div", "aw-metric-grid");
    const tile = (lbl, val, sub) => {
      const box = h("div", "aw-metric-tile");
      box.append(h("div", "aw-metric-lbl", lbl), h("div", "aw-metric-val", val), h("div", "aw-metric-sub", sub));
      return box;
    };
    grid.append(
      tile("推荐曝光", count(w.exposure_count), count(w.unique_items) + " 个不同内容"),
      tile("行为样本", count(w.action_count), count(w.session_count) + " 个会话"),
      tile("主题识别率", pct(w.known_topic_ratio), "未识别 " + pct(w.unknown_topic_ratio)),
      tile("页面分布", count(w.page_contexts?.home) + " / " + count(w.page_contexts?.video_related), "首页 / 相关 · 搜索 " + count(w.page_contexts?.search)),
    );
    sec.appendChild(grid);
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
  const SPECTRUM_COLORS = ["#1d4ed8", "#2563eb", "#0ea5e9", "#475569", "#64748b", "#94a3b8", "#cbd5e1"];

  function bars(rows, key) {
    const box = h("div");
    const max = rows.reduce((m, r) => Math.max(m, r[key] || 0), 0) || 1;
    rows.forEach((r, idx) => {
      const row = h("div", "aw-bar-row");
      row.dataset.topic = r.t || "";
      row.appendChild(h("span", "aw-bar-label", label(r.t)));
      const track = h("div", "aw-bar-track");
      const fill = h("div", "aw-bar-fill");
      fill.style.width = Math.max(1, Math.round(((r[key] || 0) / max) * 100)) + "%";
      fill.style.background = SPECTRUM_COLORS[Math.min(idx, SPECTRUM_COLORS.length - 1)];
      track.appendChild(fill);
      row.appendChild(track);
      row.appendChild(h("span", "aw-bar-val", pct(r[key])));
      box.appendChild(row);
    });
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
    const rows = e.topics || [];
    if (rows.length > 0) {
      const ticks = h("div", "aw-gauge-ticks");
      for (const t of ["0%", "25%", "50%", "75%", "100%"]) ticks.appendChild(h("span", null, t));
      const spec = h("div", "aw-spectrum-bar");
      rows.forEach((r, idx) => {
        const w = Math.max(2, Math.round((r.w || 0) * 100));
        const seg = h("div", "aw-spectrum-seg");
        seg.dataset.topic = r.t || "";
        seg.style.width = w + "%";
        seg.style.background = SPECTRUM_COLORS[Math.min(idx, SPECTRUM_COLORS.length - 1)];
        seg.title = label(r.t) + " " + pct(r.w);
        spec.appendChild(seg);
      });
      sec.append(ticks, spec);
      const list = bars(rows, "w");
      const sync = (topic) => {
        for (const el of sec.querySelectorAll(".aw-spectrum-seg, .aw-bar-row")) {
          el.classList.toggle("is-hot", Boolean(topic) && el.dataset.topic === topic);
        }
      };
      for (const el of [...spec.children, ...list.children]) {
        el.addEventListener("mouseenter", () => sync(el.dataset.topic));
        el.addEventListener("mouseleave", () => sync(null));
      }
      sec.appendChild(list);
    }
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
    row.appendChild(resetBtn);
    sec.appendChild(row);
    if (ui.actionMsg) {
      const status = h("div", "aw-status", ui.actionMsg);
      status.setAttribute("role", "status");
      sec.appendChild(status);
    }
    const adv = h("details", "aw-acc");
    adv.dataset.foldKey = "settings-advanced";
    adv.style.marginTop = "10px";
    adv.style.marginBottom = "0";
    const advSum = h("summary");
    const advLeft = h("span", "aw-acc-left", "高级与诊断");
    const advRight = h("span", "aw-acc-right");
    advRight.appendChild(h("span", "aw-acc-plus", "+"));
    advSum.append(advLeft, advRight);
    const advBody = h("div", "aw-acc-body");
    const advRow = h("div", "aw-row");
    const reportBtn = h("button", "aw-btn", "导出测试报告");
    reportBtn.type = "button";
    reportBtn.addEventListener("click", async () => {
      const res = await send({ type: "diagnostics" });
      if (!res?.ok) { ui.actionMsg = "导出失败，请检查服务连接。"; render(); return; }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob([res.data], { type: "text/markdown;charset=utf-8" }));
      a.download = "ai-watcher-diagnostics.md";
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    });
    advRow.append(exportBtn, reportBtn);
    advBody.appendChild(advRow);
    adv.append(advSum, advBody);
    sec.appendChild(adv);
    body.appendChild(sec);
  }

  function renderFeedback(body) {
    const fold = h("details", "aw-acc");
    fold.dataset.foldKey = "settings-feedback";
    const sum = h("summary");
    const left = h("span", "aw-acc-left", "问题反馈");
    const right = h("span", "aw-acc-right");
    right.appendChild(h("span", "aw-acc-plus", "+"));
    sum.append(left, right);
    const inner = h("div", "aw-acc-body");
    const issueRow = h("div", "aw-field");
    const category = h("select", "aw-select");
    category.setAttribute("aria-label", "问题类型");
    for (const [value, label] of [["other", "其他问题"], ["capture", "采集/广告问题"], ["layout", "界面遮挡"], ["timing", "核验时机"], ["claim", "断言/上下文"], ["verdict", "结论/来源"]]) {
      const option = h("option", null, label); option.value = value; category.appendChild(option);
    }
    const note = h("textarea", "aw-input"); note.setAttribute("aria-label", "补充说明"); note.placeholder = "补充说明（选填，不填也能记录）"; note.maxLength = 500;
    const issueBtn = h("button", "aw-btn", "记录当前页面问题");
    issueBtn.type = "button";
    issueBtn.addEventListener("click", async () => {
      issueBtn.disabled = true;
      const submittedNote = note.value;
      const res = await globalThis.__aiWatcher?.reportIssue?.(category.value, submittedNote);
      issueBtn.textContent = res?.ok ? (res.data?.queued ? "已暂存，连接服务后补交" : "已记录，浏览信息已自动附上") : "记录失败，点击重试";
      if (res?.ok && note.value === submittedNote) note.value = "";
      issueBtn.disabled = false;
    });
    issueRow.append(category, note, issueBtn);
    inner.appendChild(issueRow);
    fold.append(sum, inner);
    body.appendChild(fold);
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

  function makeAccordion(title, foldKey, countText, openSet) {
    const fold = h("details", "aw-acc");
    fold.dataset.foldKey = foldKey;
    if (openSet && openSet.has(foldKey)) fold.open = true;
    const sum = h("summary");
    const left = h("span", "aw-acc-left", title);
    const right = h("span", "aw-acc-right");
    if (countText != null && countText !== "") right.appendChild(h("span", "aw-acc-count", String(countText)));
    right.appendChild(h("span", "aw-acc-plus", "+"));
    sum.append(left, right);
    const inner = h("div", "aw-acc-body");
    fold.append(sum, inner);
    return { fold, inner };
  }

  function renderRecent(body, title, rows, emptyText, describe, foldKey, openFolds) {
    const { fold, inner } = makeAccordion(title, foldKey, rows.length ? String(rows.length) : "", openFolds);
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
      inner.appendChild(list);
    } else inner.appendChild(h("div", "aw-muted", emptyText));
    body.appendChild(fold);
  }

  // 首屏深墨钴蓝主视窗：整合当前目标摘要条 + 观察结论 + 统计依据入口。
  function renderConclusion(body) {
    const p = ui.profile;
    const sec = section("观察结论");
    sec.classList.add("aw-observation");
    const goal = ui.savedGoal || p?.goal;
    const goalRow = h("div", "aw-focal-goal");
    const goalLeft = h("div", "aw-focal-goal-left");
    goalLeft.appendChild(h("span", "aw-focal-goal-text", goal?.present ? goal.text : "尚未设置浏览目标"));
    const goalBtn = h("button", "aw-focal-edit", goal?.present ? "修改" : "设置目标");
    goalBtn.type = "button";
    goalBtn.addEventListener("click", () => {
      switchTab("settings");
      ui.goalEditing = true;
      ui.goalDraft = goal?.text || "";
      ui.goalMode = goal?.intent_mode || "relax";
      ui.goalMessage = "";
      renderGoalSlot();
      nodes.goalSlot.querySelector('[data-role="goal-input"]')?.focus();
    });
    goalRow.append(goalLeft, goalBtn);
    sec.appendChild(goalRow);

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
    const wrap = h("section");
    const head = h("div", "aw-group-head");
    head.append(h("span", "aw-group-title", "延伸浏览"), h("span", "aw-group-meta", "刷到过未点开"));
    wrap.appendChild(head);
    const stack = h("div", "aw-slot-stack");
    recs.slice(0, 3).forEach((rec, idx) => {
      const a = link(rec.url, rec.title || rec.content_id);
      const item = a || h("div");
      item.className = "aw-rec-slot";
      item.textContent = "";
      const num = h("span", "aw-slot-num", String(idx + 1).padStart(2, "0"));
      const title = h("span", "aw-rec-title", rec.title || rec.content_id || "—");
      const src = rec.source_name || "未知来源";
      const meta = h("span", "aw-rec-src", src + (rec.page_context ? " · " + (CONTEXT_LABELS[rec.page_context] || rec.page_context) : ""));
      const why = h("span", "aw-rec-why", recWhy(rec));
      item.append(num, title, meta, why);
      if (a) {
        const arrow = h("span", "aw-rec-arrow", "↗");
        arrow.setAttribute("aria-hidden", "true");
        item.appendChild(arrow);
      }
      stack.appendChild(item);
    });
    wrap.appendChild(stack);
    body.appendChild(wrap);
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
    if (target.tagName === "DETAILS") target.open = true;
    const parentFold = target.closest?.("details.aw-acc");
    if (parentFold) parentFold.open = true;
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

  function renderDetails(body, openFolds) {
    const inner = h("div", "aw-detail-body");
    if (!ui.profile) {
      const empty = h("div", "aw-sec");
      empty.appendChild(h("div", "aw-muted", "暂时无法读取统计数据。"));
      inner.appendChild(empty);
    } else {
      renderConditions(inner);
      renderExposure(inner);
      const wrapFold = (title, key, renderFn, badge) => {
        const tmp = h("div");
        renderFn(tmp);
        const sec = tmp.firstElementChild;
        if (!sec) return;
        const { fold, inner: fBody } = makeAccordion(title, "ev-" + key, badge || "", openFolds);
        fold.dataset.evidence = key;
        const h2 = sec.querySelector(":scope > h2");
        if (h2) h2.remove();
        while (sec.firstChild) fBody.appendChild(sec.firstChild);
        inner.appendChild(fold);
      };
      const cmpD = typeof ui.profile.behavior_cmp?.D === "number" ? "D = " + count(ui.profile.behavior_cmp.D) : "";
      wrapFold("浏览与推荐对照", "comparison", renderCompare, cmpD);
      wrapFold("重复内容、主题与来源", "metrics", renderExposureMetrics);
      wrapFold("观看时长", "dwell", renderDwell);
      wrapFold("统计口径与提醒依据", "alerts", renderAlerts);
    }
    const tmpGuide = h("div");
    renderMetricGuide(tmpGuide);
    const gSec = tmpGuide.firstElementChild;
    if (gSec) {
      const { fold, inner: gBody } = makeAccordion("指标解析", "ev-guide", "", openFolds);
      fold.dataset.evidence = "guide";
      const h2 = gSec.querySelector(":scope > h2");
      if (h2) h2.remove();
      while (gSec.firstChild) gBody.appendChild(gSec.firstChild);
      inner.appendChild(fold);
    }
    body.appendChild(inner);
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
      const openFolds = new Set([...shadow.querySelectorAll("details.aw-acc[open][data-fold-key]")].map((el) => el.dataset.foldKey));
      const restoreEvidenceButton = active?.dataset.role === "observation-evidence";
      ui.renderSeq += 1;
      host.dataset.renderSeq = String(ui.renderSeq);
      renderChips();
      body.textContent = "";
      const hasSamples = ui.profile?.window?.exposure_count > 0;
      const activity = ui.profile?.recent?.activity ?? [];
      if (hasSamples) {
        renderConclusion(body);
      } else {
        const empty = section(ui.profile ? "等待推荐样本" : "推荐观察");
        const message = h("div", "aw-muted");
        message.dataset.role = "empty-message";
        message.setAttribute("role", "status");
        empty.appendChild(message);
        body.appendChild(empty);
        renderEmptyMessage();
      }
      // 方向建议区块（来自浏览分析 profile 的 overview，与主结论紧邻）
      const overviewHost = h("div", "aw-overview-stream");
      overviewHost.dataset.role = "stream-overview";
      body.appendChild(overviewHost);
      void fillStreamOverview(overviewHost);
      if (hasSamples) {
        renderRecommendations(body);
        renderSuggestions(body);
      }
      if (hasSamples || activity.length) {
        const recentHead = h("div", "aw-group-head");
        recentHead.appendChild(h("span", "aw-group-title", "近期轨迹"));
        body.appendChild(recentHead);
        renderRecent(body, "最近点开或播放", activity, "这个窗口里还没有记录到点开或播放的视频。",
          (entry) => entry.action_type === "watch" ? "播放过" : "点开过", "recent-activity", openFolds);
      }
      if (hasSamples) {
        renderRecent(body, "B 站最近推荐", ui.profile.recent?.recommendations ?? [], "这个窗口里还没有可展示的推荐视频。",
          (entry) => CONTEXT_LABELS[entry.page_context] || "推荐", "recent-recs", openFolds);
      }
      evidencePane.replaceChildren();
      renderDetails(evidencePane, openFolds);
      if (!ui.goalEditing || !nodes.goalSlot.firstChild) renderGoalSlot();
      nodes.dataSlot.replaceChildren();
      renderActions(nodes.dataSlot);
      for (const fold of nodes.dataSlot.querySelectorAll("details.aw-acc[data-fold-key]")) {
        if (openFolds.has(fold.dataset.foldKey)) fold.open = true;
      }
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

  // 保持抽屉全高，只允许水平移动。球可在视口内自由拖动，松手后磁吸贴近左右边缘。
  function makeDraggable(handle, element, axes, defaults, storageKey, place, opts = {}) {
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
      delete element.dataset.snapping;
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
      if (opts.snapHorizontal) {
        const vw = document.documentElement.clientWidth || window.innerWidth;
        const maxRight = Math.max(20, vw - (element.offsetWidth || 56) - 20);
        position = clamp(position.right > vw / 2 - 28 ? maxRight : 20, position.bottom);
        element.dataset.snapping = "1";
        apply();
      }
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
  makeDraggable(nodes.ball, nodes.launcher, "both", { right: 20, bottom: 22 }, "aiwatcher_ball_position", ({ right, bottom }) => {
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const isLeft = right > vw / 2 - 28;
    nodes.launcher.dataset.side = isLeft ? "left" : "right";
    wrap.style.setProperty("--ball-right", right + "px");
    wrap.style.setProperty("--ball-left", Math.max(16, vw - right - (nodes.launcher.offsetWidth || 56)) + "px");
    wrap.style.setProperty("--ball-bottom", bottom + "px");
  }, { snapHorizontal: true });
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
