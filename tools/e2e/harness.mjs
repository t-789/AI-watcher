// 真机验收共用隔离层：每次全新目录，扩展只连接测试端口，等待自己启动的进程。
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { copyFileSync, cpSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export function testPort(value, name = "E2E_PORT") {
  const port = Number(value);
  if (!Number.isInteger(port) || port < 3790 || port > 65535) {
    throw new Error(name + " 必须是 3790–65535 的整数；3789 保留给真实服务");
  }
  return port;
}

export function assertPortAvailable(port) {
  return new Promise((resolvePromise, reject) => {
    const probe = createServer();
    probe.once("error", (error) => reject(new Error("测试端口 " + port + " 不可用，不连接已有服务：" + error.code)));
    probe.listen(port, "127.0.0.1", () => probe.close(resolvePromise));
  });
}

export function copyTestExtension(extensionSource, extensionDir) {
  const extractSource = join(extensionSource, "extract.js");
  const extractDest = join(extensionDir, "extract.js");
  // 单独复制链接目标，确保测试扩展中的 extract.js 是普通文件。
  cpSync(extensionSource, extensionDir, {
    recursive: true,
    dereference: true,
    filter: (source) => source !== extractSource,
  });
  if (lstatSync(extractDest, { throwIfNoEntry: false })?.isSymbolicLink()) unlinkSync(extractDest);
  copyFileSync(extractSource, extractDest);
}

export function createTestWorkspace({ name, port, root = ROOT }) {
  testPort(port);
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error("测试名称只能含小写字母、数字和连字符");
  const parent = join(root, "ignore/temp");
  mkdirSync(parent, { recursive: true });
  const runDir = mkdtempSync(join(parent, "e2e-" + name + "-"));
  const dataDir = join(runDir, "data");
  const profile = join(runDir, "profile");
  const extensionDir = join(runDir, "extension");
  const shots = join(runDir, "shots");
  for (const dir of [dataDir, profile, shots]) mkdirSync(dir);
  copyTestExtension(join(root, "extension"), extensionDir);
  for (const file of ["background.js", "manifest.json"]) {
    const path = join(extensionDir, file);
    const source = readFileSync(path, "utf8");
    if (!source.includes("127.0.0.1:3789")) throw new Error(file + " 的本地地址已改变，请更新测试扩展生成逻辑");
    writeFileSync(path, source.replaceAll("127.0.0.1:3789", "127.0.0.1:" + port));
  }
  const manifestPath = join(extensionDir, "manifest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  manifest.name += " · 测试 " + port;
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
  return { port, base: "http://127.0.0.1:" + port, runDir, dataDir, profile, extensionDir, shots };
}

export async function setupE2E({ name, defaultPort = 3790, defaultCdpPort = null }) {
  const port = testPort(process.env.E2E_PORT ?? defaultPort);
  const cdpPort = defaultCdpPort == null ? null : testPort(process.env.E2E_CDP_PORT ?? defaultCdpPort, "E2E_CDP_PORT");
  if (port === cdpPort) throw new Error("E2E_PORT 与 E2E_CDP_PORT 不能相同");
  await assertPortAvailable(port);
  if (cdpPort != null) await assertPortAvailable(cdpPort);
  const workspace = createTestWorkspace({ name, port });
  console.log("验收目录（新建、未登录）：" + workspace.runDir);
  return { ...workspace, cdpPort };
}

// 不轮询任意已有 HTTP 服务；只接受本次子进程自己的就绪输出。
export function waitForChildOutput(child, pattern, { timeout = 15000, onLog = () => {} } = {}) {
  return new Promise((resolvePromise, reject) => {
    let log = "";
    const finish = (error, match) => {
      clearTimeout(timer);
      child.stdout?.off("data", onData);
      child.stderr?.off("data", onData);
      child.off("error", onError);
      child.off("exit", onExit);
      if (error) {
        child.kill("SIGTERM");
        reject(error);
      } else resolvePromise({ match, log });
    };
    const onData = (chunk) => {
      const text = String(chunk);
      log += text;
      onLog(text);
      const match = pattern.exec(log);
      if (match) finish(null, match);
    };
    const onError = (error) => finish(error);
    const onExit = (code, signal) => finish(new Error("测试进程在就绪前退出：" + (signal ?? code) + "\n" + log.slice(-500)));
    const timer = setTimeout(() => finish(new Error("测试进程就绪超时\n" + log.slice(-500))), timeout);
    child.stdout?.on("data", onData);
    child.stderr?.on("data", onData);
    child.once("error", onError);
    child.once("exit", onExit);
  });
}

export async function startTestServer({ port, dataDir, env = process.env, onLog }) {
  testPort(port);
  const child = spawn(process.execPath, [join(ROOT, "src/server/main.js"), "--port", String(port), "--data-dir", dataDir],
    { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  await waitForChildOutput(child, new RegExp("(?:^|\\n)now: [^\\n]+\\(real\\)"), { onLog });
  // 继续排空管道，避免长会话被日志写满阻塞。
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => onLog?.(String(chunk)));
  return child;
}
