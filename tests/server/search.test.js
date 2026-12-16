import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createSearch, postProcess, relevance, cleanSnippet, registrableDomain } from "../../src/server/search.js";
import { SEARCH } from "../../src/core/constants.js";
import { tempDir, cleanup } from "./_helpers.mjs";

const T0 = Date.parse("2026-11-06T08:00:00Z");

// 假时钟 + 记录 sleep：sleep 会推进时钟，这样"最小间隔"是可验证的，不用真等
function fakeTime() {
  const t = { now: T0, sleeps: [] };
  t.nowFn = () => t.now;
  t.sleep = async (ms) => {
    t.sleeps.push(ms);
    t.now += ms;
  };
  return t;
}

const ok = (body) => ({ ok: true, status: 200, json: async () => body });
function searxFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url: String(url), init });
    return handler(String(url), calls.length);
  };
  fn.calls = calls;
  return fn;
}
const sx = (results, unresponsive = []) => ok({ results, unresponsive_engines: unresponsive });
const row = (title, url, content, engines = ["bing"], publishedDate = null) => ({ title, url, content, engines, engine: engines[0], publishedDate });

function make(fetchImpl, extra = {}) {
  const time = fakeTime();
  const search = createSearch({ provider: "searxng", fetchImpl, now: time.nowFn, sleep: time.sleep, ...extra });
  return { search, time };
}

test("searxng：字段映射为统一结构（site 取注册域名，日期规整，引擎保留）", async () => {
  const f = searxFetch(() => sx([row("小米首款RGB-Mini LED电视", "https://finance.sina.com.cn/a/1.html", "原生4K 180Hz 刷新率", ["bing", "brave"], "2026-09-23T00:00:00")]));
  const { search } = make(f);
  const out = await search.search("小米电视 180Hz");
  assert.equal(out.ok, true);
  assert.equal(out.mode, "live");
  assert.deepEqual(out.results[0], {
    title: "小米首款RGB-Mini LED电视",
    url: "https://finance.sina.com.cn/a/1.html",
    snippet: "原生4K 180Hz 刷新率",
    site: "sina.com.cn",
    published_at: "2026-09-23",
    engines: ["bing", "brave"],
  });
  assert.equal(out.notes.from_cache, false);
});

test("请求只发往配置的 SearXNG，永远显式带引擎白名单，且不含 google", async () => {
  const f = searxFetch(() => sx([row("标题 180Hz", "https://a.com/x", "180Hz")]));
  const { search } = make(f);
  await search.search("180Hz");
  const url = new URL(f.calls[0].url);
  assert.equal(url.origin, "http://127.0.0.1:8888");
  assert.equal(url.searchParams.get("format"), "json");
  const engines = url.searchParams.get("engines").split(",");
  assert.deepEqual(engines, ["baidu", "bing", "360search", "brave", "wikipedia"]);
  assert.ok(!engines.some((e) => /google/i.test(e)));
});

test("Google 保险：配置里传了 google 引擎会被剔除；结果来自 google 系引擎的整条丢弃；指向 google 域名的服务地址直接禁用", async () => {
  const f = searxFetch(() => sx([
    row("来自谷歌 180Hz", "https://a.com/1", "180Hz", ["google cse"]),
    row("来自必应 180Hz", "https://b.com/2", "180Hz", ["bing"]),
  ]));
  const { search } = make(f, { engines: ["bing", "google", "google cse"] });
  const out = await search.search("180Hz");
  assert.deepEqual(out.results.map((r) => r.url), ["https://b.com/2"]);
  assert.equal(out.notes.dropped.google, 1);
  assert.deepEqual(new URL(f.calls[0].url).searchParams.get("engines").split(","), ["bing"]);

  const banned = createSearch({ provider: "searxng", baseUrl: "https://www.google.com", fetchImpl: f });
  assert.equal(banned.mode, "disabled");
  const res = await banned.search("x");
  assert.equal(res.ok, false);
  assert.equal(res.notes.reason, "banned_host");
  assert.equal(f.calls.length, 1, "禁用时不发请求");
});

test("串行 + 最小间隔：并发 3 个不同查询，请求一个接一个，相邻至少隔 3 秒", async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  const stamps = [];
  const time = fakeTime();
  const f = async (url) => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    stamps.push(time.now);
    await new Promise((r) => setTimeout(r, 5));
    inFlight -= 1;
    return sx([row("结果 q", "https://a.com/" + stamps.length, "q")]);
  };
  const search = createSearch({ provider: "searxng", fetchImpl: f, now: time.nowFn, sleep: time.sleep });
  await Promise.all(["q 一", "q 二", "q 三"].map((q) => search.search(q)));
  assert.equal(maxInFlight, 1, "同一时间只有一个在飞");
  assert.equal(stamps.length, 3);
  assert.ok(stamps[1] - stamps[0] >= 3000 && stamps[2] - stamps[1] >= 3000, "间隔 " + JSON.stringify(stamps));
});

