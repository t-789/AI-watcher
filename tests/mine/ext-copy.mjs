// 给浏览器自检用的"扩展副本"工具。
//
// 为什么必须有这一层（组员审查）：
//   原扩展的 background.js 把服务地址写死成 127.0.0.1:3789，而 3789 + data/ 是用户真实环境。
//   直接加载原扩展做自检，采集结果会写进用户真实库。
//   这里复制一份到临时目录并改端口/主机，自检只碰临时库。
//
// 后续迁入 tools/e2e/ 时，这一层应与 tools/e2e/harness.mjs 合并（不重复造轮子）。

import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const FROM_PORT = 3789;

/**
 * @param {string} sourceDir 扩展源目录（仓库里的 extension/）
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
  cpSync(sourceDir, dir, { recursive: true });

  for (const rel of ["background.js", "manifest.json"]) {
    const file = join(dir, rel);
    const text = readFileSync(file, "utf8");
    writeFileSync(file, text.split(String(FROM_PORT)).join(String(target)));
  }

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
