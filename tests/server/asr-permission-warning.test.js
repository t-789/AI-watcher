// 静音提示防抖（2026-12-20 本地语音转写提示闪烁排查）：
// 音频采集器静音 4 秒发的 silence_warning 不能立刻变成“需要系统权限”，
// 需持续静音超过宽限期才提示；中途恢复声音（audio_active）则清除。
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { createAsrController } from "../../desktop/src/asr/controller.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeFakeChild() {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.exitCode = null;
  child.send = (msg) => {
    if (msg?.type === "shutdown") {
      setImmediate(() => { child.exitCode = 0; child.emit("exit", 0); });
    }
  };
  child.kill = () => { child.exitCode = 0; child.stdout.end?.(); child.emit("exit", 0); };
  return child;
}

function createEnv({ silenceGraceMs = 60 } = {}) {
  let capture = null;
  let worker = null;
  const playback = () => ({
    bvid: "BV1wcxi6zEsG", visible: true, paused: false, muted: false, has_cc_subtitle: false,
    audible_tabs: 1, playback_rate: 1, received_at: Date.now(),
  });
  const controller = createAsrController({
    bundleManager: { getInstalledInfo: () => ({ installed: true, version: "1.0.0", paths: { runtimeDir: "/tmp" } }) },
    configStore: { getLightConfig: () => ({ asr: { enabled: true, mirrorUrlOverride: "" }, relay: { effectiveUrl: "" } }), updateAsr() {} },
    serverHost: {
      syncAsrStatus: async () => ({ ok: true, data: { ok: true, paused: false, playback_state: playback() } }),
      ingestAsrSegments: async () => ({ ok: true, data: { transcript: { stored: true } } }),
    },
    nativeAudioDir: "/tmp",
    platform: "darwin",
    arch: "arm64",
    silenceGraceMs,
    forkWorkerFn: () => { worker = makeFakeChild(); return worker; },
    spawnCaptureFn: () => { capture = makeFakeChild(); return capture; },
  });
  return { controller, capture: () => capture, worker: () => worker };
}

async function emitEvent(env, payload) {
  env.capture().stderr.write(JSON.stringify(payload) + "\n");
  await sleep(10);
}

test("短暂静音不切到 permission_needed；持续静音超过宽限期才提示，恢复声音后回到 running", async (t) => {
  const env = createEnv({ silenceGraceMs: 60 });
  t.after(() => env.controller.stop());
  await env.controller.tick();
  assert.equal(env.controller.getState().state, "running");
  assert.equal(env.controller.getState().running, true);

  await emitEvent(env, { event: "silence_warning" });
  await env.controller.tick();
  assert.equal(env.controller.getState().state, "running", "刚收到静音警告不立即改权限提示");

  await sleep(80);
  await env.controller.tick();
  assert.equal(env.controller.getState().state, "permission_needed");
  assert.equal(env.controller.getState().running, false);

  await emitEvent(env, { event: "audio_active" });
  await env.controller.tick();
  assert.equal(env.controller.getState().state, "running");
  assert.equal(env.controller.getState().running, true);
});

test("静音后在宽限期内恢复声音，不产生 permission_needed 闪烁", async (t) => {
  const env = createEnv({ silenceGraceMs: 80 });
  t.after(() => env.controller.stop());
  await env.controller.tick();
  await emitEvent(env, { event: "silence_warning" });
  await sleep(20);
  await emitEvent(env, { event: "audio_active" });
  await sleep(120);
  await env.controller.tick();
  assert.equal(env.controller.getState().state, "running");
  assert.equal(env.controller.getState().running, true);
});
