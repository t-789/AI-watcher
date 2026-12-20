import { VERIFY } from "../core/constants.js";
import { createServer } from "node:http";
import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, unlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "./app.js";
import { createStore } from "./store.js";
import { createAI, CONTRACT_VALUES, TOPICS, keywordLabel } from "./ai.js";
import { createLabeler } from "./labeler.js";
import { createLocalLabel, LOCAL_LABEL_VERSION } from "./local-label.js";
import { loadStreamAnalysisConfig, checkStreamAnalysisConfig } from "./stream-analysis/config.js";
import { createVerifier } from "./verifier.js";
import { createPerspectives } from "../features/perspectives/service.js";
import { createBochaJev, createVerificationSearch, createSearch, createSourceLinkChecker, createPageReader, createRelayFeedbackSender } from "./search.js";
import { createClock } from "./clock.js";
import { createStreamAnalysis } from "./stream-analysis/index.js";
import { createCredentialHandler, createLegacyWindowsCredentials } from "./local-credentials.js";
import { createCredentialStore } from "./credentials-store.js";
import { describeCredentialState } from "./credential-status.js";
import { createUsageStore, nextBeijingMidnightMs, parseSearchDailyBudget } from "./usage-store.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..");
const DEFAULT_DATA_DIR = join(ROOT, "data");
const DEFAULT_FIXTURES = join(ROOT, "fixtures", "replay-14d.jsonl");

const USAGE = [
  "用法: node src/server/main.js [选项]",
  "  --port <n>        监听端口（默认 3789）",
  "  --data-dir <path> 数据目录（默认 <repo>/data）",
  "  --clock <mode>    real（默认，真实时钟）或 dataset（冻结在启动时数据末尾，仅供演示）",
  "  --replay          读 fixtures/replay-14d.jsonl 灌入独立 replay.db 并打印文本报告",
  "  --seed            与 --replay 合用：灌进服务同款 aiwatcher.db（悬浮窗可直接读），默认先清空既有记录",
  "  --append          与 --seed 合用：保留既有记录并追加，不清空",
  "  --fixtures <path> 覆盖 replay 使用的 JSONL 路径",
].join("\n");

const args = parseArgs(process.argv.slice(2));
if (args.help) {
  console.log(USAGE);
  process.exit(0);
}

const dataDir = resolve(args.dataDir ?? DEFAULT_DATA_DIR);
mkdirSync(dataDir, { recursive: true });

// src/core 归 TASK-CORE：现在是常量存根或仍在实现，import 失败/无 buildSnapshot 都必须让服务照常起。
const core = await loadCore();
const constants = {
  PORT: core?.PORT ?? CONTRACT_VALUES.PORT,
  SCHEMA_VERSION: core?.SCHEMA_VERSION ?? CONTRACT_VALUES.SCHEMA_VERSION,
  PROFILE_ID: core?.PROFILE_ID ?? CONTRACT_VALUES.PROFILE_ID,
  WINDOW_DAYS: core?.WINDOW_DAYS ?? CONTRACT_VALUES.WINDOW_DAYS,
};
const analyze = typeof core?.buildSnapshot === "function" ? core.buildSnapshot : null;
const port = args.port ?? constants.PORT;

if (args.replay) {
  await runReplay({
    dataDir,
    fixtures: args.fixtures ?? DEFAULT_FIXTURES,
    analyze,
    windowDays: constants.WINDOW_DAYS,
    seed: args.seed,
    append: args.append,
  });
} else {
  await runServer({ dataDir, port, clockMode: args.clock });
}

async function loadCore() {
  try {
    return await import("../core/index.js");
  } catch {
    return null;
  }
}

