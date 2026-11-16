// 升级现有人工测试扩展；保留数据库、浏览器 profile 和历史记录。
import { cpSync, readFileSync, writeFileSync, realpathSync, existsSync } from "node:fs";
import { resolve, join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT, testPort } from "./e2e/harness.mjs";

export function updateTestExtension(directory) {
  const root = realpathSync(join(ROOT, "ignore/temp"));
  const run = realpathSync(resolve(directory));
  if (!run.startsWith(root + sep) || !/^e2e-manual-[^/]+$/.test(run.slice(root.length + 1))) throw new Error("只升级 ignore/temp/e2e-manual-* 人工环境");
  const extensionDir = join(run, "extension");
  if (!existsSync(join(extensionDir, "manifest.json"))) throw new Error("缺少测试扩展 manifest");
  const manifest = JSON.parse(readFileSync(join(extensionDir, "manifest.json"), "utf8"));
  const match = manifest.host_permissions?.find((p) => /^http:\/\/127\.0\.0\.1:\d+\/\*$/.test(p))?.match(/:(\d+)\//);
  if (!match) throw new Error("无法确定测试端口");
  const port = testPort(match[1]);
  // 同一目录重载，不改变扩展路径和测试端口。
  cpSync(join(ROOT, "extension"), extensionDir, { recursive: true, dereference: true });
  for (const file of ["background.js", "manifest.json"]) {
    const path = join(extensionDir, file);
    writeFileSync(path, readFileSync(path, "utf8").replaceAll("127.0.0.1:3789", "127.0.0.1:" + port));
  }
  const path = join(extensionDir, "manifest.json");
  const next = JSON.parse(readFileSync(path, "utf8"));
  next.name += " · 测试 " + port;
  writeFileSync(path, JSON.stringify(next, null, 2) + "\n");
  return { port, extensionDir, dataDir: join(run, "data") };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const dir = process.argv[2];
  if (!dir) throw new Error("用法：node tools/update-test.mjs ignore/temp/e2e-manual-xxxxxx");
  const env = updateTestExtension(dir);
  console.log("已升级扩展：" + env.extensionDir);
  console.log("请在 chrome://extensions 重新加载该扩展，再刷新 B 站页；服务代码更新后请用原命令重启测试服务。");
  console.log("保留数据目录：" + env.dataDir + "；端口：" + env.port);
}
