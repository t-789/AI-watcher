// 外部检索：唯一出口（与 ai.js 同样的约束：可注入 fetch、有超时、可降级、Key 只来自用户配置）。
// 实测教训（docs/IDEAS.md §3.1）：引擎会被验证码/限流、结果里有噪声、摘要里有样式代码。
// 所以这里要做：串行+最小间隔、缓存、每日额度、引擎熔断、确定性相关度过滤、摘要清洗。
import { isIP } from "node:net";
import { networkInterfaces as osNetworkInterfaces } from "node:os";
import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { registrableDomain } from "../core/sources.js";
import { FETCH, SEARCH } from "../core/constants.js";
import { htmlToParagraphs } from "../core/page-text.js";
import { beijingDayKey, MAX_SEARCH_DAILY_BUDGET } from "./usage-store.js";

export { registrableDomain };

const DEEPSEEK_SEARCH_URL = "https://api.deepseek.com/v1/tools/search";
const BOCHA_URL = "https://api.bocha.cn/v1/web-search";
// 组内约定：不用 Google 系。配置漂移（SearXNG 里又被打开了）时，这里是最后一道保险。
const BANNED_ENGINE = /^google/i;
const BANNED_BASE_HOST = /(^|\.)google\./i;

function isLoopbackHost(hostname) {
  const host = String(hostname ?? "").toLowerCase();
  return host === "127.0.0.1" || host === "[::1]" || host === "::1"
    || host === "localhost" || host.endsWith(".localhost");
}

export function normaliseSearchEndpoint(value) {
  if (value == null || String(value).trim() === "") return { ok: true, url: BOCHA_URL };
  let url;
  try {
    url = new URL(String(value).trim());
  } catch {
    return { ok: false, reason: "bad_base_url" };
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || !url.hostname) {
    return { ok: false, reason: "bad_base_url" };
  }
  if (url.username || url.password || url.search || url.hash) {
    return { ok: false, reason: "bad_base_url" };
  }
  if (url.protocol === "http:" && !isLoopbackHost(url.hostname)) {
    return { ok: false, reason: "bad_base_url" };
  }
  if (BANNED_BASE_HOST.test(url.hostname)) {
    return { ok: false, reason: "banned_host" };
  }
  return { ok: true, url: url.href };
}
// 平台内容只从已渲染的页面取得，短链和重定向也遵守同一边界。
const PLATFORM_HOST = /(?:^|\.)(?:bilibili\.(?:com|tv|cn)|b23\.tv|biliapi\.(?:com|net)|bilivideo\.(?:com|cn)|hdslb\.com)\.*$/i;

// 只有核验编排可以取到补查接口，专业视角继续只使用主检索。
export function createVerificationSearch({ primary, supplement, ...options }) {
  const shared = { usage: new Map(), queue: { tail: Promise.resolve(), lastRequestAt: 0 } };
  const bocha = createSearch({ ...options, ...primary, provider: "bocha", shared });
  const deepseek = createSearch({ ...options, ...supplement, provider: "deepseek", shared });
  return {
    ...bocha,
    get mode() { return bocha.mode; },
    supplement: deepseek,
    async refresh() { await Promise.all([bocha.refresh(), deepseek.refresh()]); },
    setDailyBudget(limit) { deepseek.setDailyBudget(limit); return bocha.setDailyBudget(limit); },
    status() {
      const a = bocha.status();
      const b = deepseek.status();
      return { ...a, supplement: b, budget_blocked: a.budget_blocked + b.budget_blocked };
    },
  };
}