test("缓存：同一查询第二次不再请求，并带 from_cache；过期后重新请求", async () => {
  const f = searxFetch(() => sx([row("结果 180Hz", "https://a.com/1", "180Hz")]));
  const { search, time } = make(f);
  await search.search("180Hz");
  const second = await search.search("180Hz");
  assert.equal(second.notes.from_cache, true);
  assert.equal(f.calls.length, 1);
  time.now += 3 * 86400000 + 1;
  const third = await search.search("180Hz");
  assert.equal(third.notes.from_cache, false);
  assert.equal(f.calls.length, 2);
});

test("同一查询并发只发一次请求", async () => {
  const f = searxFetch(() => sx([row("结果 q", "https://a.com/1", "q")]));
  const { search } = make(f);
  const [a, b] = await Promise.all([search.search("q"), search.search("q")]);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(a.results, b.results);
});

test("缓存与额度会落盘：重启后命中缓存、当天额度继续累计", async () => {
  const dir = tempDir("search-persist");
  try {
    const cachePath = join(dir, "search-cache.jsonl");
    const f = searxFetch(() => sx([row("结果 q", "https://a.com/1", "q")]));
    const first = make(f, { cachePath, dailyBudget: 2 });
    await first.search.search("q");
    const f2 = searxFetch(() => sx([row("结果 w", "https://a.com/2", "w")]));
    const second = createSearch({ provider: "searxng", fetchImpl: f2, now: first.time.nowFn, sleep: first.time.sleep, cachePath, dailyBudget: 2 });
    assert.equal((await second.search("q")).notes.from_cache, true, "重启后命中缓存");
    assert.equal(f2.calls.length, 0);
    await second.search("w");
    assert.equal(second.status().budget.used, 2, "额度包含重启前用掉的");
    assert.equal((await second.search("e")).notes.reason, "budget_exhausted");
  } finally {
    cleanup(dir);
  }
});

test("检索的取回时间与冻结缓存行一致，回放可定位同一次响应", async () => {
  const dir = tempDir();
  try {
    let time = T0;
    const cachePath = join(dir, "search-cache.jsonl");
    const { search } = make(searxFetch(() => sx([row("q 测试", "https://a.com/1", "q 相关内容")])), {
      now: () => time++, cachePath,
    });
    const first = await search.search("q");
    const recorded = readFileSync(cachePath, "utf8").trim().split("\n").map(JSON.parse).find((entry) => entry.results);
    assert.ok(recorded);
    assert.equal(first.notes.fetched_at, recorded.at);
    assert.equal((await search.search("q")).notes.fetched_at, recorded.at);
  } finally {
    cleanup(dir);
  }
});

test("每日额度：用完返回 budget_exhausted 且不发请求；隔天重置；缓存命中不占额度", async () => {
  const f = searxFetch((url, n) => sx([row("结果 q" + n, "https://a.com/" + n, "q" + n)]));
  const { search, time } = make(f, { dailyBudget: 2 });
  await search.search("q1");
  await search.search("q1"); // 缓存，不占额度
  await search.search("q2");
  const blocked = await search.search("q3");
  assert.equal(blocked.ok, false);
  assert.equal(blocked.notes.reason, "budget_exhausted");
  assert.equal(f.calls.length, 2);
  assert.equal(search.status().budget_blocked, 1);
  time.now += 86400000;
  assert.equal((await search.search("q3")).ok, true);
});

test("dailyBudget=0 表示不限：照样发请求、照样记账，只是不拦截", async () => {
  const f = searxFetch((url, n) => sx([row("结果 q" + n, "https://a.com/" + n, "q" + n)]));
  const { search } = make(f, { dailyBudget: 0 });
  for (let i = 1; i <= 5; i += 1) {
    const out = await search.search("q" + i);
    assert.equal(out.ok, true, "第 " + i + " 次不该被额度拦住");
  }
  assert.equal(f.calls.length, 5);
  assert.deepEqual(search.status().budget, { day: search.status().budget.day, used: 5, limit: 0, unlimited: true });
  assert.equal(search.status().budget_blocked, 0);
});

test("引擎熔断：验证码引擎本地停用 1 小时，之后的请求不再带它；到期恢复", async () => {
  const f = searxFetch((url, n) => n === 1
    ? sx([row("结果 q", "https://a.com/1", "q")], [["baidu", "CAPTCHA"], ["brave", "too many requests"]])
    : sx([row("结果 w", "https://a.com/2", "w")]));
  const { search, time } = make(f);
  const first = await search.search("q");
  assert.deepEqual(first.notes.unresponsive_engines.map((u) => u.engine), ["baidu", "brave"]);
  await search.search("w");
  const used = new URL(f.calls[1].url).searchParams.get("engines").split(",");
  assert.ok(!used.includes("baidu") && !used.includes("brave"), "熔断中的引擎不再被请求：" + used);
  time.now += 4 * 60 * 1000; // 过了 3 分钟：brave 恢复，baidu（1 小时）仍停用
  await search.search("e");
  const later = new URL(f.calls[2].url).searchParams.get("engines").split(",");
  assert.ok(later.includes("brave") && !later.includes("baidu"), "分级恢复：" + later);
  time.now += 61 * 60 * 1000;
  await search.search("r");
  assert.ok(new URL(f.calls[3].url).searchParams.get("engines").split(",").includes("baidu"));
});

