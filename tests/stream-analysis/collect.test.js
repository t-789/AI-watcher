import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

// 采集器的无浏览器回归测试：用 node:vm 造一个最小浏览器环境。
// 重点覆盖组员审查 P2-1：上报失败后卡片元数据不能丢。

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const VIS = readFileSync(join(ROOT, "extension/content/stream-analysis-visibility.js"), "utf8");
const COL = readFileSync(join(ROOT, "extension/content/stream-analysis-collect.js"), "utf8");

function fakeCard(bvid) {
  const el = {
    __streamAnalysisBvid: bvid,
    className: "bili-video-card",
    textContent: "标题 " + bvid,
    getAttribute: () => "",
    querySelector: (sel) => {
      if (sel === 'a[href*="/video/"]') return { getAttribute: () => "/video/" + bvid + "/" };
      if (sel === 'a[href*="space.bilibili.com"]') return { getAttribute: () => "/space.bilibili.com/42" };
      return null;
    },
    querySelectorAll: () => [],
    contains: () => false,
  };
  return el;
}

function buildEnv({ sendResults }) {
  const calls = [];
  let nextResult = 0;
  const sandbox = {};
  sandbox.globalThis = sandbox;

  sandbox.window = sandbox;
  sandbox.addEventListener = () => {}; // window.addEventListener
  sandbox.removeEventListener = () => {};
  Object.defineProperty(sandbox, "top", { value: sandbox, configurable: true });
  sandbox.location = {
    href: "https://www.bilibili.com/",
    hostname: "www.bilibili.com",
    pathname: "/",
    origin: "https://www.bilibili.com",
  };
  const cards = [fakeCard("BV1aaaaaaaaa")];
  sandbox.document = {
    readyState: "complete",
    hidden: false,
    hasFocus: () => true,
    querySelectorAll: (sel) => (sel.includes("bili-video-card") ? cards : []),
    addEventListener: () => {},
    elementFromPoint: () => null,
  };
  let time = 10000;
  let observeCount = 0;
  let observe;
  let onChanged;
  const timers = new Map();
  sandbox.Date = { now: () => time };
  sandbox.IntersectionObserver = class {
    constructor(callback) { observe = callback; }
    observe() { observeCount += 1; }
    takeRecords() { return []; }
    unobserve() {}
    disconnect() {}
  };
  sandbox.setInterval = (callback, ms) => timers.set(ms, callback);
  sandbox.clearInterval = () => {};
  sandbox.chrome = {
    runtime: {
      getURL: (p) => p,
      sendMessage: async (msg) => {
        calls.push(msg);
        const r = sendResults[Math.min(nextResult, sendResults.length - 1)];
        nextResult += 1;
        return r;
      },
    },
    storage: {
      local: { get: async () => ({}) },
      onChanged: { addListener: (callback) => { onChanged = callback; } },
    },
  };
  sandbox.console = { warn: () => {} };

  vm.createContext(sandbox);
  vm.runInContext(VIS, sandbox);
  vm.runInContext(COL, sandbox);
  return {
    sandbox, calls,
    appear: () => observe([{ target: cards[0], isIntersecting: true, intersectionRatio: 0.6 }]),
    advance: (ms) => { time += ms; timers.get(500)(); },
    checkpoint: () => timers.get(4000)(),
    observed: () => observeCount,
    setPaused: (value) => onChanged({ aiwatcher_paused: { newValue: value } }, "local"),
  };
}

const EXTRACTOR = {
  extractHomeFeed: () => [{ url: "https://www.bilibili.com/video/BV1aaaaaaaaa/", title: "标题", author: "UP", duration_s: 60 }],
  extractSearch: () => [],
};

test("P2-1：上报失败时卡片元数据必须重发，不能只重发事件", async () => {
  const { sandbox, calls } = buildEnv({
    sendResults: [{ ok: false, error: { message: "网络断了" } }, { ok: true, data: {} }],
  });
  const N = sandbox.__aiWatcherStreamAnalysis;
  N.__testSetExtractor(EXTRACTOR);
  N.collector.scan();

  await N.collector.flush(); // 第一次：失败
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.items.length, 1, "第一次应带上卡片元数据");

  await N.collector.flush(); // 第二次：成功
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.items.length, 1, "失败重试时必须重新带上卡片元数据（P2-1）");
  assert.equal(calls[1].body.items[0].bvid, "BV1aaaaaaaaa");

  await N.collector.flush(); // 第三次：已经成功过，不再重复发元数据
  assert.equal(calls.length, 2, "成功之后不应再重复上报同一条元数据");
});

test("P2-1：成功响应后才标记已发送，失败不标记", async () => {
  const { sandbox } = buildEnv({
    sendResults: [
      { ok: false },
      { ok: false },
      { ok: true, data: {} },
    ],
  });
  const N = sandbox.__aiWatcherStreamAnalysis;
  N.__testSetExtractor(EXTRACTOR);
  N.collector.scan();

  await N.collector.flush();
  assert.equal(N.collector.getState().sent, 0, "失败不应标记已发送");
  await N.collector.flush();
  assert.equal(N.collector.getState().sent, 0, "连续失败仍不应标记");
  await N.collector.flush();
  assert.equal(N.collector.getState().sent, 1, "成功后才标记");
});

test("跨页后首页曝光保留原上下文和访问序号，失败时原样重试", async () => {
  const { sandbox, calls, appear, advance } = buildEnv({
    sendResults: [{ ok: false }, { ok: true }],
  });
  const { collector, __testSetExtractor } = sandbox.__aiWatcherStreamAnalysis;
  __testSetExtractor(EXTRACTOR);
  collector.scan();
  appear();
  advance(500);

  sandbox.location.href += "video/BV1bbbbbbbbb/";
  sandbox.location.pathname = "/video/BV1bbbbbbbbb/";
  collector.scan();
  await collector.flush();
  await collector.flush();
  assert.equal(calls[0].body.page_context, "home");
  assert.equal(calls[0].body.visit_seq, 1);
  assert.equal(calls[0].body.url, "https://www.bilibili.com/");
  assert.equal(calls[0].body.events[0].kind, "impression");
  assert.deepEqual(calls[1].body.events, calls[0].body.events);
  assert.equal(calls[1].body.page_context, "home");
  assert.equal(calls[1].body.visit_seq, 1);
});

test("恢复采集会重新观察原地卡片，并丢弃暂停前的未发曝光", async () => {
  const { sandbox, calls, appear, advance, checkpoint, observed, setPaused } = buildEnv({ sendResults: [{ ok: true }] });
  const { collector, __testSetExtractor } = sandbox.__aiWatcherStreamAnalysis;
  __testSetExtractor(EXTRACTOR);
  collector.scan();
  appear();
  advance(500);
  checkpoint();
  setPaused(true);
  advance(6000);
  await collector.flush();
  assert.equal(calls.length, 0);

  setPaused(false);
  assert.equal(observed(), 2);
  appear();
  advance(500);
  checkpoint();
  await collector.flush();
  assert.deepEqual(Array.from(calls[0].body.events, (event) => event.visible_ms), [500]);
});

test("服务端暂停时丢弃的批次，恢复后仍发送卡片元数据", async () => {
  const { sandbox, calls } = buildEnv({ sendResults: [{ ok: true, data: { paused: true } }, { ok: true }] });
  const { collector, __testSetExtractor } = sandbox.__aiWatcherStreamAnalysis;
  __testSetExtractor(EXTRACTOR);
  collector.scan();
  await collector.flush();
  assert.equal(collector.getState().sent, 0);
  await collector.flush();
  assert.equal(calls[1].body.items.length, 1);
});
