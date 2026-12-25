// 事实核验冲突点定位与展示高亮（纯函数，无 I/O、不读时钟、确定性）。
// 设计：verify-design-docs/PLAN-VERIFY-POST-DEFENSE-ROADMAP-2026-12-25.md §2。
// 原则：模型给出的 mismatch 必须逐字落回原句/引文且不含禁用词；未提供或未通过时，
// 对明确的点状数值/时间/版本差异做纯代码确定性兜底，其余回退精炼摘要，绝不替模型补编。
import { VERIFY } from "./constants.js";
import { claimValues, normaliseText, normaliseYears } from "./claim-context.js";

const MAX_SPAN_CHARS = 24;
const MAX_SUMMARY_CHARS = 36;
const MAX_CLAIM_SPAN_RATIO = 0.75;

const DIFF_LABELS = Object.freeze({
  number: "数值不同",
  time: "时间不同",
  scope: "范围不同",
  mechanism: "机制不同",
  magnitude: "量级不同",
  ranking: "排序不同",
  attribution: "归属不同",
  consensus: "结论不符",
  other: "内容不符",
});

const KNOWN_DIFF_TYPES = new Set(Object.keys(DIFF_LABELS));

function flatText(value) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

function clipChars(value, max) {
  const chars = [...String(value ?? "")];
  return chars.length > max ? chars.slice(0, max - 1).join("") + "…" : chars.join("");
}

function hasBannedWord(text) {
  if (typeof text !== "string" || !text) return false;
  return VERIFY.bannedWords.some((word) => text.includes(word));
}

// 字符级归一化映射：折叠全半角与空白，同时保留每个归一化字符对应的原始 UTF-16 下标，
// 从而把模型在归一化文本里摘出的短语精确映射回原文起止区间。
function normaliseWithMap(raw) {
  const src = String(raw ?? "");
  let norm = "";
  const map = [];
  let inSpace = false;
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      if (norm.length && !inSpace) {
        norm += " ";
        map.push(i);
        inSpace = true;
      }
      continue;
    }
    inSpace = false;
    const folded = normaliseText(ch);
    if (!folded) continue;
    for (let j = 0; j < folded.length; j += 1) {
      norm += folded[j].toLowerCase();
      map.push(i);
    }
  }
  while (norm.endsWith(" ")) {
    norm = norm.slice(0, -1);
    map.pop();
  }
  return { norm, map, src };
}

// 在 text 中逐字定位 span，返回 { text, start, end }（UTF-16 索引，对应原始 text），找不到返回 null。
export function locateSpanInText(text, span, options = {}) {
  if (typeof text !== "string" || !text) return null;
  const rawSpan = flatText(span);
  if (!rawSpan) return null;
  const maxChars = Number.isFinite(options.maxChars) ? options.maxChars : MAX_SPAN_CHARS;
  if ([...rawSpan].length > maxChars) return null;

  const checkRatio = (matched) => {
    if (!Number.isFinite(options.maxRatio)) return true;
    const textLen = [...flatText(text)].length;
    if (!textLen) return false;
    return [...flatText(matched)].length / textLen <= options.maxRatio;
  };

  // 1) 直接精确查找
  const exactAt = text.indexOf(rawSpan);
  if (exactAt >= 0) {
    const matched = text.slice(exactAt, exactAt + rawSpan.length);
    return checkRatio(matched) ? { text: matched, start: exactAt, end: exactAt + matched.length } : null;
  }

  // 2) 折叠全半角与空白后查找，并映射回原文本坐标
  const hay = normaliseWithMap(text);
  const needle = normaliseWithMap(rawSpan).norm;
  if (!needle) return null;
  const at = hay.norm.indexOf(needle);
  if (at < 0) return null;
  const start = hay.map[at];
  const lastIdx = hay.map[at + needle.length - 1];
  if (!Number.isInteger(start) || !Number.isInteger(lastIdx)) return null;
  const end = lastIdx + 1;
  const matched = text.slice(start, end).trim();
  if (!matched) return null;
  const trimmedStart = text.indexOf(matched, start);
  const finalStart = trimmedStart >= 0 ? trimmedStart : start;
  const finalEnd = finalStart + matched.length;
  return checkRatio(matched) ? { text: matched, start: finalStart, end: finalEnd } : null;
}

