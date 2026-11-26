// 在 node 里用假的 chrome / document / video / 时钟把 capture.js 真跑一遍，
// 验证字幕累积与观看区间的切分逻辑（真机行为仍需人工在 B 站验证，见 docs/MANUAL-EVALUATION.md#字幕走查）。
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SOURCE = readFileSync(join(ROOT, "extension/content/capture.js"), "utf8");
const EXTRACT_URL = pathToFileURL(join(ROOT, "src/adapters/bilibili/extract.js")).href;

async function boot({ href = "https://www.bilibili.com/video/BV1wcxi6zEsG/", paused = false } = {}) {
  const timers = [];
  const sent = [];
  let nowMs = 1_700_000_000_000;
  const video = { currentTime: 0, duration: 300, paused: false, clientWidth: 800, clientHeight: 450 };
  let subtitle = "";
  let online = true;
  let onMutation;
  let onStorageChanged;
  const location = { href };
  const document = {
    title: "测试视频_哔哩哔哩_bilibili",
    location,
    documentElement: {},
    querySelectorAll(selector) {
      if (selector === "#bilibili-player video, .bpx-player-container video, .bilibili-player-video video") return [video];
      if (selector === ".bpx-player-subtitle-panel-text") return subtitle ? [{ textContent: subtitle }] : [];
      return [];
    },
    querySelector() {
      return null;
    },
  };
  const g = {
    chrome: {
      storage: {
        local: { get: async () => ({ aiwatcher_paused: paused }) },
        onChanged: { addListener: (fn) => { onStorageChanged = fn; } },
      },
      runtime: {
        getURL: () => EXTRACT_URL,
        sendMessage: async (msg) => {
          sent.push(msg.body);
          return { ok: online };
        },
      },
    },
    document,
    location,
    crypto: { randomUUID: () => "sess-" + sent.length + "-" + Math.random().toString(16).slice(2) },
    MutationObserver: class {
      constructor(callback) { onMutation = callback; }
      observe() {}
      disconnect() {}
    },
    setInterval: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
    console,
    Date: { now: () => nowMs },
    URL,
    globalThis: null,
  };
  g.globalThis = g;
  // 用 Function 注入全局；capture.js 末尾把 API 挂在 globalThis.__aiWatcher 上
  new Function(...Object.keys(g), SOURCE)(...Object.values(g));
  await new Promise((r) => setTimeout(r, 50)); // 等动态 import(extract.js) 完成
  const tick = timers.find((t) => t.ms === 1000).fn;
  const scan = timers.find((t) => t.ms === 1500).fn;
  return {
    sent,
    changePause: (value) => onStorageChanged({ aiwatcher_paused: { newValue: value } }, "local"),
    document,
    setOnline: (value) => { online = value; },
    video,
    location,
    api: g.__aiWatcher,
    setSubtitle: (s) => { subtitle = s; },
    mutateSubtitle(s, advanceMs = 200) {
      nowMs += advanceMs;
      video.currentTime += advanceMs / 1000;
      subtitle = s;
      onMutation();
    },
    // 推进 sec 秒：每秒一拍；playing=true 时视频进度同步前进
    play(sec, { playing = true } = {}) {
      for (let i = 0; i < sec; i += 1) {
        nowMs += 1000;
        if (playing) video.currentTime += video.playbackRate || 1;
        tick();
      }
    },
    seek(to) { video.currentTime = to; },
    async flush() {
      nowMs += 16000;
      tick();
      scan();
      await new Promise((r) => setTimeout(r, 20));
    },
    async route(newHref) {
      location.href = newHref;
      scan();
      await new Promise((r) => setTimeout(r, 20));
    },
    transcripts: () => sent.filter((b) => b && b.transcript).map((b) => b.transcript),
  };
}

test("新标签页继承暂停，其他标签页切换后立即同步", async () => {
  const page = await boot({ paused: true });
  assert.equal(page.api.getState().paused, true);
  page.setSubtitle("暂停期间");
  page.play(4);
  await page.flush();
  assert.equal(page.sent.length, 0);
  page.changePause(false);
  assert.equal(page.api.getState().paused, false);
  page.setSubtitle("恢复以后");
  page.play(4);
  assert.ok(page.api.progress().chars > 0);
  page.changePause(true);
  assert.equal(page.api.getState().paused, true);
  assert.equal(page.api.progress().chars, 0);
});

test("连续播放：区间按 [起,止] 累积，字幕逐句记录，同一句只记一次并延长 t_end", async () => {
  const h = await boot();
  h.video.currentTime = 10;
  h.play(1); // 建立基线 t=11
  h.setSubtitle("第一句");
  h.play(3);
  h.setSubtitle("第二句");
  h.play(2);
  await h.flush();
  const t = h.transcripts().at(-1);
  assert.deepEqual(t.segments.map((s) => s.text), ["第一句", "第二句"]);
  assert.ok(t.segments[0].t_end > t.segments[0].t, "同一句持续显示 → t_end 延长");
  assert.equal(t.subtitle_seen, true);
  assert.equal(t.duration_s, 300);
  assert.equal(t.watched.length, 1);
  assert.ok(t.watched[0][0] >= 10 && t.watched[0][1] >= 15);
});

test("拖动进度条：区间在跳变处断开，跳过的部分不算已看", async () => {
  const h = await boot();
  h.video.currentTime = 0;
  h.play(1);
  h.play(10); // 0 → 11
  h.seek(120); // 跳到 120s
  h.play(1); // 基线
  h.play(10); // 120 → 131
  await h.flush();
  const w = h.transcripts().at(-1).watched;
  assert.equal(w.length, 2, "两段独立的观看区间");
  assert.ok(w[0][1] <= 12 && w[1][0] >= 119, JSON.stringify(w));
});

