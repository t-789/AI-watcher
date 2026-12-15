import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const DEFAULT_SAMPLE_RATE = 16000;
const CHUNK_SAMPLES = 512;

let sampleRate = DEFAULT_SAMPLE_RATE;
let vad = null;
let recognizer = null;
let initialized = false;
let mockMode = process.env.AI_WATCHER_ASR_MOCK === "1";

let totalSamples = 0;
let anchor = null; // { url, bvid, title, durationS, sessionId, currentTime, playbackRate, sample }
let leftover = Buffer.alloc(0);
let pendingFloat = [];

// mock 模式内部状态
let mockSpeaking = false;
let mockStartSample = 0;
let mockSilenceChunks = 0;
let mockSeq = 0;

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

function sampleToMediaTime(sampleIndex) {
  if (!anchor || !Number.isFinite(anchor.currentTime)) return 0;
  const deltaSamples = sampleIndex - anchor.sample;
  const deltaSec = (deltaSamples / sampleRate) * (anchor.playbackRate || 1);
  let t = anchor.currentTime + deltaSec;
  if (t < 0) t = 0;
  if (Number.isFinite(anchor.durationS) && anchor.durationS > 0 && t > anchor.durationS) {
    t = anchor.durationS;
  }
  return Math.round(t * 10) / 10;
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

function initEngine(msg) {
  sampleRate = Number.isFinite(msg.sampleRate) && msg.sampleRate >= 8000 ? msg.sampleRate : DEFAULT_SAMPLE_RATE;
  if (mockMode) {
    initialized = true;
    send({ type: "ready", mock: true });
    drainStdin();
    return;
  }
  const paths = msg.paths || {};
  const sherpa = loadSherpaModule(paths.runtimeDir);
  const threads = Number.isInteger(msg.numThreads) && msg.numThreads > 0 ? msg.numThreads : 2;

  const recogConfig = {
    featConfig: {
      sampleRate,
      featureDim: 80,
    },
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

  const vadConfig = {
    sileroVad: {
      model: paths.vadModel,
      threshold: 0.5,
      minSilenceDuration: 0.5,
      minSpeechDuration: 0.25,
      maxSpeechDuration: 15,
      windowSize: CHUNK_SAMPLES,
    },
    sampleRate,
    debug: 0,
  };
  vad = typeof sherpa.Vad === "function"
    ? new sherpa.Vad(vadConfig, 60)
    : new sherpa.VoiceActivityDetector(vadConfig, 60);
  initialized = true;
  send({ type: "ready", mock: false });
  drainStdin();
}

function resetStream(msg) {
  totalSamples = 0;
  anchor = {
    url: msg.url || "",
    bvid: msg.bvid || "",
    title: msg.title || "",
    durationS: Number.isFinite(msg.durationS) ? msg.durationS : null,
    sessionId: msg.sessionId || null,
    currentTime: Number.isFinite(msg.currentTime) ? msg.currentTime : 0,
    playbackRate: Number.isFinite(msg.playbackRate) && msg.playbackRate > 0 ? msg.playbackRate : 1,
    sample: 0,
  };
  pendingFloat = [];
  leftover = Buffer.alloc(0);
  mockSpeaking = false;
  mockSilenceChunks = 0;
  if (vad) {
    try {
      if (typeof vad.reset === "function") vad.reset();
      else if (typeof vad.clear === "function") vad.clear();
    } catch {}
  }
  drainStdin();
}

function syncAnchor(msg) {
  if (!anchor || anchor.bvid !== msg.bvid) {
    resetStream(msg);
    return;
  }
  anchor.url = msg.url || anchor.url;
  anchor.title = msg.title || anchor.title;
  if (msg.sessionId) anchor.sessionId = msg.sessionId;
  if (Number.isFinite(msg.durationS)) anchor.durationS = msg.durationS;
  if (Number.isFinite(msg.currentTime)) {
    anchor.currentTime = msg.currentTime;
    anchor.sample = totalSamples;
  }
  if (Number.isFinite(msg.playbackRate) && msg.playbackRate > 0) {
    anchor.playbackRate = msg.playbackRate;
  }
}

function emitSegment(startSample, endSample, text) {
  if (!text || text.length < 2 || !anchor?.url) return;
  const t = sampleToMediaTime(startSample);
  const tEnd = Math.max(t, sampleToMediaTime(endSample));
  send({
    type: "segment",
    url: anchor.url,
    bvid: anchor.bvid,
    title: anchor.title,
    durationS: anchor.durationS,
    sessionId: anchor.sessionId || null,
    t,
    t_end: tEnd,
    text,
  });
}

function handleMockChunk(chunk, chunkStartSample) {
  let sumSq = 0;
  for (let i = 0; i < chunk.length; i += 1) {
    sumSq += chunk[i] * chunk[i];
  }
  const rms = Math.sqrt(sumSq / chunk.length);
  if (rms > 0.01) {
    if (!mockSpeaking) {
      mockSpeaking = true;
      mockStartSample = chunkStartSample;
    }
    mockSilenceChunks = 0;
  } else if (mockSpeaking) {
    mockSilenceChunks += 1;
    if (mockSilenceChunks >= 6) {
      const endSample = chunkStartSample;
      mockSpeaking = false;
      mockSilenceChunks = 0;
      if (anchor?.url && endSample - mockStartSample >= sampleRate * 0.2) {
        mockSeq += 1;
        emitSegment(mockStartSample, endSample, `模拟本地语音转写片段 ${mockSeq}`);
      }
    }
  }
}

function drainVadSegments() {
  if (!vad || !recognizer) return;
  while (!vad.isEmpty()) {
    // Electron V8 Sandbox 禁止 N-API External Buffer，必须传 false 复制为普通 Float32Array
    const seg = vad.front(false);
    vad.pop();
    const samples = seg?.samples;
    if (!samples || !samples.length) continue;
    const startSample = Number.isFinite(seg.start) ? seg.start : Math.max(0, totalSamples - samples.length);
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
    emitSegment(startSample, endSample, text);
  }
}

function handleRealChunk(chunk) {
  if (!vad || !recognizer) return;
  vad.acceptWaveform(chunk);
  drainVadSegments();
}

function flushStream() {
  drainStdin();
  leftover = Buffer.alloc(0);
  if (mockMode) {
    if (pendingFloat.length > 0) {
      const padded = new Float32Array(CHUNK_SAMPLES);
      for (let i = 0; i < pendingFloat.length; i += 1) padded[i] = pendingFloat[i];
      const chunkStartSample = totalSamples;
      totalSamples += pendingFloat.length;
      pendingFloat = [];
      handleMockChunk(padded, chunkStartSample);
    }
    if (mockSpeaking) {
      const endSample = totalSamples;
      const startSample = mockStartSample;
      mockSpeaking = false;
      mockSilenceChunks = 0;
      if (anchor?.url && endSample - startSample >= sampleRate * 0.2) {
        mockSeq += 1;
        emitSegment(startSample, endSample, `模拟本地语音转写片段 ${mockSeq}`);
      }
    }
    return;
  }
  if (!vad || !recognizer) {
    pendingFloat = [];
    return;
  }
  if (pendingFloat.length > 0) {
    const padded = new Float32Array(CHUNK_SAMPLES);
    for (let i = 0; i < pendingFloat.length; i += 1) padded[i] = pendingFloat[i];
    totalSamples += pendingFloat.length;
    pendingFloat = [];
    vad.acceptWaveform(padded);
  }
  if (typeof vad.flush === "function") {
    vad.flush();
  }
  drainVadSegments();
}

function ingestPcmBuffer(buf) {
  if (!buf || !buf.length) return;
  const combined = leftover.length ? Buffer.concat([leftover, buf]) : buf;
  const usableBytes = combined.length - (combined.length % 4);
  leftover = combined.subarray(usableBytes);
  if (usableBytes === 0) return;

  const floatCount = usableBytes / 4;
  for (let i = 0; i < floatCount; i += 1) {
    pendingFloat.push(combined.readFloatLE(i * 4));
  }

  while (pendingFloat.length >= CHUNK_SAMPLES) {
    const chunkArr = pendingFloat.splice(0, CHUNK_SAMPLES);
    const chunk = Float32Array.from(chunkArr);
    const chunkStartSample = totalSamples;
    totalSamples += CHUNK_SAMPLES;
    try {
      if (mockMode) handleMockChunk(chunk, chunkStartSample);
      else handleRealChunk(chunk);
    } catch (err) {
      send({ type: "error", message: String(err?.message ?? err) });
    }
  }
}

function drainStdin() {
  if (!initialized || !anchor) return;
  let buf;
  while ((buf = process.stdin.read()) !== null) {
    ingestPcmBuffer(buf);
  }
}

process.stdin.on("readable", drainStdin);

process.on("message", (msg) => {
  if (!msg || typeof msg !== "object") return;
  try {
    if (msg.type === "init") initEngine(msg);
    else if (msg.type === "sync") syncAnchor(msg);
    else if (msg.type === "flush") {
      flushStream();
      send({ type: "flushed", id: msg.id ?? null });
    } else if (msg.type === "reset") resetStream(msg);
    else if (msg.type === "shutdown") {
      flushStream();
      try { recognizer?.free?.(); } catch {}
      try { vad?.free?.(); } catch {}
      if (typeof process.send === "function") {
        try {
          process.send({ type: "flushed", shutdown: true }, undefined, undefined, () => process.exit(0));
          return;
        } catch {}
      }
      process.exit(0);
    }
  } catch (err) {
    send({ type: "error", message: String(err?.message ?? err) });
  }
});