// 校验模型产出的可选 mismatch 对象。所有 span 必须逐字定位，summary 不得含禁用词。
// 校验不通过的字段静默丢弃；完全无有效信息时返回 null，绝不影响立场计票。
export function sanitizeMismatch(raw, { claimText = "", quote = "" } = {}) {
  if (!raw || typeof raw !== "object") return null;
  const claimHit = typeof raw.claim_span === "string"
    ? locateSpanInText(claimText, raw.claim_span, { maxChars: MAX_SPAN_CHARS, maxRatio: MAX_CLAIM_SPAN_RATIO })
    : null;
  const sourceHit = typeof raw.source_span === "string"
    ? locateSpanInText(quote, raw.source_span, { maxChars: MAX_SPAN_CHARS })
    : null;
  const rawSummary = flatText(raw.summary);
  const summary = rawSummary && !hasBannedWord(rawSummary) ? clipChars(rawSummary, MAX_SUMMARY_CHARS) : null;
  if (!claimHit && !sourceHit && !summary) return null;
  return {
    ...(claimHit ? { claim_span: claimHit.text } : {}),
    ...(sourceHit ? { source_span: sourceHit.text } : {}),
    ...(summary ? { summary } : {}),
  };
}

// ---- 纯代码确定性点状差异兜底（兼容旧缓存与历史已落库结论）----

const UNIT_FAMILY = Object.freeze({
  // 重量
  克: "mass", 千克: "mass", 公斤: "mass", 斤: "mass", 吨: "mass", 万吨: "mass", 亿吨: "mass",
  g: "mass", kg: "mass", mg: "mass",
  // 比例
  "%": "ratio", "％": "ratio", "‰": "ratio", 个百分点: "ratio", 百分点: "ratio",
  // 人口/人数
  人: "people", 万人: "people", 亿人: "people", 万对: "people", 对: "people",
  // 金额
  元: "money", 万元: "money", 亿元: "money", 万亿元: "money", 美元: "money", 万美元: "money", 亿美元: "money", 欧元: "money", 亿欧元: "money",
  // 频率
  hz: "freq", khz: "freq", mhz: "freq", ghz: "freq",
  // 电池/功率/容量/存储
  mah: "battery", wh: "battery", w: "power", kw: "power", mw: "power",
  mb: "storage", gb: "storage", tb: "storage",
  // 长度/距离
  mm: "length", cm: "length", m: "length", km: "length", 毫米: "length", 厘米: "length", 米: "length", 千米: "length", 公里: "length",
  // 时长
  秒: "duration", 分钟: "duration", 小时: "duration", 天: "duration", 年: "duration", ms: "duration",
  // 计数
  万: "count", 亿: "count", 次: "count", 万次: "count", 亿次: "count", 台: "count", 万台: "count", 辆: "count", 万辆: "count", 倍: "mult",
});

const SCALE_MULT = Object.freeze({
  亿吨: 1e8, 万吨: 1e4, 吨: 1, 千克: 1e-3, 公斤: 1e-3, 克: 1e-6, g: 1e-6, kg: 1e-3, mg: 1e-9,
  亿人: 1e8, 万人: 1e4, 人: 1, 万对: 1e4, 对: 1,
  万亿元: 1e12, 亿元: 1e8, 万元: 1e4, 元: 1, 亿美元: 1e8, 万美元: 1e4, 美元: 1, 亿欧元: 1e8, 欧元: 1,
  ghz: 1e9, mhz: 1e6, khz: 1e3, hz: 1,
  tb: 1e12, gb: 1e9, mb: 1e6,
  mw: 1e6, kw: 1e3, w: 1,
  km: 1e3, 公里: 1e3, 千米: 1e3, m: 1, 米: 1, cm: 1e-2, 厘米: 1e-2, mm: 1e-3, 毫米: 1e-3,
  亿: 1e8, 万: 1e4, 亿次: 1e8, 万次: 1e4, 次: 1, 万台: 1e4, 台: 1, 万辆: 1e4, 辆: 1,
});

function unitFamilyOf(unit) {
  const key = String(unit ?? "").trim().toLowerCase();
  return UNIT_FAMILY[key] ?? (key || "bare");
}

