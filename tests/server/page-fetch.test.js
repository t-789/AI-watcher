import test from "node:test";
import assert from "node:assert/strict";
import { createPageReader } from "../../src/server/search.js";
import { FETCH } from "../../src/core/constants.js";

const NOW = 1794729600000;
const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];

const ARTICLE = `<!doctype html>
<html><head>
  <meta property="article:published_time" content="2024-11-21T08:00:00+08:00">
  <script>window.__X__ = "脚本不该出现";</script>
</head><body>
  <nav class="site-nav">首页 新闻 体育 财经 娱乐 导航栏不该出现</nav>
  <article>
    <h1>2024年出生人口数据公布</h1>
    <p>国家统计局公布：2024年全年出生人口954万人，比上年增加52万人。</p>
    <div class="comment-list"><div class="comment">评论区第一条不该出现</div></div>
  </article>
</body></html>`;

// 假响应：body 是异步可迭代的字节流，并记录被拉取了几块、是否被提前中断（用来验证"不要先读满再判断"）
function fakePage({ status = 200, html = "", location = null, contentType = "text/html; charset=utf-8", chunkSize = 16 * 1024 } = {}) {
  const bytes = Buffer.from(html, "utf8");
  const state = { pulls: 0, cancelled: false };
  const headers = { "content-type": contentType };
  if (location) headers.location = location;
  const body = {
    [Symbol.asyncIterator]() {
      let offset = 0;
      let finished = false;
      return {
        async next() {
          if (offset >= bytes.length) {
            finished = true;
            return { done: true, value: undefined };
          }
          state.pulls += 1;
          const chunk = bytes.subarray(offset, offset + chunkSize);
          offset += chunkSize;
          return { done: false, value: chunk };
        },
        async return() {
          if (!finished) state.cancelled = true;
          return { done: true, value: undefined };
        },
      };
    },
    cancel: async () => {
      state.cancelled = true;
    },
  };
  return { state, response: { status, headers: { get: (key) => headers[String(key).toLowerCase()] ?? null }, body } };
}

const CONTRACT_KEYS = ["bytes", "elapsed_ms", "fetched_at", "final_url", "from_cache", "ok", "paragraphs", "published_at", "reason", "url"];

test("读取公开 HTML：抽正文、取 meta 日期、记字节与耗时，且匿名请求", async () => {
  const calls = [];
  const { response } = fakePage({ html: ARTICLE });
  const reader = createPageReader({
    lookupImpl: publicLookup, now: () => NOW, limits: { timeoutMs: 200 },
    fetchImpl: async (url, init) => { calls.push({ url, init }); return response; },
  });
  const out = await reader.read("https://example.org/a?id=1");
  assert.deepEqual(Object.keys(out).sort(), CONTRACT_KEYS, "读取结果字段必须与 §2.4 一致");
  assert.equal(out.ok, true);
  assert.equal(out.reason, null);
  assert.equal(out.url, "https://example.org/a?id=1");
  assert.equal(out.final_url, "https://example.org/a?id=1");
  assert.equal(out.bytes, Buffer.byteLength(ARTICLE));
  assert.equal(out.published_at, "2024-11-21");
  assert.equal(out.fetched_at, NOW);
  assert.equal(out.elapsed_ms, 0);
  assert.equal(out.from_cache, false, "首次读取不是缓存命中");
  assert.deepEqual(out.paragraphs.map((p) => p.text), [
    "2024年出生人口数据公布",
    "国家统计局公布：2024年全年出生人口954万人，比上年增加52万人。",
  ]);
  const sent = calls[0].init;
  assert.equal(calls.length, 1);
  assert.equal(sent.method, "GET");
  assert.equal(sent.redirect, "manual");
  assert.match(sent.headers["user-agent"], /AI-Watcher/);
  assert.equal(sent.headers.cookie, undefined, "不带 cookie");
  assert.equal(sent.headers.authorization, undefined, "不带认证");
});