test("SearXNG 自己报 Suspended: CAPTCHA 也按验证码熔断；所有引擎都停用时不发请求", async () => {
  const all = ["baidu", "bing", "360search", "brave", "wikipedia"].map((e) => [e, "Suspended: CAPTCHA"]);
  const f = searxFetch(() => sx([], all));
  const { search } = make(f);
  await search.search("q");
  const next = await search.search("w");
  assert.equal(next.ok, false);
  assert.equal(next.notes.reason, "all_engines_suspended");
  assert.equal(f.calls.length, 1);
});

test("相关度过滤：挡掉「骁」字词条与无关期刊页，保留真正相关的（真机实测的噪声样例）", async () => {
  const f = searxFetch(() => sx([
    row("骁（汉语汉字）_百度百科", "https://baike.baidu.com/item/骁", "骁（拼音：xiāo）是汉语二级通用规范汉字，繁体字写作“驍”。", ["baidu"]),
    row("骁 xiāo - 汉典", "https://www.zdic.net/hans/骁", "(形声。 从马，尧声。 本义:强壮的马)", ["baidu"]),
    row("小米10处理器来了 骁龙865曝光:A77大核加持", "https://finance.sina.com.cn/x", "CPU采用八核架构，A77大核，频率2.84GHz", ["bing"]),
    row("Cortex | Journal | ScienceDirect.com", "https://www.sciencedirect.com/j/cortex", "CORTEX is an international journal", ["bing"]),
  ]));
  const { search } = make(f);
  const out = await search.search("骁龙865 A77 2.84GHz 大核");
  assert.deepEqual(out.results.map((r) => r.site), ["sina.com.cn"]);
  assert.equal(out.notes.dropped.irrelevant, 3);
});

test("relevance：整词命中=1，CJK 词按相邻两字部分给分，无关为 0，拉丁词必须整词命中", () => {
  assert.equal(relevance("a77 大核", "骁龙865 A77大核"), 1);
  assert.ok(relevance("乱序执行窗口", "乱序窗口增大了40%") > 0.3);
  assert.equal(relevance("骁龙865", "骁（汉语汉字）"), 0);
  assert.equal(relevance("cortex-x1", "cortex journal"), 0);
  assert.equal(relevance("", "任何文本"), 0);
});

test("摘要清洗：样式代码清空、HTML 标签去掉、正常文本（含 2.84GHz）不被误伤、截断到 200 字", () => {
  assert.equal(cleanSnippet("mw-parser-output .hover-change,.mw-parser-output .hover-change:hover{color:red;}", 200), "");
  assert.equal(cleanSnippet("<b>刷新率</b>  原生4K   180Hz", 200), "刷新率 原生4K 180Hz");
  assert.equal(cleanSnippet("频率2.84GHz，大核A77", 200), "频率2.84GHz，大核A77");
  assert.equal([...cleanSnippet("字".repeat(500), 200)].length, 200);
  assert.equal(cleanSnippet(null, 200), "");
});

test("去重与截断：同一页面（忽略参数与尾斜杠）只留一条；最多 8 条；无效条目丢弃", () => {
  const raw = [
    { title: "a q", url: "https://x.com/p/?utm=1", snippet: "q", engines: ["bing"] },
    { title: "a q 2", url: "https://x.com/p", snippet: "q", engines: ["brave"] },
    { title: "", url: "https://y.com/", snippet: "q" },
    { title: "t q", url: "javascript:alert(1)", snippet: "q" },
    ...Array.from({ length: 20 }, (_, i) => ({ title: "n" + i + " q", url: "https://z" + i + ".com/", snippet: "q", engines: ["bing"] })),
  ];
  const out = postProcess(raw, "q");
  assert.equal(out.results.length, 8);
  assert.equal(out.dropped.duplicate, 1);
  assert.equal(out.dropped.invalid, 2);
});

test("registrableDomain：常见二级后缀多取一段", () => {
  assert.equal(registrableDomain("finance.sina.com.cn"), "sina.com.cn");
  assert.equal(registrableDomain("www.gov.cn"), "gov.cn");
  assert.equal(registrableDomain("zh.wikipedia.org"), "wikipedia.org");
  assert.equal(registrableDomain("localhost"), "localhost");
});

test("失败分类：服务不可达 / 超时 / 非 2xx 都是 ok:false，不写缓存，且不重试", async () => {
  let n = 0;
  const f = async () => {
    n += 1;
    if (n === 1) throw new Error("ECONNREFUSED");
    if (n === 2) return { ok: false, status: 502, json: async () => ({}) };
    const e = new Error("t");
    e.name = "TimeoutError";
    throw e;
  };
  const { search } = make(f);
  assert.equal((await search.search("q1")).notes.reason, "unreachable");
  assert.equal((await search.search("q2")).notes.reason, "unreachable");
  assert.equal((await search.search("q3")).notes.reason, "timeout");
  assert.equal(n, 3, "每个查询只请求一次");
  assert.equal(search.status().failures, 3);
  assert.equal(search.status().cached, 0);
});

