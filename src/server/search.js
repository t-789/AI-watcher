// 外部检索：唯一出口（与 ai.js 同样的约束：可注入 fetch、有超时、可降级、key 只读环境变量）。
// 实测教训（docs/IDEAS.md §3.1）：引擎会被验证码/限流、结果里有噪声、摘要里有样式代码。
// 所以这里要做：串行+最小间隔、缓存、每日额度、引擎熔断、确定性相关度过滤、摘要清洗。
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
    dailyBudget: options.dailyBudget ?? SEARCH.dailyBudget,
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

  async function fetchJson(url, init) {
    const response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(limits.timeoutMs) });
    if (!response.ok) throw new Error("upstream " + response.status);
    return response.json();
  }

  // 单次实际请求（已在串行队列里）。不重试：重试只会加重被封
  async function runLive(query) {
    if (usedToday() >= limits.dailyBudget) {
      counters.budget_blocked += 1;
      return { ok: false, reason: "budget_exhausted" };
    }
    let useEngines = null;
    if (provider === "searxng") {
      useEngines = activeEngines();
      if (!useEngines.length) return { ok: false, reason: "all_engines_suspended" };
    }
    await waitTurn();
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
        });
        raw = parseBocha(body);
      } else {
        const params = new URLSearchParams({ q: query, format: "json", language: "zh-CN" });
        // 永远显式传白名单：即使 SearXNG 那边的配置漂移（又开了 Google），也只会用我们允许的引擎
        params.set("engines", useEngines.join(","));
        raw = parseSearxng(await fetchJson(baseUrl + "/search?" + params, { method: "GET" }));
      }
    } catch (error) {
      counters.failures += 1;
      return { ok: false, reason: error?.name === "TimeoutError" ? "timeout" : "unreachable" };
    }
    return { ok: true, raw };
  }

  async function search(rawQuery) {
    const query = cleanQuery(rawQuery);
    const base = { provider, mode, query, results: [] };
    if (!query) return { ...base, ok: false, notes: { reason: "bad_query" } };
    if (mode === "disabled") return { ...base, ok: false, notes: { reason: disabledReason } };

    const key = sha1(provider + "|" + query);
    const hit = cache.get(key);
    if (hit && now() - hit.at < limits.cacheTtlMs) {
      counters.cache_hits += 1;
      return { ...base, ok: true, results: hit.results, notes: { from_cache: true, fetched_at: hit.at } };
    }
    if (inflight.has(key)) return inflight.get(key);

    const job = (async () => {
      const run = tail.then(() => runLive(query));
      tail = run.then(() => {}, () => {});
      const live = await run;
      if (!live.ok) return { ...base, ok: false, notes: { reason: live.reason, suspended: suspendedList() } };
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
        notes: { from_cache: false, fetched_at: now(), unresponsive_engines: unresponsive, dropped: processed.dropped, suspended: suspendedList() },
      };
    })().finally(() => inflight.delete(key));
    inflight.set(key, job);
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
      engines,
      ...counters,
      cached: cache.size,
    }),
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

// 字段按第三方文档写（webPages.value[]，可能外包一层 data）；没有真 key 验证过，见 docs/IDEAS.md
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
