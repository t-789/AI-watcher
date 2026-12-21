const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#2550AA"/><circle cx="32" cy="32" r="18" fill="none" stroke="#E9F1FF" stroke-width="5.5"/><circle cx="32" cy="32" r="7.5" fill="#FFFFFF"/></svg>`;
const FAVICON_DATA_URI = `data:image/svg+xml,${encodeURIComponent(FAVICON_SVG)}`;

const PHOTO_CREDIT_HTML = `<a class="credit-link" href="https://www.rawpixel.com/image/3305635/free-photo-image-ocean-water-sea" target="_blank" rel="noopener noreferrer">背景摄影：“Calm, blue sea covered soft” · Rawpixel / Wikimedia Commons (CC0)</a>`;

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeJsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function brandLogoSvg(size = 26) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 64 64" fill="none" aria-hidden="true">
    <rect width="64" height="64" rx="16" fill="#2550AA"/>
    <circle cx="32" cy="32" r="18" stroke="#E9F1FF" stroke-width="5.5"/>
    <circle cx="32" cy="32" r="7.5" fill="#FFFFFF"/>
  </svg>`;
}

function platformIconSvg(os, size = 36) {
  if (os === "macos") {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M16.365 12.46c-.022-2.18 1.78-3.23 1.86-3.28-1.015-1.485-2.593-1.682-3.153-1.706-1.337-.136-2.615.79-3.293.79-.68 0-1.725-.77-2.838-.75-1.458.022-2.805.85-3.556 2.157-1.52 2.637-.388 6.54 1.09 8.678.723 1.046 1.584 2.222 2.715 2.18 1.09-.044 1.503-.705 2.82-.705 1.318 0 1.69.705 2.84.682 1.174-.02 1.916-1.066 2.633-2.115.833-1.217 1.176-2.397 1.196-2.458-.026-.012-2.292-.88-2.314-3.483zM14.2 6.02c.6-.728 1.006-1.74.895-2.75-.865.035-1.912.576-2.532 1.304-.556.642-1.043 1.672-.912 2.66.966.075 1.95-.49 2.55-1.214z"/></svg>`;
  }
  if (os === "windows") {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 5.55 10.95 4.4v7.05H3V5.55zm8.95-1.3L21 3v8.45h-9.05V4.25zM3 12.55h7.95v7.05L3 18.45v-5.9zm8.95 0H21V21l-9.05-1.25v-7.2z"/></svg>`;
  }
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4.5" width="18" height="15" rx="3"/><path d="M7.5 9.5 10.5 12l-3 2.5"/><path d="M12.5 14.5h4"/></svg>`;
}

function featureIconSvg(kind) {
  const attrs = `width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"`;
  if (kind === "recommend") {
    return `<svg ${attrs}><circle cx="12" cy="12" r="9"/><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"/></svg>`;
  }
  if (kind === "observe") {
    return `<svg ${attrs}><path d="M2 12s3.5-6.5 10-6.5S22 12 22 12s-3.5 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="2.8"/></svg>`;
  }
  if (kind === "verify") {
    return `<svg ${attrs}><path d="M12 3 4.5 6v5.5c0 4.6 3.2 8.7 7.5 9.5 4.3-.8 7.5-4.9 7.5-9.5V6L12 3Z"/><path d="m9 12 2 2 4-4"/></svg>`;
  }
  return `<svg ${attrs}><rect x="3" y="4" width="7" height="16" rx="2"/><rect x="14" y="4" width="7" height="16" rx="2"/></svg>`;
}