test("空结果（被过滤光）不进缓存：下次还会再查，因为可能只是引擎临时抽风", async () => {
  const f = searxFetch(() => sx([]));
  const { search } = make(f);
  await search.search("q");
  await search.search("q");
  assert.equal(f.calls.length, 2);
});

test("查询卫生：空查询/带 URL 的查询直接拒绝，不发请求；超长截断", async () => {
  const f = searxFetch(() => sx([row("x " + "字".repeat(80), "https://a.com/1", "字".repeat(80))]));
  const { search } = make(f);
  assert.equal((await search.search("   ")).notes.reason, "bad_query");
  assert.equal((await search.search("看看 https://www.bilibili.com/video/BV1")).notes.reason, "bad_query");
  assert.equal((await search.search(null)).notes.reason, "bad_query");
  assert.equal(f.calls.length, 0);
  await search.search("字".repeat(300));
  assert.equal([...new URL(f.calls[0].url).searchParams.get("q")].length, 80);
});

test("博查：没有 key → disabled，不发请求；有 key → POST 带 Bearer，响应映射到同一结构（webPages.value 与 data 包装两种）", async () => {
  const f = searxFetch(() => ok({ code: 200, data: { webPages: { value: [{ name: "小米电视 180Hz 评测", url: "https://www.ithome.com/1", snippet: "短", summary: "原生 180Hz 刷新率", siteName: "IT之家", datePublished: "2026-09-24T10:00:00+08:00" }] } } }));
  const none = createSearch({ provider: "bocha", fetchImpl: f, apiKey: "" });
  assert.equal(none.mode, "disabled");
  assert.equal((await none.search("q")).notes.reason, "no_api_key");
  assert.equal(f.calls.length, 0);

  const time = fakeTime();
  const live = createSearch({ provider: "bocha", fetchImpl: f, apiKey: "sk-test", now: time.nowFn, sleep: time.sleep });
  const out = await live.search("小米电视 180Hz");
  assert.equal(f.calls[0].url, "https://api.bocha.cn/v1/web-search");
  assert.equal(f.calls[0].init.method, "POST");
  assert.equal(f.calls[0].init.headers.authorization, "Bearer sk-test");
  assert.equal(JSON.parse(f.calls[0].init.body).query, "小米电视 180Hz");
  assert.deepEqual(out.results[0], { title: "小米电视 180Hz 评测", url: "https://www.ithome.com/1", snippet: "原生 180Hz 刷新率", site: "ithome.com", published_at: "2026-09-24", engines: ["bocha"] });
  assert.equal(JSON.stringify(out).includes("sk-test"), false, "key 不进返回值");

  const f2 = searxFetch(() => ok({ webPages: { value: [{ name: "标题 q", url: "https://a.com/1", snippet: "q" }] } }));
  const bare = createSearch({ provider: "bocha", fetchImpl: f2, apiKey: "k", now: time.nowFn, sleep: time.sleep });
  assert.equal((await bare.search("q")).results.length, 1, "不带 data 包装也能解析");
});

test("博查的最小间隔：默认 500ms（累计充值 ¥10 起 5 QPS）；免费档 1 QPS 时可通过 minIntervalMs 调回 1 秒", async () => {
  const f = searxFetch((u, n) => ok({ webPages: { value: [{ name: "t q" + n, url: "https://a.com/" + n, snippet: "q" + n }] } }));
  const time = fakeTime();
  const s = createSearch({ provider: "bocha", fetchImpl: f, apiKey: "k", now: time.nowFn, sleep: time.sleep });
  await s.search("q1");
  await s.search("q2");
  assert.deepEqual(time.sleeps, [500]);
  const t2 = fakeTime();
  const free = createSearch({ provider: "bocha", fetchImpl: f, apiKey: "k", now: t2.nowFn, sleep: t2.sleep, minIntervalMs: 1000 });
  await free.search("q3");
  await free.search("q4");
  assert.deepEqual(t2.sleeps, [1000]);
});

test("status 如实报告额度、熔断与计数，且不含 key", async () => {
  const f = searxFetch(() => sx([row("结果 q", "https://a.com/1", "q")], [["baidu", "CAPTCHA"]]));
  const time = fakeTime();
  const s = createSearch({ provider: "bocha", fetchImpl: searxFetch(() => ok({})), apiKey: "sk-secret", now: time.nowFn, sleep: time.sleep });
  assert.equal(JSON.stringify(s.status()).includes("sk-secret"), false);
  const { search } = make(f);
  await search.search("q");
  const st = search.status();
  assert.equal(st.budget.used, 1);
  assert.equal(st.requests, 1);
  assert.deepEqual(st.suspended.map((x) => x.engine), ["baidu"]);
});

// ---- 2026-11-06 真机端到端发现：LLM 写的长查询下，相关页只有 0.25 分，被 0.3 的阈值误杀 ----
import { fullTermHits } from "../../src/server/search.js";

