// mine 配置装载：读 config/stream-analysis/*.json，合并成 core 需要的 cfg，并给出配置指纹。
// 放在 server 层是因为它做 I/O；core 只接收已装载的普通对象（保持纯函数）。

import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createClassifier } from "../../core/stream-analysis/category.js";
import { createTitleInferencer } from "../../core/stream-analysis/title-infer.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..", "..");
export const TAXONOMY_VERSION_FALLBACK = 1;

function readJSON(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

/**
 * 装载配置。
 * @param {string} [dir] 覆盖 config 目录（测试用）
 */
export function loadStreamAnalysisConfig(dir = join(ROOT, "config", "stream-analysis")) {
  const category = readJSON(join(dir, "category.json"));
  const thresholds = readJSON(join(dir, "thresholds.json"));
  const windowCfg = readJSON(join(dir, "window.json"));
  const lexicon = readJSON(join(dir, "lexicon.json"));
  const events = readJSON(join(dir, "events.json"));

  const cfg = {
    ...thresholds,
    // core 只认一个 window 对象（决策窗口参数）
    window: windowCfg.decision_window,
    windowSample: windowCfg.sample,
    session: windowCfg.session,
    retention: windowCfg.retention,
    flush: windowCfg.flush,
    categoryCount: category.count,
    // 事件层阈值（counter/10 §3）：全部可在 events.json 调整，代码里不含魔法数
    events,
    taxonomyVersion: category.taxonomy_version ?? TAXONOMY_VERSION_FALLBACK,
    classes: category.classes,
    default: category.default,
  };

  const hash = createHash("sha1")
    .update(JSON.stringify([category, thresholds, windowCfg, lexicon, events]))
    .digest("hex")
    .slice(0, 12);

  return {
    cfg,
    category,
    classifier: createClassifier(category),
    inferencer: createTitleInferencer(lexicon),
    configHash: hash,
    taxonomyVersion: cfg.taxonomyVersion,
  };
}

/** 供测试/诊断：判定配置里是否有明显缺失（不抛错，只回报）。 */
export function checkStreamAnalysisConfig(loaded) {
  const problems = [];
  if (!loaded) return ["配置未装载"];
  if (!loaded.cfg?.classes?.length) problems.push("classes 为空");
  if (!Number.isFinite(loaded.cfg?.categoryCount)) problems.push("categoryCount 不是数字");
  if (!loaded.cfg?.gates) problems.push("缺少 gates 段");
  if (!loaded.cfg?.structure) problems.push("缺少 structure 段");
  return problems;
}
