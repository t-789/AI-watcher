import { app, BrowserWindow, Menu, Notification, Tray, clipboard, dialog, ipcMain, nativeImage, nativeTheme, safeStorage, shell } from "electron";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { LOCAL_PORT, configureUserDataPath, readRuntimeDefaults, resolvePaths } from "./paths.mjs";
import { createConfigStore } from "./config-store.mjs";
import { syncExtensionDir } from "./extension-sync.mjs";
import { relayGetMe, relayLogin, relayLogout, relayRegister } from "./relay-client.mjs";
import { createServerHost } from "./server-host.mjs";
import { createAsrBundleManager } from "./asr/bundle-manager.mjs";
import { createAsrController } from "./asr/controller.mjs";
import { checkForUpdate } from "./update-check.mjs";

configureUserDataPath();
// 首次启动时 userData 目录还不存在；单实例锁在目录缺失时会直接拒绝创建锁文件。
// Electron 不会替我们先补这一级，必须在 requestSingleInstanceLock 之前建好。
mkdirSync(app.getPath("userData"), { recursive: true });

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

const defaults = readRuntimeDefaults();
const paths = resolvePaths();
let serverHost = null;
const configStore = createConfigStore({
  safeStorage,
  file: paths.configFile,
  defaultRelayUrl: defaults.relayUrl,
  log: (msg) => serverHost?.pushLog?.(msg),
});

function applyNativeTheme(theme) {
  nativeTheme.themeSource = ["light", "dark", "system"].includes(theme) ? theme : "light";
}

function displayPayloadFromConfig(cfg) {
  return {
    text_size: cfg.textSize || "standard",
    font_scale: Number.isInteger(cfg.fontScale) ? cfg.fontScale : 100,
    orb_size: Number.isInteger(cfg.orbSize) ? cfg.orbSize : 56,
    theme: ["light", "dark", "system"].includes(cfg.theme) ? cfg.theme : "light",
    browse_reminder_minutes: Number.isInteger(cfg.browseReminderMinutes) ? cfg.browseReminderMinutes : 0,
  };
}

function displayFp(obj) {
  return JSON.stringify([
    obj.font_scale ?? 100,
    obj.orb_size ?? 56,
    obj.theme ?? "light",
    obj.browse_reminder_minutes ?? 0,
  ]);
}

let mainWindow = null;
let tray = null;
let isQuitting = false;
let cleanExitDone = false;
let extensionSyncState = { status: "synced", version: defaults.version, path: paths.extensionTargetDir, error: null };
let latestQuota = null;
let latestServerStatus = null;
let latestUsage = null;
let latestGoal = null;
let latestVerifySettings = null;
let latestPerspectiveSettings = null;
let lastSyncedDisplayFp = "";
let lastCrashNotifiedAt = 0;
let updateInfo = {
  status: "idle",
  available: false,
  currentVersion: defaults.version,
  latestVersion: "",
  downloadUrl: "",
  pageUrl: "",
  notes: "",
  checkedAt: null,
  error: null,
};

async function refreshUpdateInfo() {
  updateInfo = await checkForUpdate({
    relayUrl: configStore.effectiveRelayUrl(),
    currentVersion: defaults.version,
    platform: process.platform,
    arch: process.arch,
  });
  broadcastState();
  return updateInfo;
}

function extractErrorMessage(error, fallback) {
  if (typeof error === "string" && error.trim()) return error.trim();
  if (error && typeof error === "object") {
    if (typeof error.message === "string" && error.message.trim()) return error.message.trim();
    if (typeof error.code === "string" && error.code.trim()) return error.code.trim();
    try {
      const text = JSON.stringify(error);
      if (text && text !== "{}") return text;
    } catch {}
  }
  if (error == null) return fallback;
  return String(error);
}

serverHost = createServerHost({
  serverEntry: paths.serverEntry,
  dataDir: paths.dataDir,
  logFile: paths.logFile,
  port: LOCAL_PORT,
  onStateChange: ({ state, error }) => {
    if (state === "crashed" && error && Date.now() - lastCrashNotifiedAt > 10_000) {
      lastCrashNotifiedAt = Date.now();
      try {
        if (Notification.isSupported()) {
          new Notification({ title: "AI Watcher 本地服务已停止", body: error }).show();
        }
      } catch {}
    }
    updateTray();
    broadcastState();
  },
  onAutoRecovered: async () => {
    await syncRuntimeToServer();
    await pushQuotaStateFromSnapshot();
    const lightCfg = configStore.getLightConfig();
    const dispPayload = displayPayloadFromConfig(lightCfg);
    await serverHost.setDisplaySettings(dispPayload);
    const careEnabled = lightCfg.careMode?.enabled === true;
    await serverHost.setCareMode(careEnabled);
    if (careEnabled) {
      const verifyRes = await serverHost.setVerifySettings({ mode: "guardian" });
      if (verifyRes.ok && verifyRes.data) {
        latestVerifySettings = {
          mode: verifyRes.data.mode || "guardian",
          muted_kinds: Array.isArray(verifyRes.data.muted_kinds) ? verifyRes.data.muted_kinds : (latestVerifySettings?.muted_kinds || []),
        };
      }
    }
    lastSyncedDisplayFp = displayFp(dispPayload);
    asrController.startPolling();
    await refreshServerSnapshot({ includeQuota: false });
    broadcastState();
  },
});

const asrBundleManager = createAsrBundleManager({
  asrDir: paths.asrDir,
  log: (msg) => serverHost?.pushLog?.(msg),
});

const asrController = createAsrController({
  bundleManager: asrBundleManager,
  configStore,
  serverHost,
  nativeAudioDir: paths.nativeAudioDir,
  log: (msg) => serverHost?.pushLog?.(msg),
  onStateChange: () => {
    broadcastState();
  },
});