const SHARED_STYLES = `
@font-face {
  font-family: "AIWatcherDisplay";
  src: url("/assets/display-serif.woff2") format("woff2");
  font-weight: 600;
  font-style: normal;
  font-display: swap;
}

:root {
  color-scheme: light;
  --ink: #0B1220;
  --ink-body: #1E2E46;
  --ink-muted: #455975;
  --blue: #2550AA;
  --blue-hover: #1C408B;
  --warn: #8A5300;
  --glass-bg: rgba(255, 255, 255, 0.56);
  --glass-bg-hover: rgba(255, 255, 255, 0.74);
  --glass-bg-strong: rgba(255, 255, 255, 0.76);
  --glass-border: rgba(255, 255, 255, 0.74);
  --glass-line: rgba(15, 28, 54, 0.10);
  --glass-bevel: inset 0 1px 1px rgba(255, 255, 255, 0.94), inset 0 -1px 0 rgba(15, 28, 54, 0.05);
  --float-shadow: 0 24px 48px -14px rgba(10, 24, 52, 0.28), 0 8px 18px -6px rgba(10, 24, 52, 0.14), 0 0 0 1px rgba(15, 28, 54, 0.06);
  --float-shadow-hover: 0 32px 60px -14px rgba(10, 24, 52, 0.34), 0 12px 24px -6px rgba(10, 24, 52, 0.18), 0 0 0 1px rgba(37, 80, 170, 0.14);
  --radius-sm: 10px;
  --radius: 18px;
  --radius-lg: 24px;
  --font-display: "AIWatcherDisplay", "Noto Serif SC", "Source Han Serif SC", "Songti SC", "STZhongsong", "STSong", Georgia, serif;
  --font-sans: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", "Segoe UI", sans-serif;
  --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

* { box-sizing: border-box; }
[hidden] { display: none !important; }

::selection {
  background: rgba(37, 80, 170, 0.20);
  color: var(--ink);
}

html {
  margin: 0;
  padding: 0;
  min-height: 100%;
  background: #B9CBE0;
}

body {
  margin: 0;
  padding: 0;
  min-height: 100svh;
  background: transparent;
  color: var(--ink-body);
  font-family: var(--font-sans);
  font-size: 15px;
  line-height: 1.6;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
  display: flex;
  flex-direction: column;
}

a {
  color: var(--blue);
  text-decoration: none;
  text-underline-offset: 3px;
}

a:focus-visible,
button:focus-visible,
summary:focus-visible {
  outline: 2px solid var(--blue);
  outline-offset: 3px;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

/* 全屏极简雾海背景 */
.site-bg {
  position: fixed;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  background-color: #B9CBE0;
  background-image:
    linear-gradient(
      180deg,
      rgba(244, 248, 254, 0.34) 0%,
      rgba(236, 243, 252, 0.10) 34%,
      rgba(18, 38, 72, 0.04) 68%,
      rgba(10, 22, 46, 0.28) 100%
    ),
    url("/assets/calm-sea.webp");
  background-size: cover;
  background-position: center 62%;
  background-repeat: no-repeat;
}

main,
.site-footer {
  position: relative;
  z-index: 1;
}

/* 融入画布的无边框悬浮顶栏 */
.topbar {
  position: sticky;
  top: 0;
  z-index: 30;
  padding: 16px 24px 0;
  pointer-events: none;
}

.topbar-inner {
  max-width: 1080px;
  margin: 0 auto;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.brand {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 6px 12px 6px 8px;
  border-radius: 12px;
  color: var(--ink);
  font-weight: 650;
  font-size: 16px;
  letter-spacing: -0.015em;
  transition: background-color 0.16s ease, color 0.16s ease;
}

.brand:hover {
  background: rgba(255, 255, 255, 0.42);
  color: var(--blue);
}

.nav-links {
  pointer-events: auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px;
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.44);
  backdrop-filter: blur(20px) saturate(165%);
  -webkit-backdrop-filter: blur(20px) saturate(165%);
  border: 1px solid rgba(255, 255, 255, 0.64);
  box-shadow: var(--glass-bevel), 0 8px 20px -6px rgba(10, 24, 52, 0.14);
}

.nav-link {
  display: inline-flex;
  align-items: center;
  padding: 6px 16px;
  border-radius: 8px;
  font-size: 14px;
  font-weight: 500;
  color: var(--ink-body);
  transition: background-color 0.16s ease, color 0.16s ease, box-shadow 0.16s ease;
}

.nav-link:hover {
  color: var(--ink);
  background: rgba(255, 255, 255, 0.46);
}

.nav-link[aria-current="page"] {
  color: var(--blue);
  background: rgba(255, 255, 255, 0.86);
  box-shadow: 0 2px 8px rgba(10, 24, 52, 0.10);
  font-weight: 600;
}

/* 按钮体系 */
.btn-primary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 14px 32px;
  border-radius: 12px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  background: var(--blue);
  color: #FFFFFF;
  font-family: inherit;
  font-size: 15.5px;
  font-weight: 600;
  letter-spacing: 0.005em;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.28), 0 16px 32px -8px rgba(20, 48, 110, 0.42), 0 4px 10px rgba(20, 48, 110, 0.20);
  cursor: pointer;
  transition: background-color 0.16s ease, transform 0.18s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.18s ease;
}

.btn-primary:hover {
  background: var(--blue-hover);
  transform: translateY(-2px);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.30), 0 22px 38px -8px rgba(20, 48, 110, 0.48), 0 6px 14px rgba(20, 48, 110, 0.24);
}

.btn-primary:active {
  transform: translateY(0);
}

.btn-glass {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 13px 24px;
  border-radius: 12px;
  border: 1px solid var(--glass-border);
  background: var(--glass-bg);
  backdrop-filter: blur(22px) saturate(165%);
  -webkit-backdrop-filter: blur(22px) saturate(165%);
  box-shadow: var(--glass-bevel), 0 14px 28px -8px rgba(10, 24, 52, 0.20);
  color: var(--ink);
  font-family: inherit;
  font-size: 15px;
  font-weight: 550;
  cursor: pointer;
  transition: background-color 0.16s ease, transform 0.18s cubic-bezier(0.22, 1, 0.36, 1), border-color 0.16s ease, box-shadow 0.18s ease;
}

.btn-glass:hover {
  background: var(--glass-bg-hover);
  border-color: rgba(255, 255, 255, 0.94);
  transform: translateY(-2px);
  box-shadow: var(--glass-bevel), 0 20px 36px -8px rgba(10, 24, 52, 0.26);
}

.btn-disabled {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 13px 24px;
  border-radius: 12px;
  border: 1px solid rgba(255, 255, 255, 0.50);
  background: rgba(255, 255, 255, 0.48);
  backdrop-filter: blur(18px);
  -webkit-backdrop-filter: blur(18px);
  color: var(--ink-muted);
  font-size: 14.5px;
  font-weight: 500;
  cursor: not-allowed;
}

/* 首页：舒展比例 */
.stage-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 48px 24px 36px;
}

.hero-stack {
  width: 100%;
  max-width: 820px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.hero-title {
  margin: 0;
  color: var(--ink);
  font-family: var(--font-display);
  font-size: clamp(38px, 5.4vw, 60px);
  font-weight: 600;
  line-height: 1.24;
  letter-spacing: 0.015em;
  text-wrap: balance;
}

.hero-sub {
  margin: 22px 0 0;
  max-width: 580px;
  font-size: clamp(16px, 1.9vw, 18.5px);
  color: var(--ink-body);
  font-weight: 400;
  text-wrap: balance;
}

.hero-actions {
  margin-top: 40px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 14px;
}

.hero-hint {
  margin-top: 22px;
  font-size: 13.5px;
  color: rgba(255, 255, 255, 0.90);
  text-shadow: 0 1px 4px rgba(10, 22, 46, 0.35);
  letter-spacing: 0.04em;
}

/* 下载页：一屏呈现 + 强悬浮感三平台卡片 + 严格单行指引 */
.download-stage {
  flex: 1;
  width: 100%;
  max-width: 1020px;
  margin: 0 auto;
  padding: 20px 24px 16px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 32px;
}

.detect-hero {
  width: 100%;
  max-width: 720px;
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
}

.status-line {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 15px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.56);
  backdrop-filter: blur(16px) saturate(160%);
  -webkit-backdrop-filter: blur(16px) saturate(160%);
  border: 1px solid rgba(255, 255, 255, 0.76);
  box-shadow: var(--glass-bevel), 0 8px 20px -6px rgba(10, 24, 52, 0.14);
  font-size: 13px;
  font-weight: 550;
  color: var(--ink-body);
  font-variant-numeric: tabular-nums;
  margin-bottom: 18px;
}

.status-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--blue);
  flex-shrink: 0;
}

.detect-hero[data-state="unsupported"] .status-dot {
  background: var(--warn);
}

.detect-hero[data-state="unsupported"] .status-line {
  color: var(--warn);
}

.detect-title {
  margin: 0;
  font-size: clamp(38px, 5vw, 54px);
  font-weight: 700;
  color: var(--ink);
  letter-spacing: -0.028em;
  line-height: 1.15;
}

.detect-desc {
  margin: 12px 0 0;
  font-size: 16px;
  color: var(--ink-body);
  max-width: 520px;
  text-wrap: pretty;
}

.detect-actions {
  margin-top: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 12px;
}

.trial-note {
  margin: 14px 0 0;
  font-size: 14px;
  color: var(--ink);
  text-wrap: balance;
}

.detect-meta {
  margin-top: 16px;
  font-size: 13px;
  color: rgba(11, 18, 32, 0.80);
  font-variant-numeric: tabular-nums;
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  gap: 6px 14px;
}

/* 首次使用：默认收起的磨砂玻璃折叠栏，左列 macOS、右列 Linux 与 Windows */
.release-guide {
  width: 100%;
  max-width: 820px;
  border-radius: 16px;
  border: 1px solid var(--glass-border);
  background: rgba(255, 255, 255, 0.62);
  backdrop-filter: blur(26px) saturate(175%);
  -webkit-backdrop-filter: blur(26px) saturate(175%);
  box-shadow: var(--glass-bevel), 0 18px 38px -12px rgba(10, 24, 52, 0.22), 0 0 0 1px rgba(15, 28, 54, 0.05);
  text-align: left;
  color: var(--ink-body);
  overflow: hidden;
  transition: background-color 0.2s ease, border-color 0.2s ease;
}

.release-guide:hover {
  background: rgba(255, 255, 255, 0.72);
}

.release-guide[open] {
  background: rgba(255, 255, 255, 0.68);
}

.release-guide-summary {
  list-style: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 13px 22px;
  cursor: pointer;
  user-select: none;
}

.release-guide-summary::-webkit-details-marker {
  display: none;
}

.release-guide-summary:focus-visible {
  outline: 2px solid var(--blue);
  outline-offset: -2px;
  border-radius: 16px;
}

.release-guide-heading {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 12px;
  min-width: 0;
}

.release-guide-title {
  font-size: 14px;
  font-weight: 650;
  color: var(--ink);
  white-space: nowrap;
}

.release-guide-hint {
  font-size: 12.5px;
  color: rgba(11, 18, 32, 0.64);
}

.release-guide-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 13px;
  font-weight: 550;
  color: var(--blue);
  white-space: nowrap;
  flex-shrink: 0;
}

.release-guide-toggle-text::before {
  content: "展开";
}

.release-guide[open] .release-guide-toggle-text::before {
  content: "收起";
}

.release-guide-toggle svg {
  transition: transform 0.2s ease;
}

.release-guide[open] .release-guide-toggle svg {
  transform: rotate(180deg);
}

.release-guide-body {
  padding: 16px 22px 18px;
  border-top: 1px solid rgba(15, 28, 54, 0.08);
}

.release-guide-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px 28px;
  align-items: start;
}

.release-guide-stack {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.release-guide-item h3 {
  margin: 0 0 4px;
  font-size: 13.5px;
  font-weight: 650;
  color: var(--ink);
}

.release-guide-item p,
.release-guide-item ol {
  margin: 0;
  font-size: 13px;
  line-height: 1.7;
  color: var(--ink-body);
}

.release-guide-item ol {
  padding-left: 18px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.release-guide-code-row {
  margin-top: 6px;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.release-guide-code-row code {
  font-family: var(--font-mono);
  font-size: 12px;
  padding: 3px 7px;
  border-radius: 6px;
  border: 1px solid var(--glass-line);
  background: rgba(255, 255, 255, 0.78);
  color: var(--ink);
  word-break: break-all;
}

.inline-copy {
  appearance: none;
  border: 0;
  background: none;
  padding: 0 2px;
  font-family: inherit;
  font-size: 13px;
  font-weight: 550;
  color: var(--blue);
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
  text-decoration: underline;
  text-decoration-color: rgba(37, 80, 170, 0.36);
  text-underline-offset: 3px;
}

.inline-copy:hover {
  color: var(--blue-hover);
  text-decoration-color: currentColor;
}

/* 三枚大比例悬浮磨砂玻璃平台卡片 */
.platforms-section {
  width: 100%;
  max-width: 820px;
  scroll-margin-top: 84px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
}

.platform-dock {
  width: 100%;
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 22px;
}

.platform-card {
  position: relative;
  appearance: none;
  padding: 32px 22px 26px;
  border-radius: 20px;
  border: 1px solid var(--glass-border);
  background: var(--glass-bg);
  backdrop-filter: blur(26px) saturate(175%);
  -webkit-backdrop-filter: blur(26px) saturate(175%);
  box-shadow: var(--glass-bevel), var(--float-shadow);
  color: var(--ink);
  font-family: inherit;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  cursor: pointer;
  transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), background-color 0.2s ease, box-shadow 0.22s ease, border-color 0.2s ease;
}

.platform-card:hover {
  transform: translateY(-6px);
  background: var(--glass-bg-hover);
  border-color: rgba(255, 255, 255, 0.96);
  box-shadow: var(--glass-bevel), var(--float-shadow-hover);
}

.platform-card:active {
  transform: translateY(-2px);
}

.platform-card[data-current="true"] {
  background: rgba(255, 255, 255, 0.72);
  border-color: rgba(255, 255, 255, 0.92);
  box-shadow: var(--glass-bevel), 0 26px 52px -12px rgba(18, 44, 98, 0.34), 0 0 0 1.5px rgba(37, 80, 170, 0.32);
}

.platform-card-icon {
  color: var(--ink);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 40px;
  transition: color 0.18s ease, transform 0.2s ease;
}

.platform-card:hover .platform-card-icon,
.platform-card[data-current="true"] .platform-card-icon {
  color: var(--blue);
}

.platform-card:hover .platform-card-icon {
  transform: scale(1.06);
}

.platform-card-name {
  font-size: 18px;
  font-weight: 650;
  color: var(--ink);
  line-height: 1.25;
}

.platform-card-arch {
  font-size: 13px;
  color: var(--ink-muted);
  line-height: 1.2;
}

.current-chip {
  position: absolute;
  top: 14px;
  right: 14px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 2px 8px;
  border-radius: 999px;
  background: rgba(37, 80, 170, 0.10);
  font-size: 11.5px;
  font-weight: 600;
  color: var(--blue);
}

.current-chip::before {
  content: "";
  width: 6px;
  height: 6px;
  border-radius: 999px;
  background: var(--blue);
}

.dock-hint {
  font-size: 13px;
  color: rgba(255, 255, 255, 0.92);
  text-shadow: 0 1px 4px rgba(10, 22, 46, 0.42);
}

/* 单行悬浮磨砂安装指引条（桌面端不折行） */
.guide-strip {
  width: 100%;
  max-width: 860px;
  padding: 13px 22px;
  border-radius: 16px;
  border: 1px solid var(--glass-border);
  background: rgba(255, 255, 255, 0.66);
  backdrop-filter: blur(26px) saturate(175%);
  -webkit-backdrop-filter: blur(26px) saturate(175%);
  box-shadow: var(--glass-bevel), 0 20px 42px -12px rgba(10, 24, 52, 0.24), 0 0 0 1px rgba(15, 28, 54, 0.05);
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: nowrap;
  gap: 16px;
  font-size: 13.5px;
  color: var(--ink-body);
}

.guide-steps {
  display: flex;
  align-items: center;
  flex-wrap: nowrap;
  gap: 10px;
  list-style: none;
  margin: 0;
  padding: 0;
  white-space: nowrap;
}

.guide-steps li {
  display: inline-flex;
  align-items: center;
  gap: 7px;
}

.guide-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 999px;
  background: rgba(37, 80, 170, 0.13);
  color: var(--blue);
  font-size: 11.5px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  flex-shrink: 0;
}

.guide-sep {
  color: rgba(15, 28, 54, 0.28);
  user-select: none;
}

.guide-code {
  font-family: var(--font-mono);
  font-size: 13px;
  font-weight: 550;
  color: var(--ink);
  background: none;
  border: 0;
  padding: 0;
}

.guide-utils {
  display: inline-flex;
  align-items: center;
  gap: 14px;
  flex-shrink: 0;
}

.install-steps { list-style: none; margin: 0; padding: 0; }
.install-steps li {
  display: grid;
  grid-template-columns: 190px 1fr;
  align-items: center;
  gap: 20px;
  padding: 16px 0;
  border-top: 1px solid var(--glass-line);
}
.install-steps li:last-child { padding-bottom: 0; }
.install-steps svg { width: 100%; background: #e5efff; border-radius: 12px; font-size: 12px; fill: var(--ink); }
.install-steps h3 { margin: 0 0 4px; color: var(--ink); font-size: 16px; }
.install-steps p { margin: 0; font-size: 14px; overflow-wrap: anywhere; }

/* 面向用户的极简磨砂玻璃弹窗 */
dialog.glass-modal {
  margin: auto;
  padding: 0;
  width: min(420px, calc(100vw - 32px));
  border: 1px solid rgba(255, 255, 255, 0.84);
  border-radius: 22px;
  background: rgba(248, 251, 255, 0.88);
  backdrop-filter: blur(34px) saturate(185%);
  -webkit-backdrop-filter: blur(34px) saturate(185%);
  box-shadow: inset 0 1px 1px rgba(255, 255, 255, 0.96), 0 32px 72px -12px rgba(8, 18, 38, 0.38), 0 0 0 1px rgba(15, 28, 54, 0.08);
  color: var(--ink-body);
}

dialog.install-guide { width: min(640px, calc(100vw - 32px)); }

dialog.glass-modal::backdrop {
  background: rgba(10, 22, 46, 0.34);
  backdrop-filter: blur(8px);
  -webkit-backdrop-filter: blur(8px);
}

.modal-inner {
  padding: 24px 26px 22px;
}

.modal-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 18px;
}

.modal-title-group {
  display: flex;
  align-items: center;
  gap: 12px;
}

.modal-icon {
  width: 40px;
  height: 40px;
  border-radius: 12px;
  background: rgba(37, 80, 170, 0.10);
  color: var(--blue);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.modal-icon svg {
  width: 22px;
  height: 22px;
}

.modal-title {
  margin: 0;
  font-size: 19px;
  font-weight: 700;
  color: var(--ink);
  line-height: 1.2;
}

.modal-sub {
  margin: 3px 0 0;
  font-size: 13px;
  color: var(--ink-muted);
}

.modal-close {
  appearance: none;
  width: 32px;
  height: 32px;
  border-radius: 10px;
  border: 0;
  background: rgba(15, 28, 54, 0.05);
  color: var(--ink-muted);
  font-size: 18px;
  line-height: 1;
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.modal-close:hover {
  background: rgba(15, 28, 54, 0.11);
  color: var(--ink);
}

.modal-files {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.modal-file-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px;
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.72);
  border: 1px solid rgba(15, 28, 54, 0.07);
  box-shadow: 0 2px 6px rgba(10, 24, 52, 0.04);
}

.modal-file-info {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.modal-file-name {
  font-size: 15px;
  font-weight: 600;
  color: var(--ink);
}

.modal-file-meta {
  font-size: 12.5px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.modal-dl-btn {
  flex-shrink: 0;
  padding: 8px 16px;
  border-radius: 9px;
  font-size: 13.5px;
  font-weight: 600;
  background: var(--blue);
  color: #FFFFFF;
  box-shadow: 0 4px 12px rgba(37, 80, 170, 0.24);
  transition: background-color 0.15s ease, transform 0.15s ease;
}

.modal-dl-btn:hover {
  background: var(--blue-hover);
  transform: translateY(-1px);
}

.modal-dl-btn.secondary {
  background: #FFFFFF;
  color: var(--blue);
  border: 1px solid rgba(37, 80, 170, 0.24);
  box-shadow: none;
}

.modal-dl-btn.secondary:hover {
  background: rgba(37, 80, 170, 0.06);
}

.modal-empty {
  padding: 22px 12px;
  text-align: center;
  font-size: 14px;
  color: var(--ink-muted);
  border-radius: 14px;
  background: rgba(255, 255, 255, 0.62);
}

.modal-details {
  margin-top: 16px;
  border-top: 1px solid var(--glass-line);
  padding-top: 12px;
}

.modal-details summary {
  cursor: pointer;
  list-style: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 500;
  color: var(--ink-muted);
}

.modal-details summary::-webkit-details-marker { display: none; }

.modal-details summary::after {
  content: "展开";
  font-size: 12.5px;
  color: var(--blue);
}

.modal-details[open] summary::after {
  content: "收起";
}

.modal-details-body {
  margin-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  font-size: 12.5px;
  color: var(--ink-muted);
}

.modal-hash-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}

.modal-hash-row code {
  font-family: var(--font-mono);
  font-size: 12px;
  color: var(--ink-body);
}

.modal-tip {
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(15, 28, 54, 0.045);
  color: var(--ink-body);
  line-height: 1.55;
}

.modal-cmd-row {
  margin-top: 7px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.80);
  border: 1px solid var(--glass-line);
}

.modal-cmd-row code {
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: var(--ink);
  overflow-x: auto;
  white-space: nowrap;
}

/* 关于页：一屏布局，开放式大标题 + 4 枚悬浮浅色磨砂卡 + 底部深海烟熏玻璃边界卡 */
.about-stage {
  flex: 1;
  width: 100%;
  max-width: 1020px;
  margin: 0 auto;
  padding: 18px 24px 20px;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 22px;
}

.about-hero {
  text-align: center;
  max-width: 680px;
  margin: 0 auto;
}

.about-title {
  margin: 0;
  font-family: var(--font-display);
  font-size: clamp(34px, 4.4vw, 46px);
  font-weight: 600;
  color: var(--ink);
  letter-spacing: 0.015em;
  line-height: 1.24;
}

.about-lead {
  margin: 10px 0 0;
  font-size: 15px;
  color: var(--ink-body);
  text-wrap: balance;
}

.about-bento {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

.about-card {
  padding: 20px 24px;
  border-radius: 18px;
  border: 1px solid var(--glass-border);
  background: var(--glass-bg);
  backdrop-filter: blur(26px) saturate(175%);
  -webkit-backdrop-filter: blur(26px) saturate(175%);
  box-shadow: var(--glass-bevel), var(--float-shadow);
  transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), background-color 0.2s ease, box-shadow 0.22s ease;
}

.about-card:hover {
  transform: translateY(-4px);
  background: var(--glass-bg-hover);
  box-shadow: var(--glass-bevel), var(--float-shadow-hover);
}

.about-card-head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 10px;
}

.about-icon {
  width: 38px;
  height: 38px;
  border-radius: 11px;
  background: rgba(37, 80, 170, 0.11);
  color: var(--blue);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.about-card h2 {
  margin: 0;
  font-size: 17.5px;
  font-weight: 650;
  color: var(--ink);
}

.about-card p {
  margin: 0;
  font-size: 14.5px;
  color: var(--ink-body);
  line-height: 1.65;
}

/* 底部深海烟熏玻璃：明暗材质对撞 */
.about-dark-glass {
  padding: 22px 28px;
  border-radius: 20px;
  border: 1px solid rgba(255, 255, 255, 0.22);
  background: rgba(11, 24, 48, 0.56);
  backdrop-filter: blur(30px) saturate(160%);
  -webkit-backdrop-filter: blur(30px) saturate(160%);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.24), 0 26px 52px -14px rgba(6, 14, 32, 0.44);
  color: rgba(240, 246, 255, 0.90);
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 20px 32px;
}

.about-dark-glass h2 {
  margin: 0 0 14px;
  font-size: 17px;
  font-weight: 650;
  color: #FFFFFF;
}

.principle-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px 24px;
  font-size: 13.5px;
  color: rgba(226, 236, 252, 0.86);
}

.principle-list strong {
  color: #FFFFFF;
  font-weight: 600;
}

.about-dark-cta {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 8px;
}

.about-dark-cta .btn-light {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 13px 26px;
  border-radius: 12px;
  background: #FFFFFF;
  color: var(--ink);
  font-size: 15px;
  font-weight: 600;
  box-shadow: 0 12px 26px rgba(6, 14, 32, 0.28);
  white-space: nowrap;
  transition: transform 0.18s ease, background-color 0.16s ease;
}

.about-dark-cta .btn-light:hover {
  transform: translateY(-2px);
  background: #F1F6FF;
}

/* 极简页脚与摄影引用小字 */
.site-footer {
  margin-top: auto;
  padding: 16px 24px 20px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 16px;
  max-width: 1080px;
  width: 100%;
  margin-left: auto;
  margin-right: auto;
  font-size: 12px;
  color: rgba(255, 255, 255, 0.90);
  text-shadow: 0 1px 3px rgba(10, 20, 42, 0.48);
}

.credit-link {
  color: rgba(255, 255, 255, 0.88);
  transition: color 0.15s ease;
}

.credit-link:hover {
  color: #FFFFFF;
  text-decoration: underline;
}

@media (max-width: 900px) {
  .guide-strip { padding: 14px 16px; flex-wrap: wrap; }
  .guide-steps { flex-wrap: wrap; white-space: normal; }
}

@media (max-width: 560px) {
  .install-steps li { grid-template-columns: 1fr; gap: 10px; }
  .install-steps svg { max-width: 210px; justify-self: center; }
  .guide-steps { flex-direction: column; align-items: flex-start; }
  .guide-steps .guide-sep { display: none; }
}

@media (max-width: 780px) {
  .topbar { padding: 12px 16px 0; }
  .download-stage { padding: 20px 16px 20px; gap: 26px; }
  .platform-dock { gap: 12px; }
  .release-guide-grid { grid-template-columns: 1fr; }
  .release-guide-summary { padding: 12px 16px; }
  .release-guide-body { padding: 14px 16px 16px; }
  .platform-card { padding: 22px 12px 18px; }
  .about-stage { padding: 20px 16px 28px; gap: 18px; }
  .about-bento { grid-template-columns: minmax(0, 1fr); gap: 14px; }
  .about-card { padding: 22px 20px; }
  .about-dark-glass { grid-template-columns: minmax(0, 1fr); padding: 24px 20px; }
  .principle-list { grid-template-columns: minmax(0, 1fr); }
  .about-dark-cta { align-items: stretch; }
  .site-footer { padding: 14px 16px 18px; justify-content: center; text-align: center; }
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    transition: none !important;
    animation: none !important;
  }
}
`;

