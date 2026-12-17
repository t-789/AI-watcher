#!/usr/bin/env node
// 隔离复测：从指定数据目录只读取出给定视频的字幕，复制进临时数据目录，
// 用真实模型与检索跑一轮手动核验，输出抽取/筛选/结论摘要。绝不写入源数据目录。
// 用法：node tools/retest-verify-quality.mjs --bvs BV1...,BV1... [--source <aiwatcher.db>] [--out <dir>]
// 需要环境变量 DEEPSEEK_API_KEY 与 BOCHA_API_KEY；DeepSeek 补查默认用同一个 DEEPSEEK_API_KEY（可用 DEEPSEEK_SEARCH_KEY 覆盖）。
// macOS 默认 --source 为 ~/Library/Application Support/AI-Watcher/data/aiwatcher.db，其他平台请显式传入。
import { DatabaseSync } from "node:sqlite";
import { copyFileSync, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as constants from "../src/core/constants.js";
import { createAI } from "../src/server/ai.js";
import { createLocalLabel, LOCAL_LABEL_VERSION } from "../src/server/local-label.js";
import { createPageReader, createVerificationSearch } from "../src/server/search.js";
import { createStore } from "../src/server/store.js";
import { loadStreamAnalysisConfig } from "../src/server/stream-analysis/config.js";
import { createVerifier } from "../src/server/verifier.js";

const args = process.argv.slice(2);
const argOf = (name, fallback) => { const i = args.indexOf(name); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const DEFAULT_SOURCE = join(process.env.HOME ?? "", "Library", "Application Support", "AI-Watcher", "data", "aiwatcher.db");
const SOURCE = argOf("--source", DEFAULT_SOURCE);
const BV_LIST = String(argOf("--bvs", "")).split(",").map((s) => s.trim()).filter(Boolean);
const OUT_DIR = argOf("--out", mkdtempSync(join(tmpdir(), "ai-watcher-retest-")));
const MODEL_KEY = String(process.env.DEEPSEEK_API_KEY ?? "").trim();
const SEARCH_KEY = String(process.env.BOCHA_API_KEY ?? "").trim();
// DeepSeek Search 与模型 API 共用同一个 Key；DEEPSEEK_SEARCH_KEY 可单独覆盖。
const SUPPLEMENT_KEY = String(process.env.DEEPSEEK_SEARCH_KEY || process.env.DEEPSEEK_API_KEY || "").trim();
if (!BV_LIST.length) throw new Error("必须用 --bvs 指定至少一个 BV 号（逗号分隔）");
if (!MODEL_KEY) throw new Error("缺少环境变量 DEEPSEEK_API_KEY");
if (!SEARCH_KEY) throw new Error("缺少环境变量 BOCHA_API_KEY（核验需要在线检索）");
if (!existsSync(SOURCE)) throw new Error("找不到源数据库：" + SOURCE);

// 先把源库（及 WAL/SHM）复制到临时目录再只读打开：源目录可能被正在运行的应用占用，绝不写源库。
const srcCopy = join(OUT_DIR, "source-copy.db");
copyFileSync(SOURCE, srcCopy);
for (const suffix of ["-wal", "-shm"]) {
  if (existsSync(SOURCE + suffix)) copyFileSync(SOURCE + suffix, srcCopy + suffix);
}
const src = new DatabaseSync(srcCopy, { readOnly: true });
const picked = [];
for (const bv of BV_LIST) {
  const row = src.prepare("select * from items where url like ?").get("%" + bv + "%");
  if (!row) throw new Error("源库没有找到视频：" + bv);
  const segments = src.prepare("select t_ms, t_end_ms, text, source from transcript_segments where content_id=? order by t_ms").all(row.content_id);
  picked.push({ bv, row, segments });
}
src.close();

const json = (value, fallback) => { try { return JSON.parse(value); } catch { return fallback; } };
const store = createStore({ file: join(OUT_DIR, "aiwatcher.db"), profileId: constants.PROFILE_ID });
for (const { row, segments } of picked) {
  store.upsertItem({
    content_id: row.content_id, platform: row.platform, canonical_key: row.canonical_key,
    title: row.title ?? "", url: row.url ?? "", source_id: row.source_id, source_name: row.source_name,
    duration_s: row.duration_s, view_count: row.view_count, danmaku_count: row.danmaku_count,
    published_at: row.published_at, fetched_at: row.fetched_at, desc: row.desc_text ?? "",
    comments: json(row.comments, []), tags: json(row.tags, []), topics: json(row.topics, []),
    facets: json(row.facets, []), value_notes: json(row.value_notes, null), origin: row.origin ?? "real",
    annotation: json(row.annotation, { status: "pending", model: null, at: null }),
  });
  store.upsertSegments(row.content_id, segments.map((s) => ({ t: s.t_ms / 1000, t_end: s.t_end_ms / 1000, text: s.text, source: s.source })));
}

const ai = createAI({ resolveConfig: async () => ({ key: MODEL_KEY }), cachePath: join(OUT_DIR, "ai-cache.jsonl") });
await ai.refresh();
const search = createVerificationSearch({
  primary: { resolveConfig: async () => ({ key: SEARCH_KEY }), cachePath: join(OUT_DIR, "search-cache-bocha.jsonl") },
  supplement: { resolveConfig: async () => (SUPPLEMENT_KEY ? { key: SUPPLEMENT_KEY } : null), cachePath: join(OUT_DIR, "search-cache-deepseek.jsonl") },
});
await search.refresh();
const localLabel = createLocalLabel(loadStreamAnalysisConfig());
const verifier = createVerifier({
  store, ai, search, localLabel, localVersion: LOCAL_LABEL_VERSION, strategy: "agent",
  pageReader: createPageReader(), bodyFetch: { defaultEnabled: process.env.VERIFY_FETCH_BODY !== "0" },
  now: () => Date.now(), log: (...parts) => process.stderr.write(parts.join(" ") + "\n"),
});

const report = { at: new Date().toISOString(), outDir: OUT_DIR, models: { model: ai.model, endpoint: ai.endpoint }, search: search.status(), videos: [] };
for (const { bv, row } of picked) {
  const before = ai.stats();
  const out = await verifier.run(row.content_id, { trigger: "manual" });
  const after = ai.stats();
  const round = out.last_round ?? null;
  const entry = {
    bv, content_id: row.content_id, title: row.title, status: out.status, gate: out.gate,
    localLabel: { content_type: out.item?.value_notes?.content_type ?? store.getItem(row.content_id)?.value_notes?.content_type ?? null, annotation: store.getItem(row.content_id)?.annotation ?? null },
    modelCalls: { requests: (after.requests ?? 0) - (before.requests ?? 0), plans: (after.plans ?? 0) - (before.plans ?? 0), selections: (after.selections ?? 0) - (before.selections ?? 0) },
    round: round ? { status: round.status, strategy: round.strategy, guard_mode: round.guard_mode, claim_count: round.claim_count, extract_raw_count: round.extract_raw_count, extract_dropped: round.extract_dropped, selection: round.selection, deferred: round.deferred, errors: round.errors, steps: Array.isArray(round.steps) ? round.steps.length : 0 } : null,
    claims: (out.claims ?? []).map((c) => ({
      text: c.text, kind: c.kind, role: c.semantic?.role ?? null, expression: c.semantic?.expression ?? null,
      attitude: c.semantic?.attitude ?? null, entity: c.context?.entity ?? null,
      assessment: c.verification?.assessment ?? null,
      assessment_label: c.verification?.assessment_label ?? c.verification?.assessmentLabel ?? null,
      assessment_reason: c.verification?.assessment_reason ?? c.verification?.reason ?? null,
      sources: Array.isArray(c.verification?.assessment_sources) ? c.verification.assessment_sources.length : null,
    })),
    verifications: (out.verifications ?? []).map((v) => ({
      text: v.claim?.text ?? null, role: v.claim?.semantic?.role ?? null,
      assessment: v.assessment ?? null, assessment_label: v.assessment_label ?? v.assessmentLabel ?? null,
      assessment_reason: v.assessment_reason ?? v.reason ?? null,
      sources: Array.isArray(v.assessment_sources) ? v.assessment_sources.length : 0,
    })),
  };
  report.videos.push(entry);
  const label = entry.claims.map((c) => "    - [" + (c.role ?? "-") + "] " + (c.assessment ?? "?") + " ｜ " + c.text).join("\n");
  console.log("\n===== " + bv + " ｜ " + row.title);
  console.log("gate=" + entry.gate?.status + " round=" + (entry.round?.status ?? "-") + " claims=" + entry.claims.length + " modelReqs=" + entry.modelCalls.requests);
  if (entry.round?.selection) console.log("selection=" + JSON.stringify(entry.round.selection));
  if (label) console.log("claims:\n" + label);
  if (entry.round?.extract_dropped) console.log("dropped=" + JSON.stringify(entry.round.extract_dropped));
}
writeFileSync(join(OUT_DIR, "report.json"), JSON.stringify(report, null, 2));
console.log("\nreport: " + join(OUT_DIR, "report.json"));
store.close();