function buildAppState() {
  const cfg = configStore.getPublicConfig();
  const hostInfo = serverHost.getInfo();
  const autoLaunchSupported = process.platform !== "linux";
  const autoLaunch = autoLaunchSupported && app.isPackaged ? app.getLoginItemSettings().openAtLogin : false;
  return {
    version: defaults.version,
    platform: process.platform,
    systemInfo: {
      platform: process.platform,
      arch: process.arch,
      osRelease: os.release(),
      electronVersion: process.versions.electron || "",
      nodeVersion: process.versions.node || "",
      chromeVersion: process.versions.chrome || "",
    },
    paths: {
      dataDir: paths.dataDir,
      extensionDir: paths.extensionTargetDir,
      logFile: paths.logFile,
    },
    config: cfg,
    autoLaunch,
    autoLaunchSupported,
    serverHost: hostInfo,
    serverStatus: latestServerStatus,
    usage: latestUsage,
    extensionSettings: {
      goal: latestGoal,
      verify: latestVerifySettings,
      perspectives: latestPerspectiveSettings,
      paused: latestServerStatus?.paused === true,
    },
    quota: latestQuota,
    extensionSync: extensionSyncState,
    asr: asrController.getState(),
    update: updateInfo,
  };
}

function broadcastState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send("app:state-updated", buildAppState());
  }
}

function loadTrayIcon(alert) {
  const darkTaskbar = process.platform !== "darwin" && nativeTheme.shouldUseDarkColors;
  const suffix = darkTaskbar ? "White" : "";
  const filename = alert ? `trayAlert${suffix}.png` : `trayTemplate${suffix}.png`;
  const filePath = join(paths.assetsDir, filename);
  if (!existsSync(filePath)) return nativeImage.createEmpty();
  const img = nativeImage.createFromPath(filePath);
  if (!alert && process.platform === "darwin") {
    img.setTemplateImage(true);
  }
  return img;
}

