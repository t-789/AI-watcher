import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createSearch, postProcess, relevance, cleanSnippet, registrableDomain } from "../../src/server/search.js";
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

test("博查的最小间隔是 1 秒（免费档 1 QPS）", async () => {
  const f = searxFetch((u, n) => ok({ webPages: { value: [{ name: "t q" + n, url: "https://a.com/" + n, snippet: "q" + n }] } }));
  const time = fakeTime();
  const s = createSearch({ provider: "bocha", fetchImpl: f, apiKey: "k", now: time.nowFn, sleep: time.sleep });
  await s.search("q1");
  await s.search("q2");
  assert.deepEqual(time.sleeps, [1000]);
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