export { escapeHtml, safeJsonForScript, renderLayout };

function renderLayout({ title, description, activePath, bodyHtml, extraStyle = "", extraScript = "" }) {
  const isDemo = activePath === "/demo";
  const isDownload = activePath === "/download";
  const isAbout = activePath === "/about";
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="${escapeHtml(description)}">
  <title>${escapeHtml(title)}</title>
  <link rel="icon" type="image/svg+xml" href="${FAVICON_DATA_URI}">
  <style>${SHARED_STYLES}${extraStyle}</style>
</head>
<body>
  <div class="site-bg" aria-hidden="true"></div>
  <header class="topbar">
    <div class="topbar-inner">
      <a class="brand" href="/"${activePath === "/" ? ' aria-current="page"' : ""}>
        ${brandLogoSvg(26)}
        <span>AI Watcher</span>
      </a>
      <nav class="nav-links" aria-label="主导航">
        <a class="nav-link" href="/demo"${isDemo ? ' aria-current="page"' : ""}>在线体验</a>
        <a class="nav-link" href="/download"${isDownload ? ' aria-current="page"' : ""}>下载</a>
        <a class="nav-link" href="/about"${isAbout ? ' aria-current="page"' : ""}>关于</a>
      </nav>
    </div>
  </header>
  ${bodyHtml}
  <footer class="site-footer">
    <span>AI Watcher · 本地服务与 Chrome 扩展</span>
    ${PHOTO_CREDIT_HTML}
  </footer>
  ${extraScript}
</body>
</html>`;
}

export function renderHomeHtml() {
  const bodyHtml = `
  <main class="stage-main">
    <section class="hero-stack">
      <h1 class="hero-title">按你的想法刷 B 站，<br>看得明白、选得清醒</h1>
      <p class="hero-sub">写下想看的内容，按需推荐未看视频，并在视频页核对具体事实说法。</p>
      <div class="hero-actions">
        <a class="btn-primary" href="/demo">在线体验</a>
        <a class="btn-glass" href="/download">下载 AI Watcher</a>
        <a class="btn-glass" href="/about">了解设计理念</a>
      </div>
      <div class="hero-hint">支持 macOS · Windows · Linux · 也可免安装试玩</div>
    </section>
  </main>`;

  return renderLayout({
    title: "AI Watcher — 按你的想法刷 B 站",
    description: "AI Watcher 是面向 B 站网页版的桌面端与 Chrome 扩展，根据你的需求推荐未看视频、观察浏览记录并核对视频中的具体事实说法。",
    activePath: "/",
    bodyHtml,
  });
}

function shortArchLabel(platform) {
  if (platform.id === "darwin-arm64") return "Apple Silicon";
  return "64 位 x64";
}

function renderPlatformTileHtml(platform) {
  return `<button type="button" class="platform-card" data-platform-id="${escapeHtml(platform.id)}" data-current="false" aria-haspopup="dialog" aria-label="选择 ${escapeHtml(platform.name)} 安装包">
    <span class="current-chip" hidden>当前</span>
    <span class="platform-card-icon">${platformIconSvg(platform.os, 36)}</span>
    <span class="platform-card-name">${escapeHtml(platform.name)}</span>
    <span class="platform-card-arch">${escapeHtml(shortArchLabel(platform))}</span>
  </button>`;
}

const DOWNLOAD_CLIENT_SCRIPT = `<script>
(function () {
  var FRIENDLY_SUB = {
    "darwin-arm64": "macOS 14.2 及以上 · Apple Silicon",
    "win32-x64": "Windows 10 / 11 · 64 位",
    "linux-x64": "Ubuntu 及主流 64 位桌面系统"
  };

  function readManifest() {
    var el = document.getElementById("release-manifest");
    if (!el) return { has_downloads: false, platforms: [] };
    try {
      return JSON.parse(el.textContent || "{}");
    } catch (e) {
      return { has_downloads: false, platforms: [] };
    }
  }

  function formatBytes(bytes) {
    var n = Number(bytes);
    if (!Number.isFinite(n) || n <= 0) return "";
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(1) + " KB";
    if (n < 1073741824) return (n / 1048576).toFixed(1) + " MB";
    return (n / 1073741824).toFixed(2) + " GB";
  }

  function friendlyFormatName(file) {
    var fmt = String((file && file.format) || "").toLowerCase();
    if (fmt === "dmg") return "DMG 安装镜像";
    if (fmt === "exe") return "标准安装程序";
    if (fmt === "appimage") return "AppImage 免安装版";
    if (fmt === "deb") return "DEB 安装包（Ubuntu / Debian）";
    if (fmt === "zip") return "ZIP 便携压缩包";
    return String((file && file.label) || "安装包").replace(/（推荐）|\\(推荐\\)/g, "").trim();
  }

  function copyText(text, btn, defaultLabel) {
    if (!text) return;
    var done = function () {
      if (!btn) return;
      btn.textContent = "已复制";
      if (typeof setTimeout === "function") {
        setTimeout(function () { btn.textContent = defaultLabel; }, 1600);
      }
    };
    if (typeof navigator !== "undefined" && navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      navigator.clipboard.writeText(text).then(done, function () {});
      return;
    }
    try {
      var ta = document.createElement("textarea");
      ta.value = text;
      if (document.body && typeof document.body.appendChild === "function") {
        document.body.appendChild(ta);
        if (typeof ta.select === "function") ta.select();
        if (typeof document.execCommand === "function") document.execCommand("copy");
        if (typeof document.body.removeChild === "function") document.body.removeChild(ta);
        done();
      }
    } catch (e) {}
  }

  function probeWebglRenderer() {
    try {
      if (typeof document.createElement !== "function") return "";
      var canvas = document.createElement("canvas");
      if (!canvas || typeof canvas.getContext !== "function") return "";
      var gl = canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
      if (!gl) return "";
      var ext = typeof gl.getExtension === "function" ? gl.getExtension("WEBGL_debug_renderer_info") : null;
      if (ext && typeof gl.getParameter === "function") {
        return String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || "");
      }
      return typeof gl.getParameter === "function" ? String(gl.getParameter(gl.RENDERER) || "") : "";
    } catch (e) {
      return "";
    }
  }

  async function detectSystem(nav) {
    var ua = String((nav && nav.userAgent) || "");
    var platform = String((nav && nav.platform) || "");
    var maxTouch = Number((nav && nav.maxTouchPoints) || 0);
    var uaData = nav && nav.userAgentData ? nav.userAgentData : null;
    var mobile = Boolean(uaData && uaData.mobile);
    var highPlatform = uaData && uaData.platform ? String(uaData.platform) : "";
    var arch = "";
    var bitness = "";

    if (uaData && typeof uaData.getHighEntropyValues === "function") {
      try {
        var hints = await uaData.getHighEntropyValues(["architecture", "platform", "bitness", "mobile"]);
        if (hints) {
          if (typeof hints.mobile === "boolean") mobile = hints.mobile;
          if (hints.platform) highPlatform = String(hints.platform);
          if (hints.architecture) arch = String(hints.architecture).toLowerCase();
          if (hints.bitness) bitness = String(hints.bitness);
        }
      } catch (e) {}
    }

    var isIPadDesktopUA = /Macintosh/i.test(ua) && maxTouch > 1;
    if (mobile || isIPadDesktopUA || /Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(ua)) {
      return {
        supported: false,
        platformId: "",
        osLabel: "移动设备",
        reason: "桌面端面向电脑与桌面 Chrome，暂不支持手机或平板。",
      };
    }

    var pLow = (highPlatform || platform).toLowerCase();

    if (pLow.indexOf("win") !== -1 || /Windows/i.test(ua)) {
      if (arch === "arm" || /ARM64|Windows.*ARM/i.test(ua)) {
        return {
          supported: false,
          platformId: "",
          osLabel: "Windows (ARM64)",
          reason: "暂仅支持 Windows 64 位 (x64)，暂不支持 ARM64 设备。",
        };
      }
      var isWin64 = bitness === "64" || (arch === "x86" && bitness !== "32") || /WOW64|Win64|x64|x86_64|amd64/i.test(ua);
      if (bitness === "32" || (!isWin64 && /Win32/i.test(platform) && !/WOW64|Win64|x64/i.test(ua))) {
        return {
          supported: false,
          platformId: "",
          osLabel: "Windows (32-bit)",
          reason: "暂仅支持 Windows 64 位 (x64)，暂不支持 32 位系统。",
        };
      }
      return {
        supported: true,
        platformId: "win32-x64",
        osLabel: "Windows (64-bit)",
        note: "内置本地服务与 Chrome 扩展。",
      };
    }

    if (pLow.indexOf("mac") !== -1 || /Macintosh|Mac OS X/i.test(ua)) {
      if (arch === "arm") {
        return {
          supported: true,
          platformId: "darwin-arm64",
          osLabel: "macOS (Apple Silicon)",
          note: "内置本地服务与 Chrome 扩展。",
        };
      }
      if (arch === "x86") {
        return {
          supported: false,
          platformId: "",
          osLabel: "macOS (Intel)",
          reason: "暂仅支持 Apple Silicon (M 系列芯片)，暂不支持 Intel Mac。",
        };
      }
      var renderer = probeWebglRenderer();
      if (/Intel/i.test(renderer) && !/Apple/i.test(renderer)) {
        return {
          supported: false,
          platformId: "",
          osLabel: "macOS (Intel)",
          reason: "暂仅支持 Apple Silicon (M 系列芯片)，暂不支持 Intel Mac。",
        };
      }
      if (/Apple\\s*M\\d|Apple GPU/i.test(renderer)) {
        return {
          supported: true,
          platformId: "darwin-arm64",
          osLabel: "macOS (Apple Silicon)",
          note: "内置本地服务与 Chrome 扩展。",
        };
      }
      return {
        supported: true,
        platformId: "darwin-arm64",
        osLabel: "macOS (Apple Silicon)",
        note: "仅适用于 Apple Silicon (M 系列芯片)。",
      };
    }

    if (pLow.indexOf("linux") !== -1 || /Linux|X11/i.test(ua)) {
      if (arch === "arm" || /aarch64|arm64|armv7|armv8/i.test(ua + " " + platform)) {
        return {
          supported: false,
          platformId: "",
          osLabel: "Linux (ARM)",
          reason: "暂仅支持 Linux 64 位 (x64)，暂不支持 ARM 设备。",
        };
      }
      if (bitness === "32" || (/i[3-6]86/i.test(platform) && !/x86_64|amd64/i.test(ua + " " + platform))) {
        return {
          supported: false,
          platformId: "",
          osLabel: "Linux (32-bit)",
          reason: "暂仅支持 Linux 64 位 (x64)，暂不支持 32 位系统。",
        };
      }
      return {
        supported: true,
        platformId: "linux-x64",
        osLabel: "Linux (x64)",
        note: "内置本地服务与 Chrome 扩展。",
      };
    }

    return {
      supported: false,
      platformId: "",
      osLabel: "当前系统",
      reason: "未识别当前平台，可点击下方系统图标查看全部安装包。",
    };
  }

  function findPlatform(manifest, platformId) {
    var platforms = Array.isArray(manifest.platforms) ? manifest.platforms : [];
    for (var i = 0; i < platforms.length; i += 1) {
      if (platforms[i] && platforms[i].id === platformId) return platforms[i];
    }
    return null;
  }

  function openPlatformModal(manifest, platformId) {
    var modal = document.getElementById("platform-modal");
    var titleEl = document.getElementById("modal-title");
    var subEl = document.getElementById("modal-sub");
    var iconEl = document.getElementById("modal-icon");
    var filesEl = document.getElementById("modal-files");
    var extraEl = document.getElementById("modal-extra");
    if (!modal || !titleEl || !subEl || !filesEl || !extraEl) return;

    var platform = findPlatform(manifest, platformId);
    if (!platform) return;

    titleEl.textContent = platform.name + (platform.version ? "  v" + platform.version : "");
    subEl.textContent = FRIENDLY_SUB[platformId] || platform.requirement || "";

    if (iconEl && typeof document.querySelector === "function") {
      var tileIcon = document.querySelector('.platform-card[data-platform-id="' + platformId + '"] .platform-card-icon');
      if (tileIcon && tileIcon.innerHTML) iconEl.innerHTML = tileIcon.innerHTML;
    }

    filesEl.replaceChildren();
    extraEl.replaceChildren();

    var files = Array.isArray(platform.files) ? platform.files : [];
    if (files.length === 0) {
      var empty = document.createElement("li");
      empty.className = "modal-empty";
      empty.textContent = "该平台安装包暂未上传";
      filesEl.appendChild(empty);
    } else {
      for (var i = 0; i < files.length; i += 1) {
        var f = files[i];
        var li = document.createElement("li");
        li.className = "modal-file-row";
        li.title = f.filename || "";

        var info = document.createElement("div");
        info.className = "modal-file-info";
        var nameSpan = document.createElement("span");
        nameSpan.className = "modal-file-name";
        nameSpan.textContent = friendlyFormatName(f);
        var metaSpan = document.createElement("span");
        metaSpan.className = "modal-file-meta";
        var sz = formatBytes(f.size_bytes);
        metaSpan.textContent = (f.primary ? "推荐" : "备选") + (sz ? " · " + sz : "");
        info.appendChild(nameSpan);
        info.appendChild(metaSpan);

        var dl = document.createElement("a");
        dl.className = f.primary ? "modal-dl-btn" : "modal-dl-btn secondary";
        dl.href = f.url;
        dl.setAttribute("download", f.filename);
        dl.setAttribute("aria-label", "下载 " + platform.name + " " + friendlyFormatName(f));
        dl.textContent = "下载";

        li.appendChild(info);
        li.appendChild(dl);
        filesEl.appendChild(li);
      }
    }

    var primary = files[0];
    if (primary && primary.sha256) {
      var details = document.createElement("details");
      details.className = "modal-details";

      var summary = document.createElement("summary");
      summary.textContent = "SHA-256 校验信息";
      details.appendChild(summary);

      var body = document.createElement("div");
      body.className = "modal-details-body";

      var hashRow = document.createElement("div");
      hashRow.className = "modal-hash-row";
      var left = document.createElement("span");
      left.textContent = "SHA-256：";
      var code = document.createElement("code");
      code.textContent = primary.sha256.slice(0, 16) + "…";
      code.title = primary.sha256;
      left.appendChild(code);

      var copyBtn = document.createElement("button");
      copyBtn.type = "button";
      copyBtn.className = "inline-copy";
      copyBtn.textContent = "复制";
      if (typeof copyBtn.addEventListener === "function") {
        (function (sha, btn) {
          btn.addEventListener("click", function () { copyText(sha, btn, "复制"); });
        })(primary.sha256, copyBtn);
      }
      hashRow.appendChild(left);
      hashRow.appendChild(copyBtn);
      body.appendChild(hashRow);

      details.appendChild(body);
      extraEl.appendChild(details);
    }

    if (typeof modal.showModal === "function") {
      modal.showModal();
    } else {
      modal.setAttribute("open", "");
    }
  }

  function renderDetected(manifest, result) {
    var box = document.getElementById("detected-box");
    var badge = document.getElementById("detected-badge");
    var title = document.getElementById("detected-title");
    var desc = document.getElementById("detected-desc");
    var actions = document.getElementById("detected-actions");
    var meta = document.getElementById("detected-meta");
    if (!box || !badge || !title || !desc || !actions || !meta) return;

    actions.replaceChildren();
    meta.replaceChildren();
    meta.hidden = true;

    var cards = typeof document.querySelectorAll === "function"
      ? document.querySelectorAll(".platform-card")
      : [];
    for (var i = 0; i < cards.length; i += 1) {
      var card = cards[i];
      var match = result.supported && card.getAttribute("data-platform-id") === result.platformId;
      card.setAttribute("data-current", match ? "true" : "false");
      var chip = typeof card.querySelector === "function" ? card.querySelector(".current-chip") : null;
      if (chip) chip.hidden = !match;
    }

    if (!result.supported) {
      box.setAttribute("data-state", "unsupported");
      badge.setAttribute("data-tone", "warn");
      badge.textContent = "暂不支持当前系统";
      title.textContent = result.osLabel + " 暂不支持";
      desc.textContent = result.reason;
      var jump = document.createElement("a");
      jump.className = "btn-glass";
      jump.href = "#all-platforms";
      jump.textContent = "选择其他系统";
      actions.appendChild(jump);
      return;
    }

    var matched = findPlatform(manifest, result.platformId);
    box.setAttribute("data-state", "supported");
    badge.setAttribute("data-tone", "ok");
    var verTag = (matched && matched.version) || manifest.version || "";
    badge.textContent = verTag ? "v" + verTag + " · 已识别当前系统" : "已识别当前系统";
    title.textContent = matched ? matched.shortLabel : result.osLabel;
    desc.textContent = result.note || "";

    if (!matched || !matched.available || !Array.isArray(matched.files) || matched.files.length === 0) {
      var disabledBtn = document.createElement("span");
      disabledBtn.className = "btn-disabled";
      disabledBtn.textContent = "当前平台安装包暂未上传";
      actions.appendChild(disabledBtn);
      return;
    }

    var primaryFile = matched.files[0];
    var primaryBtn = document.createElement("a");
    primaryBtn.className = "btn-primary";
    primaryBtn.href = primaryFile.url;
    primaryBtn.setAttribute("download", primaryFile.filename);
    primaryBtn.textContent = "下载 " + matched.name + " 版";
    actions.appendChild(primaryBtn);

    if (matched.files.length > 1) {
      var moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "btn-glass";
      moreBtn.textContent = "其他格式";
      if (typeof moreBtn.addEventListener === "function") {
        moreBtn.addEventListener("click", function () { openPlatformModal(manifest, matched.id); });
      }
      actions.appendChild(moreBtn);
    }

    var parts = [friendlyFormatName(primaryFile), formatBytes(primaryFile.size_bytes)].filter(Boolean);
    if (parts.length > 0) {
      var infoSpan = document.createElement("span");
      infoSpan.textContent = parts.join(" · ");
      meta.appendChild(infoSpan);
    }
    if (primaryFile.sha256) {
      var hashWrap = document.createElement("span");
      var copyHashBtn = document.createElement("button");
      copyHashBtn.type = "button";
      copyHashBtn.className = "inline-copy";
      copyHashBtn.title = primaryFile.sha256;
      copyHashBtn.textContent = "复制校验码";
      if (typeof copyHashBtn.addEventListener === "function") {
        copyHashBtn.addEventListener("click", function () {
          copyText(primaryFile.sha256, copyHashBtn, "复制校验码");
        });
      }
      hashWrap.appendChild(copyHashBtn);
      meta.appendChild(hashWrap);
    }
    meta.hidden = false;
  }

  var manifest = readManifest();

  var cards = typeof document.querySelectorAll === "function" ? document.querySelectorAll(".platform-card") : [];
  for (var idx = 0; idx < cards.length; idx += 1) {
    (function (card) {
      if (typeof card.addEventListener === "function") {
        card.addEventListener("click", function () {
          var pid = card.getAttribute("data-platform-id");
          if (pid) openPlatformModal(manifest, pid);
        });
      }
    })(cards[idx]);
  }

  var modal = document.getElementById("platform-modal");
  var closeBtn = document.getElementById("modal-close-btn");
  if (closeBtn && typeof closeBtn.addEventListener === "function" && modal) {
    closeBtn.addEventListener("click", function () {
      if (typeof modal.close === "function") modal.close();
      else modal.removeAttribute("open");
    });
  }
  if (modal && typeof modal.addEventListener === "function") {
    modal.addEventListener("click", function (ev) {
      if (ev.target === modal) {
        if (typeof modal.close === "function") modal.close();
        else modal.removeAttribute("open");
      }
    });
  }

  var copyExtBtn = document.getElementById("copy-ext-url");
  if (copyExtBtn && typeof copyExtBtn.addEventListener === "function") {
    copyExtBtn.addEventListener("click", function () {
      copyText("chrome://extensions", copyExtBtn, "复制地址");
    });
  }

  var guideBtn = document.getElementById("open-install-guide");
  var guide = document.getElementById("install-guide");
  if (guideBtn && guide) {
    guideBtn.addEventListener("click", function () { guide.showModal(); });
    guide.addEventListener("click", function (ev) {
      if (ev.target === guide) guide.close();
    });
  }

  var xattrCopyBtn = document.getElementById("copy-xattr-btn");
  if (xattrCopyBtn && typeof xattrCopyBtn.addEventListener === "function") {
    xattrCopyBtn.addEventListener("click", function () {
      copyText('xattr -dr com.apple.quarantine "/Applications/AI Watcher.app"', xattrCopyBtn, "复制命令");
    });
  }

  var chmodCopyBtn = document.getElementById("copy-chmod-btn");
  if (chmodCopyBtn && typeof chmodCopyBtn.addEventListener === "function") {
    chmodCopyBtn.addEventListener("click", function () {
      copyText("chmod +x AI-Watcher-*.AppImage", chmodCopyBtn, "复制命令");
    });
  }

  detectSystem(typeof navigator !== "undefined" ? navigator : {}).then(function (result) {
    renderDetected(manifest, result);
  }, function () {
    renderDetected(manifest, {
      supported: false,
      platformId: "",
      osLabel: "当前系统",
      reason: "请点击下方系统图标选择对应安装包。",
    });
  });
})();
</script>`;

export function renderDownloadHtml(manifest) {
  const platformsHtml = (manifest.platforms || []).map(renderPlatformTileHtml).join("");
  const emptyMarker = manifest.has_downloads ? "" : `<span class="sr-only">该平台安装包暂未上传</span>`;

  const bodyHtml = `
  <main class="download-stage">
    <section class="detect-hero" id="detected-box" data-state="detecting">
      <div class="status-line">
        <span class="status-dot" aria-hidden="true"></span>
        <span id="detected-badge" aria-live="polite">正在识别系统…</span>
      </div>
      <h1 class="detect-title" id="detected-title">下载 AI Watcher</h1>
      <p class="detect-desc" id="detected-desc">内置本地服务与 Chrome 扩展。</p>
      <div class="detect-actions" id="detected-actions">
        <a class="btn-glass" href="#all-platforms">选择系统</a>
      </div>
      <div class="detect-meta" id="detected-meta" hidden></div>
      <p class="trial-note">在桌面端用项目组的邀请码注册，无需申请 API Key。<strong>测试期间积分免费。</strong></p>
      <noscript><p class="detect-desc">请启用 JavaScript 或在下方选择对应系统下载。</p></noscript>
    </section>

    <details class="release-guide" aria-label="首次使用">
      <summary class="release-guide-summary">
        <span class="release-guide-heading">
          <span class="release-guide-title">首次使用</span>
          <span class="release-guide-hint">macOS · Linux · Windows 常见提示处理</span>
        </span>
        <span class="release-guide-toggle" aria-hidden="true">
          <span class="release-guide-toggle-text"></span>
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4"/></svg>
        </span>
      </summary>
      <div class="release-guide-body">
        <div class="release-guide-grid">
          <div class="release-guide-item">
            <h3>macOS</h3>
            <ol>
              <li>先把「AI Watcher」拖入「应用程序」文件夹，再从「应用程序」中打开（不要在下载目录或 DMG 中直接运行）。</li>
              <li>若提示「无法验证开发者」，或 Apple Silicon 上提示「已损坏，无法打开」，在终端运行下面的命令后再打开：</li>
            </ol>
            <div class="release-guide-code-row">
              <code>xattr -dr com.apple.quarantine "/Applications/AI Watcher.app"</code>
              <button type="button" class="inline-copy" id="copy-xattr-btn">复制命令</button>
            </div>
          </div>
          <div class="release-guide-stack">
            <div class="release-guide-item">
              <h3>Linux</h3>
              <p>下载 AppImage 后赋予执行权限即可直接运行：</p>
              <div class="release-guide-code-row">
                <code>chmod +x AI-Watcher-*.AppImage</code>
                <button type="button" class="inline-copy" id="copy-chmod-btn">复制命令</button>
              </div>
            </div>
            <div class="release-guide-item">
              <h3>Windows</h3>
              <p>若出现 SmartScreen 提示，点击「更多信息」→「仍要运行」即可继续安装。</p>
            </div>
          </div>
        </div>
      </div>
    </details>

    <section class="platforms-section" id="all-platforms" aria-label="选择系统平台">
      <div class="platform-dock">
        ${platformsHtml}
      </div>
      <span class="dock-hint">点击系统图标选择格式与查看校验码</span>
      ${emptyMarker}
    </section>

    <aside class="guide-strip" aria-label="安装步骤">
      <ol class="guide-steps">
        <li><span class="guide-num">1</span><span>打开桌面端</span></li>
        <li class="guide-sep" aria-hidden="true">→</li>
        <li><span class="guide-num">2</span><span>注册或登录</span></li>
        <li class="guide-sep" aria-hidden="true">→</li>
        <li><span class="guide-num">3</span><span>进入 <code class="guide-code">chrome://extensions</code> 加载扩展</span></li>
      </ol>
      <div class="guide-utils">
        <button type="button" class="inline-copy" id="copy-ext-url">复制地址</button>
        <button type="button" class="inline-copy" id="open-install-guide" aria-haspopup="dialog" aria-controls="install-guide">安装图解</button>
      </div>
    </aside>

    <dialog class="glass-modal install-guide" id="install-guide" aria-labelledby="install-title">
      <div class="modal-inner">
        <div class="modal-head">
          <h2 class="modal-title" id="install-title">在 Chrome 中加载扩展</h2>
          <form method="dialog"><button class="modal-close" aria-label="关闭安装图解">×</button></form>
        </div>
        <ol class="install-steps">
          <li>
            <svg viewBox="0 0 190 100" aria-hidden="true">
              <rect x="10" y="12" width="170" height="76" rx="7" fill="#fff"/>
              <text x="82" y="35">开发者模式</text>
              <rect x="148" y="24" width="24" height="13" rx="6.5" fill="#2563eb"/>
              <circle cx="165" cy="30.5" r="5" fill="#fff"/>
              <rect x="18" y="49" width="142" height="27" rx="13.5" fill="#eff6ff" stroke="#2563eb"/>
              <text x="29" y="67" fill="#1749ac">加载已解压的扩展程序</text>
            </svg>
            <div><h3>1. 打开开发者模式</h3>
              <p>在 Chrome 地址栏打开 <code class="guide-code">chrome://extensions</code>，开启右上角的「开发者模式」。</p></div>
          </li>
          <li>
            <svg viewBox="0 0 190 100" aria-hidden="true">
              <rect x="10" y="12" width="170" height="76" rx="7" fill="#fff"/>
              <path d="M21 26h10l4 4h11v15H21z" fill="#f5b83c"/>
              <text x="54" y="41">扩展文件夹</text>
              <path d="M22 64h54" stroke="#b7c6df" stroke-width="5" stroke-linecap="round" stroke-dasharray="2 8"/>
              <rect x="94" y="51" width="74" height="26" rx="6" fill="#2563eb"/>
              <text x="107" y="68" fill="#fff">复制路径</text>
            </svg>
            <div><h3>2. 选择扩展文件夹</h3>
              <p>在桌面端「浏览器扩展」中点「在访达/资源管理器中显示」。回到 Chrome，将文件夹拖入窗口</p>
              <p class="modal-sub">或者可以复制扩展路径，在 Chrome 中点「加载已解压的扩展程序」，粘贴路径并选中该文件夹。</p></div>
          </li>
          <li>
            <svg viewBox="0 0 190 100" aria-hidden="true">
              <rect x="10" y="12" width="170" height="76" rx="7" fill="#fff"/>
              <text x="21" y="34" fill="#087aa6" font-weight="700">bilibili</text>
              <path d="M22 57h49m7 0h48" stroke="#dce6f6" stroke-width="26"/>
              <path d="M22 76h35m21 0h36" stroke="#c1d1e9" stroke-width="3"/>
              <circle cx="156" cy="63" r="19" fill="#2563eb" stroke="#dbeafe" stroke-width="4"/>
              <text x="156" y="68" text-anchor="middle" fill="#fff" font-size="15" font-weight="700">12</text>
            </svg>
            <div><h3>3. 找到蓝色悬浮球</h3>
              <p>保持桌面端运行，用刚才的 Chrome 打开或刷新 B 站。点击右侧悬浮球，查看「推荐观察」和「内容核验」。</p></div>
          </li>
        </ol>
      </div>
    </dialog>

    <dialog class="glass-modal" id="platform-modal" aria-labelledby="modal-title">
      <div class="modal-inner">
        <div class="modal-head">
          <div class="modal-title-group">
            <span class="modal-icon" id="modal-icon" aria-hidden="true"></span>
            <div>
              <h2 class="modal-title" id="modal-title">选择安装包</h2>
              <p class="modal-sub" id="modal-sub"></p>
            </div>
          </div>
          <button type="button" class="modal-close" id="modal-close-btn" aria-label="关闭弹窗">×</button>
        </div>
        <ul class="modal-files" id="modal-files"></ul>
        <div id="modal-extra"></div>
      </div>
    </dialog>
  </main>`;

  const extraScript = `<script type="application/json" id="release-manifest">${safeJsonForScript(manifest)}</script>\n${DOWNLOAD_CLIENT_SCRIPT}`;

  return renderLayout({
    title: "下载 — AI Watcher",
    description: "下载 AI Watcher 桌面端安装包，自动识别 macOS (Apple Silicon)、Windows (x64) 与 Linux (x64) 平台。",
    activePath: "/download",
    bodyHtml,
    extraScript,
  });
}

export function renderAboutHtml() {
  const bodyHtml = `
  <main class="about-stage">
    <section class="about-hero">
      <h1 class="about-title">把观看的主动权，交还给你</h1>
      <p class="about-lead">AI Watcher 是面向 B 站网页版的本地桌面端与 Chrome 扩展，帮你按需选片、看清推荐结构，并核对视频中的具体事实说法。</p>
    </section>

    <section class="about-bento" aria-label="核心功能">
      <article class="about-card">
        <div class="about-card-head">
          <span class="about-icon">${featureIconSvg("recommend")}</span>
          <h2>按需求推荐未看视频</h2>
        </div>
        <p>写下此刻想看的内容，从观察窗口内已出现但尚未点开的视频中按需筛出候选并说明理由，候选不足时如实说明。</p>
      </article>

      <article class="about-card">
        <div class="about-card-head">
          <span class="about-icon">${featureIconSvg("observe")}</span>
          <h2>推荐与浏览观察</h2>
        </div>
        <p>对照已记录的推荐曝光、主动行为与用户目标，呈现可观察的内容分布，每条结论都保留时间窗口、样本量与依据。</p>
      </article>

      <article class="about-card">
        <div class="about-card-head">
          <span class="about-icon">${featureIconSvg("verify")}</span>
          <h2>视频页事实核验</h2>
        </div>
        <p>针对视频中的具体事实说法检索公开资料，对照来源立场与逐字引文；默认安静，只在证据充分时触发提醒。</p>
      </article>

      <article class="about-card">
        <div class="about-card-head">
          <span class="about-icon">${featureIconSvg("perspective")}</span>
          <h2>事件与视角</h2>
        </div>
        <p>在视频页按需补充当前片段未提及的事件背景与有出处的公开观点，提供多角度参考，帮助你独立判断。</p>
      </article>
    </section>

    <section class="about-dark-glass" aria-labelledby="principles-heading">
      <div>
        <h2 id="principles-heading">克制的设计边界</h2>
        <ul class="principle-list">
          <li><strong>辅助判断，不代替操作</strong>：不执行点赞、关注或屏蔽，不做心理诊断，不推断平台画像。</li>
          <li><strong>默认安静，证据优先</strong>：样本或公开资料不足时明确提示暂无法判断，不补编结论。</li>
          <li><strong>记录留在本地</strong>：浏览与观察数据存于本机数据库，仅读取页面已渲染文字与已显示字幕。</li>
          <li><strong>自由切换模式</strong>：支持远程账号开箱即用，也可随时切换自有 API Key 或离线模式。</li>
        </ul>
      </div>
      <div class="about-dark-cta">
        <a class="btn-light" href="/download">前往下载 →</a>
      </div>
    </section>
  </main>`;

  return renderLayout({
    title: "关于 — AI Watcher",
    description: "了解 AI Watcher 的核心功能：面向 B 站网页版的按需推荐、浏览观察、事实核验与事件与视角补充。",
    activePath: "/about",
    bodyHtml,
  });
}