test("同一 URL 的正文在缓存有效期内复用：不新增请求、命中记 from_cache，过期后重新读", async () => {
  let fetches = 0;
  let clock = NOW;
  const reader = createPageReader({
    lookupImpl: publicLookup, now: () => clock, limits: { timeoutMs: 200 },
    fetchImpl: async () => { fetches += 1; return fakePage({ html: ARTICLE }).response; },
  });
  const first = await reader.read("https://example.org/a?x=1");
  assert.equal(first.from_cache, false);
  const second = await reader.read("https://example.org/a?x=1");
  assert.equal(second.from_cache, true);
  assert.equal(fetches, 1, "命中缓存不再发请求");
  assert.deepEqual(second.paragraphs, first.paragraphs);
  assert.equal(second.published_at, first.published_at);
  assert.equal(second.fetched_at, first.fetched_at, "fetched_at 记的仍是真的抓取时间");
  assert.equal(second.bytes, first.bytes);
  clock += FETCH.cacheTtlMs - 1;
  assert.equal((await reader.read("https://example.org/a?x=1")).from_cache, true, "TTL 内继续复用");
  clock += 1;
  const expired = await reader.read("https://example.org/a?x=1");
  assert.equal(expired.from_cache, false, "过了 TTL 重新读");
  assert.equal(fetches, 2);
  assert.equal(createPageReader({}).limits.cacheTtlMs, FETCH.cacheTtlMs, "TTL 缺省取 FETCH.cacheTtlMs");

  let attempts = 0;
  const brokenReader = createPageReader({
    lookupImpl: publicLookup, now: () => NOW, limits: { timeoutMs: 200 },
    fetchImpl: async () => { attempts += 1; throw Object.assign(new Error("x"), { code: "ECONNREFUSED" }); },
  });
  await brokenReader.read("https://example.org/a");
  await brokenReader.read("https://example.org/a");
  assert.equal(attempts, 2, "读失败的页不缓存，下次还要能重试");
});

test("正文缓存是 200 条 LRU：命中会刷新位置，超限挤掉最久未用的那条", async () => {
  let fetches = 0;
  const reader = createPageReader({
    lookupImpl: publicLookup, now: () => NOW, limits: { timeoutMs: 200 },
    fetchImpl: async () => { fetches += 1; return fakePage({ html: ARTICLE }).response; },
  });
  for (let i = 0; i < 200; i += 1) await reader.read("https://example.org/p" + i);
  assert.equal(fetches, 200);
  assert.equal((await reader.read("https://example.org/p0")).from_cache, true, "p0 命中并挪到最新");
  await reader.read("https://example.org/p200");
  assert.equal((await reader.read("https://example.org/p1")).from_cache, false, "p1 是最久未用的，被挤掉");
  assert.equal((await reader.read("https://example.org/p0")).from_cache, true, "刚命中过的 p0 留下");
  assert.equal(fetches, 202);
});

test("发布日期只认页面自己声明的 meta 与 <time datetime>，取不到就是 null", async () => {
  const read = async (head) => {
    const { response } = fakePage({ html: "<html><head>" + head + "</head><body><p>正文段落足够长，可以抽出来。</p></body></html>" });
    const reader = createPageReader({ lookupImpl: publicLookup, now: () => NOW, limits: { timeoutMs: 200 }, fetchImpl: async () => response });
    return (await reader.read("https://example.org/a")).published_at;
  };
  assert.equal(await read('<meta property="og:published_time" content="2023-05-06">'), "2023-05-06");
  assert.equal(await read('<time datetime="2022-12-01T10:00:00Z">12月1日</time>'), "2022-12-01");
  assert.equal(await read('<meta property="article:published_time" content="昨天下午">'), null, "看不懂的日期不猜");
  assert.equal(await read('<meta name="description" content="正文里提到 2024 年 3 月 2 日的一次会议">'), null, "内容里提到的日期不是发布日期");
  assert.equal(await read(""), null);
});

