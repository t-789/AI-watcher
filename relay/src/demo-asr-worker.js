// 在线体验站单进程常驻 ASR Worker：共享一份 OfflineRecognizer，按 sessionId 隔离 Silero-VAD。
// 音频仅在内存中处理，推理结束立即释放，绝不落盘。
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const DEFAULT_SAMPLE_RATE = 16000;
const CHUNK_SAMPLES = 512;

let sampleRate = DEFAULT_SAMPLE_RATE;
let sherpa = null;
let recognizer = null;
let vadModelPath = "";
let mockMode = process.env.AI_WATCHER_DEMO_ASR_MOCK === "1";
let initialized = false;
let maxConcurrent = 2;

const sessions = new Map(); // sessionId -> { vad, totalSamples, pendingFloat, mockSpeaking, mockStartSample, mockSilenceChunks, mockSeq }

function send(msg) {
  if (typeof process.send === "function") {
    process.send(msg);
  }
}

function cleanTranscriptText(raw) {
  return String(raw ?? "")
    .replace(/<\|[^|>]+\|>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function loadSherpaModule(runtimeDir) {
  const require = createRequire(import.meta.url);
  const candidates = [
    join(runtimeDir, "node_modules", "sherpa-onnx-node", "sherpa-onnx.js"),
    join(runtimeDir, "node_modules", "sherpa-onnx-node", "index.js"),
    join(runtimeDir, "node_modules", "sherpa-onnx-node"),
    join(runtimeDir, "sherpa-onnx-node"),
  ];
  for (const cand of candidates) {
    if (existsSync(cand)) {
      return require(cand);
    }
  }
  throw new Error(`未找到 sherpa-onnx-node 模块（runtimeDir=${runtimeDir}）`);
}

function createVadInstance() {
  if (mockMode) return null;
  const vadConfig = {
    sileroVad: {
      model: vadModelPath,
      threshold: 0.5,
      minSilenceDuration: 0.5,
      minSpeechDuration: 0.25,
      maxSpeechDuration: 15,
      windowSize: CHUNK_SAMPLES,
    },
    sampleRate,
    debug: 0,
  };
  return typeof sherpa.Vad === "function"
    ? new sherpa.Vad(vadConfig, 60)
    : new sherpa.VoiceActivityDetector(vadConfig, 60);
}

function getOrCreateSession(sessionId) {
  let st = sessions.get(sessionId);
  if (st) return st;
  if (sessions.size >= maxConcurrent) return null;
  st = {
    vad: createVadInstance(),
    totalSamples: 0,
    pendingFloat: [],
    mockSpeaking: false,
    mockStartSample: 0,
    mockSilenceChunks: 0,
    mockSeq: 0,
  };
  sessions.set(sessionId, st);
  return st;
}

function destroySession(sessionId) {
  const st = sessions.get(sessionId);
  if (!st) return;
  sessions.delete(sessionId);
  try {
    st.vad?.free?.();
  } catch {}
}

function decodeInt16Base64ToFloats(pcmBase64) {
  if (typeof pcmBase64 !== "string" || !pcmBase64) return [];
  const buf = Buffer.from(pcmBase64, "base64");
  const sampleCount = Math.floor(buf.length / 2);
  const out = new Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) {
    const val = buf.readInt16LE(i * 2);
    out[i] = val / 32768;
  }
  return out;
}

function toSec(samples) {
  return Math.round((samples / sampleRate) * 10) / 10;
}

function drainVadSegments(st, segments) {
  if (!st.vad || !recognizer) return;
  while (!st.vad.isEmpty()) {
    const seg = st.vad.front(false);
    st.vad.pop();
    const samples = seg?.samples;
    if (!samples || !samples.length) continue;
    const startSample = Number.isFinite(seg.start) ? seg.start : Math.max(0, st.totalSamples - samples.length);
    const endSample = startSample + samples.length;
    const stream = recognizer.createStream();
    let rawText = "";
    try {
      try {
        stream.acceptWaveform({ sampleRate, samples });
      } catch {
        stream.acceptWaveform(sampleRate, samples);
      }
      recognizer.decode(stream);
      const res = recognizer.getResult(stream);
      rawText = res?.text ?? "";
    } finally {
      if (typeof stream.free === "function") stream.free();
    }
    const text = cleanTranscriptText(rawText);
    if (text && text.length >= 2) {
      const t = toSec(startSample);
      segments.push({ t, t_end: Math.max(t, toSec(endSample)), text, source: "asr" });
    }
  }
}

function handleMockChunk(st, chunk, chunkStartSample, segments) {
  let sumSq = 0;
  for (let i = 0; i < chunk.length; i += 1) sumSq += chunk[i] * chunk[i];
  const rms = Math.sqrt(sumSq / chunk.length);
  if (rms > 0.01) {
    if (!st.mockSpeaking) {
      st.mockSpeaking = true;
      st.mockStartSample = chunkStartSample;
    }
    st.mockSilenceChunks = 0;
  } else if (st.mockSpeaking) {
    st.mockSilenceChunks += 1;
    if (st.mockSilenceChunks >= 4) {
      const endSample = chunkStartSample;
      st.mockSpeaking = false;
      st.mockSilenceChunks = 0;
      if (endSample - st.mockStartSample >= sampleRate * 0.2) {
        st.mockSeq += 1;
        const t = toSec(st.mockStartSample);
        segments.push({
          t,
          t_end: Math.max(t, toSec(endSample)),
          text: `在线听声识别示例语句 ${st.mockSeq}`,
          source: "asr",
        });
      }
    }
  }
}

function ingestChunk(st, floats, segments) {
  for (let i = 0; i < floats.length; i += 1) st.pendingFloat.push(floats[i]);
  while (st.pendingFloat.length >= CHUNK_SAMPLES) {
    const chunkArr = st.pendingFloat.splice(0, CHUNK_SAMPLES);
    const chunk = Float32Array.from(chunkArr);
    const chunkStartSample = st.totalSamples;
    st.totalSamples += CHUNK_SAMPLES;
    if (mockMode) {
      handleMockChunk(st, chunk, chunkStartSample, segments);
    } else if (st.vad && recognizer) {
      st.vad.acceptWaveform(chunk);
      drainVadSegments(st, segments);
    }
  }
}

function flushSession(st, segments) {
  if (mockMode) {
    if (st.pendingFloat.length > 0) {
      const padded = new Float32Array(CHUNK_SAMPLES);
      for (let i = 0; i < st.pendingFloat.length; i += 1) padded[i] = st.pendingFloat[i];
      const chunkStartSample = st.totalSamples;
      st.totalSamples += st.pendingFloat.length;
      st.pendingFloat = [];
      handleMockChunk(st, padded, chunkStartSample, segments);
    }
    if (st.mockSpeaking) {
      const endSample = st.totalSamples;
      const startSample = st.mockStartSample;
      st.mockSpeaking = false;
      st.mockSilenceChunks = 0;
      if (endSample - startSample >= sampleRate * 0.15) {
        st.mockSeq += 1;
        const t = toSec(startSample);
        segments.push({
          t,
          t_end: Math.max(t, toSec(endSample)),
          text: `在线听声识别示例语句 ${st.mockSeq}`,
          source: "asr",
        });
      }
    }
    return;
  }
  if (!st.vad || !recognizer) {
    st.pendingFloat = [];
    return;
  }
  if (st.pendingFloat.length > 0) {
    const padded = new Float32Array(CHUNK_SAMPLES);
    for (let i = 0; i < st.pendingFloat.length; i += 1) padded[i] = st.pendingFloat[i];
    st.totalSamples += st.pendingFloat.length;
    st.pendingFloat = [];
    st.vad.acceptWaveform(padded);
  }
  if (typeof st.vad.flush === "function") st.vad.flush();
  drainVadSegments(st, segments);
}

function initEngine(msg) {
  sampleRate = Number.isFinite(msg.sampleRate) && msg.sampleRate >= 8000 ? Math.round(msg.sampleRate) : DEFAULT_SAMPLE_RATE;
  maxConcurrent = Number.isInteger(msg.maxConcurrent) && msg.maxConcurrent >= 1 ? msg.maxConcurrent : 2;
  if (mockMode || msg.mock === true) {
    mockMode = true;
    initialized = true;
    send({ type: "ready", mock: true });
    return;
  }
  const paths = msg.paths || {};
  vadModelPath = paths.vadModel;
  sherpa = loadSherpaModule(paths.runtimeDir);
  const threads = Number.isInteger(msg.numThreads) && msg.numThreads > 0 ? msg.numThreads : 2;
  const recogConfig = {
    featConfig: { sampleRate, featureDim: 80 },
    modelConfig: {
      senseVoice: {
        model: paths.asrModel,
        language: "auto",
        useInverseTextNormalization: 1,
      },
      tokens: paths.asrTokens,
      numThreads: threads,
      provider: "cpu",
      debug: 0,
    },
  };
  recognizer = typeof sherpa.OfflineRecognizer === "function"
    ? new sherpa.OfflineRecognizer(recogConfig)
    : sherpa.createOfflineRecognizer(recogConfig);
  initialized = true;
  send({ type: "ready", mock: false });
}

process.on("message", (msg) => {
  if (!msg || typeof msg !== "object") return;
  const reqId = msg.reqId ?? null;
  try {
    if (msg.type === "init") {
      initEngine(msg);
      return;
    }
    if (!initialized) {
      send({ type: "reply", reqId, ok: false, code: "asr_not_ready", message: "语音识别尚未就绪" });
      return;
    }
    if (msg.type === "chunk") {
      const sessionId = String(msg.sessionId ?? "");
      if (!sessionId) {
        send({ type: "reply", reqId, ok: false, code: "invalid_session", message: "会话标识无效" });
        return;
      }
      const st = getOrCreateSession(sessionId);
      if (!st) {
        send({ type: "reply", reqId, ok: false, code: "asr_busy", message: "当前听声人数较多，请稍后再试" });
        return;
      }
      const segments = [];
      const floats = decodeInt16Base64ToFloats(msg.pcmBase64);
      ingestChunk(st, floats, segments);
      if (msg.flush === true) flushSession(st, segments);
      send({
        type: "reply",
        reqId,
        ok: true,
        segments,
        audio_seconds: toSec(st.totalSamples + st.pendingFloat.length),
      });
      return;
    }
    if (msg.type === "flush") {
      const sessionId = String(msg.sessionId ?? "");
      const st = sessions.get(sessionId);
      const segments = [];
      let audioSeconds = 0;
      if (st) {
        flushSession(st, segments);
        audioSeconds = toSec(st.totalSamples);
      }
      destroySession(sessionId);
      send({ type: "reply", reqId, ok: true, segments, audio_seconds: audioSeconds });
      return;
    }
    if (msg.type === "close") {
      destroySession(String(msg.sessionId ?? ""));
      send({ type: "reply", reqId, ok: true });
      return;
    }
    if (msg.type === "shutdown") {
      for (const sessionId of [...sessions.keys()]) destroySession(sessionId);
      try { recognizer?.free?.(); } catch {}
      process.exit(0);
    }
  } catch (error) {
    send({ type: "reply", reqId, ok: false, code: "asr_error", message: String(error?.message ?? error) });
  }
});