async function runServer({ dataDir: dir, port: listenPort, clockMode }) {
  const store = createStore({ file: join(dir, "aiwatcher.db"), profileId: constants.PROFILE_ID });
  const clock = createClock({
    mode: clockMode,
    latest: clockMode === "dataset" ? latestTimestamp(store.getItems(), store.getExposures(), store.getActions()) : null,
  });
  const usageStore = createUsageStore({ file: join(dir, "usage.db"), now: () => clock.now() });
  // 凭据库：与浏览数据分开的 credentials.sqlite；Key 每次调用前按需解密，不在启动时缓存。
  // 旧版 Windows 注册表里的 Key 只在首次迁移时读一次，之后不再走那条通道。
  const credentialStore = createCredentialStore({ dataDir: dir });
  await credentialStore.migrateLegacy(async () => {
    const legacy = createLegacyWindowsCredentials(dir);
    if (!legacy) return {};
    // 读取失败必须抛出去：转成空对象会让迁移器记下"已完成"，下次启动就再也不会重试旧 Key。
    return await legacy.load();
  }).catch((error) => {
    // 迁移失败不阻塞启动：设置页会显示未配置，用户重新录入即可（迁移记录未写，下次还会重试）。
    console.error("[凭据] 迁移旧凭据失败，可在「用户设置 → 服务连接」重新录入：" + (error?.code ?? error?.message ?? "unknown"));
    return { migrated: [] };
  });
  const appAdminToken = String(process.env.APP_ADMIN_TOKEN ?? "").trim();
  const managedByApp = appAdminToken.length >= 16;
  let runtimeOverride = { mode: "offline", model: null, search: null, account: null, jev: null };
  // 不要把错误吞成 null：出口需要区分「没有配置」与「钥匙串暂时不可用/密文解不开」，
  // 否则设置页会把已锁定的配置报成"还没保存"。（ai.js / search.js 自己会 catch 并各自降级。）
  const readModelConfig = () => {
    if (managedByApp) {
      if (runtimeOverride.mode === "offline" || !runtimeOverride.model?.key) return null;
      return { ...runtimeOverride.model };
    }
    return credentialStore.read({ service: "model" });
  };
  const readSearchConfig = () => {
    if (managedByApp) {
      if (runtimeOverride.mode === "offline" || !runtimeOverride.search?.key) return null;
      return { ...runtimeOverride.search };
    }
    return credentialStore.read({ service: "search" });
  };
  // 语义兜底复用检索凭据：relay 走中转站派生的 Jev 地址，byok/本地凭据复用博查 key 直连官方 Jev。
  const readJevConfig = () => {
    if (managedByApp) {
      if (runtimeOverride.mode === "offline" || !runtimeOverride.jev?.key) return null;
      return { ...runtimeOverride.jev };
    }
    const cfg = credentialStore.read({ service: "search" });
    return cfg?.key ? { key: cfg.key } : null;
  };
  const perspectivesMode = process.env.PERSPECTIVES_ENABLED;
  const ai = createAI({
    resolveConfig: readModelConfig,
    cachePath: join(dir, "ai-cache.jsonl"),
    perspectiveQueue: perspectivesMode !== "0",
    onUsage: (entry) => usageStore.record(entry),
  });
  // 分类不走模型：与浏览分析共用同一套 13 类本地规则，再投影成主画像的 10 主题。
  // 配置装载失败时退回本地关键词表（仍是本地计算），绝不让 10 主题分类再外发 API。
  let localAnalysisConfig = null;
  let localConfigError = null;
  try {
    const candidate = loadStreamAnalysisConfig();
    const problems = checkStreamAnalysisConfig(candidate);
    if (problems.length) throw new Error(problems.join("；"));
    localAnalysisConfig = candidate;
  } catch (error) {
    localConfigError = error;
    console.error("[mine] 本地分类配置装载失败，分类退回本地关键词：" + (error?.message ?? error));
  }
  const localLabel = localAnalysisConfig
    ? createLocalLabel(localAnalysisConfig)
    : (item) => {
      const keyword = keywordLabel(item);
      return {
        source: "local",
        topics: Array.isArray(keyword.topics) ? keyword.topics : [],
        content_type: null,
        cat_l1: null,
        cat_source: "keywords",
        cat_conf: 0,
      };
    };
  const labeler = createLabeler({
    store,
    ai,
    localLabel,
    localVersion: LOCAL_LABEL_VERSION,
    log: (...parts) => console.error(...parts),
  });
  // 博查与事实核验的可选补查共用每日限额。个人搜索密钥只发 DeepSeek 官方接口。
  const savedDailyBudget = parseSearchDailyBudget(store.getConfig("search_daily_budget"));
  const envDailyBudget = parseSearchDailyBudget(process.env.SEARCH_DAILY_BUDGET);
  const dailyBudget = savedDailyBudget ?? envDailyBudget ?? undefined;
  const searchBudgetSource = savedDailyBudget !== null ? "user" : (envDailyBudget !== null ? "env" : "default");
  const makeSearch = () => createVerificationSearch({
    primary: { resolveConfig: readSearchConfig, cachePath: join(dir, "search-cache-bocha.jsonl") },
    supplement: {
      resolveConfig: () => managedByApp && choice === "auto" ? runtimeOverride.supplement : null,
      cachePath: join(dir, "search-cache-deepseek.jsonl"),
    },
    onUsage: (entry) => usageStore.record(entry),
    dailyBudget,
  });
  const choice = String(process.env.SEARCH_PROVIDER ?? "auto").toLowerCase();
  if (!new Set(["auto", "bocha", "none"]).has(choice)) throw new Error("SEARCH_PROVIDER 仅支持 auto、bocha 或 none");
  const search = choice === "none" ? null : makeSearch();
  // 语义兜底客户端：与检索共用唯一外部请求出口（search.js），失败静默降级，不阻塞核验主路径。
  // SEARCH_PROVIDER=none 关闭在线检索时同步不创建语义兜底客户端；其余情况失败静默降级。
  const jev = choice === "none" ? null : createBochaJev({ resolveConfig: readJevConfig, cachePath: join(dir, "jev-cache.jsonl") });
  const getManagedStatus = () => {
    if (!managedByApp) return null;
    const modelConfigured = runtimeOverride.mode !== "offline" && Boolean(runtimeOverride.model?.key);
    const searchConfigured = runtimeOverride.mode !== "offline" && Boolean(runtimeOverride.search?.key);
    return {
      managed_by_app: true,
      runtime_mode: runtimeOverride.mode,
      account: runtimeOverride.account ? { username: runtimeOverride.account.username, role: runtimeOverride.account.role } : null,
      available: true,
      paired: false,
      providers: {
        model: {
          configured: modelConfigured,
          live: ai.mode === "live",
          base_url: modelConfigured ? (runtimeOverride.model?.baseUrl ?? null) : null,
          model: modelConfigured ? (runtimeOverride.model?.model ?? null) : null,
        },
        search: {
          configured: searchConfigured,
          live: search?.mode === "live",
          base_url: searchConfigured ? (runtimeOverride.search?.baseUrl ?? null) : null,
        },
      },
    };
  };
  const credentials = createCredentialHandler({
    store: credentialStore,
    log: (line) => console.error("[凭据] " + line),
    // 「测试连接」走唯一 LLM 出口，用已保存的配置发一次极短请求。
    testConnection: () => ai.testConnection(),
    getManagedStatus,
    // 保存或删除之后都要把显示用的可用状态刷新到最新（保存与删除走同一个回调）。
    onChanged: async (service) => {
      if (service === "model") {
        await ai.refresh();
        if (ai.mode === "live" && typeof store.getItems === "function" && !app?.isPaused?.()) {
          labeler.enqueue(store.getItems());
        }
      } else {
        await search?.refresh?.();
        await jev?.refresh?.();
      }
    },
  });
  // 显示用的可用状态先读一次（不代表后续请求复用这份 Key）：后面的模块创建时就能看到
  // 真实的 ai.mode，例如浏览分析的 AI 改写不会因为凭据还没读完而停在关闭态。
  await ai.refresh();
  await search?.refresh?.();
  await jev?.refresh?.();
  // 标准模式默认按缺口补查；显式配置可单独关闭规划或正文。
  const strategy = String(process.env.VERIFY_SEARCH_STRATEGY ?? "agent").toLowerCase() === "legacy" ? "legacy" : "agent";
  const fetchBody = String(process.env.VERIFY_FETCH_BODY ?? "1").trim() === "1";
  const pageReader = createPageReader();
  const verifier = createVerifier({ store, ai, search, jev, manualLimit: VERIFY.manualTestLimit, localLabel, localVersion: LOCAL_LABEL_VERSION, strategy, pageReader, bodyFetch: { defaultEnabled: fetchBody }, schedule: { fraction: process.env.VERIFY_TRIGGER_FRACTION, cooldown_ms: process.env.VERIFY_COOLDOWN_MS, min_new_chars: process.env.VERIFY_MIN_NEW_CHARS }, now: () => clock.now(), log: (...parts) => console.error(...parts) });
  const perspectives = perspectivesMode === "0" ? null : createPerspectives({ store, ai, search, now: () => clock.now() });
  const credentialStatus = () => {
    if (managedByApp) {
      const modelConfigured = runtimeOverride.mode !== "offline" && Boolean(runtimeOverride.model?.key);
      const searchConfigured = runtimeOverride.mode !== "offline" && Boolean(runtimeOverride.search?.key);
      return {
        model: describeCredentialState({ configured: modelConfigured, live: ai.mode === "live" }),
        search: describeCredentialState({ configured: searchConfigured, live: search?.mode === "live", enabled: search !== null }),
      };
    }
    const configured = (service) => {
      try {
        return credentialStore.status({ service })?.configured === true;
      } catch {
        return false;
      }
    };
    return {
      model: describeCredentialState({ configured: configured("model"), live: ai.mode === "live" }),
      // enabled 表示检索服务本身开着（SEARCH_PROVIDER=none 时是主动关闭，不算缺 Key）。
      search: describeCredentialState({ configured: configured("search"), live: search?.mode === "live", enabled: search !== null }),
    };
  };
  let asrStatusState = {
    installed: false,
    enabled: false,
    running: false,
    state: "not_installed",
    reason: null,
    bvid: null,
    segments_count: 0,
    updated_at: null,
  };
  const readAppVersion = () => {
    try {
      const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
      return typeof pkg?.version === "string" ? pkg.version.trim() : "";
    } catch {
      return "";
    }
  };
  const appVersion = readAppVersion();
  const relayFeedback = createRelayFeedbackSender({
    resolveTarget: () => {
      if (!managedByApp || runtimeOverride.mode !== "relay") return null;
      const rawUrl = typeof runtimeOverride.model?.baseUrl === "string" ? runtimeOverride.model.baseUrl.trim() : "";
      const token = typeof runtimeOverride.model?.key === "string" ? runtimeOverride.model.key.trim() : "";
      if (!rawUrl || !token) return null;
      const baseUrl = rawUrl.replace(/\/+$/, "").replace(/\/v1$/i, "");
      return baseUrl ? { baseUrl, token } : null;
    },
  });
  let streamAnalysis = null;
  let desktopQuotaState = { state: "ok", since: null, resets_at: null, source: "none" };
  const resolveAiAvailability = () => {
    const at = clock.now();
    if (desktopQuotaState.state !== "ok" && Number.isFinite(desktopQuotaState.resets_at) && at >= desktopQuotaState.resets_at) {
      desktopQuotaState = { state: "ok", since: null, resets_at: null, source: "none" };
    }
    const passive = ai.availability ?? { state: "ok", since: null, resets_at: null, source: "none" };
    if (desktopQuotaState.state !== "ok") return { ...desktopQuotaState };
    if (passive.state !== "ok") return { ...passive };
    return { state: "ok", since: null, resets_at: null, source: "none" };
  };
  const app = createApp({
    store,
    credentialStatus,
    runtimeStatus: () => ({
      managed_by_app: managedByApp,
      runtime_mode: managedByApp ? runtimeOverride.mode : "local_credentials",
    }),
    aiAvailability: resolveAiAvailability,
    asrStatus: () => (managedByApp ? { ...asrStatusState } : null),
    labeler,
    verifier,
    perspectives,
    perspectivesAutomatic: perspectivesMode === "1",
    search,
    relayFeedback,
    appVersion,
    usageStore,
    searchBudgetSource,
    sourceLinks: createSourceLinkChecker(),
    analyze,
    clock,
    parseGoal: typeof core?.parseGoalText === "function" ? core.parseGoalText : null,
    structureGoal: typeof ai.structureGoal === "function" ? (input) => ai.structureGoal(input) : null,
    applyRelaxIntent: typeof core?.applyRelaxIntent === "function" ? core.applyRelaxIntent : null,
    onReset: () => {
      if (!streamAnalysis) return { ok: true };
      const res = streamAnalysis.resetAll();
      if (res === null) {
        return { ok: false, message: "浏览分析数据清空失败" };
      }
      return { ok: true, before: res };
    },
    port: listenPort,
    version: constants.SCHEMA_VERSION,
    profileId: constants.PROFILE_ID,
    windowDays: constants.WINDOW_DAYS,
  });

  // 启动时接续未完成的本地分类：真实库的旧 AI 标注/旧本地标注会被本地引擎重算，
  // 合成回放库不参与迁移（避免测试和演示数据因升级改变）。分类本身不再调用模型。
  try {
    const startupItems = store.getItems().filter((item) => {
      const status = item?.annotation?.status ?? "pending";
      if (status === "manual") return false;
      if (status === "pending") return true;
      return item?.origin !== "synthetic";
    });
    if (startupItems.length) labeler.enqueue(startupItems);
  } catch (error) {
    console.error("[labeler] 启动补标失败：" + (error?.message ?? error));
  }

  // ---- 推荐流分析：独立库、独立路由前缀，任何失败都不影响主模块 ----
  // 启动日志必须正好 5 行（tests/server/seed.test.js 锁住），所以成功时不打印，
  // 只有初始化失败才打一行警告（那种情况下主模块照常起，日志行数问题也就不重要了）。
  try {
    streamAnalysis = createStreamAnalysis({
      dataDir: dir,
      ai,
      ...(localAnalysisConfig ? { loadedConfig: localAnalysisConfig } : {}),
      // P1-1：暂停状态来自主模块的 store.config.paused，暂停期间推荐流分析停止写入
      isPaused: () => {
        try {
          return store.getConfig("paused") === "true";
        } catch {
          return false;
        }
      },
      // 目标：主模块 goal 表 → 事件层判方向对不对（拿不到就按未设目标处理）
      getGoal: () => {
        try {
          return store.getGoal();
        } catch {
          return null;
        }
      },
      log: (...parts) => console.error(...parts),
      now: () => clock.now(),
    });
  } catch (e) {
    console.error("[推荐流分析] 初始化失败，主模块照常运行：" + (e && e.message));
    streamAnalysis = null;
  }
  // 只有 /api/mine/* 走 streamAnalysis，其余原样交给主模块的 app
  const sendInternalJson = (res, status, body) => {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  };
  const readInternalJson = async (req, limit = 65536) => {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) throw new Error("payload_too_large");
      chunks.push(chunk);
    }
    const text = Buffer.concat(chunks).toString("utf8");
    if (!text.trim()) return {};
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid_json");
    return parsed;
  };
  const isInternalAuthorized = (req, res) => {
    if (req.headers.origin !== undefined) {
      sendInternalJson(res, 403, { ok: false, error: { code: "forbidden", message: "禁止浏览器跨域访问" } });
      return false;
    }
    if (req.method !== "POST") {
      sendInternalJson(res, 405, { ok: false, error: { code: "method_not_allowed", message: "仅支持 POST" } });
      return false;
    }
    const remote = String(req.socket?.remoteAddress ?? "");
    if (remote && !["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(remote)) {
      sendInternalJson(res, 403, { ok: false, error: { code: "forbidden", message: "仅限本机访问" } });
      return false;
    }
    const token = String(req.headers["x-ai-watcher-admin-token"] ?? "");
    const expectedHash = createHash("sha256").update(appAdminToken).digest();
    const gotHash = createHash("sha256").update(token).digest();
    if (!token || !timingSafeEqual(expectedHash, gotHash)) {
      sendInternalJson(res, 401, { ok: false, error: { code: "unauthorized", message: "管理令牌无效" } });
      return false;
    }
    return true;
  };
  const handleInternalRuntimeConfig = async (req, res) => {
    if (!isInternalAuthorized(req, res)) return;
    let body;
    try {
      body = await readInternalJson(req);
    } catch {
      sendInternalJson(res, 400, { ok: false, error: { code: "invalid_request", message: "请求体格式无效" } });
      return;
    }
    const mode = String(body.mode ?? "").trim();
    if (!["relay", "byok", "offline"].includes(mode)) {
      sendInternalJson(res, 400, { ok: false, error: { code: "invalid_mode", message: "mode 必须是 relay、byok 或 offline" } });
      return;
    }
    const nextModel = body.model && typeof body.model === "object"
      ? {
          baseUrl: typeof (body.model.baseUrl ?? body.model.base_url) === "string"
            ? (body.model.baseUrl ?? body.model.base_url).trim() : "",
          model: typeof body.model.model === "string" ? body.model.model.trim() : "",
          key: typeof body.model.key === "string" ? body.model.key.trim() : "",
        }
      : null;
    const nextSearch = body.search && typeof body.search === "object"
      ? {
          baseUrl: typeof (body.search.baseUrl ?? body.search.base_url) === "string"
            ? (body.search.baseUrl ?? body.search.base_url).trim() || null : null,
          key: typeof body.search.key === "string" ? body.search.key.trim() : "",
        }
      : null;
    const nextAccount = body.account && typeof body.account === "object" && typeof body.account.username === "string"
      ? { username: body.account.username.trim(), role: body.account.role === "admin" ? "admin" : "user" }
      : null;
    let supplement = null;
    if (mode === "relay" && body.deepseekSearchEnabled === true && nextSearch?.key && nextSearch.baseUrl?.endsWith("/v1/web-search")) {
      supplement = { key: nextSearch.key, baseUrl: nextSearch.baseUrl.replace(/web-search$/, "tools/search") };
    } else if (mode === "byok" && typeof body.supplement?.key === "string") {
      supplement = { key: body.supplement.key.trim() };
    }
    // 语义兜底配置派生（nextJev 只是本次要写入的配置，避免遮蔽外层 jev 客户端实例）：
    // relay 需中转站声明 jevEnabled 且复用 /v1/web-search 的会话令牌；byok 复用博查 key 直连官方 Jev。
    let nextJev = null;
    if (mode === "relay" && body.jevEnabled === true && nextSearch?.key && nextSearch.baseUrl?.endsWith("/v1/web-search")) {
      nextJev = { key: nextSearch.key, baseUrl: nextSearch.baseUrl.replace(/\/web-search$/, "/jev/systemone") };
    } else if (mode === "byok" && nextSearch?.key) {
      // 省略 baseUrl：由客户端使用 BOCHA_JEV_BASE_URL 或默认官方 Jev 地址。
      nextJev = { key: nextSearch.key };
    }
    runtimeOverride = {
      supplement,
      mode,
      jev: mode === "offline" ? null : nextJev,
      model: mode === "offline" ? null : nextModel,
      search: mode === "offline" ? null : nextSearch,
      account: mode === "relay" ? nextAccount : null,
    };
    desktopQuotaState = { state: "ok", since: null, resets_at: null, source: "none" };
    ai.clearAvailability?.();
    await ai.refresh();
    await search?.refresh?.();
    await jev?.refresh?.();
    if (ai.mode === "live" && !app.isPaused?.()) {
      labeler.enqueue(store.getItems());
    }
    sendInternalJson(res, 200, {
      ok: true,
      managed_by_app: true,
      runtime_mode: runtimeOverride.mode,
      ai: { mode: ai.mode, model: ai.model },
      search: search ? search.status() : null,
      credentials: credentialStatus(),
    });
  };
  const handleInternalTestConnection = async (req, res) => {
    if (!isInternalAuthorized(req, res)) return;
    let body;
    try {
      body = await readInternalJson(req);
    } catch {
      sendInternalJson(res, 400, { ok: false, error: { code: "invalid_request", message: "请求体格式无效" } });
      return;
    }
    const modelDraft = body.model && typeof body.model === "object" ? body.model : null;
    const searchDraft = body.search && typeof body.search === "object" ? body.search : null;
    const testModel = async () => {
      if (!modelDraft) return ai.testConnection();
      const probeAi = createAI({
        resolveConfig: async () => ({
          baseUrl: modelDraft.baseUrl ?? modelDraft.base_url ?? "",
          model: modelDraft.model ?? "",
          key: modelDraft.key ?? "",
        }),
        cachePath: null,
      });
      return probeAi.testConnection();
    };
    const testSearch = async () => {
      if (!searchDraft) {
        return typeof search?.testConnection === "function"
          ? search.testConnection()
          : { ok: false, reason: "disabled", latency_ms: 0 };
      }
      const probeSearch = createSearch({
        provider: "bocha",
        resolveConfig: async () => ({
          baseUrl: searchDraft.baseUrl ?? searchDraft.base_url ?? null,
          key: searchDraft.key ?? "",
        }),
        cachePath: null,
      });
      return probeSearch.testConnection();
    };
    const testSupplement = async () => {
      if (!search || choice !== "auto") return null;
      const draftKey = typeof body.supplement?.key === "string" ? body.supplement.key.trim() : "";
      if (draftKey) return createSearch({ provider: "deepseek", apiKey: draftKey }).testConnection();
      const draftSearchKey = typeof searchDraft?.key === "string" ? searchDraft.key.trim() : "";
      const draftSearchBase = typeof (searchDraft?.baseUrl ?? searchDraft?.base_url) === "string"
        ? String(searchDraft.baseUrl ?? searchDraft.base_url).trim() : "";
      // relay 草稿与 runtime-config 同一规则：deepseek_search_enabled + /v1/web-search → 共用令牌测 /v1/tools/search。
      if (body.deepseekSearchEnabled === true && draftSearchKey && draftSearchBase.endsWith("/v1/web-search")) {
        const baseUrl = draftSearchBase.replace(/\/web-search$/, "/tools/search");
        return createSearch({ provider: "deepseek", resolveConfig: async () => ({ key: draftSearchKey, baseUrl }) }).testConnection();
      }
      // 没带草稿的“测试当前连接”：用运行时已解出的补查配置测一次（relay 共享令牌 / byok 补查 key）；解不出就 null。
      if (!modelDraft && !searchDraft && typeof search.supplement?.testConnection === "function") {
        return search.supplement.mode === "disabled" ? null : search.supplement.testConnection();
      }
      return null;
    };
    const [modelRes, searchRes, supplementRes] = await Promise.all([
      testModel().catch(() => ({ ok: false, reason: "network", latency_ms: 0 })),
      testSearch().catch(() => ({ ok: false, reason: "unreachable", latency_ms: 0 })),
      testSupplement().catch(() => ({ ok: false, reason: "unreachable", latency_ms: 0 })),
    ]);
    sendInternalJson(res, 200, { ok: true, model: modelRes, search: searchRes, supplement: supplementRes });
  };
  const handleInternalAsrSync = async (req, res) => {
    if (!isInternalAuthorized(req, res)) return;
    let body;
    try {
      body = await readInternalJson(req);
    } catch {
      sendInternalJson(res, 400, { ok: false, error: { code: "invalid_request", message: "请求体格式无效" } });
      return;
    }
    const ALLOWED_ASR_STATES = new Set([
      "not_installed", "disabled", "idle", "running", "skipped_has_cc",
      "paused_global", "paused_multi_audible", "paused_high_speed",
      "permission_needed", "unsupported", "error",
    ]);
    const nextState = typeof body.state === "string" && ALLOWED_ASR_STATES.has(body.state)
      ? body.state
      : asrStatusState.state;
    asrStatusState = {
      installed: body.installed === true,
      enabled: body.enabled === true,
      running: body.running === true,
      state: nextState,
      reason: typeof body.reason === "string" && body.reason.trim() ? body.reason.trim().slice(0, 200) : null,
      bvid: typeof body.bvid === "string" && /^BV[0-9A-Za-z]{10}$/i.test(body.bvid.trim()) ? "BV" + body.bvid.trim().slice(2) : null,
      segments_count: Number.isInteger(body.segments_count) && body.segments_count >= 0 ? body.segments_count : asrStatusState.segments_count,
      updated_at: clock.now(),
    };
    sendInternalJson(res, 200, {
      ok: true,
      paused: app.isPaused?.() === true,
      playback_state: app.getPlaybackState?.() ?? null,
      asr: { ...asrStatusState },
    });
  };

  const ALLOWED_QUOTA_STATES = new Set(["ok", "quota_exhausted", "account_disabled"]);
  const handleInternalQuotaSync = async (req, res) => {
    if (!isInternalAuthorized(req, res)) return;
    let body;
    try {
      body = await readInternalJson(req);
    } catch {
      sendInternalJson(res, 400, { ok: false, error: { code: "invalid_request", message: "请求体格式无效" } });
      return;
    }
    const nextState = typeof body?.state === "string" ? body.state.trim() : "";
    if (!ALLOWED_QUOTA_STATES.has(nextState)) {
      sendInternalJson(res, 400, { ok: false, error: { code: "invalid_request", message: "state 必须是 ok|quota_exhausted|account_disabled" } });
      return;
    }
    const at = clock.now();
    if (nextState === "ok") {
      desktopQuotaState = { state: "ok", since: null, resets_at: null, source: "none" };
      ai.clearAvailability?.();
    } else {
      desktopQuotaState = {
        state: nextState,
        since: desktopQuotaState.state === nextState && Number.isFinite(desktopQuotaState.since) ? desktopQuotaState.since : at,
        resets_at: nextState === "quota_exhausted" ? nextBeijingMidnightMs(at) : null,
        source: "desktop",
      };
    }
    sendInternalJson(res, 200, { ok: true, availability: resolveAiAvailability() });
  };

  const handler = (req, res) => {
    const cleanPath = String(req.url || "").split("?")[0].replace(/\/+$/, "");
    if (managedByApp && cleanPath === "/api/internal/runtime-config") {
      void handleInternalRuntimeConfig(req, res);
      return;
    }
    if (managedByApp && cleanPath === "/api/internal/quota-sync") {
      void handleInternalQuotaSync(req, res);
      return;
    }
    if (managedByApp && cleanPath === "/api/internal/test-connection") {
      void handleInternalTestConnection(req, res);
      return;
    }
    if (managedByApp && cleanPath === "/api/internal/asr-sync") {
      void handleInternalAsrSync(req, res);
      return;
    }
    if (req.headers?.["x-ai-watcher-client"] === "extension"
      || /^chrome-extension:\/\/[a-p]{32}$/.test(String(req.headers?.origin ?? ""))) {
      app.noteExtensionSeen?.();
    }
    if (req.url === "/api/local-credentials") {
      void credentials(req, res);
      return;
    }
    if (streamAnalysis && streamAnalysis.matches(req.url)) {
      streamAnalysis.handle(req, res);
      return;
    }
    app(req, res);
  };

  const server = createServer(handler);
  await new Promise((onReady, onError) => {
    server.once("error", onError);
    server.listen(listenPort, "127.0.0.1", onReady);
  });

  if (!app.isPaused?.() && (!managedByApp || ai.mode === "live")) {
    labeler.enqueue(store.getItems());
  }

  // 启动日志只到这五个字段为止：端口 / data 目录 / ai.mode / 模型名 / 时钟基准。key 一个字符都不打。
  console.log("port: " + server.address().port);
  console.log("data: " + dir);
  console.log("ai.mode: " + ai.mode);
  console.log("model: " + ai.model);
  console.log("now: " + new Date(clock.now()).toISOString() + " (" + (clock.mode === "dataset" ? "dataset, frozen" : "real") + ")");

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      if (streamAnalysis) streamAnalysis.close();
      usageStore.close();
      credentialStore.close();
      store.close();
      process.exit(0);
    };
    server.close(finish);
    // 空闲 keep-alive 连接立刻关掉；在途请求给 1 秒收尾，之后强制断开，避免拖满 5 秒。
    server.closeIdleConnections?.();
    const force = setTimeout(() => server.closeAllConnections?.(), 1000);
    if (typeof force.unref === "function") force.unref();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