export function createSearch(options = {}) {
  // 博查首查，DeepSeek 仅按需补查。searxng 分支只供历史兼容，
  // 生产服务不会再创建该服务商，也不会读取 SEARXNG_URL。
  const provider = ["deepseek", "searxng"].includes(options.provider) ? options.provider : "bocha";
  const deepseek = provider === "deepseek";
  const keyed = provider !== "searxng";
  const defaultUrl = deepseek ? DEEPSEEK_SEARCH_URL : BOCHA_URL;
  const endpointOf = (config) => normaliseSearchEndpoint(config?.baseUrl || config?.base_url || defaultUrl);
  const payloadFor = (query, count, summary = true) => deepseek
    ? { query, count, need_content: false }
    : { query, count, summary, freshness: "noLimit" };
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const cachePath = options.cachePath ?? null;
  const baseUrl = String(options.baseUrl ?? "http://127.0.0.1:8888").replace(/\/+$/, "");
  // 产品运行时的 Key 只来自用户配置（main.js 注入的 resolveConfig），不从环境变量取；
  // options.apiKey 只是显式注入，留给工具与单测。
  const resolveConfig = typeof options.resolveConfig === "function" ? options.resolveConfig : null;
  let apiKey = String(options.apiKey ?? "").trim();
  const limits = {
    timeoutMs: options.timeoutMs ?? SEARCH.timeoutMs,
    minIntervalMs: options.minIntervalMs ?? SEARCH.minIntervalMs[provider] ?? SEARCH.minIntervalMs.bocha,
    dailyBudget: options.dailyBudget ?? SEARCH.dailyBudget[provider] ?? SEARCH.dailyBudget.bocha,
    cacheTtlMs: options.cacheTtlMs ?? SEARCH.cacheTtlMs,
    maxResults: options.maxResults ?? SEARCH.maxResults,
    minRelevance: options.minRelevance ?? SEARCH.minRelevance,
    minFullTerms: options.minFullTerms ?? SEARCH.minFullTerms,
  };
  const engines = Array.isArray(options.engines) ? options.engines.filter((e) => !BANNED_ENGINE.test(e)) : SEARCH.engines;

  // 没配好就是 disabled：绝不假装核验过
  let mode = "live";
  let disabledReason = null;
  let requestUrl = defaultUrl;
  if (keyed && !apiKey && !resolveConfig) {
    mode = "disabled";
    disabledReason = "no_api_key";
  }
  if (provider === "searxng") {
    try {
      if (BANNED_BASE_HOST.test(new URL(baseUrl).hostname)) {
        mode = "disabled";
        disabledReason = "banned_host";
      }
    } catch {
      mode = "disabled";
      disabledReason = "bad_base_url";
    }
  }

  const counters = { requests: 0, cache_hits: 0, failures: 0, budget_blocked: 0 };
  const onUsage = typeof options.onUsage === "function" ? options.onUsage : null;
  const cache = new Map(); // key -> { at, results }
  const usage = options.shared?.usage ?? new Map(); // "YYYY-MM-DD" -> 次数
  loadState(cachePath, cache, usage);
  const suspended = new Map(); // engine -> 解除时间戳
  let blocked = null; // 服务商级熔断 { reason, until }：密钥无效/余额不足/频率超限后一段时间内不再请求
  const inflight = new Map(); // key -> Promise（同一查询并发只发一次）
  // 同一服务的两家供应商共用每日额度和串行队列，各自保留密钥、熔断及缓存。
  const queue = options.shared?.queue ?? { tail: Promise.resolve(), lastRequestAt: 0 };

  const dayKey = () => beijingDayKey(now());
  const usedToday = () => usage.get(dayKey()) ?? 0;

  function emitUsage(feature, { requests = 0, cache_hits = 0 } = {}) {
    if (!onUsage) return;
    try {
      onUsage({
        kind: "search",
        feature: typeof feature === "string" && feature ? feature : "other",
        provider,
        model: "",
        requests,
        cache_hits,
        at: now(),
      });
    } catch {
      // 记账异常不影响检索主路径
    }
  }

  function activeEngines() {
    const t = now();
    return engines.filter((e) => !(suspended.get(e) > t));
  }

  function suspendedList() {
    const t = now();
    return [...suspended.entries()].filter(([, until]) => until > t).map(([engine, until]) => ({ engine, until }));
  }

  function noteUnresponsive(list) {
    const out = [];
    for (const entry of Array.isArray(list) ? list : []) {
      const engine = String(Array.isArray(entry) ? entry[0] : entry?.engine ?? "");
      const reason = String(Array.isArray(entry) ? entry[1] : entry?.reason ?? "");
      if (!engine) continue;
      out.push({ engine, reason });
      const ms = /captcha/i.test(reason) ? SEARCH.breaker.captchaMs : /too many|429|denied|403|402/i.test(reason) ? SEARCH.breaker.rateLimitMs : 0;
      // 已经在熔断里的不重复延长。"Suspended: CAPTCHA" 是 SearXNG 自己的暂停状态，同样按验证码处理
      if (ms && !(suspended.get(engine) > now())) suspended.set(engine, now() + ms);
    }
    return out;
  }

  async function waitTurn() {
    const wait = queue.lastRequestAt + limits.minIntervalMs - now();
    if (wait > 0) await sleep(wait);
    queue.lastRequestAt = now();
  }

  // 调用方给的取消信号与单请求超时同时生效：期限到了先取消在途请求，别等它自己超时。
  async function fetchJson(url, init, cancel, timeoutMs) {
    const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : limits.timeoutMs;
    const timeout = AbortSignal.timeout(effectiveTimeout);
    const response = await fetchImpl(url, { ...init, signal: cancel ? AbortSignal.any([cancel, timeout]) : timeout });
    if (!response.ok) {
      const error = new Error("upstream " + response.status);
      error.status = response.status;
      throw error;
    }
    return response.json();
  }

  // 失败原因分类。博查官方错误码（docs/archive/README.md 中的博查资料）：401 密钥无效 / 403 余额不足 / 429 频率超限 / 400、500 其它。
  // SearXNG 的非 2xx 一律算 unreachable（它没有这种语义）。
  function failureReason(error) {
    if (error?.name === "AbortError") return "cancelled"; // 调用方取消了（总期限到了），不是服务故障
    if (error?.name === "TimeoutError") return "timeout";
    if (!keyed) return "unreachable";
    const status = Number(error?.status ?? error?.code);
    if (status === 401) return "auth_failed";
    if (status === 403 || status === 402) return "quota_exhausted";
    if (status === 429) return "rate_limited";
    if (status >= 500 || status === 400) return "upstream_error";
    return "unreachable";
  }

  // 每次真正发请求前读一次配置。读到空配置 / 无 Key / 读取失败都按未配置处理：
  // 记进 mode（status() 就跟着最近一次读取），返回空串表示这次不请求。
  async function readKey() {
    if (!resolveConfig) return apiKey; // 显式注入（工具与单测）
    let config = null;
    try {
      config = await resolveConfig();
    } catch {
      config = null; // 读取失败当成未配置：降级，不崩
    }
    const prevKey = apiKey;
    const prevUrl = requestUrl;
    apiKey = String(config?.key ?? "").trim();
    const endpoint = endpointOf(config);
    if (!endpoint.ok) {
      requestUrl = defaultUrl;
      mode = "disabled";
      disabledReason = endpoint.reason;
      if (prevKey !== apiKey || prevUrl !== requestUrl) blocked = null;
      return "";
    }
    requestUrl = endpoint.url;
    if (prevKey !== apiKey || prevUrl !== requestUrl) blocked = null;
    mode = apiKey ? "live" : "disabled";
    disabledReason = apiKey ? null : "no_api_key";
    return apiKey;
  }

  // 单次实际请求（已在串行队列里）。不重试：重试只会加重被封。
  // 返回值带 requests：本次调用真的发出了几个外部请求（熔断、额度、取消都是 0），供调用方计预算。
  async function runLive(query, cancel, timeoutMs, feature = "other") {
    if (blocked && blocked.until > now()) return { ok: false, reason: blocked.reason, requests: 0 }; // 熔断中：不再请求
    // dailyBudget = 0 表示这一档不限额（研发/评测期用 SEARCH_DAILY_BUDGET=0 打开）：
    // 仍然会记账，只是不再拦截。生产默认值仍在 constants.js 里。
    if (limits.dailyBudget > 0 && usedToday() >= limits.dailyBudget) {
      counters.budget_blocked += 1;
      return { ok: false, reason: "budget_exhausted", requests: 0 };
    }
    let useEngines = null;
    if (provider === "searxng") {
      useEngines = activeEngines();
      if (!useEngines.length) return { ok: false, reason: "all_engines_suspended", requests: 0 };
    }
    if (cancel?.aborted) return { ok: false, reason: "cancelled", requests: 0 };
    await waitTurn();
    // 真正发请求前再读一次：排队期间用户可能刚换了 Key，这一次就用新的。
    const requestKey = keyed ? await readKey() : apiKey;
    if (keyed && !requestKey) return { ok: false, reason: disabledReason ?? "no_api_key", requests: 0 };
    if (cancel?.aborted) return { ok: false, reason: "cancelled", requests: 0 };
    counters.requests += 1;
    usage.set(dayKey(), usedToday() + 1);
    appendLine(cachePath, { u: dayKey() });
    emitUsage(feature, { requests: 1, cache_hits: 0 });
    let raw;
    try {
      if (keyed) {
        const body = await fetchJson(requestUrl, {
          method: "POST",
          redirect: "error",
          headers: { "content-type": "application/json", authorization: "Bearer " + requestKey },
          body: JSON.stringify(payloadFor(query, limits.maxResults * 2)),
        }, cancel, timeoutMs);
        // 官方错误体：{code:"403",message:"..."}（code 是字符串），有时 HTTP 状态是 200
        if (body?.code !== undefined && Number(body.code) !== 200) {
          const error = new Error(String(body.message ?? body.msg ?? "upstream error"));
          error.status = Number(body.code);
          throw error;
        }
        raw = deepseek ? parseDeepSeek(body) : parseBocha(body);
      } else {
        const params = new URLSearchParams({ q: query, format: "json", language: "zh-CN" });
        // 永远显式传白名单：即使 SearXNG 那边的配置漂移（又开了 Google），也只会用我们允许的引擎
        params.set("engines", useEngines.join(","));
        raw = parseSearxng(await fetchJson(baseUrl + "/search?" + params, { method: "GET" }, cancel, timeoutMs));
      }
    } catch (error) {
      counters.failures += 1;
      const reason = failureReason(error);
      const ms = SEARCH.providerBlockMs[reason];
      if (ms && requestKey === apiKey) blocked = { reason, until: now() + ms };
      return { ok: false, reason, requests: 1 }; // 失败的那次也真的发出去了，同样要计预算
    }
    return { ok: true, raw, requests: 1 };
  }

  // options.signal：调用方取消（总期限到了）；options.maxRequests 由备用链使用，单服务商不看。
  // notes.requests = 本次真正发出的外部请求数（缓存命中、熔断、额度用完都是 0），核验据此计预算。
  async function search(rawQuery, options = {}) {
    const cancel = options?.signal ?? null;
    const timeoutMs = Number.isFinite(options?.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : null;
    const feature = typeof options?.feature === "string" && options.feature ? options.feature : "other";
    const query = cleanQuery(rawQuery);
    if (!query) return { provider, mode, query, results: [], ok: false, notes: { reason: "bad_query", requests: 0 } };
    // 每次检索前读一次配置：用户刚换了 Key，下一次检索就该用新的。
    if (keyed) await readKey();
    const base = { provider, mode, query, results: [] };
    if (mode === "disabled") return { ...base, ok: false, notes: { reason: disabledReason, requests: 0 } };

    const wide = options.includeAlternatives === true && feature === "verify";
    const key = sha1(provider + "|" + query);
    const hit = cache.get(key);
    const maxCacheAge = Number.isFinite(options.maxCacheAgeMs) ? Math.max(0, Math.min(limits.cacheTtlMs, options.maxCacheAgeMs)) : limits.cacheTtlMs;
    const usable = wide ? Array.isArray(hit?.alternatives) : hit?.results.length > 0;
    if (usable && now() - hit.at >= 0 && now() - hit.at < maxCacheAge) {
      counters.cache_hits += 1;
      emitUsage(feature, { requests: 0, cache_hits: 1 });
      return { ...base, ok: true, results: hit.results, ...(wide ? { alternatives: hit.alternatives } : {}), notes: { from_cache: true, fetched_at: hit.at, requests: 0, cache_hits: 1, recovered: hit.recovered ?? 0, dropped: hit.dropped ?? {} } };
    }
    // 独占取消的消费者不加入核验的共享在途请求；持久检索缓存仍复用。
    const inflightKey = (wide ? key + "|wide" : key) + (options.isolationKey ? "|" + options.isolationKey : "");
    if (inflight.has(inflightKey)) return inflight.get(inflightKey);

    const job = (async () => {
      const run = queue.tail.then(() => runLive(query, cancel, timeoutMs, feature));
      queue.tail = run.then(() => {}, () => {});
      const live = await run;
      if (!live.ok) return { ...base, ok: false, notes: { reason: live.reason, suspended: suspendedList(), requests: live.requests ?? 0 } };
      const unresponsive = noteUnresponsive(live.raw.unresponsive);
      const processed = postProcess(live.raw.results, query, wide ? { ...limits, includeAlternatives: true } : limits);
      const fetchedAt = now();
      if (processed.results.length || processed.alternatives?.length) {
        const entry = { at: fetchedAt, ...processed };
        cache.set(key, entry);
        appendLine(cachePath, { k: key, ...entry });
      }
      return {
        ...base,
        ok: true,
        results: processed.results,
        ...(wide ? { alternatives: processed.alternatives } : {}),
        notes: { from_cache: false, fetched_at: fetchedAt, unresponsive_engines: unresponsive, dropped: processed.dropped, recovered: processed.recovered, suspended: suspendedList(), requests: live.requests ?? 1 },
      };
    })().finally(() => inflight.delete(inflightKey));
    inflight.set(inflightKey, job);
    return job;
  }

  // 启动时读一次：status() 从服务起来那一刻起就反映真实配置（还没有过检索请求也不会谎报 live）。
  if (resolveConfig && keyed) void readKey();

  return {
    provider,
    get mode() {
      return mode;
    },
    // 只刷新显示用的可用状态（保存 Key 后立刻反映），不把 Key 留给后续请求。
    refresh: () => (resolveConfig && keyed ? readKey() : Promise.resolve(apiKey)),
    async testConnection() {
      const started = now();
      if (!keyed) return { ok: false, reason: "unsupported", latency_ms: 0 };
      let key = apiKey;
      let targetUrl = requestUrl;
      if (resolveConfig) {
        let config = null;
        try {
          config = await resolveConfig();
        } catch {
          return { ok: false, reason: "credentials_unavailable", latency_ms: Math.max(0, now() - started) };
        }
        key = String(config?.key ?? "").trim();
        const endpoint = endpointOf(config);
        if (!endpoint.ok) return { ok: false, reason: endpoint.reason, latency_ms: Math.max(0, now() - started) };
        targetUrl = endpoint.url;
      }
      if (!key) return { ok: false, reason: "not_configured", latency_ms: Math.max(0, now() - started) };
      try {
        const timeout = AbortSignal.timeout(Math.min(limits.timeoutMs, 10000));
        const response = await fetchImpl(targetUrl, {
          method: "POST",
          redirect: "error",
          signal: timeout,
          headers: { "content-type": "application/json", authorization: "Bearer " + key },
          body: JSON.stringify(payloadFor("AI Watcher", 1, false)),
        });
        const latency_ms = Math.max(0, now() - started);
        if (!response.ok) {
          const error = new Error("upstream " + response.status);
          error.status = response.status;
          return { ok: false, reason: failureReason(error), status: response.status, latency_ms };
        }
        const body = await response.json().catch(() => null);
        if (body?.code !== undefined && Number(body.code) !== 200) {
          const code = Number(body.code);
          return { ok: false, reason: failureReason({ status: code }), status: code, latency_ms };
        }
        if (deepseek && !Array.isArray(body?.results)) return { ok: false, reason: "upstream_error", latency_ms };
        return { ok: true, latency_ms };
      } catch (error) {
        const status = Number.isInteger(error?.status) ? error.status : null;
        return {
          ok: false,
          reason: failureReason(error),
          ...(status !== null ? { status } : {}),
          latency_ms: Math.max(0, now() - started),
        };
      }
    },
    // 显式注入，只给工具与单测；产品路径的 Key 来自 resolveConfig。
    setApiKey(key) {
      if (!keyed || !key || key === apiKey) return;
      apiKey = key;
      mode = "live";
      disabledReason = null;
      blocked = null;
    },
    setDailyBudget(limit) {
      if (!Number.isInteger(limit) || limit < 0 || limit > MAX_SEARCH_DAILY_BUDGET) {
        throw new RangeError("dailyBudget must be an integer between 0 and " + MAX_SEARCH_DAILY_BUDGET);
      }
      limits.dailyBudget = limit;
      return { day: dayKey(), used: usedToday(), limit: limits.dailyBudget, unlimited: limits.dailyBudget === 0 };
    },
    search,
    status: () => ({
      provider,
      mode,
      reason: disabledReason,
      budget: { day: dayKey(), used: usedToday(), limit: limits.dailyBudget, unlimited: limits.dailyBudget === 0 },
      suspended: suspendedList(),
      blocked: blocked && blocked.until > now() ? { ...blocked } : null,
      engines,
      ...counters,
      cached: cache.size,
    }),
  };
}

// 失败原因里最需要人去处理的，按优先级排
const ACTIONABLE = ["quota_exhausted", "auth_failed", "budget_exhausted", "rate_limited"];

// ---- 备用链：按顺序尝试多个服务商，第一个「成功且有可用结果」的胜出 ----
// 典型用法：博查（稳定、付费）为主，本机 SearXNG（免费、易被封）兜底。
// 触发兜底的情形：主服务商失败（余额不足/限流/不可达/未配置/当日额度用完）或检索成功但过滤后 0 条（两边覆盖的内容互补）。
// 对外接口与 createSearch 一致（provider / mode / search / status），所以 verifier 无需关心背后是几个。
export function createSearchChain(providers) {
  const list = (Array.isArray(providers) ? providers : []).filter(Boolean);
  if (!list.length) throw new TypeError("createSearchChain requires at least one provider");
  if (list.length === 1) return list[0];
  const label = list.map((p) => p.provider).join(">");

  // options.only：只问这几家（核验里"结论不确定时补问另一家"用）。缺省按顺序问全部，第一个有可用结果的胜出。
  // options.maxRequests：本次调用最多允许多少个真实外部请求——兜底不是免费的，调用方给了额度就要守住。
  // options.signal：调用方取消（总期限到了）。
  // notes.requests 是本链实际发出的外部请求总数，核验据此扣预算，避免"隐藏兜底"超额。
  async function search(query, options = {}) {
    const targets = Array.isArray(options?.only) ? list.filter((p) => options.only.includes(p.provider)) : list;
    const cancel = options?.signal ?? null;
    const maxRequests = Number.isFinite(options?.maxRequests) ? Math.max(0, Math.floor(options.maxRequests)) : Infinity;
    const attempts = [];
    let spent = 0;
    let emptyOk = null; // 成功但没有可用结果的那次（可能是引擎无响应，需要把 notes 带出去）
    const failures = [];
    for (const p of targets) {
      if (p.mode === "disabled") {
        attempts.push({ provider: p.provider, ok: false, reason: p.status().reason ?? "disabled", results: 0, requests: 0 });
        continue;
      }
      if (spent >= maxRequests) {
        attempts.push({ provider: p.provider, ok: false, reason: "budget_exhausted", results: 0, requests: 0 });
        break;
      }
      if (cancel?.aborted) {
        attempts.push({ provider: p.provider, ok: false, reason: "cancelled", results: 0, requests: 0 });
        break;
      }
      const out = await p.search(query, { signal: cancel, maxCacheAgeMs: options.maxCacheAgeMs, isolationKey: options.isolationKey, timeoutMs: options.timeoutMs, feature: options.feature });
      const used = Number.isFinite(out.notes?.requests) ? out.notes.requests : out.notes?.from_cache ? 0 : 1;
      spent += used;
      attempts.push({ provider: p.provider, ok: out.ok, reason: out.ok ? null : out.notes?.reason ?? "unreachable", results: out.results?.length ?? 0, from_cache: out.notes?.from_cache === true, requests: used });
      if (out.ok && out.results.length > 0) return { ...out, provider: p.provider, notes: { ...out.notes, attempts, requests: spent, fallback: attempts.length > 1 } };
      if (out.ok) emptyOk = out;
      else if (out.notes?.reason !== "bad_query") failures.push(out);
      if (!out.ok && out.notes?.reason === "bad_query") break; // 查询本身不合格，换服务商也没用
      if (!out.ok && out.notes?.reason === "cancelled") break;
    }
    if (emptyOk) return { ...emptyOk, notes: { ...emptyOk.notes, attempts, requests: spent } };
    // 都失败时报「最需要人处理」的原因（如博查余额不足），而不是简单取最后一个
    const pick = ACTIONABLE.map((r) => failures.find((f) => f.notes?.reason === r)).find(Boolean) ?? failures.at(-1) ?? null;
    return { ok: false, provider: label, mode: pick?.mode ?? "disabled", query, results: [], notes: { ...(pick?.notes ?? {}), reason: pick?.notes?.reason ?? attempts.at(-1)?.reason ?? "disabled", attempts, requests: spent } };
  }

  return {
    provider: label,
    providerNames: list.map((p) => p.provider),
    get mode() {
      return list.some((p) => p.mode === "live") ? "live" : "disabled";
    },
    setDailyBudget(limit) {
      const target = list.find((p) => p.provider === "bocha") ?? list[0];
      return target.setDailyBudget(limit);
    },
    search,
    status: () => {
      const sts = list.map((p) => p.status());
      const live = sts.some((st) => st.mode === "live");
      return { provider: label, mode: live ? "live" : "disabled", reason: live ? null : sts[0]?.reason ?? null, budget: sts[0].budget, providers: sts };
    },
  };
}

// ---- 博查 Jev 语义兜底客户端 ----
// 与检索共用唯一外部请求出口（本文件），只发极简单 noul 问题；任何失败都返回 { ok:false, reason }，由上层静默回退。
export const DEFAULT_JEV_URL = "https://jev.bocha.cn/v1/systemone";
const JEV_MODEL = "bocha-jev-v1";
const JEV_DEFAULT_TIMEOUT_MS = 2500;
const JEV_DEFAULT_COOLDOWN_MS = 60000;
const JEV_CIRCUIT_THRESHOLD = 2;
const JEV_ENV_OFF = /^(0|false|no|off)$/i;

// 只允许 https，或回环地址上的 http；拒绝内嵌凭据、查询串和 hash。非法地址按未配置处理。
function normaliseJevEndpoint(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (!url.hostname) return null;
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.protocol === "http:" && !isLoopbackHost(url.hostname)) return null;
  return url.href;
}

