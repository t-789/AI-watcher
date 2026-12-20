import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));

function copyExtension(root, destination) {
  const source = join(root, "extension");
  const extractor = readFileSync(join(root, "src/adapters/bilibili/extract.js"));

  function copyDirectory(from, to) {
    mkdirSync(to, { recursive: true });
    for (const entry of readdirSync(from, { withFileTypes: true })) {
      if (entry.name === ".DS_Store") continue;
      if (from === source && entry.name === "extract.js") continue;
      const input = join(from, entry.name);
      const output = join(to, entry.name);
      if (entry.isDirectory()) copyDirectory(input, output);
      else if (entry.isFile()) writeFileSync(output, readFileSync(input));
    }
  }

  copyDirectory(source, destination);
  writeFileSync(join(destination, "extract.js"), extractor);
}

export function installExtension(root, destination, { port } = {}) {
  if (port != null && (!Number.isInteger(port) || port < 3790 || port > 65535)) {
    throw new Error("测试扩展端口必须是 3790–65535 的整数");
  }
  const parent = realpathSync(dirname(destination));
  const installed = join(parent, basename(destination));
  const work = mkdtempSync(join(parent, ".extension-install-"));
  const next = join(work, "next");
  const previous = join(work, "previous");
  let keepBackup = false;

  try {
    copyExtension(root, next);
    const manifestPath = join(next, "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    const scripts = [manifest.background?.service_worker,
      ...(manifest.content_scripts ?? []).flatMap((entry) => [...(entry.js ?? []), ...(entry.css ?? [])])];
    for (const script of scripts) {
      if (!script || !lstatSync(join(next, script), { throwIfNoEntry: false })?.isFile()) {
        throw new Error("扩展脚本缺失：" + script);
      }
    }
    if (port != null) {
      const backgroundPath = join(next, manifest.background.service_worker);
      const background = readFileSync(backgroundPath, "utf8");
      if (!background.includes("127.0.0.1:3789") || !manifest.host_permissions?.includes("http://127.0.0.1:3789/*")) {
        throw new Error("扩展默认地址已改变，请更新测试扩展生成逻辑");
      }
      writeFileSync(backgroundPath, background.replaceAll("127.0.0.1:3789", "127.0.0.1:" + port));
      manifest.host_permissions = manifest.host_permissions.map((host) =>
        host === "http://127.0.0.1:3789/*" ? "http://127.0.0.1:" + port + "/*" : host);
      manifest.name += " · 测试 " + port;
      writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
    }

    const existing = lstatSync(installed, { throwIfNoEntry: false });
    if (existing) {
      if (!existing.isDirectory()) throw new Error("扩展目标必须是普通目录：" + installed);
      renameSync(installed, previous);
    }
    try {
      renameSync(next, installed);
    } catch (error) {
      if (existing) {
        try {
          renameSync(previous, installed);
        } catch (restoreError) {
          keepBackup = true;
          throw new Error("扩展替换和恢复失败，旧扩展保留在：" + previous,
            { cause: new AggregateError([error, restoreError]) });
        }
      }
      throw error;
    }
  } finally {
    if (!keepBackup) {
      // 只清理在目标父目录中为本次操作创建的临时目录。
      try {
        rmSync(work, { recursive: true, force: true });
      } catch (error) {
        console.warn("扩展临时目录清理失败：" + work + "（" + error.code + "）");
      }
    }
  }
}

export function prepareExtension() {
  const output = join(realpathSync(ROOT), "dist");
  mkdirSync(output, { recursive: true });
  if (!lstatSync(output).isDirectory()) throw new Error("dist 必须是普通目录");
  const destination = join(output, "extension");
  installExtension(ROOT, destination);
  return destination;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  console.log("在 chrome://extensions 中加载或重载此目录：\n" + prepareExtension());
}
