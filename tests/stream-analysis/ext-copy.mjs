// 给浏览器自检用的扩展副本工具。
//
// 为什么必须有这一层（组员审查）：
//   原扩展的 background.js 把服务地址写死成 127.0.0.1:3789，而 3789 + data/ 是用户真实环境。
//   直接加载原扩展做自检，采集结果会写进用户真实库。
//
// 实现改为复用 tools/prepare-extension.mjs 的 installExtension：
//   · 它会生成真实的 extension/extract.js（Windows 上那个软链接是坏的），抽取逻辑只有一份
//   · 它负责把 3789 改写成自检端口，并同步 host_permissions
// 这样这里不再自己复制与替换，避免两套逻辑漂移。

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { installExtension } from "../../tools/prepare-extension.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, "..", "..");

/**
 * @param {string} sourceDir 兼容旧签名（当前忽略；一律从仓库根生成副本）
 * @param {number|string} port 自检服务端口（必须是 3790 以上）
 * @returns {{ dir: string, cleanup: () => void }}
 */
export function makeExtensionCopy(sourceDir, port) {
  const target = Number(port);
  if (!Number.isInteger(target) || target < 3790) {
    throw new Error("自检端口必须是 3790 以上，实际：" + port);
  }
  const root = mkdtempSync(join(tmpdir(), "aw-ext-"));
  const dir = join(root, "extension");
  installExtension(REPO, dir, { port: target });
  return {
    dir,
    cleanup: () => {
      try {
        rmSync(root, { recursive: true, force: true });
      } catch {
        /* Chrome 可能还占着文件 */
      }
    },
  };
}