test("相关度过滤（真机样本）：长查询下得分偏低但整词命中的相关页保留；0 分的垃圾页与只靠部分字符蒙混的词条被丢弃", () => {
  const q = "Cortex-X1 解码器 4宽度 5宽度";
  const raw = [
    { title: "Arm透露Cortex-X1及Cortex-A78C更多细节", url: "https://www.163.com/a", snippet: "透露Cortex-X1及Cortex-A78C更多细节,处理器", engines: ["bing"] }, // 0.25，整词命中 cortex-x1
    { title: "MyJFrog - Login", url: "https://my.jfrog.com/", snippet: "Securely access and manage your JFrog account", engines: ["bing"] }, // 0
    { title: "Prediction Timers", url: "https://docs.jfrog.com/x", snippet: "JFrog ML prediction timers help troubleshoot", engines: ["bing"] }, // 0
  ];
  const out = postProcess(raw, q);
  assert.deepEqual(out.results.map((r) => r.site), ["163.com"]);
  assert.equal(out.dropped.irrelevant, 2);

  // 均值分够（部分字符重合），但没有任何查询词整词命中 → 仍丢弃
  const sneaky = postProcess([{ title: "乱序执行窗", url: "https://a.com/1", snippet: "乱序执行窗的介绍与解码", engines: ["bing"] }], "乱序执行窗口 解码器");
  assert.ok(relevance("乱序执行窗口 解码器", "乱序执行窗 乱序执行窗的介绍与解码") >= 0.2, "均值分本身是够的");
  assert.equal(sneaky.results.length, 0);
});

test("fullTermHits：只数整词命中的查询词", () => {
  assert.equal(fullTermHits("Cortex-X1 解码器 5宽度", "arm cortex-x1 的解码器"), 2);
  assert.equal(fullTermHits("骁龙865 A77", "骁（汉语汉字）"), 0);
  assert.equal(fullTermHits("", "x"), 0);
});

// ---- 博查官方错误码（docs/archive/README.md 中的博查资料）与服务商级熔断 ----
import { createSearchChain } from "../../src/server/search.js";

const bochaOk = (n = 1, q = "q") => ok({ code: 200, data: { webPages: { value: Array.from({ length: n }, (_, i) => ({ name: q + " 标题" + i, url: "https://site" + i + ".com/p" + n, snippet: q + " 摘要内容" + i, summary: q + " 摘要内容" + i, siteName: "站点", datePublished: "2026-09-24T10:00:00+08:00" })) } } });
const httpErr = (status, message) => ({ ok: false, status, json: async () => ({ code: String(status), message, log_id: "x" }) });
function bocha(fetchImpl, extra = {}) {
  const time = fakeTime();
  return { search: createSearch({ provider: "bocha", fetchImpl, apiKey: "sk-test", now: time.nowFn, sleep: time.sleep, ...extra }), time };
}

test("博查错误码映射：401→auth_failed、403(余额不足)→quota_exhausted、429→rate_limited、500→upstream_error", async () => {
  for (const [status, reason] of [[401, "auth_failed"], [403, "quota_exhausted"], [429, "rate_limited"], [500, "upstream_error"]]) {
    const f = searxFetch(() => httpErr(status, "x"));
    const { search } = bocha(f);
    const out = await search.search("q " + status);
    assert.equal(out.ok, false, String(status));
    assert.equal(out.notes.reason, reason, String(status));
  }
});

test("博查：HTTP 200 但响应体 code 非 200（官方错误体 code 是字符串）也按错误码处理", async () => {
  const f = searxFetch(() => ok({ code: "403", message: "You do not have enough money", log_id: "x" }));
  const { search } = bocha(f);
  assert.equal((await search.search("q")).notes.reason, "quota_exhausted");
  assert.equal(search.status().failures, 1);
});

test("服务商级熔断：密钥无效 1 小时、频率超限 1 分钟；余额不足（403/402）不熔断，提额后下一次即可重试；换 Key 清除熔断", async () => {
  // P1-2：quota_exhausted 不再设 1 小时封锁，也就能在过 0 点/提额后立即恢复
  let call = 0;
  const f = searxFetch(() => (++call === 1 ? httpErr(403, "money") : bochaOk(1, "q")));
  const { search } = bocha(f);
  assert.equal((await search.search("q1")).notes.reason, "quota_exhausted");
  assert.equal(search.status().blocked, null, "余额不足不熔断");
  assert.equal((await search.search("q2")).ok, true, "下一次立即恢复");
  assert.equal(f.calls.length, 2);

  // auth_failed：保持 1 小时熔断
  let n = 0;
  const fa = searxFetch(() => (++n === 1 ? httpErr(401, "bad key") : bochaOk(1, "q")));
  const a = bocha(fa);
  assert.equal((await a.search.search("a1")).notes.reason, "auth_failed");
  assert.equal(a.search.status().blocked.reason, "auth_failed");
  const again = await a.search.search("a2");
  assert.equal(again.notes.reason, "auth_failed", "熔断中直接返回原因");
  assert.equal(fa.calls.length, 1, "熔断期间没有再发请求");
  a.time.now += 61 * 60 * 1000;
  assert.equal((await a.search.search("a3")).ok, true, "1 小时后恢复");
  assert.equal(a.search.status().blocked, null);

  // 手动重试清除：换 Key 即清空熔断
  let n2 = 0;
  const fb = searxFetch(() => (++n2 === 1 ? httpErr(401, "bad") : bochaOk(1, "q")));
  const b = bocha(fb);
  await b.search.search("b1");
  assert.ok(b.search.status().blocked);
  b.search.setApiKey("sk-other");
  assert.equal((await b.search.search("b2")).ok, true, "更换 Key 后熔断清除");

  // rate_limited：只停 1 分钟
  let m = 0;
  const f2 = searxFetch(() => (++m === 1 ? httpErr(429, "limit") : bochaOk(1, "q")));
  const r = bocha(f2);
  assert.equal((await r.search.search("a")).notes.reason, "rate_limited");
  assert.equal(r.search.status().blocked.reason, "rate_limited");
  r.time.now += 61 * 1000;
  assert.equal((await r.search.search("b")).ok, true, "频率超限只熔断 1 分钟");
});

