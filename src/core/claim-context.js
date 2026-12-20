import { claimEvent, eventFact, matchEvent } from "./event-fact.js";
import { scienceTermAliases } from "./science-terms.js";
import t2sChars from "../../config/fact-verification/t2s-chars.json" with { type: "json" };

// 对象身份与引文归属（docs/PLAN-VERIFY-IMPROVEMENTS-2026-11-18.md §4、docs/PLAN-VERIFY-EVIDENCE-2026-11-21.md 第 2 步）。
// 纯函数，无 I/O、不读时钟、无 console。只用能在原文里定位到的文字证据，判断"这段引文讲的是不是同一个对象、同一个指标"。
// 不做开放语义理解：只接受有界归一——区域前缀、专名里的中文数字、政策名的限定词、指标词的尾部核心。

// 锚点角色：entity/model 决定"是谁"，year/unit/condition 决定"什么条件下"。
export const ANCHOR_ROLES = Object.freeze({ entity: "identity", model: "identity", year: "scope", unit: "scope", condition: "scope" });
const IDENTITY_KINDS = Object.freeze(["entity", "model"]);
// 型号后缀：写在同一处时是另一款（X2 ≠ X2 Pro），不是同一个对象。
const SUFFIX_WORDS = Object.freeze(["promax", "proplus", "pro", "max", "plus", "ultra", "mini", "lite", "neo", "turbo", "air"]);
const SUFFIX_RE = new RegExp("^[\\s\\-_/·]*(?:" + SUFFIX_WORDS.join("|") + ")(?![a-z0-9])", "i");
// 中文版本紧跟对象名；只识别短版本修饰 +「版」，不把容量、配备、内置等普通谓语当后缀。
const CJK_SUFFIX_RE = /^[\s\-_/·]*([\u3400-\u9fff]{1,4}版)/;
const YEAR_RE = /^(?:\d{4}|[零〇一二三四五六七八九十百]{4})\s*年?$/;
const RESOLVED_FOUR_DIGIT_YEAR_RE = /^(?:1\d|20)\d{2}\s*年?$/;
const CLAUSE_BREAK = /[。！？；;\n]/;

export function normaliseText(value) {
  return typeof value === "string" ? value.normalize("NFKC").replace(/\s+/g, " ").trim() : "";
}

// 1-to-1 繁→简等长单字表（OpenCC TSCharacters.txt 离线导出，见 config/fact-verification/README.md）。
// 只用于匹配与比较副本：逐码点替换、输入输出等长，展示文本与逐字引文原文永不被改写。
const T2S_KEYS = [...t2sChars.keys];
const T2S_VALUES = [...t2sChars.values];
const T2S_MAP = new Map(T2S_KEYS.map((char, index) => [char, T2S_VALUES[index]]));
export function toSimplifiedForMatch(value) {
  if (typeof value !== "string" || !value) return typeof value === "string" ? value : "";
  let out = "";
  for (const char of value) out += T2S_MAP.get(char) ?? char;
  return out;
}

// 比对键：忽略大小写、空白与标点，但保留影响身份的后缀、代次、尺寸与型号边界。
export function identityKey(value) {
  return normaliseText(value).toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
}

export function isYearLike(value) {
  return YEAR_RE.test(normaliseText(value));
}

// 发布/预测方不是核对对象：「联合国发布了世界人口展望…」里的联合国是**谁在说**，
// 对象是它预测的那个国家与指标。只认紧跟在名字后面的发布类动词。
const PUBLISHER_VERB = /^(?:发布|公布|表示|预计|预测|宣称|报道|通报|指出|称)/;
export function isPublisherEntity(entity, claimText) {
  const name = normaliseText(entity);
  const text = normaliseText(claimText);
  if (!name || !text) return false;
  for (const mention of findMentions(text, name)) {
    const after = text.slice(mention.end).replace(/^[\s的：:，,]+/, "");
    if (PUBLISHER_VERB.test(after)) return true;
  }
  return false;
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
    const rawKind = entry && typeof entry === "object" ? String(entry.kind ?? "").trim() : "";
    const resolved = entry && typeof entry === "object" && typeof entry.resolved === "string" && RESOLVED_FOUR_DIGIT_YEAR_RE.test(normaliseText(entry.resolved))
      ? normaliseText(entry.resolved)
      : null;
    const kind = anchorRole(entry) === "scope"
      ? (rawKind === "year" || isYearLike(quote) || Boolean(resolved) ? "year" : "condition")
      : (IDENTITY_KINDS.includes(rawKind) ? rawKind : "entity");
    out.push({ kind, quote, ...(resolved ? { resolved } : {}) });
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

// ---- 有界归一 1：区域前缀是条件，不是对象身份（「中国嫦娥6号」与「嫦娥六号」是同一任务）----
// 只认下表里的区域词；别名只收语言上的同指写法（我国/中国大陆/全国）。
// 「全国」按中文统计口径指本国；若同一材料里出现别的国家（如「韩国统计厅…全国」），
// 仍按"另一个地域"判冲突（scope.mismatched），不会两边都算中国。
const REGION_ALIASES = Object.freeze({
  中国: ["中国", "中华人民共和国", "我国", "中国大陆", "全国", "China", "Chinese"],
  韩国: ["韩国", "南韩", "大韩民国", "South Korea", "Korean"],
  日本: ["日本", "Japan", "Japanese"],
  美国: ["美国", "美利坚", "United States", "U.S."],
  英国: ["英国", "United Kingdom", "Britain"],
  德国: ["德国", "Germany", "German"],
  法国: ["法国", "France", "French"],
  俄罗斯: ["俄罗斯", "俄国", "Russia", "Russian"],
  乌克兰: ["乌克兰", "Ukraine", "Ukrainian"],
  印度: ["印度", "India", "Indian"],
  欧盟: ["欧盟", "欧洲联盟", "European Union", "EU", "欧洲议会", "欧洲理事会", "欧盟理事会", "欧盟委员会"],
  台湾: ["台湾地区", "台湾"],
  香港: ["香港"],
  澳门: ["澳门"],
});
const REGION_ENTRIES = Object.entries(REGION_ALIASES)
  .flatMap(([region, aliases]) => aliases.map((alias) => ({ region, alias })))
  .sort((a, b) => b.alias.length - a.alias.length);
// 弱别名：只在没有点名具体国家时才有意义（「全国」在中文里既可能是中国统计口径，
// 也可能是一篇中韩对照文章里韩国那一句的修饰语——所以它从所在分句继承国家）。
const WEAK_REGION_ALIASES = new Set(["全国"]);
const SUB_REGIONS = new Set(["台湾", "香港", "澳门"]);
function regionTokensIn(text) {
  const hay = normaliseText(text);
  return REGION_ENTRIES.filter(({ alias }) => hasMention(hay, alias))
    .map(({ region, alias }) => ({ region, alias, weak: WEAK_REGION_ALIASES.has(alias) }));
}
function verdictForRegion(claimRegion, pool) {
  const strong = pool.filter((token) => !token.weak);
  if (strong.some((token) => token.region === claimRegion)) return { state: "matched" };
  const rival = strong.find((token) => token.region !== claimRegion);
  if (rival) return { state: "mismatched", near: rival.alias };
  if (pool.some((token) => token.region === claimRegion)) return { state: "matched" };
  return { state: "unknown" };
}

// 本国有明确名字 → matched；只有别国 → mismatched；只有弱别名 → matched；都没有 → unknown。
// **分句优先**：数值/对象所在的分句已经点名国家时，以那一句为准——引文写韩国、标题写中国，
// 不能因为标题里出现过中国就给"韩国出生人口"投支持票。
function resolveRegion(claimRegion, text, context = "", subject = "") {
  const hay = normaliseText(text);
  const keep = (token) => !(claimRegion === "中国" && SUB_REGIONS.has(token.region));
  const inText = regionTokensIn(hay).filter(keep);
  const inContext = regionTokensIn(context).filter(keep);
  // 「全国」不锁定国家：材料里只有一个具体国家时继承它，否则按断言自己的国家看。
  const strong = [...inText, ...inContext].filter((token) => !token.weak);
  const inherit = strong.length && strong.every((token) => token.region === strong[0].region) ? strong[0].region : claimRegion;
  const resolve = (tokens) => tokens.map((token) => (token.weak ? { ...token, region: inherit } : token));
  const mention = subject ? findMentions(hay, subject)[0] : null;
  if (mention) {
    const clause = resolve(regionTokensIn(clauseOf(hay, mention.index)).filter(keep));
    if (clause.length) return verdictForRegion(claimRegion, clause);
  }
  if (inText.length) return verdictForRegion(claimRegion, resolve([...inText, ...inContext]));
  return verdictForRegion(claimRegion, resolve(inContext));
}

export function regionOf(value) {
  const text = normaliseText(value);
  for (const { region, alias } of REGION_ENTRIES) {
    if (text === alias) return region;
    if (text.startsWith(alias)) {
      const rest = text.slice(alias.length).replace(/^[\s的]+/, "");
      // 只把「区域 + 至少 3 字的专名」拆开：中国联通、中国移动这类公司名不拆。
      if (rest.length >= 3) return region;
    }
  }
  return null;
}

// 把一个身份锚点拆成 {region, rest}：区域进条件，剩下的才是对象。
export function splitRegion(value) {
  const text = normaliseText(value);
  const region = regionOf(text);
  if (!region) return { region: null, rest: text };
  const alias = [...REGION_ALIASES[region]].sort((a, b) => b.length - a.length).find((word) => text === word || text.startsWith(word));
  if (text === alias) return { region, rest: "" };
  const rest = alias ? text.slice(alias.length).replace(/^[\s的]+/, "") : "";
  return { region, rest: rest.length >= 3 ? rest : text };
}

// ---- 有界归一 2：同一专名里的中文数字与阿拉伯数字（嫦娥六号／嫦娥6号）----
// 只转换紧跟「号 / 代 / 届 / 期 / 版」的中文数字；「一车一电」「一般来说」这类不在范围内。
const CJK_DIGITS = Object.freeze({ 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 });
const CJK_NUM_RUN = /([零〇一二两三四五六七八九十]{1,4})(?=(?:号|代|届|期|版))/g;

function cjkRunToArabic(run) {
  if (!run.includes("十")) {
    const digits = [...run].map((ch) => CJK_DIGITS[ch]);
    return digits.every((n) => n !== undefined) ? digits.join("") : run;
  }
  const [head, tail] = run.split("十");
  const tens = head === "" ? 1 : CJK_DIGITS[head];
  const ones = tail === "" ? 0 : CJK_DIGITS[tail];
  if (tens === undefined || ones === undefined) return run;
  return String(tens * 10 + ones);
}

export function normaliseNumerals(value) {
  return normaliseText(value).replace(CJK_NUM_RUN, (match, run) => cjkRunToArabic(run));
}

// 身份键（含数字归一）：写法不同的同一专名落到同一个键。
export function objectKey(value) {
  return identityKey(normaliseNumerals(value));
}

// 同一个专名：逐字相同、品牌前缀省略、数量修饰，或只有中文数字写法的差异。
export function sameNamedObject(a, b) {
  if (sameClaimSubject(a, b)) return true;
  const left = objectKey(a);
  return Boolean(left) && left === objectKey(b);
}

// ---- 有界归一 3：同一条款的更具体名称（电动自行车新规 → 电动自行车CCC认证新规）----
// 只接受下面这些「限定词」：去掉它们之后必须只剩原对象名。多一个型号、年份或子条款就仍算另一个对象。
const SPECIFIER_WORDS = Object.freeze(["强制性产品认证", "ccc认证", "3c认证", "实施规则", "认证", "新标准", "新规", "国标", "强标", "标准", "规定", "细则", "办法", "通知", "方案", "试行"]);

function stripSpecifiers(key) {
  let out = key;
  for (const word of [...SPECIFIER_WORDS].sort((a, b) => b.length - a.length)) out = out.split(word).join("");
  return out;
}

export function specifierSubject(subject, anchor) {
  const left = objectKey(subject);
  const right = objectKey(anchor);
  if (!left || !right || left === right) return false;
  // 逐词剥离、每一步都比一次：一次剥光会把锚点自己带的「新规」也削掉。
  let current = left;
  for (const word of [...SPECIFIER_WORDS].sort((a, b) => b.length - a.length)) {
    if (current === right) return true;
    current = current.split(word).join("");
    if (current === right) return true;
  }
  return false;
}

// subject 在 anchor 之外是否还带来了新的身份特征（数字、型号后缀、中文版本）。
// 「f-string」相对「Python」不算新身份；「小米电视6」相对「小米电视」算，「X2 Pro」相对「X2」也算。
function extraIdentity(subject, anchor) {
  const left = objectKey(subject);
  const right = objectKey(anchor);
  if (!left || !right) return true;
  // 年份前缀修饰统计指标，报告期由时间和数值绑定各自校验。
  const dated = normaliseText(subject).match(/^(?:19|20)\d{2}年\s*(.+)$/);
  if (dated && hasMention(dated[1], anchor) && /生产总值|GDP|人口|收入|产量|销量|利润/i.test(dated[1])) {
    return extraIdentity(dated[1], anchor);
  }
  const rest = left.includes(right) ? left.split(right).join("") : left;
  if (!rest) return false;
  // 数字只在原对象名没有数字时才算新身份：「小米电视6」相对「小米电视」是另一款，
  // 「f-string」相对「Python」不是。型号后缀只看开头（同 SUFFIX_RE 口径），不做全文子串。
  if (/\d/.test(rest) && !/\d/.test(right)) return true;
  if (SUFFIX_RE.test(rest)) return true;
  if (/[\u3400-\u9fff]版/.test(rest)) return true;
  return false;
}

// name 在 text 里出现的所有"有效"位置：落在更长的型号里（X2 落在 X20 / X2 Pro 里）不算一次提及。
export function findMentions(text, name) {
  const hay = toSimplifiedForMatch(normaliseText(text));
  const needle = toSimplifiedForMatch(normaliseText(name));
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
    // 受控并列国别对：不把「今日美元」「完美日本」这类非国别词边界误当相邻国别。
    if (needleKey.length === 2 && BILATERAL_CHARS.has(needleKey[0]) && BILATERAL_CHARS.has(needleKey[1]) && needleKey[0] !== needleKey[1]) {
      if (before && BILATERAL_BAD_BEFORE[needleKey[0]]?.test(before)) continue;
      if (after && BILATERAL_BAD_AFTER[needleKey[1]]?.test(after)) continue;
    }
    out.push({ index: at, end: at + needleKey.length });
  }
  return out;
}

// 受控并列双字国别/地区顺序归一（对齐 event-fact.js 的 BILATERAL_ENTITY_MAP）。
// 只接受相邻互换（日美↔美日）或明确并列短语（美、日 / 美国与日本 / 美方与日方），
// 禁止字符集合等价，也不因单字散落在同句任意位置而判匹配。
const BILATERAL_ORDER = [..."中美日俄乌英法德韩朝印巴以伊欧台"];
const BILATERAL_CHARS = new Set(BILATERAL_ORDER);
const BILATERAL_FULL = Object.freeze({
  中: ["中国", "中方", "我国", "中国政府"],
  美: ["美国", "美方", "美军", "美总统"],
  日: ["日本", "日方", "日军"],
  俄: ["俄罗斯", "俄方", "俄军", "俄总统"],
  乌: ["乌克兰", "乌方", "乌军", "乌总统"],
  英: ["英国", "英方"],
  法: ["法国", "法方"],
  德: ["德国", "德方"],
  韩: ["韩国", "韩方", "韩军"],
  朝: ["朝鲜", "朝方", "朝军"],
  印: ["印度", "印方", "印军"],
  巴: ["巴勒斯坦", "巴基斯坦", "巴方"],
  以: ["以色列", "以方", "以军"],
  伊: ["伊朗", "伊方", "伊拉克"],
  欧: ["欧盟", "欧洲联盟", "欧洲"],
  台: ["台湾", "台湾地区", "台方", "台岛"],
});
const BILATERAL_FULL_ENTRIES = Object.entries(BILATERAL_FULL)
  .flatMap(([key, names]) => names.map((name) => ({ key, name })))
  .sort((a, b) => b.name.length - a.name.length);
const BILATERAL_FULL_ALT = BILATERAL_FULL_ENTRIES.map((entry) => entry.name).join("|");
const BILATERAL_FULL_RE = new RegExp("(" + BILATERAL_FULL_ALT + ")\\s*(?:与|和|、|及)\\s*(" + BILATERAL_FULL_ALT + ")", "g");
const BILATERAL_NAME_TO_KEY = new Map(BILATERAL_FULL_ENTRIES.map((entry) => [entry.name, entry.key]));
const BILATERAL_PAIR_RE = new RegExp("([" + BILATERAL_ORDER.join("") + "])([" + BILATERAL_ORDER.join("") + "])", "g");
const BILATERAL_SEPARATED_RE = new RegExp("([" + BILATERAL_ORDER.join("") + "])\\s*(?:与|和|、|及)\\s*([" + BILATERAL_ORDER.join("") + "])", "g");
// 常见非国别词边界（今日、美元、完美、美食等），避免相邻二字误配。
const BILATERAL_BAD_BEFORE = Object.freeze({ 日: /[今昨明当每生节假周本隔次终抗]/, 美: /[完精优赞甜肥味审健]/ });
const BILATERAL_BAD_AFTER = Object.freeze({ 日: /[元金本]/, 美: /[元金食好丽满术容感]/ });
function bilateralCanonical(left, right) {
  return [left, right].sort((a, b) => BILATERAL_ORDER.indexOf(a) - BILATERAL_ORDER.indexOf(b)).join("");
}
function bilateralPairsIn(text) {
  const hay = toSimplifiedForMatch(normaliseText(text));
  const out = new Set();
  if (!hay) return out;
  for (const match of hay.matchAll(BILATERAL_FULL_RE)) {
    const left = BILATERAL_NAME_TO_KEY.get(match[1]);
    const right = BILATERAL_NAME_TO_KEY.get(match[2]);
    if (left && right && left !== right) out.add(bilateralCanonical(left, right));
  }
  for (const match of hay.matchAll(BILATERAL_PAIR_RE)) {
    const [left, right] = [match[1], match[2]];
    if (left === right || !BILATERAL_CHARS.has(left) || !BILATERAL_CHARS.has(right)) continue;
    const before = hay[match.index - 1] ?? "";
    const after = hay[match.index + 2] ?? "";
    if (before && BILATERAL_BAD_BEFORE[left]?.test(before)) continue;
    if (after && BILATERAL_BAD_AFTER[right]?.test(after)) continue;
    out.add(bilateralCanonical(left, right));
  }
  for (const match of hay.matchAll(BILATERAL_SEPARATED_RE)) {
    const [left, right] = [match[1], match[2]];
    if (left !== right) out.add(bilateralCanonical(left, right));
  }
  return out;
}
function bilateralMention(text, name) {
  const namePairs = bilateralPairsIn(name);
  if (!namePairs.size) return false;
  const textPairs = bilateralPairsIn(text);
  if (!textPairs.size) return false;
  for (const key of namePairs) if (textPairs.has(key)) return true;
  return false;
}
const EU_INSTITUTION_RE = /欧洲议会|欧洲理事会|欧盟理事会|欧盟委员会/;

export function hasMention(text, name) {
  if (findMentions(text, name).length > 0) return true;
  // 中文数字及少数事实核验中稳定的同义写法采用有限归一，不使用模糊相似度。
  const normalizedText = normaliseNumerals(text);
  const normalizedName = normaliseNumerals(name);
  if (normalizedText !== normaliseText(text) || normalizedName !== normaliseText(name)) {
    if (findMentions(normalizedText, normalizedName).length > 0) return true;
  }
  // 受控并列国别/地区写法：仅接受相邻互换或明确并列短语，不做字符集合等价。
  if (bilateralMention(normalizedText, normalizedName)) return true;
  // 欧盟机构别名：欧洲议会/欧盟理事会等命中欧盟锚点（繁体经匹配副本归一）。
  const simplifiedText = toSimplifiedForMatch(normaliseText(normalizedText));
  const simplifiedName = toSimplifiedForMatch(normaliseText(normalizedName));
  if (EU_INSTITUTION_RE.test(simplifiedName) && simplifiedText.includes("欧盟")) return true;
  if (simplifiedName.includes("欧盟") && EU_INSTITUTION_RE.test(simplifiedText)) return true;
  const variants = [
    ["月球的另一边", "月球背面"], ["另一边", "背面"], ["五星红旗", "国旗"], ["旗帜", "国旗"], ["国内生产总值", "GDP"],
    ["斯威夫特系统", "SWIFT"], ["斯威夫特", "SWIFT"], ["环球银行间金融通信协会", "SWIFT"],
    ["俄罗斯", "Russia"], ["俄罗斯", "Russian"], ["乌克兰", "Ukraine"], ["乌克兰", "Ukrainian"],
    ["欧盟", "European Union"], ["欧盟", "EU"], ["美国", "United States"], ["美国", "U.S."],
    ["中国", "China"], ["英国", "United Kingdom"], ["德国", "Germany"], ["法国", "France"],
  ];
  return variants.some(([left, right]) => (normalizedName.includes(left) && findMentions(normalizedText, normalizedName.replace(left, right)).length > 0) ||
    (normalizedName.includes(right) && findMentions(normalizedText, normalizedName.replace(right, left)).length > 0));
}

