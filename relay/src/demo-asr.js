// 管理在线体验站唯一的常驻 ASR 子进程（懒启动 + 串行队列 + 并发/时长护栏）。
import { fork } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const WORKER_PATH = fileURLToPath(new URL("./demo-asr-worker.js", import.meta.url));
const IDLE_SESSION_TTL_MS = 120_000;
const REQUEST_TIMEOUT_MS = 20_000;
const INIT_TIMEOUT_MS = 30_000;
const MAX_CHUNK_BASE64_LEN = 700_000; // 约 512 KB 原始 PCM

function findModelPaths(config) {
  const runtimeDir = config.demoAsrRuntimeDir || "";
  const candidateModelDirs = [
    config.demoAsrModelDir || "",
    runtimeDir ? join(runtimeDir, "models") : "",
    config.asrDir ? join(config.asrDir, "models") : "",
    config.asrDir || "",
  ].filter(Boolean);

  for (const dir of candidateModelDirs) {
    const asrModelCandidates = [
      join(dir, "model.int8.onnx"),
      join(dir, "sense-voice", "model.int8.onnx"),
    ];
    const asrTokensCandidates = [
      join(dir, "tokens.txt"),
      join(dir, "sense-voice", "tokens.txt"),
    ];
    const vadCandidates = [
      join(dir, "silero_vad.onnx"),
      join(dir, "vad", "silero_vad.onnx"),
    ];
    const asrModel = asrModelCandidates.find((p) => existsSync(p)) || "";
    const asrTokens = asrTokensCandidates.find((p) => existsSync(p)) || "";
    const vadModel = vadCandidates.find((p) => existsSync(p)) || "";
    if (asrModel && asrTokens && vadModel) {
      return { asrModel, asrTokens, vadModel };
    }
  }
  return null;
}

function hasSherpaRuntime(runtimeDir) {
  if (!runtimeDir) return false;
  return existsSync(join(runtimeDir, "node_modules", "sherpa-onnx-node"))
    || existsSync(join(runtimeDir, "sherpa-onnx-node"));
}