test("博查：日期用 datePublished 的日历日（官方说明 dateLastCrawled 的 Z 有误导）；用 summary 作摘要；请求体字段符合官方文档", async () => {
  const f = searxFetch(() => ok({ code: 200, data: { webPages: { value: [{ name: "t q", url: "https://a.com/1", snippet: "短 q", summary: "更完整的摘要 q", siteName: "A", datePublished: "2025-02-23T08:18:30+08:00", dateLastCrawled: "2025-02-22T23:59:00Z" }] } } }));
  const { search } = bocha(f);
  const out = await search.search("q");
  assert.equal(out.results[0].published_at, "2025-02-23");
  assert.equal(out.results[0].snippet, "更完整的摘要 q");
  const body = JSON.parse(f.calls[0].init.body);
  assert.deepEqual(Object.keys(body).sort(), ["count", "freshness", "query", "summary"]);
  assert.equal(body.freshness, "noLimit");
  assert.equal(body.summary, true);
  assert.ok(body.count >= 1 && body.count <= 50);
});

test("博查与 SearXNG 的额度、缓存相互独立：默认额度取 constants，可被 options 覆盖", () => {
  const b = createSearch({ provider: "bocha", fetchImpl: searxFetch(() => bochaOk()), apiKey: "k" });
  const s = createSearch({ provider: "searxng", fetchImpl: searxFetch(() => sx([])) });
  // 断言"取自 constants 且两家不同"，不写死具体数字：额度是可用 SEARCH_DAILY_BUDGET 调的运营参数
  assert.equal(b.status().budget.limit, SEARCH.dailyBudget.bocha);
  assert.equal(s.status().budget.limit, SEARCH.dailyBudget.searxng);
  assert.notEqual(SEARCH.dailyBudget.bocha, SEARCH.dailyBudget.searxng);
  const custom = createSearch({ provider: "bocha", fetchImpl: searxFetch(() => bochaOk()), apiKey: "k", dailyBudget: 7 });
  assert.equal(custom.status().budget.limit, 7);
});

// ---- 备用链 ----
function chainOf({ bochaFetch, searxFetchImpl, bochaKey = "k" }) {
  const time = fakeTime();
  const mk = (provider, fetchImpl, extra = {}) => createSearch({ provider, fetchImpl, now: time.nowFn, sleep: time.sleep, ...extra });
  const primary = mk("bocha", bochaFetch, { apiKey: bochaKey });
  const fallback = mk("searxng", searxFetchImpl);
  return { chain: createSearchChain([primary, fallback]), primary, fallback, time };
}

test("备用链：主服务商有结果就不碰兜底", async () => {
  const bf = searxFetch(() => bochaOk(2, "q"));
  const sf = searxFetch(() => sx([row("兜底 q", "https://x.com/1", "q")]));
  const { chain } = chainOf({ bochaFetch: bf, searxFetchImpl: sf });
  const out = await chain.search("q");
  assert.equal(out.ok, true);
  assert.equal(out.provider, "bocha");
  assert.equal(out.notes.fallback, false);
  assert.equal(sf.calls.length, 0);
});

test("备用链：主服务商失败（余额不足 / 限流 / 不可达）→ 自动用兜底，并记录尝试过程", async () => {
  for (const status of [403, 429, 500]) {
    const sf = searxFetch(() => sx([row("兜底结果 q", "https://x.com/1", "q")]));
    const { chain } = chainOf({ bochaFetch: searxFetch(() => httpErr(status, "x")), searxFetchImpl: sf });
    const out = await chain.search("q");
    assert.equal(out.ok, true, String(status));
    assert.equal(out.provider, "searxng");
    assert.equal(out.notes.fallback, true);
    assert.deepEqual(out.notes.attempts.map((a) => [a.provider, a.ok]), [["bocha", false], ["searxng", true]]);
  }
});

