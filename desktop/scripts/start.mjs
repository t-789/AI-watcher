// 启动开发态桌面端。Windows 的某些运行环境（非 ASCII 路径、受限桌面/容器、
// 企业策略）会让 Electron 的 Chromium 沙箱在初始化时直接退出（0x80000003）。
// 先按默认安全配置启动；只有它确实异常退出，才用 --no-sandbox 重试一次，
// 让本机开发启动可用，同时不把禁用沙箱变成所有人的默认行为。
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const electron = require("electron");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const passthrough = process.argv.slice(2);

function launch(extra) {
  return spawn(electron, [root, ...extra, ...passthrough], { stdio: "inherit" });
}

const first = launch([]);
first.on("error", (error) => {
  console.error("[desktop] 启动 Electron 失败：" + (error?.message ?? error));
  process.exit(1);
});
first.on("exit", (code, signal) => {
  if (code === 0 || signal) {
    process.exit(code ?? (signal ? 1 : 0));
    return;
  }
  console.error("[desktop] 默认沙箱启动退出（code=" + code + "），改用 --no-sandbox 重试一次。");
  const retry = launch(["--no-sandbox"]);
  retry.on("error", (error) => {
    console.error("[desktop] 重试启动 Electron 失败：" + (error?.message ?? error));
    process.exit(1);
  });
  retry.on("exit", (retryCode, retrySignal) => {
    process.exit(retryCode ?? (retrySignal ? 1 : 0));
  });
});
