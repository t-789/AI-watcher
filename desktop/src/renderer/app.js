import { isRecentlySeen } from "./time-format.js";

const api = window.aiWatcherDesktop;

const TEXT_SIZE_LABELS = {
  standard: "标准",
  large: "大",
  largest: "特大",
};

const THEME_LABELS = {
  light: "浅色",
  dark: "深色",
  system: "适应系统",
};

const FONT_SCALE_MIN = 85;
const FONT_SCALE_MAX = 130;
const FONT_SCALE_DEFAULT = 100;
const ORB_SIZE_MIN = 40;
const ORB_SIZE_MAX = 80;
const ORB_SIZE_DEFAULT = 56;
const BROWSE_REMINDER_MAX = 240;
const BROWSE_REMINDER_PRESETS = [0, 20, 30, 45, 60];

const METRIC_GUIDE_ITEMS = [
  {
    name: "推荐曝光",
    meaning: "主画像统计在观察窗口内从首页顶部前 6 条推荐卡片中记录到的去重样本（搜索单列计数）；按需推荐候选会使用窗口内全部已记录且未点开的视频（含首页更多卡片与视频页相关推荐）。",
    read: "反映本地已积累的推荐样本量；样本越多，后续比例指标越稳定。",
    limit: "仅统计已渲染到页面的卡片，不代表你已经看过或注意到每一条；未打开 B 站或暂停采集时不计数。",
  },
  {
    name: "重复曝光率",
    meaning: "在同一观察窗口内，重复出现过的视频占全部推荐曝光的比例。",
    read: "比例越高，说明窗口内反复刷到同一批视频的情况越频繁。",
    limit: "受刷新频率和停留页面影响；窗口样本较少时容易波动。",
  },
  {
    name: "主题分散程度",
    meaning: "已记录推荐内容在 10 个固定主题上的归一化分布熵（0%–100%）。",
    read: "数值越低，说明推荐集中在少数主题；越高，说明覆盖的主题更分散。",
    limit: "仅基于本地分类命中的内容计算，未命中分类的视频不计入主题占比。",
  },
  {
    name: "单一来源占比",
    meaning: "出现次数最多的单个 UP 主在窗口内推荐曝光中所占的比例。",
    read: "用于观察是否存在个别来源频繁出现的情况。",
    limit: "样本量很小时（例如仅十余条曝光）单条记录即可显著拉高该比例。",
  },
  {
    name: "主题分布差异 D",
    meaning: "推荐曝光的主题分布 P 与你已点开/播放行为的主题分布 U 之间的总变差距离（0%–100%）。",
    read: "数值越大，说明平台呈现给你的主题构成与你近期实际点开的主题构成差异越明显。",
    limit: "至少需要 10 条正向行为样本才计算；仅描述两端分布差异，不推断平台意图或用户画像。",
  },
  {
    name: "播放时长中位数",
    meaning: "在观察窗口内，你实际播放视频时长的中位数，用来减少极短误点或挂机长视频的干扰。",
    read: "反映这段时间你通常在每个视频上停留的长度区间。",
    limit: "仅在记录到有效播放区间时统计；窗口内无播放记录时显示暂无。",
  },
];

const VERIFY_ASSESSMENT_GUIDE = [
  ["错误", "至少有两份独立可靠来源或明确一手原件直接反驳该具体说法。"],
  ["倾向错误", "现有可靠来源整体倾向反驳，但证据覆盖仍有限，建议结合来源进一步确认。"],
  ["来源矛盾", "不同可靠来源对该说法给出了相互冲突的结论或数据。"],
  ["倾向正确", "现有可靠来源整体倾向支持该说法，但未完全覆盖全部细节。"],
  ["正确", "有一手原件或多份独立可靠来源明确支持该具体说法。"],
  ["待补证", "未检索到足够权威的公开资料，或未开启来源检索，无法给出支持或反驳结论。"],
];

const MODE_LABELS = {
  relay: "远程账号服务",
  byok: "自定义 API Key",
  offline: "仅本地分析",
};

const USAGE_FEATURE_LABELS = {
  verify: "事实核验",
  label: "内容打标",
  perspectives: "事件与视角",
  narrative: "推荐观察",
  stream_analysis: "浏览分析",
  other: "其他",
};

const INTENT_MODES = [
  ["relax", "放松 / 消磨"],
  ["learn_event", "了解事件"],
  ["skill", "学技能"],
  ["exam", "考试准备"],
  ["cure", "戒断 / 收缩"],
];

const VERIFY_MODES = {
  light: { label: "轻度", desc: "仅在悬浮球显示数量，不自动弹出，减少打扰。" },
  standard: { label: "标准", desc: "发现明确有出入或来源矛盾时自动展开提醒。资料不足时会按需读取公开网页并核对相关段落。" },
  guardian: { label: "强护航", desc: "更早开始核验，按需查阅公开网页。使用大字号与白话提示，发现可疑说法及时展开。" },
};

const VERIFY_CLAIM_KINDS = [
  ["number", "数字"],
  ["time", "时间"],
  ["event", "事件"],
  ["causal", "因果"],
  ["quote", "引述"],
];

const DEFAULT_SEARCH_DAILY_BUDGET = 1000;
const MAX_SEARCH_DAILY_BUDGET = 100000;

const state = {
  app: null,
  page: "overview",
  connTab: "offline",
  authView: "login", // login | register
  notice: null, // { tone: "ok"|"warn"|"err"|"info", text: string }
  sectionNotices: {}, // { [sectionKey]: { tone, text } }，卡片内就近提示，10 秒后自动隐藏
  busy: false,
  byokEditingModelKey: false,
  byokEditingSearchKey: false,
  byokDraft: { baseUrl: "https://api.deepseek.com", model: "deepseek-flash", modelKey: "", searchKey: "", supplementKey: "", clearSupplementKey: false },
  byokTestResult: null,
  relayTestResult: null,
  authDraft: { username: "", password: "", confirmPassword: "", inviteCode: "" },
  showPassword: false,
  showModelKey: false,
  showSearchKey: false,
  portHelpOpen: false,
  logsOpen: false,
  logs: [],
  relayOverrideOpen: false,
  relayOverrideDraft: "",
  onboardingStep: 0, // 0=未显示, 1|2|3|4|5
  usage: null,
  usageDays: 7,
  usageLoading: false,
  usageError: "",
  budgetDraft: "",
  budgetError: "",
  budgetSaveState: "idle", // idle | saving | saved | error
  budgetSaveMessage: "",
  browseReminderDraft: "",
  asrMirrorOpen: false,
  asrMirrorDraft: "",
  asrChecking: false,
  asrManifestInfo: null,
  goalEditing: false,
  goalDraft: "",
  goalMode: "relax",
  byokPreviousMode: null,
  lastRelayQuotaRefreshAt: 0,
  lastUsageSignature: "",
  careParentUnlocked: false,
  careParentTab: "connection", // connection | extension | asr
};

const RELAY_QUOTA_THROTTLE_MS = 60_000;

const mount = document.getElementById("page-mount");
const navButtons = [...document.querySelectorAll(".nav-item")];
const sidebarVersion = document.getElementById("sidebar-version");
const sidebarTrayHint = document.getElementById("sidebar-tray-hint");
const footModeText = document.getElementById("foot-mode-text");
const footPortText = document.getElementById("foot-port-text");

const confirmBackdrop = document.getElementById("confirm-backdrop");
const confirmTitle = document.getElementById("confirm-title");
const confirmDesc = document.getElementById("confirm-desc");
const confirmCancel = document.getElementById("confirm-cancel");
const confirmOk = document.getElementById("confirm-ok");

const careModeBtn = document.getElementById("care-mode-btn");
const carePinBackdrop = document.getElementById("care-pin-backdrop");
const carePinTitle = document.getElementById("care-pin-title");
const carePinDesc = document.getElementById("care-pin-desc");
const carePinField = document.getElementById("care-pin-field");
const carePinLabel = document.getElementById("care-pin-label");
const carePinInput = document.getElementById("care-pin-input");
const carePinError = document.getElementById("care-pin-error");
const carePinCancel = document.getElementById("care-pin-cancel");
const carePinOk = document.getElementById("care-pin-ok");

const onboardingBackdrop = document.getElementById("onboarding-backdrop");
const obStepTag = document.getElementById("ob-step-tag");
const obBody = document.getElementById("ob-body");
const obSkip = document.getElementById("ob-skip");

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "text") node.textContent = String(v);
    else if (k === "className") node.className = v;
    else if (k === "hidden") node.hidden = true;
    else if (k.startsWith("on") && typeof v === "function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else node.setAttribute(k, String(v));
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child !== null && child !== undefined && child !== false) {
      node.append(typeof child === "string" ? document.createTextNode(child) : child);
    }
  }
  return node;
}

function fmtCredits(n) {
  return Number(n || 0).toFixed(1);
}

function fmtInt(n) {
  const num = Number(n || 0);
  return Number.isFinite(num) ? Math.trunc(num).toLocaleString("zh-CN") : "0";
}

function fmtCompactTokens(n) {
  const num = Number(n || 0);
  if (!Number.isFinite(num) || num <= 0) return "0";
  if (num >= 10_000) return `${(num / 10_000).toFixed(1)} 万`;
  return fmtInt(num);
}

function setProgressWidth(node, pct) {
  const safe = Math.max(0, Math.min(100, Number(pct) || 0));
  node.style.width = `${safe}%`;
  return node;
}

function fmtRelativeTime(iso) {
  if (!iso) return "尚未连接";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "已连接";
  const diff = Math.max(0, Date.now() - ts);
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return `${Math.floor(diff / 86_400_000)} 天前`;
}

function fmtUptime(startedAt) {
  if (!startedAt) return "";
  const mins = Math.max(0, Math.floor((Date.now() - startedAt) / 60_000));
  if (mins < 1) return "刚刚启动";
  if (mins < 60) return `已运行 ${mins} 分钟`;
  const hours = Math.floor(mins / 60);
  return `已运行 ${hours} 小时`;
}

const NOTICE_AUTO_HIDE_MS = 10_000;
let globalNoticeTimer = null;
const sectionNoticeTimers = new Map();

function setNotice(tone, text, { autoHideMs = NOTICE_AUTO_HIDE_MS } = {}) {
  clearTimeout(globalNoticeTimer);
  globalNoticeTimer = null;
  state.notice = text ? { tone, text } : null;
  if (state.notice && autoHideMs > 0) {
    globalNoticeTimer = setTimeout(() => {
      globalNoticeTimer = null;
      state.notice = null;
      document.querySelectorAll('[data-global-notice="1"]').forEach((n) => n.remove());
    }, autoHideMs);
  }
}

function renderNotice() {
  if (!state.notice) return null;
  return el("div", {
    className: `notice ${state.notice.tone}`,
    "data-global-notice": "1",
    role: "status",
    text: state.notice.text,
  });
}

function setSectionNotice(key, tone, text, { autoHideMs = NOTICE_AUTO_HIDE_MS } = {}) {
  const prevTimer = sectionNoticeTimers.get(key);
  if (prevTimer) {
    clearTimeout(prevTimer);
    sectionNoticeTimers.delete(key);
  }
  if (!text) {
    delete state.sectionNotices[key];
    return;
  }
  state.sectionNotices[key] = { tone, text };
  if (autoHideMs > 0) {
    const timer = setTimeout(() => {
      sectionNoticeTimers.delete(key);
      delete state.sectionNotices[key];
      document.querySelectorAll(`[data-section-notice="${key}"]`).forEach((n) => n.remove());
    }, autoHideMs);
    sectionNoticeTimers.set(key, timer);
  }
}

function clearAllSectionNotices() {
  for (const timer of sectionNoticeTimers.values()) clearTimeout(timer);
  sectionNoticeTimers.clear();
  state.sectionNotices = {};
}

function renderSectionNotice(key) {
  const n = state.sectionNotices?.[key];
  if (!n) return null;
  return el("div", {
    className: `notice ${n.tone} panel-notice`,
    "data-section-notice": key,
    role: "status",
    text: n.text,
  });
}

const systemDarkMq = typeof window !== "undefined" && window.matchMedia
  ? window.matchMedia("(prefers-color-scheme: dark)")
  : null;

function resolveTheme(themePref) {
  if (themePref === "dark") return "dark";
  if (themePref === "light") return "light";
  return systemDarkMq?.matches ? "dark" : "light";
}

if (systemDarkMq?.addEventListener) {
  systemDarkMq.addEventListener("change", () => {
    if (state.app) applyRootAttributes(state.app);
  });
}

function currentFontScale(appState = state.app) {
  const n = Number(appState?.config?.fontScale);
  if (Number.isInteger(n) && n >= FONT_SCALE_MIN && n <= FONT_SCALE_MAX) return n;
  const sz = appState?.config?.textSize;
  if (sz === "large") return 115;
  if (sz === "largest" || sz === "xlarge") return 130;
  return FONT_SCALE_DEFAULT;
}

function currentOrbSize(appState = state.app) {
  const n = Number(appState?.config?.orbSize);
  if (Number.isInteger(n) && n >= ORB_SIZE_MIN && n <= ORB_SIZE_MAX) return n;
  return ORB_SIZE_DEFAULT;
}

function currentBrowseReminder(appState = state.app) {
  const n = Number(appState?.config?.browseReminderMinutes);
  if (Number.isInteger(n) && n >= 0 && n <= BROWSE_REMINDER_MAX) return n;
  return 0;
}

function isCareMode(appState = state.app) {
  return appState?.config?.careMode?.enabled === true;
}

function hasCarePin(appState = state.app) {
  return appState?.config?.careMode?.hasPin === true;
}

function applyRootAttributes(appState) {
  if (!appState) return;
  const fontScale = currentFontScale(appState);
  const care = isCareMode(appState);
  document.documentElement.dataset.platform = appState.platform || "";
  document.documentElement.dataset.textSize = appState.config?.textSize || "standard";
  document.documentElement.dataset.resolvedTheme = resolveTheme(appState.config?.theme || "light");
  document.documentElement.dataset.careMode = care ? "true" : "false";
  document.documentElement.style.setProperty("--fs-scale", (fontScale / 100).toFixed(2));
  sidebarVersion.textContent = "v" + (appState.version || "0.1.0");
  sidebarTrayHint.textContent = appState.config?.closeToTray ? "关闭窗口后在托盘运行" : "关闭窗口时退出应用";
  const overviewBtn = navButtons.find((btn) => btn.dataset.nav === "overview");
  if (overviewBtn) overviewBtn.textContent = care ? "首页" : "概览";
  if (careModeBtn) {
    careModeBtn.textContent = care ? "退出老幼关怀版" : "进入老幼关怀版";
    careModeBtn.classList.toggle("is-active", care);
  }
  if (care && !["overview", "care-display", "care-parent"].includes(state.page)) {
    state.page = "overview";
    navButtons.forEach((btn) => {
      btn.setAttribute("aria-current", btn.dataset.nav === "overview" ? "page" : "false");
    });
  } else if (!care && ["care-display", "care-parent"].includes(state.page)) {
    state.page = "overview";
    state.careParentUnlocked = false;
    navButtons.forEach((btn) => {
      btn.setAttribute("aria-current", btn.dataset.nav === "overview" ? "page" : "false");
    });
  }
  const mode = appState.config?.mode || "offline";
  const userSuffix = mode === "relay" && appState.config?.relay?.loggedIn
    ? " · " + appState.config.relay.username
    : "";
  footModeText.textContent = (MODE_LABELS[mode] || "仅本地分析") + userSuffix;
  footPortText.textContent = `127.0.0.1:${appState.serverHost?.port || 3789}`;
}

function deriveOverviewConclusion(appState) {
  const host = appState.serverHost || {};
  const cfg = appState.config || {};
  const st = appState.serverStatus;
  const quota = appState.quota;

  if (host.state === "starting") {
    return { tone: "", headline: "正在启动本地服务…", actionLabel: "", action: null };
  }
  if (host.state === "port_in_use") {
    return {
      tone: "err",
      headline: "3789 端口已被其他程序占用，本地服务未启动",
      actionLabel: state.portHelpOpen ? "收起处理方法" : "查看处理方法",
      action: () => {
        state.portHelpOpen = !state.portHelpOpen;
        render();
      },
    };
  }
  if (host.state !== "running") {
    return {
      tone: "err",
      headline: "本地服务已停止",
      actionLabel: "重启本地服务",
      action: () => void runAction("重启本地服务", () => api.restartLocalServer()),
    };
  }
  if (cfg.mode === "offline") {
    return {
      tone: "",
      headline: "尚未连接 AI 服务，目前只使用本地分析",
      actionLabel: "设置连接",
      action: () => {
        if (cfg.relay?.effectiveUrl) state.connTab = "relay";
        switchPage("connection");
      },
    };
  }
  if (cfg.mode === "relay" && !cfg.relay?.loggedIn) {
    return {
      tone: "warn",
      headline: "远程账号已退出登录，AI 功能暂停",
      actionLabel: "去登录",
      action: () => {
        state.connTab = "relay";
        state.authView = "login";
        switchPage("connection");
      },
    };
  }
  if (cfg.mode === "relay" && quota && Number(quota.remaining_today) <= 0) {
    return {
      tone: "warn",
      headline: "今日积分已用完，北京时间 0 点恢复",
      sub: "额度用完后核验和事件与视角暂停，推荐观察的本地统计不受影响。",
      actionLabel: "",
      action: null,
    };
  }
  const aiLive = st?.ai?.mode === "live";
  const searchLive = st?.search?.mode === "live";
  if (!aiLive) {
    return {
      tone: "warn",
      headline: "模型服务暂不可用，事实核验和事件与视角暂停，推荐观察照常",
      actionLabel: "测试连接",
      action: () => {
        state.connTab = cfg.mode || "relay";
        switchPage("connection");
      },
    };
  }
  if (!searchLive) {
    return {
      tone: "warn",
      headline: "来源检索暂不可用，事实核验会显示「待补证」",
      actionLabel: "测试连接",
      action: () => {
        state.connTab = cfg.mode || "relay";
        switchPage("connection");
      },
    };
  }
  const extSeen = st?.extension_last_seen_at;
  const extActive = isRecentlySeen(extSeen);
  if (!extSeen) {
    return {
      tone: "",
      headline: "服务已就绪，还需要在浏览器中加载扩展",
      actionLabel: "查看加载步骤",
      action: () => switchPage("extension"),
    };
  }
  if (!extActive) {
    return {
      tone: "",
      headline: "本地服务运行中，浏览器扩展近期无活动",
      sub: `上次活动：${fmtRelativeTime(extSeen)}`,
      actionLabel: "打开 B 站",
      action: () => void api.openExternal("https://www.bilibili.com"),
    };
  }
  return {
    tone: "",
    headline: "一切就绪，可以在 B 站使用全部功能",
    actionLabel: "打开 B 站",
    action: () => void api.openExternal("https://www.bilibili.com"),
  };
}

function statusRow(name, tone, label, meta, actionBtn = null) {
  return el("div", { className: "status-row" }, [
    el("span", { className: "status-name", text: name }),
    el("span", { className: `status-badge ${tone}` }, [
      el("span", { className: "dot", "aria-hidden": "true" }),
      el("span", { text: label }),
    ]),
    el("span", { className: "status-meta", text: meta || "" }),
    actionBtn || el("span"),
  ]);
}

function makeCardArrowBtn(label, onClick) {
  const svgNs = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNs, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("width", "13");
  svg.setAttribute("height", "13");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svgNs, "path");
  path.setAttribute("d", "M5 11L11 5M6.5 5H11v4.5");
  svg.appendChild(path);
  return el("button", {
    type: "button",
    className: "status-card-arrow",
    title: label,
    "aria-label": label,
    onClick,
  }, [svg]);
}

function statusCard(name, tone, label, titleHint = "", actionBtn = null) {
  return el("div", { className: "status-card", title: titleHint || undefined }, [
    el("div", { className: "status-card-head" }, [
      el("span", { className: "status-card-name", text: name }),
      actionBtn || null,
    ]),
    el("span", { className: `status-badge ${tone}` }, [
      el("span", { className: "dot", "aria-hidden": "true" }),
      el("span", { text: label }),
    ]),
  ]);
}

