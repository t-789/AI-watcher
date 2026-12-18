// 视频结束事件采集（设计 §E2）：ended 事件与暂停到末尾兜底都标记 ended/ended_at 并立即冲出尾段字幕。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SOURCE = readFileSync(join(ROOT, "extension/content/capture.js"), "utf8");
const EXTRACT_URL = pathToFileURL(join(ROOT, "src/adapters/bilibili/extract.js")).href;

async function boot() {
  const timers = [];
  const sent = [];
  let nowMs = 1_700_000_000_000;
  const video = {
    currentTime: 0, duration: 300, paused: false, clientWidth: 800, clientHeight: 450, listeners: {},
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    emit(type) { for (const fn of this.listeners[type] || []) fn(); },
  };
  let subtitle = "";
  const location = { href: "https://www.bilibili.com/video/BV1wcxi6zEsG/" };
  const document = {
    title: "测试视频_哔哩哔哩_bilibili", location, documentElement: {},
    querySelectorAll(selector) {
      if (selector === "#bilibili-player video, .bpx-player-container video, .bilibili-player-video video") return [video];
      if (selector === ".bpx-player-subtitle-panel-text") return subtitle ? [{ textContent: subtitle }] : [];
      return [];
    },
    querySelector() { return null; },
  };
  const g = {
    chrome: {
      storage: { local: { get: async () => ({ aiwatcher_paused: false }) }, onChanged: { addListener() {} } },
      runtime: { getURL: () => EXTRACT_URL, sendMessage: async (msg) => { sent.push(msg.body); return { ok: true }; } },
    },
    document, location,
    crypto: { randomUUID: () => "sess-" + sent.length + "-" + Math.random().toString(16).slice(2) },
    MutationObserver: class { constructor() {} observe() {} disconnect() {} },
    setInterval: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
    console, Date: { now: () => nowMs }, URL, globalThis: null,
  };
  g.globalThis = g;
  new Function(...Object.keys(g), SOURCE)(...Object.values(g));
  await new Promise((r) => setTimeout(r, 50));
  const tick = timers.find((t) => t.ms === 1000).fn;
  const scan = timers.find((t) => t.ms === 1500).fn;
  return {
    sent, video, location, api: g.__aiWatcher, tick, scan,
    setSubtitle: (s) => { subtitle = s; },
    step(sec = 1) { for (let i = 0; i < sec; i += 1) { nowMs += 1000; video.currentTime += 1; tick(); } },
    async flush() { await new Promise((r) => setTimeout(r, 30)); },
    now: () => nowMs, advance: (ms) => { nowMs += ms; },
    transcripts: () => sent.filter((b) => b && b.transcript).map((b) => b.transcript),
  };
}

test("ended 事件：标记 ended/ended_at、立即冲出最后字幕并断开观看区间", async () => {
  const h = await boot();
  h.setSubtitle("第一句字幕");
  h.step(2);
  h.video.currentTime = 297;
  h.setSubtitle("最后一句尾段字幕");
  h.step(1); // currentTime 298
  const before = h.sent.length;
  h.advance(10);
  h.video.currentTime = 300;
  h.video.paused = true;
  h.video.emit("ended");
  const endedAt = h.now();
  await h.flush(); // 不等 15 秒节流
  const p = h.api.progress();
  assert.equal(p.ended, true);
  assert.equal(p.ended_at, endedAt);
  const immediate = h.sent.slice(before).filter((b) => b && b.transcript);
  assert.equal(immediate.length, 1, "ended 时立即冲出尾段字幕");
  assert.ok(immediate[0].transcript.segments.some((s) => s.text === "最后一句尾段字幕"));
  assert.ok(immediate[0].transcript.watched.length >= 1, "观看区间已在结束时关闭");
});

test("兜底信号：暂停且 currentTime >= duration - 1.5 也标记 ended 并冲出尾段", async () => {
  const h = await boot();
  h.setSubtitle("兜底尾句");
  h.step(2);
  h.video.paused = true;
  h.video.currentTime = 299;
  const before = h.sent.length;
  h.advance(1000);
  h.tick();
  const endedAt = h.now();
  await h.flush();
  const p = h.api.progress();
  assert.equal(p.ended, true);
  assert.equal(p.ended_at, endedAt);
  const immediate = h.sent.slice(before).filter((b) => b && b.transcript);
  assert.ok(immediate.length >= 1);
  assert.ok(immediate.at(-1).transcript.segments.some((s) => s.text === "兜底尾句"));
});

test("切换视频后 ended 状态重置", async () => {
  const h = await boot();
  h.setSubtitle("尾句");
  h.step(2);
  h.video.paused = true;
  h.video.currentTime = 300;
  h.video.emit("ended");
  await h.flush();
  assert.equal(h.api.progress().ended, true);
  h.location.href = "https://www.bilibili.com/video/BV1other12345/";
  h.scan();
  await h.flush();
  const p = h.api.progress();
  assert.equal(p.ended, false);
  assert.equal(p.ended_at, null);
});
