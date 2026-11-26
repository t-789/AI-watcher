// 一次性重标：打标提示词版本升级后，把旧版本产出的标注按新规则重跑一遍。
// 用法：
//   node tools/relabel.mjs --data-dir <数据目录>            # 只统计，不花钱
//   node tools/relabel.mjs --data-dir <数据目录> --yes      # 真的重标（会调用模型）
// 限制：默认最多 50 条一次（--limit 可调）；模型不可用时直接退出，不用关键词兜底覆盖已有标注。
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createStore } from "../src/server/store.js";
import { createAI } from "../src/server/ai.js";
import { createLabeler } from "../src/server/labeler.js";
import { PROFILE_ID } from "../src/core/constants.js";

// 版本比当前提示词旧、且是模型/缓存产出的标注：就是这一批要重标。
// 人工修正（manual）与关键词兜底（unknown）不动。
export function staleItems(store, ai) {
  const version = typeof ai.labelPromptVersion === "string" ? ai.labelPromptVersion : null;
  if (!version) return [];
  return store.getItems().filter((item) => item?.annotation?.status === "ai" && item.annotation.prompt_version !== version);
}

export async function runRelabel({ store, ai, labeler, limit = 50, dryRun = true, log = () => {} }) {
  const stale = staleItems(store, ai);
  const batch = stale.slice(0, Math.max(1, limit));
  if (dryRun) return { dry_run: true, stale: stale.length, planned: batch.length, relabeled: 0, version: ai.labelPromptVersion };
  if (ai.mode !== "live") throw new Error("模型不可用（" + ai.mode + "）：重标会降级成就关键词兜底，拒绝覆盖已有标注");
  const relabeled = [];
  for (let i = 0; i < batch.length; i += 8) {
    const chunk = batch.slice(i, i + 8);
    const out = await labeler.labelNow(chunk);
    relabeled.push(...out.map((entry) => entry.content_id ?? entry.item?.content_id).filter(Boolean));
    log("已重标 " + Math.min(i + chunk.length, batch.length) + "/" + batch.length);
  }
  return { dry_run: false, stale: stale.length, planned: batch.length, relabeled: relabeled.length, version: ai.labelPromptVersion };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--data-dir");
  const dir = at >= 0 ? args[at + 1] : null;
  if (!dir) throw new Error("用法：node tools/relabel.mjs --data-dir <数据目录> [--limit 50] [--yes]");
  const li = args.indexOf("--limit");
  const limit = li >= 0 ? Math.max(1, Math.min(500, Number(args[li + 1]) || 50)) : 50;
  const dryRun = !args.includes("--yes");
  const dataDir = resolve(dir);
  const store = createStore({ file: join(dataDir, "aiwatcher.db"), profileId: PROFILE_ID });
  // 产品服务不再从环境变量取 Key；开发脚本自己读，并显式传给出口。
  const ai = createAI({ cachePath: join(dataDir, "ai-cache.jsonl"), apiKey: String(process.env.DEEPSEEK_API_KEY ?? "").trim() });
  const labeler = createLabeler({ store, ai, log: (line) => console.error(line) });
  const result = await runRelabel({ store, ai, labeler, limit, dryRun, log: (line) => console.error(line) });
  console.log(JSON.stringify({ data_dir: dataDir, ...result }, null, 1));
  if (result.dry_run && result.stale) console.log("确认要重标就加 --yes（会调用模型；重复内容按缓存不重复付费）。");
}
