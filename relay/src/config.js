import { resolve } from "node:path";

export const PROVIDER_PRESETS = Object.freeze({
  deepseek: "https://api.deepseek.com/v1",
  openai: "https://api.openai.com/v1",
  qwen: "https://dashscope.aliyuncs.com/compatible-mode/v1",
  zhipu: "https://open.bigmodel.cn/api/paas/v4",
  custom: "",
});

export const USERNAME_RE = /^[a-zA-Z0-9_-]{3,32}$/;

function isLoopbackHost(hostname) {
  const host = String(hostname ?? "").toLowerCase();
  return host === "127.0.0.1" || host === "::1" || host === "[::1]"
    || host === "localhost" || host.endsWith(".localhost");
}

export function normaliseHttpEndpoint(raw, name, { stripChatSuffix = false } = {}) {
  const text = String(raw ?? "").trim();
  if (!text) throw new Error(`${name} 不能为空`);
  let url;
  try {
    url = new URL(text);
  } catch {
    throw new Error(`${name} 不是合法 URL`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Error(`${name} 仅支持 http 或 https 协议`);
  }
  if (!url.hostname) throw new Error(`${name} 缺少主机名`);
  if (url.username || url.password) throw new Error(`${name} 不允许包含内嵌用户名或密码`);
  if (url.search || url.hash) throw new Error(`${name} 不允许包含查询参数或 # 片段`);
  if (url.protocol === "http:" && !isLoopbackHost(url.hostname)) {
    throw new Error(`${name} 非本机回环地址必须使用 https://`);
  }
  let pathname = url.pathname.replace(/\/+$/, "");
  if (stripChatSuffix && pathname.toLowerCase().endsWith("/chat/completions")) {
    pathname = pathname.slice(0, -"/chat/completions".length).replace(/\/+$/, "");
  }
  return url.origin + pathname;
}

function parsePositiveInt(raw, fallback, name, { min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (raw === undefined || raw === null || String(raw).trim() === "") return fallback;
  const num = Number(String(raw).trim());
  if (!Number.isInteger(num) || num < min || num > max) {
    throw new Error(`${name} 必须是 ${min}–${max} 之间的整数`);
  }
  return num;
}

function parseTenthUnits(raw, fallbackCredits, name) {
  const str = raw === undefined || raw === null || String(raw).trim() === ""
    ? String(fallbackCredits)
    : String(raw).trim();
  const num = Number(str);
  if (!Number.isFinite(num) || num <= 0) {
    throw new Error(`${name} 必须是正数`);
  }
  const scaled = num * 10;
  const units = Math.round(scaled);
  if (Math.abs(scaled - units) > 1e-9 || units < 1) {
    throw new Error(`${name} 必须是 0.1 的正整数倍`);
  }
  return units;
}

// Jev 语义兜底按次计价，允许免费（0 积分），其余仍要求是 0.1 积分的非负整数倍。
function parseNonNegativeTenthUnits(raw, fallbackCredits, name) {
  const str = raw === undefined || raw === null || String(raw).trim() === ""
    ? String(fallbackCredits)
    : String(raw).trim();
  const num = Number(str);
  if (!Number.isFinite(num) || num < 0) {
    throw new Error(`${name} 必须是非负数`);
  }
  const scaled = num * 10;
  const units = Math.round(scaled);
  if (Math.abs(scaled - units) > 1e-9 || units < 0) {
    throw new Error(`${name} 必须是 0.1 的非负整数倍`);
  }
  return units;
}

export function unitsToCredits(units) {
  const num = Number(units ?? 0);
  if (!Number.isFinite(num)) return 0;
  return Number((num / 10).toFixed(1));
}

export function dayKey(nowMs = Date.now(), timeZone = "Asia/Shanghai") {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(new Date(nowMs));
}

export function loadConfig(env = process.env, { baseDir = process.cwd() } = {}) {
  const port = parsePositiveInt(env.RELAY_PORT, 8787, "RELAY_PORT", { min: 0, max: 65535 });
  const host = String(env.RELAY_HOST ?? "127.0.0.1").trim() || "127.0.0.1";
  const dataDir = resolve(baseDir, String(env.RELAY_DATA_DIR ?? "./relay-data").trim() || "./relay-data");

  const inviteCode = String(env.RELAY_INVITE_CODE ?? "").trim();
  if (!inviteCode) throw new Error("RELAY_INVITE_CODE 缺失或为空，拒绝启动");

  const adminUsername = String(env.RELAY_ADMIN_USERNAME ?? "admin").trim() || "admin";
  if (!USERNAME_RE.test(adminUsername)) {
    throw new Error("RELAY_ADMIN_USERNAME 格式非法（仅允许 3-32 位字母、数字、下划线或连字符）");
  }
  const adminPassword = String(env.RELAY_ADMIN_PASSWORD ?? "");
  if (adminPassword.length < 8) {
    throw new Error("RELAY_ADMIN_PASSWORD 缺失或少于 8 位，拒绝启动");
  }

  const llmProvider = String(env.LLM_PROVIDER ?? "deepseek").trim().toLowerCase();
  if (!Object.hasOwn(PROVIDER_PRESETS, llmProvider)) {
    throw new Error(`LLM_PROVIDER 不支持：${llmProvider}（允许：${Object.keys(PROVIDER_PRESETS).join(" / ")}）`);
  }
  const rawBaseUrl = String(env.LLM_BASE_URL ?? "").trim() || PROVIDER_PRESETS[llmProvider];
  if (!rawBaseUrl) {
    throw new Error(`LLM_PROVIDER=${llmProvider} 时必须显式配置 LLM_BASE_URL`);
  }
  const llmBaseUrl = normaliseHttpEndpoint(rawBaseUrl, "LLM_BASE_URL", { stripChatSuffix: true });

  const llmApiKey = String(env.LLM_API_KEY ?? "").trim();
  if (!llmApiKey) throw new Error("LLM_API_KEY 缺失或为空，拒绝启动");

  const llmModel = String(env.LLM_MODEL ?? "deepseek-flash").trim() || "deepseek-flash";
  const allowedRaw = String(env.LLM_ALLOWED_MODELS ?? "").trim();
  const allowedSet = new Set(
    (allowedRaw ? allowedRaw.split(",") : [llmModel])
      .map((s) => s.trim())
      .filter(Boolean),
  );
  allowedSet.add(llmModel);

  const llmTimeoutMs = parsePositiveInt(env.LLM_TIMEOUT_MS, 45000, "LLM_TIMEOUT_MS", { min: 1000, max: 120000 });
  const llmStartupCheckTimeoutMs = parsePositiveInt(
    env.LLM_STARTUP_CHECK_TIMEOUT_MS,
    15000,
    "LLM_STARTUP_CHECK_TIMEOUT_MS",
    { min: 1000, max: 60000 },
  );

  const bochaApiKey = String(env.BOCHA_API_KEY ?? "").trim();
  if (!bochaApiKey) throw new Error("BOCHA_API_KEY 缺失或为空，拒绝启动");
  const bochaBaseUrl = normaliseHttpEndpoint(
    String(env.BOCHA_BASE_URL ?? "").trim() || "https://api.bocha.cn/v1/web-search",
    "BOCHA_BASE_URL",
  );
  // 独立于模型超时：客户端检索请求约 8s 放弃，中转站须在此之前结束并退款。
  const bochaTimeoutMs = parsePositiveInt(
    env.BOCHA_TIMEOUT_MS,
    Math.min(llmTimeoutMs, 7500),
    "BOCHA_TIMEOUT_MS",
    { min: 1000, max: 60000 },
  );
  const bochaStartupCheck = ["1", "true", "yes"].includes(String(env.BOCHA_STARTUP_CHECK ?? "0").trim().toLowerCase());

  // 博查 Jev 语义兜底：默认随配套的 BOCHA_API_KEY 自动启用，仅显式的 0/false/no/off 关闭。
  const bochaJevEnabled = !["0", "false", "no", "off"]
    .includes(String(env.BOCHA_JEV_ENABLED ?? "true").trim().toLowerCase());
  const bochaJevBaseUrl = normaliseHttpEndpoint(
    String(env.BOCHA_JEV_BASE_URL ?? "").trim() || "https://jev.bocha.cn/v1/systemone",
    "BOCHA_JEV_BASE_URL",
  );
  // 与模型超时分开：客户端约 2.5s 放弃，中转站略宽并在此前完成退款。
  const bochaJevTimeoutMs = parsePositiveInt(env.BOCHA_JEV_TIMEOUT_MS, 4000, "BOCHA_JEV_TIMEOUT_MS", { min: 1000, max: 60000 });

  // 直连官方模型时默认共用，兼容网关的密钥不可用于官方搜索。
  const shareOfficialKey = llmProvider === "deepseek"
    && ["https://api.deepseek.com", PROVIDER_PRESETS.deepseek].includes(llmBaseUrl);
  // 兼容旧部署的显式配置，留空仍表示停用。
  const deepseekSearchApiKey = String(env.DEEPSEEK_SEARCH_API_KEY ?? (shareOfficialKey ? llmApiKey : "")).trim();
  const costDeepseekSearchUnits = parseTenthUnits(env.COST_DEEPSEEK_SEARCH_CREDITS, 0.4, "COST_DEEPSEEK_SEARCH_CREDITS");
  const costJevUnits = parseNonNegativeTenthUnits(env.COST_JEV_CREDITS, 0, "COST_JEV_CREDITS");
  const costLlmUnits = parseTenthUnits(env.COST_LLM_CREDITS, 0.1, "COST_LLM_CREDITS");
  const costBochaUnits = parseTenthUnits(env.COST_BOCHA_CREDITS, 0.3, "COST_BOCHA_CREDITS");
  const defaultDailyUnits = parseTenthUnits(env.DEFAULT_DAILY_CREDITS, 100, "DEFAULT_DAILY_CREDITS");
  const globalDailyCapUnits = parseTenthUnits(env.GLOBAL_DAILY_CREDITS_CAP, 2000, "GLOBAL_DAILY_CREDITS_CAP");

  const quotaTimezone = String(env.QUOTA_TIMEZONE ?? "Asia/Shanghai").trim() || "Asia/Shanghai";
  try {
    dayKey(Date.now(), quotaTimezone);
  } catch {
    throw new Error(`QUOTA_TIMEZONE 无效：${quotaTimezone}`);
  }

  const maxTokensCap = parsePositiveInt(env.RELAY_MAX_TOKENS_CAP, 25000, "RELAY_MAX_TOKENS_CAP", { min: 64, max: 200000 });
  const maxBodyBytes = parsePositiveInt(env.RELAY_MAX_BODY_BYTES, 1048576, "RELAY_MAX_BODY_BYTES", { min: 4096, max: 10 * 1048576 });
  const maxInputChars = parsePositiveInt(env.RELAY_MAX_INPUT_CHARS, 300000, "RELAY_MAX_INPUT_CHARS", { min: 1000, max: 2000000 });
  const loginFailLimit = parsePositiveInt(env.RELAY_LOGIN_FAIL_LIMIT, 5, "RELAY_LOGIN_FAIL_LIMIT", { min: 1, max: 100 });
  const inviteFailLimitPerIp = parsePositiveInt(env.RELAY_INVITE_FAIL_LIMIT_PER_IP, 30, "RELAY_INVITE_FAIL_LIMIT_PER_IP", { min: 1, max: 1000 });
  const userRpmLlm = parsePositiveInt(env.RELAY_USER_RPM_LLM, 30, "RELAY_USER_RPM_LLM", { min: 1, max: 600 });
  const userRpmBocha = parsePositiveInt(env.RELAY_USER_RPM_BOCHA, 15, "RELAY_USER_RPM_BOCHA", { min: 1, max: 600 });
  // 语义兜底使用独立 RPM 桶，不挤占检索频率上限。
  const rateLimitJevRpm = parsePositiveInt(env.RATE_LIMIT_JEV_RPM, 60, "RATE_LIMIT_JEV_RPM", { min: 1, max: 600 });
  const tokenTtlDays = parsePositiveInt(env.RELAY_TOKEN_TTL_DAYS, 30, "RELAY_TOKEN_TTL_DAYS", { min: 1, max: 365 });
  const rawAsrDir = String(env.RELAY_ASR_DIR ?? "").trim();
  const asrDir = rawAsrDir ? resolve(baseDir, rawAsrDir) : "";
  const rawDownloadsDir = String(env.RELAY_DOWNLOADS_DIR ?? "").trim();
  const downloadsDir = rawDownloadsDir ? resolve(baseDir, rawDownloadsDir) : "";

  // 在线体验站（/demo）配置：全部可选且带默认值，避免破坏既有部署与单测。
  const demoEnabled = !["0", "false", "no", "off"]
    .includes(String(env.RELAY_DEMO_ENABLED ?? "true").trim().toLowerCase());
  const demoIpRpm = parsePositiveInt(env.RELAY_DEMO_IP_RPM, 20, "RELAY_DEMO_IP_RPM", { min: 1, max: 120 });
  // 并发硬上限锁死为 5，保护上游博查检索并行度。
  const demoMaxConcurrentJobs = parsePositiveInt(env.RELAY_DEMO_MAX_CONCURRENT_JOBS, 5, "RELAY_DEMO_MAX_CONCURRENT_JOBS", { min: 1, max: 5 });
  const demoDailyIpLimit = parsePositiveInt(env.RELAY_DEMO_DAILY_IP_LIMIT, 5, "RELAY_DEMO_DAILY_IP_LIMIT", { min: 1, max: 200 });
  const demoDailyGlobalLimit = parsePositiveInt(env.RELAY_DEMO_DAILY_GLOBAL_LIMIT, 100, "RELAY_DEMO_DAILY_GLOBAL_LIMIT", { min: 1, max: 5000 });
  const demoAsrMaxConcurrent = parsePositiveInt(env.RELAY_DEMO_ASR_MAX_CONCURRENT, 2, "RELAY_DEMO_ASR_MAX_CONCURRENT", { min: 1, max: 16 });
  const demoAsrMaxSeconds = parsePositiveInt(env.RELAY_DEMO_ASR_MAX_SECONDS, 180, "RELAY_DEMO_ASR_MAX_SECONDS", { min: 30, max: 600 });
  const rawDemoAsrRuntimeDir = String(env.RELAY_DEMO_ASR_RUNTIME_DIR ?? "").trim();
  const demoAsrRuntimeDir = rawDemoAsrRuntimeDir ? resolve(baseDir, rawDemoAsrRuntimeDir) : "";
  const rawDemoAsrModelDir = String(env.RELAY_DEMO_ASR_MODEL_DIR ?? "").trim();
  const demoAsrModelDir = rawDemoAsrModelDir ? resolve(baseDir, rawDemoAsrModelDir) : "";
  const rawDemoPresetsFile = String(env.RELAY_DEMO_PRESETS_FILE ?? "").trim();
  const demoPresetsFile = rawDemoPresetsFile ? resolve(baseDir, rawDemoPresetsFile) : "";

  return {
    port,
    host,
    dataDir,
    inviteCode,
    adminUsername,
    adminPassword,
    llmProvider,
    llmBaseUrl,
    llmApiKey,
    llmModel,
    llmAllowedModels: [...allowedSet],
    llmTimeoutMs,
    llmStartupCheckTimeoutMs,
    bochaApiKey,
    bochaBaseUrl,
    bochaTimeoutMs,
    bochaStartupCheck,
    bochaJevEnabled,
    bochaJevBaseUrl,
    bochaJevTimeoutMs,
    costLlmUnits,
    costBochaUnits,
    costJevUnits,
    deepseekSearchApiKey,
    costDeepseekSearchUnits,
    defaultDailyUnits,
    globalDailyCapUnits,
    quotaTimezone,
    maxTokensCap,
    maxBodyBytes,
    maxInputChars,
    loginFailLimit,
    inviteFailLimitPerIp,
    userRpmLlm,
    userRpmBocha,
    rateLimitJevRpm,
    tokenTtlDays,
    asrDir,
    downloadsDir,
    demoEnabled,
    demoIpRpm,
    demoMaxConcurrentJobs,
    demoDailyIpLimit,
    demoDailyGlobalLimit,
    demoAsrMaxConcurrent,
    demoAsrMaxSeconds,
    demoAsrRuntimeDir,
    demoAsrModelDir,
    demoPresetsFile,
  };
}
