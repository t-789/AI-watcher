// 外部检索：唯一出口（与 ai.js 同样的约束：可注入 fetch、有超时、可降级、key 只读环境变量）。
// 实测教训（docs/IDEAS.md §3.1）：引擎会被验证码/限流、结果里有噪声、摘要里有样式代码。
// 所以这里要做：串行+最小间隔、缓存、每日额度、引擎熔断、确定性相关度过滤、摘要清洗。
import { isIP } from "node:net";
import { lookup as dnsLookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { SEARCH } from "../core/constants.js";

const BOCHA_URL = "https://api.bocha.cn/v1/web-search";
// 组内约定：不用 Google 系。配置漂移（SearXNG 里又被打开了）时，这里是最后一道保险。
const BANNED_ENGINE = /^google/i;
const BANNED_BASE_HOST = /(^|\.)google\./i;
// 常见的二级公共后缀：registrable domain 要多取一段
const SECOND_LEVEL = new Set(["com.cn", "net.cn", "org.cn", "gov.cn", "edu.cn", "ac.cn", "com.hk", "com.tw", "co.uk", "co.jp"]);

export function createSearch(options = {}) {
  const provider = options.provider === "bocha" ? "bocha" : "searxng";
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const cachePath = options.cachePath ?? null;
  const baseUrl = String(options.baseUrl ?? "http://127.0.0.1:8888").replace(/\/+$/, "");
  const apiKey = String(options.apiKey ?? process.env.BOCHA_API_KEY ?? "").trim();
  const limits = {
    timeoutMs: options.timeoutMs ?? SEARCH.timeoutMs,
    minIntervalMs: options.minIntervalMs ?? SEARCH.minIntervalMs[provider],
    dailyBudget: options.dailyBudget ?? SEARCH.dailyBudget[provider],
    cacheTtlMs: options.cacheTtlMs ?? SEARCH.cacheTtlMs,
    maxResults: options.maxResults ?? SEARCH.maxResults,
    minRelevance: options.minRelevance ?? SEARCH.minRelevance,
    minFullTerms: options.minFullTerms ?? SEARCH.minFullTerms,
  };
  const engines = Array.isArray(options.engines) ? options.engines.filter((e) => !BANNED_ENGINE.test(e)) : SEARCH.engines;

  // 没配好就是 disabled：绝不假装核验过
  let mode = "live";
  let disabledReason = null;
  if (provider === "bocha" && !apiKey) {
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
  const cache = new Map(); // key -> { at, results }
  const usage = new Map(); // "YYYY-MM-DD" -> 次数
  loadState(cachePath, cache, usage);
  const suspended = new Map(); // engine -> 解除时间戳
  let blocked = null; // 服务商级熔断 { reason, until }：密钥无效/余额不足/频率超限后一段时间内不再请求
  const inflight = new Map(); // key -> Promise（同一查询并发只发一次）
  let tail = Promise.resolve(); // 串行队列
  let lastRequestAt = 0;

  const dayKey = () => new Date(now()).toISOString().slice(0, 10);
  const usedToday = () => usage.get(dayKey()) ?? 0;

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
    const wait = lastRequestAt + limits.minIntervalMs - now();
    if (wait > 0) await sleep(wait);
    lastRequestAt = now();
  }

  // 调用方给的取消信号与单请求超时同时生效：期限到了先取消在途请求，别等它自己超时。
  async function fetchJson(url, init, cancel) {
    const timeout = AbortSignal.timeout(limits.timeoutMs);
    const response = await fetchImpl(url, { ...init, signal: cancel ? AbortSignal.any([cancel, timeout]) : timeout });
    if (!response.ok) {
      const error = new Error("upstream " + response.status);
      error.status = response.status;
      throw error;
    }
    return response.json();
  }

  // 失败原因分类。博查官方错误码（docs/Bocha.md §七）：401 密钥无效 / 403 余额不足 / 429 频率超限 / 400、500 其它。
  // SearXNG 的非 2xx 一律算 unreachable（它没有这种语义）。
  function failureReason(error) {
    if (error?.name === "AbortError") return "cancelled"; // 调用方取消了（总期限到了），不是服务故障
    if (error?.name === "TimeoutError") return "timeout";
    if (provider !== "bocha") return "unreachable";
    const status = Number(error?.status ?? error?.code);
    if (status === 401) return "auth_failed";
    if (status === 403) return "quota_exhausted";
    if (status === 429) return "rate_limited";
    if (status >= 500 || status === 400) return "upstream_error";
    return "unreachable";
  }

  // 单次实际请求（已在串行队列里）。不重试：重试只会加重被封。
  // 返回值带 requests：本次调用真的发出了几个外部请求（熔断、额度、取消都是 0），供调用方计预算。
  async function runLive(query, cancel) {
    if (blocked && blocked.until > now()) return { ok: false, reason: blocked.reason, requests: 0 }; // 熔断中：不再请求
    if (usedToday() >= limits.dailyBudget) {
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
    if (cancel?.aborted) return { ok: false, reason: "cancelled", requests: 0 };
    counters.requests += 1;
    usage.set(dayKey(), usedToday() + 1);
    appendLine(cachePath, { u: dayKey() });
    let raw;
    try {
      if (provider === "bocha") {
        const body = await fetchJson(BOCHA_URL, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: "Bearer " + apiKey },
          body: JSON.stringify({ query, freshness: "noLimit", summary: true, count: limits.maxResults * 2 }),
        }, cancel);
        // 官方错误体：{code:"403",message:"..."}（code 是字符串），有时 HTTP 状态是 200
        if (body?.code !== undefined && Number(body.code) !== 200) {
          const error = new Error(String(body.message ?? body.msg ?? "upstream error"));
          error.status = Number(body.code);
          throw error;
        }
        raw = parseBocha(body);
      } else {
        const params = new URLSearchParams({ q: query, format: "json", language: "zh-CN" });
        // 永远显式传白名单：即使 SearXNG 那边的配置漂移（又开了 Google），也只会用我们允许的引擎
        params.set("engines", useEngines.join(","));
        raw = parseSearxng(await fetchJson(baseUrl + "/search?" + params, { method: "GET" }, cancel));
      }
    } catch (error) {
      counters.failures += 1;
      const reason = failureReason(error);
      const ms = SEARCH.providerBlockMs[reason];
      if (ms) blocked = { reason, until: now() + ms };
      return { ok: false, reason, requests: 1 }; // 失败的那次也真的发出去了，同样要计预算
    }
    return { ok: true, raw, requests: 1 };
  }

  // options.signal：调用方取消（总期限到了）；options.maxRequests 由备用链使用，单服务商不看。
  // notes.requests = 本次真正发出的外部请求数（缓存命中、熔断、额度用完都是 0），核验据此计预算。
  async function search(rawQuery, options = {}) {
    const cancel = options?.signal ?? null;
    const query = cleanQuery(rawQuery);
    const base = { provider, mode, query, results: [] };
    if (!query) return { ...base, ok: false, notes: { reason: "bad_query", requests: 0 } };
    if (mode === "disabled") return { ...base, ok: false, notes: { reason: disabledReason, requests: 0 } };

    const key = sha1(provider + "|" + query);
    const hit = cache.get(key);
    const maxCacheAge = Number.isFinite(options.maxCacheAgeMs) ? Math.max(0, Math.min(limits.cacheTtlMs, options.maxCacheAgeMs)) : limits.cacheTtlMs;
    if (hit && now() - hit.at >= 0 && now() - hit.at < maxCacheAge) {
      counters.cache_hits += 1;
      return { ...base, ok: true, results: hit.results, notes: { from_cache: true, fetched_at: hit.at, requests: 0, cache_hits: 1 } };
    }
    // 独占取消的消费者不加入核验的共享在途请求；持久检索缓存仍复用。
    const inflightKey = options.isolationKey ? key + "|" + options.isolationKey : key;
    if (inflight.has(inflightKey)) return inflight.get(inflightKey);

    const job = (async () => {
      const run = tail.then(() => runLive(query, cancel));
      tail = run.then(() => {}, () => {});
      const live = await run;
      if (!live.ok) return { ...base, ok: false, notes: { reason: live.reason, suspended: suspendedList(), requests: live.requests ?? 0 } };
      const unresponsive = noteUnresponsive(live.raw.unresponsive);
      const processed = postProcess(live.raw.results, query, limits);
      if (processed.results.length) {
        const at = now();
        cache.set(key, { at, results: processed.results });
        appendLine(cachePath, { k: key, at, results: processed.results });
      }
      return {
        ...base,
        ok: true,
        results: processed.results,
        notes: { from_cache: false, fetched_at: now(), unresponsive_engines: unresponsive, dropped: processed.dropped, suspended: suspendedList(), requests: live.requests ?? 1 },
      };
    })().finally(() => inflight.delete(inflightKey));
    inflight.set(inflightKey, job);
    return job;
  }

  return {
    provider,
    get mode() {
      return mode;
    },
    search,
    status: () => ({
      provider,
      mode,
      reason: disabledReason,
      budget: { day: dayKey(), used: usedToday(), limit: limits.dailyBudget },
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
      const out = await p.search(query, { signal: cancel, maxCacheAgeMs: options.maxCacheAgeMs, isolationKey: options.isolationKey });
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
    search,
    status: () => {
      const sts = list.map((p) => p.status());
      const live = sts.some((st) => st.mode === "live");
      return { provider: label, mode: live ? "live" : "disabled", reason: live ? null : sts[0]?.reason ?? null, budget: sts[0].budget, providers: sts };
    },
  };
}

// ---- 解析各家响应 → 统一结构 ----
function parseSearxng(body) {
  const results = [];
  for (const r of Array.isArray(body?.results) ? body.results : []) {
    const engineNames = Array.isArray(r.engines) && r.engines.length ? r.engines : [r.engine].filter(Boolean);
    results.push({ title: r.title, url: r.url, snippet: r.content, published_at: r.publishedDate ?? null, engines: engineNames });
  }
  return { results, unresponsive: body?.unresponsive_engines ?? [] };
}

// 官方文档 docs/Bocha.md：data.webPages.value[]，字段 name/url/snippet/summary/siteName/datePublished。
// 注意：dateLastCrawled 其实是发布时间且带误导性的 Z，必须用 datePublished（官方文档明说）。已用真 key 验证（2026-11-06）。
function parseBocha(body) {
  const list = body?.data?.webPages?.value ?? body?.webPages?.value ?? [];
  const results = [];
  for (const r of Array.isArray(list) ? list : []) {
    results.push({ title: r.name, url: r.url, snippet: r.summary || r.snippet, published_at: r.datePublished ?? null, engines: ["bocha"] });
  }
  return { results, unresponsive: [] };
}

// ---- 确定性后处理：Google 保险 → 去重 → 清洗 → 相关度过滤 → 截断 ----
export function postProcess(rawResults, query, limits = SEARCH) {
  const dropped = { google: 0, duplicate: 0, irrelevant: 0, invalid: 0 };
  const seen = new Set();
  const out = [];
  for (const r of Array.isArray(rawResults) ? rawResults : []) {
    const url = typeof r?.url === "string" ? r.url.trim() : "";
    const title = cleanText(r?.title, 120);
    const host = hostOf(url);
    if (!url || !host || !title) {
      dropped.invalid += 1;
      continue;
    }
    if ((r.engines ?? []).some((e) => BANNED_ENGINE.test(String(e)))) {
      dropped.google += 1;
      continue;
    }
    const urlKey = host + new URL(url).pathname.replace(/\/+$/, "");
    if (seen.has(urlKey)) {
      dropped.duplicate += 1;
      continue;
    }
    const snippet = cleanSnippet(r?.snippet, SEARCH.snippetMaxChars);
    const hay = title + " " + snippet;
    if (relevance(query, hay) < (limits.minRelevance ?? SEARCH.minRelevance) || fullTermHits(query, hay) < (limits.minFullTerms ?? SEARCH.minFullTerms)) {
      dropped.irrelevant += 1;
      continue;
    }
    seen.add(urlKey);
    out.push({
      title,
      url,
      snippet,
      site: registrableDomain(host),
      published_at: normaliseDate(r?.published_at),
      engines: Array.isArray(r.engines) ? r.engines : [],
    });
    if (out.length >= (limits.maxResults ?? SEARCH.maxResults)) break;
  }
  return { results: out, dropped };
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

export function registrableDomain(host) {
  const labels = String(host ?? "").toLowerCase().replace(/^www\./, "").split(".").filter(Boolean);
  if (labels.length <= 2) return labels.join(".");
  const lastTwo = labels.slice(-2).join(".");
  return SECOND_LEVEL.has(lastTwo) ? labels.slice(-3).join(".") : lastTwo;
}

function hostOf(url) {
  try {
    const u = new URL(url);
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

function cleanQuery(value) {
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
      else if (typeof rec?.k === "string" && Array.isArray(rec.results)) cache.set(rec.k, { at: rec.at, results: rec.results });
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

export function createSourceLinkChecker(options = {}) {
  const now = options.now ?? (() => Date.now());
  const resolve = options.lookupImpl ?? dnsLookup;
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
      const addresses = await Promise.race([
        resolve(host, { all: true }),
        new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("timeout")), { once: true })),
      ]);
      if (!addresses.length || addresses.some((a) => !isPublicAddress(a.address))) return { state: "blocked", http_status: null };
      const result = options.fetchImpl
        ? await options.fetchImpl(url.href, { method: "HEAD", redirect: "manual", signal })
        : await requestHead(url, addresses[0], signal);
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
    const today = new Date(now()).toISOString().slice(0, 10);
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

function requestHead(url, address, signal) {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === "https:" ? httpsRequest : httpRequest;
    const req = transport(url, { method: "HEAD", signal,
      lookup: (_hostname, lookupOptions, callback) => lookupOptions.all ? callback(null, [address]) : callback(null, address.address, address.family),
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