function renderOverviewPage() {
  const appState = state.app;
  const host = appState.serverHost || {};
  const cfg = appState.config || {};
  const st = appState.serverStatus;
  const quota = appState.quota;

  const conclusion = deriveOverviewConclusion(appState);
  const modeDesc = cfg.mode === "relay"
    ? `${MODE_LABELS.relay}${cfg.relay?.loggedIn ? " · " + cfg.relay.username : " · 未登录"}`
    : MODE_LABELS[cfg.mode] || MODE_LABELS.offline;

  const nodes = [];
  nodes.push(renderNotice());

  const banner = el("section", { className: `summary-banner ${conclusion.tone}` }, [
    el("h1", { className: "summary-headline", text: conclusion.headline }),
    el("p", { className: "summary-sub", text: conclusion.sub || modeDesc }),
  ]);
  nodes.push(banner);

  if (state.portHelpOpen && host.state === "port_in_use") {
    nodes.push(el("div", { className: "panel" }, [
      el("p", { style: "margin:0 0 8px", text: "可能有其他本地服务或程序正在使用 3789 端口。为避免打断现有任务，应用不会强行结束其他程序。" }),
      el("p", { style: "margin:0", className: "field-hint", text: "请先关闭占用 3789 端口的程序，然后点击下方「重试启动」。" }),
      el("div", { className: "btn-row" }, [
        el("button", {
          type: "button",
          className: "btn btn-primary",
          disabled: state.busy,
          text: "重试启动",
          onClick: () => void runAction("正在重试启动本地服务", () => api.restartLocalServer()),
        }),
      ]),
    ]));
  }

  // 五项状态卡片（横向排布）
  const localBadge = host.state === "running"
    ? ["ok", "运行中", `127.0.0.1:${host.port}`]
    : host.state === "starting"
      ? ["warn", "启动中", ""]
      : host.state === "port_in_use"
        ? ["err", "端口被占用", `127.0.0.1:${host.port}`]
        : ["err", "未运行", ""];

  let modelBadge;
  if (host.state !== "running") modelBadge = ["muted", "等待服务", ""];
  else if (cfg.mode === "offline") modelBadge = ["muted", "未启用", ""];
  else if (st?.ai?.mode === "live") modelBadge = ["ok", "已连接", st?.ai?.model || cfg.byok?.model || ""];
  else modelBadge = ["err", "不可用", cfg.mode === "relay" && !cfg.relay?.loggedIn ? "未登录" : "请检查配置"];

  let searchBadge;
  if (host.state !== "running") searchBadge = ["muted", "等待服务", ""];
  else if (cfg.mode === "offline") searchBadge = ["muted", "未启用", ""];
  else if (st?.search?.mode === "live") searchBadge = ["ok", "已连接", ""];
  else searchBadge = ["warn", "未启用", cfg.mode === "byok" && !cfg.byok?.hasSearchKey ? "未填写博查 Key" : "不可用"];

  const extSeen = st?.extension_last_seen_at;
  const extActive = isRecentlySeen(extSeen);
  const extBadge = host.state !== "running"
    ? ["muted", "等待服务", ""]
    : extActive
      ? ["ok", "已连接", fmtRelativeTime(extSeen)]
      : extSeen
        ? ["muted", "近期活跃", `上次活动：${fmtRelativeTime(extSeen)}`]
        : ["muted", "尚未连接", ""];

  const asr = appState.asr || {};
  let asrBadge;
  if (asr.downloading) {
    const pct = asr.downloadProgress?.percent ?? 0;
    asrBadge = ["warn", `下载中 ${pct}%`, ""];
  } else if (!asr.installed) {
    asrBadge = asr.supported === false
      ? ["muted", "暂不支持", ""]
      : ["muted", "未安装", ""];
  } else if (!asr.enabled) {
    asrBadge = ["muted", "已关闭", ""];
  } else if (asr.state === "running") {
    asrBadge = ["ok", "转写中", asr.currentVideo?.bvid || ""];
  } else if (asr.state === "permission_needed" || asr.state === "paused_high_speed" || asr.state === "paused_multi_audible") {
    asrBadge = ["warn", "已暂停", asr.reason || ""];
  } else if (asr.state === "skipped_has_cc") {
    asrBadge = ["ok", "已就绪", "当前视频已有官方字幕"];
  } else {
    asrBadge = ["ok", "已就绪", asr.reason || ""];
  }

  nodes.push(el("section", { className: "status-grid", "aria-label": "服务状态" }, [
    statusCard("本地服务", ...localBadge),
    statusCard("模型服务", ...modelBadge),
    statusCard("来源检索", ...searchBadge),
    statusCard("浏览器扩展", ...extBadge, !extSeen && host.state === "running"
      ? makeCardArrowBtn("去加载", () => switchPage("extension"))
      : null),
    statusCard("语音增强", ...asrBadge, makeCardArrowBtn(asr.installed ? "管理" : "去配置", () => switchPage("asr"))),
  ]));

  // 今日积分（仅远程账号模式）
  if (cfg.mode === "relay" && cfg.relay?.loggedIn) {
    const used = quota ? Number(quota.used_today || 0) : 0;
    const limit = quota ? Number(quota.daily_limit || 100) : 100;
    const remaining = quota ? Number(quota.remaining_today ?? Math.max(0, limit - used)) : limit;
    const ratio = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
    const low = limit > 0 && remaining / limit < 0.1;

    nodes.push(el("section", { className: "panel" }, [
      el("div", { className: "quota-head" }, [
        el("span", { style: "font-weight:600", text: "今日积分" }),
        el("span", { className: "quota-num", text: quota ? `已用 ${fmtCredits(used)} / ${fmtCredits(limit)}` : "正在读取…" }),
      ]),
      el("div", { className: "quota-track", role: "progressbar", "aria-valuenow": ratio, "aria-valuemin": 0, "aria-valuemax": 100 }, [
        setProgressWidth(el("div", { className: `quota-fill ${low ? "warn" : ""}` }), ratio),
      ]),
      low
        ? el("p", { className: "quota-note warn", text: "额度即将用完；推荐观察不受影响。" })
        : null,
    ]));
  }

  // 今日用量摘要（按北京时间统计，点击查看详情进入「用量与额度」）
  if (host.state === "running" && appState.usage) {
    const u = appState.usage;
    const todayTokens = Number(u.today?.llm?.total_tokens || 0);
    const budget = u.budget || {};
    const searchUsed = Number(budget.used ?? u.today?.search?.requests ?? 0);
    const searchLimit = Number(budget.limit ?? DEFAULT_SEARCH_DAILY_BUDGET);
    const unlimited = budget.unlimited === true || searchLimit === 0;
    const searchRatio = !unlimited && searchLimit > 0 ? searchUsed / searchLimit : 0;
    const searchTone = !unlimited && searchLimit > 0 ? (searchRatio >= 1 ? "err" : searchRatio >= 0.8 ? "warn" : "") : "";
    const searchText = unlimited ? `${fmtInt(searchUsed)} 次（不限）` : `${fmtInt(searchUsed)} / ${fmtInt(searchLimit)} 次`;

    nodes.push(el("section", { className: "panel" }, [
      el("div", { className: "overview-usage-row" }, [
        el("div", {}, [
          el("div", { className: "overview-usage-title", text: `今日用量（${u.today?.day || ""}）` }),
          el("div", { className: "overview-usage-stats" }, [
            "模型 ",
            el("strong", { text: `${fmtCompactTokens(todayTokens)} Token` }),
            " · 联网检索 ",
            el("strong", { className: searchTone, text: searchText }),
          ]),
        ]),
        el("button", {
          type: "button",
          className: "btn-text",
          text: "查看详情",
          onClick: () => switchPage("usage"),
        }),
      ]),
    ]));
  }

  // 快捷操作
  const actions = [];
  if (conclusion.actionLabel && conclusion.action) {
    actions.push(el("button", {
      type: "button",
      className: "btn btn-primary",
      disabled: state.busy,
      text: conclusion.actionLabel,
      onClick: conclusion.action,
    }));
  }
  if (conclusion.actionLabel !== "打开 B 站") {
    actions.push(el("button", {
      type: "button",
      className: "btn",
      text: "打开 B 站",
      onClick: () => void api.openExternal("https://www.bilibili.com"),
    }));
  }
  if (conclusion.actionLabel !== "重启本地服务") {
    actions.push(el("button", {
      type: "button",
      className: "btn-text",
      disabled: state.busy,
      text: "重启本地服务",
      onClick: () => void runAction("正在重启本地服务", () => api.restartLocalServer()),
    }));
  }

  nodes.push(el("div", { className: "btn-row" }, actions));
  return nodes;
}

function renderSegmentedModes() {
  const options = [
    ["relay", MODE_LABELS.relay],
    ["byok", MODE_LABELS.byok],
    ["offline", MODE_LABELS.offline],
  ];
  const group = el("div", {
    className: "segmented",
    role: "radiogroup",
    "aria-label": "连接模式",
  });
  options.forEach(([value, label], idx) => {
    const active = state.connTab === value;
    const btn = el("button", {
      type: "button",
      className: "seg-btn",
      role: "radio",
      "aria-checked": String(active),
      tabindex: active ? "0" : "-1",
      text: label,
      onClick: () => {
        if (state.connTab === value) return;
        // 切换分段时清理未保存的密钥草稿
        state.byokDraft.modelKey = "";
        state.byokDraft.searchKey = "";
        state.byokDraft.supplementKey = "";
        state.byokDraft.clearSupplementKey = false;
        state.byokEditingModelKey = false;
        state.byokEditingSearchKey = false;
        state.byokTestResult = null;
        state.relayTestResult = null;
        state.connTab = value;
        setNotice(null, "");
        render();
      },
      onKeydown: (e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        const nextIdx = e.key === "ArrowRight" ? (idx + 1) % options.length : (idx + options.length - 1) % options.length;
        state.connTab = options[nextIdx][0];
        render();
        group.querySelectorAll(".seg-btn")[nextIdx]?.focus();
      },
    });
    group.appendChild(btn);
  });
  return group;
}

function syncAuthDraftFromDom() {
  const loginUser = document.getElementById("login-user");
  const loginPass = document.getElementById("login-pass");
  const regUser = document.getElementById("reg-user");
  const regPass = document.getElementById("reg-pass");
  const regPass2 = document.getElementById("reg-pass2");
  const regInvite = document.getElementById("reg-invite");
  if (loginUser) state.authDraft.username = loginUser.value;
  if (loginPass) state.authDraft.password = loginPass.value;
  if (regUser) state.authDraft.username = regUser.value;
  if (regPass) state.authDraft.password = regPass.value;
  if (regPass2) state.authDraft.confirmPassword = regPass2.value;
  if (regInvite) state.authDraft.inviteCode = regInvite.value;
}

function renderRelayConnectionSection() {
  const cfg = state.app.config;
  const quota = state.app.quota;

  if (cfg.relay?.loggedIn) {
    const used = quota ? fmtCredits(quota.used_today) : "—";
    const limit = quota ? fmtCredits(quota.daily_limit) : "—";
    const activeModel = quota?.model || cfg.relay.model || "";
    const items = [
      el("h2", { className: "panel-title", text: "远程账号服务 · 已登录" }),
      el("div", { className: "kv-line" }, [el("span", { className: "kv-k", text: "账号" }), el("span", { className: "kv-v", text: cfg.relay.username })]),
      el("div", { className: "kv-line" }, [el("span", { className: "kv-k", text: "今日积分" }), el("span", { className: "kv-v", text: quota ? `已用 ${used} / ${limit}` : "点击下方刷新额度" })]),
      quota && (Number.isFinite(quota.llm_count_today) || Number.isFinite(quota.bocha_count_today))
        ? el("div", { className: "kv-line" }, [
            el("span", { className: "kv-k", text: "今日调用" }),
            el("span", { className: "kv-v", text: `模型 ${fmtInt(quota.llm_count_today || 0)} 次 · 博查 ${fmtInt(quota.bocha_count_today || 0)} 次 · DeepSeek 补查 ${quota.deepseek_search_enabled ? fmtInt(quota.deepseek_search_count_today || 0) + " 次" : "未启用"}${quota.jev_enabled === true ? ` · 语义兜底 ${fmtInt(quota.jev_count_today || 0)} 次` : ""}` }),
          ])
        : null,
      activeModel
        ? el("div", { className: "kv-line" }, [el("span", { className: "kv-k", text: "当前模型" }), el("span", { className: "kv-v", text: activeModel })])
        : null,
      el("div", { className: "kv-line" }, [
        el("span", { className: "kv-k", text: "服务地址" }),
        el("span", { className: "kv-v", text: (cfg.relay.effectiveUrl || "尚未配置") + "（可在「设置与诊断」中修改）" }),
      ]),
    ].filter(Boolean);

    const btnRow = [
      el("button", {
        type: "button",
        className: "btn",
        disabled: state.busy,
        text: "退出登录",
        onClick: () => void runAction("正在退出登录", async () => {
          state.relayTestResult = null;
          const res = await api.relayLogout();
          if (res.ok) setNotice("ok", "已退出远程账号，已切换为仅本地分析。");
          return res;
        }),
      }),
      el("button", {
        type: "button",
        className: "btn-text",
        disabled: state.busy,
        text: "刷新额度",
        onClick: () => void runAction("正在刷新额度", async () => {
          state.lastRelayQuotaRefreshAt = Date.now();
          const res = await api.relayRefreshQuota();
          if (res.ok) setNotice("ok", "已更新今日积分额度。");
          else setNotice("err", res.message || "刷新额度失败");
          return res;
        }),
      }),
    ];

    if (cfg.mode === "relay") {
      btnRow.unshift(el("button", {
        type: "button",
        className: "btn",
        disabled: state.busy,
        text: state.busy ? "正在测试…" : "测试连接",
        onClick: () => void runAction("正在测试远程服务连接…", async () => {
          const probe = await api.testCurrent();
          if (probe.ok) {
            state.relayTestResult = probe.result;
            const refreshed = await api.relayRefreshQuota().catch(() => null);
            const modelOk = probe.result?.model?.ok;
            const searchOk = probe.result?.search?.ok;
            if (modelOk && searchOk) setNotice("ok", "模型服务与来源检索均已通过连接测试。");
            else if (modelOk) setNotice("warn", "模型服务已连接，但来源检索测试未通过。");
            else setNotice("warn", "远程连接测试未通过，请查看下方逐项结果。");
            return refreshed?.state ? refreshed : probe;
          }
          setNotice("err", probe.message || "测试未能完成");
          return probe;
        }),
      }));
    } else {
      btnRow.unshift(el("button", {
        type: "button",
        className: "btn btn-primary",
        disabled: state.busy,
        text: "保存并应用",
        onClick: () => void runAction("正在应用远程账号模式", async () => {
          state.relayTestResult = null;
          const res = await api.switchMode("relay");
          if (res.ok) setNotice("ok", "已切换为「远程账号服务」。");
          return res;
        }),
      }));
    }

    if (cfg.relay.role === "admin" && cfg.relay.effectiveUrl) {
      btnRow.push(el("button", {
        type: "button",
        className: "btn-text",
        text: "打开消耗管理页（在浏览器中打开）",
        onClick: () => void api.openExternal(cfg.relay.effectiveUrl + "/admin"),
      }));
    }

    items.push(el("div", { className: "btn-row" }, btnRow));
    if (state.relayTestResult) {
      items.push(el("p", {
        className: "field-hint",
        style: "margin-top:10px",
        text: formatConnectionTestSummary(state.relayTestResult),
      }));
    }
    return el("section", { className: "panel" }, items);
  }

  if (!cfg.relay?.effectiveUrl) {
    return el("section", { className: "panel" }, [
      el("h2", { className: "panel-title", text: "尚未配置远程服务地址" }),
      el("p", { style: "margin:0 0 10px", text: "当前安装包未预置远程服务地址。请前往「设置与诊断 → 远程服务地址」填写，或切换到「自定义 API Key」。" }),
      el("button", {
        type: "button",
        className: "btn btn-primary",
        text: "前往填写服务地址",
        onClick: () => {
          state.relayOverrideOpen = true;
          state.relayOverrideDraft = cfg.relay?.urlOverride || cfg.relay?.defaultUrl || "";
          if (isCareMode()) render();
          else switchPage("settings");
        },
      }),
      ...(isCareMode() && state.relayOverrideOpen ? [renderCareRelayOverrideBox(cfg)] : []),
    ]);
  }

  const relayEndpointNote = el("p", { className: "field-hint", style: "margin-top:12px" }, [
    `当前服务地址：${cfg.relay.effectiveUrl} `,
    el("button", {
      type: "button",
      className: "btn-text",
      text: state.relayOverrideOpen && isCareMode() ? "收起" : "修改",
      onClick: () => {
        if (isCareMode()) {
          state.relayOverrideOpen = !state.relayOverrideOpen;
          state.relayOverrideDraft = cfg.relay?.urlOverride || cfg.relay?.defaultUrl || "";
          render();
        } else {
          state.relayOverrideOpen = true;
          state.relayOverrideDraft = cfg.relay?.urlOverride || cfg.relay?.defaultUrl || "";
          switchPage("settings");
        }
      },
    }),
  ]);
  const careRelayOverrideBox = isCareMode() && state.relayOverrideOpen ? renderCareRelayOverrideBox(cfg) : null;

  if (state.authView === "register") {
    const form = el("form", {
      novalidate: true,
      onSubmit: (e) => {
        e.preventDefault();
        syncAuthDraftFromDom();
        const u = state.authDraft.username.trim();
        const p = state.authDraft.password;
        const cp = state.authDraft.confirmPassword;
        const inv = state.authDraft.inviteCode.trim();
        if (!/^[a-zA-Z0-9_-]{3,32}$/.test(u)) {
          setNotice("err", "用户名需为 3–32 位字母、数字、下划线或连字符。");
          render();
          return;
        }
        if (p.length < 8 || p.length > 256) {
          setNotice("err", "密码长度需在 8–256 位之间。");
          render();
          return;
        }
        if (p !== cp) {
          setNotice("err", "两次输入的密码不一致，请重新核对。");
          render();
          return;
        }
        if (!inv) {
          setNotice("err", "请填写项目组提供的邀请码。");
          render();
          return;
        }
        void runAction("正在注册并登录…", async () => {
          const res = await api.relayRegister({ username: u, password: p, inviteCode: inv });
          if (res.ok || res.partialSuccess) {
            state.authDraft.password = "";
            state.authDraft.confirmPassword = "";
            state.authDraft.inviteCode = "";
            state.relayTestResult = null;
          }
          if (res.ok) {
            setNotice("ok", "注册并登录成功，已启用远程账号服务。");
            state.lastRelayQuotaRefreshAt = Date.now();
          } else {
            setNotice(res.partialSuccess ? "warn" : "err", res.message || "注册失败，请稍后重试。");
          }
          return res;
        });
      },
    }, [
      el("h2", { className: "panel-title", text: "注册远程账号" }),
      el("div", { className: "field" }, [
        el("label", { for: "reg-user", text: "用户名" }),
        el("input", {
          id: "reg-user", type: "text", autocomplete: "username", value: state.authDraft.username,
          onInput: (e) => { state.authDraft.username = e.target.value; },
          onChange: (e) => { state.authDraft.username = e.target.value; },
        }),
        el("p", { className: "field-hint", text: "3–32 位字母、数字、下划线或连字符" }),
      ]),
      el("div", { className: "field" }, [
        el("label", { for: "reg-pass", text: "密码" }),
        el("div", { className: "input-row" }, [
          el("input", {
            id: "reg-pass", type: state.showPassword ? "text" : "password", autocomplete: "new-password", value: state.authDraft.password,
            onInput: (e) => { state.authDraft.password = e.target.value; },
            onChange: (e) => { state.authDraft.password = e.target.value; },
          }),
          el("button", {
            type: "button", className: "btn", "aria-label": state.showPassword ? "隐藏密码" : "显示密码",
            text: state.showPassword ? "隐藏" : "显示",
            onClick: () => { syncAuthDraftFromDom(); state.showPassword = !state.showPassword; render(); },
          }),
        ]),
        el("p", { className: "field-hint", text: "至少 8 位" }),
      ]),
      el("div", { className: "field" }, [
        el("label", { for: "reg-pass2", text: "确认密码" }),
        el("input", {
          id: "reg-pass2", type: state.showPassword ? "text" : "password", autocomplete: "new-password", value: state.authDraft.confirmPassword,
          onInput: (e) => { state.authDraft.confirmPassword = e.target.value; },
          onChange: (e) => { state.authDraft.confirmPassword = e.target.value; },
        }),
      ]),
      el("div", { className: "field" }, [
        el("label", { for: "reg-invite", text: "邀请码" }),
        el("input", {
          id: "reg-invite", type: "text", autocomplete: "off", spellcheck: false, value: state.authDraft.inviteCode,
          onInput: (e) => { state.authDraft.inviteCode = e.target.value; },
          onChange: (e) => { state.authDraft.inviteCode = e.target.value; },
        }),
        el("p", { className: "field-hint", text: "由项目组提供" }),
      ]),
      el("div", { className: "btn-row" }, [
        el("button", { type: "submit", className: "btn btn-primary", disabled: state.busy, text: state.busy ? "正在注册…" : "注册并登录" }),
        el("button", {
          type: "button", className: "btn-text", text: "已有账号？返回登录",
          onClick: () => { syncAuthDraftFromDom(); state.authView = "login"; setNotice(null, ""); render(); },
        }),
      ]),
      relayEndpointNote,
      careRelayOverrideBox,
    ]);
    return el("section", { className: "panel" }, [form]);
  }

  const loginForm = el("form", {
    novalidate: true,
    onSubmit: (e) => {
      e.preventDefault();
      syncAuthDraftFromDom();
      const u = state.authDraft.username.trim();
      const p = state.authDraft.password;
      if (!u || !p) {
        setNotice("err", "请填写用户名和密码。");
        render();
        return;
      }
      void runAction("正在登录…", async () => {
        const res = await api.relayLogin({ username: u, password: p });
        if (res.ok || res.partialSuccess) {
          state.authDraft.password = "";
          state.relayTestResult = null;
        }
        if (res.ok) {
          setNotice("ok", "登录成功，已启用远程账号服务。");
          state.lastRelayQuotaRefreshAt = Date.now();
        } else {
          setNotice(res.partialSuccess ? "warn" : "err", res.message || "登录失败，请稍后重试。");
        }
        return res;
      });
    },
  }, [
    el("h2", { className: "panel-title", text: "登录远程账号" }),
    el("div", { className: "field" }, [
      el("label", { for: "login-user", text: "用户名" }),
      el("input", {
        id: "login-user", type: "text", autocomplete: "username", value: state.authDraft.username,
        onInput: (e) => { state.authDraft.username = e.target.value; },
        onChange: (e) => { state.authDraft.username = e.target.value; },
      }),
    ]),
    el("div", { className: "field" }, [
      el("label", { for: "login-pass", text: "密码" }),
      el("div", { className: "input-row" }, [
        el("input", {
          id: "login-pass", type: state.showPassword ? "text" : "password", autocomplete: "current-password", value: state.authDraft.password,
          onInput: (e) => { state.authDraft.password = e.target.value; },
          onChange: (e) => { state.authDraft.password = e.target.value; },
        }),
        el("button", {
          type: "button", className: "btn", "aria-label": state.showPassword ? "隐藏密码" : "显示密码",
          text: state.showPassword ? "隐藏" : "显示",
          onClick: () => { syncAuthDraftFromDom(); state.showPassword = !state.showPassword; render(); },
        }),
      ]),
    ]),
    el("div", { className: "btn-row" }, [
      el("button", { type: "submit", className: "btn btn-primary", disabled: state.busy, text: state.busy ? "正在登录…" : "登录" }),
      el("button", {
        type: "button", className: "btn-text", text: "还没有账号？使用邀请码注册",
        onClick: () => { syncAuthDraftFromDom(); state.authView = "register"; setNotice(null, ""); render(); },
      }),
    ]),
    relayEndpointNote,
    careRelayOverrideBox,
  ]);
  return el("section", { className: "panel" }, [loginForm]);
}

function normaliseUrlClient(raw) {
  return String(raw ?? "").replace(/[\u200B-\u200D\uFEFF]/g, "").trim().replace(/\/+$/, "");
}

function getShowFolderLabel(platform) {
  if (platform === "darwin") return "在访达中显示";
  if (platform === "win32") return "在资源管理器中显示";
  return "在文件管理器中显示";
}

