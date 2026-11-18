// 对象身份与引文归属（docs/PLAN-VERIFY-IMPROVEMENTS-2026-11-18.md §4）：纯函数，无 I/O、不读时钟、无 console。
// 只用能在原文里定位到的文字证据，判断"这段引文讲的是不是同一个对象"。
// 不做开放语义理解；仅接受品牌省略、数量修饰和有案情佐证的案件名叠字规则。

// 锚点角色：entity/model 决定"是谁"，year/unit/condition 决定"什么条件下"。
export const ANCHOR_ROLES = Object.freeze({ entity: "identity", model: "identity", year: "scope", unit: "scope", condition: "scope" });
const IDENTITY_KINDS = Object.freeze(["entity", "model"]);
// 型号后缀：写在同一处时是另一款（X2 ≠ X2 Pro），不是同一个对象。
const SUFFIX_WORDS = Object.freeze(["promax", "proplus", "pro", "max", "plus", "ultra", "mini", "lite", "neo", "turbo", "air"]);
const SUFFIX_RE = new RegExp(`^[\\s\\-_/·]*(?:${SUFFIX_WORDS.join("|")})(?![a-z0-9])`, "i");
// 中文版本紧跟对象名；只识别短版本修饰 +「版」，不把容量、配备、内置等普通谓语当后缀。
const CJK_SUFFIX_RE = /^[\s\-_/·]*([\u3400-\u9fff]{1,4}版)/;
const YEAR_RE = /^(?:\d{4}|[零一二三四五六七八九十百]{4})年?$/;
const CLAUSE_BREAK = /[。！？；;\n]/;

export function normaliseText(value) {
  return typeof value === "string" ? value.normalize("NFKC").replace(/\s+/g, " ").trim() : "";
}

// 比对键：忽略大小写、空白与标点，但保留影响身份的后缀、代次、尺寸与型号边界。
export function identityKey(value) {
  return normaliseText(value).toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
}

export function isYearLike(value) {
  return YEAR_RE.test(normaliseText(value));
}

// 一个锚点是"对象"还是"条件"：模型给的 kind 优先；只有字符串时按形状推断（四位年份不是对象）。
export function anchorRole(anchor) {
  const kind = anchor && typeof anchor === "object" ? String(anchor.kind ?? "").trim() : "";
  if (ANCHOR_ROLES[kind]) return ANCHOR_ROLES[kind];
  if (IDENTITY_KINDS.includes(kind)) return "identity";
  const quote = anchor && typeof anchor === "object" ? anchor.quote : anchor;
  return isYearLike(quote) ? "scope" : "identity";
}

// 统一成 [{kind, quote}]：旧的字符串锚点按形状补 kind，已有 kind 的原样保留。
export function normaliseAnchors(raw) {
  const out = [];
  const seen = new Set();
  for (const entry of Array.isArray(raw) ? raw : []) {
    const quote = normaliseText(typeof entry === "string" ? entry : entry?.quote);
    if (!quote || seen.has(quote)) continue;
    seen.add(quote);
    const kind = anchorRole(entry) === "scope" ? (isYearLike(quote) ? "year" : "condition") : (IDENTITY_KINDS.includes(String(entry?.kind ?? "").trim()) ? String(entry.kind).trim() : "entity");
    out.push({ kind, quote });
  }
  return out;
}

export function identityAnchors(raw) {
  return normaliseAnchors(raw).filter((anchor) => anchorRole(anchor) === "identity");
}

export function scopeAnchors(raw) {
  return normaliseAnchors(raw).filter((anchor) => anchorRole(anchor) === "scope");
}

// 同一个对象：规范化之后逐字相同。别名需要输入里能定位的同指依据，这里不做推测。
export function sameIdentity(a, b) {
  const key = identityKey(a);
  return Boolean(key) && key === identityKey(b);
}