// 环境变量只做强制关闭：0/false/no/off（忽略大小写与空白）停用，其余情况按配置决定。
function jevDisabledByEnv() {
  return JEV_ENV_OFF.test(String(process.env.BOCHA_JEV_ENABLED ?? "").trim());
}

// 等待中止信号：即使注入的 fetch 不响应 signal，也能按超时/取消结束等待。
function rejectOnAbort(signal) {
  return new Promise((_, reject) => {
    if (signal.aborted) {
      reject(signal.reason ?? new Error("aborted"));
      return;
    }
    signal.addEventListener("abort", () => reject(signal.reason ?? new Error("aborted")), { once: true });
  });
}

// 读取持久化答案缓存（JSONL：一行 { k, at, answers }），坏行跳过。
function loadJevCache(path, cache) {
  if (!path || !existsSync(path)) return;
  let text = "";
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return;
  }
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const rec = JSON.parse(line);
      const answers = rec?.answers;
      if (typeof rec?.k === "string" && answers && typeof answers === "object" && !Array.isArray(answers)) {
        cache.set(rec.k, { at: rec.at, answers });
      }
    } catch {
      // 坏行跳过：缓存是可重建的派生物
    }
  }
}

const SAME_SUBJECT_INSTRUCTIONS = [
  "判断断言主体（claim_entity、claim_proposition）与来源（source_subject、source_title、quote）所指是否为同一主体或同一事件。",
  "允许同音错别字（如“梁杰才”与“梁杰财”）、常见简称和代词指代（如“她”与“15岁女嫌犯”）视为同一主体。",
  "不同人物、不同机构、同族不同型号或版本（如 iPhone 16 与 iPhone 16 Pro）、不同事件或不同日期阶段必须判为不同主体（false）。",
  "按 0 到 1 给出相似度：同一主体或同一事件接近 1，不同主体或不同事件判为 0（false）。",
].join("");