function getLocateFolderGuide(platform) {
  if (platform === "darwin") {
    return {
      title: "如何快速定位该文件夹（macOS）",
      dragTip: "方法一（最快）：点上方「在访达中显示」，访达会自动选中 extension 文件夹，直接把它拖进 chrome://extensions 页面即可。",
      pickerTip: "方法二（点「加载已解压的扩展程序」选择）：先点上方「复制路径」，在弹出的访达选目录窗口中按 Command (⌘) + Shift + G 唤出「前往文件夹」，粘贴路径并回车，再点「选择」。",
      hiddenNote: "提示：~/Library 目录在 macOS 中默认隐藏，用 ⌘ + Shift + G 可直接直达，无需手动翻找。",
      onboardingShort: "在弹出的选目录窗口中，可按 ⌘ + Shift + G 粘贴路径回车直达。",
    };
  }
  if (platform === "win32") {
    return {
      title: "如何快速定位该文件夹（Windows）",
      dragTip: "方法一（最快）：点上方「在资源管理器中显示」，窗口会自动选中 extension 文件夹，直接把它拖进 chrome://extensions 页面即可。",
      pickerTip: "方法二（点「加载已解压的扩展程序」选择）：先点上方「复制路径」，在弹出的选择文件夹窗口中点击顶部地址栏（或按 Alt + D / Ctrl + L），粘贴路径并按回车，再点「选择文件夹」。",
      hiddenNote: "提示：AppData 目录在 Windows 中默认隐藏，直接粘贴路径到地址栏回车即可直达。",
      onboardingShort: "在弹出的选目录窗口中，点击顶部地址栏粘贴路径回车即可直达。",
    };
  }
  return {
    title: "如何快速定位该文件夹（Linux）",
    dragTip: "方法一（拖拽）：点上方「在文件管理器中显示」，在打开的窗口中把 extension 文件夹拖进 chrome://extensions 页面即可。",
    pickerTip: "方法二（点「加载已解压的扩展程序」选择）：先点上方「复制路径」，在弹出的文件选择窗口中按 Ctrl + L 聚焦地址栏，粘贴路径并按回车，再点「打开 / 选择」。",
    hiddenNote: "提示：~/.config 目录默认隐藏，按 Ctrl + L 粘贴路径回车，或按 Ctrl + H 显示隐藏文件夹即可定位。",
    onboardingShort: "在弹出的文件选择窗口中，按 Ctrl + L 粘贴路径回车即可直达。",
  };
}

function syncByokDraftFromDom() {
  const urlInput = document.getElementById("byok-url");
  const modelInput = document.getElementById("byok-model");
  const modelKeyInput = document.getElementById("byok-model-key");
  const searchKeyInput = document.getElementById("byok-search-key");
  if (urlInput) state.byokDraft.baseUrl = urlInput.value;
  if (modelInput) state.byokDraft.model = modelInput.value;
  if (modelKeyInput) state.byokDraft.modelKey = modelKeyInput.value;
  if (searchKeyInput) state.byokDraft.searchKey = searchKeyInput.value;
  const supplement = document.getElementById("byok-supplement-key");
  if (supplement) state.byokDraft.supplementKey = supplement.value;
}

function formatTestItem(label, res) {
  if (!res) return `${label} 未测试`;
  if (res.ok) return `${label} 已连接${Number.isFinite(res.latency_ms) ? `（${res.latency_ms} ms）` : ""}`;
  const statusHint = res.status ? `（${res.status}）` : "";
  // 403 已由服务端映射为 quota_exhausted；旧服务端若仍报 auth_failed，也不再显示「密钥无效」。
  const reason = res.reason === "auth_failed" && Number(res.status) === 403 ? "quota_exhausted" : res.reason;
  const map = {
    not_configured: "未填写密钥",
    credentials_locked: "已保存的密钥无法解密，请点击「更换」重新填写",
    credentials_unavailable: "本机安全凭据存储暂不可用，请检查系统钥匙串/凭据服务",
    auth_failed: `密钥无效${statusHint}，请检查 Key 是否正确`,
    quota_exhausted: `账户余额不足${statusHint}`,
    rate_limited: `请求过于频繁${statusHint}`,
    endpoint_not_found: `未找到对话接口${statusHint}，请检查接口地址`,
    bad_base_url: "接口地址格式不合法（需以 https:// 开头）",
    timeout: "连接超时，请检查网络",
    network: "无法连接到接口地址，请检查网络",
    unreachable: "无法连接到检索服务，请检查网络",
    unexpected_output: "模型返回格式不兼容",
    upstream_error: `服务商返回异常${statusHint}`,
    request_rejected: `请求被拒绝${statusHint}，请检查地址与模型名`,
  };
  return `${label} ${map[reason] || `连接未通过${reason ? `（${reason}${statusHint ? " " + statusHint : ""}）` : statusHint}`}`;
}

function formatConnectionTestSummary(result) {
  const parts = [
    formatTestItem("模型服务", result?.model),
    formatTestItem("来源检索", result?.search),
  ];
  // 服务端返回 supplement: { ok, reason?, latency_ms?, status? } 或 null。
  if (result && Object.hasOwn(result, "supplement")) {
    parts.push(formatTestItem("DeepSeek 补查", result.supplement));
  }
  return "测试结果：" + parts.join(" · ");
}

function renderByokSection() {
  const byok = state.app.config.byok;
  const baseChangedFromSaved = Boolean(byok.hasModelKey)
    && normaliseUrlClient(state.byokDraft.baseUrl) !== normaliseUrlClient(byok.baseUrl);
  const needModelKeyInput = !byok.hasModelKey || state.byokEditingModelKey || baseChangedFromSaved;

  const modelKeyBlock = needModelKeyInput
    ? el("div", { className: "field" }, [
        el("label", { for: "byok-model-key", text: "模型 API Key" }),
        el("div", { className: "input-row" }, [
          el("input", {
            id: "byok-model-key",
            type: state.showModelKey ? "text" : "password",
            autocomplete: "off",
            spellcheck: false,
            placeholder: "输入 OpenAI 兼容服务商的 API Key",
            value: state.byokDraft.modelKey,
            onInput: (e) => { state.byokDraft.modelKey = e.target.value; },
            onChange: (e) => { state.byokDraft.modelKey = e.target.value; },
          }),
          el("button", {
            type: "button", className: "btn", "aria-label": state.showModelKey ? "隐藏模型 API Key" : "显示模型 API Key",
            text: state.showModelKey ? "隐藏" : "显示",
            onClick: () => { syncByokDraftFromDom(); state.showModelKey = !state.showModelKey; render(); },
          }),
          byok.hasModelKey && !baseChangedFromSaved ? el("button", {
            type: "button", className: "btn", text: "取消",
            onClick: () => { state.byokEditingModelKey = false; state.byokDraft.modelKey = ""; render(); },
          }) : null,
        ]),
        baseChangedFromSaved || byok.modelKeyLocked
          ? el("p", {
              className: "field-hint",
              text: baseChangedFromSaved
                ? "已修改接口地址，请填写新接口地址对应的 API Key。"
                : "之前保存的密钥无法在当前系统凭据环境中解密，请重新填写并保存。",
            })
          : null,
      ])
    : el("div", { className: "field" }, [
        el("label", { text: "模型 API Key" }),
        el("div", { className: "input-row" }, [
          el("input", { type: "text", readonly: true, value: "已保存 ••••••••", "aria-label": "模型 API Key 已保存" }),
          el("button", {
            type: "button", className: "btn", text: "更换",
            onClick: () => { syncByokDraftFromDom(); state.byokEditingModelKey = true; state.byokDraft.modelKey = ""; render(); },
          }),
        ]),
      ]);

  const searchKeyBlock = (!byok.hasSearchKey || state.byokEditingSearchKey)
    ? el("div", { className: "field" }, [
        el("label", { for: "byok-search-key", text: "博查 API Key" }),
        el("div", { className: "input-row" }, [
          el("input", {
            id: "byok-search-key",
            type: state.showSearchKey ? "text" : "password",
            autocomplete: "off",
            spellcheck: false,
            placeholder: byok.hasSearchKey ? "输入新的博查 API Key" : "未设置（可选，不填则无法在线核验来源）",
            value: state.byokDraft.searchKey,
            onInput: (e) => { state.byokDraft.searchKey = e.target.value; },
            onChange: (e) => { state.byokDraft.searchKey = e.target.value; },
          }),
          el("button", {
            type: "button", className: "btn", "aria-label": state.showSearchKey ? "隐藏博查 API Key" : "显示博查 API Key",
            text: state.showSearchKey ? "隐藏" : "显示",
            onClick: () => { syncByokDraftFromDom(); state.showSearchKey = !state.showSearchKey; render(); },
          }),
          byok.hasSearchKey ? el("button", {
            type: "button", className: "btn", text: "取消",
            onClick: () => { state.byokEditingSearchKey = false; state.byokDraft.searchKey = ""; render(); },
          }) : null,
        ]),
      ])
    : el("div", { className: "field" }, [
        el("label", { text: "博查 API Key" }),
        el("div", { className: "input-row" }, [
          el("input", { type: "text", readonly: true, value: "已保存 ••••••••", "aria-label": "博查 API Key 已保存" }),
          el("button", {
            type: "button", className: "btn", text: "更换",
            onClick: () => { syncByokDraftFromDom(); state.byokEditingSearchKey = true; state.byokDraft.searchKey = ""; render(); },
          }),
        ]),
      ]);

  const children = [
    el("h2", { className: "panel-title", text: "模型服务" }),
    el("div", { className: "field" }, [
      el("label", { for: "byok-url", text: "接口地址" }),
      el("input", {
        id: "byok-url", type: "url", autocomplete: "off", spellcheck: false, value: state.byokDraft.baseUrl,
        onInput: (e) => {
          const prevChanged = Boolean(byok.hasModelKey)
            && normaliseUrlClient(state.byokDraft.baseUrl) !== normaliseUrlClient(byok.baseUrl);
          state.byokDraft.baseUrl = e.target.value;
          const nextChanged = Boolean(byok.hasModelKey)
            && normaliseUrlClient(state.byokDraft.baseUrl) !== normaliseUrlClient(byok.baseUrl);
          if (prevChanged !== nextChanged && !state.byokEditingModelKey) {
            const start = e.target.selectionStart;
            const end = e.target.selectionEnd;
            render();
            const restored = document.getElementById("byok-url");
            restored?.focus();
            if (restored && Number.isInteger(start) && Number.isInteger(end)) {
              try { restored.setSelectionRange(start, end); } catch {}
            }
          }
        },
        onChange: (e) => { state.byokDraft.baseUrl = e.target.value; },
      }),
    ]),
    el("div", { className: "field" }, [
      el("label", { for: "byok-model", text: "模型名称" }),
      el("input", {
        id: "byok-model", type: "text", autocomplete: "off", spellcheck: false, value: state.byokDraft.model,
        onInput: (e) => { state.byokDraft.model = e.target.value; },
        onChange: (e) => { state.byokDraft.model = e.target.value; },
      }),
    ]),
    modelKeyBlock,
    el("h2", { className: "panel-title", style: "margin-top:16px", text: "来源检索" }),
    searchKeyBlock,
    el("div", { className: "field" }, [
      el("label", { for: "byok-supplement-key", text: "DeepSeek 搜索 API Key（可选）" }),
      el("div", { className: "input-row" }, [
        el("input", {
          id: "byok-supplement-key", type: "password", autocomplete: "off", spellcheck: false,
          disabled: state.byokDraft.clearSupplementKey,
          placeholder: state.byokDraft.clearSupplementKey ? "保存后移除" : byok.hasSupplementKey ? "已保存，留空保留原密钥" : "只用于 DeepSeek 官方搜索",
          value: state.byokDraft.supplementKey,
          onInput: (e) => { state.byokDraft.supplementKey = e.target.value; },
        }),
        byok.hasSupplementKey || byok.supplementKeyLocked ? el("button", {
          type: "button", className: "btn", text: state.byokDraft.clearSupplementKey ? "撤销移除" : "移除",
          onClick: () => {
            syncByokDraftFromDom();
            state.byokDraft.clearSupplementKey = !state.byokDraft.clearSupplementKey;
            state.byokDraft.supplementKey = "";
            state.byokTestResult = null;
            render();
          },
        }) : null,
      ]),
      el("p", { className: "field-hint", text: byok.supplementKeyLocked
        ? "这把密钥无法解密，请重新填写或移除。"
        : "博查证据不足时补查，可复用官方模型 Key。" }),
    ]),
    el("div", { className: "btn-row" }, [
      el("button", {
        type: "button",
        className: "btn",
        disabled: state.busy,
        text: state.busy ? "正在测试…" : "测试连接",
        onClick: () => {
          syncByokDraftFromDom();
          const snapshot = { ...state.byokDraft };
          void runAction("正在测试连接…", async () => {
            const res = await api.testByok(snapshot);
            if (res.ok) state.byokTestResult = res.result;
            else setNotice("err", res.message || "测试未能完成");
            return res;
          });
        },
      }),
      el("button", {
        type: "button",
        className: "btn btn-primary",
        disabled: state.busy,
        text: "保存并应用",
        onClick: () => {
          syncByokDraftFromDom();
          const snapshot = { ...state.byokDraft };
          // 必须在保存前记录：保存成功后 config.mode 就变成 byok 了。
          state.byokPreviousMode = state.app.config.mode;
          void runAction("正在保存并应用…", async () => {
            const res = await api.saveByok(snapshot);
            if (!res.ok) {
              setNotice("err", res.message || "保存失败");
              return res;
            }
            state.byokDraft.modelKey = "";
            state.byokDraft.searchKey = "";
            state.byokDraft.supplementKey = "";
            state.byokDraft.clearSupplementKey = false;
            state.byokEditingModelKey = false;
            state.byokEditingSearchKey = false;
            const probe = await api.testCurrent();
            if (probe.ok) {
              state.byokTestResult = probe.result;
              const modelOk = probe.result?.model?.ok;
              if (!modelOk) {
                setNotice("warn", "配置已保存并应用，但模型连接测试未通过，可点击右侧按钮恢复之前的模式。");
              } else {
                setNotice("ok", "已保存并切换到自定义 API Key 模式。");
              }
            } else {
              setNotice("warn", "配置已保存并应用，但连接测试未能完成，可点击右侧按钮恢复之前的模式。");
            }
            return res;
          });
        },
      }),
      state.byokPreviousMode && state.byokPreviousMode !== "byok" && state.notice?.tone !== "ok" && state.notice ? el("button", {
        type: "button",
        className: "btn-text",
        text: "恢复之前的设置",
        onClick: () => {
          const restoreMode = state.byokPreviousMode;
          void runAction("正在恢复之前的设置…", async () => {
            const res = await api.switchMode(restoreMode);
            if (res.ok) {
              state.byokPreviousMode = null;
              setNotice("ok", "已恢复之前的连接设置。");
            }
            return res;
          });
        },
      }) : null,
    ]),
  ];

  if (state.byokTestResult) {
    children.push(el("p", {
      className: "field-hint",
      style: "margin-top:10px",
      text: formatConnectionTestSummary(state.byokTestResult),
    }));
  }

  return el("section", { className: "panel" }, children);
}

const OFFLINE_CAPABILITY_ROWS = [
  ["推荐观察的统计、提醒与候选排序", "正常（纯本地计算，不依赖模型）"],
  ["视频主题标注", "使用本地无模型静态分类器（零费用）"],
  ["用户目标解析", "使用本地规则解析"],
  ["观察叙述、推荐理由与建议", "使用本地模板，不生成模型撰写理由"],
  ["浏览分析", "正常（不依赖模型）"],
  ["事实核验", "暂停：无法抽取断言"],
  ["事件与视角", "暂停：显示分析服务尚未配置"],
];

function renderOfflineSection() {
  const isCurrent = state.app.config.mode === "offline";
  return el("section", { className: "panel" }, [
    el("h2", { className: "panel-title", text: "仅本地分析" }),
    el("div", { className: "btn-row" }, [
      el("button", {
        type: "button",
        className: "btn btn-primary",
        disabled: state.busy || isCurrent,
        text: isCurrent ? "当前已是仅本地分析" : "保存并应用",
        onClick: () => void runAction("正在切换为仅本地分析…", async () => {
          const res = await api.switchMode("offline");
          if (res.ok) setNotice("ok", "已切换为「仅本地分析」。");
          return res;
        }),
      }),
    ]),
  ]);
}

function renderConnectionPage() {
  return [
    renderNotice(),
    el("h1", { className: "page-title", text: "服务连接" }),
    renderSegmentedModes(),
    state.connTab === "relay"
      ? renderRelayConnectionSection()
      : state.connTab === "byok"
        ? renderByokSection()
        : renderOfflineSection(),
  ];
}

function makeGuideDiagrams() {
  const svgNs = "http://www.w3.org/2000/svg";
  const mk = (tag, attrs = {}, children = []) => {
    const n = document.createElementNS(svgNs, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    for (const c of children) n.appendChild(c);
    return n;
  };

  const devSvg = mk("svg", { viewBox: "0 0 220 92", width: "100%", height: "92", role: "img", "aria-label": "浏览器扩展页开发者模式开关示意图" }, [
    mk("rect", { x: 1, y: 1, width: 218, height: 90, rx: 6, fill: "var(--bg-card)", stroke: "var(--border)" }),
    mk("rect", { x: 1, y: 1, width: 218, height: 28, rx: 6, fill: "var(--bg-highlight)" }),
    mk("rect", { x: 14, y: 10, width: 52, height: 10, rx: 3, fill: "var(--border)" }),
    mk("rect", { x: 130, y: 9, width: 40, height: 12, rx: 3, fill: "var(--border)" }),
    mk("rect", { x: 176, y: 8, width: 30, height: 14, rx: 7, fill: "var(--blue)" }),
    mk("circle", { cx: 199, cy: 15, r: 5, fill: "var(--bg-card)" }),
    mk("rect", { x: 14, y: 40, width: 92, height: 16, rx: 4, fill: "var(--bg-highlight)", stroke: "var(--blue)" }),
    mk("rect", { x: 22, y: 46, width: 76, height: 4, rx: 2, fill: "var(--blue)" }),
  ]);

  const dropSvg = mk("svg", { viewBox: "0 0 220 92", width: "100%", height: "92", role: "img", "aria-label": "将扩展文件夹拖入浏览器扩展页示意图" }, [
    mk("rect", { x: 1, y: 1, width: 218, height: 90, rx: 6, fill: "var(--bg-card)", stroke: "var(--border)" }),
    mk("rect", { x: 14, y: 14, width: 192, height: 64, rx: 6, fill: "var(--bg-highlight)", stroke: "var(--blue)", "stroke-dasharray": "5 3" }),
    mk("rect", { x: 64, y: 26, width: 42, height: 32, rx: 4, fill: "var(--bg-card)", stroke: "var(--blue)" }),
    mk("path", { d: "M64 34 H106", stroke: "var(--blue)", "stroke-width": 1.5 }),
    mk("path", { d: "M116 42 H146 M140 36 L146 42 L140 48", stroke: "var(--blue)", "stroke-width": 2, fill: "none" }),
    mk("rect", { x: 154, y: 28, width: 32, height: 28, rx: 4, fill: "var(--blue)" }),
  ]);

  return el("div", { className: "diagram-grid" }, [
    el("div", { className: "diagram-card" }, [devSvg, el("div", { className: "diagram-cap", text: "2. 开启「开发者模式」（Chrome 右上角 / Edge 左侧边栏）" })]),
    el("div", { className: "diagram-card" }, [dropSvg, el("div", { className: "diagram-cap", text: "3. 拖入或加载已解压的扩展程序" })]),
  ]);
}

function usageActivitySignature(usage) {
  if (!usage) return "";
  const today = usage.today || {};
  return [
    today.day || "",
    today.llm?.requests ?? 0,
    today.llm?.total_tokens ?? 0,
    today.search?.requests ?? 0,
  ].join("|");
}

function maybeRefreshRelayQuota({ force = false } = {}) {
  const cfg = state.app?.config;
  if (!cfg || cfg.mode !== "relay" || cfg.relay?.loggedIn !== true) return;
  if (state.busy) return;
  const now = Date.now();
  if (!force && now - state.lastRelayQuotaRefreshAt < RELAY_QUOTA_THROTTLE_MS) return;
  state.lastRelayQuotaRefreshAt = now;
  void api.relayRefreshQuota().then((res) => {
    if (res?.ok && res.state) {
      state.app = res.state;
      applyRootAttributes(res.state);
      render();
    }
  }).catch(() => {});
}

function trackUsageForQuotaRefresh(usage) {
  const signature = usageActivitySignature(usage);
  if (!signature || signature === state.lastUsageSignature) return;
  const hadSignature = Boolean(state.lastUsageSignature);
  state.lastUsageSignature = signature;
  if (hadSignature) maybeRefreshRelayQuota();
}

function currentUsageData() {
  return state.usage || state.app?.usage || null;
}

function currentSearchLimit() {
  const u = currentUsageData();
  const limit = u?.budget?.limit ?? state.app?.serverStatus?.search?.budget?.limit;
  return Number.isInteger(limit) ? limit : DEFAULT_SEARCH_DAILY_BUDGET;
}

function syncBudgetDraftFromData() {
  const active = document.activeElement;
  if (active && active.id === "usage-bocha-budget") return;
  state.budgetDraft = String(currentSearchLimit());
  state.budgetError = "";
}

function validateBudgetInput(rawText) {
  const trimmed = String(rawText ?? "").trim();
  if (!trimmed) {
    return { ok: false, empty: true, message: "请输入 0 到 100000 的整数（0 表示不设限制）" };
  }
  if (/^-/.test(trimmed)) {
    return { ok: false, empty: false, message: "次数不能小于 0（0 表示不设限制）" };
  }
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false, empty: false, message: "请输入 0 到 100000 之间的整数（0 表示不设限制）" };
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < 0) {
    return { ok: false, empty: false, message: "次数不能小于 0（0 表示不设限制）" };
  }
  if (num > MAX_SEARCH_DAILY_BUDGET) {
    return { ok: false, empty: false, message: `上限不能超过 ${fmtInt(MAX_SEARCH_DAILY_BUDGET)} 次` };
  }
  return { ok: true, value: num };
}

let budgetSaveTimer = null;
let budgetSaveSeq = 0;

function updateBudgetFeedbackDom() {
  const input = document.getElementById("usage-bocha-budget");
  const feedback = document.getElementById("usage-budget-feedback");
  if (input) {
    input.classList.toggle("invalid", Boolean(state.budgetError));
    input.setAttribute("aria-invalid", state.budgetError ? "true" : "false");
  }
  if (feedback) {
    let cls = "budget-feedback";
    let text = "";
    if (state.budgetError) {
      cls += " err";
      text = state.budgetError;
    } else if (state.budgetSaveState === "saving") {
      text = "正在保存并生效…";
    } else if (state.budgetSaveState === "saved" && state.budgetSaveMessage) {
      cls += " ok";
      text = state.budgetSaveMessage;
    } else if (state.budgetSaveState === "error" && state.budgetSaveMessage) {
      cls += " err";
      text = state.budgetSaveMessage;
    } else {
      const limit = currentSearchLimit();
      text = limit === 0 ? "当前：不设限制" : `当前：每日 ${fmtInt(limit)} 次`;
    }
    feedback.className = cls;
    feedback.textContent = text;
  }
}

