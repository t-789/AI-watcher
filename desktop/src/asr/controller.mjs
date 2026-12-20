import { fork, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluateAsrGate } from "./gate.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const WORKER_ENTRY = join(HERE, "worker.mjs");
const POLL_MS = 1000;
const POLL_DISABLED_MS = 10_000;
const POLL_NOT_INSTALLED_MS = 30_000;
const WORKER_IDLE_TIMEOUT_MS = 30_000;
// 音频采集器在连续静音 4 秒后会发 silence_warning；短暂停顿很常见，
// 必须持续静音超过宽限期才判定为权限/无声问题，避免状态和提示来回闪。
const SILENCE_GRACE_MS = 8_000;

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
  silenceGraceMs = SILENCE_GRACE_MS,
} = {}) {
  const platformKey = `${platform}-${arch}`;
  const defaultTapPath = join(nativeAudioDir || "", platformKey, platform === "win32" ? "audio-tap.exe" : "audio-tap");
  const supported = platform === "darwin" || platform === "win32";

  let pollTimer = null;
  let polling = false;
  let stopEpoch = 0;
  let tickInFlight = false;
  let tickPending = false;
  let scheduleNextRef = null;
  let captureProc = null;
  let workerProc = null;
  let workerReady = false;
  let idleSince = null;
  let permissionWarning = false;
  let silenceWarnedAt = 0;
  let browserUnsupported = false;
  let activeBvid = null;
  let activePartKey = null;
  let lastExpectedSample = null; // { currentTime, at, rate }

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

  // 高频、非敏感路径使用轻量配置，不触发 safeStorage 解密。
  function getLightConfig() {
    if (typeof configStore.getLightConfig === "function") return configStore.getLightConfig();
    return configStore.getPublicConfig();
  }

  function readAsrEnabled() {
    if (typeof configStore.getAsrEnabled === "function") return configStore.getAsrEnabled() === true;
    return getLightConfig()?.asr?.enabled === true;
  }

  function permissionWarningReason() {
    if (platform === "win32") return "未捕获到浏览器声音，请确认正在播放音频";
    return "未捕获到浏览器声音，请在系统设置中授予系统音频录制权限";
  }

  function partTokenOf(partKey) {
    if (typeof partKey !== "string" || !partKey.trim()) return "";
    const m = partKey.match(/[?&]p=(\d+)/);
    return m ? `p${m[1]}` : "p1";
  }

  function getEffectiveMirrorUrl() {
    const cfg = getLightConfig();
    return cfg.asr?.mirrorUrlOverride || cfg.relay?.effectiveUrl || "";
  }

  function buildStatusPayloadForServer() {
    const info = bundleManager.getInstalledInfo();
    const cfg = getLightConfig();
    const effectiveState = permissionWarning && gateStatus.state === "running"
      ? "permission_needed"
      : gateStatus.state;
    const effectiveReason = permissionWarning && gateStatus.state === "running"
      ? permissionWarningReason()
      : gateStatus.reason;
    return {
      installed: info.installed,
      enabled: cfg.asr?.enabled === true,
      running: gateStatus.shouldRun && !permissionWarning,
      state: effectiveState,
      reason: effectiveReason,
      bvid: currentVideo?.bvid ?? null,
      part_key: currentVideo?.partKey ?? null,
      segments_count: segmentsCount,
    };
  }

  function getState() {
    const info = bundleManager.getInstalledInfo();
    const cfg = getLightConfig();
    const capBin = resolveCaptureBinary();
    const effectiveState = permissionWarning && gateStatus.state === "running"
      ? "permission_needed"
      : gateStatus.state;
    const effectiveReason = permissionWarning && gateStatus.state === "running"
      ? permissionWarningReason()
      : gateStatus.reason;
    return {
      supported: supported && Boolean(capBin),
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
    browserUnsupported = false;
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
    if (!proc) return Promise.resolve();
    workerProc = null;
    workerReady = false;
    try { proc.send?.({ type: "shutdown" }); } catch {}
    if (proc.exitCode !== null) return Promise.resolve();
    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(() => {
        try { if (proc.exitCode === null) proc.kill("SIGKILL"); } catch {}
        finish();
      }, 1500);
      timer.unref?.();
      try { proc.once?.("exit", finish); } catch { finish(); }
    });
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
            if (!silenceWarnedAt) silenceWarnedAt = Date.now();
          } else if (evt.event === "unsupported_browser") {
            browserUnsupported = true;
            log("[asr:tap] 当前浏览器不在本地语音增强支持列表内");
            onStateChange(getState());
          } else if (evt.event === "audio_active" || evt.event === "started") {
            silenceWarnedAt = 0;
            if (evt.event === "audio_active") permissionWarning = false;
            browserUnsupported = false;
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
        browserUnsupported = false;
      }
    });
    return child;
  }

  async function tick() {
    if (tickInFlight) {
      tickPending = true;
      return;
    }
    tickInFlight = true;
    const epoch = stopEpoch;
    try {
      const info = bundleManager.getInstalledInfo();
      const hasHelper = Boolean(resolveCaptureBinary());
      const supportedNow = supported && hasHelper;
      const enabled = readAsrEnabled();
      const now = Date.now();

      // 轻量前置判断：未安装/未启用/无采集器时不同步状态、不解密凭据，也不启动采集。
      if (!supportedNow || !info.installed || !enabled) {
        const hadActiveStream = Boolean(captureProc || activeBvid);
        stopCaptureProc();
        if (hadActiveStream) flushWorker();
        permissionWarning = false;
        silenceWarnedAt = 0;
        browserUnsupported = false;
        activeBvid = null;
        activePartKey = null;
        lastExpectedSample = null;
        currentVideo = null;
        idleSince = null;
        const prevState = gateStatus.state;
        gateStatus = !supportedNow
          ? { shouldRun: false, state: "unsupported", reason: "当前平台暂不支持本地语音增强" }
          : !info.installed
            ? { shouldRun: false, state: "not_installed", reason: "尚未下载本地语音增强包" }
            : { shouldRun: false, state: "disabled", reason: "本地语音转写未开启" };
        void stopWorkerProc();
        if (prevState !== gateStatus.state) {
          await serverHost.syncAsrStatus(buildStatusPayloadForServer());
          onStateChange(getState());
        }
        return;
      }

      const syncRes = await serverHost.syncAsrStatus(buildStatusPayloadForServer());
      if (!syncRes?.ok) return;
      // 挂起期间若用户停用、卸载或停止了 ASR，绝不按过期局部变量重启子进程。
      const latestInfo = bundleManager.getInstalledInfo();
      const latestEnabled = readAsrEnabled();
      if (epoch !== stopEpoch || !latestInfo.installed || !latestEnabled) {
        stopCaptureProc();
        await stopWorkerProc();
        return;
      }

      const playbackState = syncRes.data?.playback_state ?? null;
      const globalPaused = syncRes.data?.paused === true;
      let nextGate = evaluateAsrGate({
        installed: info.installed,
        enabled: enabled === true,
        globalPaused,
        playbackState,
        now,
        supported: supportedNow,
      });
      if (browserUnsupported && nextGate.shouldRun) {
        nextGate = { shouldRun: false, state: "unsupported", reason: "当前浏览器不支持本地语音增强" };
      }

      const prevState = gateStatus.state;
      const permissionBefore = permissionWarning;
      gateStatus = nextGate;
      if (nextGate.shouldRun && silenceWarnedAt && Date.now() - silenceWarnedAt >= silenceGraceMs) {
        permissionWarning = true;
      }

      if (nextGate.shouldRun && playbackState) {
        idleSince = null;
        const partKey = typeof playbackState.part_key === "string" && playbackState.part_key
          ? playbackState.part_key
          : null;
        const partToken = partTokenOf(partKey);
        const baseSessionId = playbackState.session_id || `asr-${playbackState.bvid}`;
        currentVideo = {
          bvid: playbackState.bvid,
          partKey,
          title: playbackState.title || "",
          url: playbackState.url || `https://www.bilibili.com/video/${playbackState.bvid}/`,
          sessionId: partToken ? `${baseSessionId}-${partToken}` : baseSessionId,
        };
        const worker = ensureWorker(info);
        ensureCapture(worker);

        const rate = Number(playbackState.playback_rate || 1);
        const curT = Number(playbackState.current_time ?? 0);
        const playbackAt = Number.isFinite(playbackState.at)
          ? playbackState.at
          : Math.max(now, Number(playbackState.received_at ?? now));
        const prevSample = lastExpectedSample;
        const prevActiveBvid = activeBvid;
        const prevActivePartKey = activePartKey;
        const expectedT = prevSample
          ? prevSample.currentTime + (Math.max(0, playbackAt - prevSample.at) / 1000) * prevSample.rate
          : curT;
        const jumped =
          prevActiveBvid !== playbackState.bvid ||
          prevActivePartKey !== partKey ||
          (prevSample !== null && Math.abs(curT - expectedT) > 3);

        activeBvid = playbackState.bvid;
        activePartKey = partKey;
        lastExpectedSample = { currentTime: curT, at: playbackAt, rate };

        if (workerReady || worker) {
          if (jumped && (prevActiveBvid !== null || prevActivePartKey !== null)) {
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
        // 浏览器不支持时保留采集进程继续监听；白名单浏览器出现后会发 started 清除该标记。
        // 其它停止场景由 stopCaptureProc 一并清除该标记，后续可重新拉起采集进程。
        if (!(browserUnsupported && nextGate.state === "unsupported")) {
          stopCaptureProc();
        }
        if (hadActiveStream) {
          flushWorker();
        }
        permissionWarning = false;
        silenceWarnedAt = 0;
        activeBvid = null;
        activePartKey = null;
        lastExpectedSample = null;
        if (!playbackState || nextGate.state === "disabled" || nextGate.state === "not_installed" || nextGate.state === "unsupported") {
          currentVideo = null;
        }
        if (
          nextGate.state === "disabled"
          || nextGate.state === "not_installed"
          || nextGate.state === "paused_global"
          || nextGate.state === "unsupported"
        ) {
          void stopWorkerProc();
          idleSince = null;
        } else if (workerProc) {
          if (!idleSince) idleSince = now;
          else if (now - idleSince >= WORKER_IDLE_TIMEOUT_MS) {
            void stopWorkerProc();
            idleSince = null;
          }
        }
      }

      if (prevState !== gateStatus.state || permissionBefore !== permissionWarning) {
        await serverHost.syncAsrStatus(buildStatusPayloadForServer());
        onStateChange(getState());
      }
    } finally {
      tickInFlight = false;
      if (tickPending && polling) {
        tickPending = false;
        void tick().catch(() => {});
      }
    }
  }

  function nextPollDelay() {
    const info = bundleManager.getInstalledInfo();
    if (!info.installed) return POLL_NOT_INSTALLED_MS;
    if (!readAsrEnabled()) return POLL_DISABLED_MS;
    return pollIntervalMs;
  }

  function reschedulePoll(delayMs = null) {
    if (!polling || typeof scheduleNextRef !== "function") return;
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    scheduleNextRef(delayMs);
  }

  function startPolling() {
    if (polling) return;
    polling = true;
    const scheduleNext = (overrideDelay = null) => {
      if (!polling) return;
      const delay = typeof overrideDelay === "number" ? overrideDelay : nextPollDelay();
      pollTimer = setTimeout(async () => {
        pollTimer = null;
        await tick().catch(() => {});
        scheduleNext();
      }, delay);
      pollTimer.unref?.();
    };
    scheduleNextRef = scheduleNext;
    void tick().catch(() => {}).finally(() => scheduleNext());
  }

  async function stop() {
    polling = false;
    stopEpoch += 1;
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    if (downloadController) {
      downloadController.abort();
      downloadController = null;
    }
    const hadActiveStream = Boolean(captureProc || activeBvid);
    stopCaptureProc();
    if (hadActiveStream) flushWorker();
    await stopWorkerProc();
  }

  async function checkManifest() {
    const baseUrl = getEffectiveMirrorUrl();
    return bundleManager.fetchManifest(baseUrl);
  }

  async function startDownload() {
    if (downloadController) throw new Error("正在下载增强包，请稍候");
    if (!(supported && Boolean(resolveCaptureBinary()))) {
      throw new Error("当前平台暂不支持本地语音增强");
    }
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
      reschedulePoll();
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
    // 先停采集与推理进程，避免覆盖模型文件时触发占用错误或旧进程继续使用旧模型。
    stopCaptureProc();
    await stopWorkerProc();
    const info = await bundleManager.installFromArchive(archivePath);
    configStore.updateAsr({ enabled: true });
    await tick();
    reschedulePoll();
    onStateChange(getState());
    return info;
  }

  async function uninstall() {
    configStore.updateAsr({ enabled: false });
    stopCaptureProc();
    // 等待 worker 退出（最多 1.5s）再删目录，避免 Windows 上文件被占用导致 EBUSY。
    await stopWorkerProc();
    permissionWarning = false;
    browserUnsupported = false;
    lastError = null;
    segmentsCount = 0;
    const res = bundleManager.uninstall();
    await tick();
    reschedulePoll();
    onStateChange(getState());
    return res;
  }

  async function setEnabled(enabled) {
    configStore.updateAsr({ enabled: enabled === true });
    if (!enabled) {
      const hadActiveStream = Boolean(captureProc || activeBvid);
      stopCaptureProc();
      if (hadActiveStream) flushWorker();
      await stopWorkerProc();
      permissionWarning = false;
      browserUnsupported = false;
    }
    await tick();
    reschedulePoll();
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
    nextPollDelay,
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
