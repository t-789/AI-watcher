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
}

.demo-hero-bar {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px 20px;
  border-radius: var(--radius);
  background: rgba(255, 255, 255, 0.72);
  backdrop-filter: blur(22px) saturate(160%);
  -webkit-backdrop-filter: blur(22px) saturate(160%);
  border: 1px solid rgba(255, 255, 255, 0.85);
  box-shadow: var(--float-shadow);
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
  color: var(--ink);
  letter-spacing: -0.02em;
}

.demo-sub {
  margin: 0;
  font-size: 14px;
  color: var(--ink-muted);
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
  border: 1px solid rgba(15, 28, 54, 0.16);
  background: #FFFFFF;
  color: var(--ink);
  font: inherit;
  font-size: 14px;
  box-shadow: inset 0 1px 2px rgba(15, 28, 54, 0.04);
}

.demo-input:focus {
  outline: 2px solid var(--blue);
  outline-offset: 1px;
  border-color: var(--blue);
}

.demo-load-btn {
  min-height: 44px;
  padding: 0 20px;
  border: 0;
  border-radius: 12px;
  background: var(--blue);
  color: #FFFFFF;
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.15s ease, transform 0.1s ease;
}

.demo-load-btn:hover:not(:disabled) { background: var(--blue-hover); }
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
  color: var(--ink-muted);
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
  border: 1px solid rgba(15, 28, 54, 0.14);
  background: rgba(255, 255, 255, 0.88);
  color: var(--ink-body);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}

.demo-preset-btn:hover {
  border-color: rgba(37, 80, 170, 0.35);
  color: var(--blue);
  background: #FFFFFF;
}

.demo-preset-btn[data-active="1"] {
  border-color: var(--blue);
  background: #EAF1FF;
  color: #1D4ED8;
  font-weight: 600;
}

.demo-preset-chip {
  font-size: 11px;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(37, 80, 170, 0.10);
  color: #1D4ED8;
  font-weight: 600;
}

.demo-inline-err {
  margin: 0;
  padding: 8px 12px;
  border-radius: 10px;
  background: #FEF2F2;
  border: 1px solid #FECACA;
  color: #991B1B;
  font-size: 13px;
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
}