async function runReplay({ dataDir: dir, fixtures, analyze: analyzeFn, windowDays, seed = false, append = false }) {
  if (!existsSync(fixtures)) {
    console.error("[replay] 找不到 fixtures：" + fixtures);
    console.error("[replay] 需要 TASK-CORE 生成 fixtures/replay-14d.jsonl，或用 --fixtures <path> 指定 JSONL 文件。");
    process.exit(2);
  }

  // --seed 写服务同款库（悬浮窗/API 直接读到）；不带 --seed 仍写独立 replay.db，用完即弃。
  const dbFile = join(dir, seed ? "aiwatcher.db" : "replay.db");
  if (!seed) {
    for (const suffix of ["", "-wal", "-shm"]) {
      if (existsSync(dbFile + suffix)) unlinkSync(dbFile + suffix);
    }
  }
  let store;
  try {
    store = createStore({ file: dbFile, profileId: constants.PROFILE_ID });
  } catch (error) {
    if (seed) console.error("[seed] 打不开 " + dbFile + "：" + (error?.message ?? error) + "（服务是否正在运行？先停掉再灌数据）");
    throw error;
  }

  if (seed) {
    const before = store.stats().counts;
    const total = before.items + before.exposures + before.actions;
    if (append) {
      console.log("[seed] 追加模式：保留既有 " + total + " 条记录（items=" + before.items + " exposures=" + before.exposures + " actions=" + before.actions + "），不清空");
    } else {
      const hadGoal = Boolean(store.getGoal());
      const cleared = store.reset();
      const clearedTotal = (cleared.items ?? 0) + (cleared.exposures ?? 0) + (cleared.actions ?? 0);
      console.log(
        "[seed] 已清空 " + clearedTotal + " 条既有真实记录并替换为合成回放数据" +
          "（items=" + (cleared.items ?? 0) + " exposures=" + (cleared.exposures ?? 0) + " actions=" + (cleared.actions ?? 0) + (hadGoal ? " goal=yes" : "") + "）",
      );
    }
  }

  const loaded = loadReplay(store, fixtures, { keepGoal: seed && append });

  const items = store.getItems();
  const exposures = store.getExposures();
  const actions = store.getActions();
  const goal = store.getGoal();
  const latest = latestTimestamp(items, exposures, actions);
  const now = Number.isFinite(latest) ? latest + 1 : Date.now();

  const lines = [];
  lines.push("=== AI Watcher replay report ===");
  lines.push("fixtures: " + fixtures);
  lines.push("db: " + dbFile);
  lines.push("records: items=" + loaded.items + " exposures=" + loaded.exposures + " actions=" + loaded.actions + " goal=" + (goal ? "yes" : "no") + " bad_lines=" + loaded.bad);

  let snapshot = null;
  if (analyzeFn) {
    try {
      snapshot = analyzeFn({ items, exposures, actions, goal, now, windowDays });
    } catch (error) {
      console.error("[replay] buildSnapshot 抛错，退回本地基础统计：" + (error?.message ?? error));
      snapshot = null;
    }
  }

  const report = snapshot ? fromSnapshot(snapshot) : basicStats({ items, exposures, actions, now, windowDays });
  const window = report.window;
  lines.push("window: " + formatTime(window.start) + " ~ " + formatTime(window.end) + " (" + window.days + "d) exposures=" + window.exposure_count + " unique_items=" + window.unique_items);
  lines.push("topics: " + (report.topics.length ? report.topics.map((entry) => entry.t + " " + entry.w.toFixed(3)).join(" | ") : "(无已知主题)"));
  lines.push("entropy: " + (report.entropy == null ? "n/a" : report.entropy.toFixed(3)) + " (归一化, K=" + TOPICS.length + ")");
  lines.push("repeat_rate: " + (report.repeat_rate == null ? "n/a" : report.repeat_rate.toFixed(3)));
  lines.push("top_source: " + (report.top_source ? report.top_source.name + " " + (report.top_source.share * 100).toFixed(1) + "% (n=" + report.top_source.n + ")" : "n/a"));
  lines.push("alerts (" + report.alerts.length + "):");
  if (report.alerts.length === 0) lines.push("  - (无)");
  for (const alert of report.alerts) lines.push("  - [" + alert.severity + "] " + alert.rule_id + " · " + alert.title);
  if (!analyzeFn) {
    lines.push("note: 分析核心尚未提供 buildSnapshot（src/core/index.js 仅常量存根），以上为本地基础统计，不含规则 alerts。");
  }
  console.log(lines.join("\n"));

  // seed 只灌数据；后续服务是否冻结时间由显式参数决定，不依赖运行日期。
  if (seed) {
    console.log("提示：演示服务请加 --clock dataset，将窗口冻结在数据末尾；默认 real 使用真实时钟。请使用独立 --data-dir，避免混入真实观察。");
  }
  store.close();
}

