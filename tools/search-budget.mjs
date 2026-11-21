// 只看不动：打印当日检索额度用量与上限（来自缓存文件的记账行 + constants/环境变量）。
// 用法：node tools/search-budget.mjs [<data-dir>] [--provider bocha|searxng]
// 数据目录默认取环境变量 AIWATCHER_DATA_DIR，再退回仓库 data/（只读打开，不写）。
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { SEARCH } from "../src/core/constants.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const dirArg = args.find((arg) => !arg.startsWith("--"));
const providerAt = args.indexOf("--provider");
const only = providerAt >= 0 ? String(args[providerAt + 1] ?? "").trim() : "";
const dir = resolve(dirArg ?? process.env.AIWATCHER_DATA_DIR ?? join(root, "data"));
const envRaw = String(process.env.SEARCH_DAILY_BUDGET ?? "").trim();
const envLimit = /^\d+$/.test(envRaw) ? Number(envRaw) : null;
const today = new Date().toISOString().slice(0, 10);

const files = { bocha: "search-cache-bocha.jsonl", searxng: "search-cache.jsonl" };
let printed = 0;
for (const [provider, file] of Object.entries(files)) {
  if (only && only !== provider) continue;
  const path = join(dir, file);
  if (!existsSync(path)) {
    console.log(provider.padEnd(8) + " 没有缓存文件：" + path);
    continue;
  }
  let used = 0;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    if (!line) continue;
    try {
      const record = JSON.parse(line);
      if (record?.u === today) used += 1;
    } catch { /* 坏行忽略：只统计记账行 */ }
  }
  const limit = envLimit ?? SEARCH.dailyBudget[provider];
  const unlimited = limit === 0;
  const left = unlimited ? Infinity : Math.max(0, limit - used);
  console.log(provider.padEnd(8) + " 今日已用 " + String(used).padStart(3) + " 次；上限 " + (unlimited ? "不限（0）" : limit) +
    "；剩余 " + (unlimited ? "不限" : left) + (envLimit === null ? "（默认值）" : "（SEARCH_DAILY_BUDGET=" + envRaw + "）"));
  printed += 1;
}
console.log("\n日期 " + today + "；记账文件：" + dir);
console.log("想放开：启动服务时加 SEARCH_DAILY_BUDGET=0（0 = 不限，仍记账）。");
if (!printed) process.exit(1);
