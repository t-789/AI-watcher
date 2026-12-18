const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("aiWatcherDesktop", {
  getAppState: () => ipcRenderer.invoke("app:get-state"),
  refreshOverview: (opts) => ipcRenderer.invoke("app:refresh-overview", opts),
  getUsage: (days) => ipcRenderer.invoke("usage:get", days),
  setSearchDailyBudget: (limit) => ipcRenderer.invoke("usage:set-budget", limit),
  relayLogin: (payload) => ipcRenderer.invoke("relay:login", payload),
  relayRegister: (payload) => ipcRenderer.invoke("relay:register", payload),
  relayLogout: () => ipcRenderer.invoke("relay:logout"),
  relayRefreshQuota: () => ipcRenderer.invoke("relay:refresh-quota"),
  saveByok: (payload) => ipcRenderer.invoke("byok:save", payload),
  testByok: (payload) => ipcRenderer.invoke("byok:test", payload),
  testCurrent: () => ipcRenderer.invoke("connection:test-current"),
  switchMode: (mode) => ipcRenderer.invoke("mode:switch", mode),
  setTextSize: (size) => ipcRenderer.invoke("settings:text-size", size),
  setDisplaySettings: (patch) => ipcRenderer.invoke("settings:display", patch),
  enterCareMode: (payload) => ipcRenderer.invoke("care:enter", payload),
  exitCareMode: (payload) => ipcRenderer.invoke("care:exit", payload),
  verifyCarePin: (payload) => ipcRenderer.invoke("care:verify-pin", payload),
  resetLocalData: () => ipcRenderer.invoke("settings:reset-data"),
  setRelayUrlOverride: (url) => ipcRenderer.invoke("settings:relay-url", url),
  setGeneralOptions: (patch) => ipcRenderer.invoke("settings:general", patch),
  setAutoLaunch: (enabled) => ipcRenderer.invoke("settings:auto-launch", enabled),
  restartLocalServer: () => ipcRenderer.invoke("server:restart"),
  syncExtension: () => ipcRenderer.invoke("extension:sync"),
  openPath: (target) => ipcRenderer.invoke("shell:open-path", target),
  openExternal: (target) => ipcRenderer.invoke("shell:open-external", target),
  copyText: (text) => ipcRenderer.invoke("clipboard:copy", text),
  getLogs: () => ipcRenderer.invoke("logs:get"),
  completeOnboarding: () => ipcRenderer.invoke("onboarding:complete"),
  asrCheckManifest: () => ipcRenderer.invoke("asr:check-manifest"),
  asrDownload: () => ipcRenderer.invoke("asr:download"),
  asrCancelDownload: () => ipcRenderer.invoke("asr:cancel-download"),
  asrPickAndImport: () => ipcRenderer.invoke("asr:pick-and-import"),
  asrUninstall: () => ipcRenderer.invoke("asr:uninstall"),
  asrSetEnabled: (enabled) => ipcRenderer.invoke("asr:set-enabled", enabled),
  asrSetMirrorUrl: (url) => ipcRenderer.invoke("asr:set-mirror-url", url),
  asrOpenPermissionSettings: () => ipcRenderer.invoke("asr:open-permission-settings"),
  getExtensionSettings: () => ipcRenderer.invoke("ext-settings:get"),
  saveGoal: (payload) => ipcRenderer.invoke("ext-settings:save-goal", payload),
  clearGoal: () => ipcRenderer.invoke("ext-settings:clear-goal"),
  setVerifySettings: (payload) => ipcRenderer.invoke("ext-settings:set-verify", payload),
  setPerspectiveSettings: (enabled) => ipcRenderer.invoke("ext-settings:set-perspectives", enabled),
  setCapturePaused: (paused) => ipcRenderer.invoke("ext-settings:set-paused", paused),
  exportJsonl: () => ipcRenderer.invoke("ext-settings:export-jsonl"),
  exportDiagnostics: () => ipcRenderer.invoke("ext-settings:export-diagnostics"),
  onStateUpdated: (listener) => {
    const handler = (_event, data) => listener(data);
    ipcRenderer.on("app:state-updated", handler);
    return () => ipcRenderer.removeListener("app:state-updated", handler);
  },
  onShortcut: (listener) => {
    const handler = (_event, action) => listener(action);
    ipcRenderer.on("app:shortcut", handler);
    return () => ipcRenderer.removeListener("app:shortcut", handler);
  },
});
