import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const DEFAULT_MODEL_BASE_URL = "https://api.deepseek.com";
const DEFAULT_MODEL_NAME = "deepseek-flash";
const LEGACY_DEFAULT_MODEL_NAME = "deepseek-chat";
const SIZE_TO_SCALE = Object.freeze({ standard: 100, large: 115, largest: 130 });
const VALID_THEMES = new Set(["light", "dark", "system"]);

function scaleToTextSize(scale) {
  return scale < 108 ? "standard" : scale <= 122 ? "large" : "largest";
}

function clampInt(raw, min, max, fallback) {
  const n = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

function cleanSecretInput(plain) {
  return String(plain ?? "").replace(/[\u200B-\u200D\uFEFF]/g, "").trim();
}

function normaliseUrl(raw) {
  return String(raw ?? "").replace(/[\u200B-\u200D\uFEFF]/g, "").trim().replace(/\/+$/, "");
}

function unavailableEncryptionMessage() {
  if (process.platform === "linux") {
    return "当前 Linux 桌面未检测到可用的系统密钥环（如 GNOME Keyring 或 KWallet），无法安全保存密钥。请先启用系统密钥环服务后重试。";
  }
  return "当前系统安全凭据存储不可用，无法安全保存密钥。";
}

export function createConfigStore({ file, safeStorage, defaultRelayUrl = "", log = () => {} }) {
  function encryptValue(plain) {
    const text = cleanSecretInput(plain);
    if (!text) return null;
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error(unavailableEncryptionMessage());
    }
    let encrypted;
    try {
      encrypted = safeStorage.encryptString(text);
    } catch (error) {
      log(`[config-store] safeStorage.encryptString 失败：${error?.message ?? error}`);
      throw new Error("本机安全凭据加密失败，请检查系统凭据/钥匙串服务后重试。");
    }
    // 立刻做往返解密自检，避免静默写入无法解开的密文导致后续误报"未填写密钥"
    try {
      const verified = safeStorage.decryptString(encrypted);
      if (verified !== text) {
        log("[config-store] safeStorage 往返校验不一致");
        throw new Error("本机安全凭据校验失败，未能保存密钥。");
      }
    } catch (error) {
      log(`[config-store] safeStorage 往返解密失败：${error?.message ?? error}`);
      throw new Error("本机安全凭据无法解密刚写入的密钥，请检查系统凭据服务状态。");
    }
    return encrypted.toString("base64");
  }

  // 进程内解密结果缓存：按密文字符串命中，配置写入/外部变更时失效，避免高频调用反复访问钥匙串。
  const secretCache = new Map();

  function decryptValue(cipherB64, label = "secret") {
    if (typeof cipherB64 !== "string" || !cipherB64) return "";
    if (!safeStorage.isEncryptionAvailable()) {
      log(`[config-store] 解密 ${label} 跳过：safeStorage 不可用`);
      return "";
    }
    const cached = secretCache.get(label);
    if (cached && cached.cipher === cipherB64) return cached.plain;
    let plain = "";
    try {
      plain = safeStorage.decryptString(Buffer.from(cipherB64, "base64"));
    } catch (error) {
      log(`[config-store] 解密 ${label} 失败：${error?.message ?? error}`);
      plain = "";
    }
    secretCache.set(label, { cipher: cipherB64, plain });
    return plain;
  }

  function createDefaultData() {
    return {
    mode: "offline",
    firstRunCompleted: false,
    closeToTray: true,
    closeTipShown: false,
    textSize: "standard",
    fontScale: 100,
    orbSize: 56,
    theme: "light",
    browseReminderMinutes: 0,
    careMode: {
      enabled: false,
      pinHash: null,
      pinSalt: null,
      previousPrefs: null,
    },
    windowBounds: null,
    relay: {
      urlOverride: "",
      username: "",
      role: "user",
      expiresAt: null,
      model: "",
      deepseekSearchEnabled: false,
      jevEnabled: false,
      tokenEnc: null,
    },
    byok: {
      baseUrl: DEFAULT_MODEL_BASE_URL,
      model: DEFAULT_MODEL_NAME,
      modelKeyEnc: null,
      searchKeyEnc: null,
      supplementKeyEnc: null,
    },
    asr: {
      enabled: false,
      mirrorUrlOverride: "",
    },
    };
  }

  let data = createDefaultData();
  let lastFileFingerprint = "missing";

  function fileFingerprint() {
    try {
      const st = statSync(file);
      return `${st.mtimeMs}:${st.size}`;
    } catch {
      return "missing";
    }
  }

  function reloadIfChangedExternally() {
    const fp = fileFingerprint();
    if (fp === lastFileFingerprint) return;
    lastFileFingerprint = fp;
    load();
    secretCache.clear();
  }

  function load() {
    data = createDefaultData();
    if (!existsSync(file)) return;
    try {
      const raw = JSON.parse(readFileSync(file, "utf8"));
      if (!raw || typeof raw !== "object") return;
      if (["relay", "byok", "offline"].includes(raw.mode)) data.mode = raw.mode;
      if (typeof raw.firstRunCompleted === "boolean") data.firstRunCompleted = raw.firstRunCompleted;
      if (typeof raw.closeToTray === "boolean") data.closeToTray = raw.closeToTray;
      if (typeof raw.closeTipShown === "boolean") data.closeTipShown = raw.closeTipShown;
      if (["standard", "large", "largest"].includes(raw.textSize)) {
        data.textSize = raw.textSize;
        data.fontScale = SIZE_TO_SCALE[raw.textSize];
      }
      if (Number.isFinite(Number(raw.fontScale))) {
        data.fontScale = clampInt(raw.fontScale, 85, 130, data.fontScale);
        data.textSize = scaleToTextSize(data.fontScale);
      }
      if (Number.isFinite(Number(raw.orbSize))) {
        data.orbSize = clampInt(raw.orbSize, 40, 80, 56);
      }
      if (typeof raw.theme === "string" && VALID_THEMES.has(raw.theme)) {
        data.theme = raw.theme;
      }
      if (Number.isFinite(Number(raw.browseReminderMinutes))) {
        data.browseReminderMinutes = clampInt(raw.browseReminderMinutes, 0, 240, 0);
      }
      if (raw.careMode && typeof raw.careMode === "object") {
        const prev = raw.careMode.previousPrefs && typeof raw.careMode.previousPrefs === "object"
          ? {
            fontScale: clampInt(raw.careMode.previousPrefs.fontScale, 85, 130, 100),
            orbSize: clampInt(raw.careMode.previousPrefs.orbSize, 40, 80, 56),
            browseReminderMinutes: clampInt(raw.careMode.previousPrefs.browseReminderMinutes, 0, 240, 0),
            verifyMode: ["light", "standard", "guardian"].includes(raw.careMode.previousPrefs.verifyMode)
              ? raw.careMode.previousPrefs.verifyMode
              : "standard",
          }
          : null;
        data.careMode = {
          enabled: raw.careMode.enabled === true,
          pinHash: typeof raw.careMode.pinHash === "string" && raw.careMode.pinHash ? raw.careMode.pinHash : null,
          pinSalt: typeof raw.careMode.pinSalt === "string" && raw.careMode.pinSalt ? raw.careMode.pinSalt : null,
          previousPrefs: prev,
        };
      }
      if (raw.windowBounds && typeof raw.windowBounds === "object") data.windowBounds = raw.windowBounds;
      if (raw.relay && typeof raw.relay === "object") {
        data.relay = {
          urlOverride: normaliseUrl(raw.relay.urlOverride),
          username: typeof raw.relay.username === "string" ? raw.relay.username : "",
          role: raw.relay.role === "admin" ? "admin" : "user",
          expiresAt: Number.isFinite(raw.relay.expiresAt) ? raw.relay.expiresAt : null,
          model: typeof raw.relay.model === "string" ? raw.relay.model : "",
          deepseekSearchEnabled: raw.relay.deepseekSearchEnabled === true,
          jevEnabled: raw.relay.jevEnabled === true,
          tokenEnc: typeof raw.relay.tokenEnc === "string" ? raw.relay.tokenEnc : null,
        };
      }
      if (raw.byok && typeof raw.byok === "object") {
        const savedModelKeyEnc = typeof raw.byok.modelKeyEnc === "string" ? raw.byok.modelKeyEnc : null;
        const rawModel = typeof raw.byok.model === "string" ? raw.byok.model.trim() : "";
        // 尚未保存过模型 Key 的旧配置，如果停留在已弃用的默认 deepseek-chat，自动迁到新默认 deepseek-flash
        const migratedModel = !rawModel || (!savedModelKeyEnc && rawModel === LEGACY_DEFAULT_MODEL_NAME)
          ? DEFAULT_MODEL_NAME
          : rawModel;
        data.byok = {
          baseUrl: normaliseUrl(raw.byok.baseUrl) || DEFAULT_MODEL_BASE_URL,
          model: migratedModel,
          modelKeyEnc: savedModelKeyEnc,
          supplementKeyEnc: typeof raw.byok.supplementKeyEnc === "string" ? raw.byok.supplementKeyEnc : null,
          searchKeyEnc: typeof raw.byok.searchKeyEnc === "string" ? raw.byok.searchKeyEnc : null,
        };
      }
      if (raw.asr && typeof raw.asr === "object") {
        data.asr = {
          enabled: raw.asr.enabled === true,
          mirrorUrlOverride: normaliseUrl(raw.asr.mirrorUrlOverride),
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
    lastFileFingerprint = fileFingerprint();
  }

  function effectiveRelayUrl() {
    return data.relay.urlOverride || normaliseUrl(defaultRelayUrl);
  }

  function hasLiveRelayToken() {
    if (!data.relay.tokenEnc) return false;
    if (Number.isFinite(data.relay.expiresAt) && data.relay.expiresAt <= Date.now()) return false;
    return true;
  }

  function getRelayToken() {
    reloadIfChangedExternally();
    if (!hasLiveRelayToken()) return "";
    return decryptValue(data.relay.tokenEnc, "relay.token");
  }

  function buildPublicConfig({ relayLoggedIn, modelKey, supplementKey, searchKey }) {
    return {
      mode: data.mode,
      firstRunCompleted: data.firstRunCompleted,
      closeToTray: data.closeToTray,
      closeTipShown: data.closeTipShown,
      textSize: data.textSize,
      fontScale: data.fontScale,
      orbSize: data.orbSize,
      theme: data.theme,
      browseReminderMinutes: data.browseReminderMinutes,
      careMode: {
        enabled: data.careMode.enabled === true,
        hasPin: Boolean(data.careMode.pinHash && data.careMode.pinSalt),
      },
      windowBounds: data.windowBounds,
      encryptionAvailable: safeStorage.isEncryptionAvailable(),
      relay: {
        defaultUrl: normaliseUrl(defaultRelayUrl),
        urlOverride: data.relay.urlOverride,
        effectiveUrl: effectiveRelayUrl(),
        loggedIn: relayLoggedIn,
        username: data.relay.username,
        role: data.relay.role,
        expiresAt: data.relay.expiresAt,
        model: data.relay.model,
        deepseekSearchEnabled: data.relay.deepseekSearchEnabled,
        jevEnabled: data.relay.jevEnabled,
      },
      byok: {
        baseUrl: data.byok.baseUrl,
        model: data.byok.model,
        hasModelKey: modelKey.present,
        hasSearchKey: searchKey.present,
        hasSupplementKey: supplementKey.present,
        supplementKeyLocked: supplementKey.locked,
        modelKeyLocked: modelKey.locked,
        searchKeyLocked: searchKey.locked,
      },
      asr: {
        enabled: data.asr.enabled === true,
        mirrorUrlOverride: data.asr.mirrorUrlOverride,
        effectiveMirrorUrl: data.asr.mirrorUrlOverride || effectiveRelayUrl(),
      },
    };
  }

  function getPublicConfig({ decryptSecrets = true } = {}) {
    reloadIfChangedExternally();
    if (!decryptSecrets) {
      const relayLoggedIn = hasLiveRelayToken();
      return buildPublicConfig({
        relayLoggedIn,
        modelKey: { present: Boolean(data.byok.modelKeyEnc), locked: false },
        supplementKey: { present: Boolean(data.byok.supplementKeyEnc), locked: false },
        searchKey: { present: Boolean(data.byok.searchKeyEnc), locked: false },
      });
    }
    const relayToken = getRelayToken();
    const modelKeyPlain = decryptValue(data.byok.modelKeyEnc, "byok.modelKey");
    const supplementKeyPlain = decryptValue(data.byok.supplementKeyEnc, "byok.supplementKey");
    const searchKeyPlain = decryptValue(data.byok.searchKeyEnc, "byok.searchKey");
    return buildPublicConfig({
      relayLoggedIn: Boolean(relayToken),
      modelKey: { present: Boolean(modelKeyPlain), locked: Boolean(data.byok.modelKeyEnc) && !modelKeyPlain },
      supplementKey: { present: Boolean(supplementKeyPlain), locked: Boolean(data.byok.supplementKeyEnc) && !supplementKeyPlain },
      searchKey: { present: Boolean(searchKeyPlain), locked: Boolean(data.byok.searchKeyEnc) && !searchKeyPlain },
    });
  }

  // 供 ASR 轮询等高频、非敏感调用使用：完全不触碰 safeStorage。
  function getLightConfig() {
    return getPublicConfig({ decryptSecrets: false });
  }

  function getAsrEnabled() {
    reloadIfChangedExternally();
    return data.asr.enabled === true;
  }

  function getRuntimePayload() {
    reloadIfChangedExternally();
    if (data.mode === "relay") {
      const token = getRelayToken();
      const relayUrl = effectiveRelayUrl();
      if (!token || !relayUrl) {
        return { mode: "offline", model: null, search: null, account: null };
      }
      return {
        mode: "relay",
        deepseekSearchEnabled: data.relay.deepseekSearchEnabled,
        jevEnabled: data.relay.jevEnabled,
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
      const modelKey = decryptValue(data.byok.modelKeyEnc, "byok.modelKey");
      const supplementKey = decryptValue(data.byok.supplementKeyEnc, "byok.supplementKey");
      const searchKey = decryptValue(data.byok.searchKeyEnc, "byok.searchKey");
      return {
        mode: "byok",
        model: modelKey
          ? { baseUrl: data.byok.baseUrl || DEFAULT_MODEL_BASE_URL, model: data.byok.model || DEFAULT_MODEL_NAME, key: modelKey }
          : null,
        supplement: supplementKey ? { key: supplementKey } : null,
        search: searchKey ? { baseUrl: null, key: searchKey } : null,
        account: null,
      };
    }
    return { mode: "offline", model: null, search: null, account: null };
  }

  function setRelaySession({ token, username, role, expiresAt, model, deepseekSearchEnabled, jevEnabled }) {
    data.relay.tokenEnc = encryptValue(token);
    data.relay.deepseekSearchEnabled = deepseekSearchEnabled === true;
    data.relay.jevEnabled = jevEnabled === true;
    data.relay.username = String(username ?? "");
    data.relay.role = role === "admin" ? "admin" : "user";
    data.relay.expiresAt = Number.isFinite(expiresAt) ? expiresAt : null;
    if (typeof model === "string" && model.trim()) data.relay.model = model.trim();
    data.mode = "relay";
    data.firstRunCompleted = true;
    secretCache.delete("relay.token");
    persist();
  }

  function clearRelaySession({ switchToOffline = true } = {}) {
    secretCache.delete("relay.token");
    data.relay.tokenEnc = null;
    data.relay.username = "";
    data.relay.role = "user";
    data.relay.expiresAt = null;
    data.relay.model = "";
    data.relay.deepseekSearchEnabled = false;
    data.relay.jevEnabled = false;
    if (switchToOffline && data.mode === "relay") {
      data.mode = "offline";
    }
    persist();
  }

  function saveByok({ baseUrl, model, modelKey, searchKey, supplementKey, clearSupplementKey = false, clearModelKey = false, clearSearchKey = false, activate = true }) {
    const nextBaseUrl = normaliseUrl(baseUrl) || DEFAULT_MODEL_BASE_URL;
    const nextModel = String(model ?? "").trim() || DEFAULT_MODEL_NAME;
    const cleanedModelKey = cleanSecretInput(modelKey);
    const cleanedSearchKey = cleanSecretInput(searchKey);
    const cleanedSupplementKey = cleanSecretInput(supplementKey);
    const baseChanged = normaliseUrl(data.byok.baseUrl) !== nextBaseUrl;
    const next = { ...data.byok };
    if (clearModelKey) {
      next.modelKeyEnc = null;
    } else if (cleanedModelKey) {
      next.modelKeyEnc = encryptValue(cleanedModelKey);
    } else if (baseChanged && next.modelKeyEnc) {
      throw new Error("更换模型接口地址后，必须重新填写该地址对应的 API Key");
    }

    if (clearSearchKey) {
      next.searchKeyEnc = null;
    } else if (cleanedSearchKey) {
      next.searchKeyEnc = encryptValue(cleanedSearchKey);
    }

    if (clearSupplementKey) next.supplementKeyEnc = null;
    else if (cleanedSupplementKey) next.supplementKeyEnc = encryptValue(cleanedSupplementKey);
    data.byok = next;
    data.byok.baseUrl = nextBaseUrl;
    data.byok.model = nextModel;
    if (activate) {
      data.mode = "byok";
      data.firstRunCompleted = true;
    }
    // 密钥字段可能变化，清空进程内缓存，下次读取重新解密。
    secretCache.clear();
    persist();
  }

  function resolveByokDraft({ baseUrl, model, modelKey, searchKey, supplementKey, clearSupplementKey = false } = {}) {
    const nextBaseUrl = normaliseUrl(baseUrl) || data.byok.baseUrl || DEFAULT_MODEL_BASE_URL;
    const nextModel = String(model ?? "").trim() || data.byok.model || DEFAULT_MODEL_NAME;
    const cleanedModelKey = cleanSecretInput(modelKey);
    const cleanedSearchKey = cleanSecretInput(searchKey);
    const cleanedSupplementKey = cleanSecretInput(supplementKey);
    const resolvedModelKey = cleanedModelKey
      ? cleanedModelKey
      : (normaliseUrl(data.byok.baseUrl) === nextBaseUrl ? decryptValue(data.byok.modelKeyEnc, "byok.modelKey") : "");
    const resolvedSearchKey = cleanedSearchKey
      ? cleanedSearchKey
      : decryptValue(data.byok.searchKeyEnc, "byok.searchKey");
    return {
      model: { baseUrl: nextBaseUrl, model: nextModel, key: resolvedModelKey },
      search: { baseUrl: null, key: resolvedSearchKey },
      supplement: { key: clearSupplementKey ? "" : cleanedSupplementKey || decryptValue(data.byok.supplementKeyEnc, "byok.supplementKey") },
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
      data.relay.deepseekSearchEnabled = false;
      data.relay.jevEnabled = false;
      secretCache.delete("relay.token");
      persist();
      return { changed: true };
    }
    return { changed: false };
  }

  function updateGeneral(patch = {}) {
    if (typeof patch.firstRunCompleted === "boolean") data.firstRunCompleted = patch.firstRunCompleted;
    if (typeof patch.closeToTray === "boolean") data.closeToTray = patch.closeToTray;
    if (typeof patch.closeTipShown === "boolean") data.closeTipShown = patch.closeTipShown;
    if (Number.isFinite(Number(patch.fontScale))) {
      data.fontScale = clampInt(patch.fontScale, 85, 130, data.fontScale);
      data.textSize = scaleToTextSize(data.fontScale);
    } else if (["standard", "large", "largest"].includes(patch.textSize)) {
      data.textSize = patch.textSize;
      data.fontScale = SIZE_TO_SCALE[patch.textSize];
    }
    if (Number.isFinite(Number(patch.orbSize))) {
      data.orbSize = clampInt(patch.orbSize, 40, 80, data.orbSize);
    }
    if (typeof patch.theme === "string" && VALID_THEMES.has(patch.theme)) {
      data.theme = patch.theme;
    }
    if (Number.isFinite(Number(patch.browseReminderMinutes))) {
      data.browseReminderMinutes = clampInt(patch.browseReminderMinutes, 0, 240, data.browseReminderMinutes);
    }
    if (patch.windowBounds && typeof patch.windowBounds === "object") data.windowBounds = patch.windowBounds;
    persist();
  }

  function updateRelayMeta({ username, role, model, deepseekSearchEnabled, jevEnabled } = {}) {
    let dirty = false;
    if (typeof deepseekSearchEnabled === "boolean" && deepseekSearchEnabled !== data.relay.deepseekSearchEnabled) {
      data.relay.deepseekSearchEnabled = deepseekSearchEnabled;
      dirty = true;
    }
    if (typeof jevEnabled === "boolean" && jevEnabled !== data.relay.jevEnabled) {
      data.relay.jevEnabled = jevEnabled;
      dirty = true;
    }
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
    return dirty;
  }

  function updateAsr(patch = {}) {
    if (typeof patch.enabled === "boolean") data.asr.enabled = patch.enabled;
    if (typeof patch.mirrorUrlOverride === "string") {
      data.asr.mirrorUrlOverride = normaliseUrl(patch.mirrorUrlOverride);
    }
    persist();
  }

  function hashCarePin(pin, saltHex) {
    return scryptSync(String(pin), saltHex, 32).toString("hex");
  }

  function verifyCarePin(pin) {
    reloadIfChangedExternally();
    if (!data.careMode.pinHash || !data.careMode.pinSalt) return true;
    const raw = String(pin ?? "").trim();
    if (!raw) return false;
    try {
      const expected = Buffer.from(data.careMode.pinHash, "hex");
      const actual = Buffer.from(hashCarePin(raw, data.careMode.pinSalt), "hex");
      return expected.length === actual.length && timingSafeEqual(expected, actual);
    } catch {
      return false;
    }
  }

  function enterCareMode({ pin = "", previousPrefs = null } = {}) {
    reloadIfChangedExternally();
    const cleanedPin = String(pin ?? "").trim();
    let pinHash = null;
    let pinSalt = null;
    if (cleanedPin) {
      if (!/^\d{4,6}$/.test(cleanedPin)) {
        throw new Error("密码需为 4 到 6 位数字（留空则免密切换）");
      }
      pinSalt = randomBytes(16).toString("hex");
      pinHash = hashCarePin(cleanedPin, pinSalt);
    }
    const savedPrev = data.careMode.enabled && data.careMode.previousPrefs
      ? data.careMode.previousPrefs
      : (previousPrefs && typeof previousPrefs === "object"
        ? {
          fontScale: clampInt(previousPrefs.fontScale, 85, 130, data.fontScale),
          orbSize: clampInt(previousPrefs.orbSize, 40, 80, data.orbSize),
          browseReminderMinutes: clampInt(previousPrefs.browseReminderMinutes, 0, 240, data.browseReminderMinutes),
          verifyMode: ["light", "standard", "guardian"].includes(previousPrefs.verifyMode)
            ? previousPrefs.verifyMode
            : "standard",
        }
        : null);
    data.careMode = {
      enabled: true,
      pinHash,
      pinSalt,
      previousPrefs: savedPrev,
    };
    persist();
    return { enabled: true, hasPin: Boolean(pinHash) };
  }

  function exitCareMode({ pin = "" } = {}) {
    reloadIfChangedExternally();
    if (data.careMode.pinHash && data.careMode.pinSalt && !verifyCarePin(pin)) {
      return { ok: false, message: "密码不正确，请重新输入" };
    }
    const previousPrefs = data.careMode.previousPrefs || null;
    data.careMode = {
      enabled: false,
      pinHash: null,
      pinSalt: null,
      previousPrefs: null,
    };
    persist();
    return { ok: true, previousPrefs };
  }

  load();
  lastFileFingerprint = fileFingerprint();

  return {
    effectiveRelayUrl,
    getRelayToken,
    getPublicConfig,
    getLightConfig,
    getAsrEnabled,
    getRuntimePayload,
    setRelaySession,
    clearRelaySession,
    saveByok,
    resolveByokDraft,
    setMode,
    setRelayUrlOverride,
    updateGeneral,
    updateRelayMeta,
    updateAsr,
    verifyCarePin,
    enterCareMode,
    exitCareMode,
  };
}