// 引文里同族的另一款型号（与 name 只差后缀）——同一分句里出现就是"分不清是谁的数据"。
export function siblingMentions(text, name) {
  const hay = toSimplifiedForMatch(normaliseText(text));
  const needle = toSimplifiedForMatch(normaliseText(name));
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

const SPOKEN_UNIT_WORDS = "尼特|英寸|寸|小时|分钟|秒|瓦时|毫安时|毫安|吉赫兹|兆赫兹|赫兹|公斤|千克|克|公里|千米|米|万|亿|元|吨|台|辆|个|核|度|伏|瓦|倍";
const SPOKEN_PCT_RE = /百分之([零〇一二两三四五六七八九十百点]+)/g;
const SPOKEN_UNIT_RE = new RegExp("([零〇一二两三四五六七八九十百千点]+)\\s*(?:" + SPOKEN_UNIT_WORDS + ")", "g");

function parseCjkInt(run) {
  if (!run) return null;
  if (run.length === 1) {
    if (run === "十") return 10;
    return CJK_DIGITS[run] ?? null;
  }
  if (!/[十百千]/.test(run)) return Number([...run].map((ch) => CJK_DIGITS[ch]).join(""));
  if (!/^(?:[一二两三四五六七八九]千)?(?:[零〇]?[一二两三四五六七八九]百)?(?:[零〇]?[一二两三四五六七八九]?十)?[零〇]?[一二两三四五六七八九]?$/.test(run)) return null;
  let total = 0;
  let current = null;
  const units = { 千: 1000, 百: 100, 十: 10 };
  for (const ch of run) {
    if (Object.hasOwn(CJK_DIGITS, ch)) {
      current = CJK_DIGITS[ch];
    } else if (Object.hasOwn(units, ch)) {
      const factor = units[ch];
      total += (current === null ? (ch === "十" ? 1 : 0) : current) * factor;
      current = null;
    } else {
      return null;
    }
  }
  if (current !== null) total += current;
  return Number.isSafeInteger(total) ? total : null;
}

function parseCjkNumber(raw) {
  const parts = String(raw ?? "").split("点");
  if (parts.length > 2 || !parts[0]) return null;
  const intPart = parseCjkInt(parts[0]);
  if (intPart === null) return null;
  if (parts.length === 1) return String(intPart);
  if (!parts[1] || /[十百千]/.test(parts[1])) return null;
  const frac = [...parts[1]].map((ch) => CJK_DIGITS[ch]);
  if (frac.some((d) => d === undefined)) return null;
  return String(intPart) + "." + frac.join("");
}

function specUnitsOf(text) {
  const hay = normaliseText(text).toLowerCase();
  const units = new Set();
  const rules = [
    ["pct", /%|％|百分之/],
    ["inch", /英寸|(?<![a-z0-9])inch(?:es)?\b|寸(?!步)/],
    ["hour", /小时|(?<![a-z0-9])hours?\b|(?<=\d)\s*h(?![a-z])/],
    ["nit", /尼特|(?<![a-z])nits?\b/],
    ["mah", /毫安时|毫安|(?<![a-z])mah\b/],
    ["wh", /瓦时|(?<![a-z])wh\b/],
    ["ghz", /吉赫兹|(?<![a-z])ghz\b/],
    ["hz", /(?<![吉兆a-z])赫兹|(?<![a-zmg])hz\b/],
    ["w", /瓦(?!时)|(?<=\d)\s*w(?![ha-z])/],
    ["gb", /吉字节|(?<![a-z])gb\b/],
    ["tb", /(?<![a-z])tb\b/],
    ["m", /(?<![千毫微纳厘])米(?!制)|(?<=\d)\s*m(?![a-z])/],
  ];
  for (const [key, pattern] of rules) {
    if (pattern.test(hay)) units.add(key);
  }
  return units;
}

const HARDWARE_SPEC_UNITS = Object.freeze(new Set(["inch", "nit", "mah", "wh", "ghz", "hz", "w", "gb", "tb"]));

// 通用定语/身份编号形态（不依赖行业枚举表）：区分“定位哪一趟/哪一条/哪一款”的 A 类编号与待核 B 类计量值。
//   1) alnum：字母在前接数字（K1373/MU5735/CVE-2024-3094/GB/T2760-2024/H20051234/C919）、
//      数字-字母-数字混合码（3U8633/9C8888），以及全大写代码前缀 + 空格 + 标准号（GB 2760-2024/ISO 9001）。
//      纯数字在前接规格单位（1000mAh/180Hz/12GB）与宏观经济指标（GDP 1349084亿/PMI 50.1）均不命中。
//   2) ordinal：中文序数定语（第23条/第33届/第14次）。
//   3) designator / case_no：法院案号及中文编号/线路/型别后缀（神舟十九号/2号线/318国道/055型，排除 X月X号 日期与号码）。
const ALNUM_LEAD_RE = /(?<![A-Za-z0-9])([A-Za-z]{1,6}(?:[-/][A-Za-z]{1,4})?[-/]?\d+(?:[-./]\d+)*)(?![A-Za-z0-9])(次|型|号线|号(?!码)|国道|省道)?/g;
const DIGIT_ALNUM_RE = /(?<![A-Za-z0-9])(\d{1,3}[A-Za-z]{1,2}\d{2,5})(?![A-Za-z0-9])(次|型|号(?!码))?/g;
const SPACED_CODE_RE = /(?<![A-Za-z0-9])([A-Z]{2,6}(?:\/[A-Z]{1,3})?)\s+(\d{2,}(?:[-./]\d+)*)(?![A-Za-z0-9万亿%‰])(?!\s*(?:万|亿|%|％|‰|元|人|对|小时|分钟|秒|天|米|公里|千米|吨|克|公斤|千克|mAh|Wh|Hz|GHz|MHz|W|GB|TB|nit|nits|inch|nm|ms|fps))/g;
const MACRO_ECON_PREFIX = /^(?:GDP|CPI|PPI|PMI|LPR|MLF|GNP|M2|M1|M0)$/;
const ORDINAL_ID_RE = /第\s*(?:\d+|[零〇一二两三四五六七八九十百千]{1,5})\s*(条|款|项|章|节|届|期|批|号(?!码)|版|代|次(?!数))/g;
const CASE_NO_RE = /[（(](?:19|20)\d{2}[）)][\u4e00-\u9fff]{1,6}\d+[\u4e00-\u9fff]{1,4}\d+号/g;
const SUFFIX_ID_RE = /(?<!月\s*)(?:(?<![0-9.A-Za-z])\d{1,4}(号线|国道|省道|型)|(?<![一二三四五六七八九十百千万亿0-9])[\u4e00-\u9fff]{2,6}(?:\d{1,3}|[零〇一二两三四五六七八九十]{1,3})(号)(?!码))/g;

export function extractIdentifierTokens(text) {
  const hay = normaliseText(text);
  if (!hay) return [];
  const rawHits = [];
  const add = (kind, raw, code, tag, start, end, prefix = "") => {
    const cleanCode = String(code ?? "").toLowerCase().replace(/\s+/g, "");
    if (!cleanCode) return;
    rawHits.push({ kind, raw, code: cleanCode, tag: tag || "", prefix: prefix.toLowerCase(), start, end });
  };
  for (const m of hay.matchAll(CASE_NO_RE)) {
    add("case_no", m[0], objectKey(m[0]), "案号", m.index, m.index + m[0].length);
  }
  for (const m of hay.matchAll(SPACED_CODE_RE)) {
    const [, pref, num] = m;
    if (MACRO_ECON_PREFIX.test(pref)) continue;
    if (!num.includes("-") && !num.includes(".") && num.length < 4) continue;
    add("alnum", m[0], pref + num, "", m.index, m.index + m[0].length, pref);
  }
  for (const m of hay.matchAll(ALNUM_LEAD_RE)) {
    const pref = (m[1].match(/^[A-Za-z]+(?:[-/][A-Za-z]+)?/) ?? [""])[0];
    add("alnum", m[0], m[1], m[2] ?? "", m.index, m.index + m[0].length, pref);
  }
  for (const m of hay.matchAll(DIGIT_ALNUM_RE)) {
    const pref = (m[1].match(/^\d+[A-Za-z]+/) ?? [""])[0];
    add("alnum", m[0], m[1], m[2] ?? "", m.index, m.index + m[0].length, pref);
  }
  for (const m of hay.matchAll(ORDINAL_ID_RE)) {
    add("ordinal", m[0], objectKey(m[0]), m[1] ?? "", m.index, m.index + m[0].length);
  }
  for (const m of hay.matchAll(SUFFIX_ID_RE)) {
    const tag = m[1] ?? m[2] ?? "";
    add("designator", m[0], objectKey(m[0]), tag, m.index, m.index + m[0].length);
  }
  // 长 span 优先去重（避免案号里的局部数字或短片段被重复提取）
  rawHits.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const out = [];
  for (const hit of rawHits) {
    if (out.some((prev) => hit.start >= prev.start && hit.end <= prev.end)) continue;
    out.push(hit);
  }
  return out;
}

// 紧贴拉丁字母（如 K1373次）或序数前导「第」（如 第23条、第3次）的数字属于定语编号，不是待核统计量。
function isIdentifierQuantity(hay, match) {
  if (!match) return false;
  const idx = match.index ?? 0;
  if (idx > 0 && /[A-Za-z]/.test(hay[idx - 1])) return true;
  if (/第\s*$/.test(hay.slice(0, idx)) && /^(?:项|次|条|件|台|辆|家|个|层|座|剂次|个月|个工作日|个交易日|个星期)$/.test(match[2])) return true;
  return false;
}

// 数字型指标：长度 ≥2 且不是对象名或 A 类定语编号的一部分（"X2" 里的 2、"K1373次" 里的 1373 不算待核指标）；
// 先折叠千分位/空格分组整数，用区间掩码剥离定语编号，同时保留全部带显式量纲的 B 类数值与口播数值。
function numbersOf(text, subject = "", anchors = []) {
  const hay = normaliseText(text);
  const collapsed = hay.replace(/(?<!\d)\d{1,3}(?:[ ,]\d{3})+(?![.\dA-Za-z])/g, (m) => m.replace(/[ ,]+/g, ""));
  const anchorTexts = identityAnchors(anchors).map((anchor) => anchor.quote);
  const ownParts = [subject, ...anchorTexts].filter(Boolean).flatMap((part) => {
    const norm = normaliseText(part).replace(/(?<!\d)\d{1,3}(?:[ ,]\d{3})+(?![.\dA-Za-z])/g, (m) => m.replace(/[ ,]+/g, ""));
    return [norm, normaliseNumerals(part)];
  });
  const own = ownParts.join(" ").toLowerCase();
  const idTokens = extractIdentifierTokens(collapsed);
  let masked = collapsed;
  if (idTokens.length) {
    const chars = [...collapsed];
    for (const tok of idTokens) {
      for (let i = tok.start; i < tok.end && i < chars.length; i += 1) chars[i] = " ";
    }
    masked = chars.join("");
  }
  const measured = new Set(claimValues(collapsed).map((v) => v.number));
  const out = new Set(masked.match(/\d+(?:\.\d+)?/g) ?? []);
  for (const num of measured) out.add(num);
  for (const match of masked.matchAll(SPOKEN_PCT_RE)) {
    const parsed = parseCjkNumber(match[1]);
    if (parsed) out.add(parsed);
  }
  for (const match of masked.matchAll(SPOKEN_UNIT_RE)) {
    const parsed = parseCjkNumber(match[1]);
    if (parsed) out.add(parsed);
  }
  return [...out].filter((n) => n.length >= 2 && (!own.includes(n) || measured.has(n)));
}

// 年份必须有边界：后面跟"年"或区间分隔（2019-2024年）。裸四位数字不算年份——
// 2000mAh、1999元 这类容量与价格不能被当成"另一个时点"（审核 N03）。
const YEAR_TOKEN = /(?<!\d)(?:19|20)\d{2}(?=\s*(?:年|[-–~至]))/g;

// 只对年份位置的逐位读法做等长转换，不改写原句、引文、型号或普通数词。
export function normaliseYears(text) {
  const hay = normaliseText(text);
  if (/^(?:一九|二[零〇])[零〇一二三四五六七八九]{2}$/.test(hay)) return cjkRunToArabic(hay);
  return hay.replace(/(?<![\d零〇一二三四五六七八九])(?:一九|二[零〇])[零〇一二三四五六七八九]{2}(?=\s*(?:年|[-–~至]))/g, cjkRunToArabic);
}

// 三位纪年可能是真实历史年份。只在现代统计语境下拦截疑似缺位的年份，
// 不从外部报道、检索词或相邻字幕推断漏掉的数位。
export function hasUncertainYear(text) {
  const hay = normaliseText(text);
  for (const match of hay.matchAll(/(?<![\d.零〇一二三四五六七八九])(?:\d{3}|[零〇一二三四五六七八九]{3})\s*年/g)) {
    const before = hay.slice(0, match.index).trimEnd();
    const after = hay.slice(match.index + match[0].length).trimStart();
    if (/(?:公元|西元|纪元|前|第|过去|近|未来|连续|持续|历时|长达|已有|经历|每隔|超过|整整|约|距今|至今|寿命为)$/.test(before) ||
        /^(?:前|后|来|间|内|之久|以上|以下|左右|多|余|的历史|的时间)/.test(after)) continue;
    const clause = clauseOf(hay, match.index);
    if (/(?:GDP|经济|同比|环比|增速|增长率|生产总值|人均|通胀|失业率|营收|营业收入|净利润|财政|进出口|统计局|百分之|[%‰])/i.test(clause)) return true;
  }
  return false;
}

// ---- 两位数年份识别与上下文世纪解析 ----
// 明确古代/公元/年号纪年与时长、周期、序数、年代不视为现代两位缩写年份。
const TWO_DIGIT_YEAR_RE = /(?<![\d.零〇一二三四五六七八九十百])(\d{2}|[零〇一二三四五六七八九]{2})\s*年/g;
const ANCIENT_OR_ERA_BEFORE = /(?:公元(?:前)?|西元(?:前)?|纪元(?:前)?|前|民国|昭和|平成|令和|大正|明治|光绪|宣统|同治|咸丰|道光|嘉庆|乾隆|雍正|康熙|顺治|万历|崇祯|永乐|洪武|贞观|开元|天宝|建武|建元|元狩|元鼎|太初|熙宁|靖康|绍兴|庆历|嘉靖|正德|成化|天启)$/;
const DURATION_BEFORE = /(?:第|过去|近|未来|连续|持续|历时|长达|已有|已经|经历|每隔|每|超过|不到|不足|整整|约|大约|大概|距今|至今|相隔|间隔|为期|花了|耗时|打了|干了|活了|服役|统治|执政|坐牢|判刑|徒刑|已满|满|不满|时隔|多达|至少|至多|将近|将满|一共|总共|共计|累计|合计|用了|等了|过了|熬了|存续|存在了|成立了|工作了|深耕|沉淀|运行|使用|质保|保修|有效期|寿命为?|现年|享年|年仅|年满|这|那|头|最后|最近|接下来|前后|足足|近乎|大于|小于|少于|多于|逾|已达)$/;
const DURATION_AFTER = /^(?:前(?!后|半|期|度)|后(?!半)|来|间|内|里|之久|以上|以下|左右|多|余|半|零|代|期|制|级|龄|限|时间|历史|经验|历程|工龄|教龄|党龄|军龄|房龄|车龄|树龄|保质期|的历史|的时间|的经验|的积累|的历程|周期|质保|保修|寿命|徒刑|牢|大牢|寒窗|一遇|不变|未变|如一日|老字号|老店|陈酿|年份酒|窖藏)/;
const CONTEXT_FOUR_DIGIT_YEAR_RE = /(?<!\d)((?:1\d|20)\d{2})(?=\s*(?:年|[-–~至/.])|(?:\b|$))/g;
const EXPLICIT_CENTURY_RE = /(?:(\d{2})|(二十一|二十|十九|十八|十七|十六))\s*世纪/g;
const CENTURY_WORD_MAP = Object.freeze({ 二十一: 21, 二十: 20, 十九: 19, 十八: 18, 十七: 17, 十六: 16 });

export function findTwoDigitYearMentions(text) {
  const hay = normaliseText(text);
  if (!hay) return [];
  const out = [];
  for (const match of hay.matchAll(TWO_DIGIT_YEAR_RE)) {
    const raw = match[0].replace(/\s+/g, "");
    const digits = /^\d{2}$/.test(match[1]) ? match[1] : cjkRunToArabic(match[1]);
    if (!/^\d{2}$/.test(digits)) continue;
    const before = hay.slice(0, match.index).trimEnd();
    const after = hay.slice(match.index + match[0].length).trimStart();
    if (ANCIENT_OR_ERA_BEFORE.test(before) || DURATION_BEFORE.test(before) || DURATION_AFTER.test(after)) continue;
    out.push({ raw, digits, yy: Number(digits), index: match.index, length: match[0].length });
  }
  return out;
}

function extractContextYearsAndCenturies(texts) {
  const years = [];
  const centuries = new Set();
  for (const raw of texts) {
    const hay = normaliseYears(raw);
    if (!hay) continue;
    for (const m of hay.matchAll(CONTEXT_FOUR_DIGIT_YEAR_RE)) {
      const y = Number(m[1]);
      if (Number.isInteger(y) && y >= 1000 && y <= 2099) {
        // 仅采信显式年份语境（带"年"、日期分隔、区间或括号年份），避免把容量/价格/型号四位数当参考年。
        const after = hay.slice(m.index + m[0].length);
        const before = hay.slice(Math.max(0, m.index - 4), m.index);
        if (/^\s*(?:年|[-–~至/.](?:0?\d|1\d|20)\d{0,2}|[)）])/.test(after) || /[(（]\s*$/.test(before)) years.push(y);
      }
    }
    for (const m of hay.matchAll(EXPLICIT_CENTURY_RE)) {
      const ord = m[1] ? Number(m[1]) : CENTURY_WORD_MAP[m[2]];
      if (Number.isInteger(ord) && ord >= 11 && ord <= 22) centuries.add(ord - 1);
    }
  }
  return { years: [...new Set(years)], centuries };
}

function inferCenturyForTwoDigit(yy, refs, centuries) {
  if (refs.length) {
    const candidates = new Set();
    for (const r of refs) {
      const baseC = Math.floor(r / 100);
      let bestCand = null;
      let bestDist = Infinity;
      for (const c of [baseC - 1, baseC, baseC + 1]) {
        if (c < 10 || c > 21) continue;
        const cand = c * 100 + yy;
        const dist = Math.abs(cand - r);
        if (dist < bestDist) {
          bestDist = dist;
          bestCand = cand;
        }
      }
      if (bestCand !== null && bestDist <= 30) candidates.add(bestCand);
    }
    if (candidates.size === 1) return { status: "resolved", year: [...candidates][0] };
    if (candidates.size > 1) return { status: "ambiguous" };
  }
  if (centuries.size === 1) return { status: "resolved", year: [...centuries][0] * 100 + yy };
  if (centuries.size > 1) return { status: "ambiguous" };
  return { status: "none" };
}

export function resolveTwoDigitYears(claimText, options = {}) {
  const mentions = findTwoDigitYearMentions(claimText);
  if (!mentions.length) return { mentions: [], resolved: {}, unresolved: [], ambiguous: [], source: null };
  const textOfLines = (lines) => (Array.isArray(lines) ? lines : [])
    .map((line) => (typeof line === "string" ? line : line?.text))
    .filter((s) => typeof s === "string" && s.trim());
  const allLines = Array.isArray(options.allLines) ? options.allLines : [];
  const t = Number.isFinite(options.t) ? options.t : null;
  const nearAllLines = t !== null
    ? allLines.filter((line) => Number.isFinite(line?.t) && Math.abs(line.t - t) <= 300)
    : [];
  const layers = [
    { name: "claim", texts: [claimText] },
    { name: "neighbors", texts: textOfLines(options.neighbors) },
    { name: "meta", texts: [options.title, options.desc].filter(Boolean) },
    ...(nearAllLines.length ? [{ name: "transcript_near", texts: textOfLines(nearAllLines) }] : []),
    ...(allLines.length ? [{ name: "transcript", texts: textOfLines(allLines) }] : []),
  ];
  const existing = options.existing && typeof options.existing === "object" ? options.existing : null;
  const allowQueryFallback = options.allowQueryFallback === true;
  const queryText = allowQueryFallback ? normaliseYears(options.query ?? "") : "";
  const queryFourDigits = allowQueryFallback ? [...new Set(queryText.match(/(?<!\d)(?:19|20)\d{2}(?!\d)/g) ?? [])] : [];

  const resolved = {};
  const unresolved = [];
  const ambiguous = [];
  const sourcesUsed = new Set();
  const seenRaw = new Set();

  for (const mention of mentions) {
    if (seenRaw.has(mention.raw)) continue;
    seenRaw.add(mention.raw);
    let decided = null;
    for (const layer of layers) {
      if (!layer.texts.length) continue;
      const { years, centuries } = extractContextYearsAndCenturies(layer.texts);
      if (!years.length && !centuries.size) continue;
      const out = inferCenturyForTwoDigit(mention.yy, years, centuries);
      if (out.status === "resolved") {
        decided = { status: "resolved", fullYear: out.year + "年", source: layer.name };
        break;
      }
      if (out.status === "ambiguous") {
        decided = { status: "ambiguous", source: layer.name };
        break;
      }
    }
    if (!decided && existing && typeof existing[mention.raw] === "string" && RESOLVED_FOUR_DIGIT_YEAR_RE.test(normaliseText(existing[mention.raw]))) {
      const normY = normaliseText(existing[mention.raw]).replace(/年?$/, "年");
      if (normY.endsWith(mention.digits + "年")) {
        decided = { status: "resolved", fullYear: normY, source: "existing" };
      }
    }
    if (!decided && queryFourDigits.length) {
      const matched = queryFourDigits.filter((y) => y.endsWith(mention.digits));
      if (matched.length === 1) {
        decided = { status: "resolved", fullYear: matched[0] + "年", source: "query" };
      } else if (matched.length > 1) {
        decided = { status: "ambiguous", source: "query" };
      }
    }
    if (!decided) {
      unresolved.push(mention.raw);
    } else if (decided.status === "ambiguous") {
      ambiguous.push(mention.raw);
    } else {
      resolved[mention.raw] = decided.fullYear;
      sourcesUsed.add(decided.source);
    }
  }
  const source = sourcesUsed.size ? [...sourcesUsed][0] : null;
  return { mentions, resolved, unresolved, ambiguous, source };
}

// 仅在纯函数比对内部将已确认世纪的两位年份替换成四位年份，绝不改写展示或存储的原句。
export function applyResolvedYears(text, resolvedYears) {
  const hay = normaliseText(text);
  if (!hay || !resolvedYears || typeof resolvedYears !== "object" || !Object.keys(resolvedYears).length) return hay;
  const mentions = findTwoDigitYearMentions(hay);
  if (!mentions.length) return hay;
  let out = "";
  let cursor = 0;
  for (const m of mentions) {
    const replacement = resolvedYears[m.raw];
    if (!replacement || !RESOLVED_FOUR_DIGIT_YEAR_RE.test(normaliseText(replacement))) continue;
    const full = normaliseText(replacement).replace(/年?$/, "年");
    out += hay.slice(cursor, m.index) + full;
    cursor = m.index + m.length;
  }
  out += hay.slice(cursor);
  return out;
}

export function hasUnresolvedTwoDigitYear(claim) {
  const text = typeof claim === "string" ? claim : claim?.text ?? "";
  if (!text) return false;
  const mentions = findTwoDigitYearMentions(text);
  if (!mentions.length) return false;
  if (typeof claim === "string") return true;
  const context = claim?.context ?? {};
  const existing = { ...(context.resolved_years ?? {}) };
  for (const a of Array.isArray(claim?.plan?.anchors) ? claim.plan.anchors : []) {
    if (a?.kind === "year" && a.quote && a.resolved && !existing[a.quote]) existing[a.quote] = a.resolved;
  }
  const res = resolveTwoDigitYears(text, {
    neighbors: context.lines ?? context.neighbours ?? [],
    title: context.title ?? "",
    desc: context.desc ?? "",
    existing,
  });
  return res.unresolved.length > 0 || res.ambiguous.length > 0;
}

function effectiveAnchorQuote(anchor, resolvedYears = null) {
  if (!anchor) return "";
  if (anchor.resolved && RESOLVED_FOUR_DIGIT_YEAR_RE.test(normaliseText(anchor.resolved))) return normaliseText(anchor.resolved);
  const fromMap = resolvedYears && typeof resolvedYears === "object" ? resolvedYears[anchor.quote] : null;
  if (fromMap && RESOLVED_FOUR_DIGIT_YEAR_RE.test(normaliseText(fromMap))) return normaliseText(fromMap);
  return anchor.quote;
}

function isResolvedYearAnchor(anchor, resolvedYears = null) {
  return anchor?.kind === "year" || isYearLike(effectiveAnchorQuote(anchor, resolvedYears));
}
// 来源文本里的年份：必须有"年"或区间分隔，容量/价格里的四位数字不算
function yearsIn(text) {
  return new Set(normaliseYears(text).match(YEAR_TOKEN) ?? []);
}
// 锚点自身可以就是裸年份（"2024"）：它来自断言里的限定，不依赖文本单位。
// 只接受"独立成词"的四位年份（X2000、20000101 这类不算）。
function anchorYearsIn(text) {
  return new Set(normaliseYears(text).match(/(?<![0-9])(?:19|20)\d{2}(?![0-9])/g) ?? []);
}

function scopeMention(hay, token) {
  return isYearLike(token) ? hasMention(normaliseYears(hay), normaliseYears(token)) : hasMention(hay, token);
}

// 指标计数词与单位的等价写法：如「结婚登记对数」↔「结婚登记数 768 万对」、「全年出生人数」↔「出生 954 万人」。
// 必须同时命中核心指标词与对应的计量单位（人/对/户/件等），防止把不同量纲（如「万人」vs「万对」）误判成等价。
const METRIC_COUNT_TOKEN = /^([\u4e00-\u9fff]{2,12})(对|人|户|家|件|条|台|辆|个|次)数$/;
function scopeMetricCountMatched(text, token) {
  const match = normaliseText(token).match(METRIC_COUNT_TOKEN);
  if (!match) return false;
  const [, rawBase, unit] = match;
  const stripped = rawBase.replace(/^(?:全年|全国|我国|今年|去年|年度|累计|总计)/, "");
  const base = stripped.length >= 2 ? stripped : rawBase;
  const hay = normaliseText(text);
  if (!hasMention(hay, base)) return false;
  const unitPattern = unit === "对"
    ? /\d+(?:\.\d+)?\s*(?:万|亿)?对(?!比|照|应|于|象)/
    : new RegExp("\\d+(?:\\.\\d+)?\\s*(?:万|亿)?" + unit);
  if (unitPattern.test(hay)) return true;
  return unit === "人" && (hasMention(hay, base + "人口") || hasMention(hay, base + "人员"));
}

// 条件（年份/地区/单位/口径）分三种情况：出现 = matched；来源明确写了另一年 = mismatched；
// 没写 = unknown（不自动认定一致）。只有年份与地域有可靠的"明确冲突"判据，其余保持 unknown。
export function scopeMatch(text, raw, options = {}) {
  const hay = normaliseText(text);
  const matched = [];
  const mismatched = [];
  const unknown = [];
  const years = yearsIn(hay);
  const resolvedYears = options?.resolvedYears ?? null;
  for (const anchor of scopeAnchors(raw)) {
    const effective = effectiveAnchorQuote(anchor, resolvedYears);
    if (scopeMention(hay, effective) || scopeMetricCountMatched(hay, effective)) { matched.push(anchor.quote); continue; }
    const anchorYears = anchorYearsIn(effective);
    if (anchorYears.size && years.size && [...years].some((year) => !anchorYears.has(year))) {
      mismatched.push(anchor.quote);
      continue;
    }
    unknown.push(anchor.quote);
  }
  return { matched, mismatched, unknown };
}

// ---- 条件分项（地域/年份/指标/数值/单位）----
// 计划第 2 步要求「分别绑定地域、年份、指标、数值及单位」。这里是纯登记：谁出现、谁缺席、谁疑似转写差异。
// 保留原串和偏移，只将用于比较的数词、量纲归一。长单位优先，T 只在模型参数语境折合万亿。
// 千克、千米、千瓦的「千」属于单位。万后仍有数位时一起读完，末尾的万、亿保留为展示量级。
const CJK_DIGIT_RUN = "(?:[零〇一二两三四五六七八九十点]|千(?!克|米|瓦|分之)|百(?!分之))";
const NUMBER_WORD = String.raw`(?:\d{1,3}(?: \d{3})+(?:\.\d+)?|\d+(?:[.,][., \t]*\d+)*|${CJK_DIGIT_RUN}+(?:万${CJK_DIGIT_RUN}+)?)`;
const UNIT_ALIASES = new Map([
  ["块", "元"], ["千米", "公里"], ["公斤", "千克"], ["mah", "毫安时"], ["wh", "瓦时"],
  ["ghz", "吉赫兹"], ["mhz", "兆赫兹"], ["hz", "赫兹"], ["gb", "GB"], ["tb", "TB"], ["t", "万亿"],
  ["kg", "千克"], ["km", "公里"], ["kw", "千瓦"],
  ["day", "天"], ["hour", "小时"], ["hr", "小时"], ["minute", "分钟"], ["second", "秒"],
  ["tonne", "吨"], ["metric ton", "吨"], ["kilogram", "千克"], ["gram", "克"],
  ["kilometer", "公里"], ["kilometre", "公里"], ["meter", "米"], ["metre", "米"],
  ["inch", "英寸"], ["nit", "尼特"], ["percent", "%"], ["percentage point", "个百分点"],
  ["month", "个月"], ["个小时", "小时"], ["个基点", "基点"], ["basis point", "基点"], ["layer", "层"],
]);
const ENGLISH_UNIT = "(?:metric tons?|tonnes?|kilograms?|grams?|kilomet(?:er|re)s?|met(?:er|re)s?|months?|days?|hours?|hrs?|minutes?|seconds?|inch(?:es)?|nits?|percentage points?|basis points?|layers?|percent|kg|km|kw|mAh|Wh|GHz|MHz|Hz|GB|TB|T)(?![a-z0-9])";
const QUANTITY_RE = new RegExp(
  String.raw`(?:([负正](?:\s*的)?|[+−-])\s*)?(?:(百分之|千分之)\s*(?:([负正](?:\s*的)?|[+−-])\s*)?)?(` + NUMBER_WORD + String.raw`)\s*(` +
  "万亿|亿|万|个百分点|个基点|基点|个月|个小时|个工作日|个交易日|个星期|剂次|家|个|层|座|‰|%|美元|欧元|毫安时|瓦时|英寸|尼特|吉赫兹|兆赫兹|赫兹|人|名|位|对(?!比|照|应|于|象)|元|块|吨|公斤|千克|克|公里|千米|千瓦|米|秒|分钟|小时|天|岁|台|辆|条|件|项|次|倍|" +
  ENGLISH_UNIT + ")?", "gi");

// 英文大额货币（$300 billion / 300 billion U.S. dollars / 300 billion euros）按十进制精确换算为亿美元/亿欧元（1 billion = 10 亿）。
const EN_BILLION_CURRENCY_RE = /(?:(?:US\$|\$|USD\s*)\s*(\d+(?:\.\d+)?)\s*billion\b|(\d+(?:\.\d+)?)\s*billion\s*(?:U\.S\.\s*|US\s*)?(?:dollars?|USD)\b|(?:€|EUR\s*)\s*(\d+(?:\.\d+)?)\s*billion\b|(\d+(?:\.\d+)?)\s*billion\s*(?:euros?|EUR)\b)/gi;

function shiftDecimalLeft1(numStr) {
  const clean = String(numStr ?? "").replace(/,/g, "");
  if (!/^\d+(?:\.\d+)?$/.test(clean)) return null;
  const [whole, frac = ""] = clean.split(".");
  if (!frac) return whole + "0";
  const nextWhole = (whole + frac[0]).replace(/^0+(?=\d)/, "");
  const nextFrac = frac.slice(1).replace(/0+$/, "");
  return nextFrac ? nextWhole + "." + nextFrac : nextWhole;
}

// 遇到明确的计数短语但还不能解析其单位时，保留缺口。裸数字可能是年份、型号或表格序号。
const UNBOUND_COUNT_SUFFIX = /^(?:[余多来]\s*(?:剂次|家|个|层|座|基点)|[余多来]?(?:艘|架|枚|栋|幢|套|册|瓶|箱|袋|笔|颗|间|所|批|份|支|部(?!分)|根|盏|种|组|片|包|张|户|只))/;
function* quantityMatches(hay, { detectUnbound = false } = {}) {
  for (const em of hay.matchAll(EN_BILLION_CURRENCY_RE)) {
    const rawNum = em[1] ?? em[2] ?? em[3] ?? em[4];
    const scaled = shiftDecimalLeft1(rawNum);
    if (!scaled) continue;
    const isEuro = Boolean(em[3] ?? em[4]);
    const entry = Object.assign([em[0].trim(), scaled, "亿"], {
      index: em.index,
      displayedOverride: isEuro ? "亿欧元" : "亿美元",
    });
    yield entry;
  }
  for (const match of hay.matchAll(QUANTITY_RE)) {
    let [, sign, ratio, innerSign, token, suffix] = match;
    // 连读的下一季度序号不能吃进上一项小数。
    if (ratio && /点.+[一二三四]$/.test(token) && hay.startsWith("季度", match.index + match[0].trimEnd().length)) {
      token = token.slice(0, -1);
      match[0] = match[0].trimEnd().slice(0, -1);
    }
    const index = match.index;
    let raw = match[0].trim();
    if (!ratio && !suffix) {
      if (detectUnbound && !/第\s*$/.test(hay.slice(0, index)) &&
          (token !== "一" || /(?:有|为|共|达|仅|只|计|剩|增|减)\s*$/.test(hay.slice(0, index))) &&
          UNBOUND_COUNT_SUFFIX.test(hay.slice(index + match[0].length))) {
        yield Object.assign([raw, "", ""], { index });
      }
      continue;
    }
    // “前三个季度”描述报告期，“连续三个季度”仍需核对持续数量。
    if (suffix === "个" && /^[一二三四1-4]$/.test(token) && /[前后第]\s*$/.test(hay.slice(0, index)) &&
        /^\s*季度/.test(hay.slice(index + raw.length))) continue;
    // “上一个月”“另一个型号”和“一个三万亿参数的模型”中的“一”不单独陈述数量。
    if (token === "一" && /^(?:个|家|个月|个工作日|个交易日|个星期)$/.test(suffix) &&
        (/[上下前后另同每逐]\s*$/.test(hay.slice(0, index)) ||
         (suffix === "个" && /^\s*[\d零〇一二两三四五六七八九十百千万亿]/.test(hay.slice(index + raw.length))))) continue;
    // 秒的定义以周期数表述频率，沿用整串数字与 Hz 引文的核对，不拆成普通个数。
    if (suffix === "个" && /^\s*周期/.test(hay.slice(index + raw.length)) &&
        /(?:一|1)\s*秒\s*(?:定义|是指)/.test(hay.slice(0, index))) continue;
    if (/^t$/i.test(suffix) && !/参数|模型|[tT]\s*级/.test(clauseOf(hay, index))) continue;
    const alias = suffix?.toLowerCase().replace(/inches$/, "inch").replace(/s$/, "");
    const unit = ratio ? (ratio === "百分之" ? "%" : "‰") : UNIT_ALIASES.get(alias) ?? suffix;
    // 量纲名中的「千」和定义句中的单位名称不是第二个待核数值。
    if (/^[万亿]$/.test(hay[index - 1]) && /^(?:千米|千克)$/.test(raw)) continue;
    if (/^[一1]/.test(raw) && /^\s*(?:定义|是指)/.test(hay.slice(index + raw.length))) continue;
    let number = /^\d/.test(token) ? (token.includes(",") ? token : token.replaceAll(" ", "")) : parseCjkWithWan(token);
    const half = /^(?:天|小时|分钟)$/.test(unit) && hay.slice(index + raw.length).match(/^\s*半/);
    if (half) {
      raw += half[0];
      number = number && !number.includes(".") ? number + ".5" : null;
    }
    if ((sign && innerSign) || (sign && /(?:[负正](?:\s*的)?|[+−-])\s*$/.test(hay.slice(0, index)))) number = null;
    if (number && /[负−-]/.test(sign || innerSign || "")) number = "-" + number;
    // 非法口播或重复量纲留给缺证处理，不能退回只比较末尾的一段。
    yield Object.assign([raw, ratio && suffix && suffix !== unit ? "" : number ?? "", unit], { index });
  }
}
const COUNT_SUFFIX = /^\s*(美元|欧元|项|千瓦|公斤|千克|公里|千米|分钟|小时|对(?!比|照|应|于|象)|人|名|位|剂次|家|层|个|户|元|块|吨|克|米|秒|天|岁|台|辆|条|件|次)/;

// 先匹配整个数字串，再验证千位分组，防止把逗号后的尾部识别成另一个值。
const VALID_QUANTITY = /^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/;
const decimalNumber = (text) => text.replaceAll(",", "");
const malformedQuantity = (match) => !VALID_QUANTITY.test(match[1]);
function hasMalformedQuantity(text, options) {
  if (/(?:百|千)分之(?!\s*[负正+−-]?\s*[\d零〇一二两三四五六七八九十百千])/.test(text)) return true;
  return [...quantityMatches(text, options)].some((match) => !isIdentifierQuantity(text, match) && malformedQuantity(match));
}

function displayedUnit(unit, after) {
  const suffix = after.match(COUNT_SUFFIX)?.[1] ?? "";
  return /^(?:万亿|万|亿)$/.test(unit) ? unit + (UNIT_ALIASES.get(suffix) ?? suffix) : unit;
}
const METRIC_NOUN_RE = /净利润|利润总额|毛利润|研发经费|视频播放|电池容量|投入强度|中位数|(?:结婚|离婚)登记|国内生产总值|生产总值|高程|海拔|消费支出|可支配收入|营业收入|营收|装机容量|增加值|预算收入|预算支出|[\u4e00-\u9fff]{2,8}(?:人口|人数|率|数量|总量|产值|面积|比重|增速|增幅|规模|均价|产量|销量)/g;

// 断言里带单位的数值（"954万"、"6.77‰"）：含口播和硬件参数，排除定语编号。
export function claimValues(claimText) {
  const hay = normaliseText(claimText);
  return [...quantityMatches(hay)]
    .filter((match) => !isIdentifierQuantity(hay, match) && !malformedQuantity(match))
    .map((match) => ({ number: decimalNumber(match[1]), unit: match[2], raw: match[0].replace(/\s+/g, "") }));
}

// 指标词的核心：去掉「全年/全国/累计」这类修饰，再取「标记词 + 前两个字」。
export function metricKey(value) {
  const core = normaliseText(value).replace(/^(?:全年|全国|我国|今年|去年|年度|累计|总计|上年|同比)/, "");
  const tail = core.match(/([\u4e00-\u9fff]{2})(人口|人数|率|数量|总量|产值|面积|比重|增速|增幅|规模|均价|产量|销量)$/);
  return tail ? tail[1] + tail[2] : core;
}

// 断言在核对哪些指标：来源给的 subject 与断言原句里的指标名词，各自收核心形式。
export function metricKeysOf(subject, claimText) {
  const out = new Set();
  const scan = (text) => {
    for (const match of normaliseText(text).matchAll(METRIC_NOUN_RE)) {
      out.add(match[0]);
      out.add(metricKey(match[0]));
    }
  };
  scan(subject);
  scan(claimText);
  return [...out].filter((key) => key.length >= 2).sort((a, b) => b.length - a.length);
}

// 数值归属最近的**前置**指标名词（计划第 2 步的"逐项绑定"）：只看同句数值前面，避免跨句号借用上一句的指标；
// 同时兼容新闻省略写法（「出生954万人」→「出生人口」），并在数值为绝对量单位时跳过同句插队的比率指标（「出生率」等）。
const RATE_METRIC_RE = /(?:率|比重|增速|增幅)$/;
const IMPLICIT_BIRTH_RE = /(?:新?出生|新生)(?:人口)?(?:了|约|为|达|达到|共)?(?=\s*\d|\s*$)/g;
const IMPLICIT_DEATH_RE = /死亡(?:人口)?(?:了|约|为|达|达到|共)?(?=\s*\d|\s*$)/g;
function metricBefore(text, index, options = 30) {
  const window = typeof options === "number" ? options : (options?.window ?? 30);
  const unit = typeof options === "object" && options ? String(options.unit ?? "") : "";
  const hay = normaliseText(text);
  const rawSlice = hay.slice(Math.max(0, index - window), index);
  const clauseSlice = rawSlice.split(CLAUSE_BREAK).at(-1) ?? rawSlice;
  const nonRateUnit = Boolean(unit) && !RATIO_UNITS.has(unit) && unit !== "个百分点";
  const hits = [...clauseSlice.matchAll(METRIC_NOUN_RE)].map((m) => ({
    index: m.index,
    noun: m[0],
    key: metricKey(m[0]),
  }));
  if (nonRateUnit || !unit) {
    for (const m of clauseSlice.matchAll(IMPLICIT_BIRTH_RE)) hits.push({ index: m.index, noun: "出生人口", key: "出生人口" });
    for (const m of clauseSlice.matchAll(IMPLICIT_DEATH_RE)) hits.push({ index: m.index, noun: "死亡人口", key: "死亡人口" });
  }
  if (!hits.length) return null;
  hits.sort((a, b) => a.index - b.index);
  if (nonRateUnit) {
    for (let i = hits.length - 1; i >= 0; i -= 1) {
      if (!RATE_METRIC_RE.test(hits[i].key)) return { noun: hits[i].noun, key: hits[i].key };
    }
  }
  const last = hits[hits.length - 1];
  return { noun: last.noun, key: last.key };
}

// 将十进制数移到共同精度，比较过程不经过二进制浮点。
const decimalPlaces = (number) => (number.split(".")[1] ?? "").length;
function scaledDecimal(number, places) {
  return BigInt(number.replace(".", "")) * 10n ** BigInt(places - decimalPlaces(number));
}

function compareDecimal(left, right) {
  const places = Math.max(decimalPlaces(left), decimalPlaces(right));
  const a = scaledDecimal(left, places);
  const b = scaledDecimal(right, places);
  return a < b ? -1 : a > b ? 1 : 0;
}

function roundsTo(source, displayed) {
  const places = decimalPlaces(displayed);
  const [whole, fraction = ""] = source.split(".");
  if (fraction.length <= places) return false;
  const step = source.startsWith("-") ? -1n : 1n;
  const rounded = BigInt(whole + fraction.slice(0, places)) + (fraction[places] >= "5" ? step : 0n);
  return rounded === BigInt(displayed.replace(".", ""));
}

const OPERATORS = [
  ["ge", "至少|不低于|不少于|不小于|未低于|大于等于|≥|>="],
  ["le", "至多|最多|不高于|(?:不应|不得|不)超过|不大于|(?:没有|并未|尚未|未)超过|小于等于|≤|<="],
  ["gt", "严格大于|大于|高于|超过|>"],
  ["lt", "严格小于|小于|低于|不足|不到|<"],
];
const LIMIT_PREFIX = new RegExp("(?:" + OPERATORS.map(([, words]) => "(" + words + ")").join("|") + ")\\s*$", "u");
const AMBIGUOUS_LIMIT = /至少|至多|最多|最低|最高|门槛|阈值|超过|不足|不到|介于|区间|不低于|不高于|不少于|不超过|高于|低于|大于|小于|第\s*\d+\s*名|位列\s*第|排名|[<>≤≥]|(?:到|至)\s*\d|\d\s*[~–—-]\s*$/u;
const APPROX_PREFIX = /(?:大约|约为|约有|约|近似于|大概|\bapproximately|\babout|\baround)\s*$/iu;
const APPROX_SUFFIX = /^\s*(?:左右|上下|(?:个?参数(?:量)?)?级(?:别)?)/u;
const EXACT_COUNT_UNIT = /^(?:人|名|位|对|台|辆|条|件|次|家|个|层|座|剂次|个月|个工作日|个交易日|个星期)$/u;
const PRECISE_VALUE = /(?:恰好|正好|精确(?:值)?|准确值|未舍入(?:值|的数值)|未四舍五入(?:值|的数值))\s*(?:为|是|[:：=])?\s*$/u;

function quantityOf(hay, match) {
  const end = match.index + match[0].length;
  const after = hay.slice(end);
  if (isIdentifierQuantity(hay, match) || malformedQuantity(match) || /[0-9.+−-]/.test(hay[match.index - 1] ?? "") || /^[0-9万亿]/.test(after)) return null;
  if (/^[+−-]/.test(match[0]) && /\d\s*$/.test(hay.slice(0, match.index))) return null;
  const displayed = match.displayedOverride ?? displayedUnit(match[2], after);
  const tail = match.displayedOverride ? after.trimStart() : after.trimStart().slice(displayed.length - match[2].length);
  const prefix = hay.slice(0, match.index).split(/[。！？；;，,、]/u).at(-1);
  const operator = prefix.match(LIMIT_PREFIX);
  const suffix = tail.match(/^\s*(?:及)?(以上|以下)/u)?.[1];
  const relation = operator ? OPERATORS[operator.slice(1).findIndex(Boolean)][0]
    : suffix === "以上" ? "ge" : suffix === "以下" ? "le" : null;
  const approximate = APPROX_PREFIX.test(prefix) || APPROX_SUFFIX.test(tail) || /^\s*[多余]/.test(after);
  const operatorContext = operator ? prefix.slice(0, operator.index) : "";
  const unclearOperator = AMBIGUOUS_LIMIT.test(operatorContext) || /(?:或|不|未|没|没有|未曾|未能|不能|没能|不一定|可能不|并非|不是|未必|如果)\s*$/u.test(operatorContext);
  const ambiguous = /(?:\d|[一二三四五六七八九十])\s*[-~–—至到]\s*$/.test(prefix) || AMBIGUOUS_LIMIT.test(prefix) || /^\s*(?:[-~–—]\s*\d|至\s*\d|到\s*\d|之间)/u.test(tail);
  return {
    index: match.index, raw: match[0].replace(/\s+/g, ""), number: decimalNumber(match[1]), unit: match[2], displayed,
    exact: PRECISE_VALUE.test(prefix) || (!match[1].includes(".") && EXACT_COUNT_UNIT.test(displayed)),
    relation: unclearOperator || (operator && suffix) || (relation && approximate) || (!relation && ambiguous) ? "unknown" : relation ?? "point",
    approximate,
  };
}

// 比较区间同样按整数缩放。未注明精确的测量展示值具有半个末位的舍入范围。
function quantityInterval(amount, places, rounded) {
  const center = 2n * scaledDecimal(amount.number, places);
  if (amount.relation === "ge" || amount.relation === "gt") {
    return { min: center, max: null, minOpen: amount.relation === "gt", maxOpen: true };
  }
  if (amount.relation === "le" || amount.relation === "lt") {
    return { min: null, max: center, minOpen: true, maxOpen: amount.relation === "lt" };
  }
  const halfStep = rounded ? 10n ** BigInt(places - decimalPlaces(amount.number)) : 0n;
  return { min: center - halfStep, max: center + halfStep, minOpen: rounded && center <= 0n, maxOpen: rounded && center >= 0n };
}

function thresholdRelation(source, claim) {
  if (source.approximate || claim.approximate) return "compatible";
  const places = Math.max(decimalPlaces(source.number), decimalPlaces(claim.number));
  const observed = quantityInterval(source, places, !source.exact);
  const required = quantityInterval(claim, places, false);
  const apart = (a, b) => a.max !== null && b.min !== null &&
    (a.max < b.min || (a.max === b.min && (a.maxOpen || b.minOpen)));
  if (apart(observed, required) || apart(required, observed)) return "conflicts";
  const lowerFits = required.min === null || (observed.min !== null &&
    (observed.min > required.min || (observed.min === required.min && (!required.minOpen || observed.minOpen))));
  const upperFits = required.max === null || (observed.max !== null &&
    (observed.max < required.max || (observed.max === required.max && (!required.maxOpen || observed.maxOpen))));
  return lowerFits && upperFits ? "supports" : "compatible";
}

// 相容的低精度证据不支持精确值，也不构成反驳。有明确关系符时按边界比较。
const MONEY_SCALE = new Map([["元", 0], ["万元", 4], ["亿元", 8], ["万亿元", 12]]);
function sameCurrency(a, b) {
  return MONEY_SCALE.has(a.displayed) && MONEY_SCALE.has(b.displayed);
}

// 只向更大的单位移动小数点，保留展示末位，不用浮点数做金额换算。
function inMoneyScale(amount, scale) {
  const shift = scale - MONEY_SCALE.get(amount.displayed);
  if (!shift) return amount;
  const [whole, fraction = ""] = amount.number.replace(/^-/, "").split(".");
  const digits = whole.padStart(shift + 1, "0");
  const sign = amount.number.startsWith("-") ? "-" : "";
  return { ...amount, number: sign + digits.slice(0, -shift) + "." + digits.slice(-shift) + fraction };
}

function numericRelation(source, claim) {
  const displayedDecimals = decimalPlaces(claim.number);
  if (source.displayed !== claim.displayed && sameCurrency(source, claim)) {
    const scale = Math.max(MONEY_SCALE.get(source.displayed), MONEY_SCALE.get(claim.displayed));
    source = inMoneyScale(source, scale);
    claim = inMoneyScale(claim, scale);
  }
  if (source.relation === "unknown" || claim.relation === "unknown") return "compatible";
  if (claim.relation !== "point" || source.relation !== "point") {
    const relation = thresholdRelation(source, claim);
    return claim.relation === "point" && relation === "supports" ? "compatible" : relation;
  }
  const order = compareDecimal(source.number, claim.number);
  if (source.number.startsWith("-") !== claim.number.startsWith("-") && order) return "conflicts";
  if (claim.exact && !claim.approximate) {
    if (source.approximate) return "compatible";
    return order ? "conflicts" : "supports";
  }
  const sameRoundedCount = !sameCurrency(source, claim) && decimalPlaces(source.number) === 0 && decimalPlaces(claim.number) === 0 && /^(?:万|亿)$/.test(claim.unit);
  if (!order && (!source.approximate || claim.approximate || sameRoundedCount)) return "supports";
  if (roundsTo(source.number, claim.number) && (claim.approximate || displayedDecimals > 0)) {
    return source.approximate && !claim.approximate ? "compatible" : "supports";
  }
  if (!order || roundsTo(claim.number, source.number)) return "compatible";
  return "conflicts";
}

function valueOccurrences(text, value, claimAmount) {
  const hay = normaliseText(text);
  const out = [];
  for (const match of quantityMatches(hay)) {
    const quantity = quantityOf(hay, match);
    if (!quantity || (match[2] !== value.unit && !(claimAmount && sameCurrency(quantity, claimAmount)))) continue;
    const supports = claimAmount ? numericRelation(quantity, claimAmount) === "supports"
      : quantity.relation === "point" && !quantity.approximate && compareDecimal(quantity.number, value.number) === 0;
    if (supports) out.push({ index: quantity.index, unit: quantity.displayed });
  }
  return out;
}

function claimQuantities(text) {
  const hay = normaliseText(text);
  return [...quantityMatches(hay)].map((match) => quantityOf(hay, match)).filter(Boolean);
}

export function requiresQuantityBinding(text) {
  const hay = normaliseText(text);
  return [...quantityMatches(hay, { detectUnbound: true })].some((match) => !isIdentifierQuantity(hay, match) && (malformedQuantity(match) || match[1].includes(","))) ||
    claimQuantities(hay).some((amount) => amount.relation !== "point");
}

// 每个数值单独找所属指标。只允许省略主语的增减短句沿用同句前一项，不能从别的指标借数。
function measuredFact(hay, amount) {
  const { start, end } = clauseBounds(hay, amount.index);
  // 仅为查找指标去掉范围插注，保留原句、数值偏移以及括号中的独立计量。
  const before = hay.slice(start, amount.index).replace(/\((?:[^()]|\([^()]*\))*\)/g, (note) =>
    /包括|含(?:有|量|税)?|不计|范围|口径|指的?是|R&D/i.test(note) &&
    !claimValues(note.replace(/\d+\s*个(?=省|市|县|区|自治区)/g, "")).length ? "" : note);
  const prefix = before.split(/[,，、]/).at(-1).trim();
  const after = hay.slice(amount.index, end).replace(/(?<=\d),(?=\d{3}(?!\d))/g, "").split(/[,，、]/)[0].replace(/\s+/g, "");
  const postValue = after.slice(amount.raw.replaceAll(",", "").length);
  // 变化率用方向与绝对幅度比较。非增长指标（温度、利率等）仍按有符号数比较。
  const trend = polarityBefore(hay, amount.index);
  const rate = RATIO_UNITS.has(amount.unit) && /(?:增速|增长率|增幅|同比|环比|增率|变动率)(?:为|是|约|达到|达|有|了|:|\s)*$/.test(prefix);
  const signed = amount.number.startsWith("-");
  const direction = signed && trend === "pos" && RATIO_UNITS.has(amount.unit) ? "neg" : rate ? (signed ? "neg" : "pos") : trend;
  const unclear = (direction && /(?:未|不是|并非|没有|不曾|并未|没能)\s*(?:同比|环比)?(?:负增长|下降|增长|减少|增加|增速|增长率)?(?:为|是|了|约)?\s*$/.test(prefix))
    || (trend === "neg" && signed) || (rate && amount.relation !== "point");
  if (unclear) amount = { ...amount, relation: "unknown" };
  else if (signed && direction && RATIO_UNITS.has(amount.unit) && amount.relation === "point") {
    amount = { ...amount, number: amount.number.slice(1) };
  }
  const compactPrefix = prefix.replace(/\s+/g, "");
  const growthType = direction ? compactPrefix.match(/(名义|实际)(?:同比|环比)?(?:负增长|增长率|增速|增长|下降|增加|减少|上涨|上升|降低|下跌)(?:了|为|是|约)*$/)?.[1] : null;
  const continuation = /^(?:同比|环比|相比|比|较|增|减|下降|上涨|上升|下跌|提高|降低|少了|多了|(?:扣除|扣掉|剔除)价格因素后?|名义|实际)/.test(compactPrefix);
  const context = continuation ? before : prefix;
  const metricContext = (rate ? context.replace(/(?:增长率|增速|增幅|变动率)(?:为|是|约|达到|达|有|了|:|\s)*$/, "") : context).replace(/(?:扣除|扣掉|剔除)价格因素后?/g, "").replace(/\s+/g, "");
  const near = metricBefore(metricContext, metricContext.length, { unit: amount.unit, window: metricContext.length });
  let metric = near?.key ?? "";
  if (/^(?:结婚|离婚)(?:登记|人数|人口|数量|对数)$/.test(metric)) metric = metric.slice(0, 2);
  if (/研究与试验发展经费(?:投入总量)?(?:为|达到|是)?$/.test(metricContext)) metric = "研发经费";
  if (/(?:二手房|二手住宅)(?:交易)?网签(?:成交)?面积(?:为|达到|是)?$/.test(metricContext)) metric = "二手住宅网签面积";
  if (/^(?:营收|营业收入)$/.test(metric)) metric = "营业收入";
  if (/^(?:高程|海拔)$/.test(metric)) metric = "高程";
  if (/国内生产总值|GDP/i.test(context) && !metric) metric = "国内生产总值";
  if (amount.unit === "尼特") {
    const brightness = prefix + after;
    metric = /峰值/.test(brightness) ? "峰值亮度" : /最小|最低/.test(brightness) ? "最低亮度" : "亮度";
  }
  if (amount.unit === "吨") {
    // 英文运载能力常在数字后写目的轨道，不能把同一句的另一组载荷借过来。
    const orbit = postValue.match(/^(?:into|to)(?:a|the)?(lowearthorbit|geostationarytransferorbit|leo\b|gto\b)/i)?.[1];
    if (/近地轨道/.test(prefix) || /^(?:lowearthorbit|leo)$/i.test(orbit)) metric = "近地轨道载荷";
    if (/(?:地球)?同步转移轨道/.test(prefix) || /^(?:geostationarytransferorbit|gto)$/i.test(orbit)) metric = "同步转移轨道载荷";
  }
  if (metric === "增加值") {
    const industry = metricContext.match(/(?:装备制造业|高技术制造业|工业|制造业|服务业|农业)(?=增加值)/g)?.at(-1);
    if (industry) metric = industry + metric;
  }
  if (amount.unit === "小时" && /视频播放|播放视频/.test(context)) metric = /流媒体/.test(context) ? "流媒体视频播放" : "视频播放";
  if (amount.unit === "毫安时") metric = "电池容量";
  // “3 家分店”和“3 家供应商”的量词相同，短名词明确时还需核对计数对象。
  const genericCount = amount.unit === "家" || amount.unit === "个";
  const counted = genericCount && postValue.match(/^(?!(?:及?以上|及?以下|左右|上下))[\u4e00-\u9fff]{2,6}$/u)?.[0];
  const countContext = genericCount ? compactPrefix + " " + postValue : "";
  if (/^(?:公里|千米)$/.test(amount.displayed.replace(/^万/, ""))) {
    if (/(?:距(?:离)?地球|到地球|地球[的]?距离)/.test(prefix)) metric = "距地球";
    else if (/飞行|航程|行程|累计/.test(prefix) || /^(?:[\d.]+|[零〇一二两三四五六七八九十百千点]+)万?(?:公里|千米)的?飞行/.test(after)) metric = "飞行里程";
  }
  if (/^(?:万亿|亿|万)$/.test(amount.unit)) {
    const label = "(?:总|全部|激活|活跃|启用)?参数";
    const post = postValue.match(new RegExp("^个?(" + label + ")"))?.[1];
    const pre = prefix.match(new RegExp(label, "g"))?.at(-1);
    const parameter = post ?? pre ?? (/参数|模型/.test(before + after) && /^级/.test(postValue) ? "总参数" : null);
    if (parameter) metric = /激活|活跃|启用/.test(parameter) ? "激活参数" : "总参数";
  }
  if (amount.unit === "美元") metric = prefix.match(/显存|内存|SSD|固态硬盘/gi)?.at(-1)?.toUpperCase() ?? metric;
  const denominator = /(?:每|\/)\s*(GB|TB)/i.exec(prefix + after)?.[1]?.toUpperCase();
  const period = before.match(/(?:[前后第][一二三四1-4]个?季度|[一二三四1-4]季度|上半年|下半年|全年)/g)?.at(-1)?.replace(/^第|个/g, "")
    .replace(/[一二三四]/, (word) => String("一二三四".indexOf(word) + 1));
  const year = normaliseYears(before).replace(/(?:相比|比|较)\s*\d{4}\s*年/g, "").match(/(?<!\d)(?:19|20)\d{2}(?=\s*年)/g)?.at(-1);
  const base = normaliseYears(prefix).match(/同比|环比|(?:较|比)(上年|上一年|去年|上月|上个月|\d{4}年)/)?.[0]
    ?.replace(/^[比较](?:上一?年|去年)$/, "同比").replace(/^[比较]上个?月$/, "环比").replace(/^较/, "比");
  const basisText = continuation && !metricBefore(prefix, prefix.length) ? context.split(/[,，、]/).slice(-2).join("") : prefix;
  const basis = MEAN_BASIS_RE.test(basisText) ? "mean" : POINT_BASIS_RE.test(basisText) ? "point" : null;
  const hasLevel = Boolean(direction && claimQuantities(before).some((item) => !RATIO_UNITS.has(item.unit)));
  return { ...amount, metric, counted, countContext, growthType, direction, period, year, base, basis, denominator, hasLevel, clause: hay.slice(start, end) };
}

function comparableFact(target, observed, anchors) {
  if (target.counted && !observed.countContext.includes(target.counted)) return false;
  if (target.denominator !== observed.denominator || (target.growthType && target.growthType !== observed.growthType)) return false;
  if (!sameCurrency(target, observed)) {
    if (target.unit !== observed.unit) return false;
    if (target.displayed !== observed.displayed && [target, observed].some((q) => /元$/.test(q.displayed))) return false;
  }
  if (/参数$/.test(target.metric) && target.displayed !== observed.displayed) return false;
  if (!target.metric && ["飞行里程", "距地球", "激活参数", "总参数"].includes(observed.metric)) return false;
  if (target.metric && observed.metric !== target.metric && !(target.period && target.period === observed.period && !observed.metric && !target.metric.endsWith("轨道载荷"))) return false;
  if (target.period && target.period !== "全年" && target.period !== observed.period) return false;
  if (target.year && observed.year && target.year !== observed.year) return false;
  // 断言明确写出基期时，交给下游 growthBaseGap 标注完整的缺证子句。
  if (target.base && observed.base && target.base !== observed.base && !/^比\d{4}年$/.test(target.base)) {
    const year = target.year ?? observed.year;
    const absolute = (base) => year && base === "同比" ? "比" + (Number(year) - 1) + "年" : base;
    if (absolute(target.base) !== absolute(observed.base)) return false;
  }
  if (target.base && !observed.base && !target.period && !target.year && !target.hasLevel) return false;
  if (target.basis && target.basis !== observed.basis) return false;
  if (Boolean(target.direction) !== Boolean(observed.direction)) return false;
  const region = scopeAnchorsOrIdentityRegion(anchors);
  return !region || resolveRegion(region, observed.clause, "").state !== "mismatched";
}

function factRelation(source, target) {
  if (source.relation === "unknown" || target.relation === "unknown") return "compatible";
  if (source.direction && target.direction && source.direction !== target.direction) return "conflicts";
  return numericRelation(source, target);
}

function matchingFacts(target, observations, anchors) {
  const matches = observations.filter((item) => comparableFact(target, item, anchors));
  if (!target.metric && new Set(matches.map((item) => item.metric)).size > 1) return [];
  if (!target.growthType && new Set(matches.map((item) => item.growthType)).size > 1) return [];
  if (!target.year && new Set(matches.map((item) => item.year).filter(Boolean)).size > 1) return [];
  if (!target.period && new Set(matches.map((item) => item.period).filter(Boolean)).size > 1) return [];
  return matches;
}

// 只统计能唯一配对的不同分项。标题、邻段和其他季度中碰巧接近的数值不算修订差异。
export function hasMultipleSmallDifferences(claimText, quote) {
  const claim = normaliseText(claimText);
  const amounts = claimQuantities(claim);
  if (amounts.length < 2) return false;
  const hay = normaliseText(quote);
  const observations = claimQuantities(hay).map((amount) => measuredFact(hay, amount));
  const paired = new Set();
  for (const amount of amounts) {
    const target = measuredFact(claim, amount);
    if (!target.metric || target.relation !== "point") continue;
    const matches = matchingFacts(target, observations, []).filter((item) =>
      item.relation === "point" && item.metric === target.metric && item.displayed === target.displayed &&
      item.period === target.period && item.direction === target.direction && item.growthType === target.growthType);
    if (matches.length !== 1 || paired.has(matches[0])) continue;
    const places = Math.max(decimalPlaces(target.number), decimalPlaces(matches[0].number));
    const value = scaledDecimal(target.number, places);
    const observed = scaledDecimal(matches[0].number, places);
    const delta = value > observed ? value - observed : observed - value;
    const magnitude = value < 0n ? -value : value;
    const one = scaledDecimal("1", places);
    // 沿用相对偏差 ≤ 2% 和分母至少为 1 的规则，边界用十进制整数比较。
    if (delta > 0n && delta * 100n <= 2n * (magnitude > one ? magnitude : one)) paired.add(matches[0]);
    if (paired.size >= 2) return true;
  }
  return false;
}

export function numericRival({ quote, value, claimText = "", anchors = [] } = {}) {
  const claim = normaliseText(claimText);
  const hay = normaliseText(quote);
  const claimed = claimQuantities(claim).filter((entry) => entry.unit === value.unit && entry.number === value.number);
  if (claimed.length !== 1) return null;
  const target = measuredFact(claim, claimed[0]);
  if (target.relation !== "point" && !target.metric) return null;
  const years = new Set(normaliseAnchors(anchors).flatMap((anchor) => [...anchorYearsIn(effectiveAnchorQuote(anchor))]));
  const matches = matchingFacts(target, claimQuantities(hay).map((item) => measuredFact(hay, item)), anchors)
    .filter((item) => (!item.year || !years.size || years.has(item.year)) &&
      (item.displayed === target.displayed || sameCurrency(target, item) || (target.displayed === target.unit && target.relation === "point")));
  if (!matches.length || !matches.every((item) => factRelation(item, target) === "conflicts")) return null;
  const { number, unit, clause } = matches[0];
  return { number, unit, clause };
}

// 让数值/地域断言对上：区域来自身份锚点（「中国」「韩国全国」都算）。
// ---- 数值冲突反驳（PLAN-VERIFY-NUMERIC-CONTRADICTION 2026-12-19）----
// 仅在「同主体、同非空指标、同文本显式时间口径、同量纲、明确不相容」时返回冲突；否则 null。
// 纯函数：不读时钟、无 I/O；引文始终是来源原文的逐字切片（保留繁体/原字形）。
const NUMERIC_QUOTE_LIMIT = 120;
const NC_SENTENCE_CHARS = new Set([..."。！？!?；;\n"]);
const NC_APPROX_PREFIX = /(?:大约|约为|约有|约|大概|近似于|近|接近|将近)\s*$/u;
const NC_APPROX_SUFFIX = /^\s*(?:左右|上下|[多余])/u;
const NC_FORECAST_MARK = /预计|预测|预期|有望|将会|将要|将突破|将达到|将达|将超过|将超|将增至|将增长|拟于|计划于/;
const NC_VETO = /否决|驳回|未通过|未获通过|未获批准|不予批准|没有通过/;
const NC_APPROVE = /通过|批准/;
const NC_ITEM_PREFIX = /(?:其中|包括|包含|占比|首期|第一批|仅用于|单项|军事部分|民用部分)[^，,。；;！？\n]{0,6}$/u;
const NC_AID_TERMS = /援助|借款|贷款|拨款|融资|信贷/;
const NC_AID_EXCLUDE = /年度预算|总预算|预算|GDP|国内生产总值|营收|营业收入|关税|罚款|军费|国防预算/;
const NC_DISTANCE_STRIP = /(?:仅约|仅|约|大约|大概|约有|约为|有|为|是|的|达到|达|到|接近|将近|近|超过|超|逾|不足|不到|只有|只|已达|已|相距|长达|左右|上下|多|余|之遥|之外|以外)+$/u;
const NC_YEAR_RE = /(?<!\d)((?:19|20)\d{2})\s*年/g;
const NC_YEAR_MONTH_RE = /(?<!\d)((?:19|20)\d{2})\s*年\s*(\d{1,2})\s*月/g;
const NC_MONTH_RE = /(?<!\d)(\d{1,2})\s*月/g;

function ncMatchCopy(raw) {
  const text = typeof raw === "string" ? raw : "";
  if (!text) return "";
  const normal = normaliseText(text);
  return toSimplifiedForMatch(normal.length === text.length ? normal : text);
}

function ncApproximate(text, amount, matchEnd) {
  if (amount.approximate) return true;
  const { start } = clauseBounds(text, amount.index);
  const before = text.slice(Math.max(start, amount.index - 12), amount.index);
  if (NC_APPROX_PREFIX.test(before)) return true;
  return NC_APPROX_SUFFIX.test(text.slice(matchEnd, matchEnd + 6));
}

function ncCanonicalMetric(metric, before) {
  if (!metric) return "";
  if (/出生|新生/.test(before) && /(?:人口|人数)/.test(before)) return "出生人口";
  if (/死亡/.test(before) && /(?:人口|人数)/.test(before)) return "死亡人口";
  return metric;
}

function ncMetric(hay, amount, fact, matchEnd) {
  const { start, end } = clauseBounds(hay, amount.index);
  const clause = hay.slice(start, end);
  const before = hay.slice(start, amount.index);
  const canonical = ncCanonicalMetric(fact.metric || "", before);
  if (canonical) return canonical;
  if (/^(?:公里|千米|米)$/.test(amount.displayed.replace(/^万/, ""))) {
    const match = [...before.matchAll(/距(?:离)?\s*([\u4e00-\u9fff]{2,8})/gu)].at(-1);
    if (match) {
      let place = match[1].replace(NC_DISTANCE_STRIP, "").replace(/(?:最近|最远|附近|的).*$/u, "");
      place = place.replace(/^(?:我国|中国)(?=台湾|香港|澳门)/u, "");
      if (place === "台湾岛" || place === "台岛" || place === "台湾地区") place = "台湾";
      if (place.length >= 2 && place.length <= 8) return "距离:" + place;
    }
  }
  if (/(?:元|欧元|美元|日元|英镑)$/.test(amount.displayed)) {
    if (NC_AID_TERMS.test(clause) && !NC_AID_EXCLUDE.test(clause)) return "援助贷款金额";
  }
  return "";
}

function ncFactFromMatch(hay, match) {
  const quantity = quantityOf(hay, match);
  if (!quantity || malformedQuantity(match) || !quantity.number) return null;
  const fact = measuredFact(hay, quantity);
  const matchEnd = match.index + match[0].length;
  const metric = ncMetric(hay, quantity, fact, matchEnd);
  if (!metric) return null;
  return { ...fact, metric, approximate: ncApproximate(hay, quantity, matchEnd), matchStart: quantity.index, matchEnd };
}

function ncYearBefore(hay, index) {
  const { start } = clauseBounds(hay, index);
  const before = normaliseYears(hay.slice(start, index)).replace(/(?:相比|比|较|与|和)\s*\d{4}\s*年/g, "");
  const match = [...before.matchAll(NC_YEAR_RE)].at(-1);
  return match ? Number(match[1]) : null;
}

function ncMonthBefore(hay, index) {
  const { start } = clauseBounds(hay, index);
  const before = normaliseYears(hay.slice(start, index));
  const match = [...before.matchAll(NC_YEAR_MONTH_RE)].at(-1);
  if (!match) return null;
  const month = Number(match[2]);
  return month >= 1 && month <= 12 ? month : null;
}

function ncSourceHasTargetTime(texts, targetYear) {
  if (!targetYear) return true;
  const all = texts.join(" ");
  const reportYearsFound = new Set();
  for (const match of all.matchAll(/((?:19|20)\d{2})\s*年[^。；;\n]{0,24}?(?:国民经济和社会发展统计公报|经济社会发展统计公报|统计公报|统计年鉴|年鉴|年度报告|统计年报)/g)) reportYearsFound.add(Number(match[1]));
  for (const match of all.matchAll(/(?:统计公报|统计年鉴|年鉴)\s*[（(]?\s*((?:19|20)\d{2})\s*年/g)) reportYearsFound.add(Number(match[1]));
  if (reportYearsFound.size && !reportYearsFound.has(targetYear)) return false;
  return new RegExp("(?<!\\d)" + targetYear + "\\s*年").test(all);
}

function ncCandidateTimeOk(hay, fact, targetYear, targetMonth) {
  const { start, end } = clauseBounds(hay, fact.matchStart);
  const clause = hay.slice(start, end);
  const boundYear = ncYearBefore(hay, fact.matchStart);
  if (boundYear != null) {
    if (targetYear && boundYear !== targetYear) return false;
  } else if (targetYear) {
    const clauseYears = [...normaliseYears(clause).matchAll(NC_YEAR_RE)].map((match) => Number(match[1]));
    if (clauseYears.length && !clauseYears.includes(targetYear)) return false;
  }
  if (targetMonth) {
    const yearMonths = [...clause.matchAll(NC_YEAR_MONTH_RE)];
    if (yearMonths.length) {
      if (!yearMonths.some((match) => (!targetYear || Number(match[1]) === targetYear) && Number(match[2]) === targetMonth)) return false;
    } else {
      const months = [...clause.matchAll(NC_MONTH_RE)].map((match) => Number(match[1])).filter((month) => month >= 1 && month <= 12);
      if (months.length && !months.includes(targetMonth)) return false;
    }
  }
  return true;
}

function ncUnitDimension(displayed) {
  const text = normaliseText(displayed);
  const match = text.match(/^(万亿|亿|万)?(欧元|美元|元|人|公里|千米|米)$/);
  if (!match) return null;
  const scale = { 万亿: 12, 亿: 8, 万: 4, "": 0 }[match[1] ?? ""];
  const base = match[2] === "千米" ? "公里" : match[2];
  if (base === "元" || base === "欧元" || base === "美元") return { family: "currency:" + base, scale, base };
  if (base === "人") return { family: "people", scale, base: "人" };
  if (base === "公里" || base === "米") return { family: "length", scale: scale + (base === "公里" ? 3 : 0), base: "米" };
  return null;
}

function ncShiftDecimal(number, shift) {
  const clean = String(number ?? "");
  const sign = clean.startsWith("-") ? "-" : "";
  const [wholeRaw, fraction = ""] = clean.replace(/^-/, "").split(".");
  const whole = wholeRaw || "0";
  const digits = whole + fraction;
  const point = whole.length + shift;
  let outWhole;
  let outFrac;
  if (point <= 0) { outWhole = "0"; outFrac = "0".repeat(-point) + digits; }
  else if (point >= digits.length) { outWhole = digits + "0".repeat(point - digits.length); outFrac = ""; }
  else { outWhole = digits.slice(0, point); outFrac = digits.slice(point); }
  outWhole = outWhole.replace(/^0+(?=\d)/, "") || "0";
  outFrac = outFrac.replace(/0+$/, "");
  return sign + outWhole + (outFrac ? "." + outFrac : "");
}

function ncRelativeExceeds(left, right, percent) {
  const places = Math.max(decimalPlaces(left), decimalPlaces(right));
  const a = scaledDecimal(left.replace(/^-/, ""), places);
  const b = scaledDecimal(right.replace(/^-/, ""), places);
  const max = a > b ? a : b;
  const diff = a > b ? a - b : b - a;
  if (max === 0n) return false;
  return diff * 100n > BigInt(percent) * max;
}

function ncComparable(claim, candidate) {
  if (!claim.metric || !candidate.metric || claim.metric !== candidate.metric) return false;
  if ((claim.direction ?? null) !== (candidate.direction ?? null)) return false;
  // 均值口径与时点口径不互相反驳（任一方明确标注口径时必须一致）。
  if ((claim.basis ?? null) !== (candidate.basis ?? null)) return false;
  if (claim.relation === "unknown" || candidate.relation === "unknown") return false;
  const left = ncUnitDimension(claim.displayed);
  const right = ncUnitDimension(candidate.displayed);
  return Boolean(left && right && left.family === right.family);
}

function ncValuesConflict(claim, candidate) {
  const left = ncUnitDimension(claim.displayed);
  const right = ncUnitDimension(candidate.displayed);
  const claimNumber = ncShiftDecimal(claim.number, left.scale);
  const sourceNumber = ncShiftDecimal(candidate.number, right.scale);
  const eitherApprox = claim.approximate || candidate.approximate;
  const bothPoint = claim.relation === "point" && candidate.relation === "point";
  if (!bothPoint) {
    if (eitherApprox) return false;
    const source = { ...candidate, number: sourceNumber, displayed: right.base, exact: false };
    const target = { ...claim, number: claimNumber, displayed: left.base, exact: false };
    return thresholdRelation(source, target) === "conflicts";
  }
  if (eitherApprox) return ncRelativeExceeds(claimNumber, sourceNumber, 15);
  if (compareDecimal(claimNumber, sourceNumber) === 0) return false;
  if (roundsTo(claimNumber, sourceNumber) || roundsTo(sourceNumber, claimNumber)) return false;
  return true;
}

function ncSentenceBounds(text, index) {
  let start = 0;
  let end = text.length;
  for (let i = index - 1; i >= 0; i -= 1) {
    if (NC_SENTENCE_CHARS.has(text[i])) { start = i + 1; break; }
  }
  for (let i = index; i < text.length; i += 1) {
    if (NC_SENTENCE_CHARS.has(text[i])) { end = i; break; }
  }
  while (start < end && /\s/.test(text[start])) start += 1;
  while (end > start && /\s/.test(text[end - 1])) end -= 1;
  return { start, end };
}

function ncExtractQuote(rawPart, matchText, candidate, terms) {
  const { start, end } = ncSentenceBounds(matchText, candidate.matchStart);
  const sentence = rawPart.slice(start, end);
  if (sentence.length <= NUMERIC_QUOTE_LIMIT) return sentence;
  let winStart = Math.max(start, candidate.matchStart - 48);
  let winEnd = Math.min(end, winStart + NUMERIC_QUOTE_LIMIT);
  if (winEnd < candidate.matchEnd) {
    winEnd = Math.min(end, candidate.matchEnd);
    winStart = Math.max(start, winEnd - NUMERIC_QUOTE_LIMIT);
  }
  const spans = [];
  for (const term of terms) {
    if (!term || term.length < 2) continue;
    let from = start;
    while (from < end) {
      const at = matchText.indexOf(term, from);
      if (at < 0 || at >= end) break;
      from = at + term.length;
      if (at + term.length < candidate.matchStart - 80 || at > candidate.matchEnd + 80) continue;
      spans.push({ start: at, end: at + term.length });
    }
  }
  spans.sort((a, b) => Math.abs(a.start - candidate.matchStart) - Math.abs(b.start - candidate.matchStart));
  for (const span of spans) {
    const nextStart = Math.min(winStart, span.start);
    const nextEnd = Math.max(winEnd, span.end);
    if (nextEnd - nextStart <= NUMERIC_QUOTE_LIMIT) { winStart = nextStart; winEnd = nextEnd; }
  }
  if (winStart > candidate.matchStart) winStart = candidate.matchStart;
  if (winEnd < candidate.matchEnd) winEnd = candidate.matchEnd;
  if (winEnd - winStart > NUMERIC_QUOTE_LIMIT) {
    winStart = Math.max(start, candidate.matchEnd - NUMERIC_QUOTE_LIMIT);
    winEnd = Math.min(end, winStart + NUMERIC_QUOTE_LIMIT);
  }
  return rawPart.slice(winStart, winEnd).trim();
}

function ncSubjectNames({ anchors, claimContext, subject }) {
  const names = [];
  const add = (value) => {
    const text = normaliseText(value);
    if (!text) return;
    const split = splitRegion(text);
    const name = split.rest || split.region || text;
    if (name.length >= 2 && !names.includes(name)) names.push(name);
    if (text.length >= 2 && !names.includes(text)) names.push(text);
  };
  add(claimContext?.entity);
  if (Array.isArray(claimContext?.aliases)) for (const alias of claimContext.aliases) add(alias);
  const declared = claimContext?.entity_aliases && typeof claimContext.entity_aliases === "object" ? claimContext.entity_aliases : {};
  for (const list of Object.values(declared)) if (Array.isArray(list)) for (const alias of list) add(alias);
  for (const anchor of identityAnchors(anchors)) add(anchor.quote);
  add(subject);
  return names;
}

function ncModelFamilyConflict(anchors, subject, claimText, quoteText) {
  const target = normaliseText(subject ?? "");
  const quote = normaliseText(quoteText ?? "");
  for (const anchor of identityAnchors(normaliseAnchors(anchors))) {
    const name = normaliseText(anchor.quote);
    if (!name) continue;
    const strict = anchor.kind === "model" || isStrictModelEntity(anchor, claimText);
    if (!strict) continue;
    if (target && target !== name && !sameNamedObject(name, target)) {
      if (siblingMentions(target, name).length || siblingMentions(name, target).length) return true;
      const containsEither = hasMention(target, name) || hasMention(name, target);
      if (containsEither) {
        const longer = [...target].length >= [...name].length ? target : name;
        const shorter = longer === target ? name : target;
        const rest = normaliseText(longer.split(shorter).join(" "));
        if (/[A-Za-z0-9]/.test(rest) || /(?:pro|max|plus|ultra|mini|lite|se|neo|turbo|air|版|型号|代)/i.test(rest)) return true;
      } else if (!quote) return true;
    }
    if (quote && siblingMentions(quote, name).length) return true;
  }
  return false;
}

export function numericConflict({ claimText = "", anchors = [], claimContext = null, source = {}, subject = "" } = {}) {
  const claimHay = normaliseText(claimText);
  if (!claimHay) return null;
  const raw = normaliseAnchors(anchors);
  const title = typeof source.title === "string" ? source.title : "";
  const snippet = typeof source.snippet === "string" ? source.snippet : "";
  const bodySource = source.body ?? source.paragraph?.clause ?? source.paragraph ?? "";
  const body = typeof bodySource === "string" ? bodySource : "";
  const titleMatch = ncMatchCopy(title);
  const snippetMatch = ncMatchCopy(snippet);
  const bodyMatch = ncMatchCopy(body);
  const parts = [
    { kind: "snippet", raw: snippet, match: snippetMatch, priority: 0 },
    { kind: "body", raw: body, match: bodyMatch, priority: 1 },
    { kind: "title", raw: title, match: titleMatch, priority: 2 },
  ].filter((part) => part.raw && part.match);
  if (!parts.length) return null;
  // 断言主数值：跳过增减量（方向非空）与比率；必须抽到非空指标。
  const targets = [];
  for (const match of quantityMatches(claimHay)) {
    const fact = ncFactFromMatch(claimHay, match);
    if (!fact) continue;
    if (fact.direction) continue;
    if (RATIO_UNITS.has(fact.unit) || fact.unit === "个百分点" || fact.unit === "个基点" || fact.unit === "基点") continue;
    if (fact.relation === "unknown") continue;
    if (!ncUnitDimension(fact.displayed)) continue;
    targets.push(fact);
  }
  if (!targets.length) return null;
  const subjectNames = ncSubjectNames({ anchors: raw, claimContext, subject });
  if (!subjectNames.length) return null;
  const candidates = [];
  for (const part of parts) {
    for (const match of quantityMatches(part.match)) {
      const fact = ncFactFromMatch(part.match, match);
      if (!fact) continue;
      const { start } = clauseBounds(part.match, fact.matchStart);
      const before = part.match.slice(start, fact.matchStart);
      if (NC_ITEM_PREFIX.test(before)) continue;
      candidates.push({ ...fact, part });
    }
  }
  if (!candidates.length) return null;
  for (const target of targets) {
    const targetYear = ncYearBefore(claimHay, target.matchStart);
    const targetMonth = ncMonthBefore(claimHay, target.matchStart);
    if (!ncSourceHasTargetTime([titleMatch, snippetMatch, bodyMatch], targetYear)) continue;
    const comparable = candidates.filter((candidate) => {
      if (!ncComparable(target, candidate)) return false;
      if (!ncCandidateTimeOk(candidate.part.match, candidate, targetYear, targetMonth)) return false;
      const bounds = ncSentenceBounds(candidate.part.match, candidate.matchStart);
      const sentence = candidate.part.match.slice(bounds.start, bounds.end);
      if (NC_FORECAST_MARK.test(sentence) && !NC_FORECAST_MARK.test(claimHay)) return false;
      if (NC_APPROVE.test(claimHay) && NC_VETO.test(sentence)) return false;
      return true;
    });
    if (!comparable.length) continue;
    if (comparable.some((candidate) => !ncValuesConflict(target, candidate))) continue;
    const sentenceLength = (candidate) => {
      const bounds = ncSentenceBounds(candidate.part.match, candidate.matchStart);
      return bounds.end - bounds.start;
    };
    comparable.sort((a, b) => a.part.priority - b.part.priority || sentenceLength(a) - sentenceLength(b) || a.matchStart - b.matchStart);
    const picked = comparable[0];
    const bounds = ncSentenceBounds(picked.part.match, picked.matchStart);
    const pickedSentenceMatch = picked.part.match.slice(bounds.start, bounds.end);
    const terms = [
      targetYear ? String(targetYear) + "年" : "",
      ...subjectNames,
      target.metric,
    ].map((term) => toSimplifiedForMatch(term)).filter(Boolean);
    const quote = ncExtractQuote(picked.part.raw, picked.part.match, picked, terms);
    if (!quote) continue;
    const quoteMatch = ncMatchCopy(quote);
    const subjectOk = subjectNames.some((name) => hasMention(titleMatch, name) || hasMention(pickedSentenceMatch, name) || hasMention(quoteMatch, name));
    if (!subjectOk) continue;
    if (forecastOnlyQuote(claimHay, quote)) continue;
    if (statisticalBasisConflict(claimHay, quote)) continue;
    const primary = subjectNames[0];
    if (competingMentions(quote, primary, raw).length) continue;
    if (ncModelFamilyConflict(raw, primary, claimHay, quote)) continue;
    return {
      conflict: true,
      diff: "number",
      claimValue: { number: target.number, unit: target.displayed, raw: target.raw },
      sourceValue: { number: picked.number, unit: picked.displayed, raw: picked.raw },
      unit: picked.displayed,
      metric: target.metric,
      targetYear: targetYear ? String(targetYear) : null,
      quote,
      evidence: picked.part.kind === "body" ? "web_body" : "search_snippet",
    };
  }
  return null;
}

function scopeAnchorsOrIdentityRegion(anchors) {
  for (const anchor of identityAnchors(anchors)) {
    const region = splitRegion(anchor.quote).region;
    if (region) return region;
  }
  return null;
}

// 「比 2023 年还少了 20 万」这种比较差：主数值核得上、只差比较基数时，不算"缺证据"，
// 记成"支持这句，但这半句尚缺基数"（11/21 复核：图 2 的网易来源被误降成缺证据）。
const DELTA_BEFORE = /(?:减少|增加|增长|下降|下跌|上升|回落|少了|多了|净增|净减)[^0-9]{0,4}$/;
export function isComparisonDelta(claimText, value) {
  const text = normaliseText(claimText).replace(/\s+/g, "");
  const at = text.indexOf(value.raw);
  if (at <= 0) return false;
  return DELTA_BEFORE.test(text.slice(Math.max(0, at - 8), at));
}

// 同期降幅可以算：材料给出「本期 474.7 万对」和「减少 94.3 万对」时，16.6% 是算出来的，
// 不该因为字面上没有 "16.6%" 就记成缺证据（11/21 复核：图 1 漏判）。
const RATIO_UNITS = new Set(["%", "％", "‰"]);
const CHANGE = "(减少|下降|下跌|降低|回落|少了?|增加|增长|上升|上涨|多了?)";
const COMPARISON = new RegExp("(?:同比|较上年同期|较去年同期|比上年同期|比去年同期)\\s*" + CHANGE + "了?约?\\s*$");
const DECREASE = /^(?:减|降|下|回|少)/;

function derivedRatio(materials, value, claimText, keys) {
  const claim = normaliseText(claimText).replace(/\s+/g, "");
  const at = claim.indexOf(value.raw);
  const direction = claim.slice(0, at).match(COMPARISON);
  if (!direction) return null;
  const decrease = DECREASE.test(direction[1]);
  const target = Number(value.number);
  const decimals = (value.number.split(".")[1] ?? "").length;
  const tolerance = 2 * 10 ** -decimals;
  const quantities = claimValues(claim).filter((item) => !RATIO_UNITS.has(item.unit));
  const currentClaim = quantities.find((item) => !isComparisonDelta(claim, item));
  const deltaClaim = quantities.find((item) => isComparisonDelta(claim, item));
  for (const material of materials) {
    const hay = normaliseText(material);
    const amounts = [...quantityMatches(hay)].filter((match) => !malformedQuantity(match));
    const derived = [];
    for (let i = 1; i < amounts.length; i += 1) {
      const current = amounts[i - 1];
      const delta = amounts[i];
      if (RATIO_UNITS.has(current[2])) continue;
      if (currentClaim && (Number(decimalNumber(current[1])) !== Number(currentClaim.number) || current[2] !== currentClaim.unit)) continue;
      if (deltaClaim && (Number(decimalNumber(delta[1])) !== Number(deltaClaim.number) || delta[2] !== deltaClaim.unit)) continue;
      const end = current.index + current[0].length;
      const unit = displayedUnit(current[2], hay.slice(end));
      if (unit !== displayedUnit(delta[2], hay.slice(delta.index + delta[0].length))) continue;
      // 只取同一统计短语里的「本期数量 + 同比增减量」，禁止枚举碰巧算得上的两个数。
      const between = hay.slice(end, delta.index).trim().slice(unit.length - current[2].length).trim();
      const change = between.replace(/^[,，、\s]*/, "").match(COMPARISON);
      if (!change || change.index !== 0) continue;
      const prefix = clauseOf(hay, current.index).split(current[0])[0];
      if (!keys.some((key) => prefix.includes(key) || prefix.includes(key.slice(0, 2)))) continue;
      const changeAmount = Number(decimalNumber(delta[1]));
      const sourceDecrease = DECREASE.test(change[1]);
      const base = Number(decimalNumber(current[1])) + (sourceDecrease ? changeAmount : -changeAmount);
      if (!Number.isFinite(base) || base <= 0) continue;
      const exact = changeAmount / base * (value.unit === "‰" ? 1000 : 100);
      const shown = exact.toFixed(Math.min(12, Math.max(decimals, 1)));
      const from = [delta[1] + unit, current[1] + unit];
      const op = sourceDecrease ? "+" : "−";
      const note = from[0] + " ÷ (" + from[1] + op + from[0] + ") = " + shown + value.unit
        + (Number(shown) === target ? "" : "（与字幕值的差在容差内）");
      const matches = sourceDecrease === decrease && Math.abs(exact - target) <= tolerance + Number.EPSILON * Math.max(1, target, exact);
      derived.push({ value: Number(shown), note, from, matches });
    }
    if (derived.length) {
      if (derived.some((entry) => !entry.matches)) return { conflict: true };
      const { value, note, from } = derived[0];
      return { value, note, from };
    }
  }
  return null;
}

const RATIO_FRACTION = /(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/;

function fractionOfText(text) {
  const match = normaliseText(text).match(RATIO_FRACTION);
  if (!match) return null;
  const numerator = Number(match[1]);
  const denominator = Number(match[2]);
  if (!(numerator > 0) || !(denominator > 0) || numerator >= denominator) return null;
  return { numerator, denominator, value: numerator / denominator, raw: match[0] };
}

// 只对“两个组成部分 + 总量/两大类”上下文生效的比例等价；避免把任意分数和倍数混为一谈。
function ratioComponents(claimText, claimContext, quote) {
  const contextText = [
    claimText,
    ...(Array.isArray(claimContext?.lines) ? claimContext.lines.map((line) => line?.text) : []),
    ...(Array.isArray(claimContext?.qualifiers) ? claimContext.qualifiers : []),
  ].filter(Boolean).join(" ");
  if (!/(?:一共|总共|合计|总量|总色素|两大类|分为)/.test(contextText)) return null;
  const candidates = [];
  const add = (term) => {
    const text = normaliseText(term);
    if (!text || /^(?:两大类|两种|三类|多种|色素|光合色素|总量|总色素|分为|一共)$/.test(text)) return;
    if (!candidates.includes(text)) candidates.push(text);
  };
  for (const match of contextText.matchAll(/(?:分别是|分为|包括|含有|还有|以及|其中)([\u4e00-\u9fffA-Za-z0-9]{2,12})/g)) add(match[1]);
  for (const match of contextText.matchAll(/([\u4e00-\u9fffA-Za-z0-9]{2,12})\s*(?:和|与|、|及)\s*([\u4e00-\u9fffA-Za-z0-9]{2,12})/g)) {
    add(match[1]);
    add(match[2]);
  }
  const quoteText = normaliseText(quote);
  const present = [...new Set(candidates)].filter((term) => quoteText.includes(term));
  return present.length === 2 ? present : null;
}

function ratioEquivalent({ claimText, quote, subject = "", claimContext = null, anchors = [] }) {
  const fraction = fractionOfText(claimText);
  if (!fraction) return null;
  const quoteText = normaliseText(quote);
  const exact = quoteText.match(RATIO_FRACTION);
  if (exact) {
    const numerator = Number(exact[1]);
    const denominator = Number(exact[2]);
    if (denominator > 0 && Math.abs(numerator / denominator - fraction.value) <= 0.01) {
      return { matched: true, kind: "fraction", value: numerator / denominator };
    }
  }
  const components = ratioComponents(claimText, claimContext, quoteText);
  if (!components) return null;
  const subjectTerms = [
    claimContext?.entity, subject,
    ...(Array.isArray(anchors) ? anchors.filter((anchor) => anchor?.kind === "entity").map((anchor) => anchor.quote) : []),
  ].map((value) => normaliseText(value)).filter(Boolean);
  let subjectIndex = -1;
  for (const subjectTerm of subjectTerms) {
    const index = components.findIndex((term) => subjectTerm === term || subjectTerm.includes(term) || term.includes(subjectTerm));
    if (index >= 0) { subjectIndex = index; break; }
  }
  if (subjectIndex < 0) return null;
  const positions = components.map((term) => quoteText.indexOf(term));
  if (positions.some((position) => position < 0)) return null;
  const matches = (value) => Number.isFinite(value) && Math.abs(value - fraction.value) <= 0.01;
  // N 倍：句中最先出现的组成部分是“N 倍”的主体，紧邻“倍”的组成部分是基数。
  const multiple = quoteText.match(/(\d+(?:\.\d+)?)\s*倍/);
  if (multiple) {
    const factor = Number(multiple[1]);
    const at = multiple.index ?? 0;
    const before = positions.map((position, index) => ({ position, index })).filter((entry) => entry.position < at);
    if (before.length >= 2 && Number.isFinite(factor) && factor > 0) {
      before.sort((a, b) => a.position - b.position);
      const multiplicand = before[0].index;
      const base = before.at(-1).index;
      if (subjectIndex === multiplicand && matches(factor / (1 + factor))) return { matched: true, kind: "multiple", value: factor / (1 + factor) };
      if (subjectIndex === base && matches(1 / (1 + factor))) return { matched: true, kind: "multiple", value: 1 / (1 + factor) };
    }
  }
  // 百分比：取离百分比最近的前置组成部分；若给的是另一部分，则用 1 - 百分比。
  for (const match of quoteText.matchAll(/(\d+(?:\.\d+)?)\s*[%％]/g)) {
    const percent = Number(match[1]) / 100;
    const at = match.index ?? 0;
    const before = positions.map((position, index) => ({ position, index })).filter((entry) => entry.position < at).sort((a, b) => b.position - a.position);
    if (!before.length) continue;
    const nearest = before[0].index;
    if (subjectIndex === nearest && matches(percent)) return { matched: true, kind: "percent", value: percent };
    if (subjectIndex !== nearest && matches(1 - percent)) return { matched: true, kind: "percent", value: 1 - percent };
  }
  // 比例 a:b：第一个组成部分对应 a。
  const ratio = quoteText.match(/(\d+(?:\.\d+)?)\s*[:：]\s*(\d+(?:\.\d+)?)/);
  if (ratio) {
    const a = Number(ratio[1]);
    const b = Number(ratio[2]);
    if (a > 0 && b > 0) {
      const ordered = positions.map((position, index) => ({ position, index })).sort((x, y) => x.position - y.position);
      const first = ordered[0].index;
      const value = subjectIndex === first ? a / (a + b) : b / (a + b);
      if (matches(value)) return { matched: true, kind: "ratio", value };
    }
  }
  return null;
}

export function bindStatistic({ text, claimText, evidence = "", materials = [], subject = "", stance = "support", diff = null, anchors = [], claimContext = null } = {}) {
  if (hasMalformedQuantity(normaliseText(claimText), { detectUnbound: true }) || hasMalformedQuantity(normaliseText(text))) return { ok: false, reason: "scope_unknown" };
  const ratio = stance === "support" && fractionOfText(claimText)
    ? ratioEquivalent({ claimText, quote: text, subject, claimContext, anchors })
    : null;
  if (stance === "support" && fractionOfText(claimText) && !ratio) return { ok: false, reason: "scope_unknown" };
  const values = claimValues(claimText);
  if (!values.length) return { ok: true, ...(ratio ? { ratioEquivalent: true } : {}) };
  const quantities = claimQuantities(claimText);
  if (quantities.length !== values.length) return { ok: false, reason: "scope_unknown" };
  const claim = normaliseText(claimText);
  const hay = normaliseText(text);
  const keys = metricKeysOf("", claim);
  const targets = quantities.map((item) => measuredFact(claim, item));
  const quoted = claimQuantities(hay).map((item) => measuredFact(hay, item));
  if (stance === "contradict" && (diff === "number" || !diff || targets.some((item) => item.direction || item.metric || item.unit === "万亿"))) {
    const rival = values.some((value) => numericRival({ quote: hay, value, claimText, anchors }));
    return rival ? { ok: true } : { ok: false, reason: "scope_unknown" };
  }
  let derived = null;
  let unitNote = null;
  const uncovered = [];
  let mismatch = false;
  for (const target of targets) {
    if (target.relation === "point" && RATIO_UNITS.has(target.unit)) {
      const computed = derivedRatio([hay, ...materials], target, claim, keys);
      if (computed?.note) { derived = computed; continue; }
      if (computed?.conflict) return { ok: false, reason: "ratio_mismatch" };
    }
    let candidates = matchingFacts(target, quoted, anchors);
    // 比较差可由同一来源的完整短语补足，主体数值及其他独立指标始终要求直接引文。
    if (!candidates.length && target.direction && targets.length > 1 && evidence) {
      const pool = normaliseText(evidence);
      candidates = matchingFacts(target, claimQuantities(pool).map((item) => measuredFact(pool, item)), anchors);
    }
    const matching = candidates.filter((item) => factRelation(item, target) === "supports");
    if (!matching.length || candidates.some((item) => factRelation(item, target) === "conflicts")) {
      if (!candidates.length && quoted.some((q) => q.unit === target.unit && q.metric && target.metric && q.metric !== target.metric)) mismatch = true;
      if (candidates.length && !target.direction) return { ok: false, reason: "scope_unknown" };
      uncovered.push(target.raw);
      continue;
    }
    const named = matching.find((item) => item.displayed !== target.unit && !sameCurrency(item, target));
    if (named && !matching.some((item) => item.displayed === target.displayed)) {
      if (target.displayed !== target.unit) unitNote = "字幕单位为" + target.displayed + "，来源统计单位为" + named.displayed + "，请对照原音";
      else if (/人数/.test(claim) && named.displayed === target.unit + "对") unitNote ??= "来源统计单位为" + named.displayed;
    }
  }
  if (uncovered.length && (uncovered.length === targets.length || stance !== "support" || mismatch || uncovered.length > 1)) {
    return { ok: false, reason: mismatch ? "metric_mismatch" : "scope_unknown" };
  }
  return { ok: true, ...(ratio ? { ratioEquivalent: true } : {}), ...(derived ? { derived } : {}), ...(uncovered.length ? { uncovered } : {}), ...(unitNote ? { unitNote } : {}) };
}

// ---- 时点与状态：报道当时的进行态 vs 后来完成的结果，不是同一件事 ----
const STATE_FUTURE = /将会|将要|将成为|将使|即将|预计|有望|计划于|拟于/;
const STATE_ONGOING = /正在|在[\u3400-\u9fff]{0,10}途中|尚未|还未/;
const STATE_DONE = /已成功|已经|已完成|已实现|成功|完成|实现|着陆|圆满|取得|正式实施|落地/;

export function temporalState(value) {
  const text = normaliseText(value);
  if (!text) return null;
  if (STATE_FUTURE.test(text)) return "future";
  if (STATE_ONGOING.test(text)) return "ongoing";
  if (STATE_DONE.test(text)) return "done";
  return null;
}

// 断言讲的是"还没发生/正在进行"，来源讲的是"已经完成" → 来源只覆盖后来的结果。
export function stateIncompatible(claimState, sourceState) {
  if (!claimState || claimState === "done") return false;
  return sourceState === "done";
}

// 排他性/首次类说法（未被触及、首次、唯一、第一个…）是断言自己加的限定：
// 材料里没有同类说法时，只能证明"地点/对象对得上"，不能证明这条限定（11/21 审核：嫦娥「未被触及」被算成整句支持）。
export const EXCLUSIVE_MARK = /未被|从未|尚无|首次|第一次|第一个|唯一|首个|前所未有|世界首/;

// 排他性说法必须在**引文**里、而且落在提到该对象的同一分句：只介绍"首次展示国旗"的标题
// 不能给"这个区域未被触及"作保（11/21 复核 P2）。
export function exclusiveClaimUnbacked(claimText, quoteText, options = {}) {
  const claim = normaliseText(claimText);
  if (!EXCLUSIVE_MARK.test(claim)) return false;
  const hay = normaliseText(quoteText);
  if (!hay) return true;
  const targets = [options.subject, ...(Array.isArray(options.anchors) ? options.anchors : [])]
    .map((value) => normaliseText(value)).filter(Boolean);
  if (!targets.length) return !EXCLUSIVE_MARK.test(hay);
  const pattern = new RegExp(EXCLUSIVE_MARK.source, "g");
  for (const match of hay.matchAll(pattern)) {
    const clause = clauseOf(hay, match.index);
    if (targets.some((target) => clause.includes(target))) return false;
  }
  return true;
}

// 疑似转写差异：长度相同、只差一个汉字的数量短语（「一车一电」与「一车一池」）。
// 「42多万条」与「42余万条」是同义修饰，不算转写差异：先剥掉多/余再比。
const stripQuantityModifier = (value) => value.replace(/[多余]/g, "");
function transcriptionNear(text, token) {
  const hay = normaliseText(text);
  const needle = normaliseText(token);
  if (!/[\u3400-\u9fff]/.test(needle) || needle.length < 3) return null;
  // 年份后的普通文字不是日期或报告版本的替代词，例如「2024年世」。
  if (/^(?:19|20)\d{2}\s*年/.test(needle)) return null;
  if (stripQuantityModifier(hay).includes(stripQuantityModifier(needle))) return null;
  for (let i = 0; i + needle.length <= hay.length; i += 1) {
    const window = hay.slice(i, i + needle.length);
    if (window === needle) continue;
    let diff = 0;
    let cjkPair = true;
    for (let j = 0; j < needle.length; j += 1) {
      if (window[j] === needle[j]) continue;
      diff += 1;
      // 只有"两个汉字写法不同"才像转写差异；数字/单位不同是另一个值，不能提示成听错。
      if (!/[\u3400-\u9fff]/.test(window[j]) || !/[\u3400-\u9fff]/.test(needle[j])) cjkPair = false;
    }
    if (diff === 1 && cjkPair) return window;
  }
  return null;
}

// 一个限定项是不是"具体断言内容"：含数字或中文数量。具体项缺席要挡住支持；单位类缺席只记 unknown。
export function isValueLike(token) {
  const text = normaliseText(token);
  if (!text) return false;
  if (/^[a-zA-Z%‰]+$/.test(text)) return false;
  return /[\d零〇一二两三四五六七八九十百千]/.test(text);
}

const FULL_DATE_IN_TEXT = /(?:19|20)\d{2}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*[日号]/g;
const ISO_DATE_IN_TEXT = /(?<!\d)(?:19|20)\d{2}[-/.]\d{1,2}[-/.]\d{1,2}(?!\d)/g;
// 来源上下文里的完整日历日期是发布日/事件日，不能单独充当报告期年份锚点。
function contextReportYearHay(contextHay) {
  return contextHay.replace(FULL_DATE_IN_TEXT, " ").replace(ISO_DATE_IN_TEXT, " ");
}

export function scopeReport(text, raw, options = {}) {
  const hay = normaliseText(text);
  const contextHay = normaliseText(options.context ?? "");
  // 年份可以来自来源自己的标题（"2024年出生人口数据公布"），地域则按分句/引文优先。
  const yearHay = normaliseText([hay, contextHay].filter(Boolean).join(" "));
  const components = { region: [], year: [], unit: [], value: [], condition: [] };
  const years = yearsIn(yearHay);
  const quoteYears = yearsIn(hay);
  const contextYearHay = contextReportYearHay(contextHay);
  const resolvedYears = options?.resolvedYears ?? null;
  // 断言里的比较基期年份（「比 2022 年增加 52 万」）不是被比较数值的报告期。
  const baseYears = new Set();
  const claimHay = typeof options?.claimText === "string" ? normaliseYears(options.claimText) : "";
  if (claimHay) {
    for (const entry of [...growthComparisons(claimHay), ...absoluteGrowthComparisons(claimHay)]) {
      if (entry.baseYear) baseYears.add(String(entry.baseYear));
    }
  }
  for (const anchor of scopeAnchors(raw)) {
    const effective = effectiveAnchorQuote(anchor, resolvedYears);
    const isYear = isResolvedYearAnchor(anchor, resolvedYears);
    const bucket = isYear ? "year" : (isValueLike(anchor.quote) ? "value" : "unit");
    const targetYears = anchorYearsIn(effective);
    const quoteHasOtherYear = quoteYears.size > 0 && [...quoteYears].some((year) => !targetYears.has(year));
    // 报告期年份在来源标题/正文显式出现、且引文本身没有绑定另一年份时视为命中；
    // 发布日期（完整年月日）已从上下文副本剔除，不参与年份锚点匹配。
    const inContext = isYear && contextYearHay && !quoteHasOtherYear && scopeMention(contextYearHay, effective);
    if (scopeMention(hay, effective) || scopeMetricCountMatched(yearHay, effective) || inContext) components[bucket].push({ quote: anchor.quote, state: "matched" });
    else if (isYear && targetYears.size && baseYears.size && [...targetYears].some((year) => baseYears.has(year))) {
      components.year.push({ quote: anchor.quote, state: "unknown" });
    } else if (isYear && targetYears.size && years.size && [...years].some((year) => !targetYears.has(year))) {
      components.year.push({ quote: anchor.quote, state: "mismatched" });
    } else {
      // 年份锚点不做单字近音模糊匹配，避免把 "24年" 误匹配成 "24小"、"24频"。
      const near = isYear ? null : transcriptionNear(hay, anchor.quote);
      components[bucket].push({ quote: anchor.quote, state: near ? "suspected_transcription" : "unknown", ...(near ? { near } : {}) });
    }
  }
  for (const anchor of identityAnchors(raw)) {
    const split = splitRegion(anchor.quote);
    if (!split.region) continue;
    const resolved = resolveRegion(split.region, hay, options.context ?? "", options.subject ?? "");
    components.region.push({ quote: split.region, ...resolved });
  }
  const matched = [];
  const mismatched = [];
  const unknown = [];
  for (const list of Object.values(components)) {
    for (const item of list) {
      const label = item.near && item.state === "suspected_transcription" ? item.near : item.quote;
      if (item.state === "matched") matched.push(item.quote);
      else if (item.state === "mismatched") mismatched.push(label);
      else unknown.push(label);
    }
  }
  const detail = Object.fromEntries(Object.entries(components).filter(([, list]) => list.length));
  return { matched, mismatched, unknown, ...(Object.keys(detail).length ? { components: detail } : {}) };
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
    const { rest } = splitRegion(anchor.quote);
    if (!rest || sameClaimSubject(rest, subject)) continue;
    // 与 subject 同一对象（含中文数字、政策限定名、不引入新身份）的锚点不是"竞争对象"：
    // 「Python」出现在讲 f-string 的句子里，不代表这句话讲的是 Python 的别的参数。
    if (specifierSubject(subject, rest) || !extraIdentity(subject, rest)) continue;
    const names = new Set([rest, normaliseNumerals(rest)]);
    for (const name of names) for (const mention of findMentions(hay, name)) push(mention, name);
  }
  return out.sort((a, b) => a.index - b.index);
}

// ---- 分句绑定（PLAN-EVAL-V1-2026-11-25 §18/§19）：事件日期、增长比较、分组披露 ----
// 只对这三类断言加检查：把限定绑到**同一个分句**里的动作、报告期和组。
// 标题只用于消解对象，不能把某分句的动作、年份或数值转给另一分句。中文数字只按日期/年份位置转换。
const CJK_DATE_RUN = /([零〇一二两三四五六七八九十]{1,4})(?=(?:年|月|日|号))/g;
const FULL_DATE = /((?:19|20)\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/g;
const YEAR_LITERAL = "(?:(?:19|20)\\d{2}|[零〇一二三四五六七八九]{4})";
// 材料给出当地/北京时间/UTC 等时区依据时，同一事件跨 ±1 天不是矛盾（计划 §11）。
const TIMEZONE_BASIS = /当地时间|北京时间|UTC|格林尼治|协调世界时|GMT|东部时间|中部时间|太平洋时间|时区/;

// 只做长度不变的转换，保证下标仍能对回原文（"二十三日"这类三字写法不转换，宁可漏也不移位）。
function dateHaystack(value) {
  return normaliseText(value).replace(CJK_DATE_RUN, (match, run) => {
    const arabic = cjkRunToArabic(run);
    return arabic.length === run.length ? arabic : match;
  });
}

const BARE_DATE = /(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/g;
const YEAR_WITH_ERA = /((?:19|20)\d{2})\s*年/g;

// 省略年份的「7月20日」：先看同一分句里前面写过的年份，再看整段是否只有一个年份。
// 只用引文自己的字，不用标题或发布网页日期。
function yearFor(hay, index) {
  const clause = clauseBounds(hay, index);
  const before = [...hay.slice(clause.start, index).matchAll(YEAR_WITH_ERA)];
  if (before.length) return Number(before[before.length - 1][1]);
  const sentence = [...hay.slice(clause.start, clause.end).matchAll(YEAR_WITH_ERA)];
  if (sentence.length === 1) return Number(sentence[0][1]);
  const unique = new Set([...hay.matchAll(YEAR_WITH_ERA)].map((match) => match[1]));
  return unique.size === 1 ? Number([...unique][0]) : null;
}

function dateInstances(hay) {
  const out = [];
  const covered = [];
  for (const match of hay.matchAll(FULL_DATE)) {
    covered.push([match.index, match.index + match[0].length]);
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) continue;
    out.push({ index: match.index, year, month, day });
  }
  for (const match of hay.matchAll(BARE_DATE)) {
    if (covered.some(([start, end]) => match.index >= start && match.index < end)) continue;
    const year = yearFor(hay, match.index);
    const month = Number(match[1]);
    const day = Number(match[2]);
    if (!year || month < 1 || month > 12 || day < 1 || day > 31) continue;
    out.push({ index: match.index, year, month, day });
  }
  return out.sort((a, b) => a.index - b.index);
}

const sameDate = (a, b) => a.year === b.year && a.month === b.month && a.day === b.day;
function dayGap(a, b) {
  const utc = (value) => Date.UTC(value.year, value.month - 1, value.day);
  return Math.abs(utc(a) - utc(b)) / 86400000;
}

// 事件动作词族：同一族才算同一件事。「登月舱」是对象，不是「登月」这个动作。
const EVENT_ACTIONS = Object.freeze([
  ["landing", /登月|着陆|降落|踏上|登陆月球|落地/g],
  ["launch", /升空|发射|起飞|腾空/g],
  ["orbit", /进入地球轨道|进入轨道|入轨|环绕地球/g],
  ["return", /溅落|返回地球|返航/g],
]);
const ACTION_NOUN = /[舱器船号]/;

function eventActions(hay) {
  const out = [];
  for (const [family, pattern] of EVENT_ACTIONS) {
    for (const match of hay.matchAll(pattern)) {
      if (ACTION_NOUN.test(hay.slice(match.index + match[0].length, match.index + match[0].length + 1))) continue;
      out.push({ index: match.index, family });
    }
  }
  return out;
}

function actionsInClauseOf(hay, actions, index) {
  const start = clauseBounds(hay, index).start;
  return actions.filter((action) => clauseBounds(hay, action.index).start === start);
}

// 事件日期：断言讲「某件事发生在某天」，引文要把**同一动作族**绑到**同一天**。
//   同日升空 ≠ 同日登月：把这一天绑给别的动作，支持与反驳都不采信。
//   同一动作绑到另一天：不能支持这句的日期；给出时区依据的 ±1 天也不能反驳。
function eventDateGap(claimHay, quoteHay, stance) {
  const claimActions = eventActions(claimHay);
  const asserted = dateInstances(claimHay).find((date) => actionsInClauseOf(claimHay, claimActions, date.index).length);
  if (!asserted) return null;
  const family = actionsInClauseOf(claimHay, claimActions, asserted.index)[0].family;
  const quoteActions = eventActions(quoteHay);
  if (!quoteActions.length) return null; // 引文没有事件动作，这条规则不判
  const dates = dateInstances(quoteHay);
  const familiesOn = (date) => actionsInClauseOf(quoteHay, quoteActions, date.index).map((action) => action.family);
  const sameDayFamily = dates.filter((date) => sameDate(date, asserted) && familiesOn(date).includes(family));
  const sameDayOther = dates.filter((date) => sameDate(date, asserted) && familiesOn(date).some((other) => other !== family));
  const otherDayFamily = dates.filter((date) => !sameDate(date, asserted) && familiesOn(date).includes(family));
  if (stance === "contradict") {
    if (!otherDayFamily.length) return "event_date_mismatch";
    const near = otherDayFamily.every((date) => dayGap(date, asserted) <= 1);
    return near && TIMEZONE_BASIS.test(quoteHay) ? "event_date_mismatch" : null;
  }
  if (sameDayFamily.length) return null;
  return sameDayOther.length || otherDayFamily.length ? "event_date_mismatch" : null;
}

// 增长比较：断言里的「比<年份>增长 X%」要落到**同一比较基期**上。
// 「比上年」的基期由同一句的报告期推出（2024年全年 → 2023）；发布网页日期与标题不充当报告期。
const GROWTH_VERB = "增长|上升|提高|增加|上涨|扩大|下降|减少|下跌|降低";
const GROWTH_VALUE = "(?:[0-9.]+\\s*[%％]|百分之[零〇一二三四五六七八九十百点]{1,8}|(?:[0-9.]+|[零〇一二三四五六七八九十百点]{1,8})\\s*个百分点)";
const GROWTH_COMPARISON = new RegExp("(?:比|较|与|和)\\s*(?:(上年|去年|上一年|前一年|上年同期|去年同期)|(" +
  YEAR_LITERAL + "))\\s*年?\\s*(?:相比|同期)?(?:以来)?[^，,。；;！？\\n]{0,8}?(?:" + GROWTH_VERB + ")(?:了|约)?\\s*" + GROWTH_VALUE, "g");
// 只写了增速、没写比较基期的材料（「增长5.0%」）：不能证明这句指定的基期。
const BARE_GROWTH = new RegExp("(?:" + GROWTH_VERB + ")(?:了|约)?\\s*" + GROWTH_VALUE);
const REPORT_YEAR = /((?:19|20)\d{2})\s*年/g;
// 绝对量同比基期：「比 2022 年增加 52 万」中的 2022 是基期，不是被比较数值的报告期。
const GROWTH_ABS_VALUE = "(?:\\d+(?:\\.\\d+)?|[零〇一二两三四五六七八九十百千万亿点]+)\\s*(?:(?:万亿|亿|万)\\s*(?:人|元|欧元|美元|吨|件|户|家|台|辆|亩|公里|米)?|(?:人|名|位|元|欧元|美元|吨|件|户|家|台|辆|亩|公里|米))(?!\\s*个?百分点|[%％‰])";
const GROWTH_ABS_COMPARISON = new RegExp("(?:比|较|与|和)\\s*(?:(上年|去年|上一年|前一年|上年同期|去年同期)|(" +
  YEAR_LITERAL + "))\\s*年?\\s*(?:相比|同期)?(?:以来)?[^，,。；;！？\\n]{0,8}?(?:" + GROWTH_VERB + ")(?:了|约)?\\s*" + GROWTH_ABS_VALUE, "g");

function growthComparisons(hay) {
  return [...hay.matchAll(GROWTH_COMPARISON)].map((match) => ({
    index: match.index,
    raw: match[0],
    relative: Boolean(match[1]),
    baseYear: match[2] ? Number(cjkRunToArabic(match[2])) : null,
  }));
}

function absoluteGrowthComparisons(hay) {
  return [...hay.matchAll(GROWTH_ABS_COMPARISON)].map((match) => ({
    index: match.index,
    raw: match[0],
    relative: Boolean(match[1]),
    baseYear: match[2] ? Number(cjkRunToArabic(match[2])) : null,
  }));
}

// 断言中显式写出的比较基期年份（「比 2022 年增加 52 万」「比 2023 年增长 5%」）。
export function comparisonBaseYears(text) {
  const hay = normaliseYears(text);
  return [...new Set([...growthComparisons(hay), ...absoluteGrowthComparisons(hay)]
    .map((entry) => entry.baseYear)
    .filter((year) => Number.isInteger(year))
    .map(String))];
}

function reportYearOf(hay, index) {
  const years = [...hay.slice(clauseBounds(hay, index).start, index).matchAll(REPORT_YEAR)];
  return years.length ? Number(years[years.length - 1][1]) : null;
}

// 比较基期可由同一引文中的报告期与“比上年”确定，不能再要求字面出现该年份。
export function reportYears(text, quote) {
  const hay = normaliseYears(text);
  const bases = quote ? comparisonBases(dateHaystack(quote)) : [];
  const comparisons = bases.length ? growthComparisons(hay).filter((entry) => bases.includes(entry.baseYear)) : [];
  // 绝对量增减句的基期年份（「比 2022 年增加 52 万」）不属于整句必需的报告期。
  const absolute = absoluteGrowthComparisons(hay);
  return [...hay.matchAll(/(?<!\d)(?:19|20)\d{2}(?=\s*年)/g)]
    .filter((match) => !comparisons.some((entry) => entry.baseYear === Number(match[0]) &&
      entry.index <= match.index && match.index < entry.index + entry.raw.length))
    .filter((match) => !absolute.some((entry) => entry.baseYear === Number(match[0]) &&
      entry.index <= match.index && match.index < entry.index + entry.raw.length))
    .map((match) => match[0]);
}

function comparisonBases(hay, comparisons = growthComparisons(hay)) {
  return comparisons.map((entry) => {
    if (entry.baseYear) return entry.baseYear;
    if (!entry.relative) return null;
    const report = reportYearOf(hay, entry.index);
    return report ? report - 1 : null;
  }).filter((year) => Number.isInteger(year));
}

function growthBaseGap(claimHay, claimRaw, quoteHay) {
  const claimed = growthComparisons(claimHay).find((entry) => entry.baseYear);
  if (!claimed) return null;
  const quoted = growthComparisons(quoteHay);
  if (!quoted.length) return BARE_GROWTH.test(quoteHay)
    ? { raw: claimRaw.slice(claimed.index, claimed.index + claimed.raw.length), quoteBase: null }
    : null;
  const bases = comparisonBases(quoteHay, quoted);
  if (bases.some((year) => year === claimed.baseYear)) return null;
  // 留痕用原句原文（中文数字不改成阿拉伯数字）。
  return { raw: claimRaw.slice(claimed.index, claimed.index + claimed.raw.length), quoteBase: bases.length ? bases[0] : null };
}

// 分组披露：断言讲「只给了合计、没有按组拆开」，只有**逐组各自带数值**的材料能判。
// 罗列组名却只给一个合计值（跨组汇总）既不能反驳这句，也不能证明公报从未分列。
const GROUP_DISCLOSURE_CLAIM = /(?:没有|未|没)(?:有)?(?:按|分)[\u3400-\u9fff]{1,10}(?:拆开|分开|分列|拆分|细分|列出|给出|公布|统计)|(?:只|仅)(?:给|列|提供|公布|披露)(?:了)?[\u3400-\u9fff]{0,10}?(?:合计|总数)/;
const BREAKDOWN_ABSENT = /(?:未|没有|没|无法)[\u3400-\u9fff]{0,6}(?:分列|分项|细分)|(?:仅|只)[\u3400-\u9fff]{0,8}(?:合计|总数|总量)/;
const ENUMERATION = /[^，,。；;！？\n、]{1,24}(?:、[^，,。；;！？\n、]{1,24})+/g;
const hasDigits = (value) => /[\d０-９]/.test(value);

function groupMaterial(quoteHay) {
  if (BREAKDOWN_ABSENT.test(quoteHay)) return "absent";
  for (const match of quoteHay.matchAll(ENUMERATION)) {
    if (match[0].split("、").filter(hasDigits).length >= 2) return "per_group";
  }
  for (const match of quoteHay.matchAll(ENUMERATION)) {
    const items = match[0].split("、");
    if (items.length < 2 || items.some(hasDigits)) continue;
    const tail = quoteHay.slice(match.index + match[0].length, clauseBounds(quoteHay, match.index).end);
    if ([...quantityMatches(tail)].length === 1) return "shared";
  }
  return "none";
}

function groupDisclosureGap(claimHay, quoteHay) {
  if (!GROUP_DISCLOSURE_CLAIM.test(claimHay)) return null;
  const material = groupMaterial(quoteHay);
  if (material === "per_group" || material === "absent") return null;
  return material === "shared" ? "cross_group_aggregate" : "clause_uncovered";
}

// 三类分句绑定的合计结果：reason 表示这条材料整条不计票；uncovered/gap 表示
// 支持只覆盖了部分子句（沿用 uncovered → partial_coverage 的计票口径）。
export function clauseGaps({ claimText = "", quote = "", stance = "support" } = {}) {
  const out = { reason: null, gap: null, uncovered: [] };
  const claimHay = dateHaystack(claimText);
  const quoteHay = dateHaystack(quote);
  if (!claimHay || !quoteHay) return out;
  const event = eventDateGap(claimHay, quoteHay, stance);
  if (event) return { ...out, reason: event };
  const growth = growthBaseGap(claimHay, normaliseText(claimText), quoteHay);
  if (growth) {
    if (stance === "contradict") return { ...out, reason: growth.quoteBase ? "base_period_mismatch" : "clause_uncovered" };
    out.uncovered.push(growth.raw);
    out.gap = growth.quoteBase ? "base_period" : "clause";
  }
  const group = groupDisclosureGap(claimHay, quoteHay);
  if (group) return { ...out, reason: group };
  return out;
}

// 预测/展望材料不得证实或反驳已发生事实（例如拿「预计将突破1750万辆」反驳实际销量）。
const FORECAST_MARK = /预计|预测|预期|有望|将会|将要|将突破|将达到|将达|将超过|将超|将增至|将增长|拟于|计划于/;
export function forecastOnlyQuote(claimText, quoteText) {
  const claim = normaliseText(claimText);
  if (!claim || FORECAST_MARK.test(claim)) return false;
  const hay = normaliseText(quoteText);
  if (!hay || !FORECAST_MARK.test(hay)) return false;
  const clauses = hay.split(CLAUSE_BREAK).map((part) => part.trim()).filter(Boolean);
  if (!clauses.length) return false;
  const numericClauses = clauses.filter((part) => /\d/.test(part));
  const targets = numericClauses.length ? numericClauses : clauses;
  return targets.every((part) => FORECAST_MARK.test(part));
}

// ---- 多角色事件锚定与处置结果覆盖守卫 ----
// 社会新闻/公共事件常包含多个角色（载体/编号、当事人、处置方），引文主语可能是当事人（「砸窗男子」），
// 而锚点是事件载体（「K1373次列车」）。放行必须同时满足：非硬件规格、主体无新代码/后缀、
// 同篇来源锚定同一事件且无同类竞争编号冲突、以及剥离泛词后的事件实词不重叠共现 ≥ 2。
const EVENT_STOP_WORDS = Object.freeze([
  "此前", "日前", "近日", "当时", "事后", "随后", "目前", "已经", "今年", "去年", "当天", "一天", "一趟", "一起", "一次",
  "列车", "高铁", "动车", "车厢", "火车", "航班", "飞机", "客机", "乘客", "旅客", "男子", "女子", "人员", "群众", "网友",
  "官方", "警方", "铁路", "部门", "方面", "通报", "报道", "发布", "显示", "消息", "情况", "进行", "受到", "出现", "发生",
  "相关", "表示", "回应", "事件", "问题", "认为", "指出", "因为", "由于", "导致", "造成", "但是", "并且", "以及", "其中",
  "关于", "对于", "通过", "使用", "时间", "自己", "他们", "我们", "一个", "这个", "那个", "有关", "已经", "开始", "之后",
]);
const EVENT_SYNONYMS = Object.freeze([
  [/砸破车窗|砸碎车窗|打碎车窗|砸窗/g, "破窗"],
  [/透气/g, "通风"],
  [/应急锤|破窗锤/g, "安全锤"],
  [/行拘/g, "行政拘留"],
  [/刑拘/g, "刑事拘留"],
  [/解雇|解聘/g, "辞退"],
]);

function normaliseEventTerms(text, excludeTerms = []) {
  let out = normaliseText(text);
  for (const [pattern, replacement] of EVENT_SYNONYMS) out = out.replace(pattern, replacement);
  const excludes = [...new Set(excludeTerms.map((t) => normaliseText(t)).filter((t) => t.length >= 2))]
    .sort((a, b) => b.length - a.length);
  for (const term of excludes) out = out.split(term).join(" ");
  for (const stop of EVENT_STOP_WORDS) out = out.split(stop).join(" ");
  return out;
}

function eventBigramSet(text, excludeTerms = []) {
  const cleaned = normaliseEventTerms(text, excludeTerms);
  const set = new Set();
  for (const run of cleaned.match(/[\u4e00-\u9fff]{2,}/g) ?? []) {
    for (let i = 0; i + 1 < run.length; i += 1) set.add(run.slice(i, i + 2));
  }
  return set;
}

function countNonOverlappingEventHits(targetText, claimBigrams, excludeTerms = []) {
  if (!claimBigrams.size) return 0;
  const cleaned = normaliseEventTerms(targetText, excludeTerms);
  const matched = new Set();
  for (const run of cleaned.match(/[\u4e00-\u9fff]{2,}/g) ?? []) {
    for (let i = 0; i + 1 < run.length; ) {
      const gram = run.slice(i, i + 2);
      if (claimBigrams.has(gram)) {
        matched.add(gram);
        i += 2;
      } else {
        i += 1;
      }
    }
  }
  return matched.size;
}

function isCompetingIdentifier(claimId, quoteId) {
  if (claimId.code === quoteId.code) return false;
  if (claimId.kind !== quoteId.kind) return false;
  if (claimId.kind === "case_no") return true;
  if (claimId.kind === "ordinal" || claimId.kind === "designator") {
    return Boolean(claimId.tag) && claimId.tag === quoteId.tag;
  }
  if (claimId.kind === "alnum") {
    if (claimId.tag && quoteId.tag && claimId.tag === quoteId.tag) return true;
    if (claimId.prefix && quoteId.prefix && claimId.prefix === quoteId.prefix) return true;
    // 同为单字母+数字交通车次/线号形态（如 K1373 vs Z123）或两字代码+3-4位航班形态
    const singleLetterNum = /^[a-z]\d{1,5}$/;
    const carrierFlight = /^(?:[a-z]{2}|\d[a-z]|[a-z]\d)\d{3,4}$/;
    if (singleLetterNum.test(claimId.code) && singleLetterNum.test(quoteId.code)) return true;
    if (carrierFlight.test(claimId.code) && carrierFlight.test(quoteId.code)) return true;
  }
  return false;
}

function identifierMentionedIn(pool, token) {
  if (!pool || !token) return false;
  if (token.kind === "alnum") {
    return hasMention(pool, token.code) || hasMention(pool, token.raw);
  }
  return hasMention(pool, token.raw) || hasMention(normaliseNumerals(pool), normaliseNumerals(token.raw));
}

function eventAnchoredMatch({ claimText, quoteText, subjectText, identity, title = "", evidence = "", materials = [] }) {
  const claim = normaliseText(claimText);
  if (claim.length < 8) return false;
  // 1) 前置门槛：含硬件规格单位绝不进事件分支；引文主语不得引入拉丁/数字代码或型号后缀
  for (const unit of specUnitsOf(claim)) {
    if (HARDWARE_SPEC_UNITS.has(unit)) return false;
  }
  if (!subjectText || /[A-Za-z0-9]/.test(subjectText) || SUFFIX_RE.test(subjectText) || /[\u3400-\u9fff]版$/.test(subjectText)) {
    return false;
  }
  // 引文必须包含该当事人/处置方主语（保证主语可定位在引文内）
  if (!findMentions(quoteText, subjectText).length) return false;

  // 2) 硬条件 A：事件强锚点在同篇来源中唯一命中，且引文无同类竞争编号冲突
  const sourcePool = normaliseText([title, evidence, ...(Array.isArray(materials) ? materials : [])].filter(Boolean).join(" "));
  if (!sourcePool) return false;
  const claimIds = extractIdentifierTokens(claim);
  const identityIds = identity.flatMap((anchor) => extractIdentifierTokens(anchor));
  const coreIds = identityIds.length ? identityIds : claimIds;
  if (coreIds.length) {
    if (!coreIds.some((tok) => identifierMentionedIn(sourcePool, tok))) return false;
    const quoteIds = extractIdentifierTokens(quoteText);
    const quoteHasTarget = coreIds.some((tok) => identifierMentionedIn(quoteText, tok));
    if (!quoteHasTarget && quoteIds.some((qid) => coreIds.some((cid) => isCompetingIdentifier(cid, qid)))) {
      return false;
    }
  } else {
    if (!identity.some((anchor) => hasMention(sourcePool, anchor))) return false;
  }

  // 3) 硬条件 B：剥离锚点与泛化词后的事件实词不重叠共现佐证（防同车次无关新闻）
  const excludeTerms = [...identity, ...claimIds.map((t) => t.raw), ...claimIds.map((t) => t.code)];
  const claimBigrams = eventBigramSet(claim, excludeTerms);
  if (!claimBigrams.size) return false;
  const quoteHits = countNonOverlappingEventHits(quoteText, claimBigrams, excludeTerms);
  if (quoteHits < 1) return false;
  const combinedHits = countNonOverlappingEventHits(quoteText + " " + normaliseText(title), claimBigrams, excludeTerms);
  return combinedHits >= 2;
}

// 事件处置/处罚/定性结果覆盖守卫：断言主张具体处置结果而支持引文未覆盖对应结果时，记 partial（不给整句支持票）。
const EVENT_OUTCOME_GROUPS = Object.freeze([
  { claim: /批评教育|训诫|约谈|诫勉|警告处分/, evidence: /批评教育|教育批评|训诫|约谈|诫勉|警告/ },
  { claim: /行政拘留|刑事拘留|司法拘留|被拘留|行拘|刑拘|批捕|逮捕|刑事强制措施/, evidence: /拘留|行拘|刑拘|批捕|逮捕|强制措施/ },
  { claim: /罚款|罚金|处罚款|没收违法所得/, evidence: /罚款|罚金|处罚|没收/ },
  { claim: /被辞退|被开除|解雇|开除公职|开除党籍|撤职|免职|停职/, evidence: /辞退|开除|解雇|解聘|撤职|免职|停职/ },
  { claim: /立案调查|立案侦查|介入调查|移送司法|移送检察/, evidence: /立案|调查|侦查|移送|介入/ },
  { claim: /被判处|判刑|有期徒刑|无期徒刑|死刑|缓刑/, evidence: /判处|判刑|徒刑|死刑|缓刑|宣判/ },
  { claim: /赔礼道歉|公开道歉|书面道歉|赔偿损失/, evidence: /道歉|致歉|赔偿|补偿/ },
  { claim: /系谣言|属谣言|为不实信息|不实传言/, evidence: /谣言|不实|造谣|辟谣/ },
]);
const NEGATED_OUTCOME_BEFORE = /(?:未予|未对其|并未|没有|未受到|未被|不予|免予|无须|无需)[\u4e00-\u9fff]{0,4}\s*$/;

export function eventOutcomeUnbacked(claimText, quoteText) {
  const claim = normaliseText(claimText);
  const quote = normaliseText(quoteText);
  if (!claim || !quote) return false;
  for (const group of EVENT_OUTCOME_GROUPS) {
    const claimHit = claim.match(group.claim);
    if (!claimHit) continue;
    // 若断言本身说的是「未被拘留/未予罚款」，不套用肯定处置结果守卫
    const beforeClaim = claim.slice(Math.max(0, claimHit.index - 10), claimHit.index);
    if (NEGATED_OUTCOME_BEFORE.test(beforeClaim)) continue;
    const evPattern = new RegExp(group.evidence.source, "g");
    const matches = [...quote.matchAll(evPattern)];
    if (!matches.length) return true;
    const positiveHit = matches.some((m) => !NEGATED_OUTCOME_BEFORE.test(quote.slice(Math.max(0, m.index - 10), m.index)));
    if (!positiveHit) return true;
  }
  return false;
}

// ---- 复合断言拆分与逐事实/因果证据覆盖校验（2026-12-16e）----
// 绝不拆分含内部因果、转折、条件、否定、比较、总量合计或单一事件日期的句子。
const COMPOUND_DISCOURSE_LEAD = /^(?:所以说?|因此|于是|然后|接着|其实吧?|那么|就是说?|也就是说|你看|你想|总之呢?|反正|另外|此外|换句话说)(?:[，,、\s]+|(?=[\u3400-\u9fff\dA-Za-z]))/u;
const NON_SPLITTABLE_INTERNAL = /(?:并非|不是|没有|未曾|否认|传言|据称|如果|假如|只要|除非|虽然|尽管|即使|但是|但|却|然而|而是|因为|由于|导致|引发|造成|致使|因此|从而|否则|相比|相较|之间|合计|总计|累计|共计|一共|占了?|相当于|[?？])/u;
const NON_SPLITTABLE_RANGE = /(?:从|自)[^，,；;。]{1,16}(?:到|至|提升到|提高到|降到|降至|升至|跌到|涨到)/u;
const DEPENDENT_CLAUSE_START = /^(?:就|结果|随后|后来|从而|占|相当于|也就是|也就是说|并且|而且|而|让|使|当时|那时|此后|此前|如今|现在|目前|面对|随着|在这|在那)/u;
const CLAUSE_PREDICATE_RE = /(?:(?:把|将)[^，,；;。]{1,20}(?:踢出|剔除|排除|列入|移出|纳入|提升|提高|下调|上调|降到|降至|升至|改为|变成|冻结|没收|关闭|取消|撤销|禁止|限制|封锁|驱逐)|(?:实施|冻结|剔除|踢出|排除|制裁|禁止|限制|暂停|停止|取消|撤销|关闭|开放|开启|启动|签署|签订|发布|公布|通过|批准|推出|收购|并购|合并|裁员|停产|停运|封锁|驱逐|断交|撤军|反攻|发动|发起|加息|降息|缩表|加征|征收|提高|下调|上调|资助|援助|拨款|提供|捐赠|交付|建成|投产|开业|上市|成立|获批|举办|达成|突破|超过|达到|萎缩|增长|下降|下跌|上涨|暴跌|暴涨|攀升|回落))/u;
const PURE_TIME_CLAUSE = /^(?:在|于)?(?:(?:19|20)?\d{2}|[零〇一二三四五六七八九]{4})年?(?:(?:\d{1,2}|[一二三四五六七八九十]{1,3})月)?(?:(?:\d{1,2}|[一二三四五六七八九十]{1,3})[日号])?(?:初|底|中|前后|左右)?$/u;

export function isIndependentFactClause(raw) {
  const clause = normaliseText(raw).replace(/^[，,；;。！!\s]+|[，,；;。！!\s]+$/gu, "");
  if ([...clause].length < 6) return false;
  if (PURE_TIME_CLAUSE.test(clause) || DEPENDENT_CLAUSE_START.test(clause)) return false;
  const pred = CLAUSE_PREDICATE_RE.exec(clause);
  if (!pred) return false;
  const rest = clause.replace(pred[0], "").replace(/[了着过地得的个位项件把将被对向给从在于]/gu, "").trim();
  return rest.length >= 2 || claimValues(clause).length > 0 || /[A-Za-z]{2,}|[\u3400-\u9fff]{3,}/.test(pred[0]);
}

export function splitCompoundClauses(rawText) {
  if (typeof rawText !== "string") return [];
  const text = normaliseText(rawText).replace(/[。！!\s]+$/u, "").trim();
  if ([...text].length < 14) return [];
  if (eventFact(text)) return [];
  const body = text.replace(COMPOUND_DISCOURSE_LEAD, "").trim();
  if (NON_SPLITTABLE_INTERNAL.test(body) || NON_SPLITTABLE_RANGE.test(body)) return [];
  const parts = text
    .split(/[，,；;。]+|(?<=[\u3400-\u9fff\d%％])\s+(?=[\u3400-\u9fff])/u)
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length < 2 || parts.length > 4) return [];
  if (!parts.every(isIndependentFactClause)) return [];
  return parts;
}

// 仅用于覆盖度核对的有限跨语种/标准同义词簇，不用于反推主体。
const COVERAGE_CONCEPT_CLUSTERS = Object.freeze([
  ["斯威夫特系统", "斯威夫特", "SWIFT", "环球银行间金融通信协会"],
  ["金融", "银行", "financial", "banking"],
  ["贸易", "进出口", "trade", "export", "import"],
  ["制裁", "限制措施", "sanction", "sanctions"],
  ["冻结", "查封", "没收", "限制", "freeze", "frozen", "immobilize", "immobilized"],
  ["外汇储备", "国际储备", "海外资产", "央行资产", "央行储备", "foreign exchange reserves", "forex reserves", "central bank reserves", "central bank assets", "sovereign assets", "assets"],
  ["踢出", "剔除", "排除", "除名", "切断", "exclude", "excluded", "remove", "removed", "ban", "banned", "cut off"],
  ["能源", "石油", "天然气", "油气", "电力", "energy", "oil", "gas"],
  ["粮食", "食品", "粮价", "小麦", "谷物", "food", "grain", "grains", "wheat"],
  ["危机", "短缺", "断供", "饥荒", "crisis", "crises", "shortage", "shortages", "famine"],
  ["衰退", "萧条", "萎缩", "recession", "depression", "contraction"],
  ["通胀", "通货膨胀", "inflation"],
  ["供应链", "supply chain"],
  ["停产", "停摆", "停运", "halt", "halted", "suspend", "suspended"],
  ["破产", "倒闭", "bankruptcy", "bankrupt"],
]);

function conceptMentioned(quoteText, term) {
  const hay = normaliseText(quoteText);
  const needle = normaliseText(term);
  if (!hay || !needle) return false;
  if (hasMention(hay, needle) || hay.toLowerCase().includes(needle.toLowerCase())) return true;
  for (const cluster of COVERAGE_CONCEPT_CLUSTERS) {
    if (cluster.some((item) => item.toLowerCase() === needle.toLowerCase() || (needle.length >= 2 && needle.includes(item) && item.length >= 2))) {
      if (cluster.some((alt) => hasMention(hay, alt) || (/[\u3400-\u9fff]/.test(alt) && hay.includes(alt)))) return true;
    }
  }
  return false;
}

const CLAUSE_GENERIC_STOP = /^(?:西方|俄罗斯|俄国|乌克兰|美国|欧盟|中国|日本|韩国|英国|法国|德国|史无前例|大规模|全面|彻底|正式|直接|迅速|大幅|主要|严重|实施|进行|开展|展开|宣布|出现|陷入|系统|方面|措施|问题|情况|行动|国家|地区|世界|全球)$/;
const CONJOINED_MODIFIER_RE = /([\u4e00-\u9fff]{2,4})(?:和|与|及|、)([\u4e00-\u9fff]{2,4})([\u4e00-\u9fff]{2,4})/u;

function clauseCoveredByQuote(clause, quoteText) {
  const hay = normaliseText(quoteText);
  if (!hay) return false;
  // 1) 含明确音译/拉丁系统或机构专名（如斯威夫特/SWIFT）必须直接或等价命中。
  const strongSystems = clause.match(/斯威夫特(?:系统)?|[A-Za-z]{2,}(?:[-/][A-Za-z0-9]+)*/g) ?? [];
  if (strongSystems.length && !strongSystems.some((s) => conceptMentioned(hay, s))) return false;
  // 2) 含「A和B+中心名词」（如「金融和贸易制裁」）时，中心名词与两个并列修饰项均须有证据覆盖。
  const mod = CONJOINED_MODIFIER_RE.exec(clause);
  if (mod && !CLAUSE_GENERIC_STOP.test(mod[1]) && !CLAUSE_GENERIC_STOP.test(mod[2]) && !CLAUSE_GENERIC_STOP.test(mod[3])) {
    if (!conceptMentioned(hay, mod[3]) || !conceptMentioned(hay, mod[1]) || !conceptMentioned(hay, mod[2])) return false;
  }
  // 3) 含计量值时，要求数值或核心宾语/动作命中（数值自身还受 bindStatistic 严格校验）。
  const vals = claimValues(clause);
  if (vals.length) {
    const qtyHit = vals.some((v) => valueOccurrences(hay, v).length > 0 || hay.includes(v.number));
    const kw = extractLocatorKeywords(clause).filter((w) => w.length >= 2 && !CLAUSE_GENERIC_STOP.test(w));
    const kwHit = !kw.length || kw.some((w) => conceptMentioned(hay, w));
    return qtyHit && kwHit;
  }
  // 4) 一般事件子句：剥离国名和泛词后，提取核心实词，至少命中关键宾语/动作词。
  const keywords = extractLocatorKeywords(clause).filter((w) => w.length >= 2 && !CLAUSE_GENERIC_STOP.test(w));
  if (!keywords.length) return true;
  const hitCount = keywords.filter((w) => conceptMentioned(hay, w)).length;
  return hitCount >= 1;
}

// 复合断言单条引文覆盖检查：任一独立子句未被直接引文覆盖，均不得由该来源给整句背书。
export function compoundSubclauseGaps(claimText, quoteText) {
  const clauses = splitCompoundClauses(claimText);
  if (clauses.length < 2) return [];
  const hay = normaliseText(quoteText);
  if (!hay) return clauses;
  return clauses.filter((clause) => !clauseCoveredByQuote(clause, hay));
}

const CAUSAL_LINK_RE = /(?:直接|间接)?(?:导致|引发|造成|引起|促发|致使)(?:了)?/u;
const QUOTE_CAUSAL_LINK_RE = /(?:导致|引发|造成|引起|促发|致使|带来|冲击|推高|加剧|恶化|源于|由于|因为|受.{0,16}影响|\b(?:caus(?:ed|es|ing)|trigger(?:ed|s|ing)?|led to|lead(?:s|ing)? to|result(?:ed|s|ing)? in|drove|driven by|spark(?:ed|s)?|fuel(?:ed|s)?|due to|reflecting|impact(?:ed|s)?|shock(?:s|ed)?)\b)/iu;
const CONJOINED_EFFECT_RE = /([\u4e00-\u9fff]{2,6})(?:和|与|及|以及|、)([\u4e00-\u9fff]{2,6})/gu;
const STRONG_EFFECT_STATES = ["危机", "饥荒", "断供", "崩溃", "破产", "倒闭", "衰退", "萧条", "停摆"];
const EFFECT_NOISE = /^(?:全球|世界|全国|当年|今年|去年|严重|巨大|全面|直接|间接|持续|长期|短期|以上|以下|左右|前后|经济|社会|市场|行业|领域|方面|问题|情况|影响|变化|发生|出现|陷入|面临)$/;

function effectItemCovered(item, quoteText) {
  const hay = normaliseText(quoteText);
  if (conceptMentioned(hay, item)) return true;
  const state = STRONG_EFFECT_STATES.find((s) => item.endsWith(s) && item.length > s.length);
  if (state) {
    const domain = item.slice(0, -state.length);
    return conceptMentioned(hay, domain) && conceptMentioned(hay, state);
  }
  const parts = extractLocatorKeywords(item).filter((w) => w.length >= 2 && !EFFECT_NOISE.test(w));
  if (parts.length >= 2) return parts.every((w) => conceptMentioned(hay, w));
  return parts.length === 1 ? conceptMentioned(hay, parts[0]) : false;
}

// 因果与并列结果覆盖检查：例如主张「直接导致能源危机和粮食危机」，
// 仅陈述「大宗商品价格受冲击 / Commodity prices have risen」且未覆盖各并列领域或危机程度时，记未覆盖。
export function causalCoverageGaps(claimText, quoteText, claimKind = null) {
  const claim = normaliseText(claimText);
  const quote = normaliseText(quoteText);
  if (!claim || !quote) return [];
  const link = CAUSAL_LINK_RE.exec(claim);
  if (!link && claimKind !== "causal") return [];
  const effect = link ? claim.slice(link.index + link[0].length).trim() : claim;
  if (!effect) return [];
  const uncovered = [];
  let checkedConjoined = false;
  for (const match of effect.matchAll(CONJOINED_EFFECT_RE)) {
    const left = match[1].replace(/^(?:全球|世界|全国|陷入了?|引发了?|造成了?|出现了?|严重的?|巨大的?)/u, "");
    const right = match[2].replace(/^(?:全球|世界|全国|陷入了?|引发了?|造成了?|出现了?|严重的?|巨大的?)/u, "");
    if (left.length < 2 || right.length < 2 || EFFECT_NOISE.test(left) || EFFECT_NOISE.test(right)) continue;
    // 只对包含实质名词/状态词的并列结果逐项检查
    const hasState = STRONG_EFFECT_STATES.some((s) => left.endsWith(s) || right.endsWith(s));
    const hasDomain = COVERAGE_CONCEPT_CLUSTERS.some((c) => c.some((w) => left.includes(w) || right.includes(w)));
    if (!hasState && !hasDomain) continue;
    checkedConjoined = true;
    // 若仅后项带共享状态词（如「能源和粮食危机」），把共享状态词补给前项核对。
    const sharedState = !STRONG_EFFECT_STATES.some((s) => left.endsWith(s))
      ? STRONG_EFFECT_STATES.find((s) => right.endsWith(s))
      : null;
    const leftCheck = sharedState ? left + sharedState : left;
    if (!effectItemCovered(leftCheck, quote)) uncovered.push(leftCheck);
    if (!effectItemCovered(right, quote)) uncovered.push(right);
  }
  if (!checkedConjoined) {
    for (const state of STRONG_EFFECT_STATES) {
      if (effect.includes(state) && !conceptMentioned(quote, state)) {
        uncovered.push(state);
      }
    }
  }
  if (/直接(?:导致|引发|造成|引起|致使)/u.test(claim) && !QUOTE_CAUSAL_LINK_RE.test(quote)) {
    uncovered.push("直接因果关系");
  }
  return [...new Set(uncovered)];
}

// 引文归属（docs/PLAN-VERIFY-IMPROVEMENTS §4 + 审核 F01/F05 + 11/21 来源匹配修复）：
//   对象：subject 与锚定对象是同一个专名（逐字 / 品牌省略 / 中文数字 / 政策限定词），
//         或锚定对象就在引文（或来源标题）里出现且 subject 没有引入新的身份特征；
//         多角色公共事件在满足严格同源锚定 + 实词共现时可经 event_anchored 绑定；
//   指标：统计资料要逐项绑定地域/年份/指标/数值/单位，数值不能挂到材料里的别的指标上；
//   时点：断言讲"正在进行/将来"，来源讲"已完成"，只算覆盖了后来的结果（partial），不是支持；
//   条件明确冲突（另一个年份、另一个地域）不算一致。
// 只组合原话或已定位上下文里明确相连的一对品牌和型号。来源必须独立给出同一组合。
function modelBinding({ anchors, claimText, claimContext, subject, text, title, materials }) {
  const shortCode = /^[a-z]{1,8}[- ]?\d+(?:\.\d+)?(?:\s*(?:pro(?:\s*max)?|max|plus|ultra|mini|lite))?$/i;
  const models = normaliseAnchors(anchors).filter((a) => a.kind !== "year" && shortCode.test(a.quote));
  const brands = identityAnchors(anchors).filter((a) => !shortCode.test(a.quote));
  if (!models.length || brands.length !== 1) return null;
  const compact = (value) => normaliseText(value).toLowerCase().replace(/\s+/g, "");
  const brand = compact(brands[0].quote);
  if (!/^[a-z\u3400-\u9fff]{2,30}$/.test(brand)) return null;
  const context = [claimText, claimContext?.title, ...(Array.isArray(claimContext?.lines) ? claimContext.lines.map((line) => line?.text) : [])];
  // 发布动作与型号之间只接受明确的产品修饰语，不能越过标点、厂商名或另一个型号。
  const ownsModel = (prefix) => {
    const stripped = compact(prefix).replace(/(?:这次|本次|此次)?(?:(?:正式|最新)?(?:推出|发布)(?:了)?的?(?:(?:\d+(?:\.\d+)?(?:t|万亿)级|开源|全新|新一代|旗舰|大模型|模型|产品|机型|手机)){0,8}|(?:采用|用|使用)?的?)$/, "");
    return stripped.endsWith(brand) && !/[a-z0-9]/.test(stripped.at(-brand.length - 1) ?? "");
  };
  const paired = (value, code) => {
    const hay = compact(value);
    return findMentions(hay, code).some(({ index }) => ownsModel(hay.slice(0, index)))
      || hasMention(hay, brand + code);
  };
  const selected = models.filter(({ quote }) => context.some((line) => paired(line, compact(quote))));
  if (!selected.length) return null;
  if (selected.length !== 1) return false;
  const code = compact(selected[0].quote);
  if (![code, brand, brand + code].includes(compact(subject))) return false;
  const sentences = [text];
  for (const material of materials) {
    const hay = normaliseText(material);
    const at = hay.indexOf(text);
    if (at >= 0) sentences.push(clauseOf(hay, at));
  }
  const competing = (line) => {
    const stripped = compact(line).replaceAll(brand + code, " " + code).replace(/\d+(?:\.\d+)?t级/g, " ");
    const tokens = stripped.match(/[a-z]+-?\d+(?:\.\d+)?(?:promax|pro|plus|max|mini|ultra|lite)?/g) ?? [];
    if (tokens.some((token) => token !== code) || siblingMentions(line, selected[0].quote).length) return true;
    // 同一句可能既写了目标品牌，又把另一厂商的同名型号放在数值前。
    return findMentions(line, selected[0].quote).some(({ index }) => {
      const prefix = normaliseText(line).slice(0, index).trim();
      return !ownsModel(prefix) && !/(?:^|[，,。:：；;「“(]|该款|这款|型号为)$/.test(prefix);
    });
  };
  if (sentences.some(competing)) return false;
  if (sentences.some((line) => paired(line, code))) return true;
  return paired(title, code) && !competing(title);
}

// ---- P0-2：中英跨语言学术主体通道与中文非型号近义主体（PLAN-VERIFY-POPULAR-SCIENCE-P0-P1-2026-12-17）----
// 严格型号/数值实体：命中任一硬件特征即禁用跨语言别名与近义主体匹配，宁可漏放也不放宽数码型号、尺寸、版本与统计口径。
const MODEL_CODE_RE = /(?<![A-Za-z0-9])[A-Za-z]{1,8}[\s-]?\d+(?:\.\d+)?(?:\s*(?:pro(?:\s*max)?|max|plus|ultra|mini|lite|se|neo|turbo|air))?(?![A-Za-z0-9])/i;
const MODEL_SUFFIX_ONLY_RE = /(?<![A-Za-z])(?:pro\s*max|pro|max|ultra|plus|se|mini|air|lite|neo|turbo)(?![A-Za-z])/i;
const MODEL_SIZE_RE = /\d+(?:\.\d+)?\s*(?:英寸|吋)/;
const MODEL_VERSION_RE = /(?:\bv\d+(?:\.\d+)+|(?:版本|版号|软件|系统|固件|更新|升级|version|ver\.?|iOS|Android|Windows|macOS)\s*v?\d+(?:\.\d+)+)/i;
const HARDWARE_SPEC_RE = /(?:mAh|毫安时|电池容量|续航|充电功率|快充|刷新率|分辨率|处理器|芯片|内存|存储空间|摄像头|像素|机身重量|厚度|帧率|跑分|安兔兔|功耗|散热|尼特|nits|GHz|MHz|fps|瓦时)/i;
const STATISTICAL_CALIBER_RE = /(?:统计公报|公报|统计局|发布方|统计口径)[^。；;\n]{0,16}(?:口径|发布方|对比|相比|比对|差异|不一致|不同)|(?:口径|发布方)[^。；;\n]{0,16}(?:统计公报|公报|统计局)/;

export function isStrictModelEntity(anchor, claimText = "") {
  if (anchor && typeof anchor === "object" && String(anchor.kind ?? "").trim() === "model") return true;
  const quote = typeof anchor === "string" ? anchor : anchor?.quote ?? "";
  const hay = normaliseText([quote, typeof claimText === "string" ? claimText : ""].filter(Boolean).join(" "));
  if (!hay) return false;
  if (MODEL_CODE_RE.test(hay)) return true;
  if (MODEL_SUFFIX_ONLY_RE.test(hay)) return true;
  if (MODEL_SIZE_RE.test(hay)) return true;
  if (MODEL_VERSION_RE.test(hay)) return true;
  if (HARDWARE_SPEC_RE.test(hay)) return true;
  return STATISTICAL_CALIBER_RE.test(hay);
}

// 第二层英文别名的代码侧兜底校验：与 ai.js validatedEnAliases 同口径（≤2 个、3–48 字符、仅拉丁字母/空格/连字符/撇号）。
const EN_ALIAS_STOPWORDS = new Set([
  "the", "and", "of", "in", "on", "for", "with", "from", "to", "a", "an", "is", "are", "was", "were",
  "that", "this", "these", "those", "science", "study", "video", "claim",
  "be", "been", "being", "by", "as", "at", "or", "it", "its", "about", "research",
]);
const EN_ALIAS_RE = /^[A-Za-z][A-Za-z' -]*$/;
const EN_ALIAS_MODEL_WORDS = new Set(["pro", "promax", "proplus", "max", "plus", "ultra", "mini", "lite", "neo", "turbo", "air", "se"]);
function validEnAliases(claimContext) {
  const raw = claimContext?.en_aliases;
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const alias = normaliseText(item);
    const size = [...alias].length;
    if (size < 3 || size > 48 || !EN_ALIAS_RE.test(alias)) continue;
    const words = alias.toLowerCase().split(/[\s-]+/).filter(Boolean);
    if (!words.some((word) => !EN_ALIAS_STOPWORDS.has(word))) continue;
    if (words.some((word) => EN_ALIAS_MODEL_WORDS.has(word))) continue;
    const key = alias.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(alias);
    if (out.length >= 2) break;
  }
  return out;
}

// 拉丁字母占比阈值：title+quote 中拉丁字母 ≥ 20 个且占「拉丁字母 + 汉字」≥ 80% 才视为英文材料。
const LATIN_LETTER_RE = /[A-Za-z]/g;
const HAN_CHAR_RE = /\p{Script=Han}/gu;
function isLatinDominant(title, quote) {
  const material = [normaliseText(title), normaliseText(quote)].filter(Boolean).join(" ");
  if (!material) return false;
  const latin = (material.match(LATIN_LETTER_RE) ?? []).length;
  const han = (material.match(HAN_CHAR_RE) ?? []).length;
  return latin >= 20 && latin / (latin + han) >= 0.8;
}

function crossLangAcademicMatch({ identity, aliases, subjectText, text, title, claimText, factSource }) {
  if (!aliases.length || !identity.length) return false;
  if (factSource?.tier !== 1 && factSource?.science_ref !== true) return false;
  if (!isLatinDominant(title, text)) return false;
  if (identity.some((anchor) => isStrictModelEntity({ kind: "entity", quote: anchor }, claimText))) return false;
  return aliases.some((alias) => {
    const subjectAligned = sameNamedObject(alias, subjectText) || hasMention(subjectText, alias)
      || identity.some((anchor) => sameNamedObject(anchor, alias));
    const inSource = hasMention(text, alias) || hasMention(title, alias) || sameNamedObject(alias, subjectText);
    return subjectAligned && inSource;
  });
}

// 规则 A：奖项/学科标准后缀微差（物理奖↔物理学奖、生物奖↔生物学奖、医学奖↔生理学或医学奖）。
const AWARD_SUFFIXES = Object.freeze([
  { variant: "生理学或医学奖", canonical: "医学奖" },
  { variant: "物理学奖", canonical: "物理奖" },
  { variant: "生物学奖", canonical: "生物奖" },
  { variant: "化学奖", canonical: "化学奖" },
  { variant: "医学奖", canonical: "医学奖" },
  { variant: "物理奖", canonical: "物理奖" },
  { variant: "生物奖", canonical: "生物奖" },
]);
function awardSuffixOf(value) {
  const text = normaliseText(value);
  for (const entry of AWARD_SUFFIXES) {
    if (text.endsWith(entry.variant)) return { prefix: text.slice(0, -entry.variant.length), variant: entry.variant, canonical: entry.canonical };
  }
  return null;
}
function awardSuffixMatch(anchor, subjectText, text, title) {
  const left = awardSuffixOf(anchor);
  const right = awardSuffixOf(subjectText);
  if (!left || !right) return false;
  if (left.canonical !== right.canonical || left.prefix !== right.prefix || left.variant === right.variant) return false;
  return hasMention(text, subjectText) || hasMention(title, subjectText);
}
// 组合锚点拆落于同源标题+引文：锚点「搞笑诺贝尔物理奖」而 evidence 同时出现「搞笑诺贝尔奖」与「物理学奖」。
// scope.mismatched 已在主体比对前拦截（condition_mismatch），这里只查同前缀下的其他子奖冲突。
function compoundAwardMatch(anchor, subjectText, text, title) {
  const split = awardSuffixOf(anchor);
  if (!split || !split.prefix) return false;
  const combined = normaliseText([normaliseText(title), text].filter(Boolean).join(" "));
  if (!combined) return false;
  const parent = split.prefix + "奖";
  if (!hasMention(combined, parent)) return false;
  const variants = AWARD_SUFFIXES.filter((entry) => entry.canonical === split.canonical).map((entry) => entry.variant);
  if (!variants.some((variant) => hasMention(combined, variant))) return false;
  const others = AWARD_SUFFIXES.filter((entry) => entry.canonical !== split.canonical).map((entry) => entry.variant);
  if (others.some((variant) => hasMention(combined, split.prefix + variant))) return false;
  if (subjectText && !hasMention(combined, subjectText) && !sameNamedObject(subjectText, parent)) return false;
  return true;
}

// 规则 B：生物/科研主体同根修饰（克隆小鼠 ↔ 第58代克隆鼠 / 这些小鼠）。只收纯中文锚点与纯中文 subject。
const BIO_STEM_PAIRS = Object.freeze([["小鼠", "鼠"]]);
const OTHER_RODENT_RE = /(?:大|黑|白|豚)鼠/;
function bioStemOf(anchor, subjectText) {
  if (!/^[\u3400-\u9fff]+$/.test(anchor)) return null;
  for (const [core, stem] of BIO_STEM_PAIRS) {
    if (!anchor.endsWith(core)) continue;
    const modifier = anchor.slice(0, -core.length);
    if (!modifier) continue;
    const hasCore = hasMention(subjectText, core)
      || (hasMention(subjectText, stem) && !OTHER_RODENT_RE.test(subjectText));
    if (!hasCore) continue;
    return { modifier, core };
  }
  return null;
}
// extraIdentity 的例外：多出来的数字若已出现在 claim.text / 邻句 / 计划锚点里，不算冲突新数字（例：第58代）。
// bindQuote 拿不到 claim.plan，只能按 claimText、claimContext.lines/neighbours/aliases 与 raw 锚点判断。
function knownClaimText(claimText, claimContext, raw) {
  const contextLines = [
    ...(Array.isArray(claimContext?.lines) ? claimContext.lines : []),
    ...(Array.isArray(claimContext?.neighbours) ? claimContext.neighbours : []),
    ...(Array.isArray(claimContext?.aliases) ? claimContext.aliases : []),
  ];
  const anchorQuotes = (Array.isArray(raw) ? raw : []).map((anchor) => (typeof anchor === "string" ? anchor : anchor?.quote ?? ""));
  return [claimText, ...contextLines, ...anchorQuotes]
    .map((line) => normaliseText(typeof line === "string" ? line : line?.text ?? ""))
    .filter(Boolean).join(" ");
}
function extraIdentityBeyondKnownNumbers(subjectText, anchor, knownText) {
  if (!extraIdentity(subjectText, anchor)) return true;
  const left = objectKey(subjectText);
  const right = objectKey(anchor);
  if (!left || !right) return false;
  const rest = left.includes(right) ? left.split(right).join("") : left;
  if (!rest) return false;
  if (SUFFIX_RE.test(rest) || /[\u3400-\u9fff]版/.test(rest)) return false;
  if (/\d/.test(right) || !/\d/.test(rest)) return false;
  const digits = rest.match(/\d+/g) ?? [];
  return digits.length > 0 && digits.every((run) => knownText.includes(run));
}
function bioNearSubjectMatch(anchor, subjectText, text, title, knownText) {
  const stem = bioStemOf(anchor, subjectText);
  if (!stem) return false;
  if (/[A-Za-z]/.test(subjectText)) return false;
  if (!extraIdentityBeyondKnownNumbers(subjectText, anchor, knownText)) return false;
  return text.includes(stem.modifier) || normaliseText(title).includes(stem.modifier);
}
function nonModelSubjectMatch({ identity, subjectText, text, title, raw, claimText, claimContext }) {
  if (!identity.length) return null;
  if (identity.some((anchor) => isStrictModelEntity({ kind: "entity", quote: anchor }, claimText))) return null;
  const knownText = knownClaimText(claimText, claimContext, raw);
  for (const anchor of identity) {
    if (awardSuffixMatch(anchor, subjectText, text, title)) return "award_suffix";
    if (compoundAwardMatch(anchor, subjectText, text, title)) return "compound_award_subject";
    if (bioNearSubjectMatch(anchor, subjectText, text, title, knownText)
        && competingMentions(text, subjectText, raw).length === 0) return "near_subject_root";
  }
  return null;
}

export function bindQuote({ quote, subject, anchors = [], claimText = "", claimContext = null, title = "", evidence = "", materials = [], stance = "support", diff = null, claimKind = null, factSource = null, trustedSubject = false } = {}) {
  const text = normaliseText(quote);
  const raw = Array.isArray(anchors) ? [...anchors] : [];
  // 受控同音通道：只把 claim.context.homophone_correction 校验过的写法当作对象别名参与绑定，
  // 不改写原句，也不混入普通原文 aliases。
  const homophone = claimContext?.homophone_correction;
  if (homophone && typeof homophone.original === "string" && typeof homophone.corrected === "string" &&
      homophone.original && homophone.corrected && homophone.original !== homophone.corrected &&
      raw.some((anchor) => anchor?.kind === "entity" && anchor.quote === homophone.original)) {
    raw.push({ kind: "entity", quote: homophone.corrected });
  }
  const resolvedYears = claimContext?.resolved_years ?? null;
  const effectiveClaimText = resolvedYears ? applyResolvedYears(claimText, resolvedYears) : claimText;
  const event = claimEvent({ text: claimText, kind: claimKind, context: claimContext }, raw);
  const matchedEvent = event && matchEvent(event, text, stance, claimContext?.aliases, { title, snippet: evidence, materials, subject });
  // 事件名在来源标题+引文里根本没出现（subject_mismatch）时不算事件绑定失败：交给后面的主体身份/
  // 近义主体/跨语言通道重新判定（如「搞笑诺贝尔物理奖」↔「搞笑诺贝尔奖·物理学奖」）；
  // 日期或阶段明确冲突（event_date_mismatch）仍是硬拦截，绝不降级为普通主体匹配。
  if (matchedEvent?.reason && matchedEvent.reason !== "subject_mismatch") return { ok: false, reason: matchedEvent.reason };
  const binding = matchedEvent?.subject ? matchedEvent : null;
  const subjectText = binding?.subject ?? normaliseText(subject);
  if (!text) return { ok: false, reason: "quote_subject_mismatch" };
  if (!subjectText) return { ok: false, reason: "quote_subject_mismatch" };
  // 条件的"可追溯相邻上下文"= 引文 + 来源标题（都是这条来源自己写的字），不含整段摘要。
  const report = scopeReport(text, raw, { context: normaliseText(title), subject: subjectText, resolvedYears, claimText: effectiveClaimText });
  if (report.mismatched.length) return { ok: false, reason: "condition_mismatch" };

  // 区域前缀从身份锚点里拆出去：地域是条件，「中国嫦娥6号」的对象是「嫦娥6号」。
  const identity = [];
  for (const anchor of identityAnchors(raw)) {
    const { rest } = splitRegion(anchor.quote);
    if (rest && !identity.includes(rest)) identity.push(rest);
  }
  // 受控术语归一化与已验证查询替换只进入身份比对，不加入 raw 锚点，避免污染竞品/范围判断。
  const addIdentityAlias = (value) => {
    const alias = normaliseText(value);
    if (alias && !identity.includes(alias)) identity.push(alias);
  };
  const identityNames = [...identity];
  const declaredAliases = claimContext?.entity_aliases && typeof claimContext.entity_aliases === "object" ? claimContext.entity_aliases : {};
  for (const [original, list] of Object.entries(declaredAliases)) {
    if (!identityNames.includes(normaliseText(original)) || !Array.isArray(list)) continue;
    for (const alias of list) addIdentityAlias(alias);
  }
  for (const name of identityNames) {
    if (!name) continue;
    for (const alias of scienceTermAliases(name)) addIdentityAlias(alias);
  }
  if (identityNames.length) {
    for (const correction of Array.isArray(claimContext?.query_corrections) ? claimContext.query_corrections : []) {
      if (correction?.kind === "homophone" && correction.verified === true) addIdentityAlias(correction.corrected);
    }
  }

  const model = modelBinding({ anchors: raw, claimText, claimContext, subject: subjectText, text, title, materials: materials.length ? materials : [evidence] });
  // trustedSubject：Jev 已确认主体一致（含同音/简称/代词指代），只放行主体字面名校验；型号族、数值、年份、版本、条件与分句覆盖全部继续执行。
  if (model === false && !trustedSubject) return { ok: false, reason: "subject_mismatch" };
  // 原始锚点可能标了 kind=model（即使字面不含型号特征），与身份别名中的硬件特征一并作为严格守门依据。
  const strictModelEntity = identityAnchors(raw).some((anchor) => isStrictModelEntity(anchor, claimText))
    || identity.some((anchor) => isStrictModelEntity({ kind: "entity", quote: anchor }, claimText));
  let basis = model ? "brand_model" : binding ? "event_anchored" : null;
  if (!trustedSubject && !model && !binding && identity.length) {
    if (identity.some((anchor) => sameNamedObject(anchor, subjectText))) {
      const numeric = identity.some((anchor) => identityKey(anchor) !== identityKey(subjectText) && objectKey(anchor) === objectKey(subjectText));
      basis = numeric ? "cjk_number" : null;
    } else if (identity.some((anchor) => specifierSubject(subjectText, anchor))) {
      basis = "policy_specifier";
    } else if (identity.some((anchor) => hasMention(text, anchor) && !extraIdentity(subjectText, anchor))) {
      // 锚定对象就在这段材料里，且 subject 没有引入型号/数字/版本：算同一对象。
      // 「荣耀WIN2」不会走到这里——引文里的「荣耀WIN RT2」不算一次 WIN2 的提及。
      basis = "anchor_in_quote";
    } else if (identity.some((anchor) => corroboratedCaseName(anchor, subjectText, claimText, text, evidence))) {
      basis = "corroborated_case_name";
    } else if (eventAnchoredMatch({ claimText, quoteText: text, subjectText, identity, title, evidence, materials, claimKind })) {
      basis = "event_anchored";
    } else if (!strictModelEntity
        && crossLangAcademicMatch({ identity, aliases: validEnAliases(claimContext), subjectText, text, title, claimText, factSource })) {
      // 第二层：规划器英文别名命中英文原文，仅限 Tier 1 / science_ref 的英文学术来源；model/year 已在上方拦截。
      basis = "cross_lang_academic";
    } else if (!strictModelEntity) {
      // 中文非型号近义主体（规则 A 奖项/学科后缀、规则 B 生物/科研同根修饰）；event 绑定与 statistic 校验仍在。
      const near = nonModelSubjectMatch({ identity, subjectText, text, title, raw, claimText, claimContext });
      if (near) basis = near;
      else return { ok: false, reason: "subject_mismatch" };
    } else {
      return { ok: false, reason: "subject_mismatch" };
    }
  }

  if (forecastOnlyQuote(claimText, text)) return { ok: false, reason: "condition_mismatch" };
  if (groupedIntegerMismatch(claimText, text, stance, subjectText)) return { ok: false, reason: "value_mismatch" };
  if (statisticalBasisConflict(claimText, text)) return { ok: false, reason: "condition_mismatch" };
  const hardware = [...specUnitsOf(claimText)].some((unit) => HARDWARE_SPEC_UNITS.has(unit)) || /视频播放|播放视频/.test(claimText);
  const measured = claimValues(claimText).length > 0;
  const needsObject = hardware || (measured && !hasMention(text, subjectText) && hasMention(title, subjectText));
  if (!trustedSubject && !model && !binding && competingMentions(text, subjectText, raw).length) {
    return { ok: false, reason: hasMention(text, subjectText) ? "ambiguous_subject" : "quote_subject_mismatch" };
  }
  const statistic = bindStatistic({ text, claimText: effectiveClaimText, evidence, materials, subject: subjectText, stance, diff: typeof diff === "string" ? diff : null, anchors: raw, claimContext });
  if (!statistic.ok) {
    if (!trustedSubject && hardware && !hasMention(text, subjectText) && !claimValues(text).length) return { ok: false, reason: "quote_subject_mismatch" };
    return { ok: false, reason: statistic.reason };
  }
  // 混合事件断言带 B 类待核数值（如「滞留3小时」「罚款500元」）时，支持票必须真能在来源里核上这些数值，绝不放水。
  if (basis === "event_anchored" && stance === "support") {
    const eventValues = claimValues(claimText);
    if (eventValues.length && !metricKeysOf(subjectText, claimText).length) {
      const available = normaliseText(evidence) || text;
      const quantities = claimQuantities(claimText);
      const allMatched = eventValues.every((value) => {
        const amount = quantities.find((entry) => entry.number === value.number && entry.unit === value.unit);
        return valueOccurrences(available, value, amount).length > 0;
      });
      if (!allMatched) return { ok: false, reason: "scope_unknown" };
    }
  }
  // 三类分句绑定（事件日期/增长比较/分组披露）：整条不计票的记 reason，
  // 支持只覆盖了部分子句的记 uncovered + gap，由计票层按 partial_coverage 排除。
  const clauses = clauseGaps({ claimText: effectiveClaimText, quote: text, stance });
  if (clauses.reason) return { ok: false, reason: clauses.reason };

  let partial = false;
  if (!model && (!measured || needsObject)) {
    const mentioned = findMentions(text, subjectText);
    const numbers = numbersOf(claimText, subjectText, raw);
    if (!mentioned.length) {
      // trustedSubject：主体一致性已由 Jev 确认（代词/简称可不在引文内），不再要求字面主体补全。
      if (!trustedSubject) {
        // 标题或同句号句补对象：只能用来源自己的标题或包含该引文的同一句号句（且整句无竞品对象）。
        const titleHasSubject = Boolean(normaliseText(title)) && hasMention(title, subjectText);
        const pools = Array.isArray(materials) && materials.length ? materials : (evidence ? [evidence] : []);
        const sentenceHasSubject = pools.some((entry) => {
          const hay = normaliseText(entry);
          const at = hay.indexOf(text);
          if (at < 0) return false;
          const sentence = clauseOf(hay, at);
          return hasMention(sentence, subjectText) && !competingMentions(sentence, subjectText, raw).length;
        });
        const quoteHasConflict = competingMentions(text, subjectText, raw).length > 0;
        let bound = false;
        if ((titleHasSubject || sentenceHasSubject) && !quoteHasConflict) {
          if (stance === "contradict") {
            const quoteNumbers = numbersOf(text, subjectText, raw);
            const claimUnits = specUnitsOf(claimText);
            const quoteUnits = specUnitsOf(text);
            const unitMatched = !claimUnits.size || !quoteUnits.size || [...claimUnits].some((u) => quoteUnits.has(u));
            bound = (quoteNumbers.length > 0 || claimValues(text).length > 0) && unitMatched;
          } else {
            const collapsedQuote = text.replace(GROUPED_INTEGER_RE, (m) => m.replace(/[ ,]+/g, ""));
            bound = measured || numbers.some((n) => text.includes(n) || collapsedQuote.includes(n));
          }
        }
        if (!bound) return { ok: false, reason: "quote_subject_mismatch" };
        basis = basis ?? (titleHasSubject ? "title" : "clause");
      }
    } else if (!measured && numbers.length && numbers.some((n) => text.includes(n)) && !numbers.some((n) => clauseOf(text, mentioned[0].index).includes(n))) {
      // 被采信的指标要在对象所在的证据跨度里：写在别的分句里就是归属不明
      return { ok: false, reason: "value_mismatch" };
    }
  }

  const claimState = temporalState(claimText);
  const sourceState = temporalState(text + " " + normaliseText(title));
  if (stateIncompatible(claimState, sourceState)) partial = true;
  // 排他性说法（未被触及/首次/唯一…）在材料里没有对应说法：只覆盖了对象，不足以算支持。
  if (exclusiveClaimUnbacked(claimText, text, { subject: subjectText, anchors: identity })) partial = true;
  // 目标达成/超额完成类评估说法：引文只写客观实绩数值、未涉及目标或预算完成情况时，不算完整支持。
  if (stance === "support" && targetAttainmentUnbacked(claimText, text)) partial = true;
  // 事件处置/处罚结果覆盖守卫：断言主张明确处置结果而引文未覆盖时，不算完整支持。
  if (stance === "support" && eventOutcomeUnbacked(claimText, text)) partial = true;
  // 复合断言子句与因果并列结果覆盖守卫：引文只证明部分事实或泛称上游波动时，不得给整句投支持票。
  const coverageGaps = stance === "support"
    ? [...compoundSubclauseGaps(claimText, text), ...causalCoverageGaps(claimText, text, claimKind)]
    : [];
  if (coverageGaps.length) partial = true;

  if (statistic.derived) basis = basis ?? "derived_ratio";
  if (statistic.ratioEquivalent) basis = basis ?? "ratio_equivalent";
  const allUncovered = [...new Set([...(statistic.uncovered ?? []), ...clauses.uncovered, ...coverageGaps])];
  return {
    ok: true, reason: null,
    ...(basis ? { basis } : {}),
    ...(partial ? { partial: true } : {}),
    ...(statistic.derived ? { derived: statistic.derived } : {}),
    ...(allUncovered.length ? { uncovered: allUncovered } : {}),
    ...(clauses.gap ? { gap: clauses.gap } : {}),
    ...(statistic.unitNote ? { unitNote: statistic.unitNote } : {}),
  };
}

// 支持的额外门槛。沿用旧口径：材料里"完全没提"只记 unknown，不反向清票（真机：来源参数页
// 不写型号年份，仍算支持）。真正挡住支持的是两种"材料里确实说了别的"：
//   1) 地域对不上（断言是中国，来源讲的是另一个国家/完全没提地域）；
//   2) 出现只差一个字的邻近写法（字幕「一车一电」vs 来源「一车一池」）——疑似转写差异，需人工确认。
export function blockingConditionMissing(report) {
  if (!report?.components) return [];
  const out = [];
  for (const item of report.components.region ?? []) {
    if (item.state !== "matched") out.push(item.quote);
  }
  for (const bucket of ["value", "condition", "year"]) {
    for (const item of report.components[bucket] ?? []) {
      if (item.state === "suspected_transcription") out.push(item.near ?? item.quote);
    }
  }
  return [...new Set(out)];
}

const EN_MONTHS = Object.freeze({
  1: "january|jan", 2: "february|feb", 3: "march|mar", 4: "april|apr",
  5: "may", 6: "june|jun", 7: "july|jul", 8: "august|aug",
  9: "september|sept|sep", 10: "october|oct", 11: "november|nov", 12: "december|dec",
});
const CJK_MD_RUN = /([零〇一二两三四五六七八九十]{1,3})(?=\s*[月日号])/g;
const FULL_DATE_EXACT = /(?:(?:19|20)\d{2}|[零〇一二三四五六七八九]{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/g;

function normaliseMonthDay(value) {
  return normaliseText(value).replace(CJK_MD_RUN, (match, run) => {
    const num = parseCjkInt(run);
    return num !== null ? String(num) : match;
  });
}

// 断言给出明确完整日历日期（年-月-日）时，支持材料正文须实际出现对应日期，不得以 published_at 替代。
export function missingExplicitDate(claimText, material) {
  const claim = normaliseMonthDay(claimText);
  const dates = [];
  for (const match of claim.matchAll(FULL_DATE_EXACT)) {
    const month = Number(match[1]);
    const day = Number(match[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) dates.push({ month, day });
  }
  if (!dates.length) return false;
  const hay = normaliseMonthDay(material);
  return dates.some(({ month, day }) => {
    const cjkRe = new RegExp("(?<!\\d)0?" + month + "\\s*月\\s*0?" + day + "\\s*[日号](?!\\d)");
    const isoRe = new RegExp("(?<!\\d)(?:19|20)\\d{2}\\s*[-/.]\\s*0?" + month + "\\s*[-/.]\\s*0?" + day + "(?!\\d)");
    const mWords = EN_MONTHS[month];
    const enRe = new RegExp("\\b(?:" + mWords + ")\\.?\\s+0?" + day + "(?:st|nd|rd|th)?\\b|\\b0?" + day + "(?:st|nd|rd|th)?\\s+(?:" + mWords + ")\\b", "i");
    return !cjkRe.test(hay) && !isoRe.test(hay) && !enRe.test(hay);
  });
}

const GROUPED_INTEGER_RE = /(?<!\d)\d{1,3}(?:[ ,]\d{3})+(?![.\dA-Za-z])/g;
const LONG_INTEGER_RE = /(?<![.\d])\d{5,}(?![.\d])/g;
const STD_PREFIX_RE = /(?:GB|ISO|IEC|CVE|RFC|IEEE|ITU)[-\s]*$/i;

function extractLargeIntegers(text, subject = "") {
  const hay = normaliseText(text);
  const subNorm = normaliseText(subject);
  const own = new Set(
    subNorm.replace(GROUPED_INTEGER_RE, (m) => m.replace(/[ ,]+/g, "")).match(/\d{4,}/g) ?? [],
  );
  const out = new Set();
  for (const m of hay.matchAll(GROUPED_INTEGER_RE)) {
    const val = m[0].replace(/[ ,]+/g, "");
    if (!own.has(val)) out.add(val);
  }
  const collapsed = hay.replace(GROUPED_INTEGER_RE, (m) => m.replace(/[ ,]+/g, ""));
  for (const m of collapsed.matchAll(LONG_INTEGER_RE)) {
    const prefix = collapsed.slice(Math.max(0, m.index - 12), m.index);
    if (STD_PREFIX_RE.test(prefix)) continue;
    if (!own.has(m[0])) out.add(m[0]);
  }
  return [...out];
}

// 1) 长整数/空格与千分位分组整数一致性校验：不得把 9 192 631 770 与 9192631710 当作同值支持。
export function groupedIntegerMismatch(claimText, quoteText, stance = "support", subject = "") {
  if (stance !== "support") return false;
  const integers = extractLargeIntegers(claimText, subject);
  if (!integers.length) return false;
  const sourceAmounts = claimQuantities(quoteText);
  const converted = claimQuantities(claimText).filter((item) => sourceAmounts.some((source) =>
    sameCurrency(item, source) && numericRelation(source, item) === "supports"));
  const claimInts = integers.filter((value) => !converted.some((item) => item.number.replace(/^-/, "") === value));
  if (!claimInts.length) return false;
  const quoteNorm = normaliseText(quoteText);
  const quoteInts = extractLargeIntegers(quoteNorm, subject);
  if (quoteInts.length) {
    return claimInts.some((c) => !quoteInts.includes(c)) && quoteInts.some((q) => !claimInts.includes(q));
  }
  return !/\d/.test(quoteNorm);
}

const MEAN_BASIS_RE = /(?:全年|全月|全国)?平均(?:值|数|水平|为|是)?|年均|月均|日均|均值为|\b(?:mean|average)\b/i;
const POINT_BASIS_RE = /(?:年末|年底|月末|月底|期末|时点|截至\s*(?:\d{4}|[零〇一二三四五六七八九]{4})\s*年(?:\s*\d{1,2}\s*月(?:\s*\d{1,2}\s*[日号])?)?)/;

// 2) 统计口径（均值 vs 时点）冲突校验：仅比对断言与直接引文，避免同摘要另起句子的其他均值指标掩盖错配。
export function statisticalBasisConflict(claimText, quoteText) {
  const claim = normaliseText(claimText);
  const quote = normaliseText(quoteText);
  if (!claim || !quote) return false;
  const claimMean = MEAN_BASIS_RE.test(claim);
  const quoteMean = MEAN_BASIS_RE.test(quote);
  const claimPoint = POINT_BASIS_RE.test(claim);
  const quotePoint = POINT_BASIS_RE.test(quote);
  if (/中位数/.test(claim) && !/中位数/.test(quote)) return true;
  if (/(?:全年平均|年均|月均|全月平均)/.test(claim) && !quoteMean) return true;
  if (claimMean && !quoteMean && quotePoint) return true;
  if (claimPoint && !quotePoint && quoteMean) return true;
  return false;
}

const TARGET_ATTAINMENT_CLAIM_RE = /(?:超额完成|如期完成|提前完成|顺利完成|超额实现|如期实现|提前实现|未完成|没完成|没有完成|未能完成|完成(?:了)?(?:年初|年度|全年|预期|计划|规划|既定)?(?:预算|目标|任务|指标|预期|计划)|实现(?:了)?(?:预期|全年|既定)?目标|达成(?:了)?(?:目标|指标)|达标(?!判定|标准|限值|要求|线)|突破(?:了)?(?:目标|预期|大关)|超过(?:了)?(?:预算|预期|目标|计划)|低于(?:预算|预期|目标|计划)|高于(?:预算|预期|目标|计划))/;
const TARGET_ATTAINMENT_EVIDENCE_RE = /(?:超额|如期|提前|顺利|未(?:能)?|没有?)?完成(?:了)?(?:年初|年度|全年|预期|计划|规划|既定)?(?:预算|目标|任务|指标|预期|计划)|(?:超额|如期|提前)?实现(?:了)?(?:预期|全年|既定)?目标|(?:完成|达成|实现)(?:率为|率达|目标|预期|预算|计划)|(?:比|较|与)(?:年初|全年|原定|预期|计划)?(?:预算|目标|计划)(?:多|少|高|低|增长|增加|减少|超出|超收|短收)|超收|短收|达标|超过(?:预期|目标|预算)|低于(?:预期|目标|预算)|高于(?:预期|目标|预算)|\b(?:exceed(?:ed)?|surpass(?:ed)?|met|missed|fell short of)\s+(?:the\s+)?(?:budget|target|goal|forecast|expectation)\b/i;

// 3) 目标达成/超额完成类复合断言缺少对照佐证时，不能因前半句实绩数字相同而直接判支持。
export function targetAttainmentUnbacked(claimText, quoteText) {
  const claim = normaliseText(claimText);
  const quote = normaliseText(quoteText);
  if (!claim || !quote) return false;
  if (!TARGET_ATTAINMENT_CLAIM_RE.test(claim)) return false;
  return !TARGET_ATTAINMENT_EVIDENCE_RE.test(quote);
}

// 4) 增减方向极性冲突校验：金额/绝对值相同但增长/下降方向相反（如“同比下降4.9%” vs “同比增长4.9%”），构成有效数值反驳。
const POS_POLARITY_RE = /(?:增长|上涨|上升|上调|调升|增加|提高|扩张|上扬|扩大|多增|增|多)(?:了|约)?$/;
const NEG_POLARITY_RE = /(?:下降|下跌|下调|调降|减少|降低|回落|萎缩|收窄|负增长|少增|减|少)(?:了|约)?$/;

function polarityBefore(text, index) {
  const { start } = clauseBounds(text, index);
  const before = text.slice(Math.max(start, index - 14), index).replace(/[\s:：为是约大约近超过不足达]+$/g, "");
  if (!before) return null;
  if (/(?:至少|至多)$/.test(before)) return null;
  if (NEG_POLARITY_RE.test(before)) return "neg";
  if (POS_POLARITY_RE.test(before)) return "pos";
  return null;
}

export function polarityConflict({ quote, value, claimText = "" } = {}) {
  if (!value) return false;
  const rival = numericRival({ quote, value, claimText });
  return Boolean(rival && compareDecimal(rival.number.replace(/^-/, ""), value.number.replace(/^-/, "")) === 0);
}

// 5) 裁断上下文/无主语裸短句守卫：裸年月、裸序数或裸同比/环比变动句若未能在上下文中锚定到来源主语，禁止仅凭来源主语反推升级。
const BARE_TIME_ONLY_RE = /^(?:在|于)?(?:(?:19|20)\d{2}|[零〇一二三四五六七八九]{4})年(?:(?:1[0-2]|0?[1-9]|[一二三四五六七八九十]{1,2})月)?(?:(?:[0-3]?\d|[一二三四五六七八九十]{1,3})[日号])?(?:左右|前后|底|初|中旬|上旬|下旬)?$/;
const BARE_ORDINAL_ONLY_RE = /^第(?:\d+|[零〇一二两三四五六七八九十百千万]+)(?:次|届|回|轮|发|批|个|位|名|项|套|代|期)$/;
const BARE_CHANGE_PREFIX_RE = /^(?:同比|环比|比上(?:个?月|年|一年|上年|季度|同期)|较上(?:个?月|年|上年|同期)|增速|增幅|涨幅|降幅|跌幅|增长|下降|上升|回落|提高|降低|增加|减少)/;
const BARE_CHANGE_STRIP_RE = /(?:同比|环比|比上(?:个?月|年|一年|上年|季度|同期)|较上(?:个?月|年|上年|同期)|增速|增幅|涨幅|降幅|跌幅|增长|上涨|上升|增加|提高|下降|下跌|减少|降低|回落|持平|了|是|为|达|达到|约|大约|约为|近|超|超过|不足|不到|百分之|千分之|个百分点|百分点|%|％|‰|\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千万亿点]+|万|亿|元|家|台|次|吨|天|年|月|日)/g;

export function isBareUnanchoredClaim(claimText) {
  const text = normaliseText(claimText).replace(/[\s，,。！？!?;；:：“”"'（）()]+/g, "");
  if (!text) return false;
  if (/^(?:其|该)?(?:投入强度|研发强度|视频播放|播放视频|电池容量)(?:时长|时间|最长|可达|为|是|达|约|\d|[一二三四五六七八九十]|$)/.test(text)) return true;
  if (/^(?:还有|有|共计|合计|共|达到|达|约为|是|为)?(?:约|近)?(?:\d+(?:\.\d+)?|[零〇一二两三四五六七八九十百千点]+)(?:万亿|万|亿)?[余多]?(?:项|件|家|台|个|条|小时|毫安时|公里|千米)$/.test(text)) return true;
  if (BARE_TIME_ONLY_RE.test(text)) return true;
  if (BARE_ORDINAL_ONLY_RE.test(text)) return true;
  if (BARE_CHANGE_PREFIX_RE.test(text)) {
    const rest = text.replace(BARE_CHANGE_STRIP_RE, "");
    if (rest.length < 2) return true;
  }
  return false;
}

const GENERIC_SUBJECT_NOISE_RE = /^(?:全国|中国|我国|国家|本月|上月|当月|今年|去年|上年|全年|全月|此次|本次|这次|该次|目前|当前|整体|总体|全部|全部的|各类|这个|那个|这些|那些)$/;
const GENERIC_ENTITY_HEAD_RE = /(?:指数|指标|数据|价格|词头|任务|飞行|发射|卫星|新闻|报道|公告|情况|水平|比例|比率|增速|增幅|涨幅|降幅|变动|变化|标准|规定|产品|机型|设备|型号|版本|系统|系列|活动|项目)$/;

function stripSubjectDecorators(subject) {
  let s = normaliseText(subject)
    .replace(/^(?:(?:19|20)\d{2}年?(?:\d{1,2}月份?)?|(?:1[0-2]|0?[1-9])月份?|第\d+届|全国|中国|我国|此次|本次|这次|该)/g, "")
    .replace(/[（(][^）)]*[）)]/g, "")
    .replace(/[\s，,。；;：:]+/g, "")
    .trim();
  return s;
}

export function claimContextAnchorsSubject(claimText, claimContext, subject) {
  if (!claimContext || typeof claimContext !== "object") return false;
  if (typeof claimContext.entity === "string" && claimContext.entity.trim() && !isBareUnanchoredClaim(claimContext.entity)) return true;
  const sub = normaliseText(subject);
  if (!sub || isBareUnanchoredClaim(sub)) return false;
  const title = normaliseText(claimContext.title ?? "");
  const neighbours = [
    ...(Array.isArray(claimContext.lines) ? claimContext.lines.map((line) => line?.text) : []),
    ...(Array.isArray(claimContext.neighbours) ? claimContext.neighbours : []),
    ...(Array.isArray(claimContext.qualifiers) ? claimContext.qualifiers : []),
  ].map((line) => normaliseText(line)).filter(Boolean);
  const pool = [normaliseText(claimText), title, ...neighbours].filter(Boolean).join(" ");
  if (!pool) return false;
  const core = stripSubjectDecorators(sub);
  if (core.length >= 2 && hasMention(pool, core)) return true;
  if (sub.length >= 2 && hasMention(pool, sub)) return true;
  // 提取 subject 中的专有区分词（拉丁型号/缩写或去掉泛词尾后的实词），当标题缺失（裁断上下文）时要求完整主体词命中。
  const latin = (sub.match(/[A-Za-z][A-Za-z0-9._-]{1,}/g) ?? []).filter((w) => !/^(?:pmi|gdp|cpi|ppi|si)$/i.test(w) || hasMention(pool, w));
  if (latin.length && latin.some((w) => hasMention(pool, w))) return true;
  const head = core.replace(GENERIC_ENTITY_HEAD_RE, "").trim();
  if (title && head.length >= 2 && !GENERIC_SUBJECT_NOISE_RE.test(head) && hasMention(title, head)) return true;
  if (head.length >= 3 && !GENERIC_SUBJECT_NOISE_RE.test(head) && hasMention(pool, head)) return true;
  return false;
}

// 6) 正文段落定位与主题词抽取：支持口播中文数字转换与实词提取，解决假断言数字不匹配和无锚点时定位失败。
const CHENG_RE = /([一二两三四五六七八九])成(?:半|多|左右)?/g;
const FRACTION_RE = /([一二两三四五六七八九十]+)分之([一二两三四五六七八九十]+)/g;
const CJK_BIG_NUM_RE = /([零〇一二两三四五六七八九十百千万点]{2,})(?=\s*(?:万|亿|元|家|台|次|吨|天|年|月|日|米|千米|公里|克|千克|公斤|层|项|人|个|倍|%|％|$|[^零〇一二两三四五六七八九十百千万点]))/g;

function parseCjkWithWan(raw) {
  const s = String(raw ?? "").trim();
  if (!s) return null;
  if (s.includes("万")) {
    const parts = s.split("万");
    if (parts.length !== 2) return null;
    const high = parseCjkInt(parts[0]);
    const low = parseCjkNumber(parts[1]);
    if (high === null || low === null || !Number.isSafeInteger(high)) return null;
    const [whole, fraction] = low.split(".");
    if (whole.length > 4) return null;
    const integer = BigInt(high) * 10000n + BigInt(whole);
    return String(integer) + (fraction ? "." + fraction : "");
  }
  return parseCjkNumber(s);
}

export function extractLocatorNumbers(claimText) {
  const text = normaliseText(claimText);
  if (!text) return [];
  const out = [];
  const seen = new Set();
  const push = (val) => {
    const s = String(val ?? "").replace(/,/g, "").trim();
    if (!s || seen.has(s)) return;
    seen.add(s);
    out.push(s);
  };
  for (const v of claimValues(text)) push(v.number);
  for (const m of text.match(/\d+(?:,\d{3})*(?:\.\d+)?/g) ?? []) push(m);
  for (const m of text.matchAll(SPOKEN_PCT_RE)) {
    const n = parseCjkNumber(m[1]);
    if (n !== null) push(n);
  }
  for (const m of text.matchAll(CHENG_RE)) {
    const d = CJK_DIGITS[m[1]];
    if (Number.isFinite(d)) push(String(d * 10));
  }
  for (const m of text.matchAll(FRACTION_RE)) {
    const den = parseCjkInt(m[1]);
    const num = parseCjkInt(m[2]);
    if (den && num !== null) {
      const pct = (num / den) * 100;
      if (Number.isInteger(pct)) push(String(pct));
    }
  }
  for (const m of text.matchAll(CJK_BIG_NUM_RE)) {
    const n = parseCjkWithWan(m[1]);
    if (n !== null && Number(n) >= 10) push(n);
  }
  return out.slice(0, 8);
}

const LOCATOR_STOP_RE = /^(?:这个|那个|这些|那些|什么|怎么|到底|其实|已经|还是|就是|都是|不是|没有|可以|需要|因为|所以|但是|而且|如果|其中|这里|这边|那边|里面|下面|上面|中间|间隔|左右|大约|超过|不足|不到|以上|以下|阶段|时候|瞬间|比例|部分|目前|现在|当年|今年|去年|全国|我国|中国|一个|两个|三个|几个|各类|每个|所有|全部|多少|怎么分|到底怎么|怎么讲|到底在忙|在忙什么|两个细节|细节参数|别只看)$/;
const LOCATOR_SPLIT_RE = /[\s，,。！？!?;；:：“”"'（）()【】《》—\-/]+|(?:的是|里的|中的|下面|上面|这边|里面|之间|左右|大约|约为|超过|不足|不到|以上|以下|中间隔了|间隔了|生产出来的|那一瞬间的|的量占|各类|每个|各个|占|里|中|的|是|为|了|在|从|到|与|和|及|或|配|用|有|把|被|向|对|比|较|约|近|超|多|少|各|每)/g;

export function extractLocatorKeywords(claimText) {
  const text = normaliseText(claimText);
  if (!text) return [];
  const out = [];
  const seen = new Set();
  const push = (w) => {
    const s = String(w ?? "").trim();
    if (!s || seen.has(s) || LOCATOR_STOP_RE.test(s)) return;
    seen.add(s);
    out.push(s);
  };
  // 1) 英文/数字技术词与单位缩写（如 ppi, PMI, SQL, GB, YF-75D）
  for (const m of text.match(/[A-Za-z][A-Za-z0-9._-]{1,}/g) ?? []) push(m);
  // 2) 已知统计指标词
  for (const m of metricKeysOf("", text)) push(m);
  // 3) 按虚词与标点切分出的中文实词短语（剥离纯数字/数量短语）
  const stripped = text
    .replace(/百分之[零〇一二两三四五六七八九十百点]+/g, " ")
    .replace(/[一二两三四五六七八九]成(?:半|多|左右)?/g, " ")
    .replace(/[一二两三四五六七八九十]+分之[一二两三四五六七八九十]+/g, " ")
    .replace(/\d+(?:,\d{3})*(?:\.\d+)?\s*(?:万亿元|亿元|万元|万|亿|吨|台|家|天|次|层|年|月|日|%|％|‰|ppi|PPI|GB|TB|GHz|Hz|mAh|Wh|km|kg|m)?/g, " ")
    .replace(/[零〇一二两三四五六七八九十百千万点]{2,}(?:万亿元|亿元|万元|万|亿|吨|台|家|天|次|层|年|月|日|个百分点)?/g, " ")
    .replace(/第[零〇一二两三四五六七八九十百千万\d]+(?:次|届|层|级)?/g, " ");
  for (const chunk of stripped.split(LOCATOR_SPLIT_RE)) {
    const clean = chunk.replace(/^[一二两三四五六七八九十]+(?:个|台|家|条|项|款|颗|片|层|类|种)/, "").trim();
    if (clean.length < 2) continue;
    if (/^[零〇一二两三四五六七八九十百千万点\d]+$/.test(clean)) continue;
    if (clean.length <= 6) {
      push(clean);
      // 4~6 字复合短语补拆前/后 2~3 字实词（如“遥二失利”→“遥二”，“火箭总体重”→“总体重”，“所有者权益”→“所有者权益”）
      if (clean.length >= 4 && !/^(?:所有者权益|采购经理指数|营业收入|资产负债率|资产总计|新订单指数)$/.test(clean)) {
        const subTail = clean.match(/(?:发动机|助推器|推进剂|单机|样本|权数|权重|推力|体重|失利|发射|成功|指数|企业|制造业)$/);
        if (subTail && subTail[0] !== clean) {
          const pre = clean.slice(0, clean.length - subTail[0].length);
          if (pre.length >= 2) push(pre);
          push(subTail[0]);
        }
      }
    } else {
      push(clean);
      const tailMatch = clean.match(/(?:发动机|助推器|推进剂|采购经理指数|利润率|负债率|所有者权益|资产总计|真空推力|地面推力|起飞推力|像素密度|营业收入|单机|样本|权数|权重|指数)$/);
      if (tailMatch && tailMatch[0] !== clean) {
        const prefix = clean.slice(0, clean.length - tailMatch[0].length);
        if (prefix.length >= 2) push(prefix);
        push(tailMatch[0]);
      } else {
        push(clean.slice(0, 4));
        push(clean.slice(-4));
      }
    }
  }
  return out.slice(0, 12);
}

export function extractTopicTerms({ claimText = "", claimContext = null, claimQuery = "" } = {}) {
  const out = [];
  const seen = new Set();
  const push = (w) => {
    const s = String(w ?? "").trim();
    if (!s || s.length < 2 || seen.has(s) || LOCATOR_STOP_RE.test(s)) return;
    seen.add(s);
    out.push(s);
  };
  const title = typeof claimContext?.title === "string" ? claimContext.title : "";
  const neighbours = Array.isArray(claimContext?.neighbours) ? claimContext.neighbours.slice(0, 2) : [];
  for (const src of [title, claimQuery, claimText, ...neighbours]) {
    for (const w of extractLocatorKeywords(src)) {
      push(w);
      // 标题/查询里的长实词块（如“长五遥三复飞那三年”）补拆前缀 2 字实体简称（“长五”）与核心词
      if (w.length >= 5 && /^[\u3400-\u9fff]+$/.test(w)) {
        push(w.slice(0, 2));
        push(w.slice(0, 4));
      }
      // 常见中文序号实体简称（如“长征五号”→“长五”）：仅匹配“X征Y号”类固定缩略不引入泛词
      const abbr = w.match(/^([\u3400-\u9fff])征([一二三四五六七八九十\d]+)号$/);
      if (abbr) push(abbr[1] + abbr[2]);
    }
  }
  return out.slice(0, 20);
}
