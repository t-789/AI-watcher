const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="16" fill="#2550AA"/><circle cx="32" cy="32" r="18" fill="none" stroke="#E9F1FF" stroke-width="5.5"/><circle cx="32" cy="32" r="7.5" fill="#FFFFFF"/></svg>`;
const FAVICON_DATA_URI = `data:image/svg+xml,${encodeURIComponent(FAVICON_SVG)}`;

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

function formatBytes(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function brandLogoSvg(size = 28) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 64 64" fill="none" aria-hidden="true">
    <rect width="64" height="64" rx="16" fill="#2550AA"/>
    <circle cx="32" cy="32" r="18" stroke="#E9F1FF" stroke-width="5.5"/>
    <circle cx="32" cy="32" r="7.5" fill="#FFFFFF"/>
  </svg>`;
}

function platformIconSvg(os) {
  if (os === "macos") {
    return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M2 20h20"/></svg>`;
  }
  if (os === "windows") {
    return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="1"/><rect x="13" y="3" width="8" height="8" rx="1"/><rect x="3" y="13" width="8" height="8" rx="1"/><rect x="13" y="13" width="8" height="8" rx="1"/></svg>`;
  }
  return `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3"/><path d="M13 15h4"/></svg>`;
}

const SHARED_STYLES = `
:root {
  color-scheme: light;
  --bg: #F8FBFF;
  --bg-subtle: #F2F6FC;
  --surface: #FFFFFF;
  --tint: #EEF5FF;
  --tint-strong: #E2EEFF;
  --ink: #0F1A2E;
  --ink-body: #1E2C43;
  --ink-muted: #52647C;
  --blue: #2550AA;
  --blue-hover: #1B3E88;
  --blue-soft: rgba(37, 80, 170, 0.10);
  --line: rgba(23, 33, 54, 0.10);
  --line-strong: rgba(37, 80, 170, 0.22);
  --ok: #1F7A4D;
  --ok-bg: #E7F6EE;
  --warn: #8A5300;
  --warn-bg: #FEF4E4;
  --warn-line: rgba(138, 83, 0, 0.22);
  --radius-sm: 8px;
  --radius: 14px;
  --radius-lg: 20px;
  --shadow-sm: 0 2px 10px rgba(15, 26, 46, 0.04);
  --shadow-md: 0 12px 32px rgba(37, 80, 170, 0.08);
  --shadow-btn: 0 8px 22px rgba(37, 80, 170, 0.24);
  --font-sans: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", "Segoe UI", sans-serif;
  --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

* { box-sizing: border-box; }

[hidden] { display: none !important; }

html, body {
  margin: 0;
  padding: 0;
  min-height: 100%;
  background: var(--bg);
  color: var(--ink-body);
  font-family: var(--font-sans);
  font-size: 15px;
  line-height: 1.65;
  -webkit-font-smoothing: antialiased;
  text-rendering: optimizeLegibility;
}

a {
  color: var(--blue);
  text-decoration: none;
}

a:focus-visible,
button:focus-visible,
summary:focus-visible {
  outline: 2.5px solid var(--blue);
  outline-offset: 3px;
  border-radius: 6px;
}

.site-bg {
  position: fixed;
  inset: 0;
  z-index: -1;
  pointer-events: none;
  background:
    radial-gradient(62% 48% at 50% -6%, rgba(37, 80, 170, 0.11) 0%, rgba(228, 239, 255, 0.42) 45%, rgba(248, 251, 255, 0) 100%),
    linear-gradient(180deg, #F4F8FF 0%, #FAFCFF 42%, #F8FBFF 100%);
}

.topbar {
  position: sticky;
  top: 0;
  z-index: 20;
  height: 64px;
  background: rgba(248, 251, 255, 0.82);
  backdrop-filter: blur(14px);
  -webkit-backdrop-filter: blur(14px);
  border-bottom: 1px solid var(--line);
}

.topbar-inner {
  max-width: 1080px;
  height: 100%;
  margin: 0 auto;
  padding: 0 24px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.brand {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  color: var(--ink);
  font-weight: 700;
  font-size: 16px;
  letter-spacing: -0.01em;
}

.brand:hover {
  color: var(--blue);
}

.nav-links {
  display: flex;
  align-items: center;
  gap: 6px;
}

.nav-link {
  display: inline-flex;
  align-items: center;
  padding: 7px 14px;
  border-radius: 999px;
  font-size: 14px;
  font-weight: 500;
  color: var(--ink-muted);
  transition: color 0.16s ease, background-color 0.16s ease;
}

.nav-link:hover {
  color: var(--ink);
  background: rgba(37, 80, 170, 0.06);
}

.nav-link[aria-current="page"] {
  color: var(--blue);
  background: var(--tint);
  font-weight: 600;
}

.container {
  max-width: 1080px;
  margin: 0 auto;
  padding: 0 24px;
}

.container-narrow {
  max-width: 860px;
  margin: 0 auto;
  padding: 0 24px;
}

/* 按钮 */
.btn-primary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 13px 28px;
  border-radius: 999px;
  border: 1px solid transparent;
  background: linear-gradient(180deg, #2D5EC0 0%, #2550AA 100%);
  color: #FFFFFF;
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.01em;
  box-shadow: var(--shadow-btn);
  cursor: pointer;
  transition: transform 0.16s ease, box-shadow 0.16s ease, background 0.16s ease;
}

.btn-primary:hover {
  background: linear-gradient(180deg, #2653AF 0%, #1B3E88 100%);
  transform: translateY(-1px);
  box-shadow: 0 12px 26px rgba(37, 80, 170, 0.30);
}

.btn-primary:active {
  transform: translateY(0);
}

.btn-secondary {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 10px 18px;
  border-radius: 999px;
  border: 1px solid var(--line-strong);
  background: var(--surface);
  color: var(--blue);
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.16s ease, border-color 0.16s ease, transform 0.16s ease;
}

.btn-secondary:hover {
  background: var(--tint);
  border-color: var(--blue);
}

.btn-disabled {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 11px 22px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: var(--bg-subtle);
  color: var(--ink-muted);
  font-size: 14px;
  font-weight: 500;
  cursor: not-allowed;
}

/* 首页 Hero */
.hero-page {
  min-height: calc(100svh - 64px);
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  position: relative;
  overflow: hidden;
}

.hero-rings {
  position: absolute;
  left: 50%;
  top: 44%;
  width: min(760px, 128vw);
  height: min(760px, 128vw);
  transform: translate(-50%, -50%);
  pointer-events: none;
  z-index: 0;
  opacity: 0.65;
}

.hero-center {
  position: relative;
  z-index: 1;
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 56px 24px 36px;
}

.hero-badge {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  padding: 6px 14px 6px 10px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.86);
  border: 1px solid rgba(37, 80, 170, 0.16);
  color: var(--blue);
  font-size: 13px;
  font-weight: 600;
  box-shadow: var(--shadow-sm);
  margin-bottom: 28px;
}

.hero-badge-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: var(--blue);
  box-shadow: 0 0 0 3px rgba(37, 80, 170, 0.18);
}

.hero-title {
  margin: 0;
  max-width: 780px;
  color: var(--ink);
  font-size: clamp(32px, 5.2vw, 54px);
  font-weight: 750;
  line-height: 1.24;
  letter-spacing: -0.025em;
  text-wrap: balance;
}

.hero-title-accent {
  color: var(--blue);
}

.hero-sub {
  margin: 20px 0 0;
  max-width: 640px;
  font-size: clamp(15px, 1.8vw, 17px);
  color: var(--ink-muted);
  font-weight: 400;
  text-wrap: balance;
}

.hero-action {
  margin-top: 52px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 14px;
}

.hero-cta {
  padding: 15px 36px;
  font-size: 16px;
}

.hero-cta-arrow {
  display: inline-block;
  transition: transform 0.18s ease;
}

.hero-cta:hover .hero-cta-arrow {
  transform: translateX(3px);
}

.hero-platforms-hint {
  font-size: 13px;
  color: var(--ink-muted);
}

/* 通用页面标题与卡片 */
.page-main {
  padding: 44px 0 72px;
}

.page-header {
  margin-bottom: 28px;
}

.page-kicker {
  display: inline-block;
  font-size: 13px;
  font-weight: 600;
  color: var(--blue);
  letter-spacing: 0.04em;
  text-transform: uppercase;
  margin-bottom: 8px;
}

.page-title-row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px 12px;
}

.page-title {
  margin: 0;
  font-size: clamp(26px, 3.4vw, 34px);
  font-weight: 750;
  color: var(--ink);
  letter-spacing: -0.02em;
  line-height: 1.25;
}

.page-desc {
  margin: 10px 0 0;
  color: var(--ink-muted);
  font-size: 15.5px;
  max-width: 720px;
  text-wrap: pretty;
}

.version-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 11px;
  border-radius: 999px;
  background: var(--tint);
  border: 1px solid var(--line-strong);
  color: var(--blue);
  font-size: 13px;
  font-weight: 600;
}

/* 下载页：自动识别推荐区 */
.detect-card {
  position: relative;
  overflow: hidden;
  background: var(--surface);
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-lg);
  padding: 28px 30px;
  box-shadow: var(--shadow-md);
  margin-bottom: 36px;
}

.detect-card::before {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  top: 0;
  height: 3px;
  background: linear-gradient(90deg, #2550AA 0%, #4A7CE0 100%);
}

.detect-card[data-state="unsupported"] {
  border-color: var(--warn-line);
  box-shadow: var(--shadow-sm);
}

.detect-card[data-state="unsupported"]::before {
  background: var(--warn);
}

.detect-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 14px;
}

.status-badge {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 4px 12px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 600;
  background: var(--tint);
  color: var(--blue);
}

.status-badge[data-tone="ok"] {
  background: var(--ok-bg);
  color: var(--ok);
}

.status-badge[data-tone="warn"] {
  background: var(--warn-bg);
  color: var(--warn);
}

.detect-body {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 20px;
}

.detect-info h2 {
  margin: 0 0 6px;
  font-size: 22px;
  font-weight: 700;
  color: var(--ink);
}

.detect-info p {
  margin: 0;
  color: var(--ink-muted);
  font-size: 14.5px;
  max-width: 560px;
}

.detect-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.detect-meta {
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
  font-size: 13px;
  color: var(--ink-muted);
  display: flex;
  flex-wrap: wrap;
  gap: 8px 18px;
}

.detect-meta code {
  font-family: var(--font-mono);
  font-size: 12.5px;
  color: var(--ink-body);
}

/* 下载页：全部系统列表 */
.section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0 0 18px;
}

.section-title {
  margin: 0;
  font-size: 19px;
  font-weight: 700;
  color: var(--ink);
}

.section-note {
  font-size: 13.5px;
  color: var(--ink-muted);
}

.platform-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 18px;
  margin-bottom: 36px;
}

.platform-card {
  min-width: 0;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 22px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  box-shadow: var(--shadow-sm);
  transition: border-color 0.16s ease, box-shadow 0.16s ease;
}

.platform-card[data-current="true"] {
  border-color: var(--blue);
  box-shadow: 0 8px 24px rgba(37, 80, 170, 0.10);
}

.platform-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.platform-id {
  display: flex;
  align-items: center;
  gap: 11px;
}

.platform-icon {
  width: 40px;
  height: 40px;
  border-radius: 10px;
  background: var(--tint);
  color: var(--blue);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.platform-name {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  color: var(--ink);
  line-height: 1.3;
}

.platform-arch {
  font-size: 13px;
  color: var(--ink-muted);
}

.current-chip {
  display: inline-flex;
  align-items: center;
  padding: 2px 9px;
  border-radius: 999px;
  background: var(--tint-strong);
  color: var(--blue);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.platform-req {
  margin: 0;
  font-size: 13px;
  color: var(--ink-muted);
}

.file-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  flex: 1;
}

.file-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  border: 1px solid rgba(23, 33, 54, 0.06);
}

.file-meta {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.file-label {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.file-sub {
  font-size: 12px;
  color: var(--ink-muted);
  font-family: var(--font-mono);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.file-dl {
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  padding: 6px 13px;
  border-radius: 999px;
  font-size: 13px;
  font-weight: 600;
  background: var(--blue);
  color: #FFFFFF;
  transition: background-color 0.15s ease;
}

.file-dl:hover {
  background: var(--blue-hover);
}

.file-dl.secondary {
  background: var(--surface);
  color: var(--blue);
  border: 1px solid var(--line-strong);
}

.file-dl.secondary:hover {
  background: var(--tint);
}

.empty-platform {
  padding: 16px 12px;
  border-radius: var(--radius-sm);
  background: var(--bg-subtle);
  color: var(--ink-muted);
  font-size: 13.5px;
  text-align: center;
}

/* 指引区 */
.guide-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 16px;
  margin-bottom: 20px;
}

.guide-step {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 18px 20px;
}

.step-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 999px;
  background: var(--tint);
  color: var(--blue);
  font-size: 13px;
  font-weight: 700;
  margin-bottom: 10px;
}

.guide-step h3 {
  margin: 0 0 6px;
  font-size: 15.5px;
  color: var(--ink);
}

.guide-step p {
  margin: 0;
  font-size: 13.5px;
  color: var(--ink-muted);
}

.tips-details {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 16px 20px;
}

.tips-details summary {
  cursor: pointer;
  font-weight: 600;
  font-size: 14.5px;
  color: var(--ink);
  list-style: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.tips-details summary::-webkit-details-marker { display: none; }

.tips-details summary::after {
  content: "展开";
  font-size: 13px;
  font-weight: 500;
  color: var(--blue);
}

.tips-details[open] summary::after {
  content: "收起";
}

.tips-body {
  margin-top: 14px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
  font-size: 13.5px;
  color: var(--ink-muted);
  display: grid;
  gap: 10px;
}

.tips-body code {
  font-family: var(--font-mono);
  font-size: 12.5px;
  background: var(--bg-subtle);
  color: var(--ink);
  padding: 2px 6px;
  border-radius: 5px;
}

/* About 页 */
.feature-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18px;
  margin: 28px 0 36px;
}

.feature-card {
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 24px;
  box-shadow: var(--shadow-sm);
}

.feature-tag {
  display: inline-block;
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--tint);
  color: var(--blue);
  font-size: 12.5px;
  font-weight: 600;
  margin-bottom: 12px;
}

.feature-card h2 {
  margin: 0 0 8px;
  font-size: 18px;
  font-weight: 700;
  color: var(--ink);
}

.feature-card p {
  margin: 0;
  font-size: 14.5px;
  color: var(--ink-muted);
}

.principle-box {
  position: relative;
  overflow: hidden;
  background: var(--surface);
  border: 1px solid var(--line);
  border-radius: var(--radius);
  padding: 24px 26px 24px 32px;
  margin-bottom: 32px;
}

.principle-box::before {
  content: "";
  position: absolute;
  left: 12px;
  top: 20px;
  bottom: 20px;
  width: 3px;
  border-radius: 999px;
  background: var(--blue);
}

.principle-box h2 {
  margin: 0 0 14px;
  font-size: 18px;
  color: var(--ink);
}

.principle-list {
  margin: 0;
  padding-left: 18px;
  display: grid;
  gap: 10px;
  color: var(--ink-body);
  font-size: 14.5px;
}

.principle-list strong {
  color: var(--ink);
}

.about-cta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 16px;
  padding: 22px 26px;
  border-radius: var(--radius);
  background: var(--tint);
  border: 1px solid var(--line-strong);
}

.about-cta h3 {
  margin: 0 0 4px;
  font-size: 17px;
  color: var(--ink);
}

.about-cta p {
  margin: 0;
  font-size: 14px;
  color: var(--ink-muted);
}

/* 页脚 */
.site-footer {
  position: relative;
  z-index: 1;
  border-top: 1px solid var(--line);
  padding: 20px 24px;
  text-align: center;
  font-size: 13px;
  color: var(--ink-muted);
}

@media (max-width: 900px) {
  .platform-grid,
  .guide-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

@media (max-width: 680px) {
  .topbar-inner { padding: 0 16px; }
  .container, .container-narrow { padding: 0 16px; }
  .feature-grid { grid-template-columns: minmax(0, 1fr); }
  .detect-card { padding: 22px 18px; }
  .hero-center { padding: 40px 18px 28px; }
  .hero-action { margin-top: 40px; }
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    transition: none !important;
    animation: none !important;
  }
}
`;

function renderLayout({ title, description, activePath, bodyHtml, extraScript = "", fullHero = false }) {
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
  <style>${SHARED_STYLES}</style>
</head>
<body>
  <div class="site-bg" aria-hidden="true"></div>
  <header class="topbar">
    <div class="topbar-inner">
      <a class="brand" href="/"${activePath === "/" ? ' aria-current="page"' : ""}>
        ${brandLogoSvg(28)}
        <span>AI Watcher</span>
      </a>
      <nav class="nav-links" aria-label="主导航">
        <a class="nav-link" href="/download"${isDownload ? ' aria-current="page"' : ""}>Download</a>
        <a class="nav-link" href="/about"${isAbout ? ' aria-current="page"' : ""}>About Us</a>
      </nav>
    </div>
  </header>
  ${bodyHtml}
  ${fullHero ? "" : `<footer class="site-footer">AI Watcher · 面向 B 站网页版的桌面端与 Chrome 扩展</footer>`}
  ${extraScript}
</body>
</html>`;
}

export function renderHomeHtml() {
  const bodyHtml = `
  <main class="hero-page">
    <svg class="hero-rings" viewBox="0 0 800 800" fill="none" aria-hidden="true">
      <circle cx="400" cy="400" r="145" stroke="rgba(37,80,170,0.09)" stroke-width="1.2"/>
      <circle cx="400" cy="400" r="245" stroke="rgba(37,80,170,0.065)" stroke-width="1.2"/>
      <circle cx="400" cy="400" r="355" stroke="rgba(37,80,170,0.045)" stroke-width="1.2"/>
    </svg>
    <section class="hero-center">
      <div class="hero-badge">
        <span class="hero-badge-dot" aria-hidden="true"></span>
        <span>B 站网页版桌面端与扩展</span>
      </div>
      <h1 class="hero-title">按你的想法刷 B 站，<br><span class="hero-title-accent">看得明白、选得清醒</span></h1>
      <p class="hero-sub">写下想看的内容，按需推荐未看视频，并在视频页核对具体事实说法。</p>
      <div class="hero-action">
        <a class="btn-primary hero-cta" href="/download">
          <span>下载 AI Watcher</span>
          <span class="hero-cta-arrow" aria-hidden="true">→</span>
        </a>
        <span class="hero-platforms-hint">支持 macOS (Apple Silicon) · Windows (64-bit) · Linux (x64)</span>
      </div>
    </section>
    <footer class="site-footer">AI Watcher · 本地托管服务 + Chrome 扩展，记录存于本机</footer>
  </main>`;

  return renderLayout({
    title: "AI Watcher — 按你的想法刷 B 站",
    description: "AI Watcher 是面向 B 站网页版的桌面端与 Chrome 扩展，根据你的需求推荐未看视频、观察浏览记录并核对视频中的具体事实说法。",
    activePath: "/",
    bodyHtml,
    fullHero: true,
  });
}

function renderPlatformCardHtml(platform) {
  const fileItems = platform.files.length > 0
    ? `<ul class="file-list">
        ${platform.files.map((file) => {
          const sizeText = formatBytes(file.size_bytes);
          const subText = [file.filename, sizeText].filter(Boolean).join(" · ");
          const cls = file.primary ? "file-dl" : "file-dl secondary";
          return `<li class="file-item">
            <div class="file-meta">
              <span class="file-label" title="${escapeHtml(file.label)}">${escapeHtml(file.label)}</span>
              <span class="file-sub" title="${escapeHtml(subText)}">${escapeHtml(subText)}</span>
            </div>
            <a class="${cls}" href="${escapeHtml(file.url)}" download="${escapeHtml(file.filename)}">下载</a>
          </li>`;
        }).join("")}
      </ul>`
    : `<div class="empty-platform">该平台安装包暂未上传</div>`;

  return `<article class="platform-card" data-platform-id="${escapeHtml(platform.id)}" data-current="false">
    <div class="platform-head">
      <div class="platform-id">
        <span class="platform-icon">${platformIconSvg(platform.os)}</span>
        <div>
          <h3 class="platform-name">${escapeHtml(platform.name)}</h3>
          <div class="platform-arch">${escapeHtml(platform.archLabel)}</div>
        </div>
      </div>
      <span class="current-chip" hidden>当前系统</span>
    </div>
    <p class="platform-req">${escapeHtml(platform.requirement)}</p>
    ${fileItems}
  </article>`;
}

const DOWNLOAD_CLIENT_SCRIPT = `<script>
(function () {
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
        reason: "AI Watcher 桌面端目前面向电脑与桌面 Chrome 浏览器，暂不支持手机或平板系统。",
      };
    }

    var pLow = (highPlatform || platform).toLowerCase();

    // Windows
    if (pLow.indexOf("win") !== -1 || /Windows/i.test(ua)) {
      if (arch === "arm" || /ARM64|Windows.*ARM/i.test(ua)) {
        return {
          supported: false,
          platformId: "",
          osLabel: "Windows (ARM64)",
          reason: "当前安装包仅支持 Windows 64 位 (x64)，暂不支持 Windows ARM64 设备。",
        };
      }
      var isWin64 = bitness === "64" || arch === "x86" && bitness !== "32" || /WOW64|Win64|x64|x86_64|amd64/i.test(ua);
      if (bitness === "32" || (!isWin64 && /Win32/i.test(platform) && !/WOW64|Win64|x64/i.test(ua))) {
        return {
          supported: false,
          platformId: "",
          osLabel: "Windows (32-bit)",
          reason: "当前安装包仅支持 Windows 64 位 (x64)，暂不支持 32 位系统。",
        };
      }
      return {
        supported: true,
        platformId: "win32-x64",
        osLabel: "Windows (64-bit)",
        note: "已为你匹配 Windows 64 位安装程序，下方也可选择便携压缩包。",
      };
    }

    // macOS
    if (pLow.indexOf("mac") !== -1 || /Macintosh|Mac OS X/i.test(ua)) {
      if (arch === "arm") {
        return {
          supported: true,
          platformId: "darwin-arm64",
          osLabel: "macOS (Apple Silicon)",
          note: "已为你匹配 Apple Silicon 芯片版本。",
        };
      }
      if (arch === "x86") {
        return {
          supported: false,
          platformId: "",
          osLabel: "macOS (Intel)",
          reason: "当前预编译安装包仅支持 Apple Silicon (M 系列芯片) Mac，暂不支持 Intel 芯片。",
        };
      }
      var renderer = probeWebglRenderer();
      if (/Intel/i.test(renderer) && !/Apple/i.test(renderer)) {
        return {
          supported: false,
          platformId: "",
          osLabel: "macOS (Intel)",
          reason: "当前预编译安装包仅支持 Apple Silicon (M 系列芯片) Mac，暂不支持 Intel 芯片。",
        };
      }
      if (/Apple\s*M\d|Apple GPU/i.test(renderer)) {
        return {
          supported: true,
          platformId: "darwin-arm64",
          osLabel: "macOS (Apple Silicon)",
          note: "已为你匹配 Apple Silicon 芯片版本。",
        };
      }
      return {
        supported: true,
        platformId: "darwin-arm64",
        osLabel: "macOS (Apple Silicon)",
        note: "检测到 macOS。当前安装包仅适用于 Apple Silicon (M 系列芯片)，若使用 Intel Mac 暂不支持。",
      };
    }

    // Linux
    if (pLow.indexOf("linux") !== -1 || /Linux|X11/i.test(ua)) {
      if (arch === "arm" || /aarch64|arm64|armv7|armv8/i.test(ua + " " + platform)) {
        return {
          supported: false,
          platformId: "",
          osLabel: "Linux (ARM)",
          reason: "当前安装包仅支持 Linux x64 (x86_64) 架构，暂不支持 ARM 设备。",
        };
      }
      if (bitness === "32" || (/i[3-6]86/i.test(platform) && !/x86_64|amd64/i.test(ua + " " + platform))) {
        return {
          supported: false,
          platformId: "",
          osLabel: "Linux (32-bit)",
          reason: "当前安装包仅支持 Linux 64 位 (x64)，暂不支持 32 位系统。",
        };
      }
      return {
        supported: true,
        platformId: "linux-x64",
        osLabel: "Linux (x64)",
        note: "已为你匹配 Linux x64 版本，支持 AppImage 免安装与 DEB 包。",
      };
    }

    return {
      supported: false,
      platformId: "",
      osLabel: "当前系统",
      reason: "未能识别你的操作系统或当前平台不在支持列表中，请在下方查看全部支持的桌面系统。",
    };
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
      jump.className = "btn-secondary";
      jump.href = "#all-platforms";
      jump.textContent = "查看全部支持系统";
      actions.appendChild(jump);
      return;
    }

    var platforms = Array.isArray(manifest.platforms) ? manifest.platforms : [];
    var matched = null;
    for (var j = 0; j < platforms.length; j += 1) {
      if (platforms[j] && platforms[j].id === result.platformId) {
        matched = platforms[j];
        break;
      }
    }

    box.setAttribute("data-state", "supported");
    badge.setAttribute("data-tone", "ok");
    badge.textContent = "已自动识别你的系统";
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
    var sizeSuffix = primaryFile.size_bytes ? " (" + formatBytes(primaryFile.size_bytes) + ")" : "";
    primaryBtn.textContent = "下载 " + primaryFile.label + sizeSuffix;
    actions.appendChild(primaryBtn);

    for (var k = 1; k < matched.files.length; k += 1) {
      var extraFile = matched.files[k];
      var secBtn = document.createElement("a");
      secBtn.className = "btn-secondary";
      secBtn.href = extraFile.url;
      secBtn.setAttribute("download", extraFile.filename);
      secBtn.textContent = extraFile.label;
      actions.appendChild(secBtn);
    }

    var fileMeta = document.createElement("span");
    var fileLabel = document.createElement("code");
    fileLabel.textContent = primaryFile.filename;
    fileMeta.textContent = "文件名：";
    fileMeta.appendChild(fileLabel);
    meta.appendChild(fileMeta);

    if (matched.version) {
      var verSpan = document.createElement("span");
      verSpan.textContent = "版本：v" + matched.version;
      meta.appendChild(verSpan);
    }
    if (primaryFile.sha256) {
      var hashSpan = document.createElement("span");
      var hashCode = document.createElement("code");
      hashCode.textContent = primaryFile.sha256.slice(0, 16) + "…";
      hashSpan.textContent = "SHA-256：";
      hashSpan.appendChild(hashCode);
      meta.appendChild(hashSpan);
    }
    meta.hidden = false;
  }

  var manifest = readManifest();
  detectSystem(typeof navigator !== "undefined" ? navigator : {}).then(function (result) {
    renderDetected(manifest, result);
  });
})();
</script>`;

export function renderDownloadHtml(manifest) {
  const versionBadge = manifest.version
    ? `<span class="version-pill">v${escapeHtml(manifest.version)}${manifest.released_at ? ` · ${escapeHtml(manifest.released_at)}` : ""}</span>`
    : "";

  const platformsHtml = (manifest.platforms || []).map(renderPlatformCardHtml).join("");

  const bodyHtml = `
  <main class="page-main">
    <div class="container">
      <div class="page-header">
        <span class="page-kicker">Download</span>
        <div class="page-title-row">
          <h1 class="page-title">下载 AI Watcher 桌面端</h1>
          ${versionBadge}
        </div>
        <p class="page-desc">桌面端内置本地服务与 Chrome 扩展，安装后可登录远程账号或使用自有 API Key。</p>
      </div>

      <section class="detect-card" id="detected-box" data-state="detecting" aria-live="polite">
        <div class="detect-top">
          <span class="status-badge" id="detected-badge">正在识别当前系统…</span>
        </div>
        <div class="detect-body">
          <div class="detect-info">
            <h2 id="detected-title">自动匹配适用版本</h2>
            <p id="detected-desc">正在读取你的操作系统与芯片架构，也可以直接在下方选择对应平台下载。</p>
          </div>
          <div class="detect-actions" id="detected-actions">
            <a class="btn-secondary" href="#all-platforms">查看全部系统</a>
          </div>
        </div>
        <div class="detect-meta" id="detected-meta" hidden></div>
      </section>

      <section id="all-platforms" aria-labelledby="all-platforms-heading">
        <div class="section-head">
          <h2 class="section-title" id="all-platforms-heading">全部支持系统</h2>
          <span class="section-note">配合桌面版 Chrome 浏览器使用</span>
        </div>
        <div class="platform-grid">
          ${platformsHtml}
        </div>
      </section>

      <section aria-labelledby="install-guide-heading">
        <div class="section-head">
          <h2 class="section-title" id="install-guide-heading">三步开始使用</h2>
        </div>
        <div class="guide-grid">
          <div class="guide-step">
            <span class="step-num">1</span>
            <h3>安装并启动桌面端</h3>
            <p>下载对应系统的安装包并打开，桌面端会自动托管本地分析服务并常驻托盘。</p>
          </div>
          <div class="guide-step">
            <span class="step-num">2</span>
            <h3>登录账号或填写 Key</h3>
            <p>在桌面端使用邀请码注册登录，或随时切换为自定义 API Key（BYOK）与离线模式。</p>
          </div>
          <div class="guide-step">
            <span class="step-num">3</span>
            <h3>加载内置 Chrome 扩展</h3>
            <p>在桌面端点击「打开扩展安装目录」，在 Chrome 扩展管理页开启开发者模式并拖入即可。</p>
          </div>
        </div>

        <details class="tips-details">
          <summary>首次打开时遇到系统安全提示怎么办？</summary>
          <div class="tips-body">
            <div><strong>macOS</strong>：由于课程项目安装包未接入苹果开发者公证，若系统提示「无法验证开发者」或「已损坏」，请在终端执行 <code>xattr -dr com.apple.quarantine "/Applications/AI Watcher.app"</code>，或在「系统设置 → 隐私与安全性」中点击「仍要打开」。</div>
            <div><strong>Windows</strong>：若 Microsoft Defender SmartScreen 弹出保护提示，点击「更多信息」后再点击「仍要运行」即可继续安装。</div>
            <div><strong>Linux</strong>：下载 <code>.AppImage</code> 后执行 <code>chmod +x AI-Watcher-*.AppImage</code> 即可直接运行；Debian / Ubuntu 用户可使用 <code>.deb</code> 安装包。</div>
          </div>
        </details>
      </section>
    </div>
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
  <main class="page-main">
    <div class="container-narrow">
      <div class="page-header">
        <span class="page-kicker">About Us</span>
        <h1 class="page-title">关于 AI Watcher</h1>
        <p class="page-desc">AI Watcher 是一款面向 B 站网页版的 Chrome 扩展与本地桌面端工具。它围绕你写下的观看需求提供未看视频推荐，帮助你回顾推荐与浏览记录，并在视频页按需核对具体事实说法与补充背景资料。</p>
      </div>

      <section class="feature-grid" aria-label="核心功能">
        <article class="feature-card">
          <span class="feature-tag">核心功能 · 01</span>
          <h2>按需求推荐未看视频</h2>
          <p>写下此刻想看的内容，从观察窗口内已经出现、但尚未点开或播放的视频中筛出候选并说明推荐理由；候选不足时如实说明，不强行拼凑。</p>
        </article>

        <article class="feature-card">
          <span class="feature-tag">核心功能 · 02</span>
          <h2>推荐与浏览观察</h2>
          <p>对照已记录的推荐曝光、主动观看行为与你设定的目标，呈现可观察的内容分布与重复现象；所有结论保留时间窗口、样本量与统计依据。</p>
        </article>

        <article class="feature-card">
          <span class="feature-tag">核心功能 · 03</span>
          <h2>视频页事实核验</h2>
          <p>针对视频中出现的具体事实说法，检索公开资料并对照来源立场与逐字引文，区分支持、反驳与证据不足；默认安静，仅在证据充分时触发提醒。</p>
        </article>

        <article class="feature-card">
          <span class="feature-tag">核心功能 · 04</span>
          <h2>专业视角与事件补充</h2>
          <p>在视频页按需补充当前片段未提及的事件背景资料与有出处的公开观点，提供多角度参考，帮助你独立判断。</p>
        </article>
      </section>

      <section class="principle-box" aria-labelledby="principles-heading">
        <h2 id="principles-heading">设计边界与隐私说明</h2>
        <ul class="principle-list">
          <li><strong>辅助判断，不代替操作</strong>：不代替你在 B 站执行点赞、关注或屏蔽等账号写操作，也不对用户做心理诊断或推断平台内部画像。</li>
          <li><strong>默认安静，证据优先</strong>：样本或公开资料不足时明确说明「暂无法判断」，不补编结论。</li>
          <li><strong>记录留在本地</strong>：浏览与观察数据存储在你本机的桌面端数据库中；扩展仅读取 B 站网页已渲染文字与已显示的字幕句子。</li>
          <li><strong>自由切换服务模式</strong>：既可以通过远程登录服务开箱即用，也能随时切换自有 API Key（BYOK）或在离线模式下保留基础统计功能。</li>
        </ul>
      </section>

      <section class="about-cta">
        <div>
          <h3>准备开始使用？</h3>
          <p>下载对应系统的桌面端安装包，内置扩展可一键加载到 Chrome。</p>
        </div>
        <a class="btn-primary" href="/download">前往下载页 →</a>
      </section>
    </div>
  </main>`;

  return renderLayout({
    title: "About Us — AI Watcher",
    description: "了解 AI Watcher 的核心功能：面向 B 站网页版的按需推荐、浏览观察、事实核验与专业视角补充。",
    activePath: "/about",
    bodyHtml,
  });
}