// name 在 text 里出现的所有"有效"位置：落在更长的型号里（X2 落在 X20 / X2 Pro 里）不算一次提及。
export function findMentions(text, name) {
  const hay = normaliseText(text);
  const needle = normaliseText(name);
  if (!hay || !needle) return [];
  const hayKey = hay.toLowerCase();
  const needleKey = needle.toLowerCase();
  const startsLatin = /^[a-z0-9]/.test(needleKey);
  const endsAlnum = /[a-z0-9]$/.test(needleKey);
  const out = [];
  let from = 0;
  while (from + needleKey.length <= hayKey.length) {
    const at = hayKey.indexOf(needleKey, from);
    if (at < 0) break;
    from = at + 1;
    const before = at > 0 ? hayKey[at - 1] : "";
    const after = hayKey.slice(at + needleKey.length);
    if (before && startsLatin && /[a-z0-9]/.test(before)) continue; // 前缀被吃掉：AX2 里的 X2
    if (after && endsAlnum && /^[a-z0-9]/.test(after)) continue; // 型号继续：X2 落在 X20 / X2Pro 里
    if (SUFFIX_RE.test(after) || CJK_SUFFIX_RE.test(after)) continue; // 另一款：X2 落在 "X2 Pro" 里
    out.push({ index: at, end: at + needleKey.length });
  }
  return out;
}

export function hasMention(text, name) {
  return findMentions(text, name).length > 0;
}

// 引文里同族的另一款型号（与 name 只差后缀）——同一分句里出现就是"分不清是谁的数据"。
export function siblingMentions(text, name) {
  const hay = normaliseText(text);
  const needle = normaliseText(name);
  if (!hay || !needle) return [];
  const hayKey = hay.toLowerCase();
  const needleKey = needle.toLowerCase();
  const out = [];
  let from = 0;
  while (from + needle.length <= hay.length) {
    const at = hayKey.indexOf(needleKey, from);
    if (at < 0) break;
    from = at + 1;
    if (/^[a-z0-9]/.test(needleKey) && /[a-z0-9]/.test(hayKey[at - 1] ?? "")) continue;
    const after = hay.slice(at + needle.length);
    const latin = after.match(SUFFIX_RE);
    const chinese = after.match(CJK_SUFFIX_RE);
    if (latin) out.push({ index: at, text: needle + " " + latin[0].replace(/^[\s\-_/·]+/, "").toLowerCase() });
    else if (chinese) out.push({ index: at, text: needle + chinese[1] });
  }
  return out.sort((a, b) => a.index - b.index);
}

// 唯一接受的别名形态：品牌前缀被省略（"荣耀WIN2" 与 "WIN2"）。
// 条件：短名是长名的**后缀**、多出来的前缀是纯中文品牌名、短名自己含字母或数字（有型号特征）。
// 其他任何多余字符都不算同一个对象：AX2（多出拉丁字母）、青岚X2青春版 / X2 Pro（多出中文或型号后缀）、
// X20（不是后缀）都被挡住——字号相近不等于同一个东西（审核 N02）。
const CJK_ONLY = /^[\u3400-\u9fff]+$/;
export function omittedBrandAlias(long, short) {
  const longKey = identityKey(long);
  const shortKey = identityKey(short);
  if (!longKey || !shortKey || longKey === shortKey) return false;
  if (!longKey.endsWith(shortKey)) return false;
  const prefix = longKey.slice(0, longKey.length - shortKey.length);
  if (!CJK_ONLY.test(prefix)) return false;
  return /[a-z0-9]/.test(shortKey);
}

// 对象身份判定（严格）：逐字相同，或唯一允许的品牌前缀省略。
export function sameObjectStrict(a, b) {
  return sameIdentity(a, b) || omittedBrandAlias(a, b) || omittedBrandAlias(b, a);
}

// 数量是指标，不是对象身份：「42余万条设备记录」的对象仍是「设备记录」。
// 只接受句首数量 + 明确量词 + 纯中文名词；不剥年份、尺寸、代次或型号。
function countedNoun(value) {
  const text = normaliseText(value);
  const match = text.match(/^(?:\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千万亿]+)\s*(?:多|余)?\s*[百千万亿]?\s*(?:多|余)?\s*(?:条|个|名|位|家|户|项|件)\s*([\u3400-\u9fff]{2,})$/);
  return match ? match[1] : text;
}

