import { fork, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateAsrGate } from "./gate.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const WORKER_ENTRY = join(HERE, "worker.mjs");
const POLL_MS = 1000;
const WORKER_IDLE_TIMEOUT_MS = 30_000;

export function createAsrController({
  bundleManager,
  configStore,
  serverHost,
  nativeAudioDir,
  platform = process.platform,
  arch = process.arch,
  log = () => {},
  onStateChange = () => {},
  spawnCaptureFn = null,
  forkWorkerFn = null,
  pollIntervalMs = POLL_MS,
  extraWorkerEnv = null,
} = {}) {
  const platformKey = `${platform}-${arch}`;
  const defaultTapPath = join(nativeAudioDir || "", platformKey, platform === "win32" ? "audio-tap.exe" : "audio-tap");
  const supported = platform === "darwin" || platform === "win32";

  let pollTimer = null;
  let polling = false;
  let tickInFlight = false;
  let captureProc = null;
  let workerProc = null;
  let workerReady = false;
  let idleSince = null;
  let permissionWarning = false;
  let activeBvid = null;
  let lastExpectedTime = null;
  let lastSyncAt = 0;

  let downloadController = null;
  let downloadProgress = null; // { phase, receivedBytes, totalBytes, percent, bytesPerSec }
  let lastError = null;
  let gateStatus = { shouldRun: false, state: "not_installed", reason: "尚未下载本地语音增强包" };
  let segmentsCount = 0;
  let currentVideo = null; // { bvid, title, url }

  function resolveCaptureBinary() {
    if (spawnCaptureFn) return "custom-capture";
    return existsSync(defaultTapPath) ? defaultTapPath : null;
  }

  function getEffectiveMirrorUrl() {
    const cfg = configStore.getPublicConfig();
    return cfg.asr?.mirrorUrlOverride || cfg.relay?.effectiveUrl || "";
  }

  function buildStatusPayloadForServer() {
    const info = bundleManager.getInstalledInfo();
    const cfg = configStore.getPublicConfig();
    const effectiveState = permissionWarning && gateStatus.state === "running"
      ? "permission_needed"
      : gateStatus.state;
    const effectiveReason = permissionWarning && gateStatus.state === "running"
      ? "未捕获到浏览器声音，请在系统设置中授予系统音频录制权限"
      : gateStatus.reason;
    return {
      installed: info.installed,
      enabled: cfg.asr?.enabled === true,
      running: gateStatus.shouldRun && !permissionWarning,
      state: effectiveState,
      reason: effectiveReason,
      bvid: currentVideo?.bvid ?? null,
      segments_count: segmentsCount,
    };
  }

  function getState() {
    const info = bundleManager.getInstalledInfo();
    const cfg = configStore.getPublicConfig();
    const capBin = resolveCaptureBinary();
    const effectiveState = permissionWarning && gateStatus.state === "running"
      ? "permission_needed"
      : gateStatus.state;
    const effectiveReason = permissionWarning && gateStatus.state === "running"
      ? "未捕获到浏览器声音，请在系统设置中授予系统音频录制权限"
      : gateStatus.reason;
    return {
      supported: supported && (Boolean(capBin) || !info.installed),
      nativeHelperAvailable: Boolean(capBin),
      platformKey,
      installed: info.installed,
      version: info.version,
      sizeBytes: info.sizeBytes,
      modelName: info.modelName,
      enabled: cfg.asr?.enabled === true,
      mirrorUrlOverride: cfg.asr?.mirrorUrlOverride || "",
      effectiveMirrorUrl: getEffectiveMirrorUrl(),
      downloading: Boolean(downloadController),
      downloadProgress,
      running: gateStatus.shouldRun && !permissionWarning,
      state: effectiveState,
      reason: effectiveReason,
      permissionWarning,
      lastError,
      segmentsCount,
      currentVideo,
    };
  }

  function flushWorker() {
    const proc = workerProc;
    if (!proc || proc.exitCode !== null) return;
    try { proc.send?.({ type: "flush" }); } catch {}
  }

  function stopCaptureProc() {
    const proc = captureProc;
    if (!proc) return;
    captureProc = null;
    try { proc.stdout?.removeAllListeners?.("data"); } catch {}
    try { proc.stdout?.unpipe?.(); } catch {}
    try { proc.kill("SIGTERM"); } catch {}
    setTimeout(() => {
      try { if (proc.exitCode === null) proc.kill("SIGKILL"); } catch {}
    }, 1500).unref?.();
  }

  function stopWorkerProc() {
    const proc = workerProc;
    if (!proc) return;
    workerProc = null;
    workerReady = false;
    try { proc.send?.({ type: "shutdown" }); } catch {}
    setTimeout(() => {
      try { if (proc.exitCode === null) proc.kill("SIGKILL"); } catch {}
    }, 1500).unref?.();
  }

  function ensureWorker(installedInfo) {
    if (workerProc && workerProc.exitCode === null) return workerProc;
    const env = {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      ...(extraWorkerEnv || {}),
    };
    const runtimeDir = installedInfo.paths.runtimeDir;
    const sherpaLib = join(runtimeDir, "node_modules", `sherpa-onnx-${platformKey}`);
    const sherpaNodeLib = join(runtimeDir, "node_modules", "sherpa-onnx-node");
    if (platform === "darwin") {
      env.DYLD_LIBRARY_PATH = [sherpaLib, sherpaNodeLib, env.DYLD_LIBRARY_PATH].filter(Boolean).join(":");
    } else if (platform === "win32") {
      env.PATH = [sherpaLib, sherpaNodeLib, env.PATH].filter(Boolean).join(";");
    }

    const child = forkWorkerFn
      ? forkWorkerFn(WORKER_ENTRY, { env })
      : fork(WORKER_ENTRY, [], {
          env,
          execPath: process.execPath,
          stdio: ["pipe", "ignore", "pipe", "ipc"],
        });

    workerProc = child;
    workerReady = false;
    child.stderr?.setEncoding("utf8").on("data", (chunk) => {
      for (const line of String(chunk).split("\n")) {
        if (line.trim()) log(`[asr:worker] ${line.trim()}`);
      }
    });
    child.on("message", (msg) => {
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "ready") {
        workerReady = true;
      } else if (msg.type === "segment" && msg.url && msg.text) {
        segmentsCount += 1;
        const segSessionId = msg.sessionId
          || (currentVideo?.bvid && currentVideo.bvid === msg.bvid ? currentVideo.sessionId : null)
          || `asr-${msg.bvid || "video"}`;
        void serverHost.ingestAsrSegments({
          sessionId: segSessionId,
          url: msg.url,
          durationS: msg.durationS ?? null,
          segments: [{ t: msg.t, t_end: msg.t_end, text: msg.text, source: "asr" }],
        }).then((res) => {
          if (!res?.ok || res.data?.transcript?.stored === false) {
            log(`[asr:ingest] 写入未落库 status=${res?.status ?? 0} stored=${res?.data?.transcript?.stored}`);
          }
        }).catch((err) => {
          log(`[asr:ingest] 写入异常: ${err?.message ?? err}`);
        });
        onStateChange(getState());
      } else if (msg.type === "error") {
        lastError = msg.message || "语音识别进程异常";
        log(`[asr:worker:error] ${lastError}`);
        onStateChange(getState());
      }
    });
    child.once("exit", () => {
      if (workerProc === child) {
        workerProc = null;
        workerReady = false;
      }
    });
    child.send({ type: "init", paths: installedInfo.paths, sampleRate: 16000, numThreads: 2 });
    return child;
  }

  function ensureCapture(worker) {
    if (captureProc && captureProc.exitCode === null) return captureProc;
    const bin = resolveCaptureBinary();
    if (!bin) {
      lastError = "未找到当前平台的音频采集组件";
      return null;
    }
    const child = spawnCaptureFn
      ? spawnCaptureFn(bin, ["--sample-rate", "16000"])
      : spawn(bin, ["--sample-rate", "16000"], { stdio: ["ignore", "pipe", "pipe"] });

    captureProc = child;
    child.stderr?.setEncoding("utf8").on("data", (chunk) => {
      for (const rawLine of String(chunk).split("\n")) {
        const line = rawLine.trim();
        if (!line) continue;
        try {
          const evt = JSON.parse(line);
          if (evt.event === "silence_warning") {
            permissionWarning = true;
            onStateChange(getState());
          } else if (evt.event === "audio_active" || evt.event === "started") {
            if (evt.event === "audio_active") permissionWarning = false;
            lastError = null;
            onStateChange(getState());
          } else if (evt.event === "error") {
            lastError = evt.message || evt.code || "音频采集错误";
            log(`[asr:tap:error] ${line}`);
            onStateChange(getState());
          }
        } catch {
          log(`[asr:tap] ${line}`);
        }
      }
    });

    if (child.stdout) {
      child.stdout.on("data", (pcmChunk) => {
        if (captureProc !== child) return;
        const currentWorker = workerProc;
        if (currentWorker && currentWorker.exitCode === null && currentWorker.stdin && !currentWorker.stdin.destroyed) {
          currentWorker.stdin.write(pcmChunk);
        }
      });
    }
    child.once("exit", () => {
      if (captureProc === child) {
        captureProc = null;
      }
    });
    return child;
  }

  async function tick() {
    if (tickInFlight) return;
    tickInFlight = true;
    try {
      const info = bundleManager.getInstalledInfo();
      const cfg = configStore.getPublicConfig();
      const hasHelper = Boolean(resolveCaptureBinary());
      const syncRes = await serverHost.syncAsrStatus(buildStatusPayloadForServer());
      if (!syncRes?.ok) return;

      const playbackState = syncRes.data?.playback_state ?? null;
      const globalPaused = syncRes.data?.paused === true;
      const now = Date.now();
      const nextGate = evaluateAsrGate({
        installed: info.installed,
        enabled: cfg.asr?.enabled === true,
        globalPaused,
        playbackState,
        now,
        supported: supported && (hasHelper || !info.installed),
      });

      const prevState = gateStatus.state;
      gateStatus = nextGate;

      if (nextGate.shouldRun && playbackState) {
        idleSince = null;
        currentVideo = {
          bvid: playbackState.bvid,
          title: playbackState.title || "",
          url: playbackState.url || `https://www.bilibili.com/video/${playbackState.bvid}/`,
          sessionId: playbackState.session_id || `asr-${playbackState.bvid}`,
        };
        const worker = ensureWorker(info);
        ensureCapture(worker);

        const wallElapsed = lastSyncAt ? (now - lastSyncAt) / 1000 : 0;
        const rate = Number(playbackState.playback_rate || 1);
        const curT = Number(playbackState.current_time ?? 0);
        const prevActiveBvid = activeBvid;
        const jumped =
          prevActiveBvid !== playbackState.bvid ||
          (lastExpectedTime !== null && Math.abs(curT - (lastExpectedTime + wallElapsed * rate)) > 3);

        activeBvid = playbackState.bvid;
        lastExpectedTime = curT;
        lastSyncAt = now;

        if (workerReady || worker) {
          if (jumped && prevActiveBvid !== null) {
            flushWorker();
          }
          worker.send({
            type: jumped ? "reset" : "sync",
            url: currentVideo.url,
            bvid: playbackState.bvid,
            title: playbackState.title || "",
            durationS: playbackState.duration_s ?? null,
            sessionId: currentVideo.sessionId,
            currentTime: curT,
            playbackRate: rate,
            wallTimeMs: now,
          });
        }
      } else {
        const hadActiveStream = Boolean(captureProc || activeBvid);
        stopCaptureProc();
        if (hadActiveStream) {
          flushWorker();
        }
        permissionWarning = false;
        activeBvid = null;
        lastExpectedTime = null;
        if (!playbackState || nextGate.state === "disabled" || nextGate.state === "not_installed") {
          currentVideo = null;
        }
        if (nextGate.state === "disabled" || nextGate.state === "not_installed" || nextGate.state === "paused_global") {
          stopWorkerProc();
          idleSince = null;
        } else if (workerProc) {
          if (!idleSince) idleSince = now;
          else if (now - idleSince >= WORKER_IDLE_TIMEOUT_MS) {
            stopWorkerProc();
            idleSince = null;
          }
        }
      }

      if (prevState !== gateStatus.state) {
        await serverHost.syncAsrStatus(buildStatusPayloadForServer());
        onStateChange(getState());
      }
    } finally {
      tickInFlight = false;
    }
  }

  function startPolling() {
    if (polling) return;
    polling = true;
    void tick();
    pollTimer = setInterval(() => {
      void tick();
    }, pollIntervalMs);
    pollTimer.unref?.();
  }

  async function stop() {
    polling = false;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (downloadController) {
      downloadController.abort();
      downloadController = null;
    }
    const hadActiveStream = Boolean(captureProc || activeBvid);
    stopCaptureProc();
    if (hadActiveStream) flushWorker();
    stopWorkerProc();
  }

  async function checkManifest() {
    const baseUrl = getEffectiveMirrorUrl();
    return bundleManager.fetchManifest(baseUrl);
  }

  async function startDownload() {
    if (downloadController) throw new Error("正在下载增强包，请稍候");
    const baseUrl = getEffectiveMirrorUrl();
    if (!baseUrl) throw new Error("尚未配置增强包下载服务器地址，请在下方填写镜像地址或先连接远程服务");
    downloadController = new AbortController();
    lastError = null;
    downloadProgress = { phase: "downloading", receivedBytes: 0, totalBytes: 0, percent: 0, bytesPerSec: 0 };
    onStateChange(getState());
    try {
      const info = await bundleManager.downloadAndInstall({
        baseUrl,
        signal: downloadController.signal,
        onProgress: (p) => {
          downloadProgress = p;
          onStateChange(getState());
        },
      });
      downloadProgress = null;
      configStore.updateAsr({ enabled: true });
      await tick();
      onStateChange(getState());
      return info;
    } catch (err) {
      if (err?.name !== "AbortError") {
        lastError = String(err?.message ?? err);
      }
      downloadProgress = null;
      onStateChange(getState());
      throw err;
    } finally {
      downloadController = null;
    }
  }

  function cancelDownload() {
    if (downloadController) {
      downloadController.abort();
      downloadController = null;
      downloadProgress = null;
      onStateChange(getState());
      return true;
    }
    return false;
  }

  async function importLocalArchive(archivePath) {
    lastError = null;
    const info = await bundleManager.installFromArchive(archivePath);
    configStore.updateAsr({ enabled: true });
    await tick();
    onStateChange(getState());
    return info;
  }

  async function uninstall() {
    configStore.updateAsr({ enabled: false });
    stopCaptureProc();
    stopWorkerProc();
    permissionWarning = false;
    lastError = null;
    segmentsCount = 0;
    const res = bundleManager.uninstall();
    await tick();
    onStateChange(getState());
    return res;
  }

  async function setEnabled(enabled) {
    configStore.updateAsr({ enabled: enabled === true });
    if (!enabled) {
      const hadActiveStream = Boolean(captureProc || activeBvid);
      stopCaptureProc();
      if (hadActiveStream) flushWorker();
      stopWorkerProc();
      permissionWarning = false;
    }
    await tick();
    onStateChange(getState());
    return getState();
  }

  async function setMirrorUrl(url) {
    configStore.updateAsr({ mirrorUrlOverride: String(url ?? "") });
    onStateChange(getState());
    return getState();
  }

  return {
    getState,
    tick,
    startPolling,
    stop,
    checkManifest,
    startDownload,
    cancelDownload,
    importLocalArchive,
    uninstall,
    setEnabled,
    setMirrorUrl,
  };
}