function fromSnapshot(snapshot) {
  const exposure = snapshot.exposure ?? {};
  const window = snapshot.window ?? {};
  return {
    window: {
      start: window.start ?? 0,
      end: window.end ?? 0,
      days: window.days ?? constants.WINDOW_DAYS,
      exposure_count: window.exposure_count ?? 0,
      unique_items: window.unique_items ?? 0,
    },
    topics: (Array.isArray(exposure.topics) ? exposure.topics : []).map((entry) => ({ t: entry.t, w: entry.w ?? 0 })),
    entropy: typeof exposure.entropy === "number" ? exposure.entropy : null,
    repeat_rate: typeof exposure.repeat_rate === "number" ? exposure.repeat_rate : null,
    top_source: exposure.top_source ?? null,
    alerts: Array.isArray(snapshot.alerts)
      ? snapshot.alerts.map((alert) => ({ rule_id: alert.rule_id, severity: alert.severity ?? "info", title: alert.title ?? "" }))
      : [],
  };
}

// 分析核心未就绪时的最小统计：口径与契约 §6.5 一致（半开窗口、已知主题占比单列）。
function basicStats({ items, exposures, actions, now, windowDays }) {
  const start = now - windowDays * 86400000;
  const byId = new Map(items.map((item) => [item.content_id, item]));
  const inWindow = exposures.filter((entry) => Number.isFinite(entry.exposed_at) && entry.exposed_at >= start && entry.exposed_at < now);
  const totals = new Map();
  let known = 0;
  let unknown = 0;
  const uniqueItems = new Set();
  const sources = new Map();
  let knownSource = 0;
  for (const exposure of inWindow) {
    uniqueItems.add(exposure.content_id);
    const item = byId.get(exposure.content_id);
    const topics = Array.isArray(item?.topics) ? item.topics.filter((entry) => entry && TOPICS.includes(entry.t) && typeof entry.w === "number") : [];
    if (topics.length) {
      known += 1;
      for (const entry of topics) totals.set(entry.t, (totals.get(entry.t) ?? 0) + entry.w);
    } else {
      unknown += 1;
    }
    const sourceKey = item?.source_id ?? item?.source_name ?? null;
    if (sourceKey) {
      knownSource += 1;
      const bucket = sources.get(sourceKey) ?? { id: sourceKey, name: item?.source_name ?? sourceKey, n: 0 };
      bucket.n += 1;
      sources.set(sourceKey, bucket);
    }
  }
  const topics = known
    ? [...totals.entries()].map(([t, w]) => ({ t, w: w / known })).sort((a, b) => b.w - a.w || (a.t < b.t ? -1 : 1))
    : [];
  const entropy = topics.length ? -topics.reduce((acc, entry) => acc + (entry.w > 0 ? entry.w * Math.log(entry.w) : 0), 0) / Math.log(TOPICS.length) : null;
  const topSource = knownSource
    ? [...sources.values()].sort((a, b) => b.n - a.n || (a.id < b.id ? -1 : 1))[0]
    : null;
  return {
    window: { start, end: now, days: windowDays, exposure_count: inWindow.length, unique_items: uniqueItems.size },
    topics,
    entropy,
    repeat_rate: inWindow.length ? 1 - uniqueItems.size / inWindow.length : null,
    top_source: topSource ? { id: topSource.id, name: topSource.name, n: topSource.n, share: topSource.n / knownSource } : null,
    alerts: [],
    actions: actions.length,
    unknown_ratio: inWindow.length ? unknown / inWindow.length : null,
  };
}

