// 播放状态按标签页隔离（2026-12-20 本地语音转写提示闪烁/漏录排查）：
// 后台 B 站标签页（首页或视频页）周期性上报的 paused/visible=false 不能覆盖正在播放的视频状态。
import test from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../src/server/store.js";
import { createApp } from "../../src/server/app.js";
import { evaluateAsrGate } from "../../desktop/src/asr/gate.mjs";
import { startServer, callHttp } from "./_helpers.mjs";

const URL1 = "https://www.bilibili.com/video/BV1wcxi6zEsG/";
const URL2 = "https://www.bilibili.com/video/BV1ab2c3d4e5/";

function playing(overrides = {}) {
  return {
    tab_id: 1, tab_active: true, visible: true, url: URL1, bvid: "BV1wcxi6zEsG", title: "视频一",
    session_id: "s1", current_time: 10, duration_s: 300, playback_rate: 1,
    paused: false, muted: false, has_cc_subtitle: false, audible_tabs: 1, at: Date.now(),
    ...overrides,
  };
}

async function setup() {
  let nowMs = 1_700_000_000_000;
  const store = createStore();
  const app = createApp({ store, clock: { now: () => nowMs } });
  const srv = await startServer(app);
  return { store, app, srv, advance(ms) { nowMs += ms; }, now: () => nowMs };
}

async function post(srv, body) {
  const res = await callHttp(srv.url, "POST", "/api/playback-state", body);
  assert.equal(res.status, 200);
}

test("后台标签页的暂停心跳不覆盖正在播放的视频，ASR 门控不来回翻转", async (t) => {
  const env = await setup();
  t.after(() => { env.srv.close(); env.store.close(); });
  await post(env.srv, playing());
  // 后台首页/视频页：tab_active=false、visible=false、paused=true，且可能没有 bvid
  await post(env.srv, playing({ tab_id: 2, tab_active: false, visible: false, paused: true, bvid: null, url: null, session_id: "s2" }));
  let got = env.app.getPlaybackState();
  assert.equal(got.tab_id, 1);
  assert.equal(got.paused, false);
  let gate = evaluateAsrGate({ installed: true, enabled: true, playbackState: got, now: env.now() });
  assert.equal(gate.shouldRun, true);

  // 另一个隐藏的视频标签页暂停心跳也不能覆盖
  await post(env.srv, playing({ tab_id: 2, tab_active: false, visible: false, paused: true, url: URL2, bvid: "BV1ab2c3d4e5" }));
  got = env.app.getPlaybackState();
  assert.equal(got.tab_id, 1);
  gate = evaluateAsrGate({ installed: true, enabled: true, playbackState: got, now: env.now() });
  assert.equal(gate.shouldRun, true);

  // 当前活动标签页真的暂停：状态回到 paused，门控停止
  await post(env.srv, playing({ paused: true }));
  got = env.app.getPlaybackState();
  assert.equal(got.tab_id, 1);
  assert.equal(got.paused, true);
  gate = evaluateAsrGate({ installed: true, enabled: true, playbackState: got, now: env.now() });
  assert.equal(gate.shouldRun, false);
  assert.equal(gate.state, "idle");
});

test("非视频页上报（无 bvid）与只有不可见标签页时，不驱动 ASR", async (t) => {
  const env = await setup();
  t.after(() => { env.srv.close(); env.store.close(); });
  await post(env.srv, playing());
  // 前台首页（非视频页）的 paused 上报不能覆盖正在播放的视频
  await post(env.srv, playing({ tab_id: 5, tab_active: true, visible: true, paused: true, bvid: null, url: null }));
  assert.equal(env.app.getPlaybackState().tab_id, 1);

  // 只有隐藏标签页上报时，不驱动 ASR
  env.advance(7000);
  await post(env.srv, playing({ tab_id: 6, tab_active: true, visible: false, paused: false }));
  assert.equal(env.app.getPlaybackState(), null);
  await post(env.srv, playing({ tab_id: 7, tab_active: false, visible: true, paused: false }));
  assert.equal(env.app.getPlaybackState(), null);
});

test("多个前台视频标签页时优先播放中的状态；TTL 到期后才失效", async (t) => {
  const env = await setup();
  t.after(() => { env.srv.close(); env.store.close(); });
  await post(env.srv, playing({ tab_id: 1, paused: true, current_time: 5 }));
  await post(env.srv, playing({ tab_id: 2, paused: false, bvid: "BV1ab2c3d4e5", url: URL2 }));
  let got = env.app.getPlaybackState();
  assert.equal(got.tab_id, 2);
  assert.equal(got.paused, false);

  env.advance(7000);
  assert.equal(env.app.getPlaybackState(), null, "超过 6 秒 TTL 后全部失效");
});

test("前台视频播放、后台视频也在发声：保留前台状态，并按多出声标签页暂停 ASR，避免串音", async (t) => {
  const env = await setup();
  t.after(() => { env.srv.close(); env.store.close(); });
  // 前台标签页：正在播放，且 chrome.tabs.query({audible:true}) 统计到 2 个出声标签页
  await post(env.srv, playing({ tab_id: 1, audible_tabs: 2 }));
  // 后台视频页：不可见、非激活，只上报一次 hidden/paused 状态
  await post(env.srv, playing({ tab_id: 2, tab_active: false, visible: false, paused: true, url: URL2, bvid: "BV1ab2c3d4e5", audible_tabs: 2 }));
  const got = env.app.getPlaybackState();
  assert.equal(got.tab_id, 1, "后台视频的隐藏状态不能覆盖前台视频");
  assert.equal(got.audible_tabs, 2);
  const gate = evaluateAsrGate({ installed: true, enabled: true, playbackState: got, now: env.now() });
  assert.equal(gate.shouldRun, false);
  assert.equal(gate.state, "paused_multi_audible", "前后台同时出声时暂停转写，不把两个视频的声音混在一起");

  // 后台视频停止发声后，前台下一拍心跳把 audible_tabs 更新为 1，自动恢复
  await post(env.srv, playing({ tab_id: 1, audible_tabs: 1 }));
  const resumed = evaluateAsrGate({ installed: true, enabled: true, playbackState: env.app.getPlaybackState(), now: env.now() });
  assert.equal(resumed.shouldRun, true);
  assert.equal(resumed.state, "running");
});

test("不带 tab_id 的旧客户端上报仍按单槽兼容", async (t) => {
  const env = await setup();
  t.after(() => { env.srv.close(); env.store.close(); });
  await post(env.srv, { url: URL1, bvid: "BV1wcxi6zEsG", paused: false, visible: true, received_at: env.now() });
  const got = env.app.getPlaybackState();
  assert.ok(got);
  assert.equal(got.bvid, "BV1wcxi6zEsG");
});
