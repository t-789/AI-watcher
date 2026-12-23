import { escapeHtml, renderLayout, safeJsonForScript } from "./site-pages.js";

const DEMO_STYLES = `
.topbar {
  position: static;
}

.demo-main {
  flex: 1;
  width: 100%;
  max-width: 1220px;
  margin: 0 auto;
  padding: 20px 24px 36px;
  display: flex;
  flex-direction: column;
  gap: 16px;
  --aw-bg: #EEF1F6;
  --aw-chassis-top: #F7F8FB;
  --aw-surface: #FFFFFF;
  --aw-surface-subtle: #FCFDFF;
  --aw-well: #F4F6FA;
  --aw-ink: #0B1120;
  --aw-secondary: #475569;
  --aw-muted: #64748B;
  --aw-accent: #2563EB;
  --aw-accent-hover: #1D4ED8;
  --aw-accent-soft: #EAF1FF;
  --aw-accent-soft-ink: #1D4ED8;
  --aw-line: rgba(11, 17, 32, 0.08);
  --aw-card-border: rgba(11, 17, 32, 0.065);
  --aw-control-line: rgba(11, 17, 32, 0.16);
  --aw-hover: #F1F5F9;
  --aw-slot-shadow: 0 1px 1px rgba(11, 17, 32, 0.04), 0 3px 10px rgba(15, 23, 42, 0.045);
  --aw-well-shadow: inset 0 1.5px 3px rgba(11, 17, 32, 0.055);
}

.demo-hero-bar {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px 20px;
  border-radius: var(--radius);
  background: #FFFFFF;
  border: 1px solid rgba(11, 17, 32, 0.065);
  box-shadow: var(--aw-slot-shadow);
}

.demo-title-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 16px;
}

.demo-heading {
  margin: 0;
  font-family: var(--font-display);
  font-size: clamp(22px, 2.4vw, 28px);
  line-height: 1.25;
  color: var(--aw-ink);
  letter-spacing: -0.02em;
}

.demo-sub {
  margin: 0;
  font-size: 14px;
  color: var(--aw-secondary);
}

.demo-input-row {
  display: flex;
  gap: 10px;
  align-items: stretch;
}

.demo-input {
  flex: 1;
  min-width: 0;
  min-height: 44px;
  padding: 10px 14px;
  border-radius: 12px;
  border: 1px solid var(--aw-control-line);
  background: #FFFFFF;
  color: var(--aw-ink);
  font: inherit;
  font-size: 14px;
  box-shadow: var(--aw-well-shadow);
}

.demo-input:focus {
  outline: 2px solid var(--aw-accent);
  outline-offset: 1px;
  border-color: var(--aw-accent);
}

.demo-load-btn {
  min-height: 44px;
  padding: 0 20px;
  border: 0;
  border-radius: 12px;
  background: var(--aw-accent);
  color: #FFFFFF;
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.15s ease, transform 0.1s ease;
}

.demo-load-btn:hover:not(:disabled) { background: var(--aw-accent-hover); }
.demo-load-btn:active:not(:disabled) { transform: scale(0.98); }
.demo-load-btn:disabled { opacity: 0.6; cursor: default; }

.demo-presets-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.demo-presets-label {
  font-size: 13px;
  color: var(--aw-secondary);
  font-weight: 500;
  margin-right: 2px;
}

.demo-preset-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 34px;
  padding: 5px 12px;
  border-radius: 999px;
  border: 1px solid var(--aw-control-line);
  background: #FFFFFF;
  color: var(--aw-ink);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}

.demo-preset-btn:hover {
  border-color: rgba(37, 99, 235, 0.36);
  color: var(--aw-accent);
  background: #F7F8FB;
}

.demo-preset-btn[data-active="1"] {
  border-color: var(--aw-accent);
  background: var(--aw-accent-soft);
  color: var(--aw-accent-soft-ink);
  font-weight: 600;
}

.demo-preset-chip {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--aw-accent-soft);
  color: var(--aw-accent-soft-ink);
  font-weight: 600;
}

.demo-inline-err {
  margin: 0;
  padding: 8px 12px;
  border-radius: 10px;
  background: #FEF2F2;
  border: 1px solid #FECACA;
  color: #B91C1C;
  font-size: 13px;
  line-height: 1.5;
}

.demo-inline-err[data-tone="info"] {
  background: var(--aw-accent-soft);
  border-color: rgba(37, 99, 235, 0.24);
  color: var(--aw-accent-soft-ink);
}

.demo-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1.15fr) minmax(360px, 0.85fr);
  gap: 16px;
  align-items: stretch;
}

.demo-left {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
}

.demo-right {
  position: relative;
  min-width: 0;
  min-height: 620px;
}

.demo-player-card {
  border-radius: var(--radius);
  overflow: hidden;
  background: #FFFFFF;
  border: 1px solid var(--aw-card-border);
  box-shadow: var(--aw-slot-shadow);
}

.demo-player-frame {
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  background: #0B1220;
}

.demo-player-frame iframe {
  width: 100%;
  height: 100%;
  border: 0;
  display: block;
}

.demo-player-empty {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 24px;
  text-align: center;
  color: rgba(226, 232, 240, 0.90);
  background: radial-gradient(70% 70% at 50% 30%, #162958 0%, #0B1120 100%);
  font-size: 14px;
}

.demo-video-meta {
  padding: 12px 16px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  border-top: 1px solid var(--aw-line);
  background: #FFFFFF;
}

.demo-video-meta-top {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.demo-video-title {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
  color: var(--aw-ink);
  line-height: 1.4;
}

.demo-video-sub {
  margin: 4px 0 0;
  font-size: 13px;
  color: var(--aw-secondary);
}

.demo-player-tip {
  margin: 0;
  font-size: 12.5px;
  color: var(--aw-muted);
  line-height: 1.45;
}

.demo-ext-link {
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  color: var(--aw-accent);
  text-decoration: none;
}

.demo-ext-link:hover { text-decoration: underline; }
.demo-ext-link::after { content: " ↗"; }

.demo-control-card {
  border-radius: var(--radius);
  padding: 14px 16px;
  background: #FFFFFF;
  border: 1px solid var(--aw-card-border);
  box-shadow: var(--aw-slot-shadow);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.demo-control-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.demo-control-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.demo-stat-group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}

.demo-asr-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 38px;
  padding: 0 14px;
  border: 0;
  border-radius: 10px;
  background: var(--aw-accent);
  color: #FFFFFF;
  font: inherit;
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.14s ease;
}

.demo-asr-btn:hover:not(:disabled) { background: var(--aw-accent-hover); }
.demo-asr-btn[data-listening="1"] { background: #B91C1C; }
.demo-asr-btn[data-listening="1"]:hover:not(:disabled) { background: #991B1B; }
.demo-asr-btn:disabled { opacity: 0.55; cursor: default; }

.demo-sec-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 38px;
  padding: 0 14px;
  border-radius: 10px;
  border: 1px solid var(--aw-control-line);
  background: #FFFFFF;
  color: var(--aw-ink);
  font: inherit;
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
}

.demo-sec-btn:hover:not(:disabled) { background: var(--aw-hover); }
.demo-sec-btn:disabled { opacity: 0.5; cursor: default; }

.demo-asr-stat {
  font-size: 13px;
  color: var(--aw-secondary);
  font-variant-numeric: tabular-nums;
}

.demo-asr-stat[data-live="1"] {
  color: #B91C1C;
  font-weight: 600;
}

.demo-quota-hint {
  font-size: 12.5px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--aw-well);
  color: var(--aw-secondary);
  font-variant-numeric: tabular-nums;
}

.demo-quota-hint[data-low="1"] {
  background: #FEF3C7;
  color: #B45309;
  font-weight: 600;
}

.demo-privacy-note {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--aw-secondary);
}

/* 雕塑感统一折叠模块（对齐 extension/content/verify-panel.js 与 perspectives-panel.js） */
.demo-fold {
  border-radius: 12px;
  border: 1px solid var(--aw-card-border);
  background: #FFFFFF;
  box-shadow: var(--aw-slot-shadow);
  overflow: hidden;
}

.demo-fold > summary {
  list-style: none;
  min-height: 44px;
  padding: 9px 12px;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--aw-ink);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  transition: background-color 120ms ease;
}

.demo-fold > summary:hover { background: var(--aw-hover); }
.demo-fold > summary::-webkit-details-marker { display: none; }
.demo-fold > summary::after {
  content: "+";
  width: 24px;
  height: 24px;
  border-radius: 999px;
  background: var(--aw-well);
  color: var(--aw-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  font-weight: 600;
  flex-shrink: 0;
  transition: background-color 140ms ease, color 140ms ease, transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
}
.demo-fold[open] > summary::after {
  background: var(--aw-accent);
  color: #FFFFFF;
  transform: rotate(45deg);
}

.demo-fold-body {
  padding: 10px 12px 12px;
  border-top: 1px solid var(--aw-line);
  background: var(--aw-surface-subtle);
}

.demo-transcript-list {
  max-height: 200px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13.5px;
  line-height: 1.55;
  color: var(--aw-ink);
}

.demo-transcript-item {
  display: flex;
  gap: 8px;
  align-items: baseline;
}

.demo-transcript-t {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--aw-muted);
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}

.demo-manual-input {
  width: 100%;
  min-height: 88px;
  padding: 9px 11px;
  border-radius: 10px;
  border: 1px solid var(--aw-control-line);
  font: inherit;
  font-size: 13.5px;
  line-height: 1.55;
  color: var(--aw-ink);
  background: #FFFFFF;
  resize: vertical;
  box-shadow: var(--aw-well-shadow);
}

.demo-manual-meta-grid {
  display: grid;
  grid-template-columns: 1fr 180px;
  gap: 8px;
  margin-bottom: 8px;
}

.demo-manual-field {
  min-height: 36px;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid var(--aw-control-line);
  font: inherit;
  font-size: 13px;
  color: var(--aw-ink);
  background: #FFFFFF;
}

/* 右侧精密瓷白实底面板（对齐插件抽屉 Token 与配色） */
.demo-drawer {
  position: absolute;
  inset: 0;
  border-radius: var(--radius);
  background: var(--aw-bg);
  border: 1px solid rgba(11, 17, 32, 0.10);
  box-shadow: var(--aw-slot-shadow);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.demo-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
  padding: 10px 14px;
  background: var(--aw-chassis-top);
  border-bottom: 1px solid var(--aw-line);
  flex-shrink: 0;
}

.demo-tab {
  min-height: 36px;
  border: 0;
  border-radius: 8px;
  background: rgba(11, 17, 32, 0.045);
  color: var(--aw-secondary);
  font: inherit;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;
}

.demo-tab:hover {
  color: var(--aw-ink);
  background: rgba(11, 17, 32, 0.075);
}

.demo-tab[data-active="1"] {
  background: #FFFFFF;
  color: var(--aw-ink);
  font-weight: 650;
  box-shadow: 0 1px 3px rgba(11, 17, 32, 0.12), 0 0 0 0.5px var(--aw-line);
}

.demo-drawer-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overflow-x: hidden;
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  overscroll-behavior: contain;
}

.demo-drawer-body > * {
  flex-shrink: 0;
}

.demo-drawer-body a {
  color: var(--aw-accent);
  text-decoration: none;
}

.demo-drawer-body a:hover { text-decoration: underline; }
.demo-drawer-body a::after { content: " ↗"; }

.aw-hero {
  position: relative;
  overflow: hidden;
  border-radius: 14px;
  padding: 16px;
  color: #FFFFFF;
  background:
    radial-gradient(90% 80% at 100% 0%, rgba(59, 130, 246, 0.34) 0%, transparent 62%),
    radial-gradient(60% 60% at 0% 100%, rgba(14, 165, 233, 0.18) 0%, transparent 58%),
    linear-gradient(155deg, #0B1120 0%, #111C3A 58%, #162958 100%);
  box-shadow: 0 10px 26px rgba(15, 23, 42, 0.16), 0 2px 6px rgba(15, 23, 42, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.16);
}

.aw-hero[data-tone="alert"] {
  background:
    radial-gradient(85% 75% at 100% 0%, rgba(220, 38, 38, 0.32) 0%, transparent 62%),
    radial-gradient(60% 55% at 0% 100%, rgba(245, 158, 11, 0.16) 0%, transparent 56%),
    linear-gradient(155deg, #121217 0%, #26121A 58%, #421420 100%);
}

.aw-hero[data-tone="persp"] {
  background:
    radial-gradient(88% 76% at 100% 0%, rgba(14, 165, 233, 0.32) 0%, transparent 62%),
    radial-gradient(58% 58% at 0% 100%, rgba(16, 185, 129, 0.22) 0%, transparent 58%),
    linear-gradient(155deg, #0B141A 0%, #0F2433 58%, #123648 100%);
}

.aw-hero-kicker {
  margin: 0;
  font-size: 12.5px;
  font-weight: 650;
  color: rgba(203, 213, 225, 0.90);
}

.aw-hero[data-tone="persp"] .aw-hero-kicker {
  color: rgba(125, 211, 252, 0.95);
}

.aw-hero-main {
  margin: 6px 0 0;
  font-size: 16px;
  font-weight: 650;
  line-height: 1.48;
  color: #FFFFFF;
}

.aw-hero-note {
  margin: 10px 0 0;
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.10);
  border: 1px solid rgba(255, 255, 255, 0.16);
  font-size: 12.5px;
  line-height: 1.5;
  color: #F1F5F9;
}

.aw-hero-actions {
  margin-top: 10px;
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.aw-hero-btn {
  min-height: 32px;
  padding: 4px 12px;
  border-radius: 8px;
  border: 0;
  background: var(--aw-accent);
  color: #FFFFFF;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.aw-hero-btn:hover { background: var(--aw-accent-hover); }

/* 嵌入深色主视窗底部的 3px 细不确定加载条 */
.aw-hero-progress {
  margin-top: 12px;
  height: 3px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.16);
  overflow: hidden;
}

.aw-hero-progress-bar {
  height: 100%;
  width: 42%;
  border-radius: 999px;
  background: linear-gradient(90deg, #60A5FA 0%, #38BDF8 100%);
  animation: awHeroSlide 1.35s ease-in-out infinite;
}

@keyframes awHeroSlide {
  0% { transform: translateX(-110%); }
  100% { transform: translateX(260%); }
}

.aw-card {
  border-radius: 13px;
  padding: 13px 14px;
  background: #FFFFFF;
  border: 1px solid var(--aw-card-border);
  box-shadow: var(--aw-slot-shadow);
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.aw-claim-card {
  padding: 0;
  overflow: hidden;
  gap: 0;
}

.aw-claim-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 8px;
  padding: 8px 13px;
  border-bottom: 1px solid var(--aw-line);
  background: linear-gradient(90deg, #FEF2F2 0%, #FFFFFF 72%);
}

.aw-claim-card[data-a="conflicting"] .aw-claim-head {
  background: linear-gradient(90deg, #FFFBEB 0%, #FFFFFF 72%);
}

.aw-claim-body {
  padding: 11px 13px 13px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.aw-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.aw-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 22px;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--aw-well);
  color: var(--aw-muted);
  font-size: 12px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

/* 核验档位徽标：形状与语义色严格对齐真实扩展 .vp-badge */
.aw-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 6px;
  font-size: 12.5px;
  font-weight: 700;
  background: var(--aw-well);
  color: var(--aw-secondary);
}

.aw-badge[data-a="strong_contradict"] { background: #FEE2E2; color: #B91C1C; }
.aw-badge[data-a="weak_contradict"] { background: #FEF2F2; color: #B91C1C; }
.aw-badge[data-a="conflicting"] { background: #FEF3C7; color: #B45309; }
.aw-badge[data-a="strong_support"] { background: #DCFCE7; color: #15803D; }
.aw-badge[data-a="weak_support"] { background: #ECFDF5; color: #15803D; }
.aw-badge[data-a="undetermined"] { background: #F4F6FA; color: #475569; }

.aw-claim-text {
  font-size: 14.5px;
  line-height: 1.55;
  font-weight: 650;
  color: var(--aw-ink);
  overflow-wrap: anywhere;
}

.aw-homophone {
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--aw-secondary);
}

.aw-parts {
  font-size: 13px;
  line-height: 1.55;
  color: var(--aw-secondary);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.aw-quote-box {
  background: var(--aw-well);
  border: 1px solid var(--aw-card-border);
  border-radius: 10px;
  padding: 10px 12px;
  box-shadow: var(--aw-well-shadow);
}

.aw-quote-body {
  font-size: 13px;
  line-height: 1.58;
  color: var(--aw-ink);
  overflow-wrap: anywhere;
}

.aw-quote-body[data-clamped="1"] {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  overflow: hidden;
}

.aw-expand-btn {
  margin-top: 4px;
  background: transparent;
  border: 0;
  padding: 2px 0;
  min-height: 26px;
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--aw-accent);
  cursor: pointer;
}

.aw-expand-btn:hover { text-decoration: underline; }

.aw-stance {
  display: inline-block;
  margin-bottom: 4px;
  padding: 1px 7px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 700;
  background: var(--aw-well);
  color: var(--aw-secondary);
}

.aw-stance[data-stance="contradict"] { background: #FEE2E2; color: #B91C1C; }
.aw-stance[data-stance="support"] { background: #DCFCE7; color: #15803D; }

.aw-reason {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--aw-secondary);
}

.aw-sources {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.aw-source-item {
  font-size: 13px;
  line-height: 1.5;
  color: var(--aw-secondary);
}

.aw-source-line {
  margin-top: 7px;
  padding-top: 7px;
  border-top: 1px solid var(--aw-line);
  font-size: 12.5px;
  color: var(--aw-secondary);
  line-height: 1.45;
  overflow-wrap: anywhere;
}

.aw-source-line a, .aw-source-item a {
  color: var(--aw-accent);
  font-weight: 600;
}

.aw-source-meta {
  font-size: 12px;
  color: var(--aw-muted);
  margin-left: 6px;
}

.aw-source-quote {
  margin: 3px 0 0;
  font-size: 12.5px;
  color: var(--aw-secondary);
  line-height: 1.5;
}

.aw-card-jump-btn {
  align-self: flex-start;
  min-height: 32px;
  padding: 4px 12px;
  border-radius: 8px;
  border: 1px solid var(--aw-control-line);
  background: var(--aw-well);
  color: var(--aw-accent);
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}

.aw-card-jump-btn:hover { background: var(--aw-hover); }

.aw-other-row {
  padding: 10px 0;
  border-bottom: 1px solid var(--aw-line);
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.aw-other-row:last-child {
  border-bottom: 0;
  padding-bottom: 2px;
}

.aw-other-top {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.aw-other-claim {
  font-size: 13.5px;
  line-height: 1.5;
  color: var(--aw-ink);
}

.aw-other-note {
  font-size: 13px;
  line-height: 1.5;
  color: var(--aw-secondary);
}

.aw-other-note a {
  font-weight: 600;
}

.aw-related {
  margin-top: 2px;
  border-radius: 8px;
  border: 1px solid var(--aw-card-border);
  background: #FFFFFF;
}

.aw-related > summary {
  padding: 6px 10px;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--aw-secondary);
  cursor: pointer;
}

.aw-related-list {
  padding: 4px 10px 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  border-top: 1px solid var(--aw-line);
}

.aw-related-list a {
  font-size: 12.5px;
  line-height: 1.45;
}

.aw-role-select {
  width: 100%;
  min-height: 40px;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid var(--aw-control-line);
  background: var(--aw-well);
  color: var(--aw-ink);
  font: inherit;
  font-size: 13.5px;
  font-weight: 600;
  box-shadow: var(--aw-well-shadow);
}

.aw-role-static {
  padding: 7px 10px;
  border-radius: 8px;
  background: var(--aw-well);
  border: 1px solid var(--aw-card-border);
  color: var(--aw-ink);
  font-size: 13.5px;
  font-weight: 600;
}

.aw-expert-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 4px 8px;
}

.aw-expert-tag {
  font-size: 12px;
  color: var(--aw-muted);
}

.aw-reading {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.68;
  color: var(--aw-ink);
}

.aw-reading-strong {
  font-weight: 650;
}

.aw-cite {
  color: var(--aw-accent);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.aw-list {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--aw-ink);
}

.aw-ref-item {
  padding: 8px 0;
  border-bottom: 1px solid var(--aw-line);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.aw-ref-item:last-child { border-bottom: 0; padding-bottom: 2px; }

.aw-ref-quote {
  margin: 2px 0;
  padding: 6px 9px;
  border-radius: 8px;
  background: var(--aw-well);
  border: 1px solid var(--aw-card-border);
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--aw-ink);
}

.aw-empty {
  padding: 20px 14px;
  border-radius: 13px;
  background: #FFFFFF;
  border: 1px dashed var(--aw-control-line);
  text-align: center;
  color: var(--aw-secondary);
  font-size: 13.5px;
  line-height: 1.6;
}

.demo-cta-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 18px;
  border-radius: var(--radius);
  background: #FFFFFF;
  border: 1px solid rgba(11, 17, 32, 0.065);
  box-shadow: var(--aw-slot-shadow);
  font-size: 13.5px;
  color: var(--aw-secondary);
}

.demo-cta-bar strong { color: var(--aw-ink); }

@media (max-width: 960px) {
  .demo-main { padding: 14px 14px 28px; }
  .demo-workspace { grid-template-columns: 1fr; }
  .demo-right { position: static; min-height: 0; }
  .demo-drawer { position: static; min-height: 440px; max-height: 75svh; }
  .demo-input-row { flex-direction: column; }
  .demo-manual-meta-grid { grid-template-columns: 1fr; }
}

@media (prefers-reduced-motion: reduce) {
  .aw-hero-progress-bar { animation: none; width: 65%; }
  .demo-fold > summary::after { transition: none; }
}
`;