const SEMANTIC_MATCH_INSTRUCTIONS = [
  "判断来源引文 quote（配合 source_title）是否在语义上等价覆盖断言 claim_text / claim_proposition 中的非数值表述。",
  "允许同义动词、近义改写与语序变化（例如“释放”与“获释”）视为等价覆盖。",
  "若方向相反、含否定、只覆盖部分内容或主体、时间、数值、版本、条件不一致，则必须判为不等价（false）。",
  "按 0 到 1 给出相似度：语义等价覆盖接近 1，不等价判为 0（false）。",
].join("");

function isValidNoulAnswer(entry) {
  const raw = typeof entry === "number" ? entry : entry?.noul;
  return typeof raw === "number" && Number.isFinite(raw) && raw >= 0 && raw <= 1;
}

export function createBochaJev(options = {}) {
  const resolveConfig = typeof options.resolveConfig === "function" ? options.resolveConfig : null;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const now = options.now ?? Date.now;
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : JEV_DEFAULT_TIMEOUT_MS;
  const circuitCooldownMs = Number.isFinite(options.circuitCooldownMs) && options.circuitCooldownMs > 0 ? options.circuitCooldownMs : JEV_DEFAULT_COOLDOWN_MS;
  const cachePath = options.cachePath ?? null;
  const model = typeof options.model === "string" && options.model.trim() ? options.model.trim() : JEV_MODEL;

  let current = null; // 当前解析出的 { key, baseUrl }；null 表示未配置或地址非法
  let refreshed = false;
  let refreshSeq = 0;
  let consecutiveFailures = 0;
  let circuitUntil = 0;
  const answersCache = new Map(); // 请求内容指纹 -> { at, answers }
  loadJevCache(cachePath, answersCache);

  const enabledNow = () => Boolean(current?.key && current?.baseUrl && !jevDisabledByEnv());

  // 重新读取配置。resolveConfig 抛错、无 key 或地址非法都按未配置处理，绝不向外抛。
  async function refresh() {
    const seq = ++refreshSeq;
    let raw = null;
    if (resolveConfig) {
      try {
        raw = await resolveConfig();
      } catch {
        raw = null;
      }
    }
    if (seq !== refreshSeq) return; // 后发起的刷新胜出，避免旧结果覆盖新配置
    const key = String(raw?.key ?? "").trim();
    if (!key) {
      current = null;
      refreshed = true;
      return;
    }
    const rawUrl = String(raw?.baseUrl ?? "").trim()
      || String(process.env.BOCHA_JEV_BASE_URL ?? "").trim()
      || DEFAULT_JEV_URL;
    const baseUrl = normaliseJevEndpoint(rawUrl);
    current = baseUrl ? { key, baseUrl } : null;
    refreshed = true;
  }

  function noteFailure() {
    consecutiveFailures += 1;
    if (consecutiveFailures >= JEV_CIRCUIT_THRESHOLD) circuitUntil = now() + circuitCooldownMs;
  }

  function noteSuccess() {
    consecutiveFailures = 0;
    circuitUntil = 0;
  }

  async function decide({ state, questions, signal } = {}) {
    if (!refreshed) await refresh();
    if (!enabledNow()) return { ok: false, reason: "disabled" };
    if (signal?.aborted) return { ok: false, reason: "cancelled" };
    const body = { model, state, questions };
    const fingerprint = sha1(JSON.stringify(body));
    const hit = answersCache.get(fingerprint);
    if (hit) {
      return { ok: true, answers: hit.answers, usage: { input_tokens: 0, output_tokens: 0 }, model, cached: true };
    }
    const t = now();
    if (circuitUntil > 0) {
      if (t < circuitUntil) return { ok: false, reason: "circuit_open" };
      // 冷却结束：恢复请求并重新累计连续失败
      consecutiveFailures = 0;
      circuitUntil = 0;
    }
    if (typeof fetchImpl !== "function") return { ok: false, reason: "network" };

    // 不用 AbortSignal.timeout：它的计时器是 unref 的，在没有其他活动句柄的进程里
    // （例如 Node 22 的独立单测子进程）事件循环会在超时触发前退出，挂起的请求永远等不到 timeout。
    // 用显式计时器保持事件循环，并在请求结算后清理，避免请求结束后仍多留一个计时器。
    const timeoutController = new AbortController();
    const timeoutTimer = setTimeout(() => {
      timeoutController.abort(Object.assign(new Error("timeout"), { name: "TimeoutError" }));
    }, timeoutMs);
    const timeoutSignal = timeoutController.signal;
    const combined = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;
    try {
      let response;
      try {
        const request = Promise.resolve(fetchImpl(current.baseUrl, {
          method: "POST",
          redirect: "error",
          signal: combined,
          headers: { "content-type": "application/json", authorization: "Bearer " + current.key },
          body: JSON.stringify(body),
        }));
        request.catch(() => {}); // 竞速输掉后不再产生未处理的 rejection
        response = await Promise.race([request, rejectOnAbort(combined)]);
      } catch (error) {
        if (signal?.aborted) return { ok: false, reason: "cancelled" };
        noteFailure();
        const timedOut = timeoutSignal.aborted || error?.name === "TimeoutError";
        return { ok: false, reason: timedOut ? "timeout" : "network" };
      }
      if (!response?.ok) {
        noteFailure();
        return { ok: false, reason: "http_" + Number(response?.status ?? 0) };
      }
      let json;
      try {
        json = await response.json();
      } catch {
        noteFailure();
        return { ok: false, reason: "bad_response" };
      }
      const answers = json?.answers;
      if (!answers || typeof answers !== "object" || Array.isArray(answers)) {
        noteFailure();
        return { ok: false, reason: "bad_response" };
      }
      // noul 答案必须是 0..1 的有限数字：先校验再写缓存，避免偶发坏响应被永久缓存。
      const noulQuestionKeys = Object.keys(questions ?? {}).filter((key) => questions[key]?.type === "noul");
      if (noulQuestionKeys.some((key) => !isValidNoulAnswer(answers[key]))) {
        noteFailure();
        return { ok: false, reason: "bad_response" };
      }
      noteSuccess();
      const usage = {
        input_tokens: Number(json?.usage?.input_tokens ?? json?.input_tokens) || 0,
        output_tokens: Number(json?.usage?.output_tokens ?? json?.output_tokens) || 0,
      };
      const responseModel = typeof json?.model === "string" && json.model.trim() ? json.model.trim() : model;
      const at = now();
      answersCache.set(fingerprint, { at, answers });
      appendLine(cachePath, { k: fingerprint, at, answers });
      return { ok: true, answers, usage, model: responseModel };
    } finally {
      clearTimeout(timeoutTimer);
    }
  }

  // 从 answers 里取该题的 noul：必须是 0..1 的有限数字，不在此按阈值裁剪。
  function noulOf(result, key) {
    if (!result?.ok) return { ok: false, reason: result?.reason ?? "network" };
    const entry = result.answers?.[key];
    if (!isValidNoulAnswer(entry)) return { ok: false, reason: "bad_response" };
    return { ok: true, noul: typeof entry === "number" ? entry : entry.noul };
  }

  async function checkSameSubject({ claimEntity, proposition, sourceSubject, sourceTitle, quote, signal } = {}) {
    // state 只带断言侧与证据侧字段，绝不混入 video_title，避免标题自证污染。
    const state = {
      claim_entity: claimEntity ?? "",
      claim_proposition: proposition ?? "",
      source_subject: sourceSubject ?? "",
      source_title: sourceTitle ?? "",
      quote: quote ?? "",
    };
    const result = await decide({
      state,
      questions: { same_subject: { type: "noul", instructions: SAME_SUBJECT_INSTRUCTIONS } },
      signal,
    });
    return noulOf(result, "same_subject");
  }

  async function checkSemanticMatch({ claimText, proposition, sourceTitle, quote, signal } = {}) {
    const state = {
      claim_text: claimText ?? "",
      claim_proposition: proposition ?? "",
      source_title: sourceTitle ?? "",
      quote: quote ?? "",
    };
    const result = await decide({
      state,
      questions: { semantic_match: { type: "noul", instructions: SEMANTIC_MATCH_INSTRUCTIONS } },
      signal,
    });
    return noulOf(result, "semantic_match");
  }

  // 与 createSearch 一样在创建时预读一次配置，让 enabled 立刻反映真实状态；失败已在 refresh 内部吞掉。
  void refresh();

  return {
    get enabled() {
      return enabledNow();
    },
    refresh,
    decide,
    checkSameSubject,
    checkSemanticMatch,
  };
}

// ---- 解析各家响应 → 统一结构 ----
function parseDeepSeek(body) {
  if (!Array.isArray(body?.results)) throw Object.assign(new Error("检索响应格式无效"), { status: 502 });
  const results = body.results.map((r) => ({
    title: r?.title, url: r?.url, snippet: r?.summary || r?.snippet, published_at: r?.date, engines: ["deepseek"],
  }));
  return { results, unresponsive: [] };
}