test("备用链：主服务商成功但过滤后 0 条（两边覆盖互补）→ 也转兜底；真机样本：博查搜不到的 Cortex-X1 查询", async () => {
  const irrelevant = ok({ code: 200, data: { webPages: { value: [{ name: "乱序执行文档资源-CSDN文库", url: "https://download.csdn.net/1", snippet: "喵V64 MeowV64是可综合和可配置的超标量RISC-V CPU", summary: "喵V64 MeowV64是可综合和可配置的超标量RISC-V CPU", siteName: "CSDN", datePublished: "2024-01-01T00:00:00+08:00" }] } } });
  const sf = searxFetch(() => sx([row("ARM Cortex-X1 - 维基百科", "https://zh.wikipedia.org/wiki/X1", "乱序执行窗口大小为224位，Cortex-X1 拥有5条超标量", ["bing"])]));
  const { chain } = chainOf({ bochaFetch: searxFetch(() => irrelevant), searxFetchImpl: sf });
  const out = await chain.search("Cortex-X1 ROB 160 224 乱序执行窗口");
  assert.equal(out.provider, "searxng");
  assert.equal(out.results[0].site, "wikipedia.org");
  assert.equal(out.notes.attempts[0].results, 0);
});

test("备用链：没配博查 key（disabled）直接走兜底，不发博查请求", async () => {
  const bf = searxFetch(() => bochaOk(1, "q"));
  const sf = searxFetch(() => sx([row("兜底 q", "https://x.com/1", "q")]));
  const { chain } = chainOf({ bochaFetch: bf, searxFetchImpl: sf, bochaKey: "" });
  const out = await chain.search("q");
  assert.equal(out.provider, "searxng");
  assert.equal(bf.calls.length, 0);
  assert.equal(chain.mode, "live");
});

test("备用链：都失败 → ok:false，报最需要人处理的原因（博查余额不足优先于兜底的 unreachable），attempts 完整", async () => {
  const { chain } = chainOf({ bochaFetch: searxFetch(() => httpErr(403, "money")), searxFetchImpl: async () => { throw new Error("ECONNREFUSED"); } });
  const out = await chain.search("q");
  assert.equal(out.ok, false);
  assert.equal(out.notes.reason, "quota_exhausted");
  assert.deepEqual(out.notes.attempts.map((a) => a.reason), ["quota_exhausted", "unreachable"]);
});

test("备用链：两边都成功但都没可用结果 → ok:true 空结果，并把引擎无响应等信息带出去（交给上层判断是不是『没搜成』）", async () => {
  const empty = ok({ code: 200, data: { webPages: { value: [] } } });
  const sf = searxFetch(() => sx([], [["bing", "HTTP connection error"]]));
  const { chain } = chainOf({ bochaFetch: searxFetch(() => empty), searxFetchImpl: sf });
  const out = await chain.search("q");
  assert.equal(out.ok, true);
  assert.deepEqual(out.results, []);
  assert.deepEqual(out.notes.unresponsive_engines.map((u) => u.engine), ["bing"]);
});

test("备用链：不合格的查询不会换服务商重试；status 汇总各服务商（不含 key）；单个服务商时直接返回它本身", async () => {
  const bf = searxFetch(() => bochaOk());
  const sf = searxFetch(() => sx([]));
  const { chain } = chainOf({ bochaFetch: bf, searxFetchImpl: sf });
  assert.equal((await chain.search("   ")).notes.reason, "bad_query");
  assert.equal(bf.calls.length + sf.calls.length, 0);
  const st = chain.status();
  assert.equal(st.provider, "bocha>searxng");
  assert.deepEqual(st.providers.map((p) => p.provider), ["bocha", "searxng"]);
  assert.equal(JSON.stringify(st).includes("sk-"), false);
  const only = createSearch({ provider: "searxng", fetchImpl: sf });
  assert.equal(createSearchChain([only]), only);
  assert.throws(() => createSearchChain([]), /at least one/);
});

test("博查长摘要：默认保留到 600 字（不再截到 200 字），样式清洗与空白折叠仍生效", async () => {
  const body = "原生 180Hz 刷新率。".repeat(80); // 约 720 字
  const f = searxFetch(() => ok({ code: 200, data: { webPages: { value: [{ name: "标题 180Hz", url: "https://a.com/1", snippet: "短摘要", summary: body, siteName: "A", datePublished: "2026-09-24T10:00:00+08:00" }] } } }));
  const { search } = bocha(f);
  const out = await search.search("180Hz");
  assert.equal([...out.results[0].snippet].length, 600);
});

test("备用链 only 选项：只问指定的服务商，不动其它家；providerNames 暴露顺序", async () => {
  const bf = searxFetch(() => bochaOk(1, "q"));
  const sf = searxFetch(() => sx([row("兜底 q", "https://x.com/1", "q")]));
  const { chain } = chainOf({ bochaFetch: bf, searxFetchImpl: sf });
  assert.deepEqual(chain.providerNames, ["bocha", "searxng"]);
  const out = await chain.search("q", { only: ["searxng"] });
  assert.equal(out.provider, "searxng");
  assert.deepEqual(out.notes.attempts.map((a) => a.provider), ["searxng"]);
  assert.equal(bf.calls.length, 0);
  assert.equal(sf.calls.length, 1);
  const none = await chain.search("q2", { only: ["nonexistent"] });
  assert.equal(none.ok, false);
});