function updateTray() {
  if (!tray) return;
  const hostInfo = serverHost.getInfo();
  const cfg = configStore.getLightConfig();
  const abnormal = hostInfo.state !== "running";
  tray.setImage(loadTrayIcon(abnormal));

  let statusLabel = "AI Watcher · 运行中";
  if (hostInfo.state === "starting") statusLabel = "AI Watcher · 启动中…";
  else if (hostInfo.state === "port_in_use") statusLabel = "AI Watcher · 端口被占用";
  else if (hostInfo.state === "crashed" || hostInfo.state === "stopped") statusLabel = "AI Watcher · 本地服务未运行";

  let accountLabel = "仅本地分析";
  if (cfg.mode === "relay") {
    if (cfg.relay.loggedIn) {
      const rem = latestQuota && Number.isFinite(latestQuota.remaining_today)
        ? ` · 今日剩余 ${Number(latestQuota.remaining_today).toFixed(1)}`
        : "";
      accountLabel = `远程账号 · ${cfg.relay.username}${rem}`;
    } else {
      accountLabel = "远程账号 · 未登录";
    }
  } else if (cfg.mode === "byok") {
    accountLabel = "自定义 API Key";
  }

  tray.setToolTip(statusLabel);
  const menu = Menu.buildFromTemplate([
    { label: statusLabel, enabled: false },
    { type: "separator" },
    { label: "打开主界面", click: () => showMainWindow() },
    { label: "打开 B 站", click: () => { void shell.openExternal("https://www.bilibili.com"); } },
    { type: "separator" },
    { label: accountLabel, enabled: false },
    { label: "重启本地服务", click: () => { void restartAndSync(); } },
    { label: "打开扩展文件夹", click: () => { void openExtensionFolder(); } },
    { type: "separator" },
    { label: "退出 AI Watcher", click: () => { isQuitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(menu);
}

async function refreshServerSnapshot({ includeQuota = false } = {}) {
  const hostInfo = serverHost.getInfo();
  if (hostInfo.state === "running") {
    const [st, disp, usg, goalRes, verifyRes, perspectiveRes] = await Promise.all([
      serverHost.getStatus(),
      serverHost.getDisplaySettings(),
      serverHost.getUsage(7),
      serverHost.getGoal(),
      serverHost.getVerifySettings(),
      serverHost.getPerspectiveSettings(),
    ]);
    latestPerspectiveSettings = perspectiveRes.ok && perspectiveRes.data?.enabled
      ? { auto_enabled: perspectiveRes.data.auto_enabled === true } : null;
    if (st.ok && st.data) latestServerStatus = st.data;
    if (usg.ok && usg.data) latestUsage = usg.data;
    if (goalRes.ok && goalRes.data) latestGoal = goalRes.data.goal ?? null;
    if (verifyRes.ok && verifyRes.data) {
      latestVerifySettings = {
        mode: verifyRes.data.mode || "standard",
        muted_kinds: Array.isArray(verifyRes.data.muted_kinds) ? verifyRes.data.muted_kinds : [],
      };
    }
    if (disp.ok && disp.data) {
      const nextFp = displayFp(disp.data);
      if (nextFp !== lastSyncedDisplayFp) {
        lastSyncedDisplayFp = nextFp;
        const patch = {};
        if (Number.isInteger(disp.data.font_scale)) patch.fontScale = disp.data.font_scale;
        else if (disp.data.text_size) patch.textSize = disp.data.text_size;
        if (Number.isInteger(disp.data.orb_size)) patch.orbSize = disp.data.orb_size;
        if (["light", "dark", "system"].includes(disp.data.theme)) patch.theme = disp.data.theme;
        if (Number.isInteger(disp.data.browse_reminder_minutes)) patch.browseReminderMinutes = disp.data.browse_reminder_minutes;
        if (Object.keys(patch).length) {
          configStore.updateGeneral(patch);
          const updatedCfg = configStore.getLightConfig();
          applyNativeTheme(updatedCfg.theme);
          applyWindowMinSize(updatedCfg.textSize);
        }
      }
    }
  } else {
    latestServerStatus = null;
    latestUsage = null;
    latestGoal = null;
    latestVerifySettings = null;
    latestPerspectiveSettings = null;
  }

  const cfg = configStore.getPublicConfig();
  if (includeQuota && cfg.mode === "relay" && cfg.relay.loggedIn) {
    const token = configStore.getRelayToken();
    const res = await relayGetMe({ relayUrl: cfg.relay.effectiveUrl, token });
    if (res.ok && res.data) {
      latestQuota = res.data;
      const changed = configStore.updateRelayMeta({
        username: res.data.username,
        role: res.data.role,
        model: res.data.model,
        deepseekSearchEnabled: res.data.deepseek_search_enabled === true,
        jevEnabled: res.data.jev_enabled === true,
      });
      if (changed) await syncRuntimeToServer();
      await pushQuotaStateFromSnapshot();
    } else if (res.status === 401 || res.code === "user_disabled") {
      latestQuota = null;
      configStore.clearRelaySession({ switchToOffline: false });
      await syncRuntimeToServer();
    }
  } else if (cfg.mode !== "relay" || !cfg.relay.loggedIn) {
    latestQuota = null;
  }
  updateTray();
  return buildAppState();
}

async function refreshUpdateInfoSafe() {
  try {
    return await refreshUpdateInfo();
  } catch {
    return updateInfo;
  }
}

async function syncRuntimeToServer() {
  const res = await serverHost.syncRuntimeConfig(configStore.getRuntimePayload());
  if (!res?.ok) {
    const detail = res?.data?.error?.message || res?.error || `HTTP ${res?.status ?? 0}`;
    serverHost.pushLog(`[host] 同步运行态配置失败：${detail}`);
  }
  return res;
}

async function pushQuotaStateFromSnapshot() {
  const cfg = configStore.getPublicConfig();
  if (cfg.mode !== "relay" || !cfg.relay.loggedIn || !latestQuota) return null;
  const rawRemaining = latestQuota.remaining_today;
  const remaining = rawRemaining === null || rawRemaining === undefined || rawRemaining === "" ? NaN : Number(rawRemaining);
  if (!Number.isFinite(remaining)) return null;
  const nextState = remaining <= 0 ? "quota_exhausted" : "ok";
  const res = await serverHost.syncQuotaState(nextState);
  if (!res?.ok) {
    const detail = res?.data?.error?.message || res?.error || `HTTP ${res?.status ?? 0}`;
    serverHost.pushLog(`[host] 同步额度状态失败：${detail}`);
  }
  return res;
}

async function restartAndSync() {
  const res = await serverHost.restart();
  if (res.ok) {
    await syncRuntimeToServer();
    const pubCfg = configStore.getPublicConfig();
    const dispPayload = displayPayloadFromConfig(pubCfg);
    await serverHost.setDisplaySettings(dispPayload);
    const careEnabled = pubCfg.careMode?.enabled === true;
    await serverHost.setCareMode(careEnabled);
    if (careEnabled) {
      const verifyRes = await serverHost.setVerifySettings({ mode: "guardian" });
      if (verifyRes.ok && verifyRes.data) {
        latestVerifySettings = {
          mode: verifyRes.data.mode || "guardian",
          muted_kinds: Array.isArray(verifyRes.data.muted_kinds) ? verifyRes.data.muted_kinds : (latestVerifySettings?.muted_kinds || []),
        };
      }
    }
    lastSyncedDisplayFp = displayFp(dispPayload);
    asrController.startPolling();
  }
  await refreshServerSnapshot({ includeQuota: true });
  broadcastState();
  return buildAppState();
}

async function openExtensionFolder() {
  // 只打开目录，不重新同步扩展：避免把「已更新，请重新加载」的状态覆盖成 synced。
  mkdirSync(paths.extensionTargetDir, { recursive: true });
  // 直接在父目录中高亮选中 extension 文件夹，便于用户一步拖入 chrome://extensions
  shell.showItemInFolder(paths.extensionTargetDir);
  broadcastState();
  return extensionSyncState;
}

function applyWindowMinSize(textSize) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (textSize === "largest") {
    mainWindow.setMinimumSize(700, 500);
  } else if (textSize === "large") {
    mainWindow.setMinimumSize(670, 480);
  } else {
    mainWindow.setMinimumSize(640, 460);
  }
}

function createWindow() {
  const cfg = configStore.getLightConfig();
  const bounds = cfg.windowBounds || {};
  const minW = cfg.textSize === "largest" ? 700 : cfg.textSize === "large" ? 670 : 640;
  const minH = cfg.textSize === "largest" ? 500 : cfg.textSize === "large" ? 480 : 460;
  const width = Number.isFinite(bounds.width) && bounds.width >= minW ? bounds.width : 760;
  const height = Number.isFinite(bounds.height) && bounds.height >= minH ? bounds.height : 540;

  mainWindow = new BrowserWindow({
    width,
    height,
    ...(Number.isFinite(bounds.x) && Number.isFinite(bounds.y) ? { x: bounds.x, y: bounds.y } : {}),
    minWidth: minW,
    minHeight: minH,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#0F172A" : "#EEF1F6",
    title: "AI Watcher",
    icon: join(paths.assetsDir, "icon.png"),
    show: false,
    ...(process.platform === "darwin"
      ? { titleBarStyle: "hiddenInset", trafficLightPosition: { x: 16, y: 16 } }
      : { autoHideMenuBar: true }),
    webPreferences: {
      preload: join(import.meta.dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (process.platform !== "darwin") {
    mainWindow.setMenuBarVisibility(false);
  }

  mainWindow.loadFile(join(import.meta.dirname, "renderer", "index.html"));

  // 输入框与文本选区支持右键剪切/复制/粘贴/全选（Windows/Linux 粘贴 API Key 高频路径）
  mainWindow.webContents.on("context-menu", (_event, params) => {
    const items = [];
    if (params.isEditable) {
      items.push(
        { role: "cut", label: "剪切", enabled: params.editFlags.canCut },
        { role: "copy", label: "复制", enabled: params.editFlags.canCopy },
        { role: "paste", label: "粘贴", enabled: params.editFlags.canPaste },
        { type: "separator" },
        { role: "selectAll", label: "全选", enabled: params.editFlags.canSelectAll },
      );
    } else if (params.selectionText) {
      items.push({ role: "copy", label: "复制" });
    }
    if (items.length) {
      Menu.buildFromTemplate(items).popup({ window: mainWindow });
    }
  });

  mainWindow.once("ready-to-show", () => {
    mainWindow?.show();
  });

  const saveBounds = () => {
    if (!mainWindow || mainWindow.isDestroyed() || mainWindow.isMinimized()) return;
    configStore.updateGeneral({ windowBounds: mainWindow.getBounds() });
  };
  mainWindow.on("moved", saveBounds);
  mainWindow.on("resized", saveBounds);

  mainWindow.on("close", (event) => {
    const current = configStore.getLightConfig();
    if (!isQuitting && current.closeToTray) {
      event.preventDefault();
      mainWindow.hide();
      if (process.platform === "darwin") {
        app.dock?.hide();
      }
      if (!current.closeTipShown) {
        configStore.updateGeneral({ closeTipShown: true });
        try {
          if (Notification.isSupported()) {
            new Notification({
              title: "AI Watcher 仍在托盘运行",
              body: "扩展可以继续使用。点击托盘图标可重新打开主界面。",
            }).show();
          }
        } catch {}
      }
    }
  });
}

function showMainWindow() {
  if (process.platform === "darwin") {
    void app.dock?.show();
  }
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function installMenu() {
  const template = [
    ...(process.platform === "darwin"
      ? [{
          label: "AI Watcher",
          submenu: [
            { role: "about", label: "关于 AI Watcher" },
            { type: "separator" },
            { label: "关闭窗口", accelerator: "CmdOrCtrl+W", click: () => mainWindow?.close() },
            { type: "separator" },
            { label: "退出 AI Watcher", accelerator: "CmdOrCtrl+Q", click: () => { isQuitting = true; app.quit(); } },
          ],
        }]
      : []),
    {
      label: "编辑",
      submenu: [
        { role: "undo", label: "撤销" },
        { role: "redo", label: "重做" },
        { type: "separator" },
        { role: "cut", label: "剪切" },
        { role: "copy", label: "复制" },
        { role: "paste", label: "粘贴" },
        { role: "selectAll", label: "全选" },
      ],
    },
    ...(process.platform !== "darwin"
      ? [{
          label: "窗口",
          submenu: [
            { label: "关闭窗口", accelerator: "CmdOrCtrl+W", click: () => mainWindow?.close() },
            { label: "退出 AI Watcher", accelerator: "CmdOrCtrl+Q", click: () => { isQuitting = true; app.quit(); } },
          ],
        }]
      : []),
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function registerIpc() {
  ipcMain.handle("app:get-state", async () => buildAppState());

  ipcMain.handle("app:refresh-overview", async (_e, opts = {}) => {
    return refreshServerSnapshot({ includeQuota: opts?.includeQuota === true });
  });

  ipcMain.handle("usage:get", async (_e, days = 7) => {
    const d = Number.isInteger(days) && days >= 1 && days <= 90 ? days : 7;
    const res = await serverHost.getUsage(d);
    if (!res.ok || !res.data) {
      return { ok: false, message: "本地服务未响应，无法获取用量统计。" };
    }
    if (d === 7) latestUsage = res.data;
    return { ok: true, usage: res.data };
  });

  ipcMain.handle("usage:set-budget", async (_e, limit) => {
    const res = await serverHost.setUsageSettings({ search_daily_budget: limit });
    if (!res.ok || !res.data?.ok) {
      return {
        ok: false,
        message: res.data?.error?.message || "保存每日检索上限失败，请确认本地服务正在运行。",
      };
    }
    const [st, usg] = await Promise.all([serverHost.getStatus(), serverHost.getUsage(7)]);
    if (st.ok && st.data) latestServerStatus = st.data;
    if (usg.ok && usg.data) latestUsage = usg.data;
    const state = buildAppState();
    broadcastState();
    return { ok: true, data: res.data, state };
  });

  ipcMain.handle("relay:login", async (_e, payload = {}) => {
    const relayUrl = configStore.effectiveRelayUrl();
    const res = await relayLogin({
      relayUrl,
      username: String(payload.username ?? "").trim(),
      password: String(payload.password ?? ""),
    });
    if (!res.ok) return { ok: false, message: res.message, code: res.code };
    const token = res.data.token;
    const me = await relayGetMe({ relayUrl, token });
    const user = res.data.user || {};
    const finalUsername = me.ok ? me.data.username : user.username;
    const finalRole = me.ok ? me.data.role : user.role;
    const finalModel = me.ok ? me.data.model : "";
    try {
      configStore.setRelaySession({
        token,
        username: finalUsername,
        role: finalRole,
        expiresAt: res.data.expires_at,
        model: finalModel,
        deepseekSearchEnabled: me.ok && me.data.deepseek_search_enabled === true,
        jevEnabled: me.ok && me.data.jev_enabled === true,
      });
    } catch (error) {
      return { ok: false, message: String(error?.message ?? error) };
    }
    latestQuota = me.ok ? me.data : {
      username: user.username,
      role: user.role,
      daily_limit: user.daily_limit,
      used_today: user.used_today,
      remaining_today: user.remaining_today,
    };
    serverHost.pushLog(`[relay:login] 登录成功 user=${finalUsername} role=${finalRole} url=${relayUrl}`);
    const syncRes = await syncRuntimeToServer();
    if (syncRes?.ok) await pushQuotaStateFromSnapshot();
    const state = await refreshServerSnapshot({ includeQuota: false });
    broadcastState();
    if (!syncRes?.ok) {
      return { ok: false, partialSuccess: true, message: "登录成功，但未能同步到本地服务，请重启本地服务后重试。", state };
    }
    return { ok: true, state };
  });

  ipcMain.handle("relay:register", async (_e, payload = {}) => {
    const relayUrl = configStore.effectiveRelayUrl();
    const reg = await relayRegister({
      relayUrl,
      username: String(payload.username ?? "").trim(),
      password: String(payload.password ?? ""),
      inviteCode: String(payload.inviteCode ?? "").trim(),
    });
    if (!reg.ok) return { ok: false, message: reg.message, code: reg.code };
    let token = reg.data?.token;
    let expiresAt = reg.data?.expires_at;
    let user = reg.data?.user || {};
    if (!token) {
      const login = await relayLogin({
        relayUrl,
        username: String(payload.username ?? "").trim(),
        password: String(payload.password ?? ""),
      });
      if (!login.ok) return { ok: false, message: login.message };
      token = login.data.token;
      expiresAt = login.data.expires_at;
      user = login.data.user || {};
    }
    const me = await relayGetMe({ relayUrl, token });
    const finalUsername = me.ok ? me.data.username : user.username;
    const finalRole = me.ok ? me.data.role : user.role;
    const finalModel = me.ok ? me.data.model : "";
    try {
      configStore.setRelaySession({
        token,
        username: finalUsername,
        role: finalRole,
        expiresAt,
        model: finalModel,
        deepseekSearchEnabled: me.ok && me.data.deepseek_search_enabled === true,
        jevEnabled: me.ok && me.data.jev_enabled === true,
      });
    } catch (error) {
      return { ok: false, message: String(error?.message ?? error) };
    }
    latestQuota = me.ok ? me.data : user;
    serverHost.pushLog(`[relay:register] 注册并登录成功 user=${finalUsername} url=${relayUrl}`);
    const syncRes = await syncRuntimeToServer();
    if (syncRes?.ok) await pushQuotaStateFromSnapshot();
    const state = await refreshServerSnapshot({ includeQuota: false });
    broadcastState();
    if (!syncRes?.ok) {
      return { ok: false, partialSuccess: true, message: "注册登录成功，但未能同步到本地服务，请重启本地服务后重试。", state };
    }
    return { ok: true, state };
  });

  ipcMain.handle("relay:logout", async () => {
    const relayUrl = configStore.effectiveRelayUrl();
    const token = configStore.getRelayToken();
    if (relayUrl && token) {
      await relayLogout({ relayUrl, token }).catch(() => {});
    }
    latestQuota = null;
    configStore.clearRelaySession({ switchToOffline: true });
    await syncRuntimeToServer();
    const state = await refreshServerSnapshot({ includeQuota: false });
    broadcastState();
    return { ok: true, state };
  });

  ipcMain.handle("relay:refresh-quota", async () => {
    const cfg = configStore.getPublicConfig();
    if (!cfg.relay.loggedIn) return { ok: false, message: "当前未登录远程账号" };
    const token = configStore.getRelayToken();
    const res = await relayGetMe({ relayUrl: cfg.relay.effectiveUrl, token });
    if (!res.ok) {
      if (res.status === 401 || res.code === "user_disabled") {
        latestQuota = null;
        configStore.clearRelaySession({ switchToOffline: false });
        await syncRuntimeToServer();
        broadcastState();
      }
      return { ok: false, message: res.message };
    }
    latestQuota = res.data;
    const changed = configStore.updateRelayMeta({ username: res.data.username, role: res.data.role, model: res.data.model,
      deepseekSearchEnabled: res.data.deepseek_search_enabled === true, jevEnabled: res.data.jev_enabled === true });
    if (changed) await syncRuntimeToServer();
    await pushQuotaStateFromSnapshot();
    const state = await refreshServerSnapshot({ includeQuota: false });
    broadcastState();
    return { ok: true, state };
  });

  ipcMain.handle("byok:save", async (_e, payload = {}) => {
    try {
      configStore.saveByok({
        baseUrl: payload.baseUrl,
        model: payload.model,
        modelKey: payload.modelKey,
        searchKey: payload.searchKey,
        supplementKey: payload.supplementKey,
        clearSupplementKey: payload.clearSupplementKey === true,
        clearModelKey: payload.clearModelKey === true,
        clearSearchKey: payload.clearSearchKey === true,
        activate: true,
      });
    } catch (error) {
      return { ok: false, message: String(error?.message ?? error) };
    }
    const runtimePayload = configStore.getRuntimePayload();
    serverHost.pushLog(
      `[byok:save] baseUrl=${runtimePayload.model?.baseUrl || "(none)"} model=${runtimePayload.model?.model || "(none)"} hasModelKey=${Boolean(runtimePayload.model?.key)} hasSearchKey=${Boolean(runtimePayload.search?.key)}`,
    );
    const syncRes = await syncRuntimeToServer();
    const state = await refreshServerSnapshot({ includeQuota: false });
    broadcastState();
    if (!syncRes?.ok) {
      return { ok: false, message: "配置已保存，但未能同步到本地服务，请重启本地服务后重试。", state };
    }
    return { ok: true, state };
  });

  ipcMain.handle("byok:test", async (_e, payload = {}) => {
    const draft = configStore.resolveByokDraft(payload);
    serverHost.pushLog(
      `[byok:test] baseUrl=${draft.model.baseUrl} model=${draft.model.model} hasModelKey=${Boolean(draft.model.key)} keyLen=${draft.model.key.length} hasSearchKey=${Boolean(draft.search.key)}`,
    );
    const res = await serverHost.testConnection(draft);
    if (res.ok) {
      const m = res.data?.model;
      const s = res.data?.search;
      serverHost.pushLog(
        `[byok:test] result model=${m?.ok ? "ok" : m?.reason || "err"}(${m?.status ?? "-"}) search=${s?.ok ? "ok" : s?.reason || "err"}(${s?.status ?? "-"})`,
      );
      return { ok: true, result: res.data };
    }
    return { ok: false, message: extractErrorMessage(res.data?.error, "测试未能完成") };
  });

  ipcMain.handle("connection:test-current", async () => {
    const res = await serverHost.testConnection({});
    return res.ok ? { ok: true, result: res.data } : { ok: false, message: extractErrorMessage(res.data?.error, "测试未能完成") };
  });

  ipcMain.handle("mode:switch", async (_e, mode) => {
    try {
      configStore.setMode(mode);
    } catch (error) {
      return { ok: false, message: String(error?.message ?? error) };
    }
    const syncRes = await syncRuntimeToServer();
    const state = await refreshServerSnapshot({ includeQuota: mode === "relay" });
    broadcastState();
    if (!syncRes?.ok) {
      return { ok: false, message: "模式已保存，但未能同步到本地服务，请重启本地服务后重试。", state };
    }
    return { ok: true, state };
  });

  async function applyDisplaySettingsPatch(patch = {}) {
    const generalPatch = {};
    if (patch.fontScale != null || patch.font_scale != null) {
      const raw = Number(patch.fontScale ?? patch.font_scale);
      if (Number.isFinite(raw)) generalPatch.fontScale = Math.round(Math.max(85, Math.min(130, raw)));
    } else if (patch.textSize != null || patch.text_size != null) {
      const raw = patch.textSize ?? patch.text_size;
      const valid = raw === "xlarge" ? "largest" : ["standard", "large", "largest"].includes(raw) ? raw : null;
      if (valid) generalPatch.textSize = valid;
    }
    if (patch.orbSize != null || patch.orb_size != null) {
      const raw = Number(patch.orbSize ?? patch.orb_size);
      if (Number.isFinite(raw)) generalPatch.orbSize = Math.round(Math.max(40, Math.min(80, raw)));
    }
    if (patch.theme != null && ["light", "dark", "system"].includes(patch.theme)) {
      generalPatch.theme = patch.theme;
    }
    if (patch.browseReminderMinutes != null || patch.browse_reminder_minutes != null) {
      const raw = Number(patch.browseReminderMinutes ?? patch.browse_reminder_minutes);
      if (Number.isFinite(raw)) generalPatch.browseReminderMinutes = Math.round(Math.max(0, Math.min(240, raw)));
    }
    if (Object.keys(generalPatch).length) {
      configStore.updateGeneral(generalPatch);
    }
    const cfg = configStore.getLightConfig();
    applyNativeTheme(cfg.theme);
    applyWindowMinSize(cfg.textSize);
    const payload = displayPayloadFromConfig(cfg);
    lastSyncedDisplayFp = displayFp(payload);
    await serverHost.setDisplaySettings(payload);
    const state = buildAppState();
    broadcastState();
    return { ok: true, state };
  }

  ipcMain.handle("settings:text-size", async (_e, size) => {
    const valid = size === "xlarge" ? "largest" : ["standard", "large", "largest"].includes(size) ? size : "standard";
    return applyDisplaySettingsPatch({ textSize: valid });
  });

  ipcMain.handle("settings:display", async (_e, patch = {}) => {
    return applyDisplaySettingsPatch(patch);
  });

  ipcMain.handle("care:enter", async (_e, payload = {}) => {
    const pin = typeof payload?.pin === "string" ? payload.pin.trim() : "";
    const currentCfg = configStore.getLightConfig();
    const previousPrefs = {
      fontScale: currentCfg.fontScale,
      orbSize: currentCfg.orbSize,
      browseReminderMinutes: currentCfg.browseReminderMinutes,
      verifyMode: latestVerifySettings?.mode || "standard",
    };
    try {
      configStore.enterCareMode({ pin, previousPrefs });
    } catch (error) {
      return { ok: false, message: String(error?.message ?? error) };
    }
    await applyDisplaySettingsPatch({
      fontScale: 130,
      orbSize: 72,
      browseReminderMinutes: 30,
    });
    const verifyRes = await serverHost.setVerifySettings({ mode: "guardian" });
    if (verifyRes.ok && verifyRes.data) {
      latestVerifySettings = {
        mode: verifyRes.data.mode || "guardian",
        muted_kinds: Array.isArray(verifyRes.data.muted_kinds) ? verifyRes.data.muted_kinds : (latestVerifySettings?.muted_kinds || []),
      };
    }
    await serverHost.setCareMode(true);
    const state = buildAppState();
    broadcastState();
    return { ok: true, state };
  });

  ipcMain.handle("care:verify-pin", async (_e, payload = {}) => {
    const pin = typeof payload?.pin === "string" ? payload.pin.trim() : "";
    const valid = configStore.verifyCarePin(pin);
    return valid ? { ok: true } : { ok: false, message: "密码不正确，请重新输入" };
  });

  ipcMain.handle("care:exit", async (_e, payload = {}) => {
    const pin = typeof payload?.pin === "string" ? payload.pin.trim() : "";
    const res = configStore.exitCareMode({ pin });
    if (!res.ok) return { ok: false, message: res.message || "密码不正确" };
    const prev = res.previousPrefs || {
      fontScale: 100,
      orbSize: 56,
      browseReminderMinutes: 0,
      verifyMode: "standard",
    };
    await applyDisplaySettingsPatch({
      fontScale: prev.fontScale,
      orbSize: prev.orbSize,
      browseReminderMinutes: prev.browseReminderMinutes,
    });
    const verifyRes = await serverHost.setVerifySettings({ mode: prev.verifyMode || "standard" });
    if (verifyRes.ok && verifyRes.data) {
      latestVerifySettings = {
        mode: verifyRes.data.mode || prev.verifyMode || "standard",
        muted_kinds: Array.isArray(verifyRes.data.muted_kinds) ? verifyRes.data.muted_kinds : (latestVerifySettings?.muted_kinds || []),
      };
    }
    await serverHost.setCareMode(false);
    const state = buildAppState();
    broadcastState();
    return { ok: true, state };
  });

  ipcMain.handle("settings:reset-data", async () => {
    const res = await serverHost.resetData();
    if (!res.ok) {
      if (res.data?.partial) {
        await refreshServerSnapshot({ includeQuota: false });
        broadcastState();
      }
      return {
        ok: false,
        partial: Boolean(res.data?.partial),
        message: res.data?.error?.message || "本地服务未响应，数据未清空。",
      };
    }
    const state = await refreshServerSnapshot({ includeQuota: false });
    broadcastState();
    return { ok: true, cleared: res.data?.cleared ?? {}, state };
  });

  ipcMain.handle("settings:relay-url", async (_e, url) => {
    const text = String(url ?? "").trim().replace(/\/+$/, "");
    if (text) {
      try {
        const parsed = new URL(text);
        const host = parsed.hostname.toLowerCase();
        const isLoopback = host === "127.0.0.1" || host === "::1" || host === "[::1]" || host === "localhost";
        if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback)) {
          return { ok: false, message: "远程服务地址必须使用 HTTPS。" };
        }
      } catch {
        return { ok: false, message: "远程服务地址格式不正确。" };
      }
    }
    const { changed } = configStore.setRelayUrlOverride(text);
    if (changed) {
      latestQuota = null;
      await syncRuntimeToServer();
    }
    const state = await refreshServerSnapshot({ includeQuota: false });
    broadcastState();
    return { ok: true, changed, state };
  });

  ipcMain.handle("settings:general", async (_e, patch = {}) => {
    configStore.updateGeneral(patch);
    const state = buildAppState();
    broadcastState();
    return { ok: true, state };
  });

  ipcMain.handle("settings:auto-launch", async (_e, enabled) => {
    if (process.platform !== "linux" && app.isPackaged) {
      app.setLoginItemSettings({ openAtLogin: enabled === true });
    }
    return { ok: true, state: buildAppState() };
  });

  ipcMain.handle("server:restart", async () => restartAndSync());

  ipcMain.handle("extension:sync", async () => {
    extensionSyncState = syncExtensionDir({
      sourceDir: paths.extensionSourceDir,
      targetDir: paths.extensionTargetDir,
      log: serverHost.pushLog,
    });
    broadcastState();
    return { ok: true, extensionSync: extensionSyncState };
  });

  ipcMain.handle("shell:open-path", async (_e, target) => {
    if (target === "extension") return openExtensionFolder();
    if (target === "data") {
      mkdirSync(paths.dataDir, { recursive: true });
      await shell.openPath(paths.dataDir);
      return { ok: true };
    }
    if (target === "log") {
      if (existsSync(paths.logFile)) await shell.openPath(paths.logFile);
      else {
        mkdirSync(join(paths.userDataDir, "logs"), { recursive: true });
        await shell.openPath(join(paths.userDataDir, "logs"));
      }
      return { ok: true };
    }
    return { ok: false };
  });

  ipcMain.handle("shell:open-external", async (_e, url) => {
    try {
      const parsed = new URL(String(url ?? ""));
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        await shell.openExternal(parsed.href);
        return { ok: true };
      }
    } catch {}
    return { ok: false };
  });

  ipcMain.handle("clipboard:copy", async (_e, text) => {
    clipboard.writeText(String(text ?? ""));
    return { ok: true };
  });

  ipcMain.handle("logs:get", async () => ({ ok: true, lines: serverHost.getLogs() }));

  ipcMain.handle("onboarding:complete", async () => {
    configStore.updateGeneral({ firstRunCompleted: true });
    broadcastState();
    return { ok: true, state: buildAppState() };
  });

  ipcMain.handle("asr:check-manifest", async () => {
    try {
      const manifest = await asrController.checkManifest();
      return { ok: true, manifest };
    } catch (error) {
      return { ok: false, message: String(error?.message ?? error) };
    }
  });

  ipcMain.handle("asr:download", async () => {
    try {
      const info = await asrController.startDownload();
      return { ok: true, info, state: buildAppState() };
    } catch (error) {
      const aborted = error?.name === "AbortError";
      return {
        ok: false,
        aborted,
        message: aborted ? "已取消下载" : String(error?.message ?? error),
        state: buildAppState(),
      };
    }
  });

  ipcMain.handle("asr:cancel-download", async () => {
    const cancelled = asrController.cancelDownload();
    return { ok: true, cancelled, state: buildAppState() };
  });

  ipcMain.handle("asr:pick-and-import", async () => {
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: "选择开源语音增强包归档",
      properties: ["openFile"],
      filters: [
        { name: "增强包归档", extensions: ["tar.gz", "gz", "tgz", "zip"] },
      ],
    });
    if (picked.canceled || !picked.filePaths?.length) {
      return { ok: false, canceled: true };
    }
    try {
      const info = await asrController.importLocalArchive(picked.filePaths[0]);
      return { ok: true, info, state: buildAppState() };
    } catch (error) {
      return { ok: false, message: String(error?.message ?? error), state: buildAppState() };
    }
  });

  ipcMain.handle("asr:uninstall", async () => {
    const res = await asrController.uninstall();
    return { ok: true, ...res, state: buildAppState() };
  });

  ipcMain.handle("asr:set-enabled", async (_e, enabled) => {
    await asrController.setEnabled(enabled === true);
    return { ok: true, state: buildAppState() };
  });

  ipcMain.handle("asr:set-mirror-url", async (_e, url) => {
    const text = String(url ?? "").trim().replace(/\/+$/, "");
    if (text) {
      try {
        const parsed = new URL(text);
        const host = parsed.hostname.toLowerCase();
        const isLoopback = host === "127.0.0.1" || host === "::1" || host === "[::1]" || host === "localhost";
        if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback)) {
          return { ok: false, message: "增强包镜像地址必须使用 HTTPS（本机测试允许 HTTP）。" };
        }
      } catch {
        return { ok: false, message: "增强包镜像地址格式不正确。" };
      }
    }
    await asrController.setMirrorUrl(text);
    return { ok: true, state: buildAppState() };
  });

  ipcMain.handle("asr:open-permission-settings", async () => {
    if (process.platform === "darwin") {
      await shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture");
      return { ok: true };
    }
    return { ok: false };
  });

  ipcMain.handle("ext-settings:get", async () => {
    const state = await refreshServerSnapshot({ includeQuota: false });
    broadcastState();
    return { ok: state.serverHost?.state === "running", state };
  });

  ipcMain.handle("ext-settings:save-goal", async (_e, payload = {}) => {
    const goalText = String(payload.goal_text ?? "").trim();
    if (!goalText) {
      return { ok: false, message: "请输入目标内容。" };
    }
    const intentMode = String(payload.intent_mode ?? "relax");
    const res = await serverHost.setGoal({
      goal_text: goalText,
      intent_mode: intentMode,
      defer_analysis: true,
    });
    if (!res.ok || !res.data) {
      return {
        ok: false,
        message: res.data?.error?.message || "保存目标失败，请确认本地服务正在运行。",
      };
    }
    const goalRes = await serverHost.getGoal();
    if (goalRes.ok && goalRes.data) {
      latestGoal = goalRes.data.goal ?? null;
    } else {
      latestGoal = {
        present: true,
        text: res.data.goal_text || goalText,
        goal_text: res.data.goal_text || goalText,
        intent_mode: res.data.intent_mode || intentMode,
        analysis_pending: Boolean(res.data.analysis_pending),
      };
    }
    const state = buildAppState();
    broadcastState();
    return { ok: true, goal: latestGoal, state };
  });

  ipcMain.handle("ext-settings:clear-goal", async () => {
    const res = await serverHost.clearGoal();
    if (!res.ok) {
      return {
        ok: false,
        message: res.data?.error?.message || "清除目标失败，请确认本地服务正在运行。",
      };
    }
    latestGoal = null;
    const state = buildAppState();
    broadcastState();
    return { ok: true, goal: null, state };
  });

  ipcMain.handle("ext-settings:set-verify", async (_e, payload = {}) => {
    const body = {};
    if (Object.hasOwn(payload, "mode")) body.mode = payload.mode;
    if (Object.hasOwn(payload, "muted_kinds")) body.muted_kinds = payload.muted_kinds;
    const res = await serverHost.setVerifySettings(body);
    if (!res.ok || !res.data?.ok) {
      return {
        ok: false,
        message: res.data?.error?.message || "保存核验设置失败，请确认本地服务正在运行。",
      };
    }
    latestVerifySettings = {
      mode: res.data.mode || "standard",
      muted_kinds: Array.isArray(res.data.muted_kinds) ? res.data.muted_kinds : [],
    };
    const state = buildAppState();
    broadcastState();
    return { ok: true, verify: latestVerifySettings, state };
  });

  ipcMain.handle("ext-settings:set-perspectives", async (_e, enabled) => {
    if (typeof enabled !== "boolean") return { ok: false, message: "自动分析设置无效。" };
    const res = await serverHost.setPerspectiveSettings(enabled);
    if (!res.ok || !res.data?.enabled || res.data.auto_enabled !== enabled) {
      return { ok: false, message: "保存自动分析设置失败，请检查本地服务。" };
    }
    latestPerspectiveSettings = { auto_enabled: enabled };
    broadcastState();
    return { ok: true, state: buildAppState() };
  });

  ipcMain.handle("ext-settings:set-paused", async (_e, paused) => {
    const next = paused === true;
    const res = await serverHost.setPaused(next);
    if (!res.ok || !res.data?.ok) {
      return {
        ok: false,
        message: res.data?.error?.message || "切换采集状态失败，请确认本地服务正在运行。",
      };
    }
    const st = await serverHost.getStatus();
    if (st.ok && st.data) latestServerStatus = st.data;
    else if (latestServerStatus) latestServerStatus = { ...latestServerStatus, paused: res.data.paused === true };
    const state = buildAppState();
    broadcastState();
    return { ok: true, paused: res.data.paused === true, state };
  });

  ipcMain.handle("ext-settings:export-jsonl", async () => {
    const res = await serverHost.exportJsonl();
    if (!res.ok) {
      return { ok: false, message: "无法导出浏览记录，请确认本地服务正在运行。" };
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const picked = await dialog.showSaveDialog(mainWindow, {
      title: "导出浏览记录（JSONL）",
      defaultPath: `ai-watcher-${stamp}.jsonl`,
      filters: [{ name: "JSONL 浏览记录", extensions: ["jsonl"] }],
    });
    if (picked.canceled || !picked.filePath) {
      return { ok: false, canceled: true };
    }
    try {
      writeFileSync(picked.filePath, res.text, "utf8");
      return { ok: true, filePath: picked.filePath };
    } catch (error) {
      return { ok: false, message: "写入导出文件失败：" + String(error?.message ?? error) };
    }
  });

  ipcMain.handle("ext-settings:export-diagnostics", async () => {
    const res = await serverHost.getDiagnostics();
    if (!res.ok) {
      return { ok: false, message: "无法导出测试报告，请确认本地服务正在运行。" };
    }
    const picked = await dialog.showSaveDialog(mainWindow, {
      title: "导出测试报告",
      defaultPath: "ai-watcher-diagnostics.md",
      filters: [{ name: "Markdown 报告", extensions: ["md"] }],
    });
    if (picked.canceled || !picked.filePath) {
      return { ok: false, canceled: true };
    }
    try {
      writeFileSync(picked.filePath, res.text, "utf8");
      return { ok: true, filePath: picked.filePath };
    } catch (error) {
      return { ok: false, message: "写入报告文件失败：" + String(error?.message ?? error) };
    }
  });
}

app.on("second-instance", () => {
  showMainWindow();
});

app.on("before-quit", (event) => {
  isQuitting = true;
  if (cleanExitDone) return;
  event.preventDefault();
  void asrController.stop()
    .catch(() => {})
    .then(() => serverHost.stop())
    .finally(() => {
      cleanExitDone = true;
      app.exit(0);
    });
});

app.on("window-all-closed", () => {
  // 托盘常驻模式下不自动退出；仅非托盘模式才退出
  if (!configStore.getLightConfig().closeToTray && process.platform !== "darwin") {
    isQuitting = true;
    app.quit();
  }
});

app.on("activate", () => {
  showMainWindow();
});

app.whenReady().then(async () => {
  // 原生主题在 app ready 之后设置，避免启动早期触发钥匙串解密。
  applyNativeTheme(configStore.getLightConfig().theme);
  const initialDisplay = displayPayloadFromConfig(configStore.getLightConfig());
  lastSyncedDisplayFp = displayFp(initialDisplay);
  installMenu();
  registerIpc();

  extensionSyncState = syncExtensionDir({
    sourceDir: paths.extensionSourceDir,
    targetDir: paths.extensionTargetDir,
    log: serverHost.pushLog,
  });

  tray = new Tray(loadTrayIcon(false));
  tray.on("click", () => {
    if (process.platform !== "darwin") showMainWindow();
  });
  tray.on("double-click", () => showMainWindow());
  nativeTheme.on("updated", () => updateTray());
  updateTray();

  createWindow();

  const started = await serverHost.start();
  if (started.ok) {
    await syncRuntimeToServer();
    const lightCfg = configStore.getLightConfig();
    const dispPayload = displayPayloadFromConfig(lightCfg);
    await serverHost.setDisplaySettings(dispPayload);
    await serverHost.setCareMode(lightCfg.careMode?.enabled === true);
    lastSyncedDisplayFp = displayFp(dispPayload);
    asrController.startPolling();
  }
  await refreshServerSnapshot({ includeQuota: true });
  broadcastState();
  void refreshUpdateInfoSafe();
});
