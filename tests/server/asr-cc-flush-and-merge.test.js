import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, fork } from "node:child_process";
import { EventEmitter } from "node:events";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { PassThrough } from "node:stream";
import { join } from "node:path";
import { createAsrBundleManager } from "../../desktop/src/asr/bundle-manager.mjs";
import { createAsrController } from "../../desktop/src/asr/controller.mjs";
import { createStore } from "../../src/server/store.js";
import { createApp, canonicalizeUrl, contentIdFor } from "../../src/server/app.js";
import { createVerifier } from "../../src/server/verifier.js";
import { createPerspectives } from "../../src/features/perspectives/service.js";
import { startServer, callHttp, tempDir, cleanup } from "./_helpers.mjs";

function makeFakeBundleArchive(workDir) {
  const contentDir = join(workDir, "pkg-src");
  mkdirSync(join(contentDir, "models", "sense-voice"), { recursive: true });
  mkdirSync(join(contentDir, "runtime", "node_modules", "sherpa-onnx-node"), { recursive: true });
  writeFileSync(join(contentDir, "models", "silero_vad.onnx"), "fake-vad");
  writeFileSync(join(contentDir, "models", "sense-voice", "model.int8.onnx"), "fake-model");
  writeFileSync(join(contentDir, "models", "sense-voice", "tokens.txt"), "0 <blk>\n");
  writeFileSync(join(contentDir, "runtime", "node_modules", "sherpa-onnx-node", "index.js"), "module.exports = {};\n");
  const archivePath = join(workDir, "fake-asr-bundle.tar.gz");
  execFileSync("tar", ["-czf", archivePath, "-C", contentDir, "."]);
  return archivePath;
}

function makeSpeechOnlyPcm(seconds = 0.5, sampleRate = 16000) {
  const count = Math.round(sampleRate * seconds);
  const pcm = Buffer.alloc(count * 4);
  for (let i = 0; i < count; i += 1) {
    pcm.writeFloatLE(0.25 * Math.sin((2 * Math.PI * 440 * i) / sampleRate), i * 4);
  }
  return pcm;
}

async function setupControllerEnv(t) {
  const dir = tempDir("asr-flush");
  t.after(() => cleanup(dir));
  const archivePath = makeFakeBundleArchive(dir);

  const store = createStore();
  const app = createApp({ store, clock: { now: () => Date.now() } });
  const srv = await startServer(app);
  t.after(() => srv.close());

  const asrDir = join(dir, "asr");
  const mgr = createAsrBundleManager({ asrDir, platform: process.platform, arch: process.arch });
  await mgr.installFromArchive(archivePath);

  let enabled = true;
  const fakeConfigStore = {
    getPublicConfig: () => ({ asr: { enabled, mirrorUrlOverride: "" }, relay: { effectiveUrl: "" } }),
    updateAsr: (patch) => { if (typeof patch.enabled === "boolean") enabled = patch.enabled; },
  };
  const fakeServerHost = {
    syncAsrStatus: async () => ({
      ok: true,
      data: { ok: true, paused: app.isPaused(), playback_state: app.getPlaybackState() },
    }),
    ingestAsrSegments: async ({ sessionId, url: targetUrl, segments, durationS }) => callHttp(srv.url, "POST", "/api/ingest", {
      session_id: sessionId,
      page_context: "video_related",
      url: targetUrl,
      observed_at: Date.now(),
      cards: [],
      actions: [],
      transcript: {
        url: targetUrl,
        segments,
        watched: [],
        duration_s: durationS,
        subtitle_seen: false,
        source: "asr",
      },
    }),
  };

  let fakeCap = null;
  let resolveWorkerReady = null;
  const workerReadyPromise = new Promise((resolve) => { resolveWorkerReady = resolve; });
  const controller = createAsrController({
    bundleManager: mgr,
    configStore: fakeConfigStore,
    serverHost: fakeServerHost,
    nativeAudioDir: dir,
    platform: "darwin",
    arch: process.arch,
    extraWorkerEnv: { AI_WATCHER_ASR_MOCK: "1" },
    forkWorkerFn: (entry, opts) => {
      const child = fork(entry, [], {
        env: opts.env,
        execPath: process.execPath,
        stdio: ["pipe", "ignore", "pipe", "ipc"],
      });
      child.on("message", (msg) => {
        if (msg?.type === "ready") resolveWorkerReady?.();
      });
      return child;
    },
    spawnCaptureFn: () => {
      const proc = new EventEmitter();
      proc.stdout = new PassThrough();
      proc.stderr = new PassThrough();
      proc.exitCode = null;
      proc.kill = () => {
        proc.exitCode = 0;
        proc.stdout.end();
        proc.emit("exit", 0);
      };
      fakeCap = proc;
      return proc;
    },
  });
  t.after(() => controller.stop());

  return { store, app, srv, controller, getCap: () => fakeCap, getNow: () => Date.now(), waitWorkerReady: () => workerReadyPromise };
}

