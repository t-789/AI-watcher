// 科普/学科术语的窄归一化与查询词替换检测（纯函数，不读时钟、无 I/O）。
// 只处理大小写、常见助词/量词后缀和查询规划引入的同音替换；不改写 claim.text。
import { charSimilarity } from "./pinyin.js";

const HAN_ONLY = /^[\u3400-\u9fff]+$/u;
const HAN_CHAR = /^[\u3400-\u9fff]$/u;
const LAYOUT = /[\s\u00a0，。；：、,.!?;:'"“”‘’()（）\[\]【】]/g;
const DIGIT = /\d/;
const STOP_TERMS = new Set([
  "的", "了", "是", "在", "有", "和", "与", "及", "或", "把", "被", "将", "比", "从", "到", "很", "也", "都", "就", "还", "又", "而", "且", "那", "这", "为", "以", "于", "之",
  "我们", "他们", "这个", "那个", "可以", "进行", "以及", "因为", "所以", "但是", "如果", "一个", "一些", "这种", "那种",
  // 句法功能词、时间副词和高频虚词不是可被同音纠正的对象词。
  // 允许它们参与同音匹配会把「一直」误认成「抑制」这类普通词语替换。
  "一直", "已经", "曾经", "正在", "现在", "目前", "当时", "后来", "然后", "最后", "首先", "同时", "此外", "另外",
  "这样", "那样", "这里", "那里", "一下", "一起", "一样", "一边", "一定", "一般", "可能", "应该", "必须", "需要",
  "没有", "不是", "不能", "不会", "就是", "还有", "关于", "对于", "通过", "开始", "结束", "包括", "比如", "例如",
  "不过", "虽然", "而且", "并且", "或者", "还是", "只是", "总是", "其实", "当然", "甚至", "大约", "左右", "以上", "以下",
]);

function normaliseLayout(value) {
  return String(value ?? "").normalize("NFKC").replace(LAYOUT, "");
}

export function normaliseScienceText(value) {
  return normaliseLayout(value).toLowerCase();
}

// 用于匹配的归一化：状态(下)的 → 状态，长词去掉“的”，末尾“分子”可省略。
export function normaliseScienceMatch(value) {
  let text = normaliseScienceText(value);
  text = text.replace(/状态(?:下)?的/g, "状态").replace(/状态下/g, "状态");
  if ([...text].length >= 4) text = text.replace(/的/g, "");
  if (text.endsWith("分子")) {
    const stripped = text.slice(0, -2);
    if ([...stripped].length >= 2) text = stripped;
  }
  return text;
}

// 生成受控等价写法：不改变原词，只增加可用于同一对象匹配的写法。
export function scienceTermAliases(term) {
  const base = normaliseLayout(term);
  if (!base) return [];
  const out = new Set([base]);
  const transforms = [
    (value) => value.replace(/状态的/g, "状态下的"),
    (value) => value.replace(/状态下/g, "状态的"),
    (value) => value.replace(/状态(?:下)?的/g, "状态"),
    (value) => value.replace(/状态下/g, "状态"),
    (value) => ([...value].length >= 4 ? value.replace(/的/g, "") : value),
    (value) => (value.endsWith("分子") && [...value.slice(0, -2)].length >= 2 ? value.slice(0, -2) : value),
  ];
  let changed = true;
  let guard = 0;
  while (changed && guard < 4) {
    changed = false;
    guard += 1;
    for (const value of [...out]) {
      for (const transform of transforms) {
        const next = transform(value).replace(/的{2,}/g, "的").replace(/下的的/g, "下的").replace(/状态的的/g, "状态的");
        if (next && next !== value && next.length >= 2 && !out.has(next)) {
          out.add(next);
          changed = true;
        }
      }
    }
  }
  for (const value of [...out]) out.add(value.toLowerCase());
  return [...out].slice(0, 48);
}

export function sameScienceTerm(left, right) {
  const a = normaliseScienceMatch(left);
  const b = normaliseScienceMatch(right);
  return Boolean(a) && a === b;
}

export function entityAliasMap(terms) {
  const out = {};
  for (const term of Array.isArray(terms) ? terms : [terms]) {
    const name = String(term ?? "").trim();
    if (!name) continue;
    const aliases = scienceTermAliases(name);
    if (aliases.length) out[name] = [...new Set([...(out[name] ?? []), ...aliases])];
  }
  return out;
}

// 查询词替换的硬门槛：2 字差异必须精确同音；3 字以上逐字近音且均分 ≥ 0.90。
function compareNormalised(original, corrected) {
  const left = [...original];
  const right = [...corrected];
  if (!left.length || left.length !== right.length) return null;
  let diffCount = 0;
  let sum = 0;
  for (let i = 0; i < left.length; i += 1) {
    if (left[i] === right[i]) continue;
    if (DIGIT.test(left[i]) || DIGIT.test(right[i])) return null;
    const score = HAN_CHAR.test(left[i]) && HAN_CHAR.test(right[i]) ? charSimilarity(left[i], right[i]) : 0;
    if (score === 0) return null;
    diffCount += 1;
    sum += score;
  }
  if (!diffCount) return { kind: "normalization", verified: true, score: 1, diffCount: 0 };
  const mean = sum / diffCount;
  const verified = diffCount <= 2 ? mean === 1 : mean >= 0.9;
  return { kind: "homophone", verified, score: mean, diffCount };
}

// 校验一个已定位的查询词替换（原词来自断言原文，纠正词来自查询）。
export function validateQueryTermCorrection({ original, corrected } = {}) {
  const source = String(original ?? "").trim();
  const target = String(corrected ?? "").trim();
  if (!source || !target || source === target) return null;
  if (DIGIT.test(source) || DIGIT.test(target)) return null;
  if (STOP_TERMS.has(normaliseScienceText(source)) || STOP_TERMS.has(normaliseScienceText(target))) return null;
  const left = normaliseScienceMatch(source);
  const right = normaliseScienceMatch(target);
  if (!left || !right || left.length < 2 || left.length > 6) return null;
  const result = compareNormalised(left, right);
  if (!result) return null;
  if (result.kind === "normalization") return { ...result, original: source, corrected: target };
  // 纯同音替换只接受中文；混合拉丁词的大小写/后缀差异走 normalization。
  if (!HAN_ONLY.test(left) || !HAN_ONLY.test(right)) return null;
  return { ...result, original: source, corrected: target };
}

// 清理旧记录中按当前词表已不允许的查询同音替换。
// 只丢弃功能词/普通副词上的同音替换，normalization 与其他已完成校验的替换保持原样。
export function sanitizeQueryCorrections(entries) {
  if (!Array.isArray(entries)) return [];
  return entries.filter((entry) => {
    if (!entry || typeof entry !== "object") return false;
    if (entry.kind !== "homophone") return true;
    return !STOP_TERMS.has(normaliseScienceText(entry.original));
  });
}

function segmentsOf(claimText, context) {
  const out = [];
  const push = (value) => {
    const text = String(value ?? "").trim();
    if (text) out.push(text);
  };
  push(claimText);
  push(context?.entity);
  for (const value of Array.isArray(context?.qualifiers) ? context.qualifiers : []) push(value);
  for (const anchor of Array.isArray(context?.anchors) ? context.anchors : []) {
    if (anchor?.kind === "entity" || anchor?.kind === "model") push(anchor.quote);
  }
  return [...new Set(out)];
}

function aliasSources(context) {
  const out = [];
  const push = (value) => {
    const text = String(value ?? "").trim();
    if (text) out.push(text);
  };
  push(context?.entity);
  for (const anchor of Array.isArray(context?.anchors) ? context.anchors : []) {
    if (anchor?.kind === "entity") push(anchor.quote);
  }
  return [...new Set(out)];
}

// 找出查询里相对断言原文的替换：先识别代码生成的等价写法（normalization），再识别同音替换。
// 不修改 query 或 claim.text；返回的记录由调用方决定是否用于绑定、封顶与展示。
export function detectQueryTermSubstitutions(claimText, query, context = null) {
  const tokens = String(query ?? "").split(/\s+/).map((token) => token.trim()).filter(Boolean);
  if (!tokens.length) return [];
  const segments = segmentsOf(claimText, context);
  const aliasOwners = aliasSources(context);
  const aliases = new Map();
  for (const owner of aliasOwners) {
    for (const alias of scienceTermAliases(owner)) {
      if (!aliases.has(alias)) aliases.set(alias, owner);
    }
  }
  const out = [];
  const seen = new Set();
  for (const token of tokens) {
    if (DIGIT.test(token)) continue;
    const normalizedToken = normaliseScienceText(token);
    if (normalizedToken.length < 2 || STOP_TERMS.has(normalizedToken)) continue;
    if (segments.some((segment) => normaliseScienceText(segment).includes(normalizedToken))) continue;
    const aliasOwner = aliases.get(normalizedToken);
    if (aliasOwner) {
      const key = "normalization|" + aliasOwner + "|" + token;
      if (!seen.has(key)) {
        seen.add(key);
        out.push({ original: aliasOwner, corrected: token, verified: true, kind: "normalization", score: 1 });
      }
      continue;
    }
    let best = null;
    for (const segment of segments) {
      const chars = [...segment];
      for (let length = Math.max(2, normalizedToken.length - 2); length <= normalizedToken.length + 3; length += 1) {
        for (let start = 0; start + length <= chars.length; start += 1) {
          const windowText = chars.slice(start, start + length).join("");
          const windowNorm = normaliseScienceMatch(windowText);
          if (windowNorm.length !== normalizedToken.length) continue;
          const check = validateQueryTermCorrection({ original: windowText, corrected: token });
          if (!check || check.kind !== "homophone") continue;
          if (!best || check.score > best.score) best = { ...check, original: windowText, corrected: token };
        }
      }
    }
    if (!best) continue;
    const key = best.kind + "|" + best.original + "|" + best.corrected;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ original: best.original, corrected: best.corrected, verified: best.verified, kind: best.kind, score: best.score });
  }
  return out;
}

export function homophoneQueryCorrections(context) {
  const list = Array.isArray(context?.query_corrections) ? context.query_corrections : [];
  return list.filter((entry) => entry && entry.kind === "homophone");
}