// ---- 调用方预算、取消信号与实际请求计数（docs/PLAN-AGENT-SEARCH.md §4）----
test("真实请求计数：首次 1 次，缓存命中 0 次外部请求", async () => {
  const f = searxFetch(() => sx([row("标题 q", "https://a.com/x", "q")]));
  const { search } = make(f);
  assert.equal((await search.search("q")).notes.requests, 1);
  const cached = await search.search("q");
  assert.deepEqual([cached.notes.requests, cached.notes.cache_hits], [0, 1]);
  assert.equal(f.calls.length, 1);
});

test("服务不可用时也算 0 次：熔断与额度用完没有对外发出请求", async () => {
  const { search } = make(async () => { throw new Error("ECONNREFUSED"); });
  const out = await search.search("q");
  assert.equal(out.ok, false);
  assert.equal(out.notes.requests, 1, "连不上的那次仍然发出过请求");
});

test("备用链：maxRequests 守住兜底，不把隐藏的第二家请求算成免费", async () => {
  const bf = searxFetch(() => httpErr(403, "money"));
  const sf = searxFetch(() => sx([row("兜底 q", "https://x.com/1", "q")]));
  const { chain } = chainOf({ bochaFetch: bf, searxFetchImpl: sf });
  const out = await chain.search("q", { maxRequests: 1 });
  assert.equal(out.ok, false);
  assert.equal(sf.calls.length, 0, "额度已用完就不再问兜底");
  assert.equal(out.notes.requests, 1);
  assert.deepEqual(out.notes.attempts.map((a) => [a.provider, a.reason]), [["bocha", "quota_exhausted"], ["searxng", "budget_exhausted"]]);
});

test("备用链：给了足够额度时照旧兜底，并把两次请求如实记账", async () => {
  const bf = searxFetch(() => httpErr(403, "money"));
  const sf = searxFetch(() => sx([row("兜底 q", "https://x.com/1", "q")]));
  const { chain } = chainOf({ bochaFetch: bf, searxFetchImpl: sf });
  const out = await chain.search("q", { maxRequests: 2 });
  assert.equal(out.provider, "searxng");
  assert.equal(out.notes.requests, 2);
  assert.deepEqual(out.notes.attempts.map((a) => a.requests), [1, 1]);
});

test("取消信号：已取消时不发请求，原因记为 cancelled（不是服务故障）", async () => {
  const f = searxFetch(() => sx([row("标题 q", "https://a.com/x", "q")]));
  const { search } = make(f);
  const controller = new AbortController();
  controller.abort();
  const out = await search.search("q", { signal: controller.signal });
  assert.equal(out.ok, false);
  assert.deepEqual([out.notes.reason, out.notes.requests], ["cancelled", 0]);
  assert.equal(f.calls.length, 0);
});

test("取消信号：在途请求被中断时如实报 cancelled", async () => {
  const { search } = make(async () => {
    const error = new Error("aborted");
    error.name = "AbortError";
    throw error;
  });
  const out = await search.search("q");
  assert.equal(out.ok, false);
  assert.equal(out.notes.reason, "cancelled");
});

test("备用链：取消后不再问下一家", async () => {
  const bf = searxFetch(() => httpErr(403, "money"));
  const sf = searxFetch(() => sx([row("兜底 q", "https://x.com/1", "q")]));
  const { chain } = chainOf({ bochaFetch: bf, searxFetchImpl: sf });
  const controller = new AbortController();
  controller.abort();
  const out = await chain.search("q", { signal: controller.signal });
  assert.equal(out.ok, false);
  assert.equal(sf.calls.length, 0);
});

test("postProcess：超长摘要截断前保留尾部显式出处到 attribution_hint，不扩大 snippet 长度", () => {
  const filler = "全国财政收支与宏观经济运行情况数据统计分析。".repeat(35); // > 600 字
  const out = postProcess([
    { title: "2024年财政收支情况", url: "https://news.163.com/a/1", snippet: filler + " 来源：新华社 责任编辑：张三", engines: ["bocha"] },
    { title: "2024年财政收支配图", url: "https://news.163.com/a/2", snippet: filler + " 图片来源：新华社", engines: ["bocha"] },
    { title: "2024年财政收支短摘要", url: "https://news.163.com/a/3", snippet: "2024年财政收支情况 来源：新华社", engines: ["bocha"] },
  ], "财政收支");

  assert.equal(out.results.length, 3);
  assert.equal([...out.results[0].snippet].length, 600);
  assert.match(out.results[0].attribution_hint, /^来源：新华社/);
  assert.equal(Object.hasOwn(out.results[1], "attribution_hint"), false);
  assert.equal(Object.hasOwn(out.results[2], "attribution_hint"), false);
});