function loadReplay(store, file, options = {}) {
  const text = readFileSync(file, "utf8");
  const buckets = { items: [], exposures: [], actions: [], transcripts: [], coverages: [], visits: [], verifications: [], debug: [], verifyFeedback: [], verifyProgress: [], perspectiveRuns: [], perspectiveFeedback: [], goal: null, bad: 0 };
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let record;
    try {
      record = JSON.parse(trimmed);
    } catch {
      buckets.bad += 1;
      continue;
    }
    if (!record || typeof record !== "object") {
      buckets.bad += 1;
      continue;
    }
    const kind = record.type ?? inferKind(record);
    if (kind === "item") buckets.items.push(record);
    else if (kind === "exposure") buckets.exposures.push(record);
    else if (kind === "action") buckets.actions.push(record);
    else if (kind === "goal") buckets.goal = record;
    else if (kind === "transcript") buckets.transcripts.push(record);
    else if (kind === "coverage") buckets.coverages.push(record);
    else if (kind === "visit") buckets.visits.push(record);
    else if (kind === "debug") buckets.debug.push(record);
    else if (kind === "verification") buckets.verifications.push(record);
    else if (kind === "verify_feedback") buckets.verifyFeedback.push(record);
    else if (kind === "perspective_run") buckets.perspectiveRuns.push(record);
    else if (kind === "perspective_feedback") buckets.perspectiveFeedback.push(record);
    else if (kind === "verify_progress") buckets.verifyProgress.push(record);
    else buckets.bad += 1;
  }
  for (const record of buckets.items) store.upsertItem(record);
  for (const record of buckets.exposures) store.addExposure(record);
  for (const record of buckets.actions) store.addAction(record);
  for (const record of buckets.transcripts) store.upsertSegments(record.content_id, [record], { observed_at: record.observed_at, origin: record.origin });
  for (const record of buckets.coverages) store.setCoverage(record);
  for (const record of buckets.visits) store.upsertVisit(record);
  for (const record of buckets.debug) store.putDebug(record);
  for (const record of buckets.verifications) store.upsertVerification(record);
  for (const record of buckets.verifyFeedback) store.addVerifyFeedback(record);
  for (const record of buckets.verifyProgress) store.putVerifyProgress(record.content_id, record);
  for (const record of buckets.perspectiveRuns) store.putPerspectiveRun(record);
  for (const record of buckets.perspectiveFeedback) store.addPerspectiveFeedback(record);
  if (buckets.goal) {
    if (options.keepGoal && store.getGoal()) {
      console.log("[seed] 库里已有目标，保留原目标未覆盖（--append 不覆盖用户设置）");
    } else {
      store.setGoal({ profile_id: constants.PROFILE_ID, ...buckets.goal });
    }
  }
  return { items: buckets.items.length, exposures: buckets.exposures.length, actions: buckets.actions.length, goal: Boolean(buckets.goal), bad: buckets.bad };
}