async function commitSearchBudget(nextLimit, { forceRenderAll = false } = {}) {
  const seq = ++budgetSaveSeq;
  state.budgetError = "";
  state.budgetSaveState = "saving";
  state.budgetSaveMessage = "正在保存并生效…";
  updateBudgetFeedbackDom();

  const res = await api.setSearchDailyBudget(nextLimit);
  if (seq !== budgetSaveSeq) return;

  if (!res?.ok) {
    state.budgetSaveState = "error";
    state.budgetSaveMessage = res?.message || "保存失败，请确认本地服务正在运行。";
    updateBudgetFeedbackDom();
    return;
  }

  if (res.state) {
    state.app = res.state;
    applyRootAttributes(res.state);
  }
  if (state.usage) {
    state.usage = {
      ...state.usage,
      budget: res.data?.budget || { ...(state.usage.budget || {}), limit: nextLimit, unlimited: nextLimit === 0 },
      settings: { search_daily_budget: nextLimit },
    };
  }
  // 如果当前选择了 1 天或 30 天视图，顺便在后台刷新一次匹配当前天数的用量数据
  if (state.usageDays !== 7) {
    const refreshed = await api.getUsage(state.usageDays);
    if (seq === budgetSaveSeq && refreshed?.ok && refreshed.usage) {
      state.usage = refreshed.usage;
    }
  }
  if (seq !== budgetSaveSeq) return;

  state.budgetDraft = String(nextLimit);
  state.budgetSaveState = "saved";
  state.budgetSaveMessage = nextLimit === 0 ? "已设为不限制（即时生效）" : `已设为每日 ${fmtInt(nextLimit)} 次（即时生效）`;

  const active = document.activeElement;
  if (!forceRenderAll && active && active.id === "usage-bocha-budget") {
    const sectionNode = document.getElementById("usage-stats-panel");
    if (sectionNode) {
      const nextPanel = buildUsageStatsPanel();
      sectionNode.replaceWith(nextPanel);
    }
    updateBudgetFeedbackDom();
    return;
  }
  render();
}

async function loadUsageData(days = state.usageDays, { silent = false } = {}) {
  if (!silent) {
    state.usageLoading = true;
    state.usageError = "";
    render();
  }
  const res = await api.getUsage(days);
  state.usageLoading = false;
  if (res?.ok && res.usage) {
    state.usage = res.usage;
    state.usageError = "";
    if (days === 7 && state.app) state.app.usage = res.usage;
    syncBudgetDraftFromData();
    trackUsageForQuotaRefresh(res.usage);
  } else {
    state.usageError = res?.message || "无法获取本机用量数据。";
  }
  const active = document.activeElement;
  if (active && active.id === "usage-bocha-budget") {
    const sectionNode = document.getElementById("usage-stats-panel");
    if (sectionNode) sectionNode.replaceWith(buildUsageStatsPanel());
    updateBudgetFeedbackDom();
    return;
  }
  render();
}

function buildUsageStatsPanel() {
  const u = currentUsageData();
  const days = state.usageDays || 7;
  const rangeOptions = [
    [1, "今日"],
    [7, "近 7 天"],
    [30, "近 30 天"],
  ];

  const rangeGroup = el("div", {
    className: "usage-range-group",
    role: "radiogroup",
    "aria-label": "统计时间范围",
  }, rangeOptions.map(([d, label]) => el("button", {
    type: "button",
    className: "usage-range-btn",
    role: "radio",
    "aria-checked": String(days === d),
    text: label,
    onClick: () => {
      if (state.usageDays === d) return;
      state.usageDays = d;
      void loadUsageData(d);
    },
  })));

  const rangeLabel = days === 1 ? "今日" : `近 ${days} 天`;
  const featureHead = el("div", { className: "usage-range-head" }, [
    el("h3", { className: "usage-subhead", text: `${rangeLabel}分模块占比` }),
    rangeGroup,
  ]);

  const header = el("div", { className: "usage-section-head" }, [
    el("h2", { className: "panel-title", text: "用量" }),
    el("div", { className: "usage-toolbar" }, [
      el("button", {
        type: "button",
        className: "btn-text",
        disabled: state.usageLoading,
        text: state.usageLoading ? "刷新中…" : "刷新",
        onClick: () => void loadUsageData(state.usageDays),
      }),
    ]),
  ]);

  if (!u) {
    return el("section", { id: "usage-stats-panel", className: "panel" }, [
      header,
      featureHead,
      el("p", {
        className: "field-hint",
        text: state.usageError || (state.usageLoading ? "正在读取本机用量统计…" : "暂无用量统计。"),
      }),
    ]);
  }

  const todayLlm = u.today?.llm || {};
  const todaySearch = u.today?.search || {};
  const budget = u.budget || {};
  const searchUsed = Number(budget.used ?? todaySearch.requests ?? 0);
  const searchLimit = Number(budget.limit ?? DEFAULT_SEARCH_DAILY_BUDGET);
  const unlimited = budget.unlimited === true || searchLimit === 0;
  const searchRatio = !unlimited && searchLimit > 0 ? searchUsed / searchLimit : 0;
  const searchPct = !unlimited && searchLimit > 0 ? Math.min(100, Math.round(searchRatio * 100)) : 0;
  const searchTone = !unlimited && searchLimit > 0 ? (searchRatio >= 1 ? "err" : searchRatio >= 0.8 ? "warn" : "") : "";

  const tokenCard = el("div", { className: "metric-card" }, [
    el("div", { className: "metric-label" }, [
      el("span", { text: `今日模型 Token（${u.today?.day || ""}）` }),
    ]),
    el("div", { className: "metric-value", text: fmtInt(todayLlm.total_tokens || 0) }),
    el("div", {
      className: "metric-sub",
      text: `输入 ${fmtInt(todayLlm.prompt_cache_miss_tokens || 0)} · 缓存命中 ${fmtInt(todayLlm.prompt_cache_hit_tokens || 0)} · 输出 ${fmtInt(todayLlm.completion_tokens || 0)}`,
    }),
  ]);

  let bochaNotice = "";
  if (!unlimited && searchRatio >= 1) {
    bochaNotice = "今日检索额度已用完，可在下方调高上限或明日北京时间 0 点恢复，推荐观察本地统计不受影响。";
  } else if (!unlimited && searchRatio >= 0.8) {
    bochaNotice = "今日检索用量已达上限的 80%，接近上限后将暂停联网检索。";
  }

  const bochaChildren = [
    el("div", { className: "metric-label" }, [
      el("span", { text: `今日联网检索（${budget.day || u.today?.day || ""}）` }),
    ]),
    el("div", {
      className: "metric-value",
      text: unlimited ? `${fmtInt(searchUsed)} 次 · 不设限制` : `${fmtInt(searchUsed)} / ${fmtInt(searchLimit)} 次`,
    }),
  ];
  if (!unlimited && searchLimit > 0) {
    bochaChildren.push(
      el("div", {
        className: "quota-track usage-bocha-track",
        role: "progressbar",
        "aria-valuenow": searchPct,
        "aria-valuemin": 0,
        "aria-valuemax": 100,
      }, [
        setProgressWidth(el("div", { className: `quota-fill ${searchTone}` }), searchPct),
      ]),
    );
  }
  if (bochaNotice) {
    bochaChildren.push(el("p", { className: `quota-note ${searchTone}`, text: bochaNotice }));
  }

  const bochaCard = el("div", { className: `metric-card ${searchTone}` }, bochaChildren);

  const cardsGrid = el("div", { className: "usage-cards-grid" }, [tokenCard, bochaCard]);

  // 分模块占比
  const featureRows = Array.isArray(u.by_feature) ? u.by_feature : [];
  const totalRangeTokens = Number(u.totals?.llm?.total_tokens || 0);
  const totalRangeSearch = Number(u.totals?.search?.requests || 0);
  const featureBlock = [featureHead];
  if (!featureRows.length) {
    featureBlock.push(el("p", {
      className: "field-hint",
      text: `${rangeLabel}暂无模型或检索调用记录。`,
    }));
  } else {
    featureBlock.push(el("div", { className: "usage-breakdown-list" }, featureRows.map((row) => {
      const tokens = Number(row.llm?.total_tokens || 0);
      const searches = Number(row.search?.requests || 0);
      const share = totalRangeTokens > 0
        ? Math.round((tokens / totalRangeTokens) * 100)
        : totalRangeSearch > 0
          ? Math.round((searches / totalRangeSearch) * 100)
          : 0;
      const parts = [];
      if (tokens > 0 || row.llm?.requests > 0) parts.push(`${fmtInt(tokens)} Token`);
      if (searches > 0) parts.push(`${fmtInt(searches)} 次检索`);
      if (!parts.length && (row.llm?.cache_hits > 0 || row.search?.cache_hits > 0)) {
        parts.push(`缓存命中 ${fmtInt((row.llm?.cache_hits || 0) + (row.search?.cache_hits || 0))} 次`);
      }
      return el("div", { className: "usage-breakdown-item" }, [
        el("div", { className: "usage-breakdown-row" }, [
          el("span", { className: "usage-breakdown-name", text: USAGE_FEATURE_LABELS[row.feature] || row.feature }),
          el("span", { className: "usage-breakdown-nums", text: `${share}% · ${parts.join(" · ")}` }),
        ]),
        el("div", { className: "usage-bar-track" }, [
          setProgressWidth(el("div", { className: "usage-bar-fill" }), share),
        ]),
      ]);
    })));
  }

  // 按日趋势（days > 1 时展示）
  const trendBlock = [];
  const dailyRows = Array.isArray(u.daily) ? [...u.daily].reverse() : [];
  if (days > 1 && dailyRows.length) {
    trendBlock.push(el("h3", { className: "usage-subhead", text: `${rangeLabel}按日明细` }));
    trendBlock.push(el("div", { className: "usage-daily-wrap" }, [
      el("table", { className: "usage-daily-table" }, [
        el("thead", {}, [
          el("tr", {}, [
            el("th", { text: "日期" }),
            el("th", { className: "num", text: "模型 Token" }),
            el("th", { className: "num", text: "LLM 请求" }),
            el("th", { className: "num", text: "联网检索" }),
          ]),
        ]),
        el("tbody", {}, dailyRows.map((d) => el("tr", {}, [
          el("td", { text: d.day }),
          el("td", { className: "num", text: fmtInt(d.llm?.total_tokens || 0) }),
          el("td", { className: "num", text: fmtInt(d.llm?.requests || 0) }),
          el("td", { className: "num", text: fmtInt(d.search?.requests || 0) }),
        ]))),
      ]),
    ]));
  }

  return el("section", { id: "usage-stats-panel", className: "panel" }, [
    header,
    cardsGrid,
    ...featureBlock,
    ...trendBlock,
  ]);
}

function buildUsageBudgetPanel() {
  const limit = currentSearchLimit();
  const draftVal = state.budgetDraft === "" && state.budgetError === "" ? String(limit) : state.budgetDraft;

  const inputNode = el("input", {
    id: "usage-bocha-budget",
    className: `budget-input${state.budgetError ? " invalid" : ""}`,
    type: "number",
    min: "0",
    max: String(MAX_SEARCH_DAILY_BUDGET),
    step: "1",
    inputmode: "numeric",
    value: draftVal,
    "aria-describedby": "usage-budget-desc",
    "aria-invalid": state.budgetError ? "true" : "false",
    onInput: (e) => {
      state.budgetDraft = e.target.value;
      clearTimeout(budgetSaveTimer);
      const check = validateBudgetInput(e.target.value);
      if (!check.ok) {
        state.budgetError = check.message;
        state.budgetSaveState = "idle";
        state.budgetSaveMessage = "";
        updateBudgetFeedbackDom();
        return;
      }
      state.budgetError = "";
      if (check.value === currentSearchLimit()) {
        state.budgetSaveState = "idle";
        state.budgetSaveMessage = "";
        updateBudgetFeedbackDom();
        return;
      }
      state.budgetSaveState = "saving";
      state.budgetSaveMessage = "即将生效…";
      updateBudgetFeedbackDom();
      budgetSaveTimer = setTimeout(() => {
        void commitSearchBudget(check.value);
      }, 300);
    },
    onChange: (e) => {
      clearTimeout(budgetSaveTimer);
      const check = validateBudgetInput(e.target.value);
      if (!check.ok) {
        state.budgetError = check.message;
        updateBudgetFeedbackDom();
        return;
      }
      if (check.value !== currentSearchLimit()) {
        void commitSearchBudget(check.value);
      }
    },
    onBlur: (e) => {
      clearTimeout(budgetSaveTimer);
      const trimmed = String(e.target.value ?? "").trim();
      if (!trimmed) {
        state.budgetDraft = String(currentSearchLimit());
        state.budgetError = "";
        state.budgetSaveState = "idle";
        state.budgetSaveMessage = "";
        render();
        return;
      }
      const check = validateBudgetInput(trimmed);
      if (check.ok && check.value !== currentSearchLimit()) {
        void commitSearchBudget(check.value, { forceRenderAll: true });
      }
    },
    onKeydown: (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        clearTimeout(budgetSaveTimer);
        const check = validateBudgetInput(e.target.value);
        if (!check.ok) {
          state.budgetError = check.message;
          updateBudgetFeedbackDom();
          return;
        }
        void commitSearchBudget(check.value);
      }
    },
  });

  let feedbackCls = "budget-feedback";
  let feedbackText = limit === 0 ? "当前：不设限制" : `当前：每日 ${fmtInt(limit)} 次`;
  if (state.budgetError) {
    feedbackCls += " err";
    feedbackText = state.budgetError;
  } else if (state.budgetSaveState === "saving") {
    feedbackText = "正在保存并生效…";
  } else if (state.budgetSaveState === "saved" && state.budgetSaveMessage) {
    feedbackCls += " ok";
    feedbackText = state.budgetSaveMessage;
  } else if (state.budgetSaveState === "error" && state.budgetSaveMessage) {
    feedbackCls += " err";
    feedbackText = state.budgetSaveMessage;
  }

  return el("section", { id: "usage-budget-panel", className: "panel" }, [
    el("h2", { className: "panel-title", text: "每日额度上限设置" }),
    el("div", { className: "field usage-budget-field" }, [
      el("label", { for: "usage-bocha-budget", text: "每日检索总上限" }),
      el("div", { className: "budget-control-row" }, [
        inputNode,
        el("span", { className: "budget-unit", text: "次 / 日" }),
        limit !== DEFAULT_SEARCH_DAILY_BUDGET ? el("button", {
          type: "button",
          className: "btn-text",
          text: `恢复默认 (${DEFAULT_SEARCH_DAILY_BUDGET})`,
          onClick: () => {
            clearTimeout(budgetSaveTimer);
            state.budgetDraft = String(DEFAULT_SEARCH_DAILY_BUDGET);
            void commitSearchBudget(DEFAULT_SEARCH_DAILY_BUDGET, { forceRenderAll: true });
          },
        }) : null,
        el("span", { id: "usage-budget-feedback", className: feedbackCls, role: "status", text: feedbackText }),
      ]),
    ]),
  ]);
}

function buildRelayQuotaPanel() {
  const appState = state.app;
  const cfg = appState.config || {};
  if (cfg.mode !== "relay" || !cfg.relay?.loggedIn) return null;
  const quota = appState.quota;
  const used = quota ? Number(quota.used_today || 0) : 0;
  const limit = quota ? Number(quota.daily_limit || 100) : 100;
  const remaining = quota ? Number(quota.remaining_today ?? Math.max(0, limit - used)) : limit;
  const ratio = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const low = limit > 0 && quota && remaining / limit < 0.1;
  const activeModel = quota?.model || cfg.relay.model || "—";
  const deepseekEnabled = quota ? quota.deepseek_search_enabled === true : cfg.relay.deepseekSearchEnabled === true;
  const kv = (key, value) => el("div", { className: "kv-line" }, [
    el("span", { className: "kv-k", text: key }),
    el("span", { className: "kv-v", text: value }),
  ]);
  return el("section", { id: "usage-relay-panel", className: "panel" }, [
    el("div", { className: "quota-head" }, [
      el("span", { style: "font-weight:600", text: "远程账号今日额度" }),
      el("span", {
        className: "quota-num",
        text: quota
          ? `已用 ${fmtCredits(used)} / ${fmtCredits(limit)} · 剩余 ${fmtCredits(remaining)}`
          : "正在读取…",
      }),
    ]),
    el("div", { className: "quota-track", role: "progressbar", "aria-valuenow": ratio, "aria-valuemin": 0, "aria-valuemax": 100 }, [
      setProgressWidth(el("div", { className: `quota-fill ${low ? "warn" : ""}` }), ratio),
    ]),
    kv("当前模型", activeModel),
    kv("模型调用", `${fmtInt(quota?.llm_count_today || 0)} 次`),
    kv("博查检索", `${fmtInt(quota?.bocha_count_today || 0)} 次`),
    kv("DeepSeek 补查", deepseekEnabled ? `${fmtInt(quota?.deepseek_search_count_today || 0)} 次（已启用）` : "未启用"),
    low
      ? el("p", { className: "quota-note warn", text: "额度即将用完。" })
      : null,
    el("div", { className: "btn-row" }, [
      el("button", {
        type: "button",
        className: "btn",
        disabled: state.busy,
        text: "刷新额度",
        onClick: () => void runAction("正在刷新额度", async () => {
          state.lastRelayQuotaRefreshAt = Date.now();
          const res = await api.relayRefreshQuota();
          if (!res.ok) setNotice("err", res.message || "刷新额度失败");
          return res;
        }),
      }),
    ]),
  ]);
}

function renderUsagePage() {
  const appState = state.app;
  const host = appState.serverHost || {};
  const nodes = [
    renderNotice(),
    el("h1", { className: "page-title", text: "用量与额度" }),
  ];
  const relayQuotaPanel = buildRelayQuotaPanel();
  if (relayQuotaPanel) nodes.push(relayQuotaPanel);

  if (host.state !== "running") {
    nodes.push(el("section", { className: "panel" }, [
      el("h2", { className: "panel-title", text: "本地服务未运行" }),
      el("p", { className: "field-hint usage-offline-hint", text: "本地服务启动后即可查看用量统计并调整每日检索总上限。" }),
      el("button", {
        type: "button",
        className: "btn btn-primary",
        disabled: state.busy,
        text: "重启本地服务",
        onClick: () => void runAction("正在重启本地服务…", () => api.restartLocalServer()),
      }),
    ]));
    return nodes;
  }

  nodes.push(buildUsageStatsPanel(), buildUsageBudgetPanel());
  return nodes;
}

