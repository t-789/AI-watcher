import test from "node:test";
import assert from "node:assert/strict";
import { createSourceLinkChecker, isPublicAddress } from "../../src/server/search.js";
import { createStore } from "../../src/server/store.js";
import { createApp } from "../../src/server/app.js";
import { startServer, callHttp } from "./_helpers.mjs";

const publicLookup = async () => [{ address: "1.1.1.1", family: 4 }];
const response = (status, location) => ({ status, headers: { get: () => location } });

test("来源检查区分可访问、受限、不存在与未确认；仅发 HEAD，保留原始查询参数", async () => {
  for (const [status, state] of [[200, "reachable"], [403, "restricted"], [429, "restricted"], [404, "missing"], [410, "missing"], [405, "unconfirmed"], [500, "unconfirmed"]]) {
    const calls = [];
    const checker = createSourceLinkChecker({ lookupImpl: publicLookup, fetchImpl: async (url, init) => { calls.push({ url, init }); return response(status); } });
    const out = await checker.check("https://example.org/article?id=42");
    assert.equal(out.state, state);
    assert.equal(out.http_status, status);
    assert.equal(calls[0].url, "https://example.org/article?id=42");
    assert.equal(calls[0].init.method, "HEAD");
    assert.equal(calls[0].init.redirect, "manual");
    assert.equal(calls[0].init.headers, undefined);
  }
});

test("私网、回环、IPv6、本机重定向和含认证 URL 被阻止", async () => {
  for (const address of ["127.0.0.1", "10.2.3.4", "172.16.1.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "::1", "fe80::1", "::ffff:127.0.0.1", "2001:db8::1", "not-an-ip"]) assert.equal(isPublicAddress(address), false, address);
  assert.equal(isPublicAddress("2606:4700:4700::1111"), true);
  let calls = 0;
  const checker = createSourceLinkChecker({ lookupImpl: async (host) => [{ address: host === "localhost" ? "127.0.0.1" : "1.1.1.1", family: 4 }],
    fetchImpl: async () => { calls++; return response(302, "http://localhost/private"); } });
  assert.equal((await checker.check("https://example.org/a")).state, "blocked");
  assert.equal(calls, 1, "不向重定向的私网目标发送请求");
  for (const url of ["file:///private/tmp/example", "https://user:password@example.org/a", "https://example.org:3790/a"]) assert.equal((await checker.check(url)).state, "blocked");
  assert.equal(calls, 1);
});

test("来源检查有缓存、并发去重、重定向上限和每日预算；失败不声称不存在", async () => {
  let calls = 0; let now = 1_800_000_000_000;
  const checker = createSourceLinkChecker({ lookupImpl: publicLookup, now: () => now, dailyBudget: 2,
    fetchImpl: async () => { calls++; await new Promise((r) => setTimeout(r, 5)); return response(403); } });
  const [first, same] = await Promise.all([checker.check("https://example.org/a"), checker.check("https://example.org/a")]);
  assert.deepEqual(first, same); assert.equal(calls, 1);
  assert.equal((await checker.check("https://example.org/a")).cached, true);
  now += 301000;
  await checker.check("https://example.org/a"); assert.equal(calls, 2);
  assert.equal((await checker.check("https://example.org/b")).state, "budget_exhausted");
  const broken = createSourceLinkChecker({ lookupImpl: publicLookup, fetchImpl: async () => { throw new Error("network"); } });
  assert.equal((await broken.check("https://example.org/a")).state, "unconfirmed");
  let redirects = 0;
  const loop = createSourceLinkChecker({ lookupImpl: publicLookup, fetchImpl: async () => { redirects++; return response(302, "/loop"); } });
  assert.equal((await loop.check("https://example.org/loop")).state, "unconfirmed"); assert.equal(redirects, 4);
});

test("链接检查 API 仅接受当前视频已存来源，诊断可导出，不改变核验结论", async (t) => {
  const store = createStore();
  store.upsertItem({ content_id: "c", title: "测试" });
  store.upsertVerification({ content_id: "c", claim_text: "断言", result: { claim: { text: "断言" }, verdict: "undetermined", sources: [{ url: "https://example.org/article?id=1" }] } });
  const calls = [];
  const app = createApp({ store, sourceLinks: { check: async (url) => { calls.push(url); return { state: "restricted", http_status: 403, method: "HEAD" }; } } });
  const server = await startServer(app);
  t.after(async () => { await server.close(); store.close(); });
  const body = { content_id: "c", source_url: "https://example.org/article?id=1" };
  const result = await callHttp(server.url, "POST", "/api/verify/source-link", body);
  assert.equal(result.status, 200); assert.equal(result.json.state, "restricted");
  assert.equal((await callHttp(server.url, "POST", "/api/verify/source-link", { ...body, source_url: "http://localhost/" })).status, 404);
  assert.deepEqual(calls, [body.source_url]);
  assert.equal(store.getDebug("source_link").length, 1);
  assert.match(store.exportJSONL(), /source_link/);
  assert.equal(store.getVerifications("c")[0].verdict, "undetermined");
});
