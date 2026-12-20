import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const DEFAULT_LOCAL_PORT = 3789;
const MAX_LOG_LINES = 200;

function sanitiseLog(line) {
  return String(line ?? "")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer ***")
    .replace(/\b(sk|awr)_[A-Za-z0-9_-]{6,}/g, "$1_***")
    .replace(/\bsk-[A-Za-z0-9_-]{6,}/g, "sk-***");
}

export function createServerHost({
  serverEntry,
  dataDir,
  logFile,
  port = DEFAULT_LOCAL_PORT,
  onStateChange = () => {},
  autoRestart = true,
  maxAutoRestarts = 3,
  autoRestartWindowMs = 60_000,
  autoRestartDelayBaseMs = 1500,
  onAutoRecovered = () => {},
}) {
  const localPort = Number.isInteger(port) && port > 0 ? port : DEFAULT_LOCAL_PORT;
  const adminToken = randomBytes(32).toString("hex");
  const baseUrl = `http://127.0.0.1:${localPort}`;
  const ring = [];
  let child = null;
  let state = "starting"; // starting | running | port_in_use | crashed | stopped
  let startedAt = null;
  let lastError = null;
  let stopping = false;
  let startPromise = null;
  let crashTimestamps = [];
  let autoRestartTimer = null;

  function clearAutoRestart() {
    if (autoRestartTimer) {
      clearTimeout(autoRestartTimer);
      autoRestartTimer = null;
    }
  }

  function pushLog(line) {
    const clean = sanitiseLog(line).trimEnd();
    if (!clean) return;
    const stamped = `[${new Date().toISOString()}] ${clean}`;
    ring.push(stamped);
    if (ring.length > MAX_LOG_LINES) ring.shift();
    try {
      mkdirSync(dirname(logFile), { recursive: true });
      appendFileSync(logFile, stamped + "\n", { mode: 0o600 });
    } catch {}
  }

  function setState(nextState, err = null) {
    state = nextState;
    lastError = err;
    onStateChange({ state, startedAt, error: lastError });
  }

  async function internalPost(path, body = {}) {
    const res = await fetch(`${baseUrl}${path}`, {
      method: "POST",
      signal: AbortSignal.timeout(30_000),
      headers: {
        "content-type": "application/json",
        "x-ai-watcher-admin-token": adminToken,
      },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  async function localFetch(path, init = {}, timeoutMs = 4000) {
    try {
      const res = await fetch(`${baseUrl}${path}`, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "content-type": "application/json", ...(init.headers || {}) },
      });
      const data = await res.json().catch(() => null);
      return { ok: res.ok, status: res.status, data };
    } catch {
      return { ok: false, status: 0, data: null };
    }
  }

  async function start() {
    if (startPromise) return startPromise;
    startPromise = (async () => {
      if (!existsSync(serverEntry)) {
        const msg = "未找到本地服务入口：" + serverEntry;
        pushLog("[host] " + msg);
        setState("crashed", msg);
        return { ok: false, state, error: msg };
      }
      mkdirSync(dataDir, { recursive: true });
      stopping = false;
      setState("starting", null);

      const cleanEnv = {};
      for (const [k, v] of Object.entries(process.env)) {
        if (k === "DEEPSEEK_API_KEY" || k === "DEEPSEEK_SEARCH_API_KEY" || k === "BOCHA_API_KEY" || k === "APP_ADMIN_TOKEN") continue;
        cleanEnv[k] = v;
      }
      cleanEnv.ELECTRON_RUN_AS_NODE = "1";
      cleanEnv.APP_ADMIN_TOKEN = adminToken;

      const proc = spawn(process.execPath, [serverEntry, "--port", String(localPort), "--data-dir", dataDir], {
        env: cleanEnv,
        stdio: ["ignore", "pipe", "pipe"],
      });
      child = proc;

      let readyResolved = false;
      let startAborted = false;
      let stdoutBuf = "";
      let portConflict = false;

      const waitReady = new Promise((resolve) => {
        const timer = setTimeout(() => {
          if (!readyResolved) {
            readyResolved = true;
            startAborted = true;
            try { proc.kill("SIGTERM"); } catch {}
            resolve({ ok: false, reason: "timeout" });
          }
        }, 15_000);

        proc.stdout.setEncoding("utf8").on("data", (chunk) => {
          stdoutBuf += chunk;
          for (const line of chunk.split("\n")) {
            if (line.trim()) pushLog("[server:out] " + line);
          }
          if (!readyResolved && /^port:\s*\d+/m.test(stdoutBuf)) {
            readyResolved = true;
            clearTimeout(timer);
            resolve({ ok: true });
          }
        });

        proc.stderr.setEncoding("utf8").on("data", (chunk) => {
          if (/EADDRINUSE/i.test(chunk)) portConflict = true;
          for (const line of chunk.split("\n")) {
            if (line.trim()) pushLog("[server:err] " + line);
          }
        });

        proc.once("exit", (code, signal) => {
          clearTimeout(timer);
          if (child === proc) child = null;
          if (!readyResolved) {
            readyResolved = true;
            resolve({ ok: false, reason: portConflict ? "port_in_use" : "exited", code, signal });
          } else if (!stopping && !startAborted) {
            const msg = `本地服务意外停止（退出码 ${code ?? signal ?? "未知"}）`;
            pushLog("[host] " + msg);
            startedAt = null;
            setState("crashed", msg);
            const nowMs = Date.now();
            crashTimestamps = crashTimestamps.filter((ts) => nowMs - ts <= autoRestartWindowMs);
            if (autoRestart && crashTimestamps.length < maxAutoRestarts) {
              crashTimestamps.push(nowMs);
              const attempt = crashTimestamps.length;
              const delayMs = Math.max(50, autoRestartDelayBaseMs * attempt);
              pushLog(`[host] 将在 ${delayMs}ms 后自动尝试恢复本地服务（第 ${attempt}/${maxAutoRestarts} 次）`);
              clearAutoRestart();
              autoRestartTimer = setTimeout(() => {
                autoRestartTimer = null;
                if (stopping || state === "running" || state === "starting") return;
                void start().then((res) => {
                  if (res?.ok) {
                    pushLog("[host] 本地服务已自动恢复");
                    try { void onAutoRecovered(); } catch {}
                  }
                }).catch(() => {});
              }, delayMs);
              autoRestartTimer.unref?.();
            } else if (autoRestart && crashTimestamps.length >= maxAutoRestarts) {
              pushLog(`[host] 本地服务在 ${Math.round(autoRestartWindowMs / 1000)} 秒内已连续停止 ${maxAutoRestarts} 次，停止自动恢复，请检查日志后手动重启`);
            }
          }
        });
      });

      const outcome = await waitReady;
      if (!outcome.ok) {
        startedAt = null;
        if (outcome.reason === "timeout") {
          try { if (child === proc) child = null; } catch {}
          try { proc.kill("SIGKILL"); } catch {}
        }
        if (outcome.reason === "port_in_use") {
          const msg = `${localPort} 端口已被其他程序占用，本地服务未启动`;
          pushLog("[host] " + msg);
          setState("port_in_use", msg);
          return { ok: false, state: "port_in_use", error: msg };
        }
        const msg = outcome.reason === "timeout" ? "本地服务启动超时" : `本地服务启动失败（${outcome.code ?? "error"}）`;
        pushLog("[host] " + msg);
        setState("crashed", msg);
        return { ok: false, state: "crashed", error: msg };
      }

      startedAt = Date.now();
      setState("running", null);
      pushLog(`[host] 本地服务已就绪（127.0.0.1:${localPort}）`);
      return { ok: true, state: "running" };
    })().finally(() => {
      startPromise = null;
    });
    return startPromise;
  }

  async function stop() {
    stopping = true;
    clearAutoRestart();
    const proc = child;
    if (!proc) {
      startedAt = null;
      setState("stopped", null);
      return;
    }
    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (child === proc) child = null;
        startedAt = null;
        setState("stopped", null);
        resolve();
      };
      const timer = setTimeout(() => {
        try { proc.kill("SIGKILL"); } catch {}
        finish();
      }, 5000);
      proc.once("exit", finish);
      try {
        proc.kill("SIGTERM");
      } catch {
        finish();
      }
    });
  }

  async function restart() {
    pushLog("[host] 正在重启本地服务…");
    clearAutoRestart();
    crashTimestamps = [];
    await stop();
    return start();
  }

  async function syncRuntimeConfig(payload) {
    if (state !== "running") return { ok: false, status: 0, error: "本地服务未运行" };
    try {
      return await internalPost("/api/internal/runtime-config", payload);
    } catch (error) {
      return { ok: false, status: 0, error: String(error?.message ?? error) };
    }
  }

  async function syncQuotaState(quotaState) {
    if (state !== "running") return { ok: false, status: 0, error: "本地服务未运行" };
    try {
      return await internalPost("/api/internal/quota-sync", { state: quotaState });
    } catch (error) {
      return { ok: false, status: 0, error: String(error?.message ?? error) };
    }
  }

  async function testConnection(draft = {}) {
    if (state !== "running") {
      return { ok: false, status: 0, data: { ok: false, error: "本地服务未运行" } };
    }
    try {
      return await internalPost("/api/internal/test-connection", draft);
    } catch (error) {
      return { ok: false, status: 0, data: { ok: false, error: String(error?.message ?? error) } };
    }
  }

  async function localFetchText(path, timeoutMs = 15_000) {
    try {
      const res = await fetch(`${baseUrl}${path}`, {
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await res.text();
      return { ok: res.ok, status: res.status, text };
    } catch {
      return { ok: false, status: 0, text: "" };
    }
  }

  function getStatus() {
    return localFetch("/api/status");
  }

  function getGoal() {
    return localFetch("/api/goal");
  }

  function setGoal(payload) {
    return localFetch("/api/goal", {
      method: "POST",
      body: JSON.stringify(payload || {}),
    }, 10_000);
  }

  function clearGoal() {
    return localFetch("/api/goal", {
      method: "DELETE",
    }, 10_000);
  }

  function getVerifySettings() {
    return localFetch("/api/verify/settings");
  }

  function setVerifySettings(payload) {
    return localFetch("/api/verify/settings", {
      method: "POST",
      body: JSON.stringify(payload || {}),
    });
  }

  function setPaused(paused) {
    return localFetch("/api/pause", {
      method: "POST",
      body: JSON.stringify({ paused: paused === true }),
    });
  }

  function exportJsonl() {
    return localFetchText("/api/export", 15_000);
  }

  function getDiagnostics() {
    return localFetchText("/api/diagnostics", 15_000);
  }

  function getDisplaySettings() {
    return localFetch("/api/display-settings");
  }

  function setDisplaySettings(input) {
    const body = typeof input === "string"
      ? { text_size: input }
      : (input && typeof input === "object" ? input : {});
    return localFetch("/api/display-settings", {
      method: "POST",
      body: JSON.stringify(body),
    });
  }

  function getCareMode() {
    return localFetch("/api/care-mode");
  }

  function setCareMode(enabled) {
    return localFetch("/api/care-mode", {
      method: "POST",
      body: JSON.stringify({ care_mode: enabled === true }),
    });
  }

  function getUsage(days = 7) {
    const d = Number.isInteger(days) && days >= 1 && days <= 90 ? days : 7;
    return localFetch(`/api/usage?days=${d}`);
  }

  function setUsageSettings(payload) {
    return localFetch("/api/usage/settings", {
      method: "POST",
      body: JSON.stringify(payload),
    });
  }

  function resetData() {
    return localFetch("/api/reset", {
      method: "POST",
      body: JSON.stringify({ confirm: true }),
    }, 8000);
  }

  async function syncAsrStatus(asrStatus) {
    if (state !== "running") return { ok: false, status: 0, error: "本地服务未运行" };
    try {
      return await internalPost("/api/internal/asr-sync", asrStatus || {});
    } catch (error) {
      return { ok: false, status: 0, error: String(error?.message ?? error) };
    }
  }

  function ingestAsrSegments({ sessionId, url, segments, durationS = null }) {
    if (state !== "running") return Promise.resolve({ ok: false, status: 0, data: null });
    return localFetch("/api/ingest", {
      method: "POST",
      body: JSON.stringify({
        session_id: sessionId,
        page_context: "video_related",
        url,
        observed_at: Date.now(),
        cards: [],
        actions: [],
        transcript: {
          url,
          segments,
          watched: [],
          duration_s: durationS,
          subtitle_seen: false,
          source: "asr",
        },
      }),
    });
  }

  return {
    getInfo: () => ({ state, port: localPort, startedAt, error: lastError }),
    getLogs: () => [...ring],
    pushLog,
    start,
    stop,
    restart,
    syncRuntimeConfig,
    syncQuotaState,
    testConnection,
    getStatus,
    getGoal,
    setGoal,
    clearGoal,
    getVerifySettings,
    setVerifySettings,
    getPerspectiveSettings: () => localFetch("/api/perspectives/settings"),
    setPerspectiveSettings: (auto_enabled) => localFetch("/api/perspectives/settings", {
      method: "POST", body: JSON.stringify({ auto_enabled }),
    }),
    setPaused,
    exportJsonl,
    getDiagnostics,
    getDisplaySettings,
    setDisplaySettings,
    getCareMode,
    setCareMode,
    getUsage,
    setUsageSettings,
    resetData,
    syncAsrStatus,
    ingestAsrSegments,
  };
}
