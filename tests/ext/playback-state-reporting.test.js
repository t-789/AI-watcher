// 播放心跳上报范围（2026-12-20 本地语音转写提示闪烁/漏录排查）：
// 只有前台可见的 B 站视频页按 1s 上报；隐藏标签页只在切换那一刻上报一次，首页/搜索页不上报。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SOURCE = readFileSync(join(ROOT, "extension/content/capture.js"), "utf8");
const EXTRACT_URL = pathToFileURL(join(ROOT, "src/adapters/bilibili/extract.js")).href;

async function bootCapture({ href, visibility = "visible" } = {}) {
  const timers = [];
  const sent = [];
  const listeners = {};
  let nowMs = 1_700_000_000_000;
  const video = { currentTime: 10, duration: 300, paused: false, muted: false, playbackRate: 1, clientWidth: 800, clientHeight: 450 };
  const location = { href: href || "https://www.bilibili.com/video/BV1wcxi6zEsG/" };
  const document = {
    title: "测试视频_哔哩哔哩_bilibili", location, documentElement: {}, visibilityState: visibility,
    querySelectorAll(selector) {
      if (selector.includes("bilibili-player") || selector === "video") return [video];
      return [];
    },
    querySelector() { return null; },
    addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
  };
  const g = {
    chrome: {
      storage: { local: { get: async () => ({}) }, onChanged: { addListener() {} } },
      runtime: { getURL: () => EXTRACT_URL, sendMessage: async (msg) => { sent.push(msg); return { ok: true }; } },
    },
    document, location,
    crypto: { randomUUID: () => "sess-1" },
    MutationObserver: class { observe() {} disconnect() {} },
    setInterval: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    console, Date: { now: () => nowMs }, URL, URLSearchParams, encodeURIComponent, globalThis: null,
  };
  g.globalThis = g;
  new Function(...Object.keys(g), SOURCE)(...Object.values(g));
  await new Promise((r) => setTimeout(r, 50));
  return {
    video, document, sent,
    advance(ms) { nowMs += ms; },
    tick() { timers.find((t) => t.ms === 1000).fn(); },
    setVisibility(next) {
      document.visibilityState = next;
      for (const fn of listeners.visibilitychange || []) fn();
    },
    playbackStates: () => sent.filter((m) => m && m.type === "playbackState").map((m) => m.body),
  };
}

test("可见视频页按心跳上报；隐藏期间只在切换时上报一次，不周期性覆盖其他标签页", async () => {
  const env = await bootCapture();
  env.tick();
  const first = env.playbackStates().length;
  assert.equal(first, 1);
  env.advance(1000); env.tick();
  assert.equal(env.playbackStates().length, 2, "可见视频页保持 1 秒心跳");
  const playing = env.playbackStates().at(-1);
  assert.equal(playing.bvid, "BV1wcxi6zEsG");
  assert.equal(playing.paused, false);
  assert.equal(playing.visible, true);

  env.setVisibility("hidden");
  assert.equal(env.playbackStates().length, 3, "切到后台时上报一次 paused");
  assert.equal(env.playbackStates().at(-1).paused, true);
  assert.equal(env.playbackStates().at(-1).visible, false);
  for (let i = 0; i < 5; i += 1) { env.advance(1000); env.tick(); }
  assert.equal(env.playbackStates().length, 3, "隐藏期间不再每秒上报");

  env.setVisibility("visible");
  assert.equal(env.playbackStates().length, 4, "回到前台时立刻上报一次");
  assert.equal(env.playbackStates().at(-1).paused, false);
  env.advance(1000); env.tick();
  assert.equal(env.playbackStates().length, 5, "恢复前台心跳");
});

test("B 站首页/搜索页不上报播放心跳", async () => {
  for (const href of ["https://www.bilibili.com/", "https://search.bilibili.com/all?keyword=test"]) {
    const env = await bootCapture({ href });
    for (let i = 0; i < 4; i += 1) { env.tick(); env.advance(1100); }
    env.setVisibility("hidden");
    env.setVisibility("visible");
    assert.equal(env.playbackStates().length, 0, href + " 不应上报 playbackState");
  }
});