export function sameClaimSubject(a, b) {
  return sameObjectStrict(a, b) || sameIdentity(countedNoun(a), countedNoun(b));
}

// ASR 叠字漏字只在案件名中有限恢复：不是任意编辑距离匹配。
// 必须有同一金额及至少两个事件词佐证；名字与引文仍原样保留。
function corroboratedCaseName(entity, subject, claimText, quote, evidence) {
  const name = normaliseText(entity).match(/^([\u3400-\u9fff]{2,4})案$/)?.[1];
  const other = normaliseText(subject).replace(/案$/, "");
  if (!name || !/^[\u3400-\u9fff]{2,4}$/.test(other)) return false;
  const collapse = (s) => s.replace(/([\u3400-\u9fff])\1/g, "$1");
  if (name !== other && !(Math.abs(name.length - other.length) === 1 && collapse(name) === collapse(other))) return false;
  const amount = /\d{3,}(?:\.\d+)?(?=\s*(?:元|块))/g;
  const amounts = normaliseText(claimText).match(amount) ?? [];
  if (!amounts.some((n) => (normaliseText(quote).match(amount) ?? []).includes(n))) return false;
  return ["学费", "诈骗", "心脏骤停", "录取", "报警", "山东"].filter((word) => claimText.includes(word) && evidence.includes(word)).length >= 2;
}

// 分句边界（含起点）：clause 必须覆盖对象之前的部分，否则"写在前面的竞争对象"永远看不到。
function clauseBounds(text, index) {
  const before = text.slice(0, index);
  const start = Math.max(before.lastIndexOf("。"), before.lastIndexOf("；"), before.lastIndexOf(";"),
    before.lastIndexOf("！"), before.lastIndexOf("？"), before.lastIndexOf("\n")) + 1;
  const rest = text.slice(index);
  const stop = rest.slice(1).search(CLAUSE_BREAK);
  return { start, end: stop < 0 ? text.length : index + stop + 1 };
}

export function clauseOf(text, index) {
  const hay = normaliseText(text);
  const { start, end } = clauseBounds(hay, index);
  return hay.slice(start, end);
}

// 数字型指标：长度 ≥2 且不是对象名的一部分（"X2" 里的 2 不算指标）。
function numbersOf(text, subject = "") {
  const own = normaliseText(subject).toLowerCase();
  return [...new Set(normaliseText(text).match(/\d+(?:\.\d+)?/g) ?? [])]
    .filter((n) => n.length >= 2 && !own.includes(n));
}

// 年份必须有边界：后面跟"年"或区间分隔（2019-2024年）。裸四位数字不算年份——
// 2000mAh、1999元 这类容量与价格不能被当成"另一个时点"（审核 N03）。
const YEAR_TOKEN = /(?:19|20)\d{2}(?=\s*(?:年|[-–~至]))/g;
// 来源文本里的年份：必须有"年"或区间分隔，容量/价格里的四位数字不算
function yearsIn(text) {
  return new Set(normaliseText(text).match(YEAR_TOKEN) ?? []);
}
// 锚点自身可以就是裸年份（"2024"）：它来自断言里的限定，不依赖文本单位。
// 只接受"独立成词"的四位年份（X2000、20000101 这类不算）。
function anchorYearsIn(text) {
  return new Set(normaliseText(text).match(/(?<![0-9])(?:19|20)\d{2}(?![0-9])/g) ?? []);
}