test("内网地址、非 HTTP(S) 目标、非 80/443 端口、含账号密码一律 blocked，且不发请求", async () => {
  const lookups = [];
  let fetches = 0;
  const reader = createPageReader({
    now: () => NOW, limits: { timeoutMs: 200 },
    lookupImpl: async (host) => { lookups.push(host); return [{ address: "10.0.0.8", family: 4 }]; },
    fetchImpl: async () => { fetches += 1; return fakePage({ html: ARTICLE }).response; },
  });
  for (const url of ["file:///private/tmp/page.html", "ftp://example.org/a", "https://user:pw@example.org/a", "https://example.org:8080/a", "example.org/a"]) {
    assert.equal((await reader.read(url)).reason, "blocked", url);
  }
  assert.deepEqual(lookups, [], "目标形状不合法时连 DNS 都不查");
  const out = await reader.read("https://example.org/a");
  assert.equal(out.reason, "blocked", "解析到私网地址整页放弃");
  assert.deepEqual(lookups, ["example.org"]);
  assert.equal(fetches, 0, "一个字节都没请求");
});

test("跳转到内网要在新地址上重新校验；跳转链路正常时读最后一跳的正文", async () => {
  let fetches = 0;
  const toInternal = createPageReader({
    now: () => NOW, limits: { timeoutMs: 200 },
    lookupImpl: async (host) => [{ address: host === "example.org" ? "93.184.216.34" : "10.0.0.8", family: 4 }],
    fetchImpl: async () => { fetches += 1; return fakePage({ status: 302, location: "http://localhost/private" }).response; },
  });
  const blocked = await toInternal.read("https://example.org/a");
  assert.equal(blocked.reason, "blocked");
  assert.equal(fetches, 1, "只发了第一跳，内网目标不请求");

  const hops = [];
  const chain = createPageReader({
    now: () => NOW, limits: { timeoutMs: 200 },
    lookupImpl: publicLookup,
    fetchImpl: async (url) => {
      hops.push(url);
      if (hops.length === 1) return fakePage({ status: 301, location: "/b" }).response;
      if (hops.length === 2) return fakePage({ status: 303, location: "https://cdn.example.org/c" }).response;
      return fakePage({ html: ARTICLE }).response;
    },
  });
  const out = await chain.read("https://example.org/a");
  assert.equal(out.ok, true);
  assert.equal(out.final_url, "https://cdn.example.org/c");
  assert.deepEqual(hops, ["https://example.org/a", "https://example.org/b", "https://cdn.example.org/c"]);
});

test("跳转次数上限生效，且 limits 只能把上限调小", async () => {
  let fetches = 0;
  const reader = createPageReader({
    now: () => NOW, limits: { timeoutMs: 200, maxRedirects: 2 },
    lookupImpl: publicLookup,
    fetchImpl: async () => { fetches += 1; return fakePage({ status: 302, location: "/loop" }).response; },
  });
  const out = await reader.read("https://example.org/loop");
  assert.equal(out.reason, "redirect_limit");
  assert.equal(fetches, 3, "首跳 + 两次跳转");
  assert.equal(createPageReader({ limits: { maxRedirects: 9 } }).limits.maxRedirects, 3, "硬上限 3");
});

test("响应体超限立刻中断读取记 too_large，不先读满", async () => {
  const big = "<html><body><p>" + "超限正文".repeat(40000) + "</p></body></html>";
  const { state, response } = fakePage({ html: big, chunkSize: 16 * 1024 });
  const reader = createPageReader({ lookupImpl: publicLookup, now: () => NOW, limits: { timeoutMs: 200, maxBodyBytes: 64 * 1024 }, fetchImpl: async () => response });
  const out = await reader.read("https://example.org/big");
  assert.equal(out.ok, false);
  assert.equal(out.reason, "too_large");
  assert.ok(out.bytes > 64 * 1024, "记下已经读到的字节：" + out.bytes);
  assert.deepEqual(out.paragraphs, []);
  const totalChunks = Math.ceil(Buffer.byteLength(big) / (16 * 1024));
  assert.ok(state.pulls <= 6, "超限那一块就停：" + state.pulls + "/" + totalChunks);
  assert.equal(state.cancelled, true, "连接要被释放");
});