test("controller + worker：中途打开 CC 字幕停采前先 flush，未等静音的尾部 ASR 缓冲不丢失", async (t) => {
  const env = await setupControllerEnv(t);
  const url = "https://www.bilibili.com/video/BV1ab2c3d4e5/";
  const contentId = contentIdFor("bilibili", canonicalizeUrl(url));

  await callHttp(env.srv.url, "POST", "/api/ingest", {
    session_id: "s-cc",
    page_context: "video_related",
    url,
    observed_at: env.getNow(),
    cards: [],
    page: { title: "中途开字幕测试", url, author: "UP", desc: "", comments: [], duration_s: 300 },
  });
  await callHttp(env.srv.url, "POST", "/api/playback-state", {
    session_id: "s-cc",
    url,
    bvid: "BV1ab2c3d4e5",
    title: "中途开字幕测试",
    current_time: 12,
    duration_s: 300,
    playback_rate: 1,
    paused: false,
    muted: false,
    visible: true,
    has_cc_subtitle: false,
    audible_tabs: 1,
  });

  await env.controller.tick();
  await env.waitWorkerReady();
  assert.equal(env.controller.getState().running, true);

  // 仅写入纯人声 PCM（不附带静音），正常情况下 VAD 仍在缓冲，尚未吐段
  env.getCap().stdout.write(makeSpeechOnlyPcm(0.5));
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(env.store.getSegments(contentId).length, 0, "未出现静音前缓冲不应提前切段");

  // 用户中途打开 B 站字幕：has_cc_subtitle -> true
  await callHttp(env.srv.url, "POST", "/api/playback-state", {
    session_id: "s-cc",
    url,
    bvid: "BV1ab2c3d4e5",
    title: "中途开字幕测试",
    current_time: 12.6,
    duration_s: 300,
    playback_rate: 1,
    paused: false,
    muted: false,
    visible: true,
    has_cc_subtitle: true,
    audible_tabs: 1,
  });

  await env.controller.tick();
  assert.equal(env.controller.getState().state, "skipped_has_cc");

  for (let i = 0; i < 40; i += 1) {
    if (env.store.getSegments(contentId).length > 0) break;
    await new Promise((r) => setTimeout(r, 50));
  }

  const segs = env.store.getSegments(contentId);
  assert.equal(segs.length, 1, "开字幕停采前应通过 flush 将尾部语音解码落库");
  assert.equal(segs[0].source, "asr");
  assert.match(segs[0].text, /模拟本地语音转写片段/);
  assert.ok(segs[0].t >= 12);
});