export function createDemoAsrManager({ config, now = () => Date.now() } = {}) {
  const maxConcurrent = config.demoAsrMaxConcurrent ?? 2;
  const maxSeconds = config.demoAsrMaxSeconds ?? 180;

  let worker = null;
  let workerReady = false;
  let workerInitPromise = null;
  let nextReqId = 1;
  const pending = new Map();
  const activeSessions = new Map(); // sessionId -> { lastAt, audioSeconds }
  let queue = Promise.resolve();
  let closed = false;

  function detectAvailability() {
    if (process.env.AI_WATCHER_DEMO_ASR_MOCK === "1") {
      return { available: true, mock: true, paths: null };
    }
    const runtimeDir = config.demoAsrRuntimeDir || "";
    if (!hasSherpaRuntime(runtimeDir)) {
      return { available: false, mock: false, reason: "runtime_missing" };
    }
    const models = findModelPaths(config);
    if (!models) {
      return { available: false, mock: false, reason: "models_missing" };
    }
    return {
      available: true,
      mock: false,
      paths: { runtimeDir, ...models },
    };
  }

  function status() {
    pruneIdleSessions();
    const avail = detectAvailability();
    return {
      available: avail.available && !closed,
      mock: avail.mock,
      max_concurrent: maxConcurrent,
      active_sessions: activeSessions.size,
      max_seconds: maxSeconds,
      reason: avail.available ? null : (avail.reason ?? "unavailable"),
    };
  }

  function rejectAllPending(err) {
    for (const [, waiter] of pending) {
      clearTimeout(waiter.timer);
      waiter.reject(err);
    }
    pending.clear();
  }

  function pruneIdleSessions() {
    const cutoff = now() - IDLE_SESSION_TTL_MS;
    for (const [sid, info] of activeSessions) {
      if (info.lastAt < cutoff) {
        activeSessions.delete(sid);
        if (worker && workerReady) {
          try { worker.send({ type: "close", sessionId: sid }); } catch {}
        }
      }
    }
  }

  async function ensureWorker() {
    if (closed) return { ok: false, code: "asr_closed", message: "语音识别服务已关闭" };
    const avail = detectAvailability();
    if (!avail.available) {
      return { ok: false, code: "asr_unavailable", message: "当前服务器未启用在线听声识别，可粘贴文稿试玩或体验精选示例" };
    }
    if (worker && workerReady) return { ok: true };
    if (workerInitPromise) return workerInitPromise;

    workerInitPromise = new Promise((resolve) => {
      const child = fork(WORKER_PATH, [], {
        env: { ...process.env },
        stdio: ["ignore", "ignore", "pipe", "ipc"],
      });
      worker = child;
      workerReady = false;
      let settled = false;

      const finish = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(initTimer);
        workerInitPromise = null;
        resolve(result);
      };

      const initTimer = setTimeout(() => {
        try { child.kill("SIGKILL"); } catch {}
        if (worker === child) worker = null;
        finish({ ok: false, code: "asr_init_timeout", message: "语音识别引擎启动超时" });
      }, INIT_TIMEOUT_MS);
      initTimer.unref?.();

      child.stderr?.on("data", (chunk) => {
        const line = String(chunk ?? "").trim();
        if (line) console.warn("[demo-asr]", line.slice(0, 240));
      });

      child.on("message", (msg) => {
        if (!msg || typeof msg !== "object") return;
        if (msg.type === "ready") {
          workerReady = true;
          finish({ ok: true });
          return;
        }
        if (msg.type === "reply" && msg.reqId != null) {
          const waiter = pending.get(msg.reqId);
          if (!waiter) return;
          pending.delete(msg.reqId);
          clearTimeout(waiter.timer);
          waiter.resolve(msg);
        }
      });

      child.on("exit", () => {
        if (worker === child) {
          worker = null;
          workerReady = false;
        }
        activeSessions.clear();
        rejectAllPending(new Error("asr_worker_exited"));
        finish({ ok: false, code: "asr_worker_exited", message: "语音识别服务暂时异常，请重试" });
      });

      child.on("error", (err) => {
        if (worker === child) {
          worker = null;
          workerReady = false;
        }
        rejectAllPending(err);
        finish({ ok: false, code: "asr_init_failed", message: "语音识别引擎启动失败" });
      });

      child.send({
        type: "init",
        mock: avail.mock,
        sampleRate: 16000,
        maxConcurrent,
        numThreads: 2,
        paths: avail.paths,
      });
    });

    return workerInitPromise;
  }

  function sendRequest(payload, timeoutMs = REQUEST_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
      if (!worker || !workerReady) {
        reject(new Error("asr_worker_not_ready"));
        return;
      }
      const reqId = nextReqId++;
      const timer = setTimeout(() => {
        pending.delete(reqId);
        reject(new Error("asr_timeout"));
      }, timeoutMs);
      timer.unref?.();
      pending.set(reqId, { resolve, reject, timer });
      try {
        worker.send({ ...payload, reqId });
      } catch (err) {
        pending.delete(reqId);
        clearTimeout(timer);
        reject(err);
      }
    });
  }

  function enqueue(fn) {
    const task = queue.then(fn, fn);
    queue = task.then(() => undefined, () => undefined);
    return task;
  }

  async function processChunk({ sessionId, pcmBase64, sampleRate = 16000, flush = false }) {
    if (!sessionId) return { ok: false, code: "invalid_session", message: "会话标识无效" };
    if (typeof pcmBase64 !== "string" || pcmBase64.length > MAX_CHUNK_BASE64_LEN) {
      return { ok: false, code: "invalid_audio", message: "音频切片格式无效或过大" };
    }
    if (sampleRate !== 16000) {
      return { ok: false, code: "invalid_audio", message: "仅支持 16kHz 单声道音频切片" };
    }

    return enqueue(async () => {
      pruneIdleSessions();
      const existing = activeSessions.get(sessionId);
      if (!existing && activeSessions.size >= maxConcurrent) {
        return { ok: false, code: "asr_busy", message: "当前听声人数较多，请稍后再试" };
      }
      if (existing && existing.audioSeconds >= maxSeconds) {
        const flushed = await sendRequest({ type: "flush", sessionId }).catch(() => ({ ok: true, segments: [], audio_seconds: existing.audioSeconds }));
        activeSessions.delete(sessionId);
        return {
          ok: true,
          segments: flushed.segments ?? [],
          audio_seconds: Math.max(existing.audioSeconds, Number(flushed.audio_seconds) || 0),
          limit_reached: true,
        };
      }

      const ready = await ensureWorker();
      if (!ready.ok) return ready;

      const byteLen = Math.floor((pcmBase64.length * 3) / 4);
      const estAddSec = Math.max(0, byteLen / 32000);
      const willReachLimit = ((existing?.audioSeconds ?? 0) + estAddSec) >= maxSeconds;

      try {
        const reply = await sendRequest({
          type: "chunk",
          sessionId,
          pcmBase64,
          flush: flush || willReachLimit,
        });
        if (!reply.ok) {
          return { ok: false, code: reply.code ?? "asr_error", message: reply.message ?? "语音识别失败" };
        }
        const audioSeconds = Math.max(existing?.audioSeconds ?? 0, Number(reply.audio_seconds) || 0);
        if (flush || willReachLimit || audioSeconds >= maxSeconds) {
          if (willReachLimit || audioSeconds >= maxSeconds) {
            await sendRequest({ type: "close", sessionId }).catch(() => {});
          }
          activeSessions.delete(sessionId);
          return {
            ok: true,
            segments: reply.segments ?? [],
            audio_seconds: audioSeconds,
            limit_reached: willReachLimit || audioSeconds >= maxSeconds,
          };
        }
        activeSessions.set(sessionId, { lastAt: now(), audioSeconds });
        return {
          ok: true,
          segments: reply.segments ?? [],
          audio_seconds: audioSeconds,
          limit_reached: false,
        };
      } catch (err) {
        return { ok: false, code: "asr_error", message: err?.message === "asr_timeout" ? "语音识别响应超时" : "语音识别暂时异常" };
      }
    });
  }

  async function stopSession(sessionId) {
    if (!sessionId) return { ok: true, segments: [], audio_seconds: 0 };
    return enqueue(async () => {
      const had = activeSessions.has(sessionId);
      const prevSec = activeSessions.get(sessionId)?.audioSeconds ?? 0;
      activeSessions.delete(sessionId);
      if (!had || !worker || !workerReady) {
        return { ok: true, segments: [], audio_seconds: prevSec };
      }
      try {
        const reply = await sendRequest({ type: "flush", sessionId });
        return {
          ok: true,
          segments: reply.segments ?? [],
          audio_seconds: Math.max(prevSec, Number(reply.audio_seconds) || 0),
        };
      } catch {
        return { ok: true, segments: [], audio_seconds: prevSec };
      }
    });
  }

  function close() {
    closed = true;
    activeSessions.clear();
    rejectAllPending(new Error("asr_closed"));
    if (worker) {
      const child = worker;
      worker = null;
      workerReady = false;
      try { child.send({ type: "shutdown" }); } catch {}
      setTimeout(() => { try { child.kill("SIGKILL"); } catch {} }, 800).unref?.();
    }
  }

  return {
    status,
    processChunk,
    stopSession,
    close,
  };
}
