// 默认只校验固定口播。--live 使用环境变量中的凭据，发出计费请求。
import { readFileSync, readdirSync } from "node:fs";
import { VERIFY } from "../src/core/constants.js";
import { createAI } from "../src/server/ai.js";
import { createSearch } from "../src/server/search.js";
import { createStore } from "../src/server/store.js";
import { createVerifier } from "../src/server/verifier.js";

const rates = { cache_hit_per_million: 0.02, cache_miss_per_million: 1, output_per_million: 4, bocha_per_thousand: 3.6 };
const scripts = new URL("../fact-test/scripts/", import.meta.url);
const files = readdirSync(scripts).filter((name) => /^F\d{2}-.+-[AB]\.md$/.test(name)).sort();

function loadSample(filename) {
  const [heading, ...lines] = readFileSync(new URL(filename, scripts), "utf8").trim().split(/\r?\n/);
  if (!/^标题：\S/.test(heading) || lines.length < 3 || lines.length > 5) throw new Error("口播格式有误：" + filename);
  const segments = lines.map((line) => {
    const match = /^(\d{2}):([0-5]\d) (\S.*)$/.exec(line);
    if (!match) throw new Error("字幕格式有误：" + filename);
    const t = Number(match[1]) * 60 + Number(match[2]);
    return { t, t_end: t + 3, text: match[3] };
  });
  const validTiming = segments.every(({ t }, index) => index === 0 ? t === 0 : t - segments[index - 1].t >= 3 && t - segments[index - 1].t <= 6);
  if (!validTiming) throw new Error("字幕时间有误：" + filename);
  return { filename, title: heading.slice(3), segments };
}

function summarizeUsage(tokens, search) {
  const unmetered = tokens.http_attempts - tokens.metered_responses;
  const deepseek = (tokens.prompt_cache_hit_tokens * rates.cache_hit_per_million
    + tokens.prompt_cache_miss_tokens * rates.cache_miss_per_million
    + tokens.completion_tokens * rates.output_per_million) / 1_000_000;
  const bocha = search.requests * rates.bocha_per_thousand / 1_000;
  return {
    deepseek: { ...tokens, unmetered_attempts: unmetered },
    bocha: search,
    fee_cny: { deepseek_reported: deepseek, bocha_by_requests: bocha, total: unmetered || search.failures ? null : deepseek + bocha },
  };
}

function delta(after, before) {
  return Object.fromEntries(Object.keys(before).map((key) => [key, after[key] - before[key]]));
}

function searchCounts(search) {
  const { requests, failures, cache_hits } = search.status();
  return { requests, failures, cache_hits };
}

async function run(samples) {
  // 测评脚本自己显式读环境变量；产品运行时只从「服务连接」的凭据库取 Key。
  const ai = createAI({ apiKey: String(process.env.DEEPSEEK_API_KEY ?? "").trim() });
  const search = createSearch({ provider: "bocha", apiKey: String(process.env.BOCHA_API_KEY ?? "").trim(), cacheTtlMs: 0, dailyBudget: samples.length * VERIFY.maxClaims });
  if (ai.mode !== "live" || search.mode !== "live") throw new Error("实测需要已有的 DEEPSEEK_API_KEY 和 BOCHA_API_KEY 环境变量");
  const report = {
    started_at: new Date().toISOString(),
    model: ai.model, policy: VERIFY.sourcePolicyVersion, strategy: "legacy", body_fetch: false,
    rates_cny: rates, samples: [],
  };
  const started = performance.now();
  const cpuStarted = process.cpuUsage();
  const store = createStore();
  const verifier = createVerifier({ store, ai, search, strategy: report.strategy });
  try {
    for (const { filename, title, segments } of samples) {
      const content_id = `synthetic-${filename.slice(0, -3)}`;
      const url = `https://example.org/${content_id}`;
      const duration = segments.at(-1).t_end;
      store.upsertItem({ content_id, platform: "bilibili", canonical_key: url, url, title, duration_s: duration, origin: "synthetic",
        topics: [{ t: "news", w: 1 }], value_notes: { content_type: "资讯" }, annotation: { status: "manual" } });
      store.upsertSegments(content_id, segments, { origin: "synthetic" });
      store.setCoverage({ content_id, intervals: [[0, duration]], duration_s: duration, subtitle_seen: true });

      const before = ai.usageStats();
      const beforeSearch = searchCounts(search);
      const result = await verifier.run(content_id, { trigger: "manual" });
      const { elapsed_ms, errors, extract_cached } = result.last_round;
      report.samples.push({ filename, status: result.status, elapsed_ms, errors, extract_cached,
        verdicts: result.verifications.map(({ verdict, reason }) => ({ verdict, reason })),
        ...summarizeUsage(delta(ai.usageStats(), before), delta(searchCounts(search), beforeSearch)),
      });
    }
  } finally {
    store.close();
  }
  const cpu = process.cpuUsage(cpuStarted);
  const timings = report.samples.map(({ elapsed_ms }) => elapsed_ms).sort((a, b) => a - b);
  const middle = Math.floor(timings.length / 2);
  const batch = summarizeUsage(ai.usageStats(), searchCounts(search));
  report.summary = {
    sample_count: samples.length,
    rounds_with_errors: report.samples.filter(({ errors }) => errors.length).length,
    elapsed_ms: { min: timings[0], median: (timings[middle] + timings[Math.ceil(timings.length / 2) - 1]) / 2,
      mean: timings.reduce((sum, ms) => sum + ms, 0) / timings.length, max: timings.at(-1) },
    batch_elapsed_ms: Math.round(performance.now() - started),
    process_cpu_ms: (cpu.user + cpu.system) / 1_000,
    process_peak_rss_kib: process.resourceUsage().maxRSS,
    deepseek_logical_requests: ai.stats().requests,
    ...batch,
    mean_fee_cny: batch.fee_cny.total === null ? null : batch.fee_cny.total / samples.length,
  };
  console.log(JSON.stringify(report, null, 2));
}

const args = process.argv.slice(2);
if (args.length > 1 || (args[0] && !["--check", "--live"].includes(args[0]))) throw new Error("用法：node tools/benchmark-verify.mjs [--check | --live]");
if (files.length !== 14) throw new Error("应有 7 对共 14 份口播");
const samples = files.map(loadSample);
for (let i = 0; i < samples.length; i += 2) {
  const [a, b] = samples.slice(i, i + 2);
  if (!a.filename.endsWith("-A.md") || a.filename.replace(/-A\.md$/, "-B.md") !== b.filename || a.title !== b.title
      || a.segments.length !== b.segments.length || a.segments.some(({ t }, j) => t !== b.segments[j].t)
      || a.segments.filter(({ text }, j) => text !== b.segments[j].text).length !== 1) {
    throw new Error("口播配对有误：" + a.filename);
  }
}

if (args[0] === "--live") await run(samples);
else console.log("口播校验通过，7 对共 14 份。");