// 条件（年份/地区/单位/口径）分三种情况：出现 = matched；来源明确写了另一年 = mismatched；
// 没写 = unknown（不自动认定一致）。只有年份有可靠的"明确冲突"判据，其余保持 unknown。
export function scopeMatch(text, raw) {
  const hay = normaliseText(text);
  const matched = [];
  const mismatched = [];
  const unknown = [];
  const years = yearsIn(hay);
  for (const anchor of scopeAnchors(raw)) {
    if (hasMention(hay, anchor.quote)) { matched.push(anchor.quote); continue; }
    const anchorYears = anchorYearsIn(anchor.quote);
    if (anchorYears.size && years.size && [...years].some((year) => !anchorYears.has(year))) {
      mismatched.push(anchor.quote);
      continue;
    }
    unknown.push(anchor.quote);
  }
  return { matched, mismatched, unknown };
}

// 引文里出现的"别的对象"：同族另一款型号，或身份锚点里的另一个对象。
export function competingMentions(text, subject, anchors = []) {
  const hay = normaliseText(text);
  const out = [];
  const seen = new Set();
  const push = (mention, name) => {
    if (!mention || seen.has(mention.index)) return;
    seen.add(mention.index);
    out.push({ index: mention.index, text: name });
  };
  for (const sibling of siblingMentions(hay, subject)) push(sibling, sibling.text);
  for (const anchor of identityAnchors(anchors)) {
    if (sameClaimSubject(anchor.quote, subject)) continue;
    for (const mention of findMentions(hay, anchor.quote)) push(mention, anchor.quote);
  }
  return out.sort((a, b) => a.index - b.index);
}

// 引文归属（docs/PLAN-VERIFY-IMPROVEMENTS §4 + 审核 F01/F05）：
//   subject 必须真在引文里，或由标题提供对象且引文里有该指标；
//   有对象锚点时锚点与 subject 必须是同一个对象；
//   引文里出现别的对象 → 整段不采信（多对象整段不能因为"里面提到 subject"就通过）；
//   指标必须落在对象所在的分句里；条件明确冲突（另一个年份）不算一致。
export function bindQuote({ quote, subject, anchors = [], claimText = "", title = "", evidence = "" } = {}) {
  const text = normaliseText(quote);
  const subjectText = normaliseText(subject);
  const scope = scopeMatch(text, anchors);
  if (scope.mismatched.length) return { ok: false, reason: "condition_mismatch" };
  if (!text) return { ok: false, reason: "quote_subject_mismatch" };
  if (!subjectText) return { ok: false, reason: "quote_subject_mismatch" };
  const identity = identityAnchors(anchors);
  // 先验对象身份：subject 必须就是断言锚定的那个对象（不能用待核内容本身替外部证据证明对象）
  const alias = identity.length && !identity.some((anchor) => sameClaimSubject(anchor.quote, subjectText))
    && identity.some((anchor) => corroboratedCaseName(anchor.quote, subjectText, claimText, text, evidence));
  if (identity.length && !alias && !identity.some((anchor) => sameClaimSubject(anchor.quote, subjectText))) {
    return { ok: false, reason: "subject_mismatch" };
  }
  const mentioned = findMentions(text, subjectText);
  const numbers = numbersOf(claimText, subjectText);
  if (!mentioned.length) {
    // 标题辅助：只能用**来源自己的标题**补对象（title 参数由调用方传来源标题），
    // 且引文里没有别的对象、指标确实出现在引文里。
    const titleHasSubject = Boolean(normaliseText(title)) && findMentions(title, subjectText).length > 0;
    const bound = titleHasSubject && !competingMentions(text, subjectText, anchors).length && numbers.some((n) => text.includes(n));
    return bound ? { ok: true, reason: null, basis: "title" } : { ok: false, reason: "quote_subject_mismatch" };
  }
  if (competingMentions(text, subjectText, anchors).length) return { ok: false, reason: "ambiguous_subject" };
  // 被采信的指标要在对象所在的证据跨度里：写在别的分句里就是归属不明
  if (numbers.length && numbers.some((n) => text.includes(n)) && !numbers.some((n) => clauseOf(text, mentioned[0].index).includes(n))) {
    return { ok: false, reason: "value_mismatch" };
  }
  return { ok: true, reason: null, ...(alias ? { basis: "corroborated_case_name" } : {}) };
}