function parseSearxng(body) {
  const results = [];
  for (const r of Array.isArray(body?.results) ? body.results : []) {
    const engineNames = Array.isArray(r.engines) && r.engines.length ? r.engines : [r.engine].filter(Boolean);
    results.push({ title: r.title, url: r.url, snippet: r.content, published_at: r.publishedDate ?? null, engines: engineNames });
  }
  return { results, unresponsive: body?.unresponsive_engines ?? [] };
}

// 博查响应（原始资料见 docs/archive/README.md）：data.webPages.value[]，字段 name/url/snippet/summary/siteName/datePublished。
// 注意：dateLastCrawled 其实是发布时间且带误导性的 Z，必须用 datePublished（官方文档明说）。已用真 key 验证（2026-11-06）。
function parseBocha(body) {
  const list = body?.data?.webPages?.value ?? body?.webPages?.value ?? [];
  const results = [];
  for (const r of Array.isArray(list) ? list : []) {
    results.push({ title: r.name, url: r.url, snippet: r.summary || r.snippet, published_at: r.datePublished ?? null, engines: ["bocha"] });
  }
  return { results, unresponsive: [] };
}

const SEARCH_TRACKING_PARAM = /^(utm(?:_|$)|spm|vd_source$|from$|from_source$|share_|fbclid$|gclid$|msclkid$|ref$|source$|track)/i;

function dedupUrlKey(parsed, host) {
  const pairs = [];
  for (const [k, v] of parsed.searchParams) {
    if (!v || SEARCH_TRACKING_PARAM.test(k)) continue;
    pairs.push([k, v]);
  }
  pairs.sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) : a[0] < b[0] ? -1 : 1));
  const qs = pairs.map(([k, v]) => k + "=" + v).join("&");
  const pathname = parsed.pathname.replace(/\/+$/, "");
  return qs ? `${host}${pathname}?${qs}` : `${host}${pathname}`;
}

// ---- 确定性后处理：Google 保险 → 去重 → 清洗 → 相关度过滤 → 截断 ----
export function postProcess(rawResults, query, limits = SEARCH) {
  let recovered = 0;
  const wide = limits.includeAlternatives === true;
  const alternatives = new Map();
  const cap = limits.maxResults ?? SEARCH.maxResults;
  const dropped = { google: 0, duplicate: 0, irrelevant: 0, invalid: 0 };
  const seen = new Set();
  const out = [];
  const rows = Array.isArray(rawResults) ? rawResults : [];
  for (const r of wide ? rows.slice(0, 2 * cap) : rows) {
    const url = typeof r?.url === "string" ? r.url.trim() : "";
    const title = cleanText(r?.title, 120);
    let parsed = null;
    try {
      parsed = url ? new URL(url) : null;
    } catch {
      parsed = null;
    }
    const validScheme = parsed && (parsed.protocol === "http:" || parsed.protocol === "https:");
    const hasCredentials = Boolean(parsed && (parsed.username || parsed.password));
    const host = validScheme && !hasCredentials ? parsed.hostname.toLowerCase() : "";
    if (!url || !host || !title) {
      dropped.invalid += 1;
      continue;
    }
    if ((r.engines ?? []).some((e) => BANNED_ENGINE.test(String(e)))) {
      dropped.google += 1;
      continue;
    }
    const urlKey = dedupUrlKey(parsed, host);
    if (seen.has(urlKey)) {
      dropped.duplicate += 1;
      continue;
    }
    const fullSnippet = cleanSnippet(r?.snippet, Number.MAX_SAFE_INTEGER);
    const fullChars = [...fullSnippet];
    const snippet = fullChars.length > SEARCH.snippetMaxChars ? fullChars.slice(0, SEARCH.snippetMaxChars).join("") : fullSnippet;
    const tailText = fullChars.length > SEARCH.snippetMaxChars ? fullChars.slice(Math.max(0, SEARCH.snippetMaxChars - 16)).join("") : "";
    const attributionHint = extractAttributionHint(tailText);
    const hay = title + " " + snippet;
    const score = relevance(query, hay);
    const minHits = limits.minFullTerms ?? SEARCH.minFullTerms;
    const short = fullTermHits(query, hay) < minHits;
    const filtered = score < (limits.minRelevance ?? SEARCH.minRelevance) ||
      (short && !(minHits === 1 && hasChinesePhrase(query, hay, score)));
    const row = {
      title,
      url,
      snippet,
      ...(attributionHint ? { attribution_hint: attributionHint } : {}),
      site: registrableDomain(host),
      published_at: normaliseDate(r?.published_at),
      engines: Array.isArray(r.engines) ? r.engines : [],
    };
    if (filtered || out.length >= cap) {
      if (filtered) dropped.irrelevant += 1;
      if (wide && !alternatives.has(urlKey)) alternatives.set(urlKey, row);
      continue;
    }
    alternatives.delete(urlKey);
    if (short) recovered += 1;
    seen.add(urlKey);
    out.push(row);
    if (!wide && out.length >= cap) break;
  }
  return { results: out, dropped, recovered, ...(wide ? { alternatives: [...alternatives.values()] } : {}) };
}

// 仅救回长中文查询中被数字、年份、标点粘连的实词。要求连续四个汉字或两段不同的三字词。
// 只影响候选召回，年份、指标与数值仍由后续引文校验独立判定。
function hasChinesePhrase(query, hay, score) {
  if (score < 0.28 || !/(?:\d[\p{Script=Han}]|[\p{Script=Han}]\d|[\p{Script=Han}]{8})/u.test(query)) return false;
  const text = hay.replace(/\s+/gu, "");
  const pieces = new Set();
  for (const word of String(query ?? "").match(/[\p{Script=Han}]{3,}/gu) ?? []) {
    const term = word.replace(/^(?:年末?|全国|我国|截至|全年|其中|同比|上年)+/u, "");
    for (let i = 0; i <= term.length - 4; i++) {
      if (text.includes(term.slice(i, i + 4))) return true;
    }
    for (let i = 0; i <= term.length - 3; i++) {
      const part = term.slice(i, i + 3);
      if (text.includes(part)) { pieces.add(part); i += 2; }
    }
  }
  return pieces.size >= 2;
}

// 查询词与文本的重合度 ∈ [0,1]。整词命中记 1；含中日韩字的词没整词命中时，按相邻两字组合命中比例给部分分（封顶 0.9）。
// 纯函数：挡掉「骁龙865」查询里出现的「骁」字词条这类噪声。
export function relevance(query, text) {
  const terms = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return 0;
  const hay = String(text ?? "").toLowerCase();
  let total = 0;
  for (const term of terms) {
    if (hay.includes(term)) {
      total += 1;
      continue;
    }
    if (/[㐀-鿿]/.test(term) && term.length >= 2) {
      const chars = [...term];
      let hit = 0;
      for (let i = 0; i < chars.length - 1; i += 1) if (hay.includes(chars[i] + chars[i + 1])) hit += 1;
      total += Math.min(0.9, hit / (chars.length - 1));
    }
  }
  return total / terms.length;
}

// 在文本里整词命中的查询词个数（不含部分字符重合的情形）
export function fullTermHits(query, text) {
  const hay = String(text ?? "").toLowerCase();
  return String(query ?? "").toLowerCase().split(/\s+/).filter((term) => term && hay.includes(term)).length;
}

// 样式代码（如萌娘百科的 mw-parser-output）、HTML 标签、多余空白
export function cleanSnippet(value, max) {
  let text = typeof value === "string" ? value : "";
  text = text.replace(/<[^>]*>/g, " ");
  const css = /mw-[\w-]+|\{[^}]*:[^}]*;?[^}]*\}?/.test(text);
  if (css) {
    text = text
      .replace(/\{[^}]*\}?/g, " ")
      .replace(/\bmw-[\w-]+/g, " ")
      .replace(/[.#][A-Za-z][\w-]*/g, " ")
      .replace(/:[A-Za-z-]+/g, " ")
      .replace(/[,>;]+/g, " ")
      .replace(/(^|\s)[.#]+(?=\s|$)/g, " ");
  }
  text = text.replace(/\s+/g, " ").trim();
  if (css && [...text].length < 8) return ""; // 清完什么都不剩，说明整段都是样式代码
  const chars = [...text];
  return chars.length > max ? chars.slice(0, max).join("") : text;
}

// 摘要截断前从被裁掉的尾部提取显式出处短语，仅用于本地来源归档，不扩大外发给模型的 snippet 长度。
const TAIL_ATTRIBUTION_RE = /(?<!图片|配图|插图|视频|音频|封面|图|非|无)(?:(?:本文(?:转载|转自|来源)|稿件来源|原文(?:来源|出处)?|文章来源|转载自|转自|来源|供稿|source)\s*[：:]\s*[^\s。；;）)】\]<>]{1,48}|(?:原文链接|原文地址|来源链接)\s*[：:]\s*https?:\/\/[^\s<>，。；、）)]{4,80})/iu;
function extractAttributionHint(tailText) {
  if (!tailText) return "";
  const match = tailText.match(TAIL_ATTRIBUTION_RE);
  if (!match) return "";
  const chars = [...match[0].trim()];
  return chars.length > 80 ? chars.slice(0, 80).join("") : chars.join("");
}

function hostOf(url) {
  try {
    const u = new URL(url);
    if (u.username || u.password) return "";
    return u.protocol === "http:" || u.protocol === "https:" ? u.hostname.toLowerCase() : "";
  } catch {
    return "";
  }
}

function cleanText(value, max) {
  const text = typeof value === "string" ? value.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim() : "";
  const chars = [...text];
  return chars.length > max ? chars.slice(0, max).join("") : text;
}

