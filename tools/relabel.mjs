// 本地重标：本地分类规则版本变化后，把旧 AI 标注 / 旧本地标注按当前 13 类规则重跑。
// 用法：
//   node tools/relabel.mjs --data-dir <数据目录>            # 只统计，不写入
//   node tools/relabel.mjs --data-dir <数据目录> --yes      # 真的重标（只做本地计算，不调用模型）
// 限制：默认最多 50 条一次（--limit 可调）；人工修正（manual）永远不动。
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createStore } from "../src/server/store.js";
import { createLabeler } from "../src/server/labeler.js";
import { createLocalLabel, LOCAL_LABEL_VERSION } from "../src/server/local-label.js";
import { loadStreamAnalysisConfig, checkStreamAnalysisConfig } from "../src/server/stream-analysis/config.js";
import { PROFILE_ID } from "../src/core/constants.js";

/** 旧 AI / 旧本地 / 未知标注都需要走当前本地引擎；人工修正跳过。 */
export function staleItems(store, version = LOCAL_LABEL_VERSION) {
  return store.getItems().filter((item) => {
    const status = item?.annotation?.status;
    if (!status || status === "manual") return false;
    if (status === "pending") return true;
    return item.annotation?.label_version !== version || item.annotation?.engine !== "local";
  });
}

export async function runRelabel({ store, labeler, limit = 50, dryRun = true, log = () => {} }) {
  const stale = staleItems(store);
  const batch = stale.slice(0, Math.max(1, limit));
  if (dryRun) return { dry_run: true, stale: stale.length, planned: batch.length, relabeled: 0, version: LOCAL_LABEL_VERSION };
  const relabeled = [];
  for (let i = 0; i < batch.length; i += 8) {
    const chunk = batch.slice(i, i + 8);
    const out = await labeler.labelNow(chunk);
    relabeled.push(...out.map((entry) => entry.content_id ?? entry.item?.content_id).filter(Boolean));
    log("已重标 " + Math.min(i + chunk.length, batch.length) + "/" + batch.length);
  }
  return { dry_run: false, stale: stale.length, planned: batch.length, relabeled: relabeled.length, version: LOCAL_LABEL_VERSION };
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
  const loaded = loadStreamAnalysisConfig();
  const problems = checkStreamAnalysisConfig(loaded);
  if (problems.length) throw new Error("本地分类配置有问题：" + problems.join("；"));
  const store = createStore({ file: join(dataDir, "aiwatcher.db"), profileId: PROFILE_ID });
  // 这个工具只需要本地分类出口；用一个永不会被调用的空壳 ai 满足装配约束。
  const labeler = createLabeler({
    store,
    ai: { label: async () => { throw new Error("本地重标不应调用 ai.label"); }, stats: () => ({}), model: null },
    localLabel: createLocalLabel(loaded),
    localVersion: LOCAL_LABEL_VERSION,
    log: (line) => console.error(line),
  });
  const result = await runRelabel({ store, labeler, limit, dryRun, log: (line) => console.error(line) });
  console.log(JSON.stringify({ data_dir: dataDir, ...result }, null, 1));
  if (result.dry_run && result.stale) console.log("确认要重标就加 --yes（只做本地分类，不调用模型）。");
}