.demo-player-card {
  border-radius: var(--radius);
  overflow: hidden;
  background: #FFFFFF;
  border: 1px solid rgba(15, 28, 54, 0.10);
  box-shadow: var(--float-shadow);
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
  color: rgba(226, 232, 240, 0.88);
  background: radial-gradient(70% 70% at 50% 30%, #162958 0%, #0B1120 100%);
  font-size: 14px;
}

.demo-video-meta {
  padding: 12px 16px;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  border-top: 1px solid #E2E8F0;
}

.demo-video-title {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
  color: #0B1120;
  line-height: 1.4;
}

.demo-video-sub {
  margin: 4px 0 0;
  font-size: 13px;
  color: #475569;
}

.demo-ext-link {
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  color: #2563EB;
}

.demo-control-card {
  border-radius: var(--radius);
  padding: 14px 16px;
  background: #FFFFFF;
  border: 1px solid rgba(15, 28, 54, 0.10);
  box-shadow: var(--float-shadow);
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

.demo-asr-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 38px;
  padding: 0 14px;
  border: 0;
  border-radius: 10px;
  background: #2563EB;
  color: #FFFFFF;
  font: inherit;
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
  transition: background-color 0.14s ease;
}

.demo-asr-btn:hover:not(:disabled) { background: #1D4ED8; }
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
  border: 1px solid #CBD5E1;
  background: #FFFFFF;
  color: #0B1120;
  font: inherit;
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
}

.demo-sec-btn:hover:not(:disabled) { background: #F1F5F9; }
.demo-sec-btn:disabled { opacity: 0.5; cursor: default; }

.demo-asr-stat {
  font-size: 13px;
  color: #475569;
  font-variant-numeric: tabular-nums;
}

.demo-asr-stat[data-live="1"] {
  color: #B91C1C;
  font-weight: 600;
}

.demo-privacy-note {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: #475569;
}

.demo-fold {
  border-radius: 12px;
  border: 1px solid #E2E8F0;
  background: #F8FAFC;
  overflow: hidden;
}

.demo-fold > summary {
  list-style: none;
  padding: 9px 12px;
  font-size: 13px;
  font-weight: 600;
  color: #0B1120;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.demo-fold > summary::-webkit-details-marker { display: none; }
.demo-fold > summary::after { content: "展开"; font-size: 12px; font-weight: 500; color: #64748B; }
.demo-fold[open] > summary::after { content: "收起"; }

.demo-fold-body {
  padding: 10px 12px 12px;
  border-top: 1px solid #E2E8F0;
  background: #FFFFFF;
}

.demo-transcript-list {
  max-height: 200px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13.5px;
  line-height: 1.55;
  color: #0F172A;
}

.demo-transcript-item {
  display: flex;
  gap: 8px;
  align-items: baseline;
}

.demo-transcript-t {
  font-family: var(--font-mono);
  font-size: 12px;
  color: #64748B;
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}

.demo-manual-input {
  width: 100%;
  min-height: 88px;
  padding: 9px 11px;
  border-radius: 10px;
  border: 1px solid #CBD5E1;
  font: inherit;
  font-size: 13.5px;
  line-height: 1.55;
  color: #0B1120;
  background: #FFFFFF;
  resize: vertical;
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
  border: 1px solid #CBD5E1;
  font: inherit;
  font-size: 13px;
  color: #0B1120;
}

/* 右侧复刻插件精密瓷白实底面板：桌面端与左侧底边严丝合缝对齐，超出部分内部滚动 */
.demo-drawer {
  position: absolute;
  inset: 0;
  border-radius: var(--radius);
  background: #EEF1F6;
  border: 1px solid rgba(15, 28, 54, 0.12);
  box-shadow: var(--float-shadow);
  overflow: hidden;
  display: flex;
  flex-direction: column;
}

.demo-tabs {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px;
  padding: 10px 14px;
  background: #E2E8F0;
  border-bottom: 1px solid rgba(15, 28, 54, 0.08);
  flex-shrink: 0;
}

.demo-tab {
  min-height: 36px;
  border: 0;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.48);
  color: #475569;
  font: inherit;
  font-size: 14px;
  font-weight: 550;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease, box-shadow 0.14s ease;
}

.demo-tab[data-active="1"] {
  background: #FFFFFF;
  color: #0B1120;
  font-weight: 650;
  box-shadow: 0 1px 3px rgba(11, 17, 32, 0.12);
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

.aw-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 22px;
  padding: 0 6px;
  border-radius: 999px;
  background: #EEF1F6;
  color: #475569;
  font-size: 12px;
  font-weight: 650;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.aw-stance {
  display: inline-block;
  margin-bottom: 4px;
  padding: 1px 7px;
  border-radius: 6px;
  font-size: 11.5px;
  font-weight: 650;
  background: #E2E8F0;
  color: #334155;
}

.aw-stance[data-stance="contradict"] { background: #FEE2E2; color: #991B1B; }
.aw-stance[data-stance="support"] { background: #DCFCE7; color: #166534; }

.aw-other-row {
  padding: 10px 0;
  border-bottom: 1px solid #E2E8F0;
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
  color: #0B1120;
}

.aw-other-note {
  font-size: 13px;
  line-height: 1.5;
  color: #475569;
}

.aw-other-note a {
  color: #2563EB;
  font-weight: 600;
  text-decoration: none;
}

.aw-other-note a:hover { text-decoration: underline; }

.aw-related {
  margin-top: 2px;
  border-radius: 8px;
  border: 1px solid #E2E8F0;
  background: #F8FAFC;
}

.aw-related > summary {
  padding: 6px 10px;
  font-size: 12.5px;
  font-weight: 600;
  color: #475569;
  cursor: pointer;
}

.aw-related-list {
  padding: 4px 10px 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  border-top: 1px solid #E2E8F0;
}

.aw-related-list a {
  font-size: 12.5px;
  color: #2563EB;
  text-decoration: none;
  line-height: 1.45;
}

.aw-related-list a:hover { text-decoration: underline; }

.aw-hero {
  border-radius: 14px;
  padding: 16px;
  color: #FFFFFF;
  background:
    radial-gradient(90% 80% at 100% 0%, rgba(59, 130, 246, 0.34) 0%, transparent 62%),
    radial-gradient(60% 60% at 0% 100%, rgba(14, 165, 233, 0.18) 0%, transparent 58%),
    linear-gradient(155deg, #0B1120 0%, #111C3A 58%, #162958 100%);
  box-shadow: 0 10px 24px rgba(15, 23, 42, 0.16);
}

.aw-hero[data-tone="alert"] {
  background:
    radial-gradient(85% 75% at 100% 0%, rgba(220, 38, 38, 0.34) 0%, transparent 62%),
    radial-gradient(60% 55% at 0% 100%, rgba(245, 158, 11, 0.18) 0%, transparent 56%),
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
  font-weight: 600;
  color: rgba(203, 213, 225, 0.90);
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
  background: rgba(255, 255, 255, 0.11);
  border: 1px solid rgba(255, 255, 255, 0.16);
  font-size: 12.5px;
  line-height: 1.5;
  color: #F1F5F9;
}

.aw-card {
  border-radius: 13px;
  padding: 13px 14px;
  background: #FFFFFF;
  border: 1px solid rgba(15, 28, 54, 0.08);
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.06);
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

.aw-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 12.5px;
  font-weight: 650;
  background: #F1F5F9;
  color: #334155;
}

.aw-badge[data-a="strong_contradict"] { background: #FEE2E2; color: #991B1B; }
.aw-badge[data-a="weak_contradict"] { background: #FFEDD5; color: #9A3412; }
.aw-badge[data-a="conflicting"] { background: #FEF3C7; color: #92400E; }
.aw-badge[data-a="weak_support"] { background: #E0F2FE; color: #075985; }
.aw-badge[data-a="strong_support"] { background: #DCFCE7; color: #166534; }
.aw-badge[data-a="undetermined"] { background: #F1F5F9; color: #475569; }

.aw-claim-quote {
  margin: 0;
  padding: 8px 10px;
  border-radius: 8px;
  background: #F4F6FA;
  border: 1px solid #E2E8F0;
  font-size: 13.5px;
  line-height: 1.55;
  color: #0B1120;
}

.aw-reason {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.6;
  color: #1E293B;
}

.aw-sources {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 6px;
  border-top: 1px solid #E2E8F0;
}

.aw-source-item {
  font-size: 13px;
  line-height: 1.5;
}

.aw-source-item a {
  color: #2563EB;
  font-weight: 600;
  text-decoration: none;
}

.aw-source-item a:hover { text-decoration: underline; }

.aw-source-meta {
  font-size: 12px;
  color: #64748B;
  margin-left: 6px;
}

.aw-source-quote {
  margin: 2px 0 0;
  font-size: 12.5px;
  color: #475569;
}

.aw-role-select {
  width: 100%;
  min-height: 38px;
  padding: 6px 10px;
  border-radius: 8px;
  border: 1px solid #CBD5E1;
  background: #F8FAFC;
  color: #0B1120;
  font: inherit;
  font-size: 13.5px;
  font-weight: 600;
}

.aw-list {
  margin: 0;
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  font-size: 13.5px;
  line-height: 1.6;
  color: #1E293B;
}

.aw-empty {
  padding: 20px 14px;
  border-radius: 13px;
  background: #FFFFFF;
  border: 1px dashed #CBD5E1;
  text-align: center;
  color: #475569;
  font-size: 13.5px;
  line-height: 1.6;
}

.aw-progress {
  padding: 14px;
  border-radius: 13px;
  background: #FFFFFF;
  border: 1px solid #CBD5E1;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 13.5px;
  color: #0B1120;
}

.aw-progress-bar {
  height: 6px;
  border-radius: 999px;
  background: #E2E8F0;
  overflow: hidden;
}

.aw-progress-fill {
  height: 100%;
  width: 45%;
  border-radius: 999px;
  background: #2563EB;
  animation: awSlide 1.3s ease-in-out infinite;
}

@keyframes awSlide {
  0% { transform: translateX(-100%); }
  100% { transform: translateX(260%); }
}

.demo-cta-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 18px;
  border-radius: var(--radius);
  background: rgba(255, 255, 255, 0.78);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  border: 1px solid rgba(255, 255, 255, 0.88);
  box-shadow: var(--float-shadow);
  font-size: 13.5px;
  color: var(--ink-body);
}

.demo-cta-bar strong { color: var(--ink); }

@media (max-width: 960px) {
  .demo-main { padding: 14px 14px 28px; }
  .demo-workspace { grid-template-columns: 1fr; }
  .demo-right { position: static; }
  .demo-drawer { position: static; min-height: 440px; max-height: 75svh; }
  .demo-input-row { flex-direction: column; }
  .demo-manual-meta-grid { grid-template-columns: 1fr; }
}

@media (prefers-reduced-motion: reduce) {
  .aw-progress-fill { animation: none; width: 65%; }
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
      <p class="demo-inline-err" id="demo-err" hidden></p>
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
            <div style="min-width:0">
              <p class="demo-video-title" id="demo-video-title"></p>
              <p class="demo-video-sub" id="demo-video-sub"></p>
            </div>
            <a class="demo-ext-link" id="demo-ext-link" href="#" target="_blank" rel="noopener noreferrer">在 B 站打开</a>
          </div>
        </div>

        <div class="demo-control-card" id="demo-control-card">
          <div class="demo-control-head">
            <div class="demo-control-actions">
              <button type="button" class="demo-asr-btn" id="demo-asr-btn" data-listening="0" disabled>开启听声核验</button>
              <button type="button" class="demo-sec-btn" id="demo-analyze-btn" disabled>立即分析</button>
            </div>
            <span class="demo-asr-stat" id="demo-asr-stat" data-live="0">未加载视频</span>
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
        <strong>网页版演示单条视频体验</strong> — 下载桌面端与 Chrome 扩展，解锁<strong>免弹窗本地离线语音转写、随播实时核验、按需推荐与隐私浏览分析</strong>。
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
  const AUTO_TRIGGER_CHARS = 120;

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
    job: null,
    pollTimer: null,
    mediaStream: null,
    audioCtx: null,
    processor: null,
    sourceNode: null,
    pcmChunks: [],
    pcmSamples: 0,
    chunkTimer: null,
    sendingChunk: false,
  };

  const $ = (id) => document.getElementById(id);
  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text != null) node.textContent = String(text);
    if (cls) node.className = cls;
    return node;
  };
  const fmtSec = (s) => {
    const n = Math.max(0, Math.round(Number(s) || 0));
    const m = Math.floor(n / 60);
    const r = n % 60;
    return String(m).padStart(2, "0") + ":" + String(r).padStart(2, "0");
  };
  const totalChars = () => state.segments.reduce((sum, seg) => sum + (seg.text || "").length, 0);

  function showErr(msg) {
    const box = $("demo-err");
    if (!msg) {
      box.hidden = true;
      box.textContent = "";
      return;
    }
    box.hidden = false;
    box.textContent = msg;
  }

  function updateControls() {
    const asrBtn = $("demo-asr-btn");
    const analyzeBtn = $("demo-analyze-btn");
    const stat = $("demo-asr-stat");
    const canCapture = Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === "function");

    const isPresetReady = Boolean(state.job && state.job.preset);
    asrBtn.disabled = !state.sessionId || isPresetReady || (!state.asrAvailable && !state.listening) || !canCapture;
    asrBtn.dataset.listening = state.listening ? "1" : "0";
    asrBtn.textContent = state.listening ? "停止听声" : "开启听声核验";

    analyzeBtn.disabled = !state.sessionId || isPresetReady || (state.job && state.job.status === "running");

    if (!state.sessionId) {
      stat.dataset.live = "0";
      stat.textContent = "未加载视频";
    } else if (isPresetReady) {
      stat.dataset.live = "0";
      stat.textContent = "已加载预置完整结果";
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
  }

  function renderTranscript() {
    const list = $("demo-transcript-list");
    list.replaceChildren();
    if (!state.segments.length) {
      list.appendChild(el("span", "暂无识别片段。点击「开启听声核验」并播放视频后，这里会实时滚出识别结果。", ""));
      list.firstChild.style.color = "#64748B";
      list.firstChild.style.fontSize = "13px";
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

  function renderSourceList(sources) {
    if (!Array.isArray(sources) || !sources.length) return null;
    const wrap = el("div", null, "aw-sources");
    for (const s of sources) {
      const item = el("div", null, "aw-source-item");
      if (s.url && new RegExp("^https?://", "i").test(s.url)) {
        const a = el("a", s.title || s.site || s.url);
        a.href = s.url;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        item.appendChild(a);
      } else {
        item.appendChild(el("strong", s.title || s.site || "公开资料"));
      }
      const tierLabel = s.tier === 1 ? "一手来源" : (s.tier === 2 ? "可追溯报道/实测" : "参考链接");
      item.appendChild(el("span", tierLabel, "aw-source-meta"));
      if (s.quote) {
        item.appendChild(el("p", s.quote, "aw-source-quote"));
      }
      wrap.appendChild(item);
    }
    return wrap;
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
    const row = el("div", null, "aw-source-item");
    const pub = (s.publisher || s.site || "").trim();
    if (pub) row.appendChild(document.createTextNode(pub + "｜"));
    if (s.url && new RegExp("^https?://", "i").test(s.url)) {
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

  function renderVerifyPane(body) {
    const job = state.job;
    if (!state.sessionId) {
      body.appendChild(el("div", "先选择一条精选示例，或粘贴任意 B 站视频链接开始体验。", "aw-empty"));
      return;
    }
    if (job && job.status === "running" && !job.verification) {
      const prog = el("div", null, "aw-progress");
      prog.appendChild(el("strong", job.stage_label || "正在分析..."));
      const bar = el("div", null, "aw-progress-bar");
      bar.appendChild(el("div", null, "aw-progress-fill"));
      prog.appendChild(bar);
      body.appendChild(prog);
      return;
    }
    const ver = job && job.verification;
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
    if (job && job.status === "error" && job.error) {
      hero.appendChild(el("p", job.error, "aw-hero-note"));
    }
    body.appendChild(hero);

    if (job && job.status === "running") {
      const prog = el("div", null, "aw-progress");
      prog.appendChild(el("strong", job.stage_label || "正在更新..."));
      body.appendChild(prog);
    }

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
    scopeBody.appendChild(el("p", "只核对标题、简介、热评和" + textSourcePart + "中的具体说法；依据是检索到的公开来源" + basisPart + "，不代表全部信息。", "aw-reason"));
    const checkedTs = rows.reduce((max, it) => (Number.isFinite(Number(it.checked_at)) && Number(it.checked_at) > max ? Number(it.checked_at) : max), 0);
    const dateStr = formatDateYmd(checkedTs);
    if (dateStr) {
      scopeBody.appendChild(el("p", "最近核验日期：" + dateStr + "。", "aw-reason"));
    }
    scope.appendChild(scopeBody);
    body.appendChild(scope);
  }

  function renderSuspiciousCard(r, index) {
    const card = el("article", null, "aw-card");
    const head = el("div", null, "aw-card-head");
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
    if (r.claim_text) card.appendChild(el("blockquote", "「" + r.claim_text + "」", "aw-claim-quote"));

    const coreSources = pickCoreSources(r.sources, r.assessment);
    const hasQuote = coreSources.some((s) => Boolean(s.quote && s.quote.trim()));
    if (coreSources.length && hasQuote) {
      const wrap = el("div", null, "aw-sources");
      for (const s of coreSources) {
        const block = el("div", null, "aw-source-item");
        if (r.assessment === "conflicting") {
          const st = el("span", s.stance === "contradict" ? "不符" : "相符", "aw-stance");
          st.dataset.stance = s.stance || "";
          block.appendChild(st);
        }
        if (s.quote && s.quote.trim()) {
          block.appendChild(el("p", "「" + s.quote.trim() + "」", "aw-source-quote"));
        }
        block.appendChild(renderSourceLine(s));
        wrap.appendChild(block);
      }
      card.appendChild(wrap);
    } else {
      if (r.reason || r.guardian_summary) card.appendChild(el("p", r.reason || r.guardian_summary, "aw-reason"));
      const fallbackSrc = coreSources.length ? coreSources : (r.sources || []).slice(0, 2);
      if (fallbackSrc.length) {
        const wrap = el("div", null, "aw-sources");
        for (const s of fallbackSrc) wrap.appendChild(renderSourceLine(s));
        card.appendChild(wrap);
      }
    }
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

    const note = el("div", null, "aw-other-note");
    if (r.assessment === "strong_support" || r.assessment === "weak_support") {
      const core = pickCoreSources(r.sources, r.assessment)[0]
        || (r.sources || []).find((s) => s && s.stance === "support" && s.fact_vote !== false)
        || (r.sources || [])[0]
        || null;
      if (core && core.url && new RegExp("^https?://", "i").test(core.url)) {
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

    const relatedLinks = (Array.isArray(r.related) ? r.related : []).filter((s) => s && s.url && new RegExp("^https?://", "i").test(s.url)).slice(0, 3);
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

  function renderPerspPane(body) {
    const job = state.job;
    if (!state.sessionId) {
      body.appendChild(el("div", "先选择一条精选示例，或粘贴任意 B 站视频链接开始体验。", "aw-empty"));
      return;
    }
    if (job && job.status === "running" && !job.perspectives) {
      const prog = el("div", null, "aw-progress");
      prog.appendChild(el("strong", job.stage_label || "正在整理事件背景与专业视角..."));
      const bar = el("div", null, "aw-progress-bar");
      bar.appendChild(el("div", null, "aw-progress-fill"));
      prog.appendChild(bar);
      body.appendChild(prog);
      return;
    }
    const p = job && job.perspectives;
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
    if (p.model_notice) hero.appendChild(el("p", p.model_notice, "aw-hero-note"));
    body.appendChild(hero);

    if (Array.isArray(p.overview) && p.overview.length) {
      const ov = el("section", null, "aw-card");
      ov.appendChild(el("strong", "要点概览"));
      const ul = el("ul", null, "aw-list");
      for (const line of p.overview) {
        const text = typeof line === "string" ? line : (line.text || line.summary || "");
        if (text) ul.appendChild(el("li", text));
      }
      if (ul.childNodes.length) {
        ov.appendChild(ul);
        body.appendChild(ov);
      }
    }

    if (Array.isArray(p.context) && p.context.length) {
      const ctx = el("section", null, "aw-card");
      ctx.appendChild(el("strong", "补充背景"));
      const ul = el("ul", null, "aw-list");
      for (const item of p.context) {
        if (typeof item === "string") {
          if (item) ul.appendChild(el("li", item));
          continue;
        }
        const text = item.text || item.summary || item.fact || "";
        if (!text) continue;
        const li = el("li", null);
        if (item.label) {
          const lb = el("strong", item.label + "：");
          li.appendChild(lb);
        }
        li.appendChild(document.createTextNode(text));
        ul.appendChild(li);
      }
      if (ul.childNodes.length) {
        ctx.appendChild(ul);
        body.appendChild(ctx);
      }
    }

    const roles = Array.isArray(p.roles) ? p.roles : [];
    const activeRole = p.last_role_id || (p.expert_cards && p.expert_cards[0] && p.expert_cards[0].role_id) || p.recommended_role || "";
    const expertCard = (p.expert_cards && p.expert_cards.find((c) => c.role_id === activeRole))
      || (p.expert_cache && p.expert_cache[activeRole] && p.expert_cache[activeRole].card)
      || (p.expert_cards && p.expert_cards[0])
      || null;

    if (roles.length || expertCard) {
      const rc = el("section", null, "aw-card");
      rc.appendChild(el("strong", "专业视角"));
      if (roles.length) {
        const sel = el("select", null, "aw-role-select");
        for (const r of roles) {
          const opt = el("option", r.title || r.id);
          opt.value = r.id;
          if (r.id === activeRole) opt.selected = true;
          sel.appendChild(opt);
        }
        sel.addEventListener("change", () => switchRole(sel.value));
        rc.appendChild(sel);
      }
      if (expertCard) {
        const evalText = (expertCard.evaluation && expertCard.evaluation.text) || expertCard.summary || expertCard.reading || expertCard.body || "";
        if (evalText) {
          const lead = el("p", evalText, "aw-reason");
          lead.style.fontWeight = "600";
          rc.appendChild(lead);
        }
        if (Array.isArray(expertCard.analysis) && expertCard.analysis.length) {
          for (const a of expertCard.analysis) {
            const t = typeof a === "string" ? a : (a && a.text);
            if (t) rc.appendChild(el("p", t, "aw-reason"));
          }
        }
        if (Array.isArray(expertCard.facts) && expertCard.facts.length) {
          const fold = el("details", null, "demo-fold");
          fold.appendChild(el("summary", "支撑依据（" + expertCard.facts.length + "）"));
          const inner = el("div", null, "demo-fold-body");
          const ul = el("ul", null, "aw-list");
          for (const f of expertCard.facts) {
            const t = typeof f === "string" ? f : (f && f.text);
            if (t) ul.appendChild(el("li", t));
          }
          inner.appendChild(ul);
          fold.appendChild(inner);
          rc.appendChild(fold);
        }
        if (Array.isArray(expertCard.bullets) && expertCard.bullets.length) {
          const ul = el("ul", null, "aw-list");
          for (const b of expertCard.bullets) ul.appendChild(el("li", typeof b === "string" ? b : (b.text || "")));
          rc.appendChild(ul);
        }
      } else if (p.expert_notice) {
        rc.appendChild(el("p", p.expert_notice, "aw-reason"));
      }
      body.appendChild(rc);
    }

    if (Array.isArray(p.references) && p.references.length) {
      const fold = el("details", null, "demo-fold");
      fold.appendChild(el("summary", "参考来源（" + p.references.length + "）"));
      const inner = el("div", null, "demo-fold-body");
      const srcList = renderSourceList(p.references.map((r) => ({
        title: r.title || r.site || r.url,
        url: r.url,
        site: r.site || "",
        tier: r.tier || 2,
        quote: r.snippet || r.quote || "",
      })));
      if (srcList) inner.appendChild(srcList);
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
      showErr("网络请求失败，请确认连接后重试");
    } finally {
      btn.disabled = false;
      btn.textContent = "加载视频";
    }
  }

  function clearPolling() {
    if (state.pollTimer) {
      clearTimeout(state.pollTimer);
      state.pollTimer = null;
    }
  }

  function pollJob(jobId) {
    clearPolling();
    state.pollTimer = setTimeout(async () => {
      try {
        const res = await fetch("/api/demo/jobs/" + encodeURIComponent(jobId));
        const data = await res.json().catch(() => null);
        if (res.ok && data && data.ok && data.job) {
          state.job = data.job;
          renderDrawer();
          updateControls();
          if (data.job.status === "running") {
            pollJob(jobId);
          }
        }
      } catch {
        // 瞬时抖动允许下一次重试
        pollJob(jobId);
      }
    }, 1800);
  }

  async function triggerAnalyze() {
    if (!state.sessionId) return;
    showErr("");
    try {
      const res = await fetch("/api/demo/analyze", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          session_id: state.sessionId,
          mode: "both",
          title: $("demo-manual-title").value.trim(),
          author: $("demo-manual-author").value.trim(),
          manual_text: $("demo-manual-text").value.trim(),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || !data.ok) {
        showErr((data && data.error && data.error.message) || "暂时无法发起分析");
        return;
      }
      state.job = data.job;
      renderDrawer();
      updateControls();
      if (data.job && data.job.status === "running") {
        pollJob(data.job.job_id);
      }
    } catch {
      showErr("发起分析失败，请稍后重试");
    }
  }

  async function switchRole(roleId) {
    if (!state.job) return;
    // 预置示例或本地已缓存角色直接零请求切换，不消耗模型额度。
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
    try {
      const res = await fetch("/api/demo/jobs/" + encodeURIComponent(state.job.job_id) + "/role", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ role_id: roleId }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || !data.ok) {
        showErr((data && data.error && data.error.message) || "切换视角失败");
        return;
      }
      state.job = data.job;
      renderDrawer();
      if (data.job && data.job.status === "running") {
        pollJob(data.job.job_id);
      }
    } catch {
      showErr("切换视角请求失败");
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

  async function flushAudioChunk(finalFlush = false) {
    if (!state.sessionId || state.sendingChunk) return;
    if (!state.pcmChunks.length && !finalFlush) return;
    const chunks = state.pcmChunks;
    const inRate = state.audioCtx ? state.audioCtx.sampleRate : 48000;
    state.pcmChunks = [];
    state.pcmSamples = 0;
    const pcmBase64 = downsampleToInt16Base64(chunks, inRate, 16000);
    if (!pcmBase64 && !finalFlush) return;

    state.sendingChunk = true;
    try {
      const res = await fetch("/api/demo/asr/chunk", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          session_id: state.sessionId,
          pcm_base64: pcmBase64,
          sample_rate: 16000,
          flush: finalFlush,
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || !data.ok) {
        showErr((data && data.error && data.error.message) || "实时转写中断");
        await stopListening(false);
        return;
      }
      if (Array.isArray(data.segments) && data.segments.length) {
        state.segments.push(...data.segments);
        renderTranscript();
      }
      state.audioSeconds = Math.max(state.audioSeconds, Number(data.audio_seconds) || 0);
      updateControls();

      if (!state.autoTriggered && totalChars() >= AUTO_TRIGGER_CHARS) {
        state.autoTriggered = true;
        triggerAnalyze();
      }
      if (data.limit_reached) {
        showErr("已达到单次听声时长上限，已保留识别文本。");
        await stopListening(false);
      }
    } catch {
      // 网络波动忽略单包
    } finally {
      state.sendingChunk = false;
    }
  }

  async function startListening() {
    if (!state.sessionId) return;
    showErr("");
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
      // 立即释放画面轨，仅保留音频轨在浏览器内存处理。
      stream.getVideoTracks().forEach((t) => t.stop());
      state.mediaStream = stream;

      const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      const source = audioCtx.createMediaStreamSource(stream);
      const processor = audioCtx.createScriptProcessor(4096, 1, 1);
      const mute = audioCtx.createGain();
      mute.gain.value = 0;

      state.audioCtx = audioCtx;
      state.sourceNode = source;
      state.processor = processor;
      state.pcmChunks = [];
      state.pcmSamples = 0;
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
    state.listening = false;
    try { state.processor && state.processor.disconnect(); } catch {}
    try { state.sourceNode && state.sourceNode.disconnect(); } catch {}
    try { state.mediaStream && state.mediaStream.getTracks().forEach((t) => t.stop()); } catch {}
    try { state.audioCtx && state.audioCtx.close(); } catch {}
    state.processor = null;
    state.sourceNode = null;
    state.mediaStream = null;
    state.audioCtx = null;

    if (wasListening && sendStop && state.sessionId) {
      try {
        const res = await fetch("/api/demo/asr/stop", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ session_id: state.sessionId }),
        });
        const data = await res.json().catch(() => null);
        if (res.ok && data && data.ok && Array.isArray(data.segments) && data.segments.length) {
          state.segments.push(...data.segments);
          renderTranscript();
        }
      } catch {}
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

  $("demo-asr-btn").addEventListener("click", () => {
    if (state.listening) stopListening(true);
    else startListening();
  });

  $("demo-analyze-btn").addEventListener("click", () => triggerAnalyze());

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
