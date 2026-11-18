// 评测与产品实现分离：预期标签来自冻结样本，不调用待测模型生成答案。
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";

export const normalize = (text) => String(text ?? "").replace(/\s+/g, " ").trim().replace(/[。！？.!?]+$/, "");
export function readCases(dir) {
  const rows = [];
  const ids = new Set();
  for (const name of readdirSync(dir).filter((f) => f.endsWith(".jsonl")).sort()) {
    for (const [i, line] of readFileSync(join(dir, name), "utf8").split("\n").entries()) {
      if (!line.trim()) continue;
      let row;
      try { row = JSON.parse(line); } catch { throw new Error(`${name}:${i + 1} 不是合法 JSON`); }
      if (!row || typeof row !== "object" || typeof row.id !== "string" || !row.id.trim() || ids.has(row.id)) throw new Error(`${name}:${i + 1} id 缺失或重复`);
      ids.add(row.id);
      rows.push(row);
    }
  }
  if (!rows.length) throw new Error(`没有评测数据：${dir}`);
  return rows;
}

// 与输入的相邻字幕拼段约定一致；不引入待测抽取器，避免校验失败例被预处理静默删掉。
function inputTexts(row) {
  const passages = [];
  let previous = null;
  for (const segment of [...row.segments].sort((a, b) => a.t - b.t)) {
    if (!previous || segment.t - previous.t > 12) passages.push(segment.text);
    else passages[passages.length - 1] += " " + segment.text;
    previous = segment;
  }
  return [row.title, row.desc, ...row.comments, ...passages].map(normalize);
}

export function validateClaimCases(rows) {
  const seedSplits = new Map();
  for (const row of rows) {
    const fail = (why) => { throw new Error(`${row.id}: ${why}`); };
    if (typeof row.title !== "string" || !row.title.trim()) fail("缺 title");
    if (typeof row.desc !== "string" || !Array.isArray(row.comments) || !row.comments.every((s) => typeof s === "string")) fail("desc/comments 格式不合法");
    if (!Array.isArray(row.segments) || !row.segments.every((s) => Number.isFinite(s?.t) && typeof s?.text === "string")) fail("segments 格式不合法");
    for (const key of ["expected_claims", "opinions"]) {
      if (!Array.isArray(row[key]) || !row[key].every((s) => typeof s === "string" && s.trim())) fail(`${key} 必须是非空字符串数组（允许数组为空）`);
    }
    const hay = inputTexts(row);
    for (const text of [...row.expected_claims, ...row.opinions]) if (!hay.some((s) => s.includes(normalize(text)))) fail(`标注不在输入原文中：${text}`);
    if (new Set(row.expected_claims.map(normalize)).size !== row.expected_claims.length) fail("预期断言重复");
    if (row.expected_claims.some((c) => row.opinions.map(normalize).includes(normalize(c)))) fail("事实与观点标注冲突");
    if (row.seed_id && row.split) {
      if (seedSplits.has(row.seed_id) && seedSplits.get(row.seed_id) !== row.split) fail("同一种子跨 split 泄漏");
      seedSplits.set(row.seed_id, row.split);
    }
  }
  return rows;
}

// 严格原句匹配（仅归一空白、句末标点），一对一计数；不把残句包含关系当正确。
// 这是可复现的保守指标，不代替语义人工复核；等义改写须人工单独裁决。
export function scoreClaims(row, output) {
  const expected = row.expected_claims.map(normalize);
  const actual = (output.claims ?? []).map((c) => normalize(c.text));
  const remaining = new Set(expected);
  let hits = 0;
  for (const text of actual) if (remaining.delete(text)) hits++;
  return {
    expected: expected.length, returned: actual.length, hits,
    opinion_leaks: actual.filter((c) => row.opinions.some((o) => c && (normalize(o).includes(c) || c.includes(normalize(o))))).length,
    degraded: output.degraded === true,
    exact: output.degraded !== true && hits === expected.length && hits === actual.length,
    missing: [...remaining],
    unexpected: actual.filter((text) => !expected.includes(text)),
  };
}

export function summarizeClaims(results) {
  const sum = (key) => results.reduce((n, r) => n + Number(r.score[key] ?? 0), 0);
  return { samples: results.length, exact: sum("exact"), degraded: sum("degraded"), expected: sum("expected"), hits: sum("hits"), returned: sum("returned"), opinion_leaks: sum("opinion_leaks") };
}
export const fingerprint = (value) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const fraction = (n, d) => d ? `${n}/${d} = ${(n / d * 100).toFixed(1)}%` : `${n}/${d} = N/A`;

export function validateStanceCases(rows) {
  for (const row of rows) {
    const fail = (why) => { throw new Error(`${row.id}: ${why}`); };
    if (!row.claim?.text || !Array.isArray(row.sources) || !row.sources.length) fail("缺 claim/sources");
    if (row.origin !== "synthetic" || row.review?.status !== "draft") fail("模拟资料必须声明 synthetic/draft");
    const ids = new Set();
    for (const source of row.sources) {
      if (!source.source_id || ids.has(source.source_id) || typeof source.title !== "string" || typeof source.snippet !== "string") fail("来源格式/id 不合法");
      ids.add(source.source_id);
      const url = new URL(source.url);
      if (!url.hostname.endsWith(".example")) fail("模拟来源只允许 .example 域名");
      if (!["support", "contradict", "irrelevant"].includes(row.expected_stances?.[source.source_id])) fail("缺逐来源预期标签");
    }
    if (Object.keys(row.expected_stances).length !== ids.size) fail("预期标签含未知来源");
  }
  return rows;
}

export function validateRuleCases(rows) {
  for (const row of rows) {
    if (!Array.isArray(row.tiers_stances) || !row.tiers_stances.every((pair) => Array.isArray(pair) && pair.length === 2 && [1, 2, 3, 4].includes(pair[0]) && ["support", "contradict", "irrelevant"].includes(pair[1]))) throw new Error(`${row.id}: tiers_stances 不合法`);
    if (typeof row.search_ok !== "boolean" || typeof row.judge_ok !== "boolean" || !["consistent", "contradicted", "partially_off", "undetermined"].includes(row.expected_verdict) || !(row.expected_reason === null || typeof row.expected_reason === "string")) throw new Error(`${row.id}: 聚合预期不合法`);
  }
  return rows;
}
