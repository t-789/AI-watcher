import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DESKTOP_ROOT = resolve(HERE, "..");
const DIST_DIR = join(DESKTOP_ROOT, "dist");

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

function findPackagedTarget() {
  if (!existsSync(DIST_DIR)) throw new Error("找不到 desktop/dist，请先执行 build:dir 或 build:mac / build:win / build:linux");
  const entries = readdirSync(DIST_DIR, { withFileTypes: true });
  // macOS: dist/mac-arm64/AI Watcher.app 或 dist/mac/AI Watcher.app
  // Windows: dist/win-unpacked/AI Watcher.exe
  // Linux: dist/linux-unpacked/ai-watcher (或 ai-watcher-desktop)
  const candidates = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const appDir = join(DIST_DIR, entry.name, "AI Watcher.app");
    if (existsSync(appDir)) {
      candidates.push({
        platform: "darwin",
        execPath: join(appDir, "Contents", "MacOS", "AI Watcher"),
        runtimeRoot: join(appDir, "Contents", "Resources", "runtime"),
      });
    }
    const winExe = join(DIST_DIR, entry.name, "AI Watcher.exe");
    if (existsSync(winExe)) {
      candidates.push({
        platform: "win32",
        execPath: winExe,
        runtimeRoot: join(DIST_DIR, entry.name, "resources", "runtime"),
      });
    }
    for (const linuxBinName of ["ai-watcher", "ai-watcher-desktop"]) {
      const linuxBin = join(DIST_DIR, entry.name, linuxBinName);
      const linuxRuntime = join(DIST_DIR, entry.name, "resources", "runtime");
      if (existsSync(linuxBin) && existsSync(linuxRuntime)) {
        candidates.push({
          platform: "linux",
          execPath: linuxBin,
          runtimeRoot: linuxRuntime,
        });
        break;
      }
    }
  }
  const preferred = candidates.find((item) => item.platform === process.platform) ?? candidates[0];
  if (preferred) return preferred;
  throw new Error("未在 desktop/dist 中找到已解压的 AI Watcher 应用目录");
}

async function run() {
  const target = findPackagedTarget();
  console.log("[smoke] 检查打包产物：" + target.runtimeRoot);

  const required = [
    "package.json",
    "src/server/main.js",
    "config/fact-verification",
    "config/stream-analysis",
    "extension/manifest.json",
    "extension/extract.js",
  ];
  for (const rel of required) {
    assert(existsSync(join(target.runtimeRoot, rel)), "缺少必需运行时文件：" + rel);
  }

  // 检查禁止打入包内的目录
  const parentResources = dirname(target.runtimeRoot);
  for (const forbidden of ["data", "data-demo", "tests", "relay", ".env", "fixtures"]) {
    assert(!existsSync(join(target.runtimeRoot, forbidden)), "包内不应包含：" + forbidden);
    assert(!existsSync(join(parentResources, forbidden)), "Resources 不应包含：" + forbidden);
  }

  const tempData = mkdtempSync(join(tmpdir(), "ai-watcher-smoke-"));
  const serverEntry = join(target.runtimeRoot, "src", "server", "main.js");
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (k === "DEEPSEEK_API_KEY" || k === "BOCHA_API_KEY" || k === "APP_ADMIN_TOKEN") continue;
    env[k] = v;
  }
  env.ELECTRON_RUN_AS_NODE = "1";
  env.SEARCH_PROVIDER = "none";

  let child;
  try {
    child = spawn(target.execPath, [serverEntry, "--port", "0", "--data-dir", tempData], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (c) => { stdout += c; });
    child.stderr.setEncoding("utf8").on("data", (c) => { stderr += c; });

    let port = null;
    for (let i = 0; i < 80; i += 1) {
      const m = /^port:\s*(\d+)/m.exec(stdout);
      if (m) {
        port = Number(m[1]);
        break;
      }
      if (child.exitCode !== null) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert(port > 0, `打包服务未能启动（stderr=${stderr} stdout=${stdout}）`);
    const lines = stdout.trim().split("\n").filter(Boolean);
    assert(lines.length === 5, `stdout 应为 5 行，实际 ${lines.length} 行：${stdout}`);

    const res = await fetch(`http://127.0.0.1:${port}/api/status`);
    assert(res.status === 200, `/api/status 返回 ${res.status}`);
    const json = await res.json();
    assert(json.ok === true && json.port === 0 && json.ai?.mode, "状态响应结构异常");

    const exitPromise = new Promise((resolveExit) => {
      child.once("exit", (code, signal) => resolveExit({ code, signal }));
    });
    child.kill("SIGTERM");
    const { code: exitCode, signal: exitSignal } = await Promise.race([
      exitPromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error("SIGTERM 3 秒内未退出")), 3000)),
    ]);
    if (process.platform === "win32") {
      assert(
        exitCode === 0 || exitCode === 1 || exitSignal === "SIGTERM",
        `Windows 进程退出状态异常（code=${exitCode}, signal=${exitSignal}）`,
      );
    } else {
      assert(exitCode === 0, `优雅退出码应为 0，实际为 ${exitCode}`);
    }
    console.log(`[smoke] 打包冒烟校验通过（port=${port}, mode=${json.ai.mode}）`);
  } finally {
    if (child && child.exitCode === null) {
      try { child.kill("SIGKILL"); } catch {}
    }
    rmSync(tempData, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

run().catch((err) => {
  console.error("[smoke] 失败：" + (err?.message ?? err));
  process.exit(1);
});