export function cleanQuery(value) {
  // 只允许断言的 query：不带 URL、不带控制字符，限长（隐私：不外发账号/链接/标识）
  const text = typeof value === "string" ? value.replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim() : "";
  if (!text || text.includes("://")) return "";
  const chars = [...text];
  return chars.length > SEARCH.maxQueryChars ? chars.slice(0, SEARCH.maxQueryChars).join("") : text;
}

// 取来源自己写的日历日期（YYYY-MM-DD 开头就原样取）：不经过 Date 解析，结果与本机时区无关。
function normaliseDate(value) {
  if (typeof value !== "string" || !value) return null;
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return m[1] + "-" + m[2] + "-" + m[3];
  const t = Date.parse(value);
  return Number.isFinite(t) ? new Date(t).toISOString().slice(0, 10) : null;
}

function sha1(text) {
  return createHash("sha1").update(String(text)).digest("hex");
}

function loadState(path, cache, usage) {
  if (!path || !existsSync(path)) return;
  let text = "";
  try {
    text = readFileSync(path, "utf8");
  } catch {
    return;
  }
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const rec = JSON.parse(line);
      if (typeof rec?.u === "string") usage.set(rec.u, (usage.get(rec.u) ?? 0) + 1);
      else if (typeof rec?.k === "string" && Array.isArray(rec.results)) cache.set(rec.k, { at: rec.at, results: rec.results, recovered: rec.recovered, dropped: rec.dropped, alternatives: rec.alternatives });
    } catch {
      // 坏行跳过：缓存是可重建的派生物
    }
  }
}

function appendLine(path, record) {
  if (!path) return;
  try {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, JSON.stringify(record) + "\n");
  } catch {
    // 写失败只影响命中率/额度持久化，不影响正确性
  }
}

// 用户主动检查公开来源链接：只发 HEAD，不读取正文，不携带 cookie/认证。
// DNS 先验证再固定连接地址，每次重定向重新验证，不能成为访问本机/内网的代理。
export function isPublicAddress(address) {
  if (!isIP(address)) return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(address)) {
    const [a, b, c, d] = address.split(".").map(Number);
    if ([a, b, c, d].some((n) => n > 255)) return false;
    return a > 0 && a < 224 && a !== 10 && a !== 127 && !(a === 169 && b === 254) &&
      !(a === 172 && b >= 16 && b <= 31) && !(a === 192 && [0, 168].includes(b)) &&
      !(a === 100 && b >= 64 && b <= 127) && !(a === 198 && [18, 19, 51].includes(b)) && !(a === 203 && b === 0 && c === 113);
  }
  return /^[23][0-9a-f]{0,3}:/i.test(address) && !/^(?:2001:(?:db8|0|2|10|20):|2002:|3fff:)/i.test(address);
}

// Fake-IP TUN 保留网段：IPv4 198.18.0.0/15（RFC 2544）、IPv6 2001:2::/48（RFC 5180）。
// 只作为本机存在同族虚拟网卡时的专用放行通道，不改变 isPublicAddress 的默认语义。
export function isFakeIpAddress(address) {
  if (typeof address !== "string") return false;
  const family = isIP(address);
  if (family === 4) {
    const [a, b] = address.split(".").map(Number);
    return a === 198 && (b === 18 || b === 19);
  }
  if (family === 6) {
    const hextets = ipv6Hextets(address);
    return Boolean(hextets) && hextets[0] === 0x2001 && hextets[1] === 0x0002 && hextets[2] === 0x0000;
  }
  return false;
}

function ipv6Hextets(address) {
  let text = String(address).toLowerCase();
  const zone = text.indexOf("%");
  if (zone >= 0) text = text.slice(0, zone);
  // 末尾内嵌 IPv4（::ffff:127.0.0.1 等）先折算成两个 16 位分组
  const lastColon = text.lastIndexOf(":");
  const tail = text.slice(lastColon + 1);
  if (tail.includes(".")) {
    const octets = tail.split(".").map(Number);
    if (octets.length !== 4 || octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
    text = text.slice(0, lastColon + 1) + ((octets[0] << 8) | octets[1]).toString(16) + ":" + ((octets[2] << 8) | octets[3]).toString(16);
  }
  const halves = text.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? missing !== 0 : missing < 0) return null;
  const all = [...head, ...Array(Math.max(0, missing)).fill("0"), ...rest];
  if (all.length !== 8) return null;
  const nums = all.map((part) => parseInt(part, 16));
  if (nums.some((n) => !Number.isFinite(n) || n < 0 || n > 0xffff)) return null;
  return nums;
}

const FAKE_IP_FAMILY_TTL_MS = 5000;
let fakeIpFamilyCache = null;

// 扫描非 internal 网卡，判断本机是否存在同族 Fake-IP 虚拟网卡地址；默认实现带 5 秒 TTL 缓存，注入实现时跳过缓存。
export function detectLocalFakeIpFamilies(networkInterfacesImpl = osNetworkInterfaces) {
  const useCache = networkInterfacesImpl === osNetworkInterfaces;
  if (useCache && fakeIpFamilyCache && Date.now() - fakeIpFamilyCache.at < FAKE_IP_FAMILY_TTL_MS) {
    return { ...fakeIpFamilyCache.value };
  }
  const families = { ipv4: false, ipv6: false };
  try {
    const interfaces = networkInterfacesImpl?.() ?? {};
    for (const entries of Object.values(interfaces)) {
      for (const entry of Array.isArray(entries) ? entries : []) {
        if (!entry || entry.internal === true) continue;
        const family = isIP(entry.address);
        if (family === 4 && isFakeIpAddress(entry.address)) families.ipv4 = true;
        else if (family === 6 && isFakeIpAddress(entry.address)) families.ipv6 = true;
      }
    }
  } catch {
    return { ipv4: false, ipv6: false };
  }
  if (useCache) fakeIpFamilyCache = { at: Date.now(), value: { ...families } };
  return families;
}

// 解析结果是否允许连接，并给出要固定连接的地址；不允许时返回 null。
// 默认通道：全部地址都是公网地址（isPublicAddress）→ 固定连接 addresses[0]（原行为）。
// Fake-IP TUN 专用通道（仅默认通道未通过时评估）必须同时满足：
//   1) 本次解析出的全部地址都在 Fake-IP 保留网段，不允许混入回环/私网/其它保留地址；
//   2) 至少有一个地址的地址族本机存在同族 Fake-IP 虚拟网卡；固定连接该地址。
// 双栈 DNS 在只有 IPv4 Fake-IP 网卡时（Clash TUN 常见）会同时返回 IPv4 与 IPv6 的 Fake-IP，
// 此时选 IPv4 地址固定连接；IPv6-only 解析在只有 IPv4 网卡时仍然拒绝。
// options.networkInterfacesImpl 可注入（测试用），默认读本机 os.networkInterfaces()。
export function pinnedResolvedAddress(addresses, options = {}) {
  const list = Array.isArray(addresses) ? addresses.filter((entry) => entry && typeof entry.address === "string") : [];
  if (!list.length) return null;
  if (list.every((entry) => isPublicAddress(entry.address))) return list[0];
  if (!list.every((entry) => isFakeIpAddress(entry.address))) return null;
  const families = detectLocalFakeIpFamilies(options.networkInterfacesImpl);
  return list.find((entry) => {
    const family = isIP(entry.address);
    return (family === 4 && families.ipv4) || (family === 6 && families.ipv6);
  }) ?? null;
}
export function isAllowedResolvedAddresses(addresses, options = {}) {
  return Boolean(pinnedResolvedAddress(addresses, options));
}

// 把连接固定到已校验地址：requestPinned 与 requestHead 共用，不再走系统 DNS。
export function pinnedLookup(address) {
  const target = typeof address === "string" ? { address, family: isIP(address) } : address ?? {};
  const family = Number(target.family) || isIP(target.address);
  return (_hostname, lookupOptions, callback) => {
    if (lookupOptions?.all) callback(null, [{ address: target.address, family }]);
    else callback(null, target.address, family);
  };
}

export function createSourceLinkChecker(options = {}) {
  const now = options.now ?? (() => Date.now());
  const resolve = options.lookupImpl ?? dnsLookup;
  const networkInterfacesImpl = options.networkInterfacesImpl;
  const timeoutMs = options.timeoutMs ?? 6000;
  const cache = new Map(), inflight = new Map();
  let day = "", used = 0;
  async function probe(raw) {
    let url = new URL(raw);
    const started = now();
    const signal = AbortSignal.timeout(timeoutMs);
    for (let redirects = 0; redirects <= 3; redirects++) {
      if (!/^https?:$/.test(url.protocol) || url.username || url.password || (url.port && !["80", "443"].includes(url.port))) return { state: "blocked", http_status: null };
      const host = url.hostname.replace(/^\[|\]$/g, "");
      if (PLATFORM_HOST.test(host)) return { state: "blocked", http_status: null };
      const addresses = await Promise.race([
        resolve(host, { all: true }),
        new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("timeout")), { once: true })),
      ]);
      const pinned = pinnedResolvedAddress(addresses, { networkInterfacesImpl });
      if (!pinned) return { state: "blocked", http_status: null };
      const result = options.fetchImpl
        ? await options.fetchImpl(url.href, { method: "HEAD", redirect: "manual", signal })
        : await requestHead(url, pinned, signal);
      const status = result.status;
      if ([301, 302, 303, 307, 308].includes(status)) {
        const location = result.headers.get("location");
        if (!location || redirects === 3) return { state: "unconfirmed", http_status: status };
        url = new URL(location, url);
        continue;
      }
      return { state: status >= 200 && status < 300 ? "reachable" : [404, 410].includes(status) ? "missing" : [401, 403, 429].includes(status) ? "restricted" : "unconfirmed", http_status: status, elapsed_ms: Math.max(0, now() - started) };
    }
  }
  async function check(raw) {
    let url;
    try { url = new URL(raw).href; } catch { return { state: "blocked", http_status: null }; }
    const hit = cache.get(url);
    if (hit && now() - hit.checked_at < (hit.state === "reachable" ? 3600000 : 300000)) return { ...hit, cached: true };
    if (inflight.has(url)) return inflight.get(url);
    const today = beijingDayKey(now());
    if (today !== day) { day = today; used = 0; }
    if (used >= (options.dailyBudget ?? 100)) return { state: "budget_exhausted", http_status: null };
    used++;
    const task = probe(url).catch(() => ({ state: "unconfirmed", http_status: null })).then((out) => {
      const result = { ...out, checked_at: now(), method: "HEAD", cached: false };
      cache.set(url, result);
      if (cache.size > 500) cache.delete(cache.keys().next().value);
      return result;
    }).finally(() => inflight.delete(url));
    inflight.set(url, task);
    return task;
  }
  return { check };
}

