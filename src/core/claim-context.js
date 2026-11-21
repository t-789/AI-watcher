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

// ---- 有界归一 1：区域前缀是条件，不是对象身份（「中国嫦娥6号」与「嫦娥六号」是同一任务）----
// 只认下表里的区域词；别名只收语言上的同指写法（我国/中国大陆/全国）。
// 「全国」按中文统计口径指本国；若同一材料里出现别的国家（如「韩国统计厅…全国」），
// 仍按"另一个地域"判冲突（scope.mismatched），不会两边都算中国。
const REGION_ALIASES = Object.freeze({
  中国: ["中国", "我国", "中国大陆", "全国"],
  韩国: ["韩国", "南韩", "大韩民国"],
  日本: ["日本"],
  美国: ["美国", "美利坚"],
  英国: ["英国"],
  德国: ["德国"],
  法国: ["法国"],
  俄罗斯: ["俄罗斯", "俄国"],
  印度: ["印度"],
  欧盟: ["欧盟", "欧洲联盟"],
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
// 没写 = unknown（不自动认定一致）。只有年份与地域有可靠的"明确冲突"判据，其余保持 unknown。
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

// ---- 条件分项（地域/年份/指标/数值/单位）----
// 计划第 2 步要求「分别绑定地域、年份、指标、数值及单位」。这里是纯登记：谁出现、谁缺席、谁疑似转写差异。
const QUANTITY_RE = /(\d+(?:\.\d+)?)\s*(万|亿|‰|%|％|人|名|位|元|块|吨|公斤|千克|克|公里|千米|米|秒|分钟|小时|天|岁|台|辆|条|件|次|倍|个百分点)/g;
const COUNT_SUFFIX = /^\s*(公斤|千克|公里|千米|分钟|小时|对(?!比|照|应|于|象)|人|名|位|个|户|元|块|吨|克|米|秒|天|岁|台|辆|条|件|次)/;

function displayedUnit(unit, after) {
  return /^(?:万|亿)$/.test(unit) ? unit + (after.match(COUNT_SUFFIX)?.[1] ?? "") : unit;
}
const METRIC_NOUN_RE = /(?:结婚|离婚)登记|[\u4e00-\u9fff]{2,8}(?:人口|人数|率|数量|总量|产值|面积|比重|增速|增幅|规模|均价)/g;

// 断言里带单位的数值（"954万"、"6.77‰"）：只有这类才算"统计资料"，硬件参数（mAh/Hz）走原路径。
export function claimValues(claimText) {
  const text = normaliseText(claimText).replace(/\s+/g, "");
  return [...text.matchAll(QUANTITY_RE)].map((m) => ({ number: m[1], unit: m[2], raw: m[0] }));
}

// 指标词的核心：去掉「全年/全国/累计」这类修饰，再取「标记词 + 前两个字」。
export function metricKey(value) {
  const core = normaliseText(value).replace(/^(?:全年|全国|我国|今年|去年|年度|累计|总计|上年|同比)/, "");
  const tail = core.match(/([\u4e00-\u9fff]{2})(人口|人数|率|数量|总量|产值|面积|比重|增速|增幅|规模|均价)$/);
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

// 数值归属最近的**前置**指标名词（计划第 2 步的"逐项绑定"）：只看数值前面，且只取最近的那个。
// 取窗口里全部指标名词会把下一句的"总人口""死亡人口"也算成并列，平白否掉正确归属。
function metricBefore(text, index, window = 30) {
  const hay = normaliseText(text);
  const slice = hay.slice(Math.max(0, index - window), index);
  const hits = [...slice.matchAll(METRIC_NOUN_RE)];
  if (!hits.length) return null;
  const noun = hits[hits.length - 1][0];
  return { noun, key: metricKey(noun) };
}

// 数值必须按**完整数字+单位**比对：`54万` 不能从 `954万` 里截出来，`6.77` 也不能从 `66.77` 里截出来。
const REGEX_SPECIAL = "\\^$.*+?()[]{}|";
const escapeRegex = (part) => [...part].map((ch) => (REGEX_SPECIAL.includes(ch) ? "\\" + ch : ch)).join("");
function valueOccurrences(text, value) {
  const hay = normaliseText(text);
  // 数字与单位之间允许空白（"882 万人" 是同一处证据），但整个数值与单位必须对上。
  const pattern = new RegExp(escapeRegex(value.number) + "\\s*" + escapeRegex(value.unit), "g");
  const out = [];
  for (const match of hay.matchAll(pattern)) {
    const before = match.index > 0 ? hay[match.index - 1] : "";
    const after = hay[match.index + match[0].length] ?? "";
    if (before && /[0-9.]/.test(before)) continue; // 前面还是数字：954万 里的 54万
    if (after && /[0-9万亿]/.test(after)) continue;
    out.push({ index: match.index, unit: displayedUnit(value.unit, hay.slice(match.index + match[0].length)) });
  }
  return out;
}

// 统计资料的逐项绑定：指标必须出现；每个带单位的数值要么落在同一指标旁边，要么至少不与别的指标并列。
// 返回 { ok, reason }：指标缺席 = 缺证据（scope_unknown）；数值挂到别的指标 = 对不上（metric_mismatch）。
// 反驳用的"另一个数值"：必须落在同一对象/同一年/同一指标/同一单位上。
// 同一句里写着同一个数值、或者数值属于另一个年份（2023 年的 902 万）都不算。
export function numericRival({ quote, context = "", value, claimText = "", anchors = [], keys = [] } = {}) {
  const hay = normaliseText(quote);
  const claimNumbers = new Set(claimValues(claimText).map((entry) => entry.number));
  const claimYears = new Set([...anchorYearsIn(claimText)]);
  for (const anchor of normaliseAnchors(anchors)) for (const year of anchorYearsIn(anchor.quote)) claimYears.add(year);
  const claimRegion = scopeAnchorsOrIdentityRegion(anchors);
  for (const match of hay.matchAll(QUANTITY_RE)) {
    if (match[2] !== value.unit) continue;
    if (claimNumbers.has(match[1])) continue; // 同一个数值：不是反驳
    const before = match.index > 0 ? hay[match.index - 1] : "";
    if (before && /[0-9.]/.test(before)) continue;
    const clause = clauseOf(hay, match.index);
    const years = yearsIn(clause);
    if (claimYears.size && years.size && ![...years].some((year) => claimYears.has(year))) continue; // 另一个年份
    const near = metricBefore(hay, match.index);
    if (near && keys.length && !keys.includes(near.key)) continue; // 挂在别的指标上
    if (claimRegion && resolveRegion(claimRegion, clause, "").state === "mismatched") continue; // 分句讲的是另一个国家
    return { number: match[1], unit: match[2], clause };
  }
  return null;
}

// 让数值/地域断言对上：区域来自身份锚点（「中国」「韩国全国」都算）。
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
    const amounts = [...hay.matchAll(QUANTITY_RE)];
    const derived = [];
    for (let i = 1; i < amounts.length; i += 1) {
      const current = amounts[i - 1];
      const delta = amounts[i];
      if (RATIO_UNITS.has(current[2])) continue;
      if (currentClaim && (Number(current[1]) !== Number(currentClaim.number) || current[2] !== currentClaim.unit)) continue;
      if (deltaClaim && (Number(delta[1]) !== Number(deltaClaim.number) || delta[2] !== deltaClaim.unit)) continue;
      const end = current.index + current[0].length;
      const unit = displayedUnit(current[2], hay.slice(end));
      if (unit !== displayedUnit(delta[2], hay.slice(delta.index + delta[0].length))) continue;
      // 只取同一统计短语里的「本期数量 + 同比增减量」，禁止枚举碰巧算得上的两个数。
      const between = hay.slice(end, delta.index).trim().slice(unit.length - current[2].length).trim();
      const change = between.replace(/^[,，、\s]*/, "").match(COMPARISON);
      if (!change || change.index !== 0) continue;
      const prefix = clauseOf(hay, current.index).split(current[0])[0];
      if (!keys.some((key) => prefix.includes(key) || prefix.includes(key.slice(0, 2)))) continue;
      const changeAmount = Number(delta[1]);
      const sourceDecrease = DECREASE.test(change[1]);
      const base = Number(current[1]) + (sourceDecrease ? changeAmount : -changeAmount);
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

export function bindStatistic({ text, claimText, evidence = "", materials = [], subject = "", stance = "support", diff = null, anchors = [] } = {}) {
  const values = claimValues(claimText);
  if (!values.length) return { ok: true };
  const keys = metricKeysOf(subject, claimText);
  if (!keys.length) return { ok: true };
  const hay = normaliseText(text);
  const pool = normaliseText(evidence) || hay;
  // 指标是否出现：整体命中，或至少共享前两个字（「结婚人数」与「结婚登记…万对」是同一指标族）。
  const metricSeen = (text) => keys.some((key) => hasMention(text, key) || (key.length >= 3 && hasMention(text, key.slice(0, 2))));
  if (!metricSeen(hay) && !metricSeen(pool) && !hasMention(pool, subject)) {
    return { ok: false, reason: "metric_mismatch" };
  }
  // 反驳：断言里的数值本来就不该出现在材料里，但必须有**同对象、同年、同指标、同单位**的另一个数值，
  // 否则"来源写着 954 万、模型却判反驳"这种误判会直接进聚合（11/21 复核 P1）。
  if (stance === "contradict") {
    if (diff === "number") {
      const rival = values.map((value) => numericRival({ quote: hay, context: pool, value, claimText, anchors, keys })).find(Boolean);
      return rival ? { ok: true } : { ok: false, reason: "scope_unknown" };
    }
    const present = values.every((value) => valueOccurrences(pool, value).length > 0);
    return present ? { ok: true } : { ok: false, reason: "scope_unknown" };
  }
  let derived = null;
  let unitNote = null;
  const uncovered = [];
  let boundCount = 0;
  for (const value of values) {
    if (RATIO_UNITS.has(value.unit)) {
      const computed = derivedRatio([hay, ...materials], value, claimText, keys);
      if (computed?.note) { derived = computed; continue; }
      if (computed?.conflict) return { ok: false, reason: "ratio_mismatch" };
    }
    const found = valueOccurrences(pool, value).map((occ) => ({ ...occ, near: metricBefore(pool, occ.index) }));
    if (!found.length) {
      // 主体数值已经核上、只差一个"比去年少 N"的差值：记下缺哪半句，不推翻这条支持
      if (boundCount > 0 && isComparisonDelta(claimText, value)) { uncovered.push(value.raw); continue; }
      return { ok: false, reason: "scope_unknown" };
    }
    boundCount += 1;
    // 至少有一处出现是归属到断言自己的指标上的：挂在别的指标名下就是"对不上"。
    const clean = found.filter((occ) => !occ.near || keys.includes(occ.near.key));
    if (!clean.length) return { ok: false, reason: "metric_mismatch" };
    if (/^(?:万|亿)$/.test(value.unit)) {
      const spoken = displayedUnit(value.unit, claimText.replace(/\s+/g, "").split(value.raw)[1] ?? "");
      const named = clean.map((occ) => occ.unit).filter((unit) => unit !== value.unit);
      if (named.length && !named.includes(spoken)) {
        if (spoken !== value.unit) unitNote = "字幕单位为" + spoken + "，来源统计单位为" + named[0] + "，请对照原音";
        else if (/人数/.test(claimText) && named[0] === value.unit + "对") unitNote ??= "来源统计单位为" + named[0];
      }
    }
  }
  return { ok: true, ...(derived ? { derived } : {}), ...(uncovered.length ? { uncovered } : {}), ...(unitNote ? { unitNote } : {}) };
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

export function scopeReport(text, raw, options = {}) {
  const hay = normaliseText(text);
  // 年份可以来自来源自己的标题（"2024年出生人口数据公布"），地域则按分句/引文优先。
  const yearHay = normaliseText([hay, options.context].filter(Boolean).join(" "));
  const components = { region: [], year: [], unit: [], value: [], condition: [] };
  const years = yearsIn(yearHay);
  for (const anchor of scopeAnchors(raw)) {
    const bucket = isYearLike(anchor.quote) ? "year" : (isValueLike(anchor.quote) ? "value" : "unit");
    if (hasMention(hay, anchor.quote)) components[bucket].push({ quote: anchor.quote, state: "matched" });
    else if (isYearLike(anchor.quote) && anchorYearsIn(anchor.quote).size && years.size && [...years].some((year) => !anchorYearsIn(anchor.quote).has(year))) {
      components.year.push({ quote: anchor.quote, state: "mismatched" });
    } else {
      const near = transcriptionNear(hay, anchor.quote);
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

// 引文归属（docs/PLAN-VERIFY-IMPROVEMENTS §4 + 审核 F01/F05 + 11/21 来源匹配修复）：
//   对象：subject 与锚定对象是同一个专名（逐字 / 品牌省略 / 中文数字 / 政策限定词），
//         或锚定对象就在引文（或来源标题）里出现且 subject 没有引入新的身份特征；
//   指标：统计资料要逐项绑定地域/年份/指标/数值/单位，数值不能挂到材料里的别的指标上；
//   时点：断言讲"正在进行/将来"，来源讲"已完成"，只算覆盖了后来的结果（partial），不是支持；
//   条件明确冲突（另一个年份、另一个地域）不算一致。
export function bindQuote({ quote, subject, anchors = [], claimText = "", title = "", evidence = "", materials = [], stance = "support", diff = null } = {}) {
  const text = normaliseText(quote);
  const subjectText = normaliseText(subject);
  if (!text) return { ok: false, reason: "quote_subject_mismatch" };
  if (!subjectText) return { ok: false, reason: "quote_subject_mismatch" };
  const raw = Array.isArray(anchors) ? anchors : [];
  // 条件的"可追溯相邻上下文"= 引文 + 来源标题（都是这条来源自己写的字），不含整段摘要。
  const report = scopeReport(text, raw, { context: normaliseText(title), subject: subjectText });
  if (report.mismatched.length) return { ok: false, reason: "condition_mismatch" };

  // 区域前缀从身份锚点里拆出去：地域是条件，「中国嫦娥6号」的对象是「嫦娥6号」。
  const identity = [];
  for (const anchor of identityAnchors(raw)) {
    const { rest } = splitRegion(anchor.quote);
    if (rest && !identity.includes(rest)) identity.push(rest);
  }

  let basis = null;
  if (identity.length) {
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
    } else {
      return { ok: false, reason: "subject_mismatch" };
    }
  }

  const statistic = bindStatistic({ text, claimText, evidence, materials, subject: subjectText, stance, diff: typeof diff === "string" ? diff : null, anchors: raw });
  if (!statistic.ok) return { ok: false, reason: statistic.reason };

  let partial = false;
  if (!claimValues(claimText).length) {
    const mentioned = findMentions(text, subjectText);
    const numbers = numbersOf(claimText, subjectText);
    if (!mentioned.length) {
      // 标题辅助：只能用**来源自己的标题**补对象（title 参数由调用方传来源标题），
      // 且引文里没有别的对象、指标确实出现在引文里。
      const titleHasSubject = Boolean(normaliseText(title)) && findMentions(title, subjectText).length > 0;
      const bound = titleHasSubject && !competingMentions(text, subjectText, raw).length && numbers.some((n) => text.includes(n));
      if (!bound) return { ok: false, reason: "quote_subject_mismatch" };
      basis = basis ?? "title";
    } else if (competingMentions(text, subjectText, raw).length) {
      return { ok: false, reason: "ambiguous_subject" };
    } else if (numbers.length && numbers.some((n) => text.includes(n)) && !numbers.some((n) => clauseOf(text, mentioned[0].index).includes(n))) {
      // 被采信的指标要在对象所在的证据跨度里：写在别的分句里就是归属不明
      return { ok: false, reason: "value_mismatch" };
    }
  } else if (competingMentions(text, subjectText, raw).length) {
    return { ok: false, reason: "ambiguous_subject" };
  }

  const claimState = temporalState(claimText);
  const sourceState = temporalState(text + " " + normaliseText(title));
  if (stateIncompatible(claimState, sourceState)) partial = true;
  // 排他性说法（未被触及/首次/唯一…）在材料里没有对应说法：只覆盖了对象，不足以算支持。
  if (exclusiveClaimUnbacked(claimText, text, { subject: subjectText, anchors: identity })) partial = true;

  if (statistic.derived) basis = basis ?? "derived_ratio";
  return {
    ok: true, reason: null,
    ...(basis ? { basis } : {}),
    ...(partial ? { partial: true } : {}),
    ...(statistic.derived ? { derived: statistic.derived } : {}),
    ...(statistic.uncovered?.length ? { uncovered: statistic.uncovered } : {}),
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