export function renderDemoHtml({ presets = [], asrStatus = {}, maxSeconds = 180 } = {}) {
  const initialData = safeJsonForScript({
    presets,
    asr: {
      available: Boolean(asrStatus.available),
      max_seconds: Number(asrStatus.max_seconds) || maxSeconds,
    },
  });

  const presetButtonsHtml = presets.map((p) => {
    const chip = p.ready ? `<span class="demo-preset-chip">秒开示例</span>` : "";
    return `<button type="button" class="demo-preset-btn" data-bvid="${escapeHtml(p.bvid)}" data-active="0">
      <span>${escapeHtml(p.label)}</span>${chip}
    </button>`;
  }).join("");

  const bodyHtml = `
  <main class="demo-main">
    <section class="demo-hero-bar" aria-label="视频加载">
      <div class="demo-title-row">
        <h1 class="demo-heading">在线体验 AI Watcher</h1>
        <p class="demo-sub">粘贴 B 站链接、短链、BV 号或嵌入代码，直接体验事实核验与专业视角。</p>
      </div>
      <form class="demo-input-row" id="demo-form">
        <label class="sr-only" for="demo-input">B 站视频链接、BV 号或嵌入代码</label>
        <input class="demo-input" id="demo-input" type="text" autocomplete="off"
          placeholder="粘贴 https://www.bilibili.com/video/BV...、b23.tv/...、BV 号或 <iframe> 嵌入代码">
        <button class="demo-load-btn" id="demo-load-btn" type="submit">加载视频</button>
      </form>
      <div class="demo-presets-row" id="demo-presets">
        <span class="demo-presets-label">精选示例</span>
        ${presetButtonsHtml}
      </div>
      <p class="demo-inline-err" id="demo-err" data-tone="err" hidden></p>
    </section>

    <section class="demo-workspace" aria-label="播放器与分析结果">
      <div class="demo-left">
        <div class="demo-player-card">
          <div class="demo-player-frame" id="demo-player-frame">
            <div class="demo-player-empty" id="demo-player-empty">
              <strong>选择上方示例或粘贴 B 站链接</strong>
              <span>支持边播放边听声识别口播，或粘贴文本进行完整核验与视角分析。</span>
            </div>
          </div>
          <div class="demo-video-meta" id="demo-video-meta" hidden>
            <div class="demo-video-meta-top">
              <div style="min-width:0">
                <p class="demo-video-title" id="demo-video-title"></p>
                <p class="demo-video-sub" id="demo-video-sub"></p>
              </div>
              <a class="demo-ext-link" id="demo-ext-link" href="#" target="_blank" rel="noopener noreferrer">在 B 站打开</a>
            </div>
            <p class="demo-player-tip">如遇版权或分区限制无法在页内播放，可点右侧「在 B 站打开」或展开下方粘贴文稿体验。</p>
          </div>
        </div>

        <div class="demo-control-card" id="demo-control-card">
          <div class="demo-control-head">
            <div class="demo-control-actions">
              <button type="button" class="demo-asr-btn" id="demo-asr-btn" data-listening="0" disabled>开启听声核验</button>
              <button type="button" class="demo-sec-btn" id="demo-analyze-btn" disabled>立即分析</button>
            </div>
            <div class="demo-stat-group">
              <span class="demo-quota-hint" id="demo-quota-hint" data-low="0" hidden></span>
              <span class="demo-asr-stat" id="demo-asr-stat" data-live="0">未加载视频</span>
            </div>
          </div>
          <p class="demo-privacy-note" id="demo-privacy-note">
            点击「开启听声核验」时，Chrome / Edge 会弹窗确认共享当前标签页音频；音频切片仅在演示服务器内存中实时转写，完成后立即丢弃不落盘。下载桌面端可免弹窗并全程本机离线转写。
          </p>

          <details class="demo-fold" id="demo-transcript-fold">
            <summary>已识别口播文本 <span id="demo-transcript-count" style="font-weight:500;color:#64748B">0 字</span></summary>
            <div class="demo-fold-body">
              <div class="demo-transcript-list" id="demo-transcript-list">
                <span style="color:#64748B;font-size:13px">暂无识别片段。点击「开启听声核验」并播放视频后，这里会实时滚出识别结果。</span>
              </div>
            </div>
          </details>

          <details class="demo-fold" id="demo-manual-fold">
            <summary>补充视频信息或口播文稿（可选）</summary>
            <div class="demo-fold-body">
              <div class="demo-manual-meta-grid">
                <input class="demo-manual-field" id="demo-manual-title" type="text" placeholder="视频标题（自动获取失败时可手填）">
                <input class="demo-manual-field" id="demo-manual-author" type="text" placeholder="UP 主（可选）">
              </div>
              <textarea class="demo-manual-input" id="demo-manual-text"
                placeholder="可粘贴视频字幕或口播片段（最多 6000 字），与实时听声内容合并分析。"></textarea>
            </div>
          </details>
        </div>
      </div>

      <div class="demo-right">
        <aside class="demo-drawer" aria-label="AI Watcher 分析结果">
          <div class="demo-tabs" role="tablist">
            <button type="button" class="demo-tab" role="tab" id="tab-verify" data-tab="verify" data-active="1" aria-selected="true">事实核验</button>
            <button type="button" class="demo-tab" role="tab" id="tab-persp" data-tab="persp" data-active="0" aria-selected="false">事件与视角</button>
          </div>
          <div class="demo-drawer-body" id="demo-drawer-body">
            <div class="aw-empty">先选择一条精选示例，或粘贴任意 B 站视频链接开始体验。</div>
          </div>
        </aside>
      </div>
    </section>

    <section class="demo-cta-bar" aria-label="下载完整版">
      <div>
        <strong>网页版演示单条视频体验</strong> — 下载桌面端与 Chrome 扩展，解锁<strong>免弹窗本地离线语音转写、随播实时核验、按需推荐与浏览分析</strong>。
      </div>
      <a class="btn-primary" href="/download" style="min-height:40px;padding:0 18px;font-size:14px">前往下载</a>
    </section>
  </main>`;

  const extraScript = `<script type="application/json" id="demo-init-data">${initialData}</script>
<script>
(() => {
  const initEl = document.getElementById("demo-init-data");
  const INIT = initEl ? JSON.parse(initEl.textContent || "{}") : { presets: [], asr: { available: false, max_seconds: 180 } };
  const ASSESSMENT_LABELS = {
    strong_contradict: "错误",
    weak_contradict: "倾向错误",
    conflicting: "来源矛盾",
    weak_support: "倾向正确",
    strong_support: "正确",
    undetermined: "待补证",
  };
  const SUSPICIOUS_ORDER = { strong_contradict: 0, conflicting: 1, weak_contradict: 2 };
  const OTHER_ORDER = { strong_support: 0, weak_support: 1, undetermined: 2 };
  const TRANSIENT_REASONS = new Set(["search_unavailable", "judge_unavailable"]);
  const AUTO_TRIGGER_CHARS = 180;
  const AUTO_TRIGGER_SECONDS = 25;
  const POLL_MAX_FAILS = 5;
  const POLL_MAX_MS = 5 * 60 * 1000;
  const QUOTE_CLAMP_CHARS = 48;
  const MAX_CHUNK_SECONDS = 6;
  const MAX_BUFFER_SECONDS = 18;
  const ASR_MAX_CONSEC_FAILS = 3;

  const state = {
    sessionId: null,
    bvid: "",
    meta: { title: "", author: "", desc: "" },
    tab: "verify",
    segments: [],
    audioSeconds: 0,
    maxSeconds: (INIT.asr && INIT.asr.max_seconds) || 180,
    asrAvailable: Boolean(INIT.asr && INIT.asr.available),
    listening: false,
    autoTriggered: false,
    analyzedChars: 0,
    emptyConfirmPending: false,
    quota: null,
    quotaTouched: false,
    job: null,
    requestSeq: 0,
    pollTimer: null,
    pollStartedAt: 0,
    expandedQuotes: new Set(),
    mediaStream: null,
    audioCtx: null,
    processor: null,
    sourceNode: null,
    pcmChunks: [],
    pcmSamples: 0,
    chunkTimer: null,
    sendingChunk: false,
    inFlightChunkPromise: null,
    asrConsecFails: 0,
    bufferWarned: false,
  };

  const $ = (id) => document.getElementById(id);
  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = String(text);
    if (cls) node.className = cls;
    return node;
  };
  const isHttpUrl = (url) => {
    if (!url || typeof url !== "string") return false;
    return new RegExp("^https?://", "i").test(url);
  };
  const fmtSec = (s) => {
    const n = Math.max(0, Math.round(Number(s) || 0));
    const m = Math.floor(n / 60);
    const r = n % 60;
    return String(m).padStart(2, "0") + ":" + String(r).padStart(2, "0");
  };
  const totalChars = () => state.segments.reduce((sum, seg) => sum + (seg.text || "").length, 0);

  function showErr(msg, tone) {
    const box = $("demo-err");
    if (!msg) {
      box.hidden = true;
      box.textContent = "";
      box.dataset.tone = "err";
      return;
    }
    box.hidden = false;
    box.dataset.tone = tone === "info" ? "info" : "err";
    box.textContent = msg;
  }

  function updateQuotaHint() {
    const qEl = $("demo-quota-hint");
    if (!qEl) return;
    const q = state.quota;
    if (!q || !Number.isFinite(Number(q.ip_remaining))) {
      qEl.hidden = true;
      return;
    }
    const rem = Math.max(0, Number(q.ip_remaining));
    const show = state.quotaTouched || rem <= 3;
    qEl.hidden = !show;
    if (show) {
      qEl.dataset.low = rem <= 2 ? "1" : "0";
      qEl.textContent = "今日剩余 " + rem + " 次";
    }
  }

  function updateControls() {
    const asrBtn = $("demo-asr-btn");
    const analyzeBtn = $("demo-analyze-btn");
    const stat = $("demo-asr-stat");
    const canCapture = Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === "function");

    const isPresetReady = Boolean(state.job && state.job.preset);
    const isRunning = Boolean(state.job && state.job.status === "running");
    asrBtn.disabled = !state.sessionId || isPresetReady || (!state.asrAvailable && !state.listening) || !canCapture;
    asrBtn.dataset.listening = state.listening ? "1" : "0";
    asrBtn.textContent = state.listening ? "停止听声" : "开启听声核验";

    analyzeBtn.disabled = !state.sessionId || isPresetReady || isRunning;
    const hasNewSpeech = Boolean(
      state.job && !isPresetReady && state.job.status === "done" && totalChars() > state.analyzedChars,
    );
    analyzeBtn.textContent = hasNewSpeech ? "用最新口播重新分析" : "立即分析";

    if (!state.sessionId) {
      stat.dataset.live = "0";
      stat.textContent = "未加载视频";
    } else if (isPresetReady) {
      stat.dataset.live = "0";
      stat.textContent = "精选预置示例（直接展示完整结果，粘贴其他链接可实时体验）";
    } else if (state.listening) {
      stat.dataset.live = "1";
      stat.textContent = "正在听声 " + fmtSec(state.audioSeconds) + " / " + fmtSec(state.maxSeconds);
    } else if (!state.asrAvailable) {
      stat.dataset.live = "0";
      stat.textContent = "当前环境未启用在线听声，支持粘贴文稿";
    } else if (!canCapture) {
      stat.dataset.live = "0";
      stat.textContent = "请用 Chrome/Edge 开启听声，或粘贴文稿";
    } else if (state.audioSeconds > 0) {
      stat.dataset.live = "0";
      stat.textContent = "已识别 " + fmtSec(state.audioSeconds);
    } else {
      stat.dataset.live = "0";
      stat.textContent = "已就绪";
    }

    const tc = $("demo-transcript-count");
    tc.textContent = totalChars() + " 字";
    updateQuotaHint();
  }

  function renderTranscript() {
    const list = $("demo-transcript-list");
    list.replaceChildren();
    if (!state.segments.length) {
      const empty = el("span", "暂无识别片段。点击「开启听声核验」并播放视频后，这里会实时滚出识别结果。");
      empty.style.color = "#64748B";
      empty.style.fontSize = "13px";
      list.appendChild(empty);
      return;
    }
    for (const seg of state.segments) {
      const row = el("div", null, "demo-transcript-item");
      row.appendChild(el("span", fmtSec(seg.t), "demo-transcript-t"));
      row.appendChild(el("span", seg.text));
      list.appendChild(row);
    }
    list.scrollTop = list.scrollHeight;
  }

  function appendHeroProgress(hero) {
    const track = el("div", null, "aw-hero-progress");
    track.setAttribute("role", "progressbar");
    track.setAttribute("aria-label", "分析进行中");
    track.appendChild(el("div", null, "aw-hero-progress-bar"));
    hero.appendChild(track);
  }

  function makeErrorHero(kicker, message, tonePersp) {
    const hero = el("div", null, "aw-hero");
    hero.dataset.tone = "alert";
    hero.appendChild(el("p", kicker, "aw-hero-kicker"));
    hero.appendChild(el("p", message || "分析未完成，请稍后重试", "aw-hero-main"));
    const actions = el("div", null, "aw-hero-actions");
    const retryBtn = el("button", "重新分析", "aw-hero-btn");
    retryBtn.type = "button";
    retryBtn.addEventListener("click", () => triggerAnalyze(true));
    actions.appendChild(retryBtn);
    hero.appendChild(actions);
    return hero;
  }

  function formatVideoTime(t) {
    if (!Number.isFinite(Number(t))) return null;
    const total = Math.max(0, Math.floor(Number(t)));
    return "视频 " + Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
  }

  function formatDateYmd(ts) {
    if (!Number.isFinite(Number(ts)) || Number(ts) <= 0) return null;
    const d = new Date(Number(ts));
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }

  function classifyVerifyItems(rows) {
    const suspicious = [];
    const others = [];
    for (const item of rows) {
      const a = item && item.assessment;
      if (a && Object.prototype.hasOwnProperty.call(SUSPICIOUS_ORDER, a)) suspicious.push(item);
      else others.push(item);
    }
    const byTime = (a, b) => {
      const ta = Number.isFinite(Number(a.claim_t)) ? Number(a.claim_t) : Infinity;
      const tb = Number.isFinite(Number(b.claim_t)) ? Number(b.claim_t) : Infinity;
      return ta - tb;
    };
    suspicious.sort((a, b) => (SUSPICIOUS_ORDER[a.assessment] - SUSPICIOUS_ORDER[b.assessment]) || byTime(a, b));
    others.sort((a, b) => ((OTHER_ORDER[a.assessment] ?? 3) - (OTHER_ORDER[b.assessment] ?? 3)) || byTime(a, b));
    return { suspicious, others };
  }

  function buildVerifyHeadline(rows, suspicious, others, verStatus) {
    if (suspicious.length) return "发现 " + suspicious.length + " 处可疑说法";
    const supportCount = others.filter((it) => it.assessment === "strong_support" || it.assessment === "weak_support").length;
    const undeterminedItems = others.filter((it) => it.assessment === "undetermined");
    const hasServiceUnavailable = undeterminedItems.some((it) => TRANSIENT_REASONS.has(it.assessment_reason));
    if (supportCount && undeterminedItems.length) {
      return supportCount + " 处有资料支持，" + undeterminedItems.length + " 处待补证";
    }
    if (supportCount > 0) {
      return "已核对 " + rows.length + " 处说法，未发现与资料不符的内容";
    }
    if (rows.length > 0 && hasServiceUnavailable) {
      return "查证服务暂不可用，可稍后重试";
    }
    if (rows.length > 0 && undeterminedItems.length === rows.length) {
      const urls = new Set();
      for (const item of undeterminedItems) {
        for (const s of [...(item.sources || []), ...(item.related || [])]) {
          if (s && s.url) urls.add(s.url);
        }
      }
      return urls.size > 0
        ? "已联网核对 " + rows.length + " 处说法（共检索 " + urls.size + " 条来源），暂无足够权威依据"
        : "已联网核对 " + rows.length + " 处说法，暂未检索到相关公开资料";
    }
    if (rows.length > 0) return "已核对 " + rows.length + " 处说法，资料不足暂无法判断";
    return verStatus === "no_claims" ? "当前内容未检出可核验的客观说法" : "暂未产生核验结论";
  }

  function pickCoreSources(sources, assessment) {
    const list = Array.isArray(sources) ? sources : [];
    const effective = list.filter((s) => {
      if (!s || (s.stance !== "contradict" && s.stance !== "support")) return false;
      if (s.fact_vote === false) return false;
      return s.tier === 1 || s.tier === 2 || s.tier == null || s.fact_vote === true;
    }).sort((a, b) => (a.tier ?? 3) - (b.tier ?? 3));
    if (assessment === "conflicting") {
      const con = effective.find((s) => s.stance === "contradict");
      const sup = effective.find((s) => s.stance === "support");
      return [con, sup].filter(Boolean);
    }
    if (assessment === "strong_contradict" || assessment === "weak_contradict") {
      return effective.filter((s) => s.stance === "contradict").slice(0, 2);
    }
    if (assessment === "strong_support" || assessment === "weak_support") {
      return effective.filter((s) => s.stance === "support").slice(0, 2);
    }
    return [];
  }

  function renderSourceLine(s) {
    const row = el("div", null, "aw-source-line");
    const pub = (s.publisher || s.site || "").trim();
    if (pub) row.appendChild(document.createTextNode(pub + "｜"));
    if (isHttpUrl(s.url)) {
      const a = el("a", s.title || pub || s.url);
      a.href = s.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      row.appendChild(a);
    } else {
      row.appendChild(el("strong", s.title || pub || "公开资料"));
    }
    return row;
  }

  function appendHomophoneHint(container, r) {
    const seen = new Set();
    const corr = r && r.homophone_correction;
    const orig = corr && typeof corr.original === "string" ? corr.original.trim() : "";
    const fixed = corr && typeof corr.corrected === "string" ? corr.corrected.trim() : "";
    if (orig && fixed && orig !== fixed) {
      seen.add(orig + "|" + fixed);
      container.appendChild(el("div", "字幕写「" + orig + "」，按近音词「" + fixed + "」核对", "aw-homophone"));
    }
    const list = Array.isArray(r && r.query_corrections) ? r.query_corrections : [];
    for (const entry of list) {
      if (!entry || entry.kind !== "homophone") continue;
      const from = typeof entry.original === "string" ? entry.original.trim() : "";
      const to = typeof entry.corrected === "string" ? entry.corrected.trim() : "";
      if (!from || !to || from === to || seen.has(from + "|" + to)) continue;
      seen.add(from + "|" + to);
      const text = entry.verified === true
        ? "检索按「" + to + "」核对（字幕写「" + from + "」）"
        : "检索词把「" + from + "」写作「" + to + "」，未通过同音校验";
      container.appendChild(el("div", text, "aw-homophone"));
    }
  }

  function appendParts(container, r) {
    const parts = Array.isArray(r && r.parts) ? r.parts : [];
    if (!parts.length) return;
    const wrap = el("div", null, "aw-parts");
    for (const part of parts) {
      const label = TRANSIENT_REASONS.has(part.assessment_reason)
        ? "查证服务不可用"
        : (part.assessment_label || ASSESSMENT_LABELS[part.assessment] || "待补证");
      const head = part.year ? String(part.year) : (part.text ? "「" + part.text + "」" : "分项");
      const line = el("div", head + " · " + label);
      for (const s of (Array.isArray(part.sources) ? part.sources : [])) {
        if (!s || s.fact_vote === false) continue;
        if (isHttpUrl(s.url)) {
          const a = el("a", s.title || s.site || s.url);
          a.href = s.url;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          line.append(" ", a);
        }
        if (s.quote) line.appendChild(el("div", "「" + s.quote + "」", "aw-source-quote"));
      }
      wrap.appendChild(line);
    }
    container.appendChild(wrap);
  }

  function deferredScopeSentence(list) {
    if (!Array.isArray(list) || !list.length) return "";
    const n = list.length;
    if (list.every((item) => item && item.reason === "common_knowledge")) return "另有 " + n + " 句属公认常识未检索。";
    if (list.every((item) => item && item.reason === "pending_budget")) return "另有 " + n + " 句因本轮名额限制未核验。";
    if (list.every((item) => item && item.reason === "not_assertion")) return "另有 " + n + " 句属提问或猜测未核验。";
    return "另有 " + n + " 句因指代不明确等原因未核验。";
  }

  function renderVerifyPane(body) {
    const job = state.job;
    if (!state.sessionId) {
      body.appendChild(el("div", "先选择一条精选示例，或粘贴任意 B 站视频链接开始体验。", "aw-empty"));
      return;
    }
    const ver = job && job.verification;

    if (job && job.status === "error" && !ver) {
      body.appendChild(makeErrorHero("事实核验", job.error || "分析未完成，请稍后重试", false));
      return;
    }

    if (job && job.status === "running" && !ver) {
      const hero = el("div", null, "aw-hero");
      hero.appendChild(el("p", "事实核验", "aw-hero-kicker"));
      hero.appendChild(el("p", job.stage_label || "正在抽取关键说法并检索公开资料", "aw-hero-main"));
      appendHeroProgress(hero);
      body.appendChild(hero);
      return;
    }

    if (!ver) {
      const hero = el("div", null, "aw-hero");
      hero.appendChild(el("p", "事实核验", "aw-hero-kicker"));
      hero.appendChild(el("p", "视频已加载，等待口播内容或文稿", "aw-hero-main"));
      hero.appendChild(el("p", "开启「听声核验」播放约 30 秒，或展开下方粘贴字幕片段后点击「立即分析」。", "aw-hero-note"));
      body.appendChild(hero);
      return;
    }

    const rows = Array.isArray(ver.verifications) ? ver.verifications : [];
    const classified = classifyVerifyItems(rows);
    const suspicious = classified.suspicious;
    const others = classified.others;

    const hero = el("div", null, "aw-hero");
    if (suspicious.length) hero.dataset.tone = "alert";
    hero.appendChild(el("p", "事实核验", "aw-hero-kicker"));
    hero.appendChild(el("p", buildVerifyHeadline(rows, suspicious, others, ver.status), "aw-hero-main"));
    if (job && job.status === "running") {
      hero.appendChild(el("p", job.stage === "perspectives" ? "事实核验已完成，正在补充事件与视角…" : (job.stage_label || "正在更新分析结果…"), "aw-hero-note"));
      appendHeroProgress(hero);
    } else if (job && (job.partial_error || (job.status === "error" && job.error))) {
      hero.appendChild(el("p", job.partial_error || job.error, "aw-hero-note"));
    }
    body.appendChild(hero);

    suspicious.forEach((r, i) => {
      body.appendChild(renderSuspiciousCard(r, i + 1));
    });

    if (others.length) {
      const fold = el("details", null, "demo-fold");
      if (!suspicious.length) fold.open = true;
      fold.appendChild(el("summary", "查看已核对的其他 " + others.length + " 处说法"));
      const inner = el("div", null, "demo-fold-body");
      others.forEach((r, i) => {
        inner.appendChild(renderOtherRow(r, suspicious.length + i + 1));
      });
      fold.appendChild(inner);
      body.appendChild(fold);
    }

    const scope = el("details", null, "demo-fold");
    scope.appendChild(el("summary", "核验范围"));
    const scopeBody = el("div", null, "demo-fold-body");
    const srcInfo = (job && job.input_summary) || {};
    const usedWebBody = rows.some((it) => (it.sources || []).some((s) => s && s.evidence === "web_body" && s.fact_vote !== false));
    const basisPart = usedWebBody ? "标题、摘要及网页正文" : "标题与摘要";
    const textSourcePart = srcInfo.has_asr
      ? (srcInfo.has_manual ? "已显示字幕及语音转写内容" : "语音转写内容")
      : "已显示字幕";
    scopeBody.appendChild(el("p", "只核对标题、简介和" + textSourcePart + "中的具体说法；依据是检索到的公开来源" + basisPart + "，不代表全部信息。", "aw-reason"));
    const checkedTs = rows.reduce((max, it) => (Number.isFinite(Number(it.checked_at)) && Number(it.checked_at) > max ? Number(it.checked_at) : max), 0);
    const dateStr = formatDateYmd(checkedTs);
    if (dateStr) {
      scopeBody.appendChild(el("p", "最近核验日期：" + dateStr + "。", "aw-reason"));
    }
    const defText = deferredScopeSentence(ver.deferred);
    if (defText) {
      scopeBody.appendChild(el("p", defText, "aw-reason"));
    }
    scope.appendChild(scopeBody);
    body.appendChild(scope);
  }

  function renderSuspiciousCard(r, index) {
    const card = el("article", null, "aw-card aw-claim-card");
    card.dataset.a = r.assessment || "undetermined";

    const head = el("div", null, "aw-claim-head");
    const leftHead = el("div", null, "aw-other-top");
    leftHead.appendChild(el("span", String(index), "aw-num"));
    const label = r.assessment_label || ASSESSMENT_LABELS[r.assessment] || "待补证";
    const badge = el("span", label, "aw-badge");
    badge.dataset.a = r.assessment || "undetermined";
    leftHead.appendChild(badge);
    head.appendChild(leftHead);
    const timeText = formatVideoTime(r.claim_t);
    if (timeText) head.appendChild(el("span", timeText, "demo-transcript-t"));
    card.appendChild(head);

    const cardBody = el("div", null, "aw-claim-body");
    if (r.claim_text) cardBody.appendChild(el("div", "「" + r.claim_text + "」", "aw-claim-text"));
    appendHomophoneHint(cardBody, r);
    appendParts(cardBody, r);

    const coreSources = pickCoreSources(r.sources, r.assessment);
    const hasQuote = coreSources.some((s) => Boolean(s.quote && s.quote.trim()));
    if (coreSources.length && hasQuote) {
      const wrap = el("div", null, "aw-sources");
      coreSources.forEach((s, sIdx) => {
        const block = el("div", null, "aw-source-item");
        if (r.assessment === "conflicting") {
          const st = el("span", s.stance === "contradict" ? "不符" : "相符", "aw-stance");
          st.dataset.stance = s.stance || "";
          block.appendChild(st);
        }
        const quoteBox = el("div", null, "aw-quote-box");
        const quoteText = s.quote ? s.quote.trim() : "";
        if (quoteText) {
          const qKey = (r.claim_text || String(index)) + "|" + (s.url || sIdx);
          const qBody = el("div", "「" + quoteText + "」", "aw-quote-body");
          const isLong = Array.from(quoteText).length > QUOTE_CLAMP_CHARS;
          const isOpen = state.expandedQuotes.has(qKey);
          qBody.dataset.clamped = (isLong && !isOpen) ? "1" : "0";
          quoteBox.appendChild(qBody);
          if (isLong) {
            const btn = el("button", isOpen ? "收起" : "展开全文", "aw-expand-btn");
            btn.type = "button";
            btn.setAttribute("aria-expanded", String(isOpen));
            btn.addEventListener("click", () => {
              const next = !state.expandedQuotes.has(qKey);
              if (next) state.expandedQuotes.add(qKey);
              else state.expandedQuotes.delete(qKey);
              qBody.dataset.clamped = next ? "0" : "1";
              btn.textContent = next ? "收起" : "展开全文";
              btn.setAttribute("aria-expanded", String(next));
            });
            quoteBox.appendChild(btn);
          }
        }
        quoteBox.appendChild(renderSourceLine(s));
        block.appendChild(quoteBox);
        wrap.appendChild(block);
      });
      cardBody.appendChild(wrap);
    } else {
      if (r.reason || r.guardian_summary) cardBody.appendChild(el("p", r.reason || r.guardian_summary, "aw-reason"));
      const fallbackSrc = coreSources.length ? coreSources : (r.sources || []).slice(0, 2);
      if (fallbackSrc.length) {
        const wrap = el("div", null, "aw-sources");
        for (const s of fallbackSrc) wrap.appendChild(renderSourceLine(s));
        cardBody.appendChild(wrap);
      }
    }

    if (state.job && state.job.perspectives) {
      const jumpBtn = el("button", "查看事件与视角", "aw-card-jump-btn");
      jumpBtn.type = "button";
      jumpBtn.addEventListener("click", () => {
        state.tab = "persp";
        renderDrawer();
        const db = $("demo-drawer-body");
        if (db) db.scrollTop = 0;
      });
      cardBody.appendChild(jumpBtn);
    }

    card.appendChild(cardBody);
    return card;
  }

  function renderOtherRow(r, index) {
    const row = el("div", null, "aw-other-row");
    const top = el("div", null, "aw-other-top");
    top.appendChild(el("span", String(index), "aw-num"));
    const label = r.assessment_label || ASSESSMENT_LABELS[r.assessment] || "待补证";
    const badge = el("span", label, "aw-badge");
    badge.dataset.a = r.assessment || "undetermined";
    top.appendChild(badge);
    const timeText = formatVideoTime(r.claim_t);
    if (timeText) top.appendChild(el("span", timeText, "demo-transcript-t"));
    row.appendChild(top);

    if (r.claim_text) row.appendChild(el("div", "「" + r.claim_text + "」", "aw-other-claim"));
    appendHomophoneHint(row, r);
    appendParts(row, r);

    const note = el("div", null, "aw-other-note");
    if (r.assessment === "strong_support" || r.assessment === "weak_support") {
      const core = pickCoreSources(r.sources, r.assessment)[0]
        || (r.sources || []).find((s) => s && s.stance === "support" && s.fact_vote !== false)
        || (r.sources || [])[0]
        || null;
      if (core && isHttpUrl(core.url)) {
        const a = el("a", core.title || core.publisher || core.site || core.url);
        a.href = core.url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        note.appendChild(a);
      } else {
        note.textContent = "已有来源印证";
      }
    } else {
      const reason = r.assessment_reason;
      const relatedList = Array.isArray(r.related) ? r.related : [];
      const sourceList = Array.isArray(r.sources) ? r.sources : [];
      if (reason === "year_uncertain") note.textContent = "年份可能缺字，请核对原音";
      else if (TRANSIENT_REASONS.has(reason)) note.textContent = "查证服务不可用";
      else if (reason === "only_low_tier") {
        const n = relatedList.length || sourceList.length;
        note.textContent = n > 0 ? "已搜到 " + n + " 条参考（权威度不足）" : "资料不足";
      } else if (reason === "no_sources") {
        note.textContent = "已联网检索，未找到相关来源";
      } else if (reason === "no_relevant") {
        const n = sourceList.length;
        note.textContent = n > 0 ? "已查 " + n + " 条来源，摘要未覆盖该说法" : "已联网检索，摘要未覆盖该说法";
      } else {
        note.textContent = "资料不足";
      }
    }
    row.appendChild(note);

    const relatedLinks = (Array.isArray(r.related) ? r.related : []).filter((s) => s && isHttpUrl(s.url)).slice(0, 3);
    if (r.assessment === "undetermined" && relatedLinks.length) {
      const details = el("details", null, "aw-related");
      details.appendChild(el("summary", "参考链接（未计入判定）"));
      const list = el("div", null, "aw-related-list");
      for (const s of relatedLinks) {
        const a = el("a", s.title || s.site || s.url);
        a.href = s.url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        list.appendChild(a);
      }
      details.appendChild(list);
      row.appendChild(details);
    }
    return row;
  }

  function makeLinkBlock(s, quoteText) {
    const box = el("div", null, "aw-ref-item");
    if (!s) return box;
    if (isHttpUrl(s.url)) {
      const a = el("a", s.title || s.site || s.url);
      a.href = s.url;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.style.fontWeight = "600";
      a.style.fontSize = "13px";
      box.appendChild(a);
    } else if (s.title) {
      box.appendChild(el("strong", s.title));
    }
    const metaParts = [s.site || "", s.published_at || ""].filter(Boolean);
    if (metaParts.length) box.appendChild(el("span", metaParts.join(" · "), "aw-expert-tag"));
    if (quoteText) box.appendChild(el("blockquote", quoteText, "aw-ref-quote"));
    return box;
  }

  function renderPerspPane(body) {
    const job = state.job;
    if (!state.sessionId) {
      body.appendChild(el("div", "先选择一条精选示例，或粘贴任意 B 站视频链接开始体验。", "aw-empty"));
      return;
    }
    const p = job && job.perspectives;

    if (job && job.status === "error" && !p) {
      body.appendChild(makeErrorHero("事件与视角", job.error || "分析未完成，请稍后重试", true));
      return;
    }

    if (job && job.status === "running" && !p) {
      const hero = el("div", null, "aw-hero");
      hero.dataset.tone = "persp";
      hero.appendChild(el("p", "事件与视角", "aw-hero-kicker"));
      hero.appendChild(el("p", job.stage_label || "正在补充事件背景与专业视角", "aw-hero-main"));
      appendHeroProgress(hero);
      body.appendChild(hero);
      return;
    }

    if (!p) {
      const hero = el("div", null, "aw-hero");
      hero.dataset.tone = "persp";
      hero.appendChild(el("p", "事件与视角", "aw-hero-kicker"));
      hero.appendChild(el("p", "等待触发分析", "aw-hero-main"));
      hero.appendChild(el("p", "开启「听声核验」或点击「立即分析」，补充事件背景与多角度解读。", "aw-hero-note"));
      body.appendChild(hero);
      return;
    }

    const hero = el("div", null, "aw-hero");
    hero.dataset.tone = "persp";
    hero.appendChild(el("p", "事件与视角", "aw-hero-kicker"));
    hero.appendChild(el("p", (p.event && p.event.title) || p.summary || "已完成事件与视角整理", "aw-hero-main"));
    if (job && job.status === "running") {
      hero.appendChild(el("p", job.stage_label || "正在更新专业视角…", "aw-hero-note"));
      appendHeroProgress(hero);
    } else if (p.model_notice) {
      hero.appendChild(el("p", p.model_notice, "aw-hero-note"));
    } else if (job && (job.partial_error || job.error)) {
      hero.appendChild(el("p", job.partial_error || job.error, "aw-hero-note"));
    }
    body.appendChild(hero);

    const refList = Array.isArray(p.references) ? p.references : [];
    const evList = Array.isArray(p.evidence) ? p.evidence : [];
    const materials = new Map();
    const bySourceId = new Map();
    for (const ref of [...refList, ...evList]) {
      if (!ref || !ref.url) continue;
      if (!materials.has(ref.url)) {
        materials.set(ref.url, { ref, index: materials.size + 1, quotes: new Set() });
      }
      if (ref.source_id && !bySourceId.has(ref.source_id)) bySourceId.set(ref.source_id, ref);
    }

    const overviewList = Array.isArray(p.overview) ? p.overview : [];
    if (overviewList.length || (Array.isArray(p.context) && p.context.length)) {
      const ov = el("section", null, "aw-card");
      const head = el("div", null, "aw-expert-head");
      head.appendChild(el("strong", "事件综述"));
      head.appendChild(el("span", overviewList.length ? "AI 综述" : "初步整理", "aw-expert-tag"));
      ov.appendChild(head);

      const appendCitedParagraph = (text, evidence) => {
        const para = el("p", text, "aw-reading");
        const nums = new Set();
        for (const e of (Array.isArray(evidence) ? evidence : [])) {
          const ref = (e && e.source_id && bySourceId.get(e.source_id)) || (e && e.url ? e : null);
          const item = ref && ref.url ? materials.get(ref.url) : null;
          if (!item) continue;
          nums.add(item.index);
          if (e.quote && !(item.ref.snippet || "").includes(e.quote)) item.quotes.add(e.quote);
        }
        for (const n of nums) para.appendChild(el("sup", " [" + n + "]", "aw-cite"));
        ov.appendChild(para);
      };

      if (overviewList.length) {
        for (const line of overviewList) {
          if (typeof line === "string") {
            if (line) ov.appendChild(el("p", line, "aw-reading"));
          } else if (line && (line.text || line.summary)) {
            appendCitedParagraph(line.text || line.summary, line.evidence);
          }
        }
      } else {
        for (const item of (Array.isArray(p.context) ? p.context : [])) {
          if (typeof item === "string") {
            if (item) ov.appendChild(el("p", item, "aw-reading"));
            continue;
          }
          const text = item && (item.text || item.summary || item.fact);
          if (!text) continue;
          appendCitedParagraph((item.label ? item.label + "：" : "") + text, item.evidence);
        }
      }

      if (materials.size) {
        const refFold = el("details", null, "demo-fold");
        refFold.appendChild(el("summary", "相关资料（" + materials.size + "）"));
        const refBody = el("div", null, "demo-fold-body");
        for (const entry of materials.values()) {
          const itemEl = makeLinkBlock({
            ...entry.ref,
            title: "[" + entry.index + "] " + (entry.ref.title || entry.ref.site || entry.ref.url),
          });
          if (entry.ref.snippet) itemEl.appendChild(el("p", entry.ref.snippet, "aw-source-quote"));
          for (const q of entry.quotes) itemEl.appendChild(el("blockquote", q, "aw-ref-quote"));
          refBody.appendChild(itemEl);
        }
        refFold.appendChild(refBody);
        ov.appendChild(refFold);
      }

      body.appendChild(ov);
    }

    // 专业视角：预置示例只呈现已缓存角色，避免下拉框与内容错位。
    const cacheMap = (p.expert_cache && typeof p.expert_cache === "object") ? p.expert_cache : {};
    const rawRoles = Array.isArray(p.roles) ? p.roles : [];
    const displayRoles = job && job.preset
      ? rawRoles.filter((r) => r && r.id && cacheMap[r.id] && cacheMap[r.id].card)
      : rawRoles;
    const activeRole = p.last_role_id
      || (p.expert_cards && p.expert_cards[0] && p.expert_cards[0].role_id)
      || p.recommended_role
      || (displayRoles[0] && displayRoles[0].id)
      || "";
    const expertCard = (p.expert_cards && p.expert_cards.find((c) => c.role_id === activeRole))
      || (cacheMap[activeRole] && cacheMap[activeRole].card)
      || (p.expert_cards && p.expert_cards[0])
      || null;

    if (displayRoles.length || expertCard || p.expert_notice) {
      const rc = el("section", null, "aw-card");
      const head = el("div", null, "aw-expert-head");
      head.appendChild(el("strong", "专业视角"));
      head.appendChild(el("span", "AI 生成 · 非真实专家发言", "aw-expert-tag"));
      rc.appendChild(head);

      if (displayRoles.length > 1) {
        const sel = el("select", null, "aw-role-select");
        sel.setAttribute("aria-label", "选择专业视角");
        for (const r of displayRoles) {
          const opt = el("option", r.title || r.id);
          opt.value = r.id;
          if (r.id === activeRole) opt.selected = true;
          sel.appendChild(opt);
        }
        sel.disabled = Boolean(job && job.status === "running");
        sel.addEventListener("change", () => switchRole(sel.value));
        rc.appendChild(sel);
      } else if (displayRoles.length === 1) {
        rc.appendChild(el("div", displayRoles[0].title || displayRoles[0].id, "aw-role-static"));
      }

      if (expertCard) {
        if (expertCard.focus) rc.appendChild(el("p", expertCard.focus, "aw-reading aw-reading-strong"));
        const evalText = (expertCard.evaluation && expertCard.evaluation.text) || expertCard.summary || expertCard.reading || expertCard.body || "";
        if (evalText) rc.appendChild(el("p", evalText, "aw-reading aw-reading-strong"));
        if (Array.isArray(expertCard.analysis)) {
          for (const a of expertCard.analysis) {
            const t = typeof a === "string" ? a : (a && a.text);
            if (t) rc.appendChild(el("p", t, "aw-reading"));
          }
        }
        if (Array.isArray(expertCard.bullets) && expertCard.bullets.length) {
          const ul = el("ul", null, "aw-list");
          for (const b of expertCard.bullets) {
            const t = typeof b === "string" ? b : (b && b.text);
            if (t) ul.appendChild(el("li", t));
          }
          rc.appendChild(ul);
        }

        const basisParts = [];
        const hasBasis = Boolean(
          (Array.isArray(expertCard.facts) && expertCard.facts.length)
          || (expertCard.evaluation && ((expertCard.evaluation.value_premises && expertCard.evaluation.value_premises.length) || (expertCard.evaluation.assumptions && expertCard.evaluation.assumptions.length)))
          || (Array.isArray(expertCard.analysis) && expertCard.analysis.some((a) => a && a.assumptions && a.assumptions.length))
          || (expertCard.tradeoff && expertCard.tradeoff.text)
          || (Array.isArray(expertCard.conditions) && expertCard.conditions.length)
          || expertCard.uncertainty
          || expertCard.question,
        );
        if (hasBasis) {
          const fold = el("details", null, "demo-fold");
          fold.appendChild(el("summary", "分析依据与边界"));
          const inner = el("div", null, "demo-fold-body");
          for (const f of (Array.isArray(expertCard.facts) ? expertCard.facts : [])) {
            const ft = typeof f === "string" ? f : (f && f.text);
            if (ft) inner.appendChild(el("p", ft, "aw-reason"));
            for (const e of (f && Array.isArray(f.evidence) ? f.evidence : [])) {
              const ref = e && e.source_id ? bySourceId.get(e.source_id) : null;
              if (ref || (e && e.quote)) inner.appendChild(makeLinkBlock(ref, e.quote));
            }
          }
          if (expertCard.evaluation && Array.isArray(expertCard.evaluation.value_premises) && expertCard.evaluation.value_premises.length) {
            inner.appendChild(el("p", "评价标准：" + expertCard.evaluation.value_premises.join("；"), "aw-reason"));
          }
          if (expertCard.evaluation && Array.isArray(expertCard.evaluation.assumptions) && expertCard.evaluation.assumptions.length) {
            inner.appendChild(el("p", "适用前提：" + expertCard.evaluation.assumptions.join("；"), "aw-reason"));
          }
          for (const a of (Array.isArray(expertCard.analysis) ? expertCard.analysis : [])) {
            if (a && Array.isArray(a.assumptions) && a.assumptions.length) {
              inner.appendChild(el("p", "分析前提：" + a.assumptions.join("；"), "aw-reason"));
            }
          }
          if (expertCard.tradeoff && expertCard.tradeoff.text) {
            inner.appendChild(el("p", "取舍：" + expertCard.tradeoff.text, "aw-reason"));
          }
          if (expertCard.tradeoff && Array.isArray(expertCard.tradeoff.value_premises) && expertCard.tradeoff.value_premises.length) {
            inner.appendChild(el("p", "价值前提：" + expertCard.tradeoff.value_premises.join("；"), "aw-reason"));
          }
          for (const c of (Array.isArray(expertCard.conditions) ? expertCard.conditions : [])) {
            inner.appendChild(el("p", "需核对：" + c, "aw-reason"));
          }
          if (expertCard.uncertainty) inner.appendChild(el("p", expertCard.uncertainty, "aw-reason"));
          if (expertCard.question) inner.appendChild(el("p", "可以追问：" + expertCard.question, "aw-reason"));
          fold.appendChild(inner);
          rc.appendChild(fold);
        }
        void basisParts;
      } else if (p.expert_notice) {
        rc.appendChild(el("p", p.expert_notice, "aw-reason"));
      } else if (job && job.preset && !displayRoles.length) {
        rc.appendChild(el("p", "当前精选示例未附带专业视角卡片，可粘贴其他视频链接实时生成。", "aw-reason"));
      }
      body.appendChild(rc);
    }

    if (Array.isArray(p.viewpoints) && p.viewpoints.length) {
      const vpCard = el("section", null, "aw-card");
      vpCard.appendChild(el("strong", "其他公开观点"));
      const vpLabels = { disagrees: "不同判断", conditional_support: "有条件支持", different_priority: "不同取舍" };
      for (const v of p.viewpoints) {
        if (!v) continue;
        vpCard.appendChild(el("p", (v.speaker || "公开观点") + " · " + (vpLabels[v.relation] || "公开观点"), "aw-expert-tag"));
        if (v.quote) vpCard.appendChild(el("blockquote", v.quote, "aw-ref-quote"));
        const ref = v.source_id ? bySourceId.get(v.source_id) : null;
        if (ref) vpCard.appendChild(makeLinkBlock(ref));
      }
      body.appendChild(vpCard);
    }

    if (!overviewList.length && !(Array.isArray(p.context) && p.context.length) && materials.size) {
      const fold = el("details", null, "demo-fold");
      fold.appendChild(el("summary", "参考来源（" + materials.size + "）"));
      const inner = el("div", null, "demo-fold-body");
      for (const entry of materials.values()) {
        const block = makeLinkBlock(entry.ref);
        if (entry.ref.snippet) block.appendChild(el("p", entry.ref.snippet, "aw-source-quote"));
        inner.appendChild(block);
      }
      fold.appendChild(inner);
      body.appendChild(fold);
    }

    const scope = el("details", null, "demo-fold");
    scope.appendChild(el("summary", "识别依据与范围"));
    const scopeBody = el("div", null, "demo-fold-body");
    const srcInfo = (job && job.input_summary) || {};
    scopeBody.appendChild(el("p",
      srcInfo.has_asr
        ? "本次分析包含在线语音转写内容与公开背景资料；专业视角仅提供参考框架，不代表真实专家意见。"
        : "本次分析基于视频公开信息、补充文稿及公开检索资料；专业视角仅提供参考框架，不代表真实专家意见。",
      "aw-reason"));
    scope.appendChild(scopeBody);
    body.appendChild(scope);
  }

  function renderDrawer() {
    $("tab-verify").dataset.active = state.tab === "verify" ? "1" : "0";
    $("tab-verify").setAttribute("aria-selected", state.tab === "verify" ? "true" : "false");
    $("tab-persp").dataset.active = state.tab === "persp" ? "1" : "0";
    $("tab-persp").setAttribute("aria-selected", state.tab === "persp" ? "true" : "false");
    const body = $("demo-drawer-body");
    body.replaceChildren();
    if (state.tab === "verify") renderVerifyPane(body);
    else renderPerspPane(body);
  }

  function highlightPreset(bvid) {
    document.querySelectorAll(".demo-preset-btn").forEach((btn) => {
      btn.dataset.active = btn.getAttribute("data-bvid") === bvid ? "1" : "0";
    });
  }

  function mountPlayer(embedUrl, meta, videoUrl, bvid) {
    const frame = $("demo-player-frame");
    frame.replaceChildren();
    const iframe = document.createElement("iframe");
    iframe.src = embedUrl;
    iframe.setAttribute("allowfullscreen", "true");
    iframe.setAttribute("scrolling", "no");
    iframe.setAttribute("referrerpolicy", "no-referrer");
    iframe.setAttribute("title", (meta && meta.title) || bvid);
    iframe.allow = "autoplay; fullscreen; picture-in-picture";
    frame.appendChild(iframe);

    const metaBox = $("demo-video-meta");
    metaBox.hidden = false;
    $("demo-video-title").textContent = (meta && meta.title) || bvid;
    $("demo-video-sub").textContent = [meta && meta.author ? "UP：" + meta.author : "", bvid].filter(Boolean).join(" · ");
    $("demo-ext-link").href = videoUrl;
  }

  async function loadVideo(rawInput) {
    showErr("");
    state.requestSeq += 1;
    const seq = state.requestSeq;
    await stopListening(false);
    clearPolling();
    const btn = $("demo-load-btn");
    btn.disabled = true;
    btn.textContent = "加载中...";
    try {
      const res = await fetch("/api/demo/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ input: rawInput }),
      });
      const data = await res.json().catch(() => null);
      if (seq !== state.requestSeq) return;
      if (!res.ok || !data || !data.ok) {
        showErr((data && data.error && data.error.message) || "加载视频失败，请检查链接或稍后重试");
        return;
      }
      state.sessionId = data.session_id;
      state.bvid = data.bvid;
      state.meta = data.meta || { title: "", author: "", desc: "" };
      state.asrAvailable = Boolean(data.asr && data.asr.available);
      state.maxSeconds = (data.asr && data.asr.max_seconds) || state.maxSeconds;
      state.audioSeconds = 0;
      state.autoTriggered = false;
      state.analyzedChars = 0;
      state.emptyConfirmPending = false;
      state.expandedQuotes.clear();
      if (data.quota) state.quota = data.quota;
      state.segments = (data.preset && data.preset.ready && Array.isArray(data.preset.transcript))
        ? data.preset.transcript.slice()
        : [];
      state.job = (data.preset && data.preset.ready)
        ? {
          job_id: null,
          status: "done",
          stage: "finished",
          cached: true,
          preset: true,
          input_summary: {
            has_asr: state.segments.some((s) => s.source === "asr"),
            has_manual: state.segments.some((s) => s.source !== "asr"),
          },
          verification: data.preset.verification,
          perspectives: data.preset.perspectives,
        }
        : null;

      $("demo-manual-title").value = state.meta.title || "";
      $("demo-manual-author").value = state.meta.author || "";
      $("demo-manual-text").value = "";
      if (!state.meta.title) $("demo-manual-fold").open = true;

      highlightPreset(data.bvid);
      mountPlayer(data.embed_url, state.meta, data.video_url, data.bvid);
      renderTranscript();
      renderDrawer();
      updateControls();
    } catch {
      if (seq === state.requestSeq) showErr("网络请求失败，请确认连接后重试");
    } finally {
      if (seq === state.requestSeq) {
        btn.disabled = false;
        btn.textContent = "加载视频";
      }
    }
  }

  function clearPolling() {
    if (state.pollTimer) {
      clearTimeout(state.pollTimer);
      state.pollTimer = null;
    }
  }

  function failCurrentJob(message) {
    clearPolling();
    if (!state.job) {
      state.job = { job_id: null, status: "error", stage: "failed", error: message, verification: null, perspectives: null };
    } else {
      state.job.status = "error";
      state.job.stage = "failed";
      state.job.error = message;
    }
    showErr(message);
    renderDrawer();
    updateControls();
  }

  function pollJob(jobId, expectedSeq, failCount = 0) {
    clearPolling();
    if (expectedSeq !== state.requestSeq) return;
    if (state.pollStartedAt && Date.now() - state.pollStartedAt > POLL_MAX_MS) {
      failCurrentJob("分析等待时间过长，请重新点击「立即分析」重试。");
      return;
    }
    const delay = failCount > 0 ? Math.min(4000, 2000 * failCount) : 1800;
    state.pollTimer = setTimeout(async () => {
      if (expectedSeq !== state.requestSeq) return;
      try {
        const res = await fetch("/api/demo/jobs/" + encodeURIComponent(jobId));
        if (expectedSeq !== state.requestSeq) return;
        if (res.status === 404 || res.status === 410) {
          failCurrentJob("分析任务已过期或服务已重启，请重新点击「立即分析」。");
          return;
        }
        const data = await res.json().catch(() => null);
        if (expectedSeq !== state.requestSeq) return;
        if (res.ok && data && data.ok && data.job) {
          state.job = data.job;
          if (data.job.status === "done") state.analyzedChars = totalChars();
          renderDrawer();
          updateControls();
          if (data.job.status === "running") {
            pollJob(jobId, expectedSeq, 0);
          }
          return;
        }
        if (failCount + 1 >= POLL_MAX_FAILS) {
          failCurrentJob("查询分析进度失败次数过多，请稍后重试。");
          return;
        }
        pollJob(jobId, expectedSeq, failCount + 1);
      } catch {
        if (expectedSeq !== state.requestSeq) return;
        if (failCount + 1 >= POLL_MAX_FAILS) {
          failCurrentJob("网络连接异常，已停止等待分析结果，请检查网络后重试。");
          return;
        }
        pollJob(jobId, expectedSeq, failCount + 1);
      }
    }, delay);
  }

  async function triggerAnalyze(skipEmptyConfirm = false) {
    if (!state.sessionId) return;
    const manualText = $("demo-manual-text").value.trim();
    const isPresetReady = Boolean(state.job && state.job.preset);
    if (!skipEmptyConfirm && !isPresetReady && totalChars() === 0 && !manualText) {
      if (!state.emptyConfirmPending) {
        state.emptyConfirmPending = true;
        showErr("尚未获取口播或文稿，当前仅能基于标题/简介分析；建议先开启听声或粘贴片段，再次点击「立即分析」继续。", "info");
        return;
      }
    }
    state.emptyConfirmPending = false;
    showErr("");
    state.requestSeq += 1;
    const seq = state.requestSeq;
    const charsSnapshot = totalChars();
    try {
      const res = await fetch("/api/demo/analyze", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          session_id: state.sessionId,
          mode: "both",
          title: $("demo-manual-title").value.trim(),
          author: $("demo-manual-author").value.trim(),
          manual_text: manualText,
        }),
      });
      const data = await res.json().catch(() => null);
      if (seq !== state.requestSeq) return;
      if (!res.ok || !data || !data.ok) {
        showErr((data && data.error && data.error.message) || "暂时无法发起分析");
        return;
      }
      if (data.quota) {
        state.quota = data.quota;
        if (!data.job?.preset && !data.job?.cached) state.quotaTouched = true;
      }
      state.job = data.job;
      state.analyzedChars = charsSnapshot;
      renderDrawer();
      updateControls();
      if (data.job && data.job.status === "running") {
        state.pollStartedAt = Date.now();
        pollJob(data.job.job_id, seq, 0);
      }
    } catch {
      if (seq === state.requestSeq) showErr("发起分析失败，请稍后重试");
    }
  }

  async function switchRole(roleId) {
    if (!state.job) return;
    const cachedCard = state.job.perspectives && state.job.perspectives.expert_cache
      && state.job.perspectives.expert_cache[roleId] && state.job.perspectives.expert_cache[roleId].card;
    if (cachedCard) {
      state.job.perspectives.last_role_id = roleId;
      state.job.perspectives.expert_cards = [cachedCard];
      renderDrawer();
      return;
    }
    if (!state.job.job_id) return;
    showErr("");
    state.requestSeq += 1;
    const seq = state.requestSeq;
    try {
      const res = await fetch("/api/demo/jobs/" + encodeURIComponent(state.job.job_id) + "/role", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ role_id: roleId }),
      });
      const data = await res.json().catch(() => null);
      if (seq !== state.requestSeq) return;
      if (!res.ok || !data || !data.ok) {
        showErr((data && data.error && data.error.message) || "切换视角失败");
        renderDrawer();
        return;
      }
      if (data.quota) {
        state.quota = data.quota;
        if (!data.cached) state.quotaTouched = true;
      }
      state.job = data.job;
      renderDrawer();
      updateControls();
      if (data.job && data.job.status === "running") {
        state.pollStartedAt = Date.now();
        pollJob(data.job.job_id, seq, 0);
      }
    } catch {
      if (seq === state.requestSeq) {
        showErr("切换视角请求失败");
        renderDrawer();
      }
    }
  }

  function downsampleToInt16Base64(chunks, inRate, outRate) {
    const totalLen = chunks.reduce((s, c) => s + c.length, 0);
    if (!totalLen) return "";
    const merged = new Float32Array(totalLen);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.length;
    }
    const ratio = inRate / outRate;
    const outLen = Math.floor(totalLen / ratio);
    if (outLen <= 0) return "";
    const int16 = new Int16Array(outLen);
    for (let i = 0; i < outLen; i += 1) {
      const start = Math.floor(i * ratio);
      const end = Math.min(totalLen, Math.floor((i + 1) * ratio));
      let sum = 0;
      let count = 0;
      for (let j = start; j < end; j += 1) { sum += merged[j]; count += 1; }
      const sample = Math.max(-1, Math.min(1, count ? sum / count : 0));
      int16[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
    }
    const bytes = new Uint8Array(int16.buffer);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    }
    return btoa(bin);
  }

  // 从缓冲队列头部取出不超过 maxSeconds 的样本，避免慢网堆积触发服务端 413。
  function takeChunksUpTo(inRate, maxSeconds) {
    const maxSamples = Math.max(1, Math.floor(inRate * maxSeconds));
    const maxBufSamples = Math.max(maxSamples, Math.floor(inRate * MAX_BUFFER_SECONDS));
    if (state.pcmSamples > maxBufSamples) {
      let dropped = 0;
      while (state.pcmChunks.length && state.pcmSamples > maxBufSamples) {
        const head = state.pcmChunks.shift();
        state.pcmSamples -= head.length;
        dropped += head.length;
      }
      if (dropped > 0 && !state.bufferWarned) {
        state.bufferWarned = true;
        showErr("当前网络较慢，已丢弃较早未发送的音频缓冲以保持稳定。", "info");
      }
    }
    const taken = [];
    let count = 0;
    while (state.pcmChunks.length && count < maxSamples) {
      const next = state.pcmChunks[0];
      if (count > 0 && count + next.length > maxSamples) break;
      taken.push(state.pcmChunks.shift());
      state.pcmSamples -= next.length;
      count += next.length;
    }
    return taken;
  }

  async function sendChunkPayload(capturedSessionId, pcmBase64, finalFlush) {
    const res = await fetch("/api/demo/asr/chunk", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        session_id: capturedSessionId,
        pcm_base64: pcmBase64,
        sample_rate: 16000,
        flush: finalFlush,
      }),
    });
    const data = await res.json().catch(() => null);
    if (state.sessionId !== capturedSessionId) return { stale: true };
    return { stale: false, res, data };
  }

  async function flushAudioChunk(finalFlush = false) {
    if (!state.sessionId || state.sendingChunk) return;
    if (!state.pcmChunks.length && !finalFlush) return;
    const capturedSessionId = state.sessionId;
    const inRate = state.audioCtx ? state.audioCtx.sampleRate : 48000;
    const chunks = takeChunksUpTo(inRate, MAX_CHUNK_SECONDS);
    const pcmBase64 = downsampleToInt16Base64(chunks, inRate, 16000);
    if (!pcmBase64 && !finalFlush) return;

    state.sendingChunk = true;
    const promise = (async () => {
      try {
        const out = await sendChunkPayload(capturedSessionId, pcmBase64, finalFlush);
        if (out.stale) return;
        const { res, data } = out;
        if (!res.ok || !data || !data.ok) {
          if (res.status >= 400 && res.status < 500 && res.status !== 429) {
            showErr((data && data.error && data.error.message) || "实时转写中断");
            await stopListening(false);
            return;
          }
          state.asrConsecFails += 1;
          if (state.asrConsecFails >= ASR_MAX_CONSEC_FAILS) {
            showErr((data && data.error && data.error.message) || "实时转写连续失败，已停止听声");
            await stopListening(false);
          }
          return;
        }
        state.asrConsecFails = 0;
        if (Array.isArray(data.segments) && data.segments.length) {
          state.segments.push(...data.segments);
          renderTranscript();
        }
        state.audioSeconds = Math.max(state.audioSeconds, Number(data.audio_seconds) || 0);
        updateControls();

        if (!state.autoTriggered && totalChars() >= AUTO_TRIGGER_CHARS && state.audioSeconds >= AUTO_TRIGGER_SECONDS) {
          state.autoTriggered = true;
          triggerAnalyze(true);
        }
        if (data.limit_reached) {
          showErr("已达到单次听声时长上限，已保留识别文本。", "info");
          await stopListening(false);
        }
      } catch {
        if (state.sessionId !== capturedSessionId) return;
        state.asrConsecFails += 1;
        if (state.asrConsecFails >= ASR_MAX_CONSEC_FAILS) {
          showErr("网络异常导致实时转写连续失败，已停止听声。");
          await stopListening(false);
        }
      } finally {
        state.sendingChunk = false;
        state.inFlightChunkPromise = null;
      }
    })();
    state.inFlightChunkPromise = promise;
    await promise;
  }

  async function startListening() {
    if (!state.sessionId) return;
    showErr("");
    state.emptyConfirmPending = false;
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== "function") {
      showErr("当前浏览器不支持标签页音频捕获，请使用桌面 Chrome / Edge 或粘贴文稿。");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: true,
        preferCurrentTab: true,
      });
      const audioTracks = stream.getAudioTracks();
      if (!audioTracks.length) {
        stream.getTracks().forEach((t) => t.stop());
        showErr("未勾选共享标签页音频，请在弹窗中勾选「共享音频」后重试。");
        return;
      }
      stream.getVideoTracks().forEach((t) => t.stop());
      state.mediaStream = stream;

      const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      if (audioCtx.state === "suspended") {
        await audioCtx.resume().catch(() => {});
      }
      const source = audioCtx.createMediaStreamSource(stream);
      const processor = audioCtx.createScriptProcessor(4096, 1, 1);
      const mute = audioCtx.createGain();
      mute.gain.value = 0;

      state.audioCtx = audioCtx;
      state.sourceNode = source;
      state.processor = processor;
      state.pcmChunks = [];
      state.pcmSamples = 0;
      state.asrConsecFails = 0;
      state.bufferWarned = false;
      state.listening = true;

      processor.onaudioprocess = (ev) => {
        if (!state.listening) return;
        const input = ev.inputBuffer.getChannelData(0);
        state.pcmChunks.push(new Float32Array(input));
        state.pcmSamples += input.length;
      };
      source.connect(processor);
      processor.connect(mute);
      mute.connect(audioCtx.destination);

      audioTracks[0].addEventListener("ended", () => {
        stopListening(true);
      });

      $("demo-transcript-fold").open = true;
      state.chunkTimer = setInterval(() => flushAudioChunk(false), 3000);
      updateControls();
    } catch (err) {
      if (err && err.name !== "NotAllowedError") {
        showErr("无法开启标签页音频捕获，可展开下方粘贴文稿继续体验。");
      }
    }
  }

  async function stopListening(sendStop = true) {
    if (state.chunkTimer) {
      clearInterval(state.chunkTimer);
      state.chunkTimer = null;
    }
    const wasListening = state.listening;
    const capturedSessionId = state.sessionId;
    const inRate = state.audioCtx ? state.audioCtx.sampleRate : 48000;
    const tailChunks = (wasListening && sendStop && state.pcmChunks.length) ? takeChunksUpTo(inRate, MAX_CHUNK_SECONDS) : [];
    state.pcmChunks = [];
    state.pcmSamples = 0;
    state.listening = false;

    try { state.processor && state.processor.disconnect(); } catch {}
    try { state.sourceNode && state.sourceNode.disconnect(); } catch {}
    try { state.mediaStream && state.mediaStream.getTracks().forEach((t) => t.stop()); } catch {}
    try { state.audioCtx && state.audioCtx.close(); } catch {}
    state.processor = null;
    state.sourceNode = null;
    state.mediaStream = null;
    state.audioCtx = null;

    if (wasListening && sendStop && capturedSessionId) {
      // 若有在途音频包，最多等 2 秒避免尾句乱序或丢失。
      if (state.inFlightChunkPromise) {
        await Promise.race([
          state.inFlightChunkPromise.catch(() => {}),
          new Promise((r) => setTimeout(r, 2000)),
        ]);
      }
      let flushedViaChunk = false;
      if (tailChunks.length && state.sessionId === capturedSessionId) {
        const tailB64 = downsampleToInt16Base64(tailChunks, inRate, 16000);
        if (tailB64) {
          try {
            const out = await sendChunkPayload(capturedSessionId, tailB64, true);
            if (!out.stale && out.res && out.res.ok && out.data && out.data.ok) {
              flushedViaChunk = true;
              if (Array.isArray(out.data.segments) && out.data.segments.length) {
                state.segments.push(...out.data.segments);
                renderTranscript();
              }
              state.audioSeconds = Math.max(state.audioSeconds, Number(out.data.audio_seconds) || 0);
            }
          } catch {}
        }
      }
      if (!flushedViaChunk && state.sessionId === capturedSessionId) {
        try {
          const res = await fetch("/api/demo/asr/stop", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ session_id: capturedSessionId }),
          });
          const data = await res.json().catch(() => null);
          if (state.sessionId === capturedSessionId && res.ok && data && data.ok && Array.isArray(data.segments) && data.segments.length) {
            state.segments.push(...data.segments);
            renderTranscript();
          }
        } catch {}
      }
    }
    updateControls();
  }

  $("demo-form").addEventListener("submit", (ev) => {
    ev.preventDefault();
    const val = $("demo-input").value.trim();
    if (!val) { showErr("请输入 B 站视频链接、BV 号或嵌入代码"); return; }
    loadVideo(val);
  });

  document.querySelectorAll(".demo-preset-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const bvid = btn.getAttribute("data-bvid");
      if (!bvid) return;
      $("demo-input").value = bvid;
      loadVideo(bvid);
    });
  });

  $("demo-manual-text").addEventListener("input", () => {
    if (state.emptyConfirmPending) {
      state.emptyConfirmPending = false;
      showErr("");
    }
  });

  $("demo-asr-btn").addEventListener("click", () => {
    if (state.listening) stopListening(true);
    else startListening();
  });

  $("demo-analyze-btn").addEventListener("click", () => triggerAnalyze(false));

  $("tab-verify").addEventListener("click", () => { state.tab = "verify"; renderDrawer(); });
  $("tab-persp").addEventListener("click", () => { state.tab = "persp"; renderDrawer(); });

  window.addEventListener("beforeunload", () => {
    if (state.listening) stopListening(false);
    clearPolling();
  });

  updateControls();
  renderDrawer();
})();
</script>`;

  return renderLayout({
    title: "在线体验 — AI Watcher",
    description: "免安装体验 AI Watcher：输入任意 B 站视频链接、BV 号或嵌入代码，体验实时听声转写、事实核验与专业视角。",
    activePath: "/demo",
    bodyHtml,
    extraStyle: DEMO_STYLES,
    extraScript,
  });
}