// ---- 网页正文补查：读公开 HTML 正文（与 createSourceLinkChecker 同级的唯一出口，PLAN-VERIFY-EVIDENCE-IMPL §2.4）----
// 与链接检查分开：这里要正文，所以要 GET + 有界读取，但仍然只读公开页、匿名、不执行脚本。
// 安全约束与 createSourceLinkChecker 一致：仅 http/https、拒账号密码与非 80/443 端口、DNS 先解析且地址必须公开、
// 连接固定到已校验地址（节点 http(s) 的 lookup 被改写）、每次跳转重新校验、不带 cookie/认证。
// fetchImpl 只给测试与上层注入用：undici 的 redirect:"manual" 是 opaque 响应，取不到 location，
// 真实跳转走下面的 requestPinned（node:http(s)）路径。
const PAGE_HEADERS = {
  accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
  "accept-language": "zh-CN,zh;q=0.9,en;q=0.8",
  "accept-encoding": "identity", // 自己解压等于多一条出错路径，直接要原文
  // 常规 Mozilla/5.0 兼容写法仍保留 AI-Watcher 标识。实测 PubMed 的 203 小壳页是需 Cookie/JS 的页面（换 UA 仍为同类响应），不靠 UA 解决。
  "user-agent": "Mozilla/5.0 (compatible; AI-Watcher/0.1; page-read)",
};
const REDIRECT_STATUS = [301, 302, 303, 307, 308];
const RESTRICTED_STATUS = [401, 403, 407, 429, 451];

export function createPageReader(options = {}) {
  const now = options.now ?? (() => Date.now());
  const resolve = options.lookupImpl ?? dnsLookup;
  const networkInterfacesImpl = options.networkInterfacesImpl;
  const fetchImpl = typeof options.fetchImpl === "function" ? options.fetchImpl : null;
  const raw = options.limits ?? {};
  const limits = {
    maxBodyBytes: boundedLimit(raw.maxBodyBytes, FETCH.maxBodyBytes, 1),
    maxRedirects: Math.min(boundedLimit(raw.maxRedirects, FETCH.maxRedirects, 0), FETCH.maxRedirects),
    timeoutMs: boundedLimit(raw.timeoutMs, FETCH.timeoutMs, 1),
    maxParagraphs: boundedLimit(raw.maxParagraphs, FETCH.maxParagraphs, 1),
    maxParagraphChars: boundedLimit(raw.maxParagraphChars, FETCH.maxParagraphChars, 1),
    minParagraphChars: boundedLimit(raw.minParagraphChars, FETCH.minParagraphChars, 0),
    cacheTtlMs: boundedLimit(raw.cacheTtlMs, FETCH.cacheTtlMs, 0),
  };
  // 同一 URL 的正文缓存（LRU，最多 200 条）：只缓存读成功的页，失败的下次还要能重试。
  // 放在唯一出口里，编排层就不用自己再存一份 HTML。
  const cache = new Map();
  const cacheLimit = 200;
  // at 只记真实抓取时间：命中只挪 LRU 位置，不刷新 TTL，否则陈旧正文会被一直续期
  const cacheStore = (key, result) => {
    cache.delete(key);
    cache.set(key, { at: now(), result });
    while (cache.size > cacheLimit) cache.delete(cache.keys().next().value);
  };
  const cacheTouch = (key, entry) => {
    cache.delete(key);
    cache.set(key, entry);
  };

  async function read(rawUrl, options = {}) {
    const callerSignal = options?.signal ?? null;
    const started = now();
    const elapsed = () => Math.max(0, now() - started);
    const fail = (reason, extra = {}) => ({
      ok: false, reason, url: typeof rawUrl === "string" ? rawUrl : String(rawUrl ?? ""),
      final_url: null, bytes: 0, paragraphs: [], published_at: null, fetched_at: now(), elapsed_ms: elapsed(), from_cache: false, ...extra,
    });

    let url;
    try {
      url = new URL(String(rawUrl));
    } catch {
      return fail("blocked");
    }
    const finalUrl = () => url.href;
    const cacheKey = url.href;
    const hit = cache.get(cacheKey);
    if (hit && now() - hit.at >= 0 && now() - hit.at < limits.cacheTtlMs) {
      cacheTouch(cacheKey, hit); // 命中挪到最新（LRU），但不延长正文的有效期
      return { ...hit.result, from_cache: true, elapsed_ms: elapsed() };
    }
    const signal = callerSignal
      ? AbortSignal.any([AbortSignal.timeout(limits.timeoutMs), callerSignal])
      : AbortSignal.timeout(limits.timeoutMs);

    for (let hop = 0; hop <= limits.maxRedirects; hop += 1) {
      if (!/^https?:$/.test(url.protocol) || url.username || url.password || (url.port && !["80", "443"].includes(url.port))) {
        return fail("blocked", { final_url: finalUrl() });
      }
      const host = url.hostname.replace(/^\[|\]$/g, "");
      if (PLATFORM_HOST.test(host)) return fail("blocked", { final_url: finalUrl() });
      let addresses;
      try {
        addresses = await raceLookup(resolve, host, signal);
      } catch (error) {
        return fail(signal.aborted || error?.name === "TimeoutError" ? "timeout" : "unreachable", { final_url: finalUrl() });
      }
      // 默认只放行全部公网地址；Fake-IP 专用通道要求全为 Fake-IP 且本机有同族虚拟网卡
      const pinned = pinnedResolvedAddress(addresses, { networkInterfacesImpl });
      if (!pinned) {
        return fail("blocked", { final_url: finalUrl() });
      }
      let response;
      try {
        response = fetchImpl
          ? await fetchImpl(url.href, { method: "GET", redirect: "manual", headers: { ...PAGE_HEADERS }, signal })
          : await requestPinned(url, pinned, signal);
      } catch (error) {
        return fail(signal.aborted || error?.name === "TimeoutError" ? "timeout" : "unreachable", { final_url: finalUrl() });
      }

      const status = Number(response?.status ?? 0);
      if (REDIRECT_STATUS.includes(status)) {
        discardBody(response);
        const location = response?.headers?.get?.("location");
        if (!location) return fail("unreachable", { final_url: finalUrl() });
        if (hop === limits.maxRedirects) return fail("redirect_limit", { final_url: finalUrl() });
        try {
          url = new URL(String(location), url);
        } catch {
          return fail("unreachable", { final_url: finalUrl() });
        }
        continue; // 下一跳从协议/端口/DNS/地址校验重新走一遍
      }
      if (RESTRICTED_STATUS.includes(status)) {
        discardBody(response);
        return fail("restricted", { final_url: finalUrl() });
      }
      if (status < 200 || status > 299) {
        discardBody(response);
        return fail("unreachable", { final_url: finalUrl() });
      }
      const contentType = String(response?.headers?.get?.("content-type") ?? "").toLowerCase();
      if (!/^text\/html|^application\/xhtml\+xml/.test(contentType)) {
        discardBody(response);
        return fail("not_html", { final_url: finalUrl() });
      }
      const body = response?.body ?? null;
      if (!body) return fail("empty", { final_url: finalUrl() });
      let payload;
      try {
        payload = await readBodyCapped(body, limits.maxBodyBytes);
      } catch (error) {
        return fail(signal.aborted || error?.name === "TimeoutError" ? "timeout" : "unreachable", { final_url: finalUrl() });
      }
      if (payload.tooLarge) return fail("too_large", { final_url: finalUrl(), bytes: payload.bytes });
      const html = decodeBody(payload.buffer, contentType);
      const paragraphs = htmlToParagraphs(html, {
        maxParagraphs: limits.maxParagraphs,
        maxParagraphChars: limits.maxParagraphChars,
        minParagraphChars: limits.minParagraphChars,
      });
      if (!paragraphs.length) return fail("empty", { final_url: finalUrl(), bytes: payload.bytes });
      const result = {
        ok: true, reason: null,
        url: typeof rawUrl === "string" ? rawUrl : String(rawUrl ?? ""),
        final_url: finalUrl(), bytes: payload.bytes, paragraphs,
        published_at: readPublishedAt(html), fetched_at: now(), elapsed_ms: elapsed(), from_cache: false,
      };
      cacheStore(cacheKey, result);
      return result;
    }
    return fail("redirect_limit", { final_url: finalUrl() });
  }

  return { read, limits: { ...limits } };
}