test("controller + worker：暂停或直接切换视频前均先 flush，旧视频尾部语音按原视频落库", async (t) => {
  const env = await setupControllerEnv(t);
  const urlA = "https://www.bilibili.com/video/BV1xy2z3a4b5/";
  const urlB = "https://www.bilibili.com/video/BV1mn2p3q4r5/";
  const idA = contentIdFor("bilibili", canonicalizeUrl(urlA));
  const idB = contentIdFor("bilibili", canonicalizeUrl(urlB));

  for (const [url, title] of [[urlA, "视频A"], [urlB, "视频B"]]) {
    await callHttp(env.srv.url, "POST", "/api/ingest", {
      session_id: "s-sw",
      page_context: "video_related",
      url,
      observed_at: env.getNow(),
      cards: [],
      page: { title, url, author: "UP", desc: "", comments: [], duration_s: 300 },
    });
  }

  // 正在播放视频 A
  await callHttp(env.srv.url, "POST", "/api/playback-state", {
    session_id: "s-sw",
    url: urlA,
    bvid: "BV1xy2z3a4b5",
    title: "视频A",
    current_time: 20,
    duration_s: 300,
    playback_rate: 1,
    paused: false,
    muted: false,
    visible: true,
    has_cc_subtitle: false,
    audible_tabs: 1,
  });
  await env.controller.tick();
  await env.waitWorkerReady();
  env.getCap().stdout.write(makeSpeechOnlyPcm(0.5));
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(env.store.getSegments(idA).length, 0);

  // 直接切换到视频 B（不经过 paused）
  await callHttp(env.srv.url, "POST", "/api/playback-state", {
    session_id: "s-sw",
    url: urlB,
    bvid: "BV1mn2p3q4r5",
    title: "视频B",
    current_time: 5,
    duration_s: 300,
    playback_rate: 1,
    paused: false,
    muted: false,
    visible: true,
    has_cc_subtitle: false,
    audible_tabs: 1,
  });
  await env.controller.tick();

  for (let i = 0; i < 40; i += 1) {
    if (env.store.getSegments(idA).length > 0) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(env.store.getSegments(idA).length, 1, "切换视频前应 flush 视频 A 的尾部缓冲");
  assert.equal(env.store.getSegments(idA)[0].source, "asr");
  assert.equal(env.store.getSegments(idB).length, 0, "视频 A 的缓冲不能串写到视频 B");

  // 播放视频 B 写入纯人声后立即暂停 -> 同样 flush 视频 B
  env.getCap().stdout.write(makeSpeechOnlyPcm(0.5));
  await new Promise((r) => setTimeout(r, 150));
  await callHttp(env.srv.url, "POST", "/api/playback-state", {
    session_id: "s-sw",
    url: urlB,
    bvid: "BV1mn2p3q4r5",
    title: "视频B",
    current_time: 5.5,
    duration_s: 300,
    playback_rate: 1,
    paused: true,
    muted: false,
    visible: true,
    has_cc_subtitle: false,
    audible_tabs: 1,
  });
  await env.controller.tick();

  for (let i = 0; i < 40; i += 1) {
    if (env.store.getSegments(idB).length > 0) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(env.store.getSegments(idB).length, 1, "暂停前应 flush 视频 B 的尾部缓冲");
  assert.equal(env.store.getSegments(idB)[0].source, "asr");
});

test("worker.mjs：实现 flush 指令并在非 mock 模式下调用 vad.flush()", () => {
  const src = readFileSync(new URL("../../desktop/src/asr/worker.mjs", import.meta.url), "utf8");
  assert.match(src, /msg\.type === "flush"/);
  assert.match(src, /vad\.flush\(\)/);
});

test("核验与多视角端到端：先 ASR 后开 CC 时统一按时间轴合并、重叠区间 CC 优先且非重叠 ASR 完整可见", async (t) => {
  const store = createStore();
  t.after(() => store.close());
  const NOW = Date.parse("2026-12-15T22:00:00+08:00");
  const url = "https://www.bilibili.com/video/BV1gh2j3k4m5/";
  const contentId = contentIdFor("bilibili", canonicalizeUrl(url));

  store.upsertItem({
    content_id: contentId,
    platform: "bilibili",
    canonical_key: canonicalizeUrl(url),
    title: "芯片实测报告",
    url,
    duration_s: 200,
    topics: [{ t: "tech", w: 1 }],
    value_notes: { content_type: "资讯" },
    annotation: { status: "ai", model: "m", at: NOW },
  });
  store.upsertSegments(contentId, [
    // 前段纯 ASR（应保留）
    { t: 5.0, t_end: 18.0, text: "前段语音识别说明该芯片实测功耗降低了百分之二十", source: "asr" },
    // 重叠 ASR（与 CC 20.2~28.5 重叠，应剔除）
    { t: 20.0, t_end: 28.0, text: "这段重叠语音转写应被后续官方字幕替换", source: "asr" },
    // 后段 CC 字幕（应保留）
    { t: 20.2, t_end: 24.0, text: "打开字幕后官方显示测试环境温度为二十五摄氏度", source: "cc" },
    { t: 24.4, t_end: 28.5, text: "连续运行三十分钟后帧率保持在六十帧", source: "cc" },
  ], { observed_at: NOW });
  store.setCoverage({ content_id: contentId, intervals: [[0, 35]], duration_s: 200, subtitle_seen: true, updated_at: NOW });

  // 1) 核验链路
  let receivedByExtract = null;
  const verifier = createVerifier({
    store,
    ai: {
      extractClaims: async (input) => {
        receivedByExtract = input;
        return { claims: [], model: "m", degraded: false, truncated: false };
      },
    },
    clock: { now: () => NOW },
  });

  const peekVerify = verifier.peek(contentId);
  assert.equal(peekVerify.transcript.has_asr, true);
  assert.equal(peekVerify.transcript.asr_segments, 1, "被 CC 覆盖的重叠 ASR 不计入有效 ASR 段");
  assert.equal(peekVerify.transcript.cc_segments, 2);
  assert.equal(peekVerify.transcript.segments, 3);

  await verifier.verify(contentId);
  assert.ok(receivedByExtract);
  assert.deepEqual(
    receivedByExtract.segments.map((s) => [s.source, s.t, s.text]),
    [
      ["asr", 5.0, "前段语音识别说明该芯片实测功耗降低了百分之二十"],
      ["cc", 20.2, "打开字幕后官方显示测试环境温度为二十五摄氏度"],
      ["cc", 24.4, "连续运行三十分钟后帧率保持在六十帧"],
    ],
  );

  // 2) 多视角链路
  let receivedByPerspective = null;
  const perspectives = createPerspectives({
    store,
    ai: {
      mode: "live",
      model: "m",
      async perspective(stage, input) {
        if (stage === "extract") {
          receivedByPerspective = input;
          return { value: { events: [], video_facts: [], claims: [] }, degraded: false };
        }
        return { value: {}, degraded: false };
      },
    },
    search: { mode: "disabled", async search() { return { ok: false, results: [] }; } },
    now: () => NOW,
  });
  t.after(() => perspectives.reset());

  const peekPersp = perspectives.peek(contentId);
  assert.equal(peekPersp.transcript.has_asr, true);
  assert.equal(peekPersp.transcript.asr_segments, 1);
  assert.equal(peekPersp.transcript.cc_segments, 2);
  assert.equal(peekPersp.transcript.segments, 3);

  perspectives.start(contentId, { role_ids: ["engineering"] });
  await perspectives.wait(contentId);
  assert.ok(receivedByPerspective);
  const fullText = receivedByPerspective.passages.map((p) => p.text).join("\n");
  assert.match(fullText, /前段语音识别说明该芯片实测功耗降低了百分之二十/);
  assert.match(fullText, /打开字幕后官方显示测试环境温度为二十五摄氏度/);
  assert.match(fullText, /连续运行三十分钟后帧率保持在六十帧/);
  assert.doesNotMatch(fullText, /这段重叠语音转写应被后续官方字幕替换/);
});
