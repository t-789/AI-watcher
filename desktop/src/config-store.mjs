import { safeStorage } from "electron";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const DEFAULT_MODEL_BASE_URL = "https://api.deepseek.com";
const DEFAULT_MODEL_NAME = "deepseek-chat";

function encryptValue(plain) {
  const text = String(plain ?? "").trim();
  if (!text) return null;
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error("当前系统安全凭据存储不可用，无法安全保存密钥");
  }
  return safeStorage.encryptString(text).toString("base64");
}

function decryptValue(cipherB64) {
  if (typeof cipherB64 !== "string" || !cipherB64) return "";
  if (!safeStorage.isEncryptionAvailable()) return "";
  try {
    return safeStorage.decryptString(Buffer.from(cipherB64, "base64"));
  } catch {
    return "";
  }
}

function normaliseUrl(raw) {
  return String(raw ?? "").trim().replace(/\/+$/, "");
}

export function createConfigStore({ file, defaultRelayUrl = "" }) {
  let data = {
    mode: "offline",
    firstRunCompleted: false,
    closeToTray: true,
    closeTipShown: false,
    textSize: "standard",
    windowBounds: null,
    relay: {
      urlOverride: "",
      username: "",
      role: "user",
      expiresAt: null,
      model: "",
      tokenEnc: null,
    },
    byok: {
      baseUrl: DEFAULT_MODEL_BASE_URL,
      model: DEFAULT_MODEL_NAME,
      modelKeyEnc: null,
      searchKeyEnc: null,
    },
  };

  function load() {
    if (!existsSync(file)) return;
    try {
      const raw = JSON.parse(readFileSync(file, "utf8"));
      if (!raw || typeof raw !== "object") return;
      if (["relay", "byok", "offline"].includes(raw.mode)) data.mode = raw.mode;
      if (typeof raw.firstRunCompleted === "boolean") data.firstRunCompleted = raw.firstRunCompleted;
      if (typeof raw.closeToTray === "boolean") data.closeToTray = raw.closeToTray;
      if (typeof raw.closeTipShown === "boolean") data.closeTipShown = raw.closeTipShown;
      if (["standard", "large", "largest"].includes(raw.textSize)) data.textSize = raw.textSize;
      if (raw.windowBounds && typeof raw.windowBounds === "object") data.windowBounds = raw.windowBounds;
      if (raw.relay && typeof raw.relay === "object") {
        data.relay = {
          urlOverride: normaliseUrl(raw.relay.urlOverride),
          username: typeof raw.relay.username === "string" ? raw.relay.username : "",
          role: raw.relay.role === "admin" ? "admin" : "user",
          expiresAt: Number.isFinite(raw.relay.expiresAt) ? raw.relay.expiresAt : null,
          model: typeof raw.relay.model === "string" ? raw.relay.model : "",
          tokenEnc: typeof raw.relay.tokenEnc === "string" ? raw.relay.tokenEnc : null,
        };
      }
      if (raw.byok && typeof raw.byok === "object") {
        data.byok = {
          baseUrl: normaliseUrl(raw.byok.baseUrl) || DEFAULT_MODEL_BASE_URL,
          model: typeof raw.byok.model === "string" && raw.byok.model.trim() ? raw.byok.model.trim() : DEFAULT_MODEL_NAME,
          modelKeyEnc: typeof raw.byok.modelKeyEnc === "string" ? raw.byok.modelKeyEnc : null,
          searchKeyEnc: typeof raw.byok.searchKeyEnc === "string" ? raw.byok.searchKeyEnc : null,
        };
      }
    } catch {
      // 配置文件损坏时保留默认空配置，不阻塞启动
    }
  }

  function persist() {
    mkdirSync(dirname(file), { recursive: true });
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
    renameSync(tmp, file);
  }

  function effectiveRelayUrl() {
    return data.relay.urlOverride || normaliseUrl(defaultRelayUrl);
  }

  function getRelayToken() {
    if (!data.relay.tokenEnc) return "";
    if (Number.isFinite(data.relay.expiresAt) && data.relay.expiresAt <= Date.now()) return "";
    return decryptValue(data.relay.tokenEnc);
  }

  function getPublicConfig() {
    const relayToken = getRelayToken();
    return {
      mode: data.mode,
      firstRunCompleted: data.firstRunCompleted,
      closeToTray: data.closeToTray,
      closeTipShown: data.closeTipShown,
      textSize: data.textSize,
      windowBounds: data.windowBounds,
      encryptionAvailable: safeStorage.isEncryptionAvailable(),
      relay: {
        defaultUrl: normaliseUrl(defaultRelayUrl),
        urlOverride: data.relay.urlOverride,
        effectiveUrl: effectiveRelayUrl(),
        loggedIn: Boolean(relayToken),
        username: data.relay.username,
        role: data.relay.role,
        expiresAt: data.relay.expiresAt,
        model: data.relay.model,
      },
      byok: {
        baseUrl: data.byok.baseUrl,
        model: data.byok.model,
        hasModelKey: Boolean(decryptValue(data.byok.modelKeyEnc)),
        hasSearchKey: Boolean(decryptValue(data.byok.searchKeyEnc)),
      },
    };
  }

  function getRuntimePayload() {
    if (data.mode === "relay") {
      const token = getRelayToken();
      const relayUrl = effectiveRelayUrl();
      if (!token || !relayUrl) {
        return { mode: "offline", model: null, search: null, account: null };
      }
      return {
        mode: "relay",
        model: {
          baseUrl: `${relayUrl}/v1`,
          model: data.relay.model || DEFAULT_MODEL_NAME,
          key: token,
        },
        search: {
          baseUrl: `${relayUrl}/v1/web-search`,
          key: token,
        },
        account: {
          username: data.relay.username,
          role: data.relay.role,
        },
      };
    }
    if (data.mode === "byok") {
      const modelKey = decryptValue(data.byok.modelKeyEnc);
      const searchKey = decryptValue(data.byok.searchKeyEnc);
      return {
        mode: "byok",
        model: modelKey
          ? { baseUrl: data.byok.baseUrl || DEFAULT_MODEL_BASE_URL, model: data.byok.model || DEFAULT_MODEL_NAME, key: modelKey }
          : null,
        search: searchKey ? { baseUrl: null, key: searchKey } : null,
        account: null,
      };
    }
    return { mode: "offline", model: null, search: null, account: null };
  }

  function setRelaySession({ token, username, role, expiresAt, model }) {
    data.relay.tokenEnc = encryptValue(token);
    data.relay.username = String(username ?? "");
    data.relay.role = role === "admin" ? "admin" : "user";
    data.relay.expiresAt = Number.isFinite(expiresAt) ? expiresAt : null;
    if (typeof model === "string" && model.trim()) data.relay.model = model.trim();
    data.mode = "relay";
    data.firstRunCompleted = true;
    persist();
  }

  function clearRelaySession({ switchToOffline = true } = {}) {
    data.relay.tokenEnc = null;
    data.relay.username = "";
    data.relay.role = "user";
    data.relay.expiresAt = null;
    data.relay.model = "";
    if (switchToOffline && data.mode === "relay") {
      data.mode = "offline";
    }
    persist();
  }

  function saveByok({ baseUrl, model, modelKey, searchKey, clearModelKey = false, clearSearchKey = false, activate = true }) {
    const nextBaseUrl = normaliseUrl(baseUrl) || DEFAULT_MODEL_BASE_URL;
    const nextModel = String(model ?? "").trim() || DEFAULT_MODEL_NAME;
    const baseChanged = normaliseUrl(data.byok.baseUrl) !== nextBaseUrl;
    if (clearModelKey) {
      data.byok.modelKeyEnc = null;
    } else if (typeof modelKey === "string" && modelKey.trim()) {
      data.byok.modelKeyEnc = encryptValue(modelKey.trim());
    } else if (baseChanged && data.byok.modelKeyEnc) {
      throw new Error("更换模型接口地址后，必须重新填写该地址对应的 API Key");
    }

    if (clearSearchKey) {
      data.byok.searchKeyEnc = null;
    } else if (typeof searchKey === "string" && searchKey.trim()) {
      data.byok.searchKeyEnc = encryptValue(searchKey.trim());
    }

    data.byok.baseUrl = nextBaseUrl;
    data.byok.model = nextModel;
    if (activate) {
      data.mode = "byok";
      data.firstRunCompleted = true;
    }
    persist();
  }

  function resolveByokDraft({ baseUrl, model, modelKey, searchKey } = {}) {
    const nextBaseUrl = normaliseUrl(baseUrl) || data.byok.baseUrl || DEFAULT_MODEL_BASE_URL;
    const nextModel = String(model ?? "").trim() || data.byok.model || DEFAULT_MODEL_NAME;
    const resolvedModelKey = typeof modelKey === "string" && modelKey.trim()
      ? modelKey.trim()
      : (normaliseUrl(data.byok.baseUrl) === nextBaseUrl ? decryptValue(data.byok.modelKeyEnc) : "");
    const resolvedSearchKey = typeof searchKey === "string" && searchKey.trim()
      ? searchKey.trim()
      : decryptValue(data.byok.searchKeyEnc);
    return {
      model: { baseUrl: nextBaseUrl, model: nextModel, key: resolvedModelKey },
      search: { baseUrl: null, key: resolvedSearchKey },
    };
  }

  function setMode(mode) {
    if (!["relay", "byok", "offline"].includes(mode)) throw new Error("无效的连接模式");
    data.mode = mode;
    data.firstRunCompleted = true;
    persist();
  }

  function setRelayUrlOverride(url) {
    const cleaned = normaliseUrl(url);
    if (cleaned !== data.relay.urlOverride) {
      data.relay.urlOverride = cleaned;
      // 地址变更后清除旧 Token，避免发往新地址
      data.relay.tokenEnc = null;
      data.relay.username = "";
      data.relay.role = "user";
      data.relay.expiresAt = null;
      data.relay.model = "";
      persist();
      return { changed: true };
    }
    return { changed: false };
  }

  function updateGeneral(patch = {}) {
    if (typeof patch.firstRunCompleted === "boolean") data.firstRunCompleted = patch.firstRunCompleted;
    if (typeof patch.closeToTray === "boolean") data.closeToTray = patch.closeToTray;
    if (typeof patch.closeTipShown === "boolean") data.closeTipShown = patch.closeTipShown;
    if (["standard", "large", "largest"].includes(patch.textSize)) data.textSize = patch.textSize;
    if (patch.windowBounds && typeof patch.windowBounds === "object") data.windowBounds = patch.windowBounds;
    persist();
  }

  function updateRelayMeta({ username, role, model } = {}) {
    let dirty = false;
    if (typeof username === "string" && username !== data.relay.username) {
      data.relay.username = username;
      dirty = true;
    }
    if ((role === "admin" || role === "user") && role !== data.relay.role) {
      data.relay.role = role;
      dirty = true;
    }
    if (typeof model === "string" && model.trim() && model.trim() !== data.relay.model) {
      data.relay.model = model.trim();
      dirty = true;
    }
    if (dirty) persist();
  }

  load();

  return {
    effectiveRelayUrl,
    getRelayToken,
    getPublicConfig,
    getRuntimePayload,
    setRelaySession,
    clearRelaySession,
    saveByok,
    resolveByokDraft,
    setMode,
    setRelayUrlOverride,
    updateGeneral,
    updateRelayMeta,
  };
}