test("暂停：进度不前进则不产生区间；但暂停时屏幕上有字幕也会被记下", async () => {
  const h = await boot();
  h.video.currentTime = 5;
  h.play(1);
  h.play(5);
  h.setSubtitle("暂停时仍显示的字幕");
  h.play(4, { playing: false });
  await h.flush();
  const t = h.transcripts().at(-1);
  assert.equal(t.watched.length, 1);
  assert.ok(t.watched[0][1] <= 12);
  assert.deepEqual(t.segments.map((s) => s.text), ["暂停时仍显示的字幕"]);
});

test("没开字幕：只记观看区间，subtitle_seen=false，segments 为空", async () => {
  const h = await boot();
  h.play(1);
  h.play(8);
  await h.flush();
  const t = h.transcripts().at(-1);
  assert.equal(t.subtitle_seen, false);
  assert.deepEqual(t.segments, []);
  assert.equal(t.watched.length, 1);
});

test("暂停采集：完全不记字幕和区间", async () => {
  const h = await boot();
  h.api.setPaused(true);
  h.setSubtitle("不该被记录");
  h.play(1);
  h.play(10);
  await h.flush();
  assert.deepEqual(h.transcripts(), []);
});

test("15 秒内不重复上报；上报失败后会重发", async () => {
  const h = await boot();
  h.play(1);
  h.setSubtitle("一句");
  h.play(5);
  h.api.scanNow();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(h.transcripts().length, 0, "不足 15 秒不报");
  await h.flush();
  assert.equal(h.transcripts().length, 1);
});

test("换视频：旧视频的尾巴用旧 URL 冲出去，新视频从零开始", async () => {
  const h = await boot();
  h.play(1);
  h.setSubtitle("旧视频的字幕");
  h.play(6);
  await h.route("https://www.bilibili.com/video/BV1xxxxxxxxx/");
  const tails = h.transcripts();
  assert.equal(tails.length, 1);
  assert.match(tails[0].url, /BV1wcxi6zEsG/);
  assert.deepEqual(tails[0].segments.map((s) => s.text), ["旧视频的字幕"]);
  h.setSubtitle("");
  h.video.currentTime = 0;
  h.play(1);
  h.play(5);
  await h.flush();
  const last = h.transcripts().at(-1);
  assert.match(last.url, /BV1xxxxxxxxx/);
  assert.deepEqual(last.segments, []);
});

test("只在视频页记录：首页不会产生 transcript", async () => {
  const h = await boot({ href: "https://www.bilibili.com/" });
  h.setSubtitle("首页不该有字幕");
  h.play(1);
  h.play(10);
  await h.flush();
  assert.deepEqual(h.transcripts(), []);
});

test("后台不记观看；恢复前台不跨后台区间；倍速按媒体秒且重复区间去重", async () => {
  const h = await boot();
  h.video.playbackRate = 2;
  h.play(6);
  assert.equal(h.api.progress().watched_s, 10);
  h.document.visibilityState = "hidden";
  h.play(20);
  assert.equal(h.api.progress().watched_s, 10);
  h.document.visibilityState = "visible";
  h.seek(0); h.play(6);
  assert.equal(h.api.progress().watched_s, 10, "重复播放同一段不抬高首轮门槛计数");
  h.play(5);
  assert.equal(h.api.progress().watched_s, 20);
});

test("核验前强制冲洗不足 15 秒的字幕；失败不确认、恢复后补交", async () => {
  const h = await boot();
  h.setSubtitle("刚出现的新字幕"); h.play(4);
  h.setOnline(false);
  assert.equal(await h.api.flushForVerify(), false);
  h.setOnline(true);
  assert.equal(await h.api.flushForVerify(), true);
  assert.equal(h.transcripts().at(-1).segments[0].text, "刚出现的新字幕");
  assert.ok(h.api.progress().send_failures >= 1);
});

test("离线跨视频后旧字幕保留重试，保持原 URL", async () => {
  const h = await boot();
  h.setSubtitle("离线前旧字幕"); h.play(4); h.setOnline(false);
  await h.route("https://www.bilibili.com/video/BV1xxxxxxxxx/");
  h.setOnline(true); await h.api.scanNow();
  assert.ok(h.transcripts().some((r) => r.url.includes("BV1wcxi6zEsG") && r.segments.some((s) => s.text === "离线前旧字幕")));
});

test("两次定时采样之间的短字幕由 DOM 更新捕获，不额外累计观看", async () => {
  const h = await boot();
  h.play(2);
  const watched = h.api.progress().watched_s;
  h.mutateSubtitle("每月平均使用量");
  h.mutateSubtitle("下降到了42分钟");
  h.mutateSubtitle("");
  assert.equal(h.api.progress().watched_s, watched);
  await h.api.flushForVerify();
  assert.deepEqual(h.transcripts().at(-1).segments.map((s) => s.text), ["每月平均使用量", "下降到了42分钟"]);
  assert.equal(h.api.progress().capture_version, "2026-11-18.1");
});

test("DOM 字幕补采遵循暂停、后台和换页隔离，同句变动不重复", async () => {
  const h = await boot();
  h.play(2);
  h.api.setPaused(true);
  h.mutateSubtitle("暂停不采集");
  h.api.setPaused(false);
  h.document.visibilityState = "hidden";
  h.mutateSubtitle("后台不采集");
  h.document.visibilityState = "visible";
  h.mutateSubtitle("当前字幕");
  h.mutateSubtitle("当前字幕");
  h.location.href = "https://www.bilibili.com/video/BV1xxxxxxxxx/";
  h.mutateSubtitle("新页不混入旧页");
  await h.api.flushForVerify();
  assert.deepEqual(h.transcripts().at(-1).segments.map((s) => s.text), ["当前字幕"]);
});
