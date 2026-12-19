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
  const STYLE = `
:host { all: initial; }
.aw-wrap, .aw-wrap * { box-sizing: border-box; margin: 0; padding: 0; }
.aw-wrap {
  --aw-scale: 1;
  --aw-orb-size: 56px;
  --aw-title-size: calc(18px * var(--aw-scale));
  --aw-heading: calc(16px * var(--aw-scale));
  --aw-text: calc(15px * var(--aw-scale));
  --aw-small: calc(14px * var(--aw-scale));
  --aw-xs: calc(13px * var(--aw-scale));
  --aw-bg: #eef1f6;
  --aw-chassis-top: #f7f8fb;
  --aw-surface: #ffffff;
  --aw-surface-subtle: #fcfdff;
  --aw-well: #f4f6fa;
  --aw-ink: #0b1120;
  --aw-secondary: #475569;
  --aw-muted: #64748b;
  --aw-accent: #2563eb;
  --aw-accent-hover: #1d4ed8;
  --aw-accent-btn: #2563eb;
  --aw-accent-btn-hover: #1d4ed8;
  --aw-accent-soft: #eaf1ff;
  --aw-accent-soft-hover: #dbeafe;
  --aw-accent-soft-ink: #1d4ed8;
  --aw-line: rgba(11, 17, 32, 0.08);
  --aw-card-border: rgba(11, 17, 32, 0.065);
  --aw-hover: #f1f5f9;
  --aw-control-line: rgba(11, 17, 32, 0.16);
  --aw-tab-pill-bg: rgba(11, 17, 32, 0.045);
  --aw-tab-pill-hover: rgba(11, 17, 32, 0.075);
  --aw-blue-wash: #eaf1ff;
  --aw-blue-panel: #eef4ff;
  --aw-blue-line: rgba(37, 99, 235, 0.24);
  --aw-note-ink: #1e3a8a;
  --aw-danger: #dc2626;
  --aw-danger-soft: #fef2f2;
  --aw-warn: #d97706;
  --aw-warn-soft: #fffbeb;
  --aw-warn-chip-bg: #fff7ed;
  --aw-warn-chip-ink: #c2410c;
  --aw-warn-chip-border: rgba(234, 88, 12, 0.22);
  --aw-ok: #059669;
  --aw-ok-soft: #ecfdf5;
  --aw-badge-danger-ink: #b91c1c;
  --aw-badge-danger-bg: #fee2e2;
  --aw-badge-danger-soft-bg: #fef2f2;
  --aw-badge-warn-ink: #b45309;
  --aw-badge-warn-bg: #fef3c7;
  --aw-badge-ok-ink: #15803d;
  --aw-badge-ok-bg: #dcfce7;
  --aw-badge-ok-soft-bg: #ecfdf5;
  --aw-claim-head-danger: linear-gradient(90deg, #fef2f2 0%, #ffffff 72%);
  --aw-claim-head-warn: linear-gradient(90deg, #fffbeb 0%, #ffffff 72%);
  --aw-skel-a: #e5e9f0;
  --aw-skel-b: #f3f6fb;
  --aw-switch-track: #cbd5e1;
  --aw-orb-shell-bg: #ffffff;
  --aw-orb-border: #ffffff;
  --aw-slot-num-hover-bg: #0b1120;
  --aw-slot-num-hover-ink: #ffffff;
  --aw-search-link-ink: #b45309;
  --aw-search-link-bg: #fffbeb;
  --aw-search-link-border: rgba(217, 119, 6, 0.28);
  --aw-slot-shadow: 0 1px 1px rgba(11, 17, 32, 0.04), 0 3px 10px rgba(15, 23, 42, 0.045), inset 0 1px 0 rgba(255, 255, 255, 0.9);
  --aw-slot-shadow-hover: 0 2px 4px rgba(11, 17, 32, 0.06), 0 8px 20px rgba(37, 99, 235, 0.09), inset 0 1px 0 #ffffff;
  --aw-well-shadow: inset 0 1.5px 3px rgba(11, 17, 32, 0.055);
  --aw-spring: cubic-bezier(0.22, 1, 0.36, 1);
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
  font-size: var(--aw-text); line-height: 1.55; color: var(--aw-ink); text-align: left;
  -webkit-font-smoothing: antialiased;
}
.aw-wrap[data-theme="dark"] {
  --aw-bg: #0f172a;
  --aw-chassis-top: #111c31;
  --aw-surface: #1e293b;
  --aw-surface-subtle: #162235;
  --aw-well: #0b1220;
  --aw-ink: #f1f5f9;
  --aw-secondary: #cbd5e1;
  --aw-muted: #94a3b8;
  --aw-accent: #60a5fa;
  --aw-accent-hover: #93c5fd;
  --aw-accent-btn: #2563eb;
  --aw-accent-btn-hover: #1d4ed8;
  --aw-accent-soft: rgba(59, 130, 246, 0.18);
  --aw-accent-soft-hover: rgba(59, 130, 246, 0.28);
  --aw-accent-soft-ink: #93c5fd;
  --aw-line: rgba(148, 163, 184, 0.20);
  --aw-card-border: rgba(148, 163, 184, 0.18);
  --aw-hover: #263449;
  --aw-control-line: rgba(148, 163, 184, 0.30);
  --aw-tab-pill-bg: rgba(148, 163, 184, 0.12);
  --aw-tab-pill-hover: rgba(148, 163, 184, 0.20);
  --aw-blue-wash: rgba(59, 130, 246, 0.18);
  --aw-blue-panel: rgba(59, 130, 246, 0.14);
  --aw-blue-line: rgba(96, 165, 250, 0.35);
  --aw-note-ink: #bfdbfe;
  --aw-danger: #f87171;
  --aw-danger-soft: rgba(239, 68, 68, 0.18);
  --aw-warn: #fbbf24;
  --aw-warn-soft: rgba(245, 158, 11, 0.18);
  --aw-warn-chip-bg: rgba(245, 158, 11, 0.18);
  --aw-warn-chip-ink: #fcd34d;
  --aw-warn-chip-border: rgba(251, 191, 36, 0.30);
  --aw-ok: #34d399;
  --aw-ok-soft: rgba(16, 185, 129, 0.18);
  --aw-badge-danger-ink: #fca5a5;
  --aw-badge-danger-bg: rgba(239, 68, 68, 0.22);
  --aw-badge-danger-soft-bg: rgba(239, 68, 68, 0.16);
  --aw-badge-warn-ink: #fcd34d;
  --aw-badge-warn-bg: rgba(245, 158, 11, 0.22);
  --aw-badge-ok-ink: #6ee7b7;
  --aw-badge-ok-bg: rgba(16, 185, 129, 0.22);
  --aw-badge-ok-soft-bg: rgba(16, 185, 129, 0.16);
  --aw-claim-head-danger: linear-gradient(90deg, rgba(239, 68, 68, 0.18) 0%, #1e293b 72%);
  --aw-claim-head-warn: linear-gradient(90deg, rgba(245, 158, 11, 0.18) 0%, #1e293b 72%);
  --aw-skel-a: #1e293b;
  --aw-skel-b: #2b3b54;
  --aw-switch-track: #475569;
  --aw-orb-shell-bg: #1e293b;
  --aw-orb-border: #334155;
  --aw-slot-num-hover-bg: #2563eb;
  --aw-slot-num-hover-ink: #ffffff;
  --aw-search-link-ink: #fcd34d;
  --aw-search-link-bg: rgba(245, 158, 11, 0.16);
  --aw-search-link-border: rgba(251, 191, 36, 0.32);
  --aw-slot-shadow: 0 1px 2px rgba(0, 0, 0, 0.35), 0 4px 12px rgba(0, 0, 0, 0.22);
  --aw-slot-shadow-hover: 0 4px 14px rgba(0, 0, 0, 0.45), 0 0 0 1px rgba(96, 165, 250, 0.32);
  --aw-well-shadow: inset 0 1.5px 3px rgba(0, 0, 0, 0.35);
}
.aw-wrap[data-text-size="large"] { --aw-scale: 1.15; }
.aw-wrap[data-text-size="largest"] { --aw-scale: 1.3; }
.aw-wrap ::selection { background: rgba(37, 99, 235, 0.22); color: var(--aw-ink); }
.aw-wrap :focus-visible { outline: 2px solid var(--aw-accent); outline-offset: 2px; }

/* ---- Signature Optical Cobalt Floating Orb & Liquid Capsule ---- */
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
  min-height: var(--aw-orb-size);
  border-radius: 999px;
  background: var(--aw-orb-shell-bg);
  box-shadow: 0 2px 6px rgba(11, 17, 32, 0.16), 0 12px 28px rgba(15, 23, 42, 0.22), 0 0 0 1px var(--aw-line);
  transition: transform 140ms var(--aw-spring), box-shadow 140ms var(--aw-spring);
}
.aw-fixed[data-side="left"] .aw-orb-shell { flex-direction: row; }
.aw-orb-shell:hover {
  transform: translateY(-2px);
  box-shadow: 0 4px 12px rgba(11, 17, 32, 0.18), 0 16px 34px rgba(37, 99, 235, 0.26), 0 0 0 1px var(--aw-blue-line);
}
.aw-orb-shell:active { transform: scale(0.93); transition-duration: 75ms; }
.aw-fixed[data-dragging="1"] .aw-orb-shell {
  transform: scale(1.06);
  box-shadow: 0 14px 34px rgba(11, 17, 32, 0.28), 0 4px 12px rgba(37, 99, 235, 0.28), 0 0 0 1.5px var(--aw-blue-line);
}

/* Integrated Liquid Capsule (replaces dark tooltip) */
.aw-caption {
  pointer-events: none;
  max-width: 0;
  max-height: 0;
  opacity: 0;
  overflow: hidden;
  white-space: nowrap;
  padding: 0;
  font-size: var(--aw-xs);
  font-weight: 550;
  line-height: 1.38;
  color: var(--aw-ink);
  font-variant-numeric: tabular-nums;
  transition: max-width 200ms var(--aw-spring), opacity 130ms ease, padding 200ms var(--aw-spring);
}
.aw-fixed:not([data-dragging="1"]):not([data-open="1"]):has(.aw-ball:focus-visible) .aw-caption {
  max-width: min(360px, calc(100vw - var(--aw-orb-size) - 64px));
  max-height: 88px;
  white-space: normal;
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  opacity: 1;
  padding: 6px 12px 6px 16px;
}
.aw-fixed[data-side="left"]:not([data-dragging="1"]):not([data-open="1"]):has(.aw-ball:focus-visible) .aw-caption {
  padding: 6px 16px 6px 12px;
}
@media (hover: hover) {
  .aw-fixed:not([data-dragging="1"]):not([data-open="1"]) .aw-orb-shell:hover .aw-caption {
    max-width: min(360px, calc(100vw - var(--aw-orb-size) - 64px));
    max-height: 88px;
    white-space: normal;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    opacity: 1;
    padding: 6px 12px 6px 16px;
  }
  .aw-fixed[data-side="left"]:not([data-dragging="1"]):not([data-open="1"]) .aw-orb-shell:hover .aw-caption {
    padding: 6px 16px 6px 12px;
  }
}

.aw-ball {
  position: relative; touch-action: none; user-select: none; pointer-events: auto; cursor: pointer;
  width: var(--aw-orb-size); height: var(--aw-orb-size); flex: 0 0 var(--aw-orb-size); border-radius: 50%; border: 2px solid var(--aw-orb-border);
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
/* 连续浏览超时提醒：暖琥珀呼吸外环（与核验角标及建议环区分） */
.aw-ball[data-long-browse="1"]::before {
  border: 2.5px solid #f59e0b;
  box-shadow: 0 0 0 0 rgba(245, 158, 11, 0.55);
  animation: awLongBrowsePulse 1.8s ease-in-out infinite;
}
@keyframes awLongBrowsePulse {
  0%, 100% { border-color: #f59e0b; box-shadow: 0 0 0 0 rgba(245, 158, 11, 0.52); }
  50% { border-color: #fbbf24; box-shadow: 0 0 0 8px rgba(245, 158, 11, 0.08); }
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
  content: ""; position: absolute; top: -3px; right: -3px;
  width: clamp(10px, calc(var(--aw-orb-size) * 0.25), 18px);
  height: clamp(10px, calc(var(--aw-orb-size) * 0.25), 18px);
  border-radius: 50%;
  background: linear-gradient(145deg, #fbbf24, #d97706); border: 2.5px solid var(--aw-orb-border);
  box-shadow: 0 2px 6px rgba(217, 119, 6, 0.5);
  animation: aw-result-arrived 320ms var(--aw-spring) 1;
}
@keyframes aw-result-arrived { 0% { transform: scale(0); } 62% { transform: scale(1.3); } 100% { transform: scale(1); } }
@keyframes awOrbSpin { to { transform: rotate(360deg); } }
@keyframes awOrbBreathe { 0%, 100% { filter: brightness(1); } 50% { filter: brightness(0.86); } }
@keyframes awOrbRippleRing { 0% { box-shadow: 0 0 0 0 rgba(14, 165, 233, 0.55); } 100% { box-shadow: 0 0 0 10px rgba(14, 165, 233, 0); } }
.aw-ball-count { position: relative; z-index: 2; font-size: clamp(12px, calc(var(--aw-orb-size) * 0.30), 24px); font-weight: 700; line-height: 1.05; letter-spacing: -0.02em; font-variant-numeric: tabular-nums; text-shadow: 0 1px 2px rgba(11, 17, 32, 0.35); }
.aw-ball[data-value="999+"] .aw-ball-count { font-size: clamp(10px, calc(var(--aw-orb-size) * 0.24), 19px); }
.aw-ball-topic { position: relative; z-index: 2; white-space: nowrap; font-size: clamp(9px, calc(var(--aw-orb-size) * 0.18), 13px); font-weight: 500; line-height: 1.25; opacity: 0.92; }
.aw-ball[data-orb-compact="1"] .aw-ball-topic { display: none; }

/* ---- Sculpted Opaque Ceramic Drawer ---- */
.aw-drawer {
  position: fixed; right: var(--drawer-right, 0px); top: 0; bottom: 0;
  width: min(var(--drawer-width, 396px), 100vw); height: 100vh; height: 100dvh;
  background: linear-gradient(180deg, var(--aw-chassis-top) 0%, var(--aw-bg) 100%);
  box-shadow: -1px 0 0 var(--aw-line), -18px 0 42px rgba(11, 17, 32, 0.22), -2px 0 8px rgba(11, 17, 32, 0.08);
  display: flex; flex-direction: column; pointer-events: auto; z-index: 2; overflow-wrap: anywhere; container: aw-drawer / inline-size;
  animation: awDrawerIn 240ms var(--aw-spring);
}
@keyframes awDrawerIn { from { opacity: 0; transform: translateX(18px); } to { opacity: 1; transform: translateX(0); } }
.aw-drawer[hidden] { display: none; }

/* Left-edge resize handle with floating 3x36px cobalt grip pill */
.aw-resize { position: absolute; inset: 0 auto 0 -6px; width: 12px; z-index: 5; cursor: ew-resize; touch-action: none; display: flex; align-items: center; justify-content: center; }
.aw-resize::after {
  content: ""; width: 3px; height: 36px; border-radius: 999px; background: var(--aw-accent);
  opacity: 0; transform: scaleY(0.55); transition: opacity 140ms ease, transform 160ms var(--aw-spring);
}
.aw-resize:hover::after, .aw-resize[data-resizing]::after, .aw-resize:focus-visible::after { opacity: 1; transform: scaleY(1); }

/* Slim Header */
.aw-head { background: var(--aw-surface); color: var(--aw-ink); padding: 12px 16px 0; border-bottom: 1px solid var(--aw-line); box-shadow: 0 1px 2px rgba(11, 17, 32, 0.04); flex-shrink: 0; }
.aw-title-row { cursor: grab; touch-action: none; user-select: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.aw-brand { display: flex; align-items: center; gap: 9px; }
.aw-brand-mark { width: 22px; height: 22px; flex-shrink: 0; display: block; }
.aw-title { font-size: var(--aw-title-size); line-height: 1.25; font-weight: 700; letter-spacing: -0.025em; }
.aw-head-actions { display: inline-flex; align-items: center; gap: 2px; flex-shrink: 0; }
.aw-close, .aw-icon-btn {
  border: 0; background: transparent; cursor: pointer; color: var(--aw-muted);
  width: 32px; height: 32px; border-radius: 8px; display: inline-flex; align-items: center; justify-content: center;
  transition: background 120ms ease, color 120ms ease, transform 90ms ease;
}
.aw-close:hover, .aw-icon-btn:hover:not(:disabled) { background: var(--aw-well); color: var(--aw-ink); }
.aw-close:active, .aw-icon-btn:active:not(:disabled) { transform: scale(0.92); }
.aw-icon-btn:disabled { opacity: 0.55; cursor: default; }
.aw-close svg, .aw-icon-btn svg { width: 15px; height: 15px; stroke: currentColor; stroke-width: 1.9; fill: none; stroke-linecap: round; stroke-linejoin: round; }
.aw-icon-btn[data-busy="1"] svg { animation: awOrbSpin 0.9s linear infinite; }

.aw-chips { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 6px; }
.aw-chips:empty { display: none; }
.aw-chip { border-radius: 999px; padding: 2px 9px; font-size: var(--aw-xs); font-weight: 600; background: var(--aw-well); color: var(--aw-secondary); font-variant-numeric: tabular-nums; }
.aw-chip[data-mode="synthetic"] { background: var(--aw-badge-warn-bg); color: var(--aw-badge-warn-ink); }
.aw-chip[data-mode="mixed"] { background: var(--aw-accent-soft); color: var(--aw-accent-soft-ink); }
.aw-chip[data-tone="warn"] { background: var(--aw-warn-chip-bg); color: var(--aw-warn-chip-ink); border: 1px solid var(--aw-warn-chip-border); }

/* Compact single-line missing credential banner */
.aw-note { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin: 8px 0 0; padding: 7px 10px; border: 1px solid var(--aw-blue-line); border-radius: 8px; background: var(--aw-accent-soft); font-size: var(--aw-xs); color: var(--aw-note-ink); }
.aw-note[hidden] { display: none; }
.aw-note[data-tone="browse"] { background: var(--aw-warn-chip-bg); border-color: var(--aw-warn-chip-border); color: var(--aw-warn-chip-ink); }
.aw-note-text { flex: 1 1 180px; }
.aw-note-btn { background: var(--aw-surface); border: 1px solid var(--aw-control-line); border-radius: 6px; color: var(--aw-ink); font: inherit; font-weight: 600; min-height: 28px; padding: 2px 10px; cursor: pointer; }
.aw-note-btn:hover { background: var(--aw-hover); }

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
  display: inline-flex; align-items: center; justify-content: center; min-width: 18px; height: 18px; padding: 0 6px;
  border-radius: 999px; font-size: var(--aw-xs); font-weight: 700; font-variant-numeric: tabular-nums;
  background: var(--aw-badge-warn-bg); color: var(--aw-badge-warn-ink);
}
.aw-tab[data-active="1"] .aw-tab-pill { background: var(--aw-accent-btn); color: #ffffff; }

/* Level-2 Precision Segmented Control */
.aw-head [data-role="observationTabs"] {
  background: var(--aw-chassis-top); margin: 0 -16px; padding: 10px 16px 8px;
  gap: 3px; border-top: 1px solid var(--aw-line);
}
.aw-head [data-role="observationTabs"] .aw-tab {
  flex: 1 1 0; min-height: 32px; padding: 5px 8px; border-radius: 7px; font-size: var(--aw-xs);
  color: var(--aw-secondary); background: var(--aw-tab-pill-bg);
}
.aw-head [data-role="observationTabs"] .aw-tab::after { display: none; }
.aw-head [data-role="observationTabs"] .aw-tab:hover { color: var(--aw-ink); background: var(--aw-tab-pill-hover); }
.aw-head [data-role="observationTabs"] .aw-tab[data-active="1"] {
  background: var(--aw-surface); color: var(--aw-ink); font-weight: 650;
  box-shadow: 0 1px 3px rgba(11, 17, 32, 0.12), 0 0 0 0.5px var(--aw-line);
}

/* Scroll Body */
.aw-body {
  flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain; padding: 12px 16px 22px;
  scrollbar-width: thin; scrollbar-color: var(--aw-control-line) transparent;
}
.aw-body::-webkit-scrollbar { width: 5px; }
.aw-body::-webkit-scrollbar-thumb { background: var(--aw-control-line); border-radius: 999px; }
.aw-body[hidden] { display: none; }
.aw-verify-pane { padding: 0; overflow: hidden; }

/* Sculpted Modules & Plates */
.aw-sec {
  background: var(--aw-surface); border-radius: 13px; padding: 14px; margin: 0 0 12px;
  border: 1px solid var(--aw-card-border); box-shadow: var(--aw-slot-shadow);
}
.aw-sec:last-child { margin-bottom: 0; }
.aw-sec > h2 { font-size: var(--aw-heading); line-height: 1.38; font-weight: 700; margin-bottom: 10px; color: var(--aw-ink); text-wrap: balance; }
.aw-kv { display: grid; grid-template-columns: auto 1fr; gap: 6px 14px; font-size: var(--aw-small); font-variant-numeric: tabular-nums; }
.aw-kv dt { color: var(--aw-secondary); }
.aw-kv dd { color: var(--aw-ink); font-weight: 550; text-align: right; word-break: break-word; }
.aw-muted { color: var(--aw-secondary); font-size: var(--aw-small); }
.aw-warn { color: var(--aw-danger); }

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
  display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 4px 8px;
  padding-bottom: 10px; margin-bottom: 10px; border-bottom: 1px solid rgba(255, 255, 255, 0.12);
  font-size: var(--aw-xs);
}
.aw-focal-goal-left { display: flex; align-items: center; gap: 6px; min-width: 0; flex: 1 1 140px; color: rgba(255, 255, 255, 0.85); }
.aw-focal-goal-text { color: #ffffff; font-weight: 550; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.aw-focal-hint {
  flex-shrink: 0; color: rgba(203, 213, 225, 0.88);
  font-size: var(--aw-xs); font-weight: 500;
}
.aw-concl { font-size: calc(17px * var(--aw-scale)); font-weight: 650; line-height: 1.48; color: #ffffff; letter-spacing: -0.015em; }
.aw-observation-freshness { margin-top: 6px; font-size: var(--aw-xs); color: rgba(203, 213, 225, 0.88); }
.aw-observation-freshness:empty { display: none; }
.aw-observation .aw-btn {
  margin-top: 12px; background: #ffffff; border-color: #ffffff; color: #0b1120; font-weight: 650;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.22);
}
.aw-observation .aw-btn:hover { background: #f1f5f9; }

/* Sculpted Recommendation Slots (Enhanced for readability) */
.aw-group-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 2px 2px 8px; }
.aw-group-title { display: inline-flex; align-items: center; gap: 6px; font-size: var(--aw-small); font-weight: 700; color: var(--aw-secondary); }
.aw-group-meta { font-size: var(--aw-xs); color: var(--aw-muted); }
.aw-slot-stack { display: flex; flex-direction: column; gap: 10px; margin-bottom: 14px; }
.aw-rec-slot {
  display: grid; grid-template-columns: 30px minmax(0, 1fr) 16px; align-items: start; gap: 4px 11px;
  padding: 13px 13px; border-radius: 12px; background: var(--aw-surface);
  border: 1px solid var(--aw-card-border); box-shadow: var(--aw-slot-shadow);
  text-decoration: none; color: inherit;
  transition: transform 160ms var(--aw-spring), box-shadow 160ms ease, border-color 140ms ease;
}
.aw-rec-slot:hover { transform: translateY(-1.5px); border-color: var(--aw-blue-line); box-shadow: var(--aw-slot-shadow-hover); }
.aw-slot-num {
  width: 30px; height: 30px; border-radius: 8px; background: var(--aw-well); box-shadow: var(--aw-well-shadow);
  display: flex; align-items: center; justify-content: center;
  font-size: var(--aw-xs); font-weight: 700; color: var(--aw-secondary); font-variant-numeric: tabular-nums;
  transition: background 150ms ease, color 150ms ease;
}
.aw-rec-slot:hover .aw-slot-num { background: var(--aw-slot-num-hover-bg); color: var(--aw-slot-num-hover-ink); }
.aw-rec-title { font-size: var(--aw-heading); font-weight: 700; color: var(--aw-ink); line-height: 1.42; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; text-decoration: none; }
.aw-rec-src { grid-column: 2; font-size: var(--aw-small); color: var(--aw-secondary); margin-top: 2px; line-height: 1.45; }
.aw-rec-why {
  grid-column: 2; margin-top: 6px; display: flex; align-items: baseline; gap: 7px; width: 100%;
  font-size: var(--aw-small); font-weight: 550; line-height: 1.45;
  color: var(--aw-accent-soft-ink); background: var(--aw-accent-soft);
  border-left: 3px solid var(--aw-accent); padding: 6px 10px; border-radius: 0 8px 8px 0;
}
.aw-rec-arrow { grid-column: 3; grid-row: 1 / span 3; align-self: center; color: var(--aw-muted); font-size: var(--aw-small); transition: transform 140ms var(--aw-spring), color 140ms ease; }
.aw-rec-slot:hover .aw-rec-arrow { transform: translate(2px, -1px); color: var(--aw-accent); }
.aw-rec-note { margin: 2px 2px 10px; line-height: 1.6; }
.aw-rec-search-card {
  display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 10px 12px; margin-bottom: 14px; border-radius: 10px;
  background: var(--aw-search-link-bg); border: 1px solid var(--aw-search-link-border);
  color: var(--aw-search-link-ink); text-decoration: none; font-size: var(--aw-small); font-weight: 650;
  transition: filter 120ms ease, transform 120ms ease;
}
.aw-rec-search-card:hover { filter: brightness(0.97); transform: translateY(-1px); }
.aw-rec-search-sub { display: block; font-size: var(--aw-xs); font-weight: 400; opacity: 0.88; margin-top: 2px; }

/* Sculpted Accordion Modules */
.aw-acc {
  background: var(--aw-surface); border-radius: 12px; margin-bottom: 8px;
  border: 1px solid var(--aw-card-border); box-shadow: var(--aw-slot-shadow); overflow: hidden;
  transition: border-color 140ms ease;
}
.aw-acc[open] { border-color: var(--aw-blue-line); }
.aw-acc > summary {
  list-style: none; display: flex; align-items: center; justify-content: space-between; gap: 10px;
  padding: 10px 12px; min-height: 44px; cursor: pointer; font-size: var(--aw-small); font-weight: 600; color: var(--aw-ink);
  transition: background 120ms ease;
}
.aw-acc > summary::-webkit-details-marker { display: none; }
.aw-acc > summary:hover { background: var(--aw-hover); }
.aw-acc-left { display: flex; align-items: center; gap: 8px; min-width: 0; }
.aw-acc-right { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.aw-acc-count { font-size: var(--aw-xs); font-weight: 700; color: var(--aw-secondary); background: var(--aw-well); padding: 2px 8px; border-radius: 999px; font-variant-numeric: tabular-nums; }
.aw-acc-plus {
  width: 24px; height: 24px; border-radius: 999px; background: var(--aw-well); color: var(--aw-secondary);
  display: inline-flex; align-items: center; justify-content: center; font-size: var(--aw-small); font-weight: 600; line-height: 1;
  transition: background 140ms ease, color 140ms ease, transform 200ms var(--aw-spring);
}
.aw-acc > summary:hover .aw-acc-plus { background: var(--aw-slot-num-hover-bg); color: var(--aw-slot-num-hover-ink); }
.aw-acc[open] > summary .aw-acc-plus { background: var(--aw-accent-btn); color: #ffffff; transform: rotate(45deg); }
.aw-acc-body { padding: 10px 12px 12px; border-top: 1px solid var(--aw-line); background: var(--aw-surface-subtle); }

/* 2x2 Swiss Instrument Metric Tiles & Topic Spectrum */
.aw-metric-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 12px; }
.aw-metric-tile {
  background: var(--aw-surface); border-radius: 12px; padding: 11px 12px;
  border: 1px solid var(--aw-card-border); box-shadow: var(--aw-slot-shadow);
  display: flex; flex-direction: column; gap: 3px;
}
.aw-metric-lbl { font-size: var(--aw-xs); font-weight: 600; color: var(--aw-secondary); }
.aw-metric-val { font-size: calc(20px * var(--aw-scale)); font-weight: 700; letter-spacing: -0.025em; color: var(--aw-ink); font-variant-numeric: tabular-nums; line-height: 1.2; }
.aw-metric-sub { font-size: var(--aw-xs); color: var(--aw-muted); font-variant-numeric: tabular-nums; }

.aw-gauge-ticks { display: flex; justify-content: space-between; font-size: var(--aw-xs); color: var(--aw-muted); font-variant-numeric: tabular-nums; margin-bottom: 4px; }
.aw-spectrum-bar {
  height: 12px; border-radius: 7px; overflow: hidden; display: flex; gap: 2px;
  background: var(--aw-well); padding: 2px; box-shadow: var(--aw-well-shadow); margin-bottom: 10px;
}
.aw-spectrum-seg { height: 100%; border-radius: 4px; cursor: pointer; transition: opacity 140ms ease, transform 160ms var(--aw-spring); }
.aw-spectrum-bar:hover .aw-spectrum-seg { opacity: 0.38; }
.aw-spectrum-bar .aw-spectrum-seg:hover, .aw-spectrum-bar .aw-spectrum-seg.is-hot { opacity: 1; transform: scaleY(1.16); }

/* Skeleton */
.aw-skel { display: flex; flex-direction: column; gap: 8px; margin-top: 6px; }
.aw-skel-line { height: 11px; border-radius: 999px; background: linear-gradient(90deg, var(--aw-skel-a) 25%, var(--aw-skel-b) 50%, var(--aw-skel-a) 75%); background-size: 200% 100%; animation: awSkelShimmer 1.4s ease-in-out infinite; }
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
.aw-diff-mid::after { content: ""; position: absolute; left: 50%; top: -3px; bottom: -3px; width: 1px; background: var(--aw-control-line); }
.aw-diff-pos, .aw-diff-neg { position: absolute; top: 0; height: 100%; }
.aw-diff-pos { background: var(--aw-ok); left: 50%; border-radius: 0 999px 999px 0; }
.aw-diff-neg { background: #ea580c; right: 50%; border-radius: 999px 0 0 999px; }

/* Alerts & Evidence */
.aw-alert { border-radius: 9px; background: var(--aw-well); padding: 10px 11px; margin-bottom: 8px; border: 1px solid var(--aw-line); }
.aw-alert[data-sev="warn"] { background: var(--aw-warn-chip-bg); border-color: var(--aw-warn-chip-border); }
.aw-alert-title { font-weight: 650; font-size: var(--aw-small); }
.aw-alert-detail { color: var(--aw-secondary); font-size: var(--aw-xs); margin-top: 2px; }
.aw-alert-sug { color: var(--aw-ok); font-size: var(--aw-xs); margin-top: 4px; font-weight: 550; }
.aw-ev { display: flex; flex-direction: column; gap: 3px; margin-top: 5px; }
.aw-ev a { color: var(--aw-accent); text-decoration: none; font-size: var(--aw-xs); font-weight: 550; overflow-wrap: anywhere; }
.aw-ev a:hover { text-decoration: underline; }
.aw-ev a[data-role="search-link"] { color: var(--aw-search-link-ink); }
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
.aw-input:focus, .aw-select:focus { outline: none; background: var(--aw-surface); border-color: var(--aw-accent); box-shadow: 0 0 0 3px rgba(37, 99, 235, 0.18); }
.aw-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  border: 1px solid var(--aw-control-line); background: var(--aw-surface); color: var(--aw-ink); border-radius: 8px; padding: 5px 12px;
  font: inherit; font-size: var(--aw-xs); font-weight: 600; min-height: 34px; cursor: pointer;
  box-shadow: 0 1px 2px rgba(11, 17, 32, 0.05); transition: background 120ms ease, border-color 120ms ease, transform 90ms ease;
}
.aw-btn:hover:not(:disabled) { background: var(--aw-hover); border-color: var(--aw-control-line); }
.aw-btn:active:not(:disabled) { transform: scale(0.97); }
.aw-btn[data-primary="1"] { background: var(--aw-accent-btn); border-color: var(--aw-accent-btn); color: #ffffff; box-shadow: 0 1px 2px rgba(37, 99, 235, 0.24), 0 3px 8px rgba(37, 99, 235, 0.16); }
.aw-btn[data-primary="1"]:hover:not(:disabled) { background: var(--aw-accent-btn-hover); border-color: var(--aw-accent-btn-hover); }
.aw-btn[data-danger="1"] { color: var(--aw-danger); border-color: rgba(220, 38, 38, 0.32); }
.aw-btn[data-danger="1"]:hover:not(:disabled) { background: var(--aw-danger-soft); }
.aw-btn:disabled { opacity: .55; cursor: default; }
.aw-status { margin-top: 8px; font-size: var(--aw-xs); color: var(--aw-secondary); }
.aw-status:empty { margin: 0; }
.aw-foot { font-size: var(--aw-xs); color: var(--aw-muted); margin-top: 6px; }
.aw-guide-hint {
  margin-top: 8px; padding: 10px 12px; border-radius: 10px;
  background: var(--aw-surface); border: 1px solid var(--aw-card-border);
  color: var(--aw-secondary); font-size: var(--aw-xs); line-height: 1.55;
}
.aw-goal-edit { margin-top: 8px; }
.aw-kv code { font-size: inherit; }
.aw-api-help { margin-top: 6px; overflow-wrap: anywhere; }

/* Light Cobalt Choice Pills in Settings */
.aw-size-options { border: 0; margin-top: 10px; display: flex; flex-wrap: wrap; gap: 6px; }
.aw-size-options legend { width: 100%; margin-bottom: 6px; font-size: var(--aw-xs); color: var(--aw-secondary); font-weight: 550; }
.aw-size-options label {
  display: inline-flex; gap: 6px; align-items: center; min-height: 33px; padding: 4px 11px;
  border-radius: 8px; border: 1px solid var(--aw-control-line); background: var(--aw-surface);
  font-size: var(--aw-xs); font-weight: 550; color: var(--aw-secondary); cursor: pointer;
  transition: background 120ms ease, border-color 120ms ease, color 120ms ease;
}
.aw-size-options label:hover { background: var(--aw-hover); color: var(--aw-ink); }
.aw-size-options label:has(input:checked) {
  background: var(--aw-accent-soft); border-color: var(--aw-blue-line); color: var(--aw-accent-soft-ink); font-weight: 650;
  box-shadow: 0 1px 3px rgba(37, 99, 235, 0.10);
}
.aw-size-options input { accent-color: var(--aw-accent); }

.aw-context { font-size: var(--aw-xs); color: var(--aw-muted); margin-bottom: 8px; }
.aw-explanation { margin: 6px 0 10px; color: var(--aw-secondary); font-size: var(--aw-xs); line-height: 1.55; }
.aw-comparison + .aw-comparison { margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--aw-line); }
.aw-service-frame { display: block; width: 100%; height: 190px; border: 1px solid var(--aw-line); border-radius: 8px; margin-top: 8px; }
.aw-evidence-top { display: none; width: 32px; height: 32px; border: 0; border-radius: 7px; background: var(--aw-well); color: var(--aw-accent); font: inherit; font-size: var(--aw-text); cursor: pointer; }
.aw-evidence-top:hover { background: var(--aw-accent-soft); }
.aw-footer { background: var(--aw-surface); border-top: 1px solid var(--aw-line); color: var(--aw-secondary); font-size: var(--aw-xs); padding: 9px 16px; flex-shrink: 0; font-variant-numeric: tabular-nums; }
.aw-footer[hidden] { display: none; }
.aw-footer[data-evidence] { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px; padding-block: 6px; }
.aw-footer[data-evidence] .aw-evidence-top { display: inline-flex; align-items: center; justify-content: center; visibility: hidden; }
.aw-footer[data-evidence][data-scrolled] .aw-evidence-top { visibility: visible; }
.aw-evidence-pane [data-evidence] { scroll-margin-block-start: 12px; }
.aw-details { border-top: 1px solid var(--aw-line); margin-top: 10px; padding-top: 6px; }
.aw-details > summary { cursor: pointer; padding: 6px 0; min-height: 34px; color: var(--aw-accent); font-size: var(--aw-xs); font-weight: 600; }
@container aw-drawer (max-width: 360px) {
  .aw-bar-row, .aw-diff { grid-template-columns: minmax(0, 1fr) auto; }
  .aw-bar-track, .aw-diff-mid { grid-column: 1 / -1; grid-row: 2; }
}
@media (prefers-reduced-motion: reduce) {
  .aw-wrap *, .aw-wrap *::before, .aw-wrap *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; transition-duration: 0.01ms !important; }
  .aw-ball[data-long-browse="1"]::before { animation: none !important; border-color: #f59e0b; box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.42); }
}
.aw-btn-lbl { display: none; }
.aw-speak-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  min-height: 44px; padding: 8px 16px; border-radius: 10px; margin-top: 8px;
  border: 2px solid #1e40af; background: #ffffff; color: #1e40af;
  font: inherit; font-size: var(--aw-text); font-weight: 700; cursor: pointer;
}
.aw-speak-btn[data-speaking="1"] { background: #1e40af; color: #ffffff; }

/* ===== 老幼关怀版：高对比双主题（浅色暖白 / 深色曜石）、精简导航、大热区与去动效 ===== */
.aw-wrap[data-care-mode="true"] {
  --drawer-width: 450px;
  line-height: 1.7;
}
.aw-wrap[data-care-mode="true"][data-theme="light"] {
  --aw-bg: #f6f0e6;
  --aw-chassis-top: #fbf7f0;
  --aw-surface: #fffdf9;
  --aw-surface-subtle: #fffdf9;
  --aw-well: #f2eae0;
  --aw-ink: #111111;
  --aw-secondary: #2b2b2b;
  --aw-muted: #333333;
  --aw-accent: #1e40af;
  --aw-accent-hover: #1e3a8a;
  --aw-accent-btn: #1e40af;
  --aw-accent-btn-hover: #1e3a8a;
  --aw-accent-soft: #fef3c7;
  --aw-accent-soft-ink: #92400e;
  --aw-line: rgba(17, 17, 17, 0.24);
  --aw-card-border: rgba(17, 17, 17, 0.34);
  --aw-control-line: rgba(17, 17, 17, 0.38);
  --aw-orb-shell-bg: #fffdf9;
  --aw-orb-border: #ffffff;
}
.aw-wrap[data-care-mode="true"][data-theme="dark"] {
  --aw-bg: #090f1c;
  --aw-chassis-top: #0b1220;
  --aw-surface: #162033;
  --aw-surface-subtle: #162033;
  --aw-well: #0e1729;
  --aw-ink: #ffffff;
  --aw-secondary: #e2e8f0;
  --aw-muted: #cbd5e1;
  --aw-accent: #93c5fd;
  --aw-accent-hover: #bfdbfe;
  --aw-accent-btn: #2563eb;
  --aw-accent-btn-hover: #1d4ed8;
  --aw-accent-soft: rgba(96, 165, 250, 0.24);
  --aw-accent-soft-ink: #bfdbfe;
  --aw-line: rgba(226, 232, 240, 0.26);
  --aw-card-border: rgba(226, 232, 240, 0.40);
  --aw-control-line: rgba(226, 232, 240, 0.44);
  --aw-orb-shell-bg: #162033;
  --aw-orb-border: #60a5fa;
}
.aw-wrap[data-care-mode="true"] *,
.aw-wrap[data-care-mode="true"] *::before,
.aw-wrap[data-care-mode="true"] *::after {
  transition: none !important;
  animation: none !important;
}
.aw-wrap[data-care-mode="true"] .aw-ball {
  border: 3px solid var(--aw-orb-border);
  box-shadow: 0 4px 14px rgba(11, 17, 32, 0.34);
}
.aw-wrap[data-care-mode="true"] .aw-ball[data-long-browse="1"] {
  outline: 4px solid #d97706;
  outline-offset: 2px;
}
.aw-wrap[data-care-mode="true"] .aw-drawer {
  width: min(max(var(--drawer-width, 450px), 450px), 100vw);
  border-left: 2px solid var(--aw-card-border);
}
.aw-wrap[data-care-mode="true"] .aw-btn-lbl {
  display: inline; margin-left: 4px; font-size: var(--aw-small); font-weight: 700;
}
.aw-wrap[data-care-mode="true"] .aw-icon-btn,
.aw-wrap[data-care-mode="true"] .aw-close {
  width: auto; min-height: 44px; padding: 6px 12px; gap: 4px;
  border: 2px solid var(--aw-control-line); border-radius: 10px;
  background: var(--aw-surface); color: var(--aw-ink);
}
.aw-wrap[data-care-mode="true"] .aw-tab {
  min-height: 44px; padding: 8px 12px; font-size: var(--aw-heading); font-weight: 700;
}
.aw-wrap[data-care-mode="true"] .aw-btn,
.aw-wrap[data-care-mode="true"] .aw-note-btn {
  min-height: 44px; padding: 8px 16px; font-weight: 700; border-width: 2px;
}
.aw-wrap[data-care-mode="true"] .aw-sec,
.aw-wrap[data-care-mode="true"] .aw-rec-slot {
  border: 2px solid var(--aw-card-border);
}
.aw-wrap[data-care-mode="true"] .aw-observation {
  background: var(--aw-surface); color: var(--aw-ink); border: 2px solid var(--aw-accent);
}
.aw-wrap[data-care-mode="true"] .aw-observation h2,
.aw-wrap[data-care-mode="true"] .aw-observation .aw-concl,
.aw-wrap[data-care-mode="true"] .aw-observation .aw-focal-goal-text {
  color: var(--aw-ink);
}
.aw-wrap[data-care-mode="true"][data-theme="light"] .aw-observation .aw-focal-goal {
  background: #fef3c7; border: 1.5px solid #d97706;
}
.aw-wrap[data-care-mode="true"][data-theme="dark"] .aw-observation .aw-focal-goal {
  background: rgba(245, 158, 11, 0.20); border: 1.5px solid #fbbf24;
}
.aw-wrap[data-care-mode="true"][data-theme="dark"] .aw-speak-btn {
  border-color: #93c5fd; background: #0e1729; color: #ffffff;
}
.aw-wrap[data-care-mode="true"][data-theme="dark"] .aw-speak-btn[data-speaking="1"] {
  background: #2563eb; border-color: #60a5fa; color: #ffffff;
}
.aw-wrap[data-care-mode="true"] [data-role="observationTabs"],
.aw-wrap[data-care-mode="true"] [data-role="observation-evidence"],
.aw-wrap[data-care-mode="true"] .aw-footer,
.aw-wrap[data-care-mode="true"] .aw-context,
.aw-wrap[data-care-mode="true"] .aw-focal-hint,
.aw-wrap[data-care-mode="true"] .vp-subnav,
.aw-wrap[data-care-mode="true"] .vp-scope,
.aw-wrap[data-care-mode="true"] .vp-suggest {
  display: none !important;
}
.aw-wrap[data-care-mode="true"] .vp-btn,
.aw-wrap[data-care-mode="true"] .vp-fb-trigger {
  min-height: 44px; padding: 8px 16px; font-weight: 700;
}
.aw-wrap[data-care-mode="true"] .vp-top {
  background: var(--aw-surface); color: var(--aw-ink); border: 2px solid var(--aw-accent);
}
.aw-wrap[data-care-mode="true"][data-theme="light"] .vp-top[data-tone="danger"],
.aw-wrap[data-care-mode="true"][data-theme="light"] .vp-top[data-tone="warn"] {
  background: #fef2f2; border: 2px solid #dc2626;
}
.aw-wrap[data-care-mode="true"][data-theme="dark"] .vp-top[data-tone="danger"],
.aw-wrap[data-care-mode="true"][data-theme="dark"] .vp-top[data-tone="warn"] {
  background: rgba(239, 68, 68, 0.22); border: 2px solid #f87171;
}
.aw-wrap[data-care-mode="true"] .vp-top .vp-title,
.aw-wrap[data-care-mode="true"] .vp-top .vp-conclusion,
.aw-wrap[data-care-mode="true"] .vp-top .vp-hint {
  color: var(--aw-ink);
}
.aw-wrap[data-care-mode="true"][data-theme="light"] .aw-note[data-tone="browse"] {
  padding: 12px 14px; font-size: var(--aw-text); font-weight: 700;
  border: 2px solid #d97706; background: #fef3c7; color: #111111;
}
.aw-wrap[data-care-mode="true"][data-theme="dark"] .aw-note[data-tone="browse"] {
  padding: 12px 14px; font-size: var(--aw-text); font-weight: 700;
  border: 2px solid #fbbf24; background: rgba(245, 158, 11, 0.24); color: #ffffff;
}
`;

  const ui = {
    open: false, status: null, profile: null, online: null,
    profileSeq: 0, profileBusy: false, profileUnavailable: false, refreshBusy: false,
    renderedFp: "", renderSeq: 0, drawing: false,
    // 建议外观：值来自 /api/mine/ball 的 ball，约束（可见时长/冷却）也由那条响应下发
    advice: null, adviceKey: null, adviceSince: 0, advicePolicy: null,
    adviceShownItems: null, adviceSessionCount: 0, adviceLastAt: 0,
    adviceBusy: false, adviceTimer: null, adviceSuppressed: false,
    streamOverview: null, streamOverviewPendingData: null, streamOverviewAt: 0, overviewPromise: null,
    // 概览：服务端刚回的 profile 里解读还在生成（pending）→ 不缓存为终态，本轮打开继续追；
    // 但 pending 响应里的方向建议是本地算好的，先存一份用于立即显示。
    overviewPending: false, overviewPendingTries: 0, overviewTimer: null,
    // 连续浏览超时提醒（只陈述客观计时事实）
    longBrowse: { active: false, elapsedMinutes: 0, limitMinutes: 0 },
    longBrowseDrawerNotice: null,
    orbSize: 56,
    fontScale: 100,
    theme: "light",
    browseReminderMinutes: 0,
    careMode: false,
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
    '<div class="aw-head-actions">' +
    '<button class="aw-icon-btn" data-role="refresh" type="button" aria-label="刷新数据" title="刷新数据"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M13.5 8a5.5 5.5 0 1 1-1.35-3.6M13.5 2.75v2.6h-2.6"/></svg><span class="aw-btn-lbl">刷新</span></button>' +
    '<button class="aw-close" data-role="close" type="button" aria-label="收起"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg><span class="aw-btn-lbl">关闭</span></button>' +
    "</div></div>" +
    '<p class="aw-context" data-role="context">近 7 天的浏览记录</p>' +
    '<div class="aw-chips" data-role="chips"></div>' +
    '<p class="aw-note" data-role="clientNotice" hidden></p>' +
    '<p class="aw-note" data-role="browseNotice" data-tone="browse" hidden></p>' +
    '<nav class="aw-tabs" aria-label="观察窗页面" data-role="tabs"></nav>' +
    '<nav class="aw-tabs" aria-label="推荐观察视图" data-role="observationTabs" hidden></nav>' +
    "</div>" +
    '<div class="aw-body" data-role="profilePane"><div data-role="body"></div></div>' +
    '<div class="aw-body" data-role="analysisPane" hidden></div>' +
    '<div class="aw-body aw-evidence-pane" data-role="evidencePane" hidden></div>' +
    '<div class="aw-body aw-verify-pane" data-role="verifyPane" hidden></div>' +
    '<div class="aw-footer" data-role="footer"><span data-role="footerText"></span>' +
    '<button class="aw-evidence-top" data-role="evidence-top" type="button" aria-label="返回顶部" title="返回顶部">↑</button></div>' +
    "</aside>";

  for (const el of wrap.querySelectorAll("[data-role]")) nodes[el.dataset.role] = el;

  const textSizes = { standard: "标准", large: "大", largest: "特大" };
  const textSizeToScale = { standard: 100, large: 115, largest: 130 };
  const scaleToTextSize = (scale) => (scale < 108 ? "standard" : scale <= 122 ? "large" : "largest");
  const textSizeKey = "aiwatcher_text_size";
  const fontScaleKey = "aiwatcher_font_scale";
  const orbSizeKey = "aiwatcher_orb_size";
  const themeKey = "aiwatcher_theme";
  const browseReminderKey = "aiwatcher_browse_reminder_minutes";
  const careModeKey = "aiwatcher_care_mode";
  const textSizeManualKey = "aiwatcher_text_size_manual";
  const verifyModeKey = "aiwatcher_verify_mode";
  const verifyMutedKey = "aiwatcher_verify_muted_kinds";
  const verifyModes = { light: true, standard: true, guardian: true };
  const validThemes = { light: true, dark: true, system: true };
  let positionBall = null;

  // 所有设置已迁至桌面端「扩展设置 / 设置与诊断」，扩展侧只保留与本地服务的双向同步。
  function initSettingsSync() {
    let textSizeManual = false;
    let lastServerDisplayFp = null;
    let lastServerCareMode = null;
    let lastServerVerifyMode = null;
    let lastServerMutedKey = null;
    const linkedScaleFor = (mode) => (mode === "guardian" ? 115 : 100);
    const systemDarkQuery = typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-color-scheme: dark)")
      : null;

    function resolveTheme(mode) {
      if (mode === "dark") return "dark";
      if (mode === "system") return systemDarkQuery?.matches ? "dark" : "light";
      return "light";
    }

    function applyTheme(mode) {
      const valid = Object.hasOwn(validThemes, mode) ? mode : "light";
      ui.theme = valid;
      wrap.dataset.theme = resolveTheme(valid);
    }

    function applyFontScale(scale, fallbackSize = "standard") {
      let nextScale = Number(scale);
      if (!Number.isFinite(nextScale) || nextScale < 85 || nextScale > 130) {
        const sizeKey = Object.hasOwn(textSizes, fallbackSize) ? fallbackSize : "standard";
        nextScale = textSizeToScale[sizeKey];
      }
      nextScale = Math.round(Math.max(85, Math.min(130, nextScale)));
      ui.fontScale = nextScale;
      wrap.dataset.textSize = scaleToTextSize(nextScale);
      wrap.style.setProperty("--aw-scale", String(nextScale / 100));
    }

    function applyOrbSize(size) {
      let next = Number(size);
      if (!Number.isFinite(next)) next = 56;
      next = Math.round(Math.max(40, Math.min(80, next)));
      const changed = ui.orbSize !== next;
      ui.orbSize = next;
      wrap.style.setProperty("--aw-orb-size", next + "px");
      nodes.ball.dataset.orbCompact = next < 46 ? "1" : "0";
      if (changed && typeof positionBall === "function") positionBall();
    }

    function applyBrowseReminderLimit(minutes) {
      let next = Number(minutes);
      if (!Number.isFinite(next)) next = 0;
      next = Math.round(Math.max(0, Math.min(240, next)));
      ui.browseReminderMinutes = next;
      if (next === 0 && ui.longBrowse.active) {
        ui.longBrowse = { active: false, elapsedMinutes: 0, limitMinutes: 0 };
        renderBall();
      }
    }

    function applyCareMode(enabled) {
      const next = enabled === true;
      const changed = ui.careMode !== next;
      ui.careMode = next;
      wrap.dataset.careMode = next ? "true" : "false";
      wrap.dataset.theme = resolveTheme(ui.theme);
      if (next && observationView !== "profile") observationView = "profile";
      if (changed) {
        syncCareTabLabels();
        if (ui.open) {
          switchTab(selectedTab);
          if (selectedTab === "profile" && ui.profile) renderProfile(ui.profile);
        }
        renderBall();
        renderBrowseNotice();
      }
    }

    if (systemDarkQuery) {
      const onThemeChange = () => {
        if (ui.theme === "system") wrap.dataset.theme = resolveTheme("system");
      };
      if (typeof systemDarkQuery.addEventListener === "function") systemDarkQuery.addEventListener("change", onThemeChange);
      else if (typeof systemDarkQuery.addListener === "function") systemDarkQuery.addListener(onThemeChange);
    }

    async function setVerifyMode(mode) {
      const valid = Object.hasOwn(verifyModes, mode) ? mode : "standard";
      lastServerVerifyMode = valid;
      const storagePatch = { [verifyModeKey]: valid };
      let linkedScale = null;
      if (textSizeManual !== true) {
        linkedScale = linkedScaleFor(valid);
        applyFontScale(linkedScale);
        storagePatch[fontScaleKey] = linkedScale;
        storagePatch[textSizeKey] = scaleToTextSize(linkedScale);
      }
      try {
        await chrome.storage?.local?.set(storagePatch);
      } catch { /* 忽略同步缓存失败 */ }
      if (linkedScale !== null) void send({ type: "displaySettingsSet", font_scale: linkedScale });
      return send({ type: "verifySettingsSet", mode: valid });
    }
    applyVerifyModeSetting = setVerifyMode;

    applyFontScale(100);
    applyOrbSize(56);
    applyTheme("light");
    applyBrowseReminderLimit(0);
    applyCareMode(false);
    chrome.storage?.local?.get([
      textSizeKey, fontScaleKey, orbSizeKey, themeKey, browseReminderKey, careModeKey, textSizeManualKey, verifyModeKey,
    ]).then((saved = {}) => {
      if (saved[textSizeManualKey] === true) textSizeManual = true;
      const hasScale = Number.isFinite(Number(saved[fontScaleKey])) && Number(saved[fontScaleKey]) >= 85 && Number(saved[fontScaleKey]) <= 130;
      const hasSize = Object.hasOwn(textSizes, saved[textSizeKey]);
      const hasMode = Object.hasOwn(verifyModes, saved[verifyModeKey]);
      if (hasScale) applyFontScale(Number(saved[fontScaleKey]));
      else if (hasSize) applyFontScale(textSizeToScale[saved[textSizeKey]]);
      else if (textSizeManual !== true && hasMode) applyFontScale(linkedScaleFor(saved[verifyModeKey]));
      if (saved[orbSizeKey] != null) applyOrbSize(saved[orbSizeKey]);
      if (saved[themeKey] != null) applyTheme(saved[themeKey]);
      if (saved[browseReminderKey] != null) applyBrowseReminderLimit(saved[browseReminderKey]);
      if (saved[careModeKey] != null) applyCareMode(saved[careModeKey] === true);
    }).catch(() => {});

    chrome.storage?.onChanged?.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes[textSizeManualKey]) textSizeManual = changes[textSizeManualKey].newValue === true;
      if (changes[fontScaleKey]) applyFontScale(changes[fontScaleKey].newValue);
      else if (changes[textSizeKey]) applyFontScale(textSizeToScale[changes[textSizeKey].newValue] ?? 100);
      if (changes[orbSizeKey]) applyOrbSize(changes[orbSizeKey].newValue);
      if (changes[themeKey]) applyTheme(changes[themeKey].newValue);
      if (changes[browseReminderKey]) applyBrowseReminderLimit(changes[browseReminderKey].newValue);
      if (changes[careModeKey]) applyCareMode(changes[careModeKey].newValue === true);
      if (changes[verifyModeKey] && textSizeManual !== true && !changes[textSizeKey] && !changes[fontScaleKey]) {
        applyFontScale(linkedScaleFor(changes[verifyModeKey].newValue));
      }
    });

    syncDisplaySizeFromServer = async () => {
      const [res, careRes] = await Promise.all([
        send({ type: "displaySettingsGet" }),
        send({ type: "careModeGet" }).catch(() => null),
      ]);
      if (careRes?.ok && typeof careRes.data?.care_mode === "boolean") {
        const nextCare = careRes.data.care_mode === true;
        if (nextCare !== lastServerCareMode) {
          lastServerCareMode = nextCare;
          applyCareMode(nextCare);
          try { await chrome.storage?.local?.set({ [careModeKey]: nextCare }); } catch { /* 忽略同步缓存失败 */ }
        }
      }
      if (!res?.ok || !res.data) return;
      const d = res.data;
      const nextScale = Number.isInteger(d.font_scale) && d.font_scale >= 85 && d.font_scale <= 130
        ? d.font_scale
        : (Object.hasOwn(textSizes, d.text_size) ? textSizeToScale[d.text_size] : 100);
      const nextSize = scaleToTextSize(nextScale);
      const nextOrb = Number.isInteger(d.orb_size) && d.orb_size >= 40 && d.orb_size <= 80 ? d.orb_size : 56;
      const nextTheme = Object.hasOwn(validThemes, d.theme) ? d.theme : "light";
      const nextRemind = Number.isInteger(d.browse_reminder_minutes) && d.browse_reminder_minutes >= 0 && d.browse_reminder_minutes <= 240
        ? d.browse_reminder_minutes : 0;
      const fp = JSON.stringify([nextScale, nextOrb, nextTheme, nextRemind]);
      if (fp === lastServerDisplayFp) return;
      if (lastServerDisplayFp !== null && nextScale !== ui.fontScale) textSizeManual = true;
      lastServerDisplayFp = fp;
      applyFontScale(nextScale);
      applyOrbSize(nextOrb);
      applyTheme(nextTheme);
      applyBrowseReminderLimit(nextRemind);
      try {
        await chrome.storage?.local?.set({
          [textSizeKey]: nextSize,
          [fontScaleKey]: nextScale,
          [orbSizeKey]: nextOrb,
          [themeKey]: nextTheme,
          [browseReminderKey]: nextRemind,
          ...(textSizeManual ? { [textSizeManualKey]: true } : {}),
        });
      } catch { /* 忽略同步缓存失败 */ }
    };

    syncVerifySettingsFromServer = async () => {
      const res = await send({ type: "verifySettingsGet" });
      if (!res?.ok || !res.data) return;
      const patch = {};
      const nextMode = res.data.mode;
      if (Object.hasOwn(verifyModes, nextMode) && nextMode !== lastServerVerifyMode) {
        lastServerVerifyMode = nextMode;
        patch[verifyModeKey] = nextMode;
      }
      if (Array.isArray(res.data.muted_kinds)) {
        const nextMuted = res.data.muted_kinds.filter((k) => typeof k === "string");
        const fp = JSON.stringify(nextMuted);
        if (fp !== lastServerMutedKey) {
          lastServerMutedKey = fp;
          patch[verifyMutedKey] = nextMuted;
        }
      }
      if (Object.keys(patch).length) {
        try { await chrome.storage?.local?.set(patch); } catch { /* 忽略同步缓存失败 */ }
      }
    };

    void syncDisplaySizeFromServer();
    void syncVerifySettingsFromServer();
  }

  let selectedTab = "profile";
  let observationView = "profile";
  let profileScroll = 0;
  let evidencePageScroll = 0;
  let renderVerify = null;
  let applyVerifyModeSetting = null;
  let syncDisplaySizeFromServer = null;
  let syncVerifySettingsFromServer = null;
  const verifyCloseListeners = new Set();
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
    selectedTab = tabs.has(id) ? id : "profile";
    const observing = selectedTab === "profile";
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
    nodes.verifyPane.hidden = selectedTab !== "verify";
    updateNav(tabs, selectedTab);
    updateNav(observationTabs, observationView);
    // 切回概览：这块上次可能因为"看不见"没有取数，这时补一次（取过就不再取）
    if (ui.open && selectedTab === "profile" && observationView === "profile") {
      const overviewHost = nodes.body.querySelector('[data-role="stream-overview"]');
      // 上次没画出来（present 不为 1），或者上次停在 pending（还要接着追）
      if (overviewHost && (overviewHost.dataset.present !== "1" || ui.overviewPending)) void fillStreamOverview(overviewHost);
    }
    try {
      if (showingAnalysis) analysisApi.render(nodes.analysisPane);
      else analysisApi?.stop?.();
    } catch { /* 浏览分析出错时其它页面仍可用 */ }
    if (ui.open && selectedTab === "verify") renderVerify?.();
  }

  function syncCareTabLabels() {
    const profileTab = tabs.get("profile");
    if (profileTab) profileTab.textContent = ui.careMode ? "为您推荐" : "推荐观察";
    const verifyTab = tabs.get("verify");
    if (verifyTab) {
      const cnt = Number(verifyTab.dataset.count) || 0;
      verifyTab.replaceChildren(document.createTextNode(ui.careMode ? "真假查一查" : "内容核验"));
      if (cnt) verifyTab.appendChild(h("span", "aw-tab-pill", String(cnt)));
    }
  }

  // 浏览器原生语音朗读（零依赖、不联网，单实例互斥切换）
  let activeSpeakBtn = null;
  function speakText(text, btn) {
    const synth = typeof window !== "undefined" ? window.speechSynthesis : null;
    if (!synth || typeof SpeechSynthesisUtterance !== "function") return;
    const wasSame = activeSpeakBtn === btn && synth.speaking;
    try { synth.cancel(); } catch {}
    if (activeSpeakBtn) {
      activeSpeakBtn.dataset.speaking = "0";
      activeSpeakBtn.textContent = "朗读";
      activeSpeakBtn = null;
    }
    if (wasSame) return;
    const clean = String(text || "").trim();
    if (!clean) return;
    const utter = new SpeechSynthesisUtterance(clean);
    utter.lang = "zh-CN";
    utter.rate = 0.92;
    const reset = () => {
      if (activeSpeakBtn === btn) activeSpeakBtn = null;
      if (btn) {
        btn.dataset.speaking = "0";
        btn.textContent = "朗读";
      }
    };
    utter.onend = reset;
    utter.onerror = reset;
    activeSpeakBtn = btn;
    if (btn) {
      btn.dataset.speaking = "1";
      btn.textContent = "停止朗读";
    }
    try { synth.speak(utter); } catch { reset(); }
  }
  globalThis.__aiWatcherSpeak = speakText;

  tabButton(nodes.tabs, tabs, "profile", "推荐观察", () => switchTab("profile"));
  tabButton(nodes.tabs, tabs, "verify", "内容核验", () => switchTab("verify"));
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
    isCareMode: () => ui.careMode === true,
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
          tab.replaceChildren(document.createTextNode(ui.careMode ? "真假查一查" : "内容核验"));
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

  // 抽屉顶部常驻提示：只在确实缺配置时出现，说明影响了什么、引导回到桌面端处理。
  function renderClientNotice() {
    const note = nodes.clientNotice;
    if (!note) return;
    const { model, search } = credentialState();
    const text = model === "locked" ? "模型服务凭据暂不可用，请回到 AI Watcher 桌面端「服务连接」重新配置；分类仍由本地规则完成。"
      : model === "missing" ? "还没配置模型服务：叙述与推荐理由暂用本地模板，分类仍由本地规则完成；请在桌面端「服务连接」配置。"
        : search === "locked" ? "来源检索凭据暂不可用，请回到 AI Watcher 桌面端「服务连接」重新配置。"
          : search === "missing" ? "检索未配置：内容核验多半只能给出「待补证」，请回到 AI Watcher 桌面端「服务连接」配置。"
            : "";
    if (!text) {
      if (!note.hidden) note.replaceChildren();
      note.hidden = true;
      delete note.dataset.text;
      return;
    }
    note.hidden = false;
    if (note.dataset.text === text) return;
    note.replaceChildren(h("span", "aw-note-text", text));
    note.dataset.text = text;
  }

  function renderBrowseNotice() {
    const note = nodes.browseNotice;
    if (!note) return;
    const info = ui.longBrowseDrawerNotice;
    if (!info) {
      if (!note.hidden) note.replaceChildren();
      note.hidden = true;
      return;
    }
    note.hidden = false;
    const text = ui.careMode
      ? "您已经连续看视频 " + info.elapsedMinutes + " 分钟了，休息一下眼睛吧。"
      : "已连续浏览 B 站 " + info.elapsedMinutes + " 分钟，已达到你设定的 " + info.limitMinutes + " 分钟提醒。";
    if (note.dataset.text === text) return;
    note.dataset.text = text;
    const btn = h("button", "aw-note-btn", "知道了");
    btn.type = "button";
    btn.addEventListener("click", () => {
      ui.longBrowseDrawerNotice = null;
      delete note.dataset.text;
      renderBrowseNotice();
    });
    note.replaceChildren(h("span", "aw-note-text", text), btn);
  }

  function isVideoPlayingHere() {
    try {
      const v = document.querySelector("video");
      return Boolean(v && !v.paused && !v.ended && v.readyState >= 2);
    } catch {
      return false;
    }
  }

  async function tickBrowseReminder() {
    if (ui.browseReminderMinutes <= 0) {
      if (ui.longBrowse.active) {
        ui.longBrowse = { active: false, elapsedMinutes: 0, limitMinutes: 0 };
        renderBall();
      }
      return;
    }
    const res = await send({
      type: "browseReminderTick",
      visible: document.visibilityState === "visible",
      focused: typeof document.hasFocus === "function" ? document.hasFocus() : true,
      playing: isVideoPlayingHere(),
      limit_minutes: ui.browseReminderMinutes,
    });
    if (!res?.ok || !res.data) return;
    const next = {
      active: res.data.active === true && !isPaused(),
      elapsedMinutes: Number(res.data.elapsedMinutes) || 0,
      limitMinutes: Number(res.data.limitMinutes) || ui.browseReminderMinutes,
    };
    const changed = ui.longBrowse.active !== next.active
      || ui.longBrowse.elapsedMinutes !== next.elapsedMinutes
      || ui.longBrowse.limitMinutes !== next.limitMinutes;
    ui.longBrowse = next;
    if (changed) renderBall();
  }

  async function acknowledgeBrowseReminder() {
    if (ui.longBrowse.active) {
      ui.longBrowseDrawerNotice = {
        elapsedMinutes: ui.longBrowse.elapsedMinutes,
        limitMinutes: ui.longBrowse.limitMinutes,
      };
      ui.longBrowse = { ...ui.longBrowse, active: false };
      renderBall();
      renderBrowseNotice();
      void send({ type: "browseReminderAck" });
    }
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
    // 换页（新的 pathname）才重新试一次：服务端已经明确说 "球恒为 null" 的页，
    // 不要每 1.2 秒再问一遍；换页/换视频时新的页面请求会再试。
    const pageKey = location.pathname;
    if (ui.adviceKey !== pageKey) {
      ui.adviceKey = pageKey;
      ui.adviceSince = Date.now();
      ui.adviceSuppressed = false;
    }
    if (ui.adviceSuppressed) {
      host.dataset.adviceDebug = "no_ball";
      return;
    }
    const why = adviceWhyOff();
    if (why) {
      // 只清外观，不清"这一页已经待了多久"：抽屉一开一关不该让它重新等 3 秒。
      host.dataset.adviceDebug = why;
      setAdvice(null);
      return;
    }
    const key = pageKey;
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
      // 服务端已经回复"没有球"（ball 恒为 null）：这一页不再轮询。
      if (data && ballValue == null) ui.adviceSuppressed = true;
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
          if (!ui.adviceBusy && !ui.adviceSuppressed) scheduleAdvice(advicePollDelay());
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
    const longBrowseActive = ui.longBrowse?.active === true && !isPaused();
    if (longBrowseActive) ball.dataset.longBrowse = "1";
    else delete ball.dataset.longBrowse;
    const mainTopic = state === "online" && topic ? " · 主要主题：" + label(topic.t) : "";
    const browseText = longBrowseActive
      ? "已连续浏览 B 站 " + ui.longBrowse.elapsedMinutes + " 分钟（设定 " + ui.longBrowse.limitMinutes + " 分钟）"
      : "";
    ball.setAttribute(
      "aria-label",
      "打开 AI Watcher，" + status + mainTopic
        + (browseText ? "，" + browseText : "")
        + (noKey ? "，未配置模型 Key" : "")
        + (hasVerification ? "，有内容核验结果" : ""),
    );
    const modeTag = mode && mode !== "real" ? " · " + (DATA_LABELS[mode] || "来源未知") : "";
    nodes.caption.textContent = browseText || ((online && mode
      ? status + modeTag + " · " + count(sampleCount) + " 次推荐曝光 · 近 " + (win?.days ?? 7) + " 天"
      : status) + mainTopic + (hasVerification ? " · 有核验结果" : ""));
  }

  function renderContextLine() {
    const context = nodes.context;
    if (!context) return;
    const days = ui.profile?.window?.days ?? ui.status?.window?.days ?? 7;
    const text = "近 " + days + " 天的浏览记录";
    if (context.textContent !== text) context.textContent = text;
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
    const agentPending = Number(p?.ai?.pending) || 0;
    if (p?.window?.exposure_count && agentPending > 0) {
      const c = h("span", "aw-chip", "内容标注中 · 还有 " + agentPending + " 条");
      c.dataset.tone = "info";
      nodes.chips.appendChild(c);
    }
    if (p?.window?.exposure_count && p.ai?.degraded) {
      const c = h("span", "aw-chip", "叙述使用本地模板");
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
      ["用户目标", "g", p.goal_cmp, p.goal?.present ? "目标或主题样本不足，暂不能比较。" : "请回到 AI Watcher 桌面端「扩展设置」设置目标后查看对照。"],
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
    if (note.startsWith("未设置目标")) return "请回到 AI Watcher 桌面端「扩展设置」设置目标后查看对照。";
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

  // 首屏深墨钴蓝主视窗：整合当前目标摘要条 + 观察结论 + 统计依据入口。
  function renderConclusion(body) {
    const p = ui.profile;
    const sec = section("观察结论");
    sec.classList.add("aw-observation");
    const goal = p?.goal;
    const goalRow = h("div", "aw-focal-goal");
    const goalLeft = h("div", "aw-focal-goal-left");
    goalLeft.appendChild(h("span", "aw-focal-goal-text", goal?.present ? goal.text : "尚未设置浏览目标"));
    const goalHint = h("span", "aw-focal-hint", goal?.present ? "在桌面端「扩展设置」修改" : "请回到桌面端「扩展设置」设置目标");
    goalRow.append(goalLeft, goalHint);
    sec.appendChild(goalRow);

    const observation = (p.alerts ?? []).map((alert) => observationByRule[alert.rule_id]).find(Boolean);
    // 主画像的叙述是用户点开「推荐观察」最先要读的一段；此前只进指纹、不进 DOM。
    // 有合法模型/模板叙述时优先显示，提醒规则作为没有叙述时的兜底。
    const modelNarrative = typeof p?.ai?.narrative === "string" ? p.ai.narrative.trim() : "";
    const conclusion = modelNarrative || observation?.[0] || (p.exposure?.available
      ? "近期记录里暂未发现需要特别留意的推荐变化。"
      : "推荐记录还不够，暂时看不出分布特点。在 B 站首页多浏览几屏或点开几条视频后，这里会自动更新观察结果。");
    sec.appendChild(h("p", "aw-concl", conclusion));
    sec.appendChild(h("p", "aw-foot aw-observation-freshness"));
    if (ui.careMode && typeof window.speechSynthesis === "object") {
      const speakBtn = h("button", "aw-speak-btn", "朗读");
      speakBtn.type = "button";
      speakBtn.dataset.role = "care-speak-overview";
      speakBtn.dataset.speaking = "0";
      speakBtn.addEventListener("click", () => speakText(conclusion, speakBtn));
      sec.appendChild(speakBtn);
    }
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

  // ---- 首屏：延伸浏览（recommendations 为空且无说明时整块不出现）----
  const FIRST_RECOMMENDATION_HINT = "推荐来自你最近刷到但还没点开或播放过的视频。初次使用时，请先正常浏览一段时间。";
  function formatDuration(seconds) {
    const s = Number(seconds);
    if (!Number.isFinite(s) || s <= 0) return "";
    const total = Math.round(s);
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    if (hrs > 0) return hrs + ":" + String(mins).padStart(2, "0") + ":" + String(secs).padStart(2, "0");
    return String(mins).padStart(2, "0") + ":" + String(secs).padStart(2, "0");
  }

  function recWhy(rec) {
    if (rec && rec.why) return trunc(rec.why, 40);
    const b = (rec && rec.basis) || {};
    const parts = [];
    if (typeof b.goal_match === "number" && b.goal_match >= 0.6) parts.push("与当前目标方向一致");
    if (typeof b.fills_gap === "number" && b.fills_gap >= 0.6) parts.push("近期此类主题推荐较少");
    if (typeof b.source_diversity === "number" && b.source_diversity >= 0.6) parts.push("来自较少出现的来源");
    if (Number(rec?.exposure_count) === 1) parts.push("近期首次刷到，尚未点开");
    else if (typeof b.novelty === "number" && b.novelty >= 0.6) parts.push("近期较少刷到，尚未点开");
    return parts.length ? parts.slice(0, 2).join("；") : "近期推荐流中出现过，尚未点开";
  }

  /** 推荐不足 / 为空时的原因说明：新服务端给 recommendation_state；老服务端与预览页按可得字段兜底。 */
  function recommendationNote(profile) {
    const g = profile && profile.goal;
    if (!g || !g.present) return "";
    const recs = (profile && profile.recommendations) || [];
    const state = profile?.recommendation_state?.state;
    if (state === "unique") return "近期符合这个需求的视频不多，只找到这一条。";
    if (state === "empty_unrelated") return "近期的记录与当前需求的方向不符，没有找到符合要求的视频。";
    if (state === "empty_insufficient") return "有部分记录的资料（标题、简介或分类）不足，暂时无法确认是否符合你的需求。";
    if (state === "empty_all_seen") return "这段时间刷到过的视频，你都已经点开或播放过了。";
    if (state === "empty_no_samples") return "暂时还没有记录到视频。" + FIRST_RECOMMENDATION_HINT;
    if (state === "ok" || state === "no_goal") return "";
    // 没有 state 字段（旧服务端或预览页）：按可得字段兜底。
    if (recs.length === 1) return "近期符合这个需求的视频不多，只找到这一条。";
    if (recs.length > 1) return "";
    const w = profile?.window || {};
    if (Number(w.unknown_topic_ratio) > 0 || Number(w.known_topic_ratio) < 0.5) {
      return "有部分记录的资料（标题、简介或分类）不足，暂时无法确认是否符合你的需求。";
    }
    if (Number(w.unique_items) > 0 && Number(w.action_count) >= Number(w.unique_items)) {
      return "这段时间刷到过的视频，你都已经点开或播放过了。";
    }
    return "近期的记录与当前需求的方向不符，没有找到符合要求的视频。";
  }

  function searchFallbackForGoal(profile) {
    const g = profile && profile.goal;
    if (!g || !g.present) return null;
    const fromState = profile?.recommendation_state?.search;
    if (fromState && typeof fromState.url === "string" && /^https?:\/\//.test(fromState.url)) {
      return {
        keyword: trunc(fromState.keyword || g.text || "相关方向", 24),
        url: fromState.url,
      };
    }
    const sugSearch = (profile?.ai?.suggestions || []).find((s) => s?.search && typeof s.search.url === "string" && /^https?:\/\//.test(s.search.url))?.search;
    if (sugSearch) {
      return {
        keyword: trunc(sugSearch.keyword || g.text || "相关方向", 24),
        url: sugSearch.url,
      };
    }
    return null;
  }

  function renderRecommendations(body) {
    const recs = (ui.profile && ui.profile.recommendations) || [];
    const note = recommendationNote(ui.profile);
    const searchFallback = searchFallbackForGoal(ui.profile);
    if (!recs.length && !note && !searchFallback) return;
    const wrap = h("section");
    const head = h("div", "aw-group-head");
    head.appendChild(h("span", "aw-group-title", ui.careMode ? "为您挑的好视频" : "延伸浏览"));
    if (recs.length) head.appendChild(h("span", "aw-group-meta", ui.careMode ? "点标题直接看" : "刷到过未点开"));
    wrap.appendChild(head);
    if (recs.length) {
      // `.aw-rec` 是验收/样式沿用的推荐区容器标记：槽位在容器内，界面文字和链接
      // 仍由 `.aw-rec-slot` 控制。
      const stack = h("div", "aw-slot-stack aw-rec");
      recs.slice(0, 3).forEach((rec, idx) => {
        // 槽位本身不是链接：标题是唯一的视频链接，编号/来源/理由在槽位里，
        // 否则读屏与验收读到的 a.innerText 会混入整张卡的所有文字。
        const item = h("div", "aw-rec-slot");
        const num = h("span", "aw-slot-num", String(idx + 1).padStart(2, "0"));
        const title = link(rec.url, rec.title || rec.content_id) || h("span", null, rec.title || rec.content_id || "—");
        title.classList.add("aw-rec-title");
        const metaParts = [rec.source_name || "未知来源"];
        if (rec.page_context) metaParts.push(CONTEXT_LABELS[rec.page_context] || rec.page_context);
        const topicTags = Array.isArray(rec.topics) && rec.topics.length
          ? rec.topics.slice(0, 2)
          : (Array.isArray(rec.topic_ids) ? rec.topic_ids.slice(0, 2).map((t) => BALL_TOPIC_LABELS[t] || label(t)) : []);
        if (topicTags.length) metaParts.push(topicTags.join(" / "));
        const dur = formatDuration(rec.duration_s);
        if (dur) metaParts.push(dur);
        const meta = h("span", "aw-rec-src", metaParts.join(" · "));
        const why = h("span", "aw-rec-why", recWhy(rec));
        item.append(num, title, meta, why);
        if (rec.url) {
          const arrow = h("span", "aw-rec-arrow", "↗");
          arrow.setAttribute("aria-hidden", "true");
          item.appendChild(arrow);
        }
        stack.appendChild(item);
      });
      wrap.appendChild(stack);
    }
    if (note) wrap.appendChild(h("div", "aw-muted aw-rec-note", note));
    if (searchFallback) {
      const sLink = h("a", "aw-rec-search-card");
      sLink.href = searchFallback.url;
      sLink.target = "_blank";
      sLink.rel = "noreferrer noopener";
      sLink.dataset.role = "search-link";
      sLink.title = "去 B 站搜索「" + searchFallback.keyword + "」（非近期已曝光视频）";
      const left = h("span");
      left.append(
        document.createTextNode("去 B 站搜索：" + searchFallback.keyword),
        h("span", "aw-rec-search-sub", "外部主动搜索入口（非近期已曝光视频）"),
      );
      const arrow = h("span", null, "↗");
      arrow.setAttribute("aria-hidden", "true");
      sLink.append(left, arrow);
      wrap.appendChild(sLink);
    }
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
    inner.appendChild(h("p", "aw-guide-hint", "各项指标的含义、读法与使用限制可在桌面端「指标说明」查看。"));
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
    const text = ui.online === false ? "本地服务未连接，请确认 AI Watcher 桌面端已启动。"
      : isPaused() ? "采集已暂停，请回到 AI Watcher 桌面端「扩展设置」恢复采集。"
      : captureState()?.loadFailed ? "请刷新 B 站页面，重新加载采集模块。"
      : ui.profileUnavailable ? "暂时无法读取数据，可点击右上角刷新重试，或检查 AI Watcher 桌面端是否正在运行。"
      : ui.profile ? FIRST_RECOMMENDATION_HINT
      : "正在读取数据…";
    if (message.textContent !== text) message.textContent = text;
  }

  // ---- 概览页（来自浏览分析 profile 的新逻辑字段）----
  // 只在「概览」页出现；每个打开周期取一次，pending 时继续追，但先把本地方向建议显示出来。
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

  // 概览还停在 pending 时的追取上限：每次 1.5 秒，40 次约 60 秒。
  const OVERVIEW_PENDING_MAX = 40;

  /** 手动刷新：概览与浏览分析面板里缓存的旧结论都作废。 */
  function invalidateStreamCaches() {
    ui.streamOverview = null;
    ui.streamOverviewPendingData = null;
    ui.streamOverviewAt = 0;
    ui.overviewPending = false;
    ui.overviewPendingTries = 0;
    if (ui.overviewTimer) { clearTimeout(ui.overviewTimer); ui.overviewTimer = null; }
    try { analysisApi?.newSession?.(); } catch { /* 面板没加载也不影响 */ }
    try {
      if (selectedTab === "profile" && observationView === "analysis" && typeof analysisApi?.render === "function") {
        analysisApi.render(nodes.analysisPane);
      }
    } catch { /* 浏览分析出错不影响其它页面 */ }
  }

  function scheduleOverviewRetry() {
    if (ui.overviewTimer) clearTimeout(ui.overviewTimer);
    ui.overviewTimer = null;
    if (ui.overviewPendingTries >= OVERVIEW_PENDING_MAX) return;
    ui.overviewTimer = setTimeout(() => {
      ui.overviewTimer = null;
      if (!ui.open || selectedTab !== "profile" || observationView !== "profile") return;
      const host = nodes.body.querySelector('[data-role="stream-overview"]');
      if (host) void fillStreamOverview(host);
    }, 1500);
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
      if (!ui.streamOverview && !ui.streamOverviewPendingData) renderOverviewSkeleton(host);
      // 同一时间只发一个请求：后画的容器等同一个 promise，不重复打接口。
      ui.overviewPromise = ui.overviewPromise ?? (async () => {
        const res = await send({ type: "mineProfile" }).catch(() => null);
        const data = res && res.ok && res.data ? res.data : null;
        // 解读还在生成（pending）时不能把它当终态缓存：保留上一份可用的概览（没有就画骨架），
        // 本轮打开内继续追，直到拿到非 pending 的结果或到追取上限。
        // 但 pending 响应里的 overview 是本地组装的，先存一份并立即显示；不能因为解读没出来就把它丢掉。
        if (data && data.expression && data.expression.reason === "pending") {
          ui.overviewPending = true;
          ui.overviewPendingTries += 1;
          if (!ui.streamOverview && !ui.streamOverviewPendingData) ui.streamOverviewPendingData = data;
          scheduleOverviewRetry();
        } else if (data) {
          ui.overviewPending = false;
          ui.overviewPendingTries = 0;
          ui.streamOverview = data;
          ui.streamOverviewPendingData = null;
          ui.streamOverviewAt = Date.now();
        }
      })().finally(() => { ui.overviewPromise = null; });
      await ui.overviewPromise;
    }
    if (!host.isConnected) return;
    // pending 且连本地概览都还没有时保留骨架（追取计时器会继续），不要清空。
    const shown = ui.streamOverview ?? ui.streamOverviewPendingData;
    if (!shown && ui.overviewPending) return;
    const drawn = api.renderOverviewInto(host, shown);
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
      renderContextLine();
      body.textContent = "";
      const hasSamples = ui.profile?.window?.exposure_count > 0;
      // 候选可以来自搜索曝光：那时 exposure_count（首页+视频相关）合法地为 0，
      // 但 recommendations 里有内容，不能因为"没有推荐曝光"就把候选整块藏掉。
      const hasRecs = (ui.profile?.recommendations ?? []).length > 0;
      const recNote = recommendationNote(ui.profile);
      if (hasSamples) {
        renderConclusion(body);
      } else if (!hasRecs && !recNote) {
        const empty = section(ui.profile ? "等待推荐样本" : "推荐观察");
        const message = h("div", "aw-muted");
        message.dataset.role = "empty-message";
        message.setAttribute("role", "status");
        empty.appendChild(message);
        body.appendChild(empty);
        renderEmptyMessage();
      }
      // 方向建议区块置于观察结论下方、延伸浏览上方
      const overviewHost = h("div", "aw-overview-stream");
      overviewHost.dataset.role = "stream-overview";
      body.appendChild(overviewHost);
      void fillStreamOverview(overviewHost);
      if (hasSamples || hasRecs || recNote) {
        renderRecommendations(body);
      }
      evidencePane.replaceChildren();
      renderDetails(evidencePane, openFolds);
      renderFooter();
      renderBrowseNotice();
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
      void syncVerifySettingsFromServer?.();
    }
    renderBallOnly();
    if (ui.open) {
      renderChips();
      renderContextLine();
      renderFooter();
    }
    renderEmptyMessage();
    renderObservationFreshness();
    return ui.online;
  }

  async function refreshProfile(options) {
    const force = !!(options && options.force);
    if (ui.profileBusy && !force) return;
    const seq = ++ui.profileSeq;
    ui.profileBusy = true;
    const previousGoal = ui.profile ? JSON.stringify(ui.profile.goal ?? null) : null;
    const previousHadSamples = (ui.profile?.window?.exposure_count ?? 0) > 0;
    const res = await send({ type: "profile", days: 7 });
    if (seq !== ui.profileSeq) return res;
    ui.profileBusy = false;
    const unavailable = !res?.ok;
    const availabilityChanged = ui.profileUnavailable !== unavailable;
    ui.profileUnavailable = unavailable;
    if (res?.ok) {
      // 桌面端改目标或清空数据时，扩展不会收到单独事件。主画像一旦发现目标块变了
      // 或从有样本变成空样本，就把浏览分析的旧结论一起作废，避免继续显示上一轮方向。
      const nextGoal = JSON.stringify(res.data.goal ?? null);
      const nextHadSamples = (res.data?.window?.exposure_count ?? 0) > 0;
      const goalChanged = previousGoal !== null && nextGoal !== previousGoal;
      const cleared = previousHadSamples && !nextHadSamples;
      ui.profile = res.data;
      renderContextLine();
      if (goalChanged || cleared) invalidateStreamCaches();
    }
    const fp = profileFingerprint(ui.profile);
    // 指纹没变、或用户正在编辑 → 完全不碰 DOM（球上的数字照常刷新）。
    if (isEditing() || (!force && !availabilityChanged && fp === ui.renderedFp)) {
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
      void acknowledgeBrowseReminder();
      // 只有"真的从关到开"才算新的一轮
      if (changed) {
        ui.streamOverview = null;
        ui.streamOverviewPendingData = null;
        ui.streamOverviewAt = 0;
        ui.overviewPending = false;
        ui.overviewPendingTries = 0;
        if (ui.overviewTimer) { clearTimeout(ui.overviewTimer); ui.overviewTimer = null; }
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
        const elW = element.offsetWidth || ui.orbSize || 56;
        const maxRight = Math.max(20, vw - elW - 20);
        position = clamp(position.right > vw / 2 - elW / 2 ? maxRight : 20, position.bottom);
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
  nodes.refresh.addEventListener("click", async () => {
    if (ui.refreshBusy) return;
    ui.refreshBusy = true;
    nodes.refresh.disabled = true;
    nodes.refresh.dataset.busy = "1";
    // 手动刷新：概览与浏览分析侧也要重新要一次新结论，不只刷主画像。
    invalidateStreamCaches();
    try {
      await refreshStatus();
      await refreshProfile({ force: true });
    } finally {
      ui.refreshBusy = false;
      nodes.refresh.disabled = false;
      delete nodes.refresh.dataset.busy;
    }
  });
  nodes.close.addEventListener("click", () => setOpen(false));
  shadow.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !ui.open) return;
    event.stopPropagation();
    setOpen(false);
  });

  host.style.display = "block";
  document.documentElement.appendChild(host);
  positionBall = makeDraggable(nodes.ball, nodes.launcher, "both", { right: 20, bottom: 22 }, "aiwatcher_ball_position", ({ right, bottom }) => {
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const elW = nodes.launcher.offsetWidth || ui.orbSize || 56;
    const isLeft = right > vw / 2 - elW / 2;
    nodes.launcher.dataset.side = isLeft ? "left" : "right";
    wrap.style.setProperty("--ball-right", right + "px");
    wrap.style.setProperty("--ball-left", Math.max(16, vw - right - elW) + "px");
    wrap.style.setProperty("--ball-bottom", bottom + "px");
  }, { snapHorizontal: true });
  const positionDrawer = makeDraggable(nodes.dragHandle, nodes.drawer, "horizontal", { right: 0, bottom: 0 },
    "aiwatcher_drawer_position", ({ right }) => wrap.style.setProperty("--drawer-right", right + "px"));
  enableDrawerResize();

  initSettingsSync();
  renderBallOnly();
  refreshStatus()
    .then(() => {
      if (ui.online) return refreshProfile();
      return null;
    })
    .catch(() => {});

  // 抽屉关着时只刷球上的数字（5s，不重绘）；同时上报连续浏览计时心跳。
  setInterval(() => {
    refreshStatus().catch(() => {});
    tickBrowseReminder().catch(() => {});
  }, 5000);
  void tickBrowseReminder();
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