function scaledValueOf(entry) {
  const num = Number(entry?.number);
  if (!Number.isFinite(num)) return null;
  const key = String(entry?.unit ?? "").trim().toLowerCase();
  const mult = SCALE_MULT[key] ?? 1;
  return num * mult;
}

function valuesEqual(a, b) {
  const va = scaledValueOf(a);
  const vb = scaledValueOf(b);
  if (va === null || vb === null) return false;
  const denom = Math.max(1, Math.abs(va), Math.abs(vb));
  return Math.abs(va - vb) / denom < 1e-6;
}

// 补充提取常见「数字 + 亿吨/万吨/万亿元/美元」等组合单位，避免 claimValues 在部分量词上拆散。
const EXTRA_QTY_RE = /(?<![A-Za-z0-9.])(\d+(?:,\d{3})*(?:\.\d+)?)\s*(万亿元|亿吨|万吨|亿人|万人|万对|亿元|万元|亿美元|万美元|亿欧元|亿次|万次|万台|万辆|个百分点|百分点|千克|公斤|公里|千米|毫米|厘米|分钟|小时|[Mm][Aa][Hh]|[GgMmKk]?[Hh][Zz]|[TtGgMm][Bb]|[KkMm]?[Ww]|[%％‰吨克斤米元人次倍天秒年])/g;

function extractQuantities(text) {
  const seen = new Set();
  const out = [];
  const push = (raw, numStr, unit) => {
    const cleanRaw = flatText(raw);
    const num = Number(String(numStr).replace(/,/g, ""));
    if (!cleanRaw || !Number.isFinite(num)) return;
    // 排除像「2025年」这种四位公历年份，它由日期提取器负责
    if (unit === "年" && num >= 1800 && num <= 2100 && !String(numStr).includes(".")) return;
    const key = cleanRaw + "|" + unit;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ raw: cleanRaw, number: num, unit, family: unitFamilyOf(unit) });
  };
  for (const m of String(text ?? "").matchAll(EXTRA_QTY_RE)) push(m[0], m[1], m[2]);
  if (!out.length) {
    for (const v of claimValues(text)) {
      if (v.unit === "年" && Number(v.number) >= 1800 && Number(v.number) <= 2100) continue;
      push(v.raw, v.number, v.unit);
    }
  }
  return out;
}

const FULL_DATE_RE = /(?:19|20)\d{2}\s*年\s*\d{1,2}\s*月(?:\s*\d{1,2}\s*[日号])?/g;
const YEAR_ONLY_RE = /(?<!\d)((?:19|20)\d{2})\s*年/g;
const VERSION_RE = /(?<![A-Za-z0-9.])v?(\d+(?:\.\d+)+)(?![A-Za-z0-9.])/gi;

function extractDateTokens(text) {
  const hay = normaliseYears(text);
  const full = [...hay.matchAll(FULL_DATE_RE)].map((m) => m[0].replace(/\s+/g, ""));
  if (full.length) return [...new Set(full)];
  const years = [...hay.matchAll(YEAR_ONLY_RE)].map((m) => m[1] + "年");
  return [...new Set(years)];
}

function extractVersions(text) {
  const out = [];
  for (const m of String(text ?? "").matchAll(VERSION_RE)) {
    const val = m[0];
    // 跳过紧跟小数计量单位的普通小数（如 1.6%、3.2亿）
    const tail = String(text ?? "").slice(m.index + val.length);
    if (/^\s*(?:%|％|‰|万|亿|吨|元|人|米|秒|倍|小时|分钟|[A-Za-z])/.test(tail)) continue;
    if (!out.includes(val)) out.push(val);
  }
  return out;
}