// 兼容没有 type 字段的 JSONL：按契约的实体字段推断。
function inferKind(record) {
  if (typeof record.exposure_id === "string") return "exposure";
  if (typeof record.action_id === "string") return "action";
  if (typeof record.goal_text === "string") return "goal";
  if (typeof record.content_id === "string") return "item";
  return "unknown";
}

function latestTimestamp(items, exposures, actions) {
  let max = null;
  const consider = (value) => {
    if (Number.isFinite(value) && (max === null || value > max)) max = value;
  };
  for (const item of items) {
    consider(item.fetched_at);
    consider(item.published_at);
  }
  for (const exposure of exposures) consider(exposure.exposed_at);
  for (const action of actions) consider(action.occurred_at);
  return max;
}

function formatTime(ms) {
  if (!Number.isFinite(ms)) return "n/a";
  return new Date(ms).toISOString().replace("T", " ").slice(0, 16) + "Z";
}

function parseArgs(argv) {
  const out = { port: null, dataDir: null, clock: "real", replay: false, fixtures: null, help: false, seed: false, append: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--port") out.port = Number(argv[++index]);
    else if (arg.startsWith("--port=")) out.port = Number(arg.slice(7));
    else if (arg === "--data-dir") out.dataDir = argv[++index];
    else if (arg.startsWith("--data-dir=")) out.dataDir = arg.slice(11);
    else if (arg === "--clock") {
      const value = argv[index + 1];
      if (value == null || value.startsWith("--")) {
        console.error("--clock 只支持 real 或 dataset");
        process.exit(1);
      }
      out.clock = argv[++index];
    }
    else if (arg.startsWith("--clock=")) out.clock = arg.slice(8);
    else if (arg === "--replay") out.replay = true;
    else if (arg === "--seed") out.seed = true;
    else if (arg === "--append") out.append = true;
    else if (arg === "--fixtures") out.fixtures = argv[++index];
    else if (arg.startsWith("--fixtures=")) out.fixtures = arg.slice(11);
    else if (arg === "--help" || arg === "-h") out.help = true;
    else {
      console.error("未知参数: " + arg);
      console.error(USAGE);
      process.exit(1);
    }
  }
  if (out.port != null && !Number.isInteger(out.port)) {
    console.error("--port 必须是整数");
    process.exit(1);
  }
  if (!["real", "dataset"].includes(out.clock)) {
    console.error("--clock 只支持 real 或 dataset");
    process.exit(1);
  }
  if (out.seed && !out.replay) {
    console.error("--seed 只能与 --replay 一起使用");
    console.error(USAGE);
    process.exit(1);
  }
  if (out.append && !out.seed) {
    console.error("--append 只能与 --seed 一起使用（不带 --seed 时写的是独立 replay.db，每次都会重建）");
    console.error(USAGE);
    process.exit(1);
  }
  return out;
}