test("Content-Type 非 HTML 记 not_html 且不读正文；拒绝访问记 restricted", async () => {
  const json = fakePage({ html: '{"content":"不是网页"}', contentType: "application/json" });
  const jsonReader = createPageReader({ lookupImpl: publicLookup, now: () => NOW, limits: { timeoutMs: 200 }, fetchImpl: async () => json.response });
  const out = await jsonReader.read("https://example.org/data.json");
  assert.equal(out.reason, "not_html");
  assert.equal(json.state.pulls, 0, "非 HTML 不读正文");

  for (const status of [401, 403, 407, 429, 451]) {
    const page = fakePage({ status, html: "<p>拒绝访问的说明文字，足够长。</p>" });
    const reader = createPageReader({ lookupImpl: publicLookup, now: () => NOW, limits: { timeoutMs: 200 }, fetchImpl: async () => page.response });
    assert.equal((await reader.read("https://example.org/a")).reason, "restricted", String(status));
  }
  const notFound = fakePage({ status: 404, html: "<p>页面不存在，正文也没什么用。</p>" });
  const missReader = createPageReader({ lookupImpl: publicLookup, now: () => NOW, limits: { timeoutMs: 200 }, fetchImpl: async () => notFound.response });
  assert.equal((await missReader.read("https://example.org/a")).reason, "unreachable");
});

test("超时与不可达分别记 timeout / unreachable；动态空页记 empty", async () => {
  const timeoutReader = createPageReader({
    lookupImpl: publicLookup, now: () => NOW, limits: { timeoutMs: 200 },
    fetchImpl: async () => { throw Object.assign(new Error("timeout"), { name: "TimeoutError" }); },
  });
  assert.equal((await timeoutReader.read("https://example.org/a")).reason, "timeout");

  const brokenReader = createPageReader({
    lookupImpl: publicLookup, now: () => NOW, limits: { timeoutMs: 200 },
    fetchImpl: async () => { throw Object.assign(new Error("connect ECONNREFUSED"), { code: "ECONNREFUSED" }); },
  });
  const broken = await brokenReader.read("https://example.org/a");
  assert.equal(broken.reason, "unreachable");
  assert.deepEqual(Object.keys(broken).sort(), CONTRACT_KEYS, "失败结果字段也要齐");

  const dnsReader = createPageReader({
    lookupImpl: async () => { throw new Error("ENOTFOUND"); }, now: () => NOW, limits: { timeoutMs: 200 },
    fetchImpl: async () => fakePage({ html: ARTICLE }).response,
  });
  assert.equal((await dnsReader.read("https://nope.example.org/a")).reason, "unreachable");

  const emptyPage = fakePage({ html: "<html><body><nav>首页 新闻 财经 娱乐 体育</nav><script>var a = 1;</script></body></html>" });
  const emptyReader = createPageReader({ lookupImpl: publicLookup, now: () => NOW, limits: { timeoutMs: 200 }, fetchImpl: async () => emptyPage.response });
  assert.equal((await emptyReader.read("https://example.org/a")).reason, "empty");

  const noBody = { status: 200, headers: { get: (key) => (key === "content-type" ? "text/html" : null) }, body: null };
  const noBodyReader = createPageReader({ lookupImpl: publicLookup, now: () => NOW, limits: { timeoutMs: 200 }, fetchImpl: async () => noBody });
  assert.equal((await noBodyReader.read("https://example.org/a")).reason, "empty");
});