export function deriveDeterministicMismatch(claimText, quote, options = {}) {
  const cText = String(claimText ?? "");
  const qText = String(quote ?? "");
  if (!cText || !qText) return null;
  const diff = typeof options.diff === "string" ? options.diff : null;

  // 1) 版本号冲突（先于普通数值，避免 3.12 被当小数）
  const cVers = extractVersions(cText);
  const qVers = extractVersions(qText);
  if (cVers.length === 1 && qVers.length === 1 && cVers[0].replace(/^v/i, "") !== qVers[0].replace(/^v/i, "")) {
    const cSpan = locateSpanInText(cText, cVers[0], { maxChars: MAX_SPAN_CHARS, maxRatio: MAX_CLAIM_SPAN_RATIO });
    const sSpan = locateSpanInText(qText, qVers[0], { maxChars: MAX_SPAN_CHARS });
    if (cSpan && sSpan) return { claim_span: cSpan, source_span: sSpan, diff_type: "number", origin: "deterministic" };
  }

  // 2) 时间/日期冲突（diff 为 time，或两边各自仅有 1 个不同完整日期/年份且无其他数值冲突）
  const cDates = extractDateTokens(cText);
  const qDates = extractDateTokens(qText);
  if (cDates.length === 1 && qDates.length === 1 && cDates[0] !== qDates[0] && (diff === "time" || diff === null)) {
    const cSpan = locateSpanInText(cText, cDates[0], { maxChars: MAX_SPAN_CHARS, maxRatio: MAX_CLAIM_SPAN_RATIO });
    const sSpan = locateSpanInText(qText, qDates[0], { maxChars: MAX_SPAN_CHARS });
    if (cSpan && sSpan) return { claim_span: cSpan, source_span: sSpan, diff_type: "time", origin: "deterministic" };
  }

  // 3) 数值冲突：按同量纲配对，仅当两边该量纲各出现 1 个且数值不等时才确定性标出（宁缺毋滥，绝不乱配对）
  const cNums = extractQuantities(cText);
  const qNums = extractQuantities(qText);
  if (cNums.length && qNums.length && (diff === "number" || diff === null || diff === "other")) {
    const byFamily = (list) => {
      const map = new Map();
      for (const item of list) {
        if (!map.has(item.family)) map.set(item.family, []);
        map.get(item.family).push(item);
      }
      return map;
    };
    const cFam = byFamily(cNums);
    const qFam = byFamily(qNums);
    for (const [family, left] of cFam.entries()) {
      const right = qFam.get(family);
      if (!right || left.length !== 1 || right.length !== 1) continue;
      if (valuesEqual(left[0], right[0])) continue;
      const cSpan = locateSpanInText(cText, left[0].raw, { maxChars: MAX_SPAN_CHARS, maxRatio: MAX_CLAIM_SPAN_RATIO });
      const sSpan = locateSpanInText(qText, right[0].raw, { maxChars: MAX_SPAN_CHARS });
      if (cSpan && sSpan) return { claim_span: cSpan, source_span: sSpan, diff_type: "number", origin: "deterministic" };
    }
    // 兜底：若原句与引文各自全文仅含 1 个数值、且单位不矛盾但写法不同（如 8亿吨 vs 70650万吨已在同量纲处理；这里是裸万/亿与具体计数）
    if (cNums.length === 1 && qNums.length === 1 && !valuesEqual(cNums[0], qNums[0]) && diff === "number") {
      const cSpan = locateSpanInText(cText, cNums[0].raw, { maxChars: MAX_SPAN_CHARS, maxRatio: MAX_CLAIM_SPAN_RATIO });
      const sSpan = locateSpanInText(qText, qNums[0].raw, { maxChars: MAX_SPAN_CHARS });
      if (cSpan && sSpan) return { claim_span: cSpan, source_span: sSpan, diff_type: "number", origin: "deterministic" };
    }
  }

  return null;
}

function diffTypeOf(source, fallback = "other") {
  if (typeof source?.conflict_type === "string" && KNOWN_DIFF_TYPES.has(source.conflict_type)) return source.conflict_type;
  if (typeof source?.diff === "string" && KNOWN_DIFF_TYPES.has(source.diff)) return source.diff;
  return KNOWN_DIFF_TYPES.has(fallback) ? fallback : "other";
}

function cleanRationale(value) {
  const text = flatText(value);
  if (!text || hasBannedWord(text)) return null;
  return clipChars(text, MAX_SUMMARY_CHARS);
}

function effectiveVoteSources(verification) {
  const list = Array.isArray(verification?.assessment_sources)
    ? verification.assessment_sources
    : (Array.isArray(verification?.sources) ? verification.sources : []);
  return list
    .filter((s) => s && (s.stance === "contradict" || s.stance === "support") && s.fact_vote !== false)
    .sort((a, b) => (a.fact_source?.tier ?? a.tier ?? 3) - (b.fact_source?.tier ?? b.tier ?? 3) || String(a.url ?? "").localeCompare(String(b.url ?? "")));
}

