import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer as createHttpServer } from "node:http";
import { EventEmitter } from "node:events";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { PassThrough } from "node:stream";
import { join } from "node:path";
import { evaluateAsrGate } from "../../desktop/src/asr/gate.mjs";
import { createAsrBundleManager } from "../../desktop/src/asr/bundle-manager.mjs";
import { createAsrController } from "../../desktop/src/asr/controller.mjs";
import { createStore } from "../../src/server/store.js";
import { createApp, canonicalizeUrl, contentIdFor } from "../../src/server/app.js";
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
  const bytes = readFileSync(archivePath);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return { archivePath, bytes, sha256 };
}

test("evaluateAsrGate：覆盖全部门控条件（开关、CC字幕、多发声标签页、>1.5x倍速）", () => {
  const now = 10_000;
  const okPb = {
    bvid: "BV1wcxi6zEsG",
    visible: true,
    paused: false,
    muted: false,
    has_cc_subtitle: false,
    audible_tabs: 1,
    playback_rate: 1.5,
    received_at: now - 500,
  };
  assert.equal(evaluateAsrGate({ supported: false, now }).state, "unsupported");
  assert.equal(evaluateAsrGate({ installed: false, now }).state, "not_installed");
  assert.equal(evaluateAsrGate({ installed: true, enabled: false, now }).state, "disabled");
  assert.equal(evaluateAsrGate({ installed: true, enabled: true, globalPaused: true, now }).state, "paused_global");
  assert.equal(evaluateAsrGate({ installed: true, enabled: true, playbackState: null, now }).state, "idle");
  assert.equal(
    evaluateAsrGate({ installed: true, enabled: true, playbackState: { ...okPb, received_at: now - 8000 }, now }).state,
    "idle",
  );
  assert.equal(
    evaluateAsrGate({ installed: true, enabled: true, playbackState: { ...okPb, has_cc_subtitle: true }, now }).state,
    "skipped_has_cc",
  );
  assert.equal(
    evaluateAsrGate({ installed: true, enabled: true, playbackState: { ...okPb, audible_tabs: 2 }, now }).state,
    "paused_multi_audible",
  );
  assert.equal(
    evaluateAsrGate({ installed: true, enabled: true, playbackState: { ...okPb, playback_rate: 2.0 }, now }).state,
    "paused_high_speed",
  );
  const pass = evaluateAsrGate({ installed: true, enabled: true, playbackState: okPb, now });
  assert.equal(pass.shouldRun, true);
  assert.equal(pass.state, "running");
});