function boundedLimit(value, fallback, min) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  const floored = Math.floor(n);
  return floored >= min ? floored : fallback;
}

// DNS 与总期限赛跑：解析卡住也算 timeout，不让一次读取无限等
function raceLookup(resolve, host, signal) {
  return Promise.race([
    Promise.resolve().then(() => resolve(host, { all: true })),
    new Promise((_, reject) => {
      if (signal.aborted) reject(Object.assign(new Error("timeout"), { name: "TimeoutError" }));
      else signal.addEventListener("abort", () => reject(Object.assign(new Error("timeout"), { name: "TimeoutError" })), { once: true });
    }),
  ]);
}

// 有界读取：超过上限立刻停并让出连接，不做"先读满再判断"
async function readBodyCapped(body, maxBodyBytes) {
  if (typeof body === "string") {
    const buffer = Buffer.from(body, "utf8");
    return buffer.length > maxBodyBytes ? { tooLarge: true, bytes: buffer.length, buffer: null } : { tooLarge: false, bytes: buffer.length, buffer };
  }
  if (typeof body?.[Symbol.asyncIterator] !== "function") return { tooLarge: false, bytes: 0, buffer: Buffer.alloc(0) };
  const iterator = body[Symbol.asyncIterator]();
  const chunks = [];
  let bytes = 0;
  try {
    for (;;) {
      const step = await iterator.next();
      if (step.done) break;
      const chunk = Buffer.isBuffer(step.value) ? step.value : Buffer.from(step.value);
      bytes += chunk.length;
      if (bytes > maxBodyBytes) return { tooLarge: true, bytes, buffer: null };
      chunks.push(chunk);
    }
  } finally {
    try {
      await iterator.return?.();
    } catch {
      // 中断读取时的清理失败不影响结论
    }
  }
  return { tooLarge: false, bytes, buffer: Buffer.concat(chunks) };
}

function discardBody(response) {
  try {
    response?.body?.cancel?.();
  } catch {
    // 放弃连接失败就算了，结论已经定了
  }
}

// 文本编码按 Content-Type 的 charset 走；解不了就退回 UTF-8（不引入 iconv 之类的依赖）
function decodeBody(buffer, contentType) {
  const charset = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1]?.toLowerCase() ?? "";
  if (charset && charset !== "utf-8" && charset !== "utf8") {
    try {
      return new TextDecoder(charset).decode(buffer);
    } catch {
      // 未知编码：按 UTF-8 尽力而为
    }
  }
  return new TextDecoder("utf-8").decode(buffer);
}

// 文章日期只从页面自己声明的地方取：meta（article:published_time / og:published_time 等）与 <time datetime>。
// 正文里的任意日期不采信——那是内容里提到的日期，不是这篇的发布日期。取不到就是 null，不猜。
function readPublishedAt(html) {
  if (typeof html !== "string" || !html) return null;
  const head = html.slice(0, 200000);
  const metas = new Map();
  const metaRe = /<meta\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
  for (let match = metaRe.exec(head); match; match = metaRe.exec(head)) {
    const attrs = attributesOf(match[1]);
    const key = String(attrs.get("property") ?? attrs.get("name") ?? attrs.get("itemprop") ?? "").trim().toLowerCase();
    const content = String(attrs.get("content") ?? "").trim();
    if (key && content && !metas.has(key)) metas.set(key, content);
  }
  for (const key of ["article:published_time", "og:published_time", "article.published_time", "pubdate", "publishdate", "publish_date", "date"]) {
    const value = strictDate(metas.get(key));
    if (value) return value;
  }
  const timeRe = /<time\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
  for (let match = timeRe.exec(head); match; match = timeRe.exec(head)) {
    const value = strictDate(attributesOf(match[1]).get("datetime"));
    if (value) return value;
  }
  return null;
}

function attributesOf(source) {
  const attrs = new Map();
  const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
  for (let match = attrRe.exec(String(source ?? "")); match; match = attrRe.exec(String(source ?? ""))) {
    attrs.set(match[1].toLowerCase(), match[2] ?? match[3] ?? match[4] ?? "");
  }
  return attrs;
}

// 只接受明确写成日期的字符串（不经过 Date 解析，结果与本机时区无关）
function strictDate(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  const match = text.match(/^(\d{4})\s*[-/年]\s*(\d{1,2})\s*[-/月]\s*(\d{1,2})/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1990 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return match[1] + "-" + String(month).padStart(2, "0") + "-" + String(day).padStart(2, "0");
}

function requestPinned(url, address, signal) {
  return new Promise((resolvePromise, reject) => {
    const transport = url.protocol === "https:" ? httpsRequest : httpRequest;
    const req = transport(url, {
      method: "GET",
      signal,
      // 连接固定到已经校验过的地址，解析结果不再参与
      lookup: pinnedLookup(address),
      headers: PAGE_HEADERS,
    }, (res) => {
      resolvePromise({
        status: res.statusCode,
        headers: { get: (key) => res.headers[String(key).toLowerCase()] ?? null },
        body: res, // IncomingMessage 本身就是异步可迭代的字节流
      });
    });
    req.on("error", reject);
    req.end();
  });
}

function requestHead(url, address, signal) {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === "https:" ? httpsRequest : httpRequest;
    const req = transport(url, { method: "HEAD", signal,
      lookup: pinnedLookup(address),
      headers: { "user-agent": "AI-Watcher/0.1 (source-link-check)", accept: "text/html" },
    }, (res) => {
      const location = res.headers.location;
      res.destroy();
      resolve({ status: res.statusCode, headers: { get: (key) => key === "location" ? location : null } });
    });
    req.on("error", reject);
    req.end();
  });
}

// ---- 中转站脱敏反馈上报出口（仅允许发往已登录的中转站白名单端点）----
export function createRelayFeedbackSender(options = {}) {
  const resolveTarget = typeof options.resolveTarget === "function" ? options.resolveTarget : () => null;
  const fetchImpl = typeof options.fetchImpl === "function" ? options.fetchImpl : globalThis.fetch;
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 10000;

  function validateBaseUrl(raw) {
    const text = typeof raw === "string" ? raw.trim().replace(/\/+$/, "") : "";
    if (!text) return null;
    try {
      const parsed = new URL(text);
      const host = parsed.hostname.toLowerCase();
      const isLoopback = host === "127.0.0.1" || host === "::1" || host === "[::1]" || host === "localhost";
      if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && isLoopback)) return null;
      return parsed.origin + parsed.pathname.replace(/\/+$/, "");
    } catch {
      return null;
    }
  }

  function isAvailable() {
    try {
      const target = resolveTarget();
      return Boolean(target && validateBaseUrl(target.baseUrl) && typeof target.token === "string" && target.token.trim());
    } catch {
      return false;
    }
  }

  async function send(rawPayload = {}) {
    let target;
    try {
      target = resolveTarget();
    } catch {
      target = null;
    }
    const baseUrl = validateBaseUrl(target?.baseUrl);
    const token = typeof target?.token === "string" ? target.token.trim() : "";
    if (!baseUrl || !token) {
      return { ok: false, reason: "not_relay_mode", message: "当前未登录远程账号，仅在本机保存。" };
    }
    if (typeof fetchImpl !== "function") {
      return { ok: false, reason: "fetch_unavailable", message: "当前环境不支持远程上报，仅在本机保存。" };
    }
    // 严格白名单脱敏：绝不透传浏览记录、字幕、URL 追踪参数或用户目标。
    const rawBvid = typeof rawPayload.bvid === "string" ? rawPayload.bvid.trim() : "";
    const bvMatch = rawBvid.match(/BV[0-9A-Za-z]{10}/i);
    const body = {
      bvid: bvMatch ? "BV" + bvMatch[0].slice(2) : "",
      claim_text: typeof rawPayload.claim_text === "string" ? rawPayload.claim_text.trim().slice(0, 300) : "",
      claim_kind: typeof rawPayload.claim_kind === "string" ? rawPayload.claim_kind.trim().slice(0, 32) : "",
      assessment: typeof rawPayload.assessment === "string" ? rawPayload.assessment.trim().slice(0, 32) : "",
      assessment_label: typeof rawPayload.assessment_label === "string" ? rawPayload.assessment_label.trim().slice(0, 32) : "",
      feedback_kind: "wrong",
      note: typeof rawPayload.note === "string" ? rawPayload.note.trim().slice(0, 300) : "",
      app_version: typeof rawPayload.app_version === "string" ? rawPayload.app_version.trim().slice(0, 32) : "",
    };
    if (!body.claim_text) {
      return { ok: false, reason: "invalid_payload", message: "缺少断言内容。" };
    }
    try {
      const response = await fetchImpl(`${baseUrl}/v1/feedback/verify`, {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(body),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data?.ok !== true) {
        const code = data?.error?.code || `http_${response.status}`;
        const message = data?.error?.message || `远程提交失败（HTTP ${response.status}）`;
        return { ok: false, reason: code, message };
      }
      return { ok: true, id: data.id ?? null, created_at: data.created_at ?? null };
    } catch (error) {
      const timeout = error?.name === "TimeoutError";
      return {
        ok: false,
        reason: timeout ? "timeout" : "network_error",
        message: timeout ? "远程提交超时，仅在本机保存。" : "无法连接远程服务，仅在本机保存。",
      };
    }
  }

  return { isAvailable, send };
}