function fmtBytes(bytes) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return "0 B";
  if (n >= 1024 * 1024 * 1024) return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${Math.round(n)} B`;
}

function asrStateDisplay(asr) {
  if (!asr?.installed && asr?.supported === false) {
    return ["err", "当前平台暂不支持", "当前平台暂不支持本地语音增强"];
  }
  if (!asr?.installed) return ["muted", "未安装", "尚未下载增强包"];
  if (!asr.enabled) return ["muted", "已关闭", "已关闭，当前仅使用视频自带 CC 字幕"];
  if (asr.state === "running") {
    return ["ok", "正在本机转写", asr.currentVideo?.title ? `${asr.currentVideo.bvid} · ${asr.currentVideo.title}` : (asr.currentVideo?.bvid || "运行中")];
  }
  if (asr.state === "permission_needed") return ["warn", "需要系统权限", asr.reason || "请授予系统音频录制权限"];
  if (asr.state === "paused_high_speed") return ["warn", "高倍速已暂停", asr.reason || "倍速大于 1.5x 时自动暂停以保障识别准确度"];
  if (asr.state === "paused_multi_audible") return ["warn", "多标签页已暂停", asr.reason || "检测到多个发声标签页，已暂停避免串音"];
  if (asr.state === "paused_global") return ["warn", "全局已暂停", "AI Watcher 处于暂停采集状态"];
  if (asr.state === "skipped_has_cc") return ["ok", "已跳过（有官方字幕）", "当前视频已检测到 CC 字幕，自动跳过语音转写"];
  if (asr.state === "unsupported") return ["err", "当前系统不支持", asr.reason || "当前系统暂不支持进程音频回环"];
  return ["ok", "待命中", asr.reason || "等待无字幕 B 站视频播放"];
}

function openUninstallAsrDialog() {
  lastFocusBeforeModal = document.activeElement;
  confirmTitle.textContent = "卸载本地语音增强包";
  confirmDesc.textContent = "将删除本机已下载的语音模型与推理引擎文件，释放磁盘空间，后续可随时重新下载。已生成的核验记录不受影响。";
  confirmOk.textContent = "确认卸载";
  confirmOk.dataset.action = "uninstall-asr";
  confirmBackdrop.hidden = false;
  confirmCancel.focus();
}

function renderAsrPage() {
  const appState = state.app;
  const asr = appState.asr || {};
  const nodes = [];
  nodes.push(renderNotice());
  nodes.push(el("h1", { className: "page-title", text: "本地语音增强（可选）" }));
  nodes.push(el("section", { className: "panel" }, [
    el("h2", { className: "panel-title", text: "功能说明" }),
    el("p", { style: "margin:0", text: "实时识别视频语音，转为可用于核验和解读的文字素材。" }),
  ]));

  if (asr.supported === false) {
    nodes.push(el("div", { className: "notice warn", role: "status", text: "当前平台暂不支持本地语音增强" }));
  }

  // 状态与开关卡片
  const statusItems = [];
  if (asr.installed && asr.enabled) {
    const [tone, badgeLabel, badgeMeta] = asrStateDisplay(asr);
    statusItems.push(el("div", { className: "status-rows", style: "margin-bottom:10px" }, [
      statusRow("运行状态", tone, badgeLabel, badgeMeta),
    ]));
  }

  if (asr.installed) {
    statusItems.push(el("div", { className: "asr-toggle-row" }, [
      el("div", {}, [
        el("div", { style: "font-weight:600", text: "自动为无字幕 B 站视频开启本地转写" }),
        el("div", {
          className: "field-hint",
          text: "有官方字幕、多标签发声或倍速 > 1.5x 时自动跳过/暂停。",
        }),
      ]),
      el("button", {
        type: "button",
        className: asr.enabled ? "btn" : "btn btn-primary",
        disabled: state.busy,
        text: asr.enabled ? "关闭语音增强" : "开启语音增强",
        onClick: () => void runAction(asr.enabled ? "正在关闭语音增强…" : "正在开启语音增强…", async () => {
          const res = await api.asrSetEnabled(!asr.enabled);
          if (res.ok) setSectionNotice("asr-toggle", "ok", !asr.enabled ? "已开启本地语音转写。" : "已关闭本地语音转写，完整回退为页面字幕模式。");
          return res;
        }),
      }),
    ]));

    if (asr.segmentsCount > 0) {
      statusItems.push(el("p", {
        className: "field-hint",
        style: "margin-top:8px",
        text: `本次运行已本地转写 ${fmtInt(asr.segmentsCount)} 句语音文本。`,
      }));
    }

    if (asr.state === "permission_needed" && appState.platform === "darwin") {
      statusItems.push(el("div", { className: "notice warn", style: "margin-top:10px" }, [
        "macOS 需要「屏幕与系统音频录制」权限才能捕获浏览器音频。请在系统设置中勾选 AI Watcher（或开发终端）后重试。",
        el("div", { className: "btn-row", style: "margin-top:8px" }, [
          el("button", {
            type: "button",
            className: "btn",
            text: "打开系统音频权限设置",
            onClick: () => void api.asrOpenPermissionSettings(),
          }),
        ]),
      ]));
    }
  } else {
    statusItems.push(el("p", {
      className: "field-hint",
      style: "margin:0",
      text: "未安装时不占用内存与 CPU。",
    }));
  }

  if (asr.lastError) {
    statusItems.push(el("div", { className: "notice err", style: "margin-top:10px", text: `最近错误：${asr.lastError}` }));
  }

  nodes.push(el("section", { className: "panel" }, [
    el("h2", { className: "panel-title", text: "语音转写开关与实时状态" }),
    ...statusItems,
    renderSectionNotice("asr-toggle"),
  ]));

  // 增强包下载与管理卡片
  const pkgBody = [];
  if (asr.downloading) {
    const prog = asr.downloadProgress || {};
    const pct = Number(prog.percent || 0);
    const speedText = prog.bytesPerSec > 0 ? ` · ${fmtBytes(prog.bytesPerSec)}/s` : "";
    const phaseText = prog.phase === "verifying"
      ? "正在校验 SHA-256 哈希…"
      : prog.phase === "extracting"
        ? "正在解压开源组件…"
        : `正在下载 ${fmtBytes(prog.receivedBytes)} / ${fmtBytes(prog.totalBytes)}${speedText}`;
    pkgBody.push(
      el("div", { className: "quota-head" }, [
        el("span", { style: "font-weight:600", text: phaseText }),
        el("span", { className: "quota-num", text: `${pct}%` }),
      ]),
      el("div", { className: "quota-track", role: "progressbar", "aria-valuenow": pct, "aria-valuemin": 0, "aria-valuemax": 100 }, [
        setProgressWidth(el("div", { className: "quota-fill" }), pct),
      ]),
      el("div", { className: "btn-row" }, [
        el("button", {
          type: "button",
          className: "btn",
          text: "取消下载（保留断点）",
          onClick: () => void api.asrCancelDownload().then((res) => {
            if (res?.state) state.app = res.state;
            setSectionNotice("asr-pkg", "info", "已暂停下载，保留已下载断点。");
            render();
          }),
        }),
      ]),
    );
  } else if (asr.installed) {
    pkgBody.push(
      el("div", { className: "kv-line" }, [
        el("span", { className: "kv-k", text: "增强包版本" }),
        el("span", { className: "kv-v", text: `v${asr.version || "1.0.0"} · ${asr.platformKey || ""}` }),
      ]),
      el("div", { className: "kv-line" }, [
        el("span", { className: "kv-k", text: "开源组件" }),
        el("span", { className: "kv-v", text: asr.modelName || "SenseVoice-Small (int8) + Silero-VAD" }),
      ]),
      el("div", { className: "kv-line" }, [
        el("span", { className: "kv-k", text: "占用空间" }),
        el("span", { className: "kv-v", text: fmtBytes(asr.sizeBytes) }),
      ]),
      el("div", { className: "btn-row" }, [
        el("button", {
          type: "button",
          className: "btn btn-danger",
          disabled: state.busy,
          text: "卸载模型包…",
          onClick: () => openUninstallAsrDialog(),
        }),
        el("button", {
          type: "button",
          className: "btn",
          disabled: state.busy,
          text: "从本地归档覆盖更新…",
          onClick: () => void runAction("正在导入增强包…", async () => {
            const res = await api.asrPickAndImport();
            if (res.canceled) return res;
            if (res.ok) setSectionNotice("asr-pkg", "ok", "已安装本地语音增强包并自动启用。");
            else setSectionNotice("asr-pkg", "err", res.message || "导入增强包失败");
            return res;
          }),
        }),
      ]),
    );
  } else {
    pkgBody.push(
      el("p", { style: "margin:0 0 8px", text: "约 230 MB，仅下载一次，支持断点续传。" }),
      el("details", { className: "guide-item" }, [
        el("summary", { text: "了解详情" }),
        el("ul", { className: "asr-spec-list", style: "margin:8px 0 4px" }, [
          el("li", { text: "推理引擎：sherpa-onnx（Apache-2.0，纯 CPU 实时识别）" }),
          el("li", { text: "语音识别模型：SenseVoice-Small int8（Apache-2.0，支持中文与中英混读）" }),
          el("li", { text: "人声端点检测：Silero-VAD（MIT，过滤纯音乐与静音停顿）" }),
          el("li", { text: "完整性校验：下载后自动校验 SHA-256 哈希" }),
        ]),
      ]),
      el("p", {
        className: "field-hint",
        style: "margin:10px 0 0",
        text: asr.effectiveMirrorUrl
          ? `下载源：${asr.effectiveMirrorUrl}`
          : "当前未配置远程服务器地址，可在下方填写镜像地址或导入本地归档文件。",
      }),
      el("div", { className: "btn-row" }, [
        el("button", {
          type: "button",
          className: "btn btn-primary",
          disabled: state.busy || !asr.effectiveMirrorUrl || asr.supported === false,
          text: "下载并启用增强包",
          onClick: () => {
            void runAction("正在下载语音增强包…", async () => {
              const res = await api.asrDownload();
              if (res?.ok) setSectionNotice("asr-pkg", "ok", "语音增强包安装完成，已自动开启本地语音转写。");
              else if (res?.aborted) setSectionNotice("asr-pkg", "info", "已取消下载。");
              else setSectionNotice("asr-pkg", "err", res?.message || "下载增强包失败");
              return res;
            });
          },
        }),
        el("button", {
          type: "button",
          className: "btn",
          disabled: state.busy,
          text: "导入本地归档文件…",
          onClick: () => void runAction("正在导入增强包…", async () => {
            const res = await api.asrPickAndImport();
            if (res.canceled) return res;
            if (res.ok) setSectionNotice("asr-pkg", "ok", "已安装本地语音增强包并自动启用。");
            else setSectionNotice("asr-pkg", "err", res.message || "导入增强包失败");
            return res;
          }),
        }),
        el("button", {
          type: "button",
          className: "btn-text",
          disabled: state.busy || state.asrChecking || !asr.effectiveMirrorUrl || asr.supported === false,
          text: state.asrChecking ? "检查中…" : "检查服务器版本",
          onClick: async () => {
            state.asrChecking = true;
            render();
            try {
              const res = await api.asrCheckManifest();
              if (res.ok && res.manifest?.bundle) {
                const b = res.manifest.bundle;
                setSectionNotice("asr-pkg", "ok", `服务器当前版本 v${b.version}（${fmtBytes(b.size_bytes)}，SHA-256 ${String(b.sha256 || "").slice(0, 10)}…）`);
              } else {
                setSectionNotice("asr-pkg", "warn", res.message || `服务器暂未提供 ${asr.platformKey || "当前平台"} 的增强包`);
              }
            } finally {
              state.asrChecking = false;
              render();
            }
          },
        }),
      ]),
    );
  }

  nodes.push(el("section", { className: "panel" }, [
    el("h2", { className: "panel-title", text: "增强包下载与管理" }),
    ...pkgBody,
    renderSectionNotice("asr-pkg"),
  ]));

  // 高级：镜像地址覆盖
  const mirrorDetails = el("details", { open: state.asrMirrorOpen || undefined }, [
    el("summary", {
      text: "增强包镜像地址（高级 / 自建服务器）",
      onClick: (e) => {
        e.preventDefault();
        state.asrMirrorOpen = !state.asrMirrorOpen;
        if (state.asrMirrorOpen && !state.asrMirrorDraft) {
          state.asrMirrorDraft = asr.mirrorUrlOverride || asr.effectiveMirrorUrl || "";
        }
        render();
      },
    }),
    el("div", { style: "margin-top:10px" }, [
      el("div", { className: "field" }, [
        el("label", { for: "asr-mirror-input", text: "增强包服务器基础 URL" }),
        el("input", {
          id: "asr-mirror-input",
          type: "url",
          placeholder: appState.config?.relay?.effectiveUrl || "https://aiwatcher.wubingchen.com",
          value: state.asrMirrorDraft,
          onInput: (e) => { state.asrMirrorDraft = e.target.value; },
          onChange: (e) => { state.asrMirrorDraft = e.target.value; },
        }),
        el("p", { className: "field-hint", text: "留空则沿用远程服务地址。" }),
      ]),
      el("div", { className: "btn-row" }, [
        el("button", {
          type: "button",
          className: "btn btn-primary",
          disabled: state.busy,
          text: "保存地址",
          onClick: () => void runAction("正在保存镜像地址…", async () => {
            const inputEl = document.getElementById("asr-mirror-input");
            if (inputEl) state.asrMirrorDraft = inputEl.value;
            const res = await api.asrSetMirrorUrl(state.asrMirrorDraft);
            if (!res.ok) setSectionNotice("asr-mirror", "err", res.message || "保存失败");
            else setSectionNotice("asr-mirror", "ok", "已保存增强包镜像地址。");
            return res;
          }),
        }),
        el("button", {
          type: "button",
          className: "btn",
          disabled: state.busy,
          text: "恢复随远程服务",
          onClick: () => void runAction("正在恢复默认下载源…", async () => {
            state.asrMirrorDraft = "";
            const res = await api.asrSetMirrorUrl("");
            if (res.ok) setSectionNotice("asr-mirror", "ok", "已恢复默认增强包下载源。");
            return res;
          }),
        }),
      ]),
      renderSectionNotice("asr-mirror"),
    ]),
  ]);

  nodes.push(el("section", { className: "panel" }, [mirrorDetails]));
  return nodes;
}

function renderExtensionPage() {
  const appState = state.app;
  const sync = appState.extensionSync || {};
  const extDir = appState.paths?.extensionDir || "";
  const showFolderLabel = getShowFolderLabel(appState.platform);
  const locateGuide = getLocateFolderGuide(appState.platform);
  const st = appState.serverStatus;
  const extSeen = st?.extension_last_seen_at;

  let syncText = "";
  let syncClass = "";
  if (sync.status === "updated") {
    syncText = `已更新到 v${sync.version}，请在浏览器扩展页点击「重新加载」`;
    syncClass = "notice warn";
  } else if (sync.status === "error") {
    syncText = `更新未完成${sync.version ? `（仍在使用 v${sync.version}）` : ""}：${sync.error || "复制扩展文件失败"}`;
    syncClass = "notice err";
  }

  return [
    renderNotice(),
    el("h1", { className: "page-title", text: "浏览器扩展" }),

    el("section", { className: "panel" }, [
      el("div", { style: "font-weight:600", text: "扩展文件夹" }),
      el("div", { className: "mono-path", text: extDir }),
      el("div", { className: "btn-row", style: "margin-top:4px" }, [
        el("button", {
          type: "button",
          className: "btn btn-primary",
          text: showFolderLabel,
          onClick: () => void api.openPath("extension"),
        }),
        el("button", {
          type: "button",
          className: "btn",
          text: "复制路径",
          onClick: () => void copyWithToast(extDir, "已复制扩展文件夹路径。", "ext-folder"),
        }),
        sync.status === "error" ? el("button", {
          type: "button",
          className: "btn",
          text: "重试同步",
          onClick: () => void runAction("正在重试同步扩展…", () => api.syncExtension()),
        }) : null,
      ]),
      renderSectionNotice("ext-folder"),
      syncText ? el("p", { className: syncClass, style: "margin-top:10px", text: syncText }) : null,
    ]),

    el("section", { className: "panel" }, [
      el("ol", { className: "steps-list" }, [
        el("li", { className: "step-item" }, [
          el("span", { className: "step-num", text: "1" }),
          el("div", {}, [
            el("span", { text: "在 Chrome 或 Edge 地址栏打开 " }),
            el("code", { style: "font-family:var(--font-mono)", text: "chrome://extensions" }),
            " ",
            el("button", {
              type: "button",
              className: "btn-text",
              text: "复制地址",
              onClick: () => void copyWithToast("chrome://extensions", "已复制 chrome://extensions，请粘贴到浏览器地址栏打开。", "ext-steps"),
            }),
          ]),
        ]),
        el("li", { className: "step-item" }, [
          el("span", { className: "step-num", text: "2" }),
          el("div", { text: "开启「开发者模式」（Chrome 在右上角，Edge 在左侧边栏）" }),
        ]),
        el("li", { className: "step-item" }, [
          el("span", { className: "step-num", text: "3" }),
          el("div", { text: "把上面的扩展文件夹拖进页面，或点「加载已解压的扩展程序」选择该文件夹" }),
        ]),
      ]),
      renderSectionNotice("ext-steps"),
      makeGuideDiagrams(),
      el("p", { className: "field-hint", style: "margin-top:8px", text: "示意图仅供参考，请以浏览器实际界面为准。" }),
    ]),

    el("section", { className: "panel" }, [
      el("details", { className: "guide-item" }, [
        el("summary", { text: locateGuide.title }),
        el("div", { className: "locate-tips", style: "margin-top:8px" }, [
          el("p", { style: "margin:0 0 6px", text: locateGuide.dragTip }),
          el("p", { style: "margin:0 0 6px", text: locateGuide.pickerTip }),
          el("p", { className: "field-hint", style: "margin:0", text: locateGuide.hiddenNote }),
        ]),
      ]),
    ]),
  ];
}

function syncGoalDraftFromDom() {
  const textEl = document.getElementById("ext-goal-text");
  const modeEl = document.getElementById("ext-goal-intent");
  if (textEl) state.goalDraft = textEl.value;
  if (modeEl) state.goalMode = modeEl.value;
}

function renderExtensionSettingsPage() {
  const appState = state.app;
  const host = appState.serverHost || {};
  const ext = appState.extensionSettings || {};
  const goal = ext.goal || null;
  const verify = ext.verify || { mode: "standard", muted_kinds: [] };
  const currentMode = Object.hasOwn(VERIFY_MODES, verify.mode) ? verify.mode : "standard";
  const mutedSet = new Set(Array.isArray(verify.muted_kinds) ? verify.muted_kinds : []);
  const paused = ext.paused === true || appState.serverStatus?.paused === true;

  const nodes = [
    renderNotice(),
    el("h1", { className: "page-title", text: "扩展设置" }),
  ];

  if (host.state !== "running") {
    nodes.push(el("section", { className: "panel" }, [
      el("h2", { className: "panel-title", text: "本地服务未运行" }),
      el("p", { className: "field-hint usage-offline-hint", text: "本地服务启动后即可管理扩展目标、护航模式与数据导出。" }),
      el("button", {
        type: "button",
        className: "btn btn-primary",
        disabled: state.busy,
        text: "重启本地服务",
        onClick: () => void runAction("正在重启本地服务…", () => api.restartLocalServer()),
      }),
    ]));
    return nodes;
  }

  // 1. 我的目标
  const goalChildren = [el("h2", { className: "panel-title", text: "我的目标" })];
  if (!state.goalEditing) {
    if (goal?.present) {
      const modeEntry = INTENT_MODES.find(([v]) => v === goal.intent_mode);
      goalChildren.push(el("p", { className: "ext-goal-text", text: goal.text || goal.goal_text || "" }));
      if (modeEntry) {
        goalChildren.push(el("span", { className: "ext-goal-mode", text: modeEntry[1] }));
      }
      if (goal.analysis_pending) {
        goalChildren.push(el("p", { className: "field-hint", text: "正在更新目标对照…" }));
      } else if (goal.unmatched_hint) {
        goalChildren.push(el("p", { className: "field-hint", text: goal.unmatched_hint }));
      }
    } else {
      goalChildren.push(el("p", {
        className: "field-hint",
        style: "margin:0",
        text: "尚未设置浏览目标。设置后可在 B 站抽屉的「推荐观察」查看推荐内容与目标的对照。",
      }));
    }
    const goalBtnRow = [
      el("button", {
        type: "button",
        className: goal?.present ? "btn" : "btn btn-primary",
        disabled: state.busy,
        text: goal?.present ? "修改目标" : "设置目标",
        onClick: () => {
          state.goalEditing = true;
          state.goalDraft = goal?.text || goal?.goal_text || "";
          state.goalMode = goal?.intent_mode || "relax";
          setNotice(null, "");
          render();
          document.getElementById("ext-goal-text")?.focus();
        },
      }),
    ];
    if (goal?.present) {
      goalBtnRow.push(el("button", {
        type: "button",
        className: "btn",
        disabled: state.busy,
        text: "清除目标",
        onClick: () => openClearGoalDialog(),
      }));
    }
    goalChildren.push(el("div", { className: "btn-row" }, goalBtnRow));
  } else {
    const intentSelect = el("select", {
      id: "ext-goal-intent",
      name: "intent_mode",
      disabled: state.busy,
      onChange: (e) => { state.goalMode = e.target.value; },
    }, INTENT_MODES.map(([val, label]) => el("option", {
      value: val,
      selected: state.goalMode === val ? "selected" : undefined,
      text: label,
    })));
    intentSelect.value = state.goalMode || "relax";

    const goalTextarea = el("textarea", {
      id: "ext-goal-text",
      name: "goal_text",
      rows: "3",
      placeholder: "例如：两周内搞懂注意力机制",
      disabled: state.busy,
      onInput: (e) => { state.goalDraft = e.target.value; },
      onChange: (e) => { state.goalDraft = e.target.value; },
    });
    goalTextarea.value = state.goalDraft;

    goalChildren.push(
      el("div", { className: "field" }, [
        el("label", { for: "ext-goal-text", text: "想看什么" }),
        goalTextarea,
      ]),
      el("div", { className: "field" }, [
        el("label", { for: "ext-goal-intent", text: "浏览意图" }),
        intentSelect,
      ]),
      el("div", { className: "btn-row" }, [
        el("button", {
          type: "button",
          className: "btn btn-primary",
          disabled: state.busy,
          text: state.busy ? "正在保存…" : "保存目标",
          onClick: () => {
            syncGoalDraftFromDom();
            const text = state.goalDraft.trim();
            if (!text) {
              setSectionNotice("ext-goal", "err", "请输入目标内容。");
              render();
              document.getElementById("ext-goal-text")?.focus();
              return;
            }
            const intent = state.goalMode || "relax";
            void runAction("正在保存目标…", async () => {
              const res = await api.saveGoal({ goal_text: text, intent_mode: intent });
              if (res?.ok) {
                state.goalEditing = false;
                state.goalDraft = "";
                setSectionNotice("ext-goal", "ok", "目标已保存并同步到扩展。");
              } else {
                setSectionNotice("ext-goal", "err", res?.message || "保存目标失败，草稿已保留。");
              }
              return res;
            });
          },
        }),
        el("button", {
          type: "button",
          className: "btn",
          disabled: state.busy,
          text: "取消",
          onClick: () => {
            state.goalEditing = false;
            setSectionNotice("ext-goal", null, "");
            render();
          },
        }),
      ]),
    );
  }
  goalChildren.push(renderSectionNotice("ext-goal"));
  nodes.push(el("section", { className: "panel" }, goalChildren));

  // 2. 核验护航模式
  const modeEntries = Object.entries(VERIFY_MODES);
  const modeGroup = el("div", {
    className: "segmented",
    role: "radiogroup",
    "aria-label": "核验护航模式",
    style: "margin-bottom:8px",
  });
  modeEntries.forEach(([modeKey, meta], idx) => {
    const active = currentMode === modeKey;
    modeGroup.appendChild(el("button", {
      type: "button",
      className: "seg-btn",
      role: "radio",
      "aria-checked": String(active),
      tabindex: active ? "0" : "-1",
      disabled: state.busy,
      text: meta.label,
      onClick: () => {
        if (currentMode === modeKey) return;
        void runAction("正在切换护航模式…", async () => {
          const res = await api.setVerifySettings({ mode: modeKey });
          if (res?.ok) setSectionNotice("ext-verify-mode", "ok", `已切换为「${meta.label}」护航模式。`);
          else setSectionNotice("ext-verify-mode", "err", res?.message || "切换护航模式失败");
          return res;
        });
      },
      onKeydown: (e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        const nextIdx = e.key === "ArrowRight" ? (idx + 1) % modeEntries.length : (idx + modeEntries.length - 1) % modeEntries.length;
        const [nextKey, nextMeta] = modeEntries[nextIdx];
        void runAction("正在切换护航模式…", async () => {
          const res = await api.setVerifySettings({ mode: nextKey });
          if (res?.ok) setSectionNotice("ext-verify-mode", "ok", `已切换为「${nextMeta.label}」护航模式。`);
          else setSectionNotice("ext-verify-mode", "err", res?.message || "切换护航模式失败");
          return res;
        });
      },
    }));
  });
  nodes.push(el("section", { className: "panel" }, [
    el("h2", { className: "panel-title", text: "核验护航模式" }),
    modeGroup,
    renderSectionNotice("ext-verify-mode"),
  ]));

  // 3. 事实核验提醒（允许自动展开的说法）
  const kindChips = VERIFY_CLAIM_KINDS.map(([kindKey, kindLabel]) => {
    const allowed = !mutedSet.has(kindKey);
    return el("label", { className: "ext-kind-chip" }, [
      el("input", {
        type: "checkbox",
        value: kindKey,
        checked: allowed ? "checked" : undefined,
        disabled: state.busy,
        onChange: (e) => {
          const nextMuted = new Set(mutedSet);
          if (e.target.checked) nextMuted.delete(kindKey);
          else nextMuted.add(kindKey);
          const ordered = VERIFY_CLAIM_KINDS.map(([k]) => k).filter((k) => nextMuted.has(k));
          void runAction("正在保存提醒设置…", async () => {
            const res = await api.setVerifySettings({ muted_kinds: ordered });
            if (res?.ok) setSectionNotice("ext-verify-kinds", "ok", "事实核验提醒设置已保存。");
            else setSectionNotice("ext-verify-kinds", "err", res?.message || "保存提醒设置失败");
            return res;
          });
        },
      }),
      el("span", { text: kindLabel }),
    ]);
  });
  nodes.push(el("section", { className: "panel" }, [
    el("h2", { className: "panel-title", text: "事实核验提醒" }),
    el("p", { style: "margin:0 0 6px;font-weight:600", text: "允许自动展开的说法" }),
    el("div", { className: "ext-kind-grid" }, kindChips),
    renderSectionNotice("ext-verify-kinds"),
  ]));

  if (ext.perspectives) nodes.push(el("section", { className: "panel" }, [
    el("h2", { className: "panel-title", text: "事件与视角" }),
    el("label", { className: "ext-kind-chip" }, [
      el("input", {
        type: "checkbox", checked: ext.perspectives.auto_enabled ? "checked" : undefined, disabled: state.busy,
        onChange: (e) => {
          const enabled = e.target.checked;
          void runAction("正在保存自动分析设置…", async () => {
            const res = await api.setPerspectiveSettings(enabled);
            setSectionNotice("ext-perspectives", res?.ok ? "ok" : "err",
              res?.ok ? "自动分析设置已保存。" : res?.message || "自动分析设置保存失败。");
            return res;
          });
        },
      }),
      el("span", { text: "自动分析" }),
    ]),
    renderSectionNotice("ext-perspectives"),
  ]));

  // 3.5 连续浏览提醒
  const currentReminder = currentBrowseReminder(appState);
  const reminderDraftVal = state.browseReminderDraft === "" ? String(currentReminder) : state.browseReminderDraft;

  const commitBrowseReminder = (mins) => {
    const num = Number(mins);
    if (!Number.isInteger(num) || num < 0 || num > BROWSE_REMINDER_MAX) {
      setSectionNotice("ext-browse-reminder", "err", `请输入 0 到 ${BROWSE_REMINDER_MAX} 之间的整数分钟（0 表示关闭）。`);
      render();
      return;
    }
    state.browseReminderDraft = String(num);
    void runAction("正在保存连续浏览提醒…", async () => {
      const res = await api.setDisplaySettings({ browseReminderMinutes: num });
      if (res?.ok) {
        setSectionNotice("ext-browse-reminder", "ok", num === 0 ? "已关闭连续浏览提醒。" : `已设定连续浏览 B 站满 ${num} 分钟提醒。`);
      } else {
        setSectionNotice("ext-browse-reminder", "err", res?.message || "保存连续浏览提醒失败");
      }
      return res;
    });
  };

  const reminderInput = el("input", {
    id: "ext-browse-reminder-input",
    className: "num-input",
    type: "number",
    min: "0",
    max: String(BROWSE_REMINDER_MAX),
    step: "1",
    inputmode: "numeric",
    value: reminderDraftVal,
    disabled: state.busy,
    "aria-label": "连续浏览提醒分钟数",
    onInput: (e) => { state.browseReminderDraft = e.target.value; },
    onKeydown: (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        commitBrowseReminder(e.target.value.trim());
      }
    },
  });

  nodes.push(el("section", { className: "panel" }, [
    el("h2", { className: "panel-title", text: "连续浏览提醒" }),
    el("div", { className: "preset-pills", role: "group", "aria-label": "常用提醒时长" },
      BROWSE_REMINDER_PRESETS.map((mins) => el("button", {
        type: "button",
        className: "preset-pill",
        "aria-pressed": String(currentReminder === mins),
        disabled: state.busy,
        text: mins === 0 ? "关闭" : `${mins} 分钟`,
        onClick: () => commitBrowseReminder(mins),
      })),
    ),
    el("div", { className: "slider-control-row" }, [
      el("label", { for: "ext-browse-reminder-input", className: "field-hint", style: "margin:0", text: "自定义时长：" }),
      el("span", { className: "num-input-wrap" }, [
        reminderInput,
        el("span", { className: "budget-unit", text: "分钟" }),
      ]),
      el("button", {
        type: "button",
        className: "btn",
        disabled: state.busy,
        text: "保存",
        onClick: () => {
          const domVal = document.getElementById("ext-browse-reminder-input")?.value ?? state.browseReminderDraft;
          commitBrowseReminder(String(domVal).trim());
        },
      }),
    ]),
    renderSectionNotice("ext-browse-reminder"),
  ]));

  // 4. 采集控制与数据导出
  nodes.push(el("section", { className: "panel" }, [
    el("h2", { className: "panel-title", text: "采集控制与数据导出" }),
    el("div", { className: "asr-toggle-row" }, [
      el("div", {}, [
        el("div", { className: `status-badge ${paused ? "warn" : "ok"}` }, [
          el("span", { className: "dot", "aria-hidden": "true" }),
          el("span", { text: paused ? "采集已暂停" : "采集中" }),
        ]),
      ]),
      el("button", {
        type: "button",
        className: paused ? "btn btn-primary" : "btn",
        disabled: state.busy,
        text: paused ? "继续采集" : "暂停采集",
        onClick: () => {
          const next = !paused;
          void runAction(next ? "正在暂停采集…" : "正在恢复采集…", async () => {
            const res = await api.setCapturePaused(next);
            if (res?.ok) setSectionNotice("ext-capture", "ok", next ? "采集已暂停。" : "采集已恢复。");
            else setSectionNotice("ext-capture", "err", res?.message || "切换采集状态失败");
            return res;
          });
        },
      }),
    ]),
    el("hr", { className: "ext-divider" }),
    el("div", { className: "btn-row", style: "margin-top:0" }, [
      el("button", {
        type: "button",
        className: "btn",
        disabled: state.busy,
        text: "导出 JSONL",
        onClick: () => void runAction("正在导出浏览记录…", async () => {
          const res = await api.exportJsonl();
          if (res?.canceled) return res;
          if (res?.ok) setSectionNotice("ext-capture", "ok", `浏览记录已导出至 ${res.filePath}`);
          else setSectionNotice("ext-capture", "err", res?.message || "导出浏览记录失败");
          return res;
        }),
      }),
      el("button", {
        type: "button",
        className: "btn",
        disabled: state.busy,
        text: "导出测试报告",
        onClick: () => void runAction("正在导出测试报告…", async () => {
          const res = await api.exportDiagnostics();
          if (res?.canceled) return res;
          if (res?.ok) setSectionNotice("ext-capture", "ok", `测试报告已导出至 ${res.filePath}`);
          else setSectionNotice("ext-capture", "err", res?.message || "导出测试报告失败");
          return res;
        }),
      }),
    ]),
    renderSectionNotice("ext-capture"),
  ]));

  return nodes;
}

function renderSettingsPage() {
  const appState = state.app;
  const cfg = appState.config;
  const host = appState.serverHost || {};
  const showFolderLabel = getShowFolderLabel(appState.platform);
  const autoLaunchSupported = appState.autoLaunchSupported !== false && appState.platform !== "linux";

  const currentTheme = ["light", "dark", "system"].includes(cfg.theme) ? cfg.theme : "light";
  const fontScale = currentFontScale(appState);
  const orbSize = currentOrbSize(appState);

  const themeEntries = Object.entries(THEME_LABELS);
  const themeGroup = el("div", { className: "segmented", role: "radiogroup", "aria-label": "外观主题" },
    themeEntries.map(([themeKey, themeLabel], idx) =>
      el("button", {
        type: "button",
        className: "seg-btn",
        role: "radio",
        "aria-checked": String(currentTheme === themeKey),
        tabindex: currentTheme === themeKey ? "0" : "-1",
        disabled: state.busy,
        text: themeLabel,
        onClick: () => {
          if (currentTheme === themeKey) return;
          void runAction("", () => api.setDisplaySettings({ theme: themeKey }));
        },
        onKeydown: (e) => {
          if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
          e.preventDefault();
          const nextIdx = e.key === "ArrowRight" ? (idx + 1) % themeEntries.length : (idx + themeEntries.length - 1) % themeEntries.length;
          void runAction("", () => api.setDisplaySettings({ theme: themeEntries[nextIdx][0] }));
        },
      }),
    ),
  );

  // 字体比例滑块 + 数值输入
  const commitFontScale = (raw) => {
    const num = Math.round(Number(raw));
    if (!Number.isFinite(num) || num < FONT_SCALE_MIN || num > FONT_SCALE_MAX) {
      setSectionNotice("settings-display", "err", `字体比例需为 ${FONT_SCALE_MIN}% 到 ${FONT_SCALE_MAX}% 之间的整数。`);
      render();
      return;
    }
    if (num === currentFontScale(state.app)) {
      applyRootAttributes(state.app);
      return;
    }
    void runAction("", () => api.setDisplaySettings({ fontScale: num }));
  };

  const fontScaleLabel = el("div", { className: "setting-label", text: `界面字体比例：${fontScale}%` });
  const fontScaleRange = el("input", {
    id: "settings-font-scale-range",
    className: "slider-input",
    type: "range",
    min: String(FONT_SCALE_MIN),
    max: String(FONT_SCALE_MAX),
    step: "5",
    value: String(fontScale),
    "aria-label": "界面字体比例滑块",
    onInput: (e) => {
      const v = Number(e.target.value);
      if (Number.isFinite(v)) {
        fontScaleLabel.textContent = `界面字体比例：${v}%`;
        fontScaleNumber.value = String(v);
        document.documentElement.style.setProperty("--fs-scale", (v / 100).toFixed(2));
      }
    },
    onChange: (e) => commitFontScale(e.target.value),
  });
  const fontScaleNumber = el("input", {
    id: "settings-font-scale-input",
    className: "num-input",
    type: "number",
    min: String(FONT_SCALE_MIN),
    max: String(FONT_SCALE_MAX),
    step: "1",
    inputmode: "numeric",
    value: String(fontScale),
    "aria-label": "界面字体比例数值",
    onChange: (e) => commitFontScale(e.target.value),
    onKeydown: (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        commitFontScale(e.target.value);
      }
    },
  });

  // 悬浮球大小滑块 + 数值输入 + 等比实时预览
  const commitOrbSize = (raw) => {
    const num = Math.round(Number(raw));
    if (!Number.isFinite(num) || num < ORB_SIZE_MIN || num > ORB_SIZE_MAX) {
      setSectionNotice("settings-display", "err", `悬浮球直径需为 ${ORB_SIZE_MIN} 到 ${ORB_SIZE_MAX} 像素之间的整数。`);
      render();
      return;
    }
    if (num === currentOrbSize(state.app)) return;
    void runAction("", () => api.setDisplaySettings({ orbSize: num }));
  };

  const orbSizeLabel = el("div", { className: "setting-label", text: `扩展悬浮球大小：${orbSize} px` });
  const svgNs = "http://www.w3.org/2000/svg";
  const previewIcon = document.createElementNS(svgNs, "svg");
  previewIcon.setAttribute("class", "orb-preview-icon");
  previewIcon.setAttribute("viewBox", "0 0 24 24");
  previewIcon.setAttribute("fill", "none");
  previewIcon.setAttribute("aria-hidden", "true");
  const outerCircle = document.createElementNS(svgNs, "circle");
  outerCircle.setAttribute("cx", "12");
  outerCircle.setAttribute("cy", "12");
  outerCircle.setAttribute("r", "7.5");
  outerCircle.setAttribute("stroke", "currentColor");
  outerCircle.setAttribute("stroke-width", "2");
  const innerCircle = document.createElementNS(svgNs, "circle");
  innerCircle.setAttribute("cx", "12");
  innerCircle.setAttribute("cy", "12");
  innerCircle.setAttribute("r", "3.2");
  innerCircle.setAttribute("fill", "currentColor");
  previewIcon.append(outerCircle, innerCircle);
  const previewBall = el("div", {
    className: "orb-preview-ball",
    "aria-hidden": "true",
  }, [previewIcon]);
  previewBall.style.setProperty("--preview-orb-size", `${orbSize}px`);
  const previewDescTitle = el("div", { className: "orb-preview-title", text: `实际大小预览（${orbSize} px）` });

  const updateOrbPreview = (v) => {
    orbSizeLabel.textContent = `扩展悬浮球大小：${v} px`;
    previewDescTitle.textContent = `实际大小预览（${v} px）`;
    previewBall.style.setProperty("--preview-orb-size", `${v}px`);
  };

  const orbSizeRange = el("input", {
    id: "settings-orb-size-range",
    className: "slider-input",
    type: "range",
    min: String(ORB_SIZE_MIN),
    max: String(ORB_SIZE_MAX),
    step: "2",
    value: String(orbSize),
    "aria-label": "扩展悬浮球大小滑块",
    onInput: (e) => {
      const v = Number(e.target.value);
      if (Number.isFinite(v)) {
        orbSizeNumber.value = String(v);
        updateOrbPreview(v);
      }
    },
    onChange: (e) => commitOrbSize(e.target.value),
  });
  const orbSizeNumber = el("input", {
    id: "settings-orb-size-input",
    className: "num-input",
    type: "number",
    min: String(ORB_SIZE_MIN),
    max: String(ORB_SIZE_MAX),
    step: "1",
    inputmode: "numeric",
    value: String(orbSize),
    "aria-label": "扩展悬浮球大小数值",
    onInput: (e) => {
      const v = Number(e.target.value);
      if (Number.isFinite(v) && v >= ORB_SIZE_MIN && v <= ORB_SIZE_MAX) {
        orbSizeRange.value = String(v);
        updateOrbPreview(v);
      }
    },
    onChange: (e) => commitOrbSize(e.target.value),
    onKeydown: (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        commitOrbSize(e.target.value);
      }
    },
  });

  const serverText = host.state === "running"
    ? `运行中 · 端口 ${host.port}${host.startedAt ? " · " + fmtUptime(host.startedAt) : ""}`
    : host.state === "port_in_use"
      ? "端口 3789 被其他程序占用"
      : "未运行";

  const overrideDetails = el("details", { open: state.relayOverrideOpen || undefined }, [
    el("summary", {
      text: "远程服务地址（高级）",
      onClick: (e) => {
        e.preventDefault();
        state.relayOverrideOpen = !state.relayOverrideOpen;
        if (state.relayOverrideOpen && !state.relayOverrideDraft) {
          state.relayOverrideDraft = cfg.relay?.urlOverride || cfg.relay?.defaultUrl || "";
        }
        render();
      },
    }),
    el("div", { style: "margin-top:10px" }, [
      el("div", { className: "field" }, [
        el("label", { for: "relay-override-input", text: "中转服务地址" }),
        el("input", {
          id: "relay-override-input",
          type: "url",
          placeholder: cfg.relay?.defaultUrl || "https://aiwatcher.wubingchen.com",
          value: state.relayOverrideDraft,
          onInput: (e) => { state.relayOverrideDraft = e.target.value; },
          onChange: (e) => { state.relayOverrideDraft = e.target.value; },
        }),
        el("p", { className: "field-hint", text: "修改后需要重新登录，以防访问令牌被发往新地址。" }),
      ]),
      el("div", { className: "btn-row" }, [
        el("button", {
          type: "button",
          className: "btn btn-primary",
          disabled: state.busy,
          text: "应用地址",
          onClick: () => void runAction("正在更新服务地址…", async () => {
            const inputEl = document.getElementById("relay-override-input");
            if (inputEl) state.relayOverrideDraft = inputEl.value;
            state.relayTestResult = null;
            const res = await api.setRelayUrlOverride(state.relayOverrideDraft);
            if (!res.ok) setSectionNotice("settings-relay", "err", res.message || "地址更新失败");
            else setSectionNotice("settings-relay", "ok", res.changed ? "已更新远程服务地址，请重新登录。" : "远程服务地址未变化。");
            return res;
          }),
        }),
        el("button", {
          type: "button",
          className: "btn",
          disabled: state.busy,
          text: "恢复默认",
          onClick: () => void runAction("正在恢复默认地址…", async () => {
            state.relayOverrideDraft = cfg.relay?.defaultUrl || "";
            state.relayTestResult = null;
            const res = await api.setRelayUrlOverride("");
            if (res.ok) setSectionNotice("settings-relay", "ok", "已恢复默认远程服务地址。");
            return res;
          }),
        }),
      ]),
      renderSectionNotice("settings-relay"),
    ]),
  ]);

  const logDetails = el("details", { open: state.logsOpen || undefined }, [
    el("summary", {
      text: "诊断日志（最近 200 行）",
      onClick: (e) => {
        e.preventDefault();
        state.logsOpen = !state.logsOpen;
        if (state.logsOpen) {
          void api.getLogs().then((res) => {
            if (res?.ok) state.logs = res.lines || [];
            render();
          });
        } else {
          render();
        }
      },
    }),
    state.logsOpen ? el("div", {}, [
      el("div", { className: "log-box", text: state.logs.length ? state.logs.join("\n") : "暂无日志记录。" }),
      el("div", { className: "btn-row" }, [
        el("button", {
          type: "button",
          className: "btn",
          text: "在系统应用中打开日志文件",
          onClick: () => void api.openPath("log"),
        }),
      ]),
    ]) : null,
  ]);

  return [
    renderNotice(),
    el("h1", { className: "page-title", text: "设置与诊断" }),

    el("section", { className: "panel" }, [
      el("h2", { className: "panel-title", text: "显示与外观" }),

      el("div", { className: "setting-block" }, [
        el("div", { className: "setting-label", text: "外观主题" }),
        themeGroup,
        el("p", { className: "field-hint", style: "margin:4px 0 0", text: "桌面端与扩展同步" }),
      ]),

      el("div", { className: "setting-block" }, [
        fontScaleLabel,
        el("div", { className: "slider-control-row" }, [
          fontScaleRange,
          el("span", { className: "num-input-wrap" }, [
            fontScaleNumber,
            el("span", { className: "budget-unit", text: "%" }),
          ]),
          el("button", {
            type: "button",
            className: "btn-text",
            disabled: state.busy || fontScale === FONT_SCALE_DEFAULT,
            text: "恢复 100%",
            onClick: () => commitFontScale(FONT_SCALE_DEFAULT),
          }),
        ]),
        el("p", { className: "field-hint", style: "margin:6px 0 0", text: "85%–130%" }),
      ]),

      el("div", { className: "setting-block" }, [
        orbSizeLabel,
        el("div", { className: "slider-control-row" }, [
          orbSizeRange,
          el("span", { className: "num-input-wrap" }, [
            orbSizeNumber,
            el("span", { className: "budget-unit", text: "px" }),
          ]),
          el("button", {
            type: "button",
            className: "btn-text",
            disabled: state.busy || orbSize === ORB_SIZE_DEFAULT,
            text: `恢复默认 (${ORB_SIZE_DEFAULT}px)`,
            onClick: () => commitOrbSize(ORB_SIZE_DEFAULT),
          }),
        ]),
        el("div", { className: "orb-preview-row" }, [
          el("div", { className: "orb-preview-stage" }, [previewBall]),
          el("div", {}, [
            previewDescTitle,
            el("p", { className: "field-hint orb-preview-hint", text: "40–80 px" }),
          ]),
        ]),
      ]),
      renderSectionNotice("settings-display"),
    ]),

    el("section", { className: "panel" }, [
      el("h2", { className: "panel-title", text: "数据管理" }),
      el("p", { style: "margin:0 0 8px", text: "清空本机全部浏览记录、用户目标、核验结论和浏览分析数据，不影响账号和 API Key 设置。" }),
      el("button", {
        type: "button",
        className: "btn btn-danger",
        disabled: state.busy,
        text: "清空数据…",
        onClick: () => openConfirmDialog(),
      }),
      renderSectionNotice("settings-reset"),
    ]),

    el("section", { className: "panel" }, [
      el("h2", { className: "panel-title", text: "本地服务与数据目录" }),
      el("div", { className: "kv-line" }, [
        el("span", { className: "kv-k", text: "本地服务" }),
        el("span", { className: "kv-v" }, [
          serverText,
          " ",
          el("button", {
            type: "button",
            className: "btn-text",
            disabled: state.busy,
            text: "重启本地服务",
            onClick: () => void runAction("正在重启本地服务…", () => api.restartLocalServer()),
          }),
        ]),
      ]),
      el("div", { className: "kv-line" }, [
        el("span", { className: "kv-k", text: "数据目录" }),
        el("span", { className: "kv-v" }, [
          appState.paths?.dataDir || "",
          " ",
          el("button", { type: "button", className: "btn-text", text: showFolderLabel, onClick: () => void api.openPath("data") }),
        ]),
      ]),
      el("div", { className: "kv-line" }, [
        el("span", { className: "kv-k", text: "扩展文件夹" }),
        el("span", { className: "kv-v" }, [
          appState.paths?.extensionDir || "",
          " ",
          el("button", { type: "button", className: "btn-text", text: showFolderLabel, onClick: () => void api.openPath("extension") }),
        ]),
      ]),
    ]),

    overrideDetails,
    logDetails,

    el("section", { className: "panel" }, [
      el("h2", { className: "panel-title", text: "通用" }),
      autoLaunchSupported
        ? el("label", { className: "check-row" }, [
            el("input", {
              type: "checkbox",
              checked: appState.autoLaunch ? "checked" : undefined,
              onChange: (e) => void runAction("", () => api.setAutoLaunch(e.target.checked)),
            }),
            el("span", { text: "登录系统时自动启动" }),
          ])
        : el("p", {
            className: "field-hint",
            style: "margin:0 0 8px",
            text: "Linux 桌面端暂不支持在应用内配置开机自启，可在系统的「启动应用程序」中手动添加。",
          }),
      el("label", { className: "check-row" }, [
        el("input", {
          type: "checkbox",
          checked: cfg.closeToTray ? "checked" : undefined,
          onChange: (e) => void runAction("", () => api.setGeneralOptions({ closeToTray: e.target.checked })),
        }),
        el("span", { text: "关闭窗口时保留在托盘" }),
      ]),
      el("p", { className: "field-hint", style: "margin:8px 0 0", text: `版本 v${appState.version}` }),
    ]),
  ];
}

function renderGuidePage() {
  return [
    renderNotice(),
    el("h1", { className: "page-title", text: "说明" }),

    el("section", { className: "panel" }, [
      el("h2", { className: "panel-title", text: "额度与隐私" }),
      el("dl", { className: "guide-dl", style: "margin-top:0" }, [
        el("dt", { text: "重置时间" }),
        el("dd", { text: "今日积分与每日检索上限均按北京时间 00:00 重置。" }),
        el("dt", { text: "超额影响" }),
        el("dd", { text: "额度用完后暂停事实核验、事件与视角与推荐理由；本地统计与排序不受影响。" }),
        el("dt", { text: "检索上限" }),
        el("dd", { text: "博查与 DeepSeek 补查共用每日总上限，设为 0 表示不限。" }),
        el("dt", { text: "统计口径" }),
        el("dd", { text: "仅记录请求次数与 Token 数值，不估算费用；清空浏览数据不影响用量记录。" }),
        el("dt", { text: "本机处理" }),
        el("dd", { text: "统计与排序始终在本机完成；可选语音增强仅在内存转写，不落盘、不上传音频。" }),
      ]),
    ]),

    el("section", { className: "panel" }, [
      el("h2", { className: "panel-title", text: "推荐观察指标解析（6 项）" }),
      el("p", { className: "field-hint", style: "margin:0 0 10px", text: "所有指标均基于你在 B 站页面实际记录到的样本在本机计算，不推断平台对你的标签或意图。" }),
      ...METRIC_GUIDE_ITEMS.map((item) => el("details", { className: "guide-item" }, [
        el("summary", { text: item.name }),
        el("dl", { className: "guide-dl" }, [
          el("dt", { text: "含义" }),
          el("dd", { text: item.meaning }),
          el("dt", { text: "怎么读" }),
          el("dd", { text: item.read }),
          el("dt", { text: "使用限制" }),
          el("dd", { text: item.limit }),
        ]),
      ])),
    ]),

    el("section", { className: "panel" }, [
      el("h2", { className: "panel-title", text: "事实核验结论说明" }),
      el("p", { className: "field-hint", style: "margin:0 0 10px", text: "事实核验仅针对视频中可查证的具体事实断言（如数据、时间、事件与引述），不给视频整体打分，也不代替你做判断。" }),
      el("table", { className: "cap-table" }, [
        el("thead", {}, [el("tr", {}, [el("th", { text: "结论档位" }), el("th", { text: "含义与证据条件" })])]),
        el("tbody", {}, VERIFY_ASSESSMENT_GUIDE.map(([label, desc]) => el("tr", {}, [
          el("td", { style: "font-weight:600;white-space:nowrap", text: label }),
          el("td", { text: desc }),
        ]))),
      ]),
    ]),

    el("section", { className: "panel" }, [
      el("h2", { className: "panel-title", text: "浏览分析口径说明" }),
      el("dl", { className: "guide-dl", style: "margin-top:0" }, [
        el("dt", { text: "曝光门槛" }),
        el("dd", { text: "浏览分析单独使用视口可见比例与停留时长门槛，与主画像的 DOM 加载统计区分开；两种口径均不能等同于你已完整阅读过每张卡片。" }),
        el("dt", { text: "类别已知率" }),
        el("dd", { text: "使用本机规则分类（不调用模型）识别 13 个类目；未命中任何已知特征的条目归为未知或「其他」。" }),
        el("dt", { text: "结论边界" }),
        el("dd", { text: "事件判定与「这次我看了什么 / 平台正在推荐什么」两栏依据全部由本机代码确定性生成，只描述可观察的现象，不做心理诊断，不推断平台画像。" }),
      ]),
    ]),

    el("section", { className: "panel" }, [
      el("h2", { className: "panel-title", text: "仅本地分析模式说明" }),
      el("table", { className: "cap-table" }, [
        el("thead", {}, [el("tr", {}, [el("th", { text: "功能" }), el("th", { text: "仅本地分析时" })])]),
        el("tbody", {}, OFFLINE_CAPABILITY_ROWS.map(([k, v]) => el("tr", {}, [el("td", { text: k }), el("td", { text: v })]))),
      ]),
    ]),
  ];
}

function platformDisplayName(platform) {
  if (platform === "darwin") return "macOS";
  if (platform === "win32") return "Windows";
  if (platform === "linux") return "Linux";
  return platform || "未知系统";
}

function makeAboutLogoSvg() {
  const svgNs = "http://www.w3.org/2000/svg";
  const mk = (tag, attrs = {}, children = []) => {
    const n = document.createElementNS(svgNs, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    for (const c of children) n.appendChild(c);
    return n;
  };
  return mk("svg", {
    class: "about-logo",
    viewBox: "0 0 52 52",
    role: "img",
    "aria-label": "AI Watcher 图标",
  }, [
    mk("defs", {}, [
      mk("radialGradient", { id: "aw-about-orb", cx: "36%", cy: "28%", r: "70%" }, [
        mk("stop", { offset: "0%", "stop-color": "#60A5FA" }),
        mk("stop", { offset: "55%", "stop-color": "#2563EB" }),
        mk("stop", { offset: "100%", "stop-color": "#0F172A" }),
      ]),
    ]),
    mk("rect", { x: 0, y: 0, width: 52, height: 52, rx: 12, fill: "url(#aw-about-orb)" }),
    mk("circle", { cx: 26, cy: 26, r: 14, fill: "none", stroke: "#FFFFFF", "stroke-opacity": "0.85", "stroke-width": "2.4" }),
    mk("circle", { cx: 26, cy: 26, r: 5.5, fill: "#FFFFFF" }),
  ]);
}

function renderAboutPage() {
  const appState = state.app;
  const cfg = appState.config || {};
  const host = appState.serverHost || {};
  const sys = appState.systemInfo || {};
  const sync = appState.extensionSync || {};
  const update = appState.update || {};
  const showFolderLabel = getShowFolderLabel(appState.platform);
  const osName = platformDisplayName(sys.platform || appState.platform);
  const osSummary = [osName, sys.arch || "", sys.osRelease ? `(${sys.osRelease})` : ""].filter(Boolean).join(" ");
  const runtimeSummary = [
    sys.electronVersion ? `Electron ${sys.electronVersion}` : "",
    sys.nodeVersion ? `Node.js ${sys.nodeVersion}` : "",
    sys.chromeVersion ? `Chromium ${sys.chromeVersion}` : "",
  ].filter(Boolean).join(" · ") || "—";
  const hostSummary = host.state === "running"
    ? `运行中 · 127.0.0.1:${host.port || 3789}`
    : host.state === "starting"
      ? "启动中"
      : host.state === "port_in_use"
        ? `端口被占用 · 127.0.0.1:${host.port || 3789}`
        : host.state === "crashed"
          ? "运行异常"
          : "未运行";
  const extVer = sync.version || appState.version || "0.1.0";
  const extSyncNote = sync.status === "updated"
    ? "（已更新，请在浏览器扩展页重载）"
    : sync.status === "error"
      ? "（同步异常）"
      : "（已同步）";

  const buildSanitizedSystemInfo = () => {
    const modeText = MODE_LABELS[cfg.mode] || "仅本地分析";
    const themeText = THEME_LABELS[cfg.theme] || "浅色";
    return [
      `AI Watcher 版本：v${appState.version || "0.1.0"}`,
      `扩展同步版本：v${extVer} ${extSyncNote}`,
      `操作系统：${osSummary}`,
      `运行时：${runtimeSummary}`,
      `本地服务：${hostSummary}`,
      `连接模式：${modeText}`,
      `外观配置：主题 ${themeText} · 字体比例 ${currentFontScale(appState)}% · 悬浮球 ${currentOrbSize(appState)}px`,
      `（已脱敏：不含密钥、账号名、个人目录路径与浏览记录）`,
    ].join("\n");
  };

  return [
    renderNotice(),
    el("h1", { className: "page-title", text: "关于" }),

    el("section", { className: "panel" }, [
      el("div", { className: "about-hero" }, [
        makeAboutLogoSvg(),
        el("div", {}, [
          el("h2", { className: "about-name" }, [
            "AI Watcher",
            el("span", { className: "about-ver", text: `v${appState.version || "0.1.0"}` }),
          ]),
          el("p", { className: "about-tagline", text: "面向 B 站网页版的按需推荐、浏览观察与事实核验助手" }),
        ]),
      ]),
    ]),

    update.available ? el("section", { className: "panel" }, [
      el("div", { className: "notice warn", role: "status" }, [
        `发现新版本 v${update.latestVersion || ""}（当前 v${appState.version || "0.1.0"}）`,
        update.notes ? `：${update.notes}` : "",
      ]),
      el("div", { className: "btn-row", style: "margin-top:8px" }, [
        el("button", {
          type: "button",
          className: "btn btn-primary",
          text: "打开下载页",
          onClick: () => void api.openExternal(update.pageUrl || update.downloadUrl || ""),
        }),
        update.downloadUrl ? el("button", {
          type: "button",
          className: "btn",
          text: "下载当前平台安装包",
          onClick: () => void api.openExternal(update.downloadUrl),
        }) : null,
      ]),
    ]) : null,

    el("section", { className: "panel" }, [
      el("div", { className: "asr-toggle-row" }, [
        el("div", {}, [
          el("h2", { className: "panel-title", style: "margin-bottom:4px", text: "新手引导" }),
          el("p", { className: "field-hint", style: "margin:0", text: "重新查看 5 步快速上手导览。" }),
        ]),
        el("button", {
          type: "button",
          className: "btn btn-primary",
          text: "重新查看新手引导",
          onClick: () => {
            state.onboardingStep = 1;
            renderOnboarding();
          },
        }),
      ]),
    ]),

    el("section", { className: "panel" }, [
      el("h2", { className: "panel-title", text: "系统与运行环境" }),
      el("div", { className: "kv-line" }, [
        el("span", { className: "kv-k", text: "操作系统" }),
        el("span", { className: "kv-v", text: osSummary }),
      ]),
      el("div", { className: "kv-line" }, [
        el("span", { className: "kv-k", text: "应用版本" }),
        el("span", { className: "kv-v", text: `v${appState.version || "0.1.0"}` }),
      ]),
      el("div", { className: "kv-line" }, [
        el("span", { className: "kv-k", text: "扩展版本" }),
        el("span", { className: "kv-v", text: `v${extVer} ${extSyncNote}` }),
      ]),
      el("div", { className: "kv-line" }, [
        el("span", { className: "kv-k", text: "运行时" }),
        el("span", { className: "kv-v", text: runtimeSummary }),
      ]),
      el("div", { className: "kv-line" }, [
        el("span", { className: "kv-k", text: "本地服务" }),
        el("span", { className: "kv-v", text: hostSummary }),
      ]),
      el("div", { className: "kv-line" }, [
        el("span", { className: "kv-k", text: "数据目录" }),
        el("span", { className: "kv-v" }, [
          appState.paths?.dataDir || "",
          " ",
          el("button", { type: "button", className: "btn-text", text: showFolderLabel, onClick: () => void api.openPath("data") }),
        ]),
      ]),
      el("div", { className: "kv-line" }, [
        el("span", { className: "kv-k", text: "扩展目录" }),
        el("span", { className: "kv-v" }, [
          appState.paths?.extensionDir || "",
          " ",
          el("button", { type: "button", className: "btn-text", text: showFolderLabel, onClick: () => void api.openPath("extension") }),
        ]),
      ]),
      el("div", { className: "btn-row" }, [
        el("button", {
          type: "button",
          className: "btn btn-primary",
          text: "复制系统信息",
          onClick: () => void copyWithToast(buildSanitizedSystemInfo(), "已复制脱敏系统信息（不含密钥、账号名、个人目录与浏览记录）。", "about-sys"),
        }),
      ]),
      renderSectionNotice("about-sys"),
    ]),

    el("section", { className: "panel" }, [
      el("h2", { className: "panel-title", text: "隐私边界与开源致谢" }),
      el("ul", { className: "asr-spec-list", style: "margin-top:0" }, [
        el("li", { text: "本机优先：浏览记录、个人目标、统计与核验历史仅保存在本机数据目录中，可随时清空。" }),
        el("li", { text: "最小采集边界：仅读取 B 站网页已渲染文字与用户打开字幕后显示的句子，不拦截网络，不代替用户操作平台。" }),
        el("li", { text: "无音频落盘：可选「本地语音增强」仅在内存中离线实时转写，绝不写入音频文件或上传音频数据。" }),
        el("li", { text: "开源组件致谢：Electron、Node.js、sherpa-onnx（Apache-2.0）、SenseVoice-Small（Apache-2.0）、Silero-VAD（MIT）。" }),
      ]),
    ]),
  ];
}

function makeOnboardingDots(step) {
  return el("div", { className: "ob-dots", "aria-hidden": "true" },
    [1, 2, 3, 4, 5].map((i) => el("span", { className: `ob-dot${i <= step ? " done" : ""}` })),
  );
}

async function finishOnboarding(destPage = null, externalUrl = null) {
  await api.completeOnboarding();
  state.onboardingStep = 0;
  renderOnboarding();
  if (destPage) switchPage(destPage);
  else render();
  if (externalUrl) void api.openExternal(externalUrl);
}

function renderOnboarding() {
  if (!state.onboardingStep) {
    onboardingBackdrop.hidden = true;
    return;
  }
  const step = Math.max(1, Math.min(5, state.onboardingStep));
  onboardingBackdrop.hidden = false;
  obStepTag.textContent = `步骤 ${step} / 5`;
  obSkip.textContent = step === 5 ? "关闭" : "跳过";

  if (step === 1) {
    obBody.replaceChildren(
      makeOnboardingDots(1),
      el("h3", { id: "ob-title", text: "欢迎使用 AI Watcher" }),
      el("p", { text: "AI Watcher 由「桌面端应用」与「浏览器扩展」配合工作，帮助你在 B 站进行推荐观察、内容核验与浏览分析。" }),
      el("div", { className: "ob-info-list" }, [
        el("div", { className: "ob-info-card" }, [
          el("div", { className: "ob-info-title", text: "桌面端与扩展的分工" }),
          el("p", { className: "ob-info-desc", text: "桌面端在后台运行本地分析服务，集中管理服务连接、外观主题、字号、悬浮球与数据导出；浏览器扩展在 B 站页面右侧以悬浮球和抽屉呈现观察结果。" }),
        ]),
        el("div", { className: "ob-info-card" }, [
          el("div", { className: "ob-info-title", text: "隐私与数据边界" }),
          el("p", { className: "ob-info-desc", text: "浏览记录、个人目标与统计结果仅保存在本机。绝不上传你的账号信息或整页隐私；仅在你使用联网分析功能时发送最小必要文本。" }),
        ]),
      ]),
      el("div", { className: "ob-footer ob-footer-end" }, [
        el("button", {
          type: "button",
          className: "btn btn-primary",
          text: "下一步：了解服务连接",
          onClick: () => { state.onboardingStep = 2; renderOnboarding(); },
        }),
      ]),
    );
    return;
  }

  if (step === 2) {
    obBody.replaceChildren(
      makeOnboardingDots(2),
      el("h3", { id: "ob-title", text: "服务连接与 API 配置说明" }),
      el("p", { text: "你可以按需选择以下三种连接方式，随时在「服务连接」页切换：" }),
      el("div", { className: "ob-info-list" }, [
        el("div", { className: "ob-info-card" }, [
          el("div", { className: "ob-info-title", text: "1. 远程账号服务（开箱即用）" }),
          el("p", { className: "ob-info-desc", text: "使用项目组提供的邀请码注册并登录，按每日积分计费，无需自行申请任何接口密钥。" }),
        ]),
        el("div", { className: "ob-info-card" }, [
          el("div", { className: "ob-info-title", text: "2. 自定义 API Key（直连自己的服务商）" }),
          el("p", { className: "ob-info-desc", text: "· 模型接口地址 + 模型名称 + 模型 API Key：负责事实核验抽断言/判立场、事件与视角、观察叙述与推荐理由。" }),
          el("p", { className: "ob-info-desc", text: "· 博查 API Key（来源检索）：负责事实核验与事件与视角的公开来源检索；未填写时核验仅提示「待补证」。" }),
        ]),
        el("div", { className: "ob-info-card" }, [
          el("div", { className: "ob-info-title", text: "3. 仅本地分析（不联网、零费用）" }),
          el("p", { className: "ob-info-desc", text: "即使不填写任何密钥，推荐观察统计、候选筛选、浏览分析与本机无模型静态分类仍全部正常运行。" }),
        ]),
      ]),
      el("div", { className: "ob-footer" }, [
        el("button", {
          type: "button",
          className: "btn",
          text: "上一步",
          onClick: () => { state.onboardingStep = 1; renderOnboarding(); },
        }),
        el("button", {
          type: "button",
          className: "btn btn-primary",
          text: "下一步：加载浏览器扩展",
          onClick: () => { state.onboardingStep = 3; renderOnboarding(); },
        }),
      ]),
    );
    return;
  }

  if (step === 3) {
    const extDir = state.app?.paths?.extensionDir || "";
    const locateGuide = getLocateFolderGuide(state.app?.platform);
    const showFolderLabel = getShowFolderLabel(state.app?.platform);
    obBody.replaceChildren(
      makeOnboardingDots(3),
      el("h3", { id: "ob-title", text: "将扩展加载到 Chrome / Edge" }),
      el("p", { style: "margin:0 0 6px", text: "1. 在浏览器打开 chrome://extensions；2. 开启「开发者模式」（Chrome 在右上角，Edge 在左侧边栏）；3. 拖入扩展文件夹，或点「加载已解压的扩展程序」选择该目录。" }),
      el("p", { className: "field-hint", style: "margin:0 0 8px", text: locateGuide.onboardingShort }),
      el("div", { className: "mono-path", text: extDir }),
      el("div", { className: "btn-row", style: "margin-top:8px" }, [
        el("button", { type: "button", className: "btn", text: showFolderLabel, onClick: () => void api.openPath("extension") }),
        el("button", { type: "button", className: "btn", text: "复制路径", onClick: () => void copyWithToast(extDir, "已复制扩展文件夹路径。", "ob-ext") }),
        el("button", { type: "button", className: "btn", text: "复制 chrome://extensions", onClick: () => void copyWithToast("chrome://extensions", "已复制 chrome://extensions", "ob-ext") }),
      ]),
      renderSectionNotice("ob-ext"),
      el("div", { className: "ob-footer" }, [
        el("button", {
          type: "button",
          className: "btn",
          text: "上一步",
          onClick: () => { state.onboardingStep = 2; renderOnboarding(); },
        }),
        el("button", {
          type: "button",
          className: "btn btn-primary",
          text: "下一步：功能导览",
          onClick: () => { state.onboardingStep = 4; renderOnboarding(); },
        }),
      ]),
    );
    return;
  }

  if (step === 4) {
    obBody.replaceChildren(
      makeOnboardingDots(4),
      el("h3", { id: "ob-title", text: "桌面端核心功能导览" }),
      el("div", { className: "ob-info-list" }, [
        el("div", { className: "ob-info-card" }, [
          el("div", { className: "ob-info-title", text: "概览与托盘常驻" }),
          el("p", { className: "ob-info-desc", text: "一览本地服务、模型、来源检索、扩展与语音增强状态；关闭窗口时默认退至托盘保持本地服务运行。" }),
        ]),
        el("div", { className: "ob-info-card" }, [
          el("div", { className: "ob-info-title", text: "用量与额度 · 本地语音增强" }),
          el("p", { className: "ob-info-desc", text: "按北京时间统计模型 Token 与每日检索总次数并可自设上限；按需下载开源语音包，为无字幕视频提供纯本机离线转写。" }),
        ]),
        el("div", { className: "ob-info-card" }, [
          el("div", { className: "ob-info-title", text: "扩展设置 · 显示外观 · 说明与关于" }),
          el("p", { className: "ob-info-desc", text: "统一配置浏览目标、核验护航模式与连续浏览提醒；自定义深浅色主题、字体比例与悬浮球大小；在「说明」查阅统计口径，在「关于」页可随时重看本引导。" }),
        ]),
      ]),
      el("div", { className: "ob-footer" }, [
        el("button", {
          type: "button",
          className: "btn",
          text: "上一步",
          onClick: () => { state.onboardingStep = 3; renderOnboarding(); },
        }),
        el("button", {
          type: "button",
          className: "btn btn-primary",
          text: "下一步：准备就绪",
          onClick: () => { state.onboardingStep = 5; renderOnboarding(); },
        }),
      ]),
    );
    return;
  }

  obBody.replaceChildren(
    makeOnboardingDots(5),
    el("h3", { id: "ob-title", text: "一切准备就绪" }),
    el("p", { text: "你可以立即前往配置 AI 服务连接，或直接打开 B 站体验本地推荐观察。后续随时可在左侧「关于」页重新打开这份引导。" }),
    el("div", { className: "ob-footer" }, [
      el("button", {
        type: "button",
        className: "btn",
        text: "上一步",
        onClick: () => { state.onboardingStep = 4; renderOnboarding(); },
      }),
      el("div", { className: "btn-row ob-actions-inline" }, [
        el("button", {
          type: "button",
          className: "btn btn-primary",
          text: "前往配置服务连接",
          onClick: () => void finishOnboarding("connection"),
        }),
        el("button", {
          type: "button",
          className: "btn",
          text: "打开 B 站开始体验",
          onClick: () => void finishOnboarding("overview", "https://www.bilibili.com"),
        }),
        el("button", {
          type: "button",
          className: "btn-text",
          text: "进入概览",
          onClick: () => void finishOnboarding("overview"),
        }),
      ]),
    ]),
  );
}

let lastFocusBeforeModal = null;

function openClearGoalDialog() {
  lastFocusBeforeModal = document.activeElement;
  confirmTitle.textContent = "清除当前目标";
  confirmDesc.textContent = "仅清除当前设置的浏览目标，不删除已记录的浏览历史和浏览分析数据。";
  confirmOk.textContent = "确认清除";
  confirmOk.dataset.action = "clear-goal";
  confirmBackdrop.hidden = false;
  confirmCancel.focus();
}

function openConfirmDialog() {
  lastFocusBeforeModal = document.activeElement;
  confirmTitle.textContent = "清空本机数据";
  confirmDesc.textContent = "清空本机所有浏览记录、目标和浏览分析数据？此操作不可撤销，不影响账号和 API Key 设置。";
  confirmOk.textContent = "确认清空";
  confirmOk.dataset.action = "reset-data";
  confirmBackdrop.hidden = false;
  confirmCancel.focus();
}

function closeConfirmDialog() {
  confirmBackdrop.hidden = true;
  if (lastFocusBeforeModal && typeof lastFocusBeforeModal.focus === "function") {
    lastFocusBeforeModal.focus();
  }
}

confirmCancel.addEventListener("click", closeConfirmDialog);
confirmBackdrop.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeConfirmDialog();
});
confirmOk.addEventListener("click", async () => {
  const action = confirmOk.dataset.action || "reset-data";
  closeConfirmDialog();
  if (action === "clear-goal") {
    await runAction("正在清除目标…", async () => {
      const res = await api.clearGoal();
      if (res.ok) {
        state.goalEditing = false;
        state.goalDraft = "";
        setSectionNotice("ext-goal", "ok", "已清除当前目标，浏览记录已保留。");
      } else {
        setSectionNotice("ext-goal", "err", res.message || "清除目标失败，请稍后重试。");
      }
      return res;
    });
    return;
  }
  if (action === "uninstall-asr") {
    await runAction("正在卸载语音增强包…", async () => {
      const res = await api.asrUninstall();
      if (res.ok) setSectionNotice("asr-pkg", "ok", `已卸载语音增强包，释放 ${fmtBytes(res.freedBytes)} 空间。`);
      else setSectionNotice("asr-pkg", "err", res.message || "卸载失败");
      return res;
    });
    return;
  }
  await runAction("正在清空数据…", async () => {
    const res = await api.resetLocalData();
    if (res.ok) setSectionNotice("settings-reset", "ok", "已清空本机浏览记录、目标和浏览分析数据。");
    else setSectionNotice("settings-reset", "err", res.message || "本地服务未响应，数据未清空。");
    return res;
  });
});

obSkip.addEventListener("click", async () => {
  await api.completeOnboarding();
  state.onboardingStep = 0;
  renderOnboarding();
  render();
});

async function copyWithToast(text, message, sectionKey = null) {
  await api.copyText(text);
  if (sectionKey) {
    setSectionNotice(sectionKey, "ok", message);
    if (sectionKey === "ob-ext") renderOnboarding();
    else render();
  } else {
    setNotice("ok", message);
    render();
  }
}

async function runAction(_label, fn) {
  if (state.busy) return;
  state.busy = true;
  render();
  try {
    const res = await fn();
    if (res?.state) state.app = res.state;
  } catch (error) {
    setNotice("err", String(error?.message ?? error) || "操作未能完成，请稍后重试。");
  } finally {
    state.busy = false;
    if (state.app) applyRootAttributes(state.app);
    render();
  }
}

function switchPage(nextPage) {
  if (isCareMode() && nextPage === "care-parent" && hasCarePin() && !state.careParentUnlocked) {
    openCarePinModal("parent");
    return;
  }
  if (state.page !== nextPage) {
    if (state.page === "care-parent" && nextPage !== "care-parent") {
      state.careParentUnlocked = false;
    }
    state.byokDraft.modelKey = "";
    state.byokDraft.searchKey = "";
    state.byokDraft.supplementKey = "";
    state.byokDraft.clearSupplementKey = false;
    state.byokEditingModelKey = false;
    state.byokEditingSearchKey = false;
    state.byokTestResult = null;
    state.relayTestResult = null;
    state.byokPreviousMode = null;
    setNotice(null, "");
    clearAllSectionNotices();
  }
  state.page = nextPage;
  navButtons.forEach((btn) => {
    btn.setAttribute("aria-current", btn.dataset.nav === nextPage ? "page" : "false");
  });
  if (nextPage === "overview" || nextPage === "usage") {
    maybeRefreshRelayQuota();
  }
  if (nextPage === "overview") {
    void api.refreshOverview({ includeQuota: false }).then((next) => {
      if (next) {
        state.app = next;
        applyRootAttributes(next);
        trackUsageForQuotaRefresh(next.usage);
        render();
      }
    });
  } else if (nextPage === "usage") {
    state.budgetSaveState = "idle";
    state.budgetSaveMessage = "";
    syncBudgetDraftFromData();
    void loadUsageData(state.usageDays, { silent: Boolean(currentUsageData()) });
  } else if (nextPage === "extension-settings") {
    state.browseReminderDraft = String(currentBrowseReminder(state.app));
    void api.getExtensionSettings().then((res) => {
      if (res?.state) {
        state.app = res.state;
        state.browseReminderDraft = String(currentBrowseReminder(res.state));
        applyRootAttributes(res.state);
        if (!state.goalEditing) render();
      }
    });
  }
  render();
}

navButtons.forEach((btn) => {
  btn.addEventListener("click", () => switchPage(btn.dataset.nav));
});

const CARE_GOAL_PRESETS = [
  { label: "健康科普", text: "想看正规的健康科普、养生辟谣视频，避开夸大偏方" },
  { label: "生活窍门", text: "想看实用的家常做菜、居家生活小窍门" },
  { label: "新闻资讯", text: "想看权威媒体发布的时事新闻和民生资讯" },
  { label: "历史人文", text: "想看历史故事、传统文化与纪录片" },
  { label: "防诈骗知识", text: "想看反诈防骗提醒和网络安全科普" },
  { label: "戏曲音乐", text: "想看经典老歌、戏曲和舒缓音乐" },
];

let carePinModalKind = null; // "enter" | "exit" | "parent"
let carePinReturnFocus = null;

function renderCareRelayOverrideBox(cfg) {
  return el("div", { className: "field", style: "margin-top:12px;padding-top:12px;border-top:1px solid var(--line)" }, [
    el("label", { for: "care-relay-override-input", text: "中转服务地址" }),
    el("input", {
      id: "care-relay-override-input",
      type: "url",
      placeholder: cfg.relay?.defaultUrl || "https://aiwatcher.wubingchen.com",
      value: state.relayOverrideDraft,
      onInput: (e) => { state.relayOverrideDraft = e.target.value; },
      onChange: (e) => { state.relayOverrideDraft = e.target.value; },
    }),
    el("div", { className: "btn-row", style: "margin-top:8px" }, [
      el("button", {
        type: "button",
        className: "btn btn-primary",
        disabled: state.busy,
        text: "应用地址",
        onClick: () => void runAction("正在更新服务地址…", async () => {
          const inputEl = document.getElementById("care-relay-override-input");
          if (inputEl) state.relayOverrideDraft = inputEl.value;
          state.relayTestResult = null;
          const res = await api.setRelayUrlOverride(state.relayOverrideDraft);
          if (!res.ok) setSectionNotice("settings-relay", "err", res.message || "地址更新失败");
          else {
            state.relayOverrideOpen = false;
            setSectionNotice("settings-relay", "ok", res.changed ? "已更新远程服务地址，请重新登录。" : "远程服务地址未变化。");
          }
          return res;
        }),
      }),
      el("button", {
        type: "button",
        className: "btn",
        disabled: state.busy,
        text: "恢复默认",
        onClick: () => void runAction("正在恢复默认地址…", async () => {
          state.relayOverrideDraft = cfg.relay?.defaultUrl || "";
          state.relayTestResult = null;
          const res = await api.setRelayUrlOverride("");
          if (res.ok) {
            state.relayOverrideOpen = false;
            setSectionNotice("settings-relay", "ok", "已恢复默认远程服务地址。");
          }
          return res;
        }),
      }),
    ]),
    renderSectionNotice("settings-relay"),
  ]);
}

function closeCarePinModal() {
  carePinModalKind = null;
  if (carePinBackdrop) carePinBackdrop.hidden = true;
  if (carePinInput) carePinInput.value = "";
  if (carePinError) {
    carePinError.textContent = "";
    carePinError.hidden = true;
  }
  const restore = carePinReturnFocus;
  carePinReturnFocus = null;
  if (restore && typeof restore.focus === "function") {
    try { restore.focus(); } catch {}
  }
}

function openCarePinModal(kind) {
  if (!carePinBackdrop) return;
  carePinReturnFocus = document.activeElement;
  carePinModalKind = kind;
  carePinInput.value = "";
  carePinError.textContent = "";
  carePinError.hidden = true;
  if (kind === "enter") {
    carePinTitle.textContent = "进入老幼关怀版";
    carePinDesc.textContent = "开启后将自动启用强护航核验、130% 大字号、72px 悬浮球、30 分钟休息提醒，并精简复杂页面。可设置 4–6 位数字密码，退出或进入家长配置时需验证。";
    carePinField.hidden = false;
    carePinLabel.textContent = "设置退出密码（可选，4–6 位数字）";
    carePinInput.placeholder = "留空则免密切换";
    carePinOk.textContent = "进入关怀版";
  } else if (kind === "exit") {
    carePinTitle.textContent = "退出老幼关怀版";
    carePinDesc.textContent = "退出后将恢复标准版完整界面，并还原进入关怀版前的字号、悬浮球与核验设置。";
    const needPin = hasCarePin();
    carePinField.hidden = !needPin;
    carePinLabel.textContent = "请输入退出密码";
    carePinInput.placeholder = "请输入 4–6 位数字密码";
    carePinOk.textContent = "确认退出";
  } else if (kind === "parent") {
    carePinTitle.textContent = "验证家长/子女密码";
    carePinDesc.textContent = "进入「家长/子女配置」前需要输入密码，避免误改连接与扩展设置。";
    carePinField.hidden = false;
    carePinLabel.textContent = "请输入密码";
    carePinInput.placeholder = "请输入 4–6 位数字密码";
    carePinOk.textContent = "验证并进入";
  }
  carePinBackdrop.hidden = false;
  if (!carePinField.hidden) carePinInput.focus();
  else carePinOk.focus();
}

async function submitCarePinModal() {
  const kind = carePinModalKind;
  if (!kind || state.busy) return;
  const pin = carePinInput.value.trim();
  if (kind === "enter" && pin && !/^\d{4,6}$/.test(pin)) {
    carePinError.textContent = "密码需为 4 到 6 位数字（留空则免密切换）";
    carePinError.hidden = false;
    return;
  }
  if ((kind === "exit" || kind === "parent") && hasCarePin() && !pin) {
    carePinError.textContent = "请输入密码";
    carePinError.hidden = false;
    return;
  }
  state.busy = true;
  try {
    if (kind === "enter") {
      const res = await api.enterCareMode({ pin });
      if (!res?.ok) {
        carePinError.textContent = res?.message || "未能进入老幼关怀版";
        carePinError.hidden = false;
        return;
      }
      if (res.state) state.app = res.state;
      state.careParentUnlocked = false;
      closeCarePinModal();
      state.page = "overview";
      applyRootAttributes(state.app);
      navButtons.forEach((btn) => btn.setAttribute("aria-current", btn.dataset.nav === "overview" ? "page" : "false"));
    } else if (kind === "exit") {
      const res = await api.exitCareMode({ pin });
      if (!res?.ok) {
        carePinError.textContent = res?.message || "密码不正确，请重新输入";
        carePinError.hidden = false;
        carePinInput.select();
        return;
      }
      if (res.state) state.app = res.state;
      state.careParentUnlocked = false;
      closeCarePinModal();
      state.page = "overview";
      applyRootAttributes(state.app);
      navButtons.forEach((btn) => btn.setAttribute("aria-current", btn.dataset.nav === "overview" ? "page" : "false"));
    } else if (kind === "parent") {
      const res = await api.verifyCarePin({ pin });
      if (!res?.ok) {
        carePinError.textContent = res?.message || "密码不正确，请重新输入";
        carePinError.hidden = false;
        carePinInput.select();
        return;
      }
      state.careParentUnlocked = true;
      closeCarePinModal();
      state.page = "care-parent";
      navButtons.forEach((btn) => btn.setAttribute("aria-current", btn.dataset.nav === "care-parent" ? "page" : "false"));
    }
  } finally {
    state.busy = false;
    render();
  }
}

if (careModeBtn) {
  careModeBtn.addEventListener("click", () => {
    if (isCareMode()) openCarePinModal("exit");
    else openCarePinModal("enter");
  });
}
if (carePinCancel) carePinCancel.addEventListener("click", closeCarePinModal);
if (carePinOk) carePinOk.addEventListener("click", () => void submitCarePinModal());
if (carePinInput) {
  carePinInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void submitCarePinModal();
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeCarePinModal();
    }
  });
}
if (carePinBackdrop) {
  carePinBackdrop.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !carePinBackdrop.hidden) {
      e.preventDefault();
      closeCarePinModal();
    }
  });
}
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && carePinBackdrop && !carePinBackdrop.hidden) {
    e.preventDefault();
    closeCarePinModal();
  }
});

function renderCareOverviewPage() {
  const host = state.app?.serverHost || {};
  const cfg = state.app?.config || {};
  const st = state.app?.serverStatus || {};
  const quota = state.app?.relayQuota || null;
  const paused = state.app?.extensionSettings?.paused === true;
  const goalObj = state.app?.extensionSettings?.goal || null;
  const currentGoal = goalObj?.present ? (goalObj.text || goalObj.goal_text || "") : "";
  const running = host.state === "running";
  const starting = host.state === "starting";
  const offlineMode = cfg.mode === "offline";
  const relayLoggedOut = cfg.mode === "relay" && !cfg.relay?.loggedIn;
  const relayExhausted = cfg.mode === "relay" && quota && Number(quota.remaining_today) <= 0;
  const aiReady = st?.ai?.mode === "live";
  const searchReady = st?.search?.mode === "live";
  const serviceLimited = running && !paused && (offlineMode || relayLoggedOut || relayExhausted || !aiReady || !searchReady);

  const heroClass = !running
    ? (starting ? "care-hero is-warn" : "care-hero is-err")
    : (paused || serviceLimited)
      ? "care-hero is-warn"
      : "care-hero";
  const heroTitle = starting
    ? "正在启动保护服务…"
    : !running
      ? (host.state === "port_in_use" ? "端口被占用，保护服务未启动" : "保护服务暂时未启动")
      : paused
        ? "当前已暂停保护"
        : offlineMode
          ? "尚未连接核验服务"
          : relayLoggedOut
            ? "账号尚未登录，核验暂不可用"
            : relayExhausted
              ? "今日核验额度已用完"
              : !aiReady
                ? "核验服务暂不可用"
                : !searchReady
                  ? "来源检索暂不可用"
                  : "保护已开启，正在为您守护";
  const heroSub = starting
    ? "请稍等几秒钟，服务启动后会自动开始守护。"
    : !running
      ? "请点击下方按钮重新启动，或让家人帮忙查看连接。"
      : paused
        ? "恢复后，看 B 站视频时会自动核对真假并提醒休息。"
        : serviceLimited
          ? "可请家人在「家长/子女配置 → 服务连接」检查账号或服务连接；恢复前仅保留基础推荐与休息提醒。"
          : `强护航核验已开启${currentBrowseReminder(state.app) > 0 ? `，每看满 ${currentBrowseReminder(state.app)} 分钟会提醒休息` : ""}。`;

  const heroBtn = starting
    ? null
    : !running
      ? el("button", {
        type: "button",
        className: "btn btn-primary care-big-btn",
        disabled: state.busy,
        text: "重新启动保护",
        onClick: () => void runAction("正在重新启动保护…", () => api.restartLocalServer()),
      })
      : el("button", {
        type: "button",
        className: paused ? "btn btn-primary care-big-btn" : "btn care-big-btn",
        disabled: state.busy,
        text: paused ? "立即恢复保护" : "暂时暂停保护",
        onClick: () => void runAction(paused ? "正在恢复保护…" : "正在暂停保护…", () => api.setCapturePaused(!paused)),
      });

  const hero = el("section", { className: heroClass }, [
    el("h2", { className: "care-hero-title", text: heroTitle }),
    el("p", { className: "care-hero-sub", text: heroSub }),
    ...(heroBtn ? [el("div", { className: "btn-row" }, [heroBtn])] : []),
  ]);

  const goalPanelChildren = [
    el("h2", { className: "panel-title", text: "想看什么视频？（点一下就能选）" }),
    el("p", {
      className: "care-hero-sub",
      text: currentGoal ? `当前想看：${currentGoal}` : "选一个感兴趣的方向，看 B 站时助手会优先为您挑好视频。",
    }),
    el("div", { className: "care-pill-grid" }, CARE_GOAL_PRESETS.map((preset) => el("button", {
      type: "button",
      className: "care-pill",
      "aria-pressed": String(currentGoal === preset.text),
      disabled: state.busy,
      text: preset.label,
      onClick: () => void runAction("", async () => {
        const res = await api.saveGoal({ goal_text: preset.text, intent_mode: "relax" });
        if (res?.ok) setNotice("ok", `已设为想看「${preset.label}」`);
        else setNotice("err", res?.message || "保存失败，请稍后重试。");
        return res;
      }),
    }))),
  ];

  if (currentGoal) {
    goalPanelChildren.push(el("div", { className: "btn-row", style: "margin-top:14px" }, [
      el("button", {
        type: "button",
        className: "btn",
        disabled: state.busy,
        text: "清除当前想看内容",
        onClick: () => void runAction("", async () => {
          const res = await api.clearGoal();
          if (res?.ok) setNotice("ok", "已清除想看内容。");
          else setNotice("err", res?.message || "清除失败，请稍后重试。");
          return res;
        }),
      }),
    ]));
  }

  return [
    el("h1", { className: "page-title", text: "老幼关怀版" }),
    renderNotice(),
    hero,
    el("section", { className: "panel" }, goalPanelChildren),
  ];
}

function renderCareDisplayPage() {
  const curScale = currentFontScale(state.app);
  const curOrb = currentOrbSize(state.app);
  const curReminder = currentBrowseReminder(state.app);
  const curTheme = ["light", "dark", "system"].includes(state.app?.config?.theme) ? state.app.config.theme : "light";

  const themeChoices = [
    { label: "浅色（暖白）", value: "light" },
    { label: "深色（护眼）", value: "dark" },
    { label: "跟随系统", value: "system" },
  ];
  const fontChoices = [
    { label: "大（115%）", value: 115 },
    { label: "很大（125%）", value: 125 },
    { label: "超大（130%）", value: 130 },
  ];
  const orbChoices = [
    { label: "中（56px）", value: 56 },
    { label: "大（68px）", value: 68 },
    { label: "超大（72px）", value: 72 },
  ];
  const reminderChoices = [
    { label: "关闭", value: 0 },
    { label: "20 分钟", value: 20 },
    { label: "30 分钟", value: 30 },
    { label: "45 分钟", value: 45 },
  ];

  const makeChoicePanel = (title, desc, choices, currentVal, onPick) => el("section", { className: "panel" }, [
    el("h2", { className: "panel-title", text: title }),
    el("p", { className: "care-hero-sub", text: desc }),
    el("div", { className: "care-choice-row", role: "radiogroup", "aria-label": title }, choices.map((c) => el("button", {
      type: "button",
      className: "care-choice-btn",
      role: "radio",
      "aria-checked": String(currentVal === c.value),
      disabled: state.busy,
      text: c.label,
      onClick: () => onPick(c.value),
    }))),
  ]);

  return [
    el("h1", { className: "page-title", text: "字号与提醒" }),
    renderNotice(),
    makeChoicePanel(
      "外观主题",
      "可按光线环境切换浅色或深色高对比界面，桌面端与浏览器同步生效。",
      themeChoices,
      curTheme,
      (val) => void runAction("", () => api.setDisplaySettings({ theme: val })),
    ),
    makeChoicePanel(
      "文字大小",
      "调整本窗口和 B 站网页里助手的文字大小。",
      fontChoices,
      curScale,
      (val) => void runAction("", () => api.setDisplaySettings({ fontScale: val })),
    ),
    makeChoicePanel(
      "悬浮球大小",
      "调整 B 站页面边缘助手圆球的大小，越大越容易点中。",
      orbChoices,
      curOrb,
      (val) => void runAction("", () => api.setDisplaySettings({ orbSize: val })),
    ),
    makeChoicePanel(
      "连续观看休息提醒",
      "连续看视频达到设定时长后，会温和提醒休息眼睛。",
      reminderChoices,
      curReminder,
      (val) => void runAction("", () => api.setDisplaySettings({ browseReminderMinutes: val })),
    ),
  ];
}

function renderCareParentPage() {
  const tabs = [
    { id: "connection", label: "服务连接" },
    { id: "extension", label: "浏览器扩展" },
    { id: "asr", label: "语音增强" },
  ];
  const tabBar = el("div", { className: "care-parent-tabs" }, tabs.map((t) => el("button", {
    type: "button",
    className: state.careParentTab === t.id ? "btn btn-primary" : "btn",
    text: t.label,
    onClick: () => {
      state.careParentTab = t.id;
      render();
    },
  })));
  let inner = [];
  if (state.careParentTab === "connection") inner = renderConnectionPage();
  else if (state.careParentTab === "extension") inner = renderExtensionPage();
  else if (state.careParentTab === "asr") inner = renderAsrPage();

  return [
    el("h1", { className: "page-title", text: "家长/子女配置" }),
    el("p", { className: "page-desc", text: "用于家人代为配置模型连接、安装浏览器扩展或语音增强；不含清空数据等高危操作。" }),
    tabBar,
    ...inner,
  ];
}

function render() {
  if (!state.app) return;
  let nodes = [];
  if (isCareMode()) {
    if (state.page === "care-display") nodes = renderCareDisplayPage();
    else if (state.page === "care-parent") nodes = renderCareParentPage();
    else nodes = renderCareOverviewPage();
  } else {
    if (state.page === "overview") nodes = renderOverviewPage();
    else if (state.page === "connection") nodes = renderConnectionPage();
    else if (state.page === "extension") nodes = renderExtensionPage();
    else if (state.page === "usage") nodes = renderUsagePage();
    else if (state.page === "asr") nodes = renderAsrPage();
    else if (state.page === "extension-settings") nodes = renderExtensionSettingsPage();
    else if (state.page === "settings") nodes = renderSettingsPage();
    else if (state.page === "guide") nodes = renderGuidePage();
    else if (state.page === "about") nodes = renderAboutPage();
  }
  mount.replaceChildren(...nodes.filter(Boolean));
}

api.onStateUpdated((next) => {
  state.app = next;
  applyRootAttributes(next);
  trackUsageForQuotaRefresh(next?.usage);
  const active = document.activeElement;
  if (active && mount.contains(active) && (active.tagName === "INPUT" || active.tagName === "TEXTAREA" || active.tagName === "SELECT")) return;
  if (state.page === "extension-settings" && state.goalEditing) return;
  render();
});

// 概览页 / 用量页可见时每 12 秒轮询本地服务状态（不打中转站）
setInterval(() => {
  if (document.hidden || state.busy) return;
  if (state.page === "overview") {
    void api.refreshOverview({ includeQuota: false }).then((next) => {
      if (next) {
        state.app = next;
        applyRootAttributes(next);
        trackUsageForQuotaRefresh(next.usage);
        render();
      }
    });
  } else if (state.page === "usage") {
    void loadUsageData(state.usageDays, { silent: true });
  } else if (state.page === "extension-settings" && !state.goalEditing) {
    void api.getExtensionSettings().then((res) => {
      if (res?.state && !state.goalEditing) {
        state.app = res.state;
        applyRootAttributes(res.state);
        render();
      }
    });
  }
}, 12_000);

async function init() {
  const appState = await api.getAppState();
  state.app = appState;
  const savedMode = appState.config?.mode || "offline";
  state.connTab = savedMode === "offline" && appState.config?.relay?.effectiveUrl ? "relay" : savedMode;
  state.byokDraft.baseUrl = appState.config?.byok?.baseUrl || "https://api.deepseek.com";
  state.byokDraft.model = appState.config?.byok?.model || "deepseek-flash";
  state.relayOverrideDraft = appState.config?.relay?.urlOverride || appState.config?.relay?.defaultUrl || "";
  applyRootAttributes(appState);
  if (!appState.config?.firstRunCompleted) {
    state.onboardingStep = 1;
    renderOnboarding();
  }
  render();
}

void init();