test("bundle-manager：支持 Range 断点续传下载、SHA-256 校验与错误拦截、本地导入和卸载", async (t) => {
  const dir = tempDir("asr-bundle-mgr");
  t.after(() => cleanup(dir));
  const { archivePath, bytes, sha256 } = makeFakeBundleArchive(dir);

  let advertisedSha = sha256;
  let rangeRequests = 0;
  const httpServer = createHttpServer((req, res) => {
    if (req.url === "/v1/assets/asr/manifest.json") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({
        schema_version: 1,
        model: { name: "SenseVoice-Small (int8) + Silero-VAD" },
        bundles: {
          "darwin-arm64": {
            version: "1.2.3",
            filename: "fake-asr-bundle.tar.gz",
            format: "tar.gz",
            size_bytes: bytes.length,
            sha256: advertisedSha,
          },
        },
      }));
      return;
    }
    if (req.url === "/v1/assets/asr/fake-asr-bundle.tar.gz") {
      const range = req.headers.range;
      if (range) {
        rangeRequests += 1;
        const m = String(range).match(/^bytes=(\d+)-$/);
        const start = m ? Number(m[1]) : 0;
        const slice = bytes.subarray(start);
        res.writeHead(206, {
          "content-type": "application/gzip",
          "content-range": `bytes ${start}-${bytes.length - 1}/${bytes.length}`,
          "content-length": String(slice.length),
        });
        res.end(slice);
        return;
      }
      res.writeHead(200, { "content-length": String(bytes.length) });
      res.end(bytes);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  t.after(() => httpServer.close());
  const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;

  const asrDir = join(dir, "user-asr");
  const mgr = createAsrBundleManager({ asrDir, platform: "darwin", arch: "arm64" });
  assert.equal(mgr.getInstalledInfo().installed, false);

  // 预设半截 .part 文件，验证 Range 续传
  mkdirSync(join(asrDir, ".download"), { recursive: true });
  writeFileSync(join(asrDir, ".download", "fake-asr-bundle.tar.gz.part"), bytes.subarray(0, 64));

  const installed = await mgr.downloadAndInstall({ baseUrl });
  assert.equal(installed.installed, true);
  assert.equal(installed.version, "1.2.3");
  assert.equal(rangeRequests, 1);

  // 卸载
  const unRes = mgr.uninstall();
  assert.equal(unRes.ok, true);
  assert.equal(mgr.getInstalledInfo().installed, false);

  // SHA-256 篡改失败不得安装
  advertisedSha = "0".repeat(64);
  await assert.rejects(() => mgr.downloadAndInstall({ baseUrl }), /SHA-256/);
  assert.equal(mgr.getInstalledInfo().installed, false);

  // 本地归档导入
  const imported = await mgr.installFromArchive(archivePath);
  assert.equal(imported.installed, true);
});

test("controller + worker (mock)：模拟 PCM 音频流经 worker 识别并落库为 source='asr'", async (t) => {
  const dir = tempDir("asr-e2e-mock");
  t.after(() => cleanup(dir));
  const { archivePath } = makeFakeBundleArchive(dir);

  const store = createStore();
  let nowMs = Date.now();
  const app = createApp({ store, clock: { now: () => nowMs } });
  const srv = await startServer(app);
  t.after(() => srv.close());

  const url = "https://www.bilibili.com/video/BV1wcxi6zEsG/";
  const contentId = contentIdFor("bilibili", canonicalizeUrl(url));
  await callHttp(srv.url, "POST", "/api/ingest", {
    session_id: "s-asr",
    page_context: "video_related",
    url,
    observed_at: nowMs,
    cards: [],
    page: { title: "语音测试视频", url, author: "UP", desc: "", comments: [], duration_s: 300 },
  });
  await callHttp(srv.url, "POST", "/api/playback-state", {
    session_id: "s-asr",
    url,
    bvid: "BV1wcxi6zEsG",
    title: "语音测试视频",
    current_time: 10,
    duration_s: 300,
    playback_rate: 1,
    paused: false,
    muted: false,
    visible: true,
    has_cc_subtitle: false,
    audible_tabs: 1,
  });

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
    ingestAsrSegments: async ({ sessionId, url: targetUrl, segments, durationS }) => {
      return callHttp(srv.url, "POST", "/api/ingest", {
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
      });
    },
  };

  let fakeCap = null;
  const controller = createAsrController({
    bundleManager: mgr,
    configStore: fakeConfigStore,
    serverHost: fakeServerHost,
    nativeAudioDir: dir,
    platform: "darwin",
    arch: process.arch,
    extraWorkerEnv: { AI_WATCHER_ASR_MOCK: "1" },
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

  await controller.tick();
  assert.equal(controller.getState().running, true);
  assert.ok(fakeCap);

  // 构造 0.4 秒正弦波（人声段）+ 0.3 秒静音触发 mock VAD 切段
  const speechSamples = 16000 * 0.4;
  const silenceSamples = 16000 * 0.3;
  const pcm = Buffer.alloc((speechSamples + silenceSamples) * 4);
  for (let i = 0; i < speechSamples; i += 1) {
    pcm.writeFloatLE(0.25 * Math.sin((2 * Math.PI * 440 * i) / 16000), i * 4);
  }
  fakeCap.stdout.write(pcm);

  for (let i = 0; i < 40; i += 1) {
    if (store.getSegments(contentId).length > 0) break;
    await new Promise((r) => setTimeout(r, 50));
  }

  const segs = store.getSegments(contentId);
  assert.equal(segs.length, 1);
  assert.equal(segs[0].source, "asr");
  assert.match(segs[0].text, /模拟本地语音转写片段/);
  assert.ok(segs[0].t >= 10);
});

test("worker.mjs：调用 vad.front(false) 兼容 Electron V8 Sandbox 禁用 External Buffer", () => {
  const src = readFileSync(new URL("../../desktop/src/asr/worker.mjs", import.meta.url), "utf8");
  assert.match(src, /vad\.front\(\s*false\s*\)/, "Electron 环境下必须传 false 避免 External buffers are not allowed");
});