// 为一条可疑结论（strong_contradict / weak_contradict / conflicting）构造展示级 highlight。
// 纯函数，无副作用；无足够定位或摘要依据时返回 null（前端自动走原有回退布局）。
export function buildVerificationHighlight(verification) {
  if (!verification || typeof verification !== "object") return null;
  const assessment = verification.assessment;
  if (assessment !== "strong_contradict" && assessment !== "weak_contradict" && assessment !== "conflicting") return null;
  const claimText = typeof verification.claim?.text === "string" ? verification.claim.text : "";
  if (!claimText) return null;

  const votes = effectiveVoteSources(verification);
  const contradicts = votes.filter((s) => s.stance === "contradict");
  if (!contradicts.length) return null;

  // 逐条为反驳票打分：优先 Tier 1，其次同时具备 claim_span + source_span 的模型/确定性结果，再其次有 summary/rationale
  const evaluated = contradicts.map((source) => {
    const quote = typeof source.quote === "string" ? source.quote : "";
    const modelRaw = source.mismatch && typeof source.mismatch === "object" ? source.mismatch : null;
    const modelClaim = modelRaw?.claim_span ? locateSpanInText(claimText, modelRaw.claim_span, { maxChars: MAX_SPAN_CHARS, maxRatio: MAX_CLAIM_SPAN_RATIO }) : null;
    const modelSource = modelRaw?.source_span ? locateSpanInText(quote, modelRaw.source_span, { maxChars: MAX_SPAN_CHARS }) : null;
    const modelSummary = cleanRationale(modelRaw?.summary);
    const rationaleSummary = cleanRationale(source.rationale);

    let claimSpan = modelClaim;
    let sourceSpan = modelSource;
    let origin = (modelClaim || modelSource || modelSummary) ? "model" : null;
    let detType = null;

    if (!claimSpan || !sourceSpan) {
      const det = deriveDeterministicMismatch(claimText, quote, { diff: source.diff ?? null });
      if (det) {
        if (!claimSpan) claimSpan = det.claim_span;
        if (!sourceSpan) sourceSpan = det.source_span;
        detType = det.diff_type;
        if (!origin) origin = "deterministic";
      }
    }

    const summary = modelSummary ?? rationaleSummary ?? null;
    if (!origin && summary) origin = "rationale";

    const hasPair = Boolean(claimSpan && sourceSpan);
    const tier = source.fact_source?.tier ?? source.tier ?? 3;
    const score = (hasPair ? 100 : claimSpan ? 40 : 0) + (summary ? 20 : 0) + (tier === 1 ? 10 : tier === 2 ? 5 : 0);
    return { source, claimSpan, sourceSpan, summary, origin, hasPair, score, detType };
  }).filter((entry) => entry.hasPair || entry.claimSpan || entry.summary);

  if (!evaluated.length) return null;
  evaluated.sort((a, b) => b.score - a.score);
  const best = evaluated[0];
  const diffType = diffTypeOf(best.source, best.detType ?? "other");
  const mode = best.hasPair ? "span_pair" : "summary_only";
  const publisher = flatText(best.source.fact_source?.publisher || best.source.site || "") || null;

  let conflictPair = null;
  if (assessment === "conflicting") {
    const support = votes.find((s) => s.stance === "support") ?? null;
    const contraText = best.summary || (best.sourceSpan ? "资料写「" + best.sourceSpan.text + "」" : (best.source.quote ? clipChars(flatText(best.source.quote), 28) : null));
    const supText = support
      ? (cleanRationale(support.rationale) || (support.quote ? clipChars(flatText(support.quote), 28) : null))
      : null;
    if (contraText || supText) conflictPair = { contradict: contraText, support: supText };
  }

  return {
    mode,
    diff_type: diffType,
    diff_label: DIFF_LABELS[diffType] ?? DIFF_LABELS.other,
    ...(best.claimSpan ? { claim_span: best.claimSpan } : {}),
    ...(best.sourceSpan ? { source_span: best.sourceSpan } : {}),
    ...(best.summary ? { summary: best.summary } : {}),
    source_url: best.source.url ?? null,
    source_title: best.source.title ?? null,
    source_publisher: publisher,
    origin: best.origin,
    ...(conflictPair ? { conflict_pair: conflictPair } : {}),
  };
}

export { DIFF_LABELS };
