// 事实核验三档来源。规则与候选由调用方提供，匹配与选源均为纯函数。
import { eventNames } from "./event-fact.js";
import { VERIFY } from "./constants.js";
import { hostMatches, hostOf, registrableDomain, similarity, tierFor } from "./sources.js";
import { hasMention, isPublisherEntity, metricKeysOf, normaliseText, sameNamedObject, siblingMentions } from "./claim-context.js";

const USER_AREA = /(?:^|\/)(?:forum|forums|bbs|blog|community|comments?|ask|opinion|profile|user|author|wenda)(?:\/|$)/i;
const COMPARATIVE = /行业.{0,6}(?:最佳|领先|第一)|全网.{0,6}(?:最快|最强)|实测|跑分|基准测试|负载|(?:更长|更快|优于|优胜|领先于)|领先.{0,8}%|[提升降低]+.{0,8}%|compared\s+(?:to|with)|\bbenchmark\b/i;
const CREDIT = /(?:(?:^|[\s（【\[(。；;])(?:本文(?:转载|转自|来源)|稿件来源|原文(?:来源|出处)?|文章来源|转载自|转自|来源|供稿|source)\s*[：:]?\s*|(?<!图片|配图|插图|视频|音频|封面|图|非|无)(?:本文(?:转载|转自|来源)|稿件来源|原文(?:来源|出处)?|文章来源|转载自|转自|来源|供稿)\s*[：:]\s*)/giu;
export function compileFactSources(tiers) {
  const rules = [];
  const publishers = new Map();
  const agencyPublishers = new Map();
  for (const [tier, entries] of Object.entries(tiers)) {
    for (const entry of entries) {
      if (!/^(?:[a-z0-9-]+\.)+[a-z0-9-]+$/.test(entry.host) || !entry.scope || !entry.reason ||
          (Number(tier) < 3 && !entry.publisher && entry.category !== "agency_fallback")) throw new TypeError("核验来源名单规则不完整：" + entry.host);
      const rule = {
        ...entry,
        tier: Number(tier),
        id: tier + ":" + entry.host + (entry.path ? ":" + entry.path : ""),
        path: entry.path ? new RegExp(entry.path, "i") : null,
        title: entry.title ? new RegExp(entry.title, "i") : null,
        claim: entry.claim ? new RegExp(entry.claim, "i") : null,
        exclude: entry.exclude ? new RegExp(entry.exclude, "i") : null,
      };
      rules.push(rule);
      for (const name of entry.aliases ?? []) publishers.set(name.toLowerCase(), entry.publisher);
      if (Number(tier) === 1 && entry.category !== "vendor" && entry.publisher) {
        agencyPublishers.set(entry.publisher.toLowerCase(), entry.publisher);
        for (const name of entry.aliases ?? []) agencyPublishers.set(name.toLowerCase(), entry.publisher);
      }
    }
  }
  rules.sort((a, b) => b.host.length - a.host.length || Number(Boolean(b.path)) - Number(Boolean(a.path)) || a.tier - b.tier);
  const aliases = [...publishers].sort((a, b) => b[0].length - a[0].length);
  const agencyAliases = [...agencyPublishers].sort((a, b) => b[0].length - a[0].length);
  return { rules: rules.filter((rule) => rule.category !== "agency_fallback"), aliases, agencyAliases,
    fallback: rules.filter((rule) => rule.category === "agency_fallback") };
}

function creditedPublisher(material, aliases) {
  for (const match of material.toLowerCase().matchAll(CREDIT)) {
    const credit = material.toLowerCase().slice(match.index + match[0].length).replace(/^[《「『“]/, "");
    const hit = aliases.find(([alias]) => credit.startsWith(alias) && /^(?:$|[\s.,，、。！!：:；;）)】\]》」”／/｜|]|\d{1,4}[月日年]|(?:编辑|责编|记者)[：:])/.test(credit.slice(alias.length)));
    if (hit) return hit[1];
  }
  return null;
}

function datelinePublisher(material, aliases) {
  const text = material.toLowerCase();
  for (const [alias, name] of aliases) {
    if (alias.length < 2) continue;
    let from = 0;
    while (from < text.length) {
      const at = text.indexOf(alias, from);
      if (at < 0) break;
      from = at + alias.length;
      const before = at === 0 ? "" : text[at - 1];
      if (before && !/[\s【\[「『“（(：:，,。；;｜|]/.test(before)) continue;
      const after = text.slice(at + alias.length, at + alias.length + 24);
      if (/^(?:[\p{Script=Han}]{0,6}\s*(?:\d{1,2}\s*月\s*\d{1,2}\s*日)?\s*(?:电|讯|消息)|(?:\s*\d{1,2}\s*月\s*\d{1,2}\s*日)?\s*(?:电|讯|消息))(?:$|[\s，,。：:（(\[【])/u.test(after)) {
        return name;
      }
    }
  }
  return null;
}

function reportedPublisher(material, aliases) {
  const text = material.toLowerCase();
  for (const [alias, name] of aliases) {
    const at = text.indexOf("据" + alias);
    if (at >= 0 && /^(?:报道|发布|公布|的(?:统计公报|调查报告|原始文件))/.test(text.slice(at + 1 + alias.length))) return name;
  }
  return null;
}

const NON_EDITORIAL_MARK = /小编|宝妈|点击上方|关注我们|蓝字|网传|据网友|听说|爆料称/;
function headlineAgencyPublisher(title, material, agencyAliases) {
  if (!title || NON_EDITORIAL_MARK.test(material)) return null;
  const head = title.trim().replace(/^[【\[「『“\s]+/, "").toLowerCase();
  if (!head) return null;
  const hit = agencyAliases.find(([alias]) => head.startsWith(alias) && /^\s*[：:]/.test(head.slice(alias.length)));
  return hit ? hit[1] : null;
}

// 导语/开篇权威机构引述句式（仅限一档官方机构，且限定前 180 字与无营销号话术）：
// 覆盖「从国家税务总局获悉」「国家税务总局最新数据显示」「生态环境部今日向媒体公布了」等高频新闻导语。
const LEAD_AGENCY_TAIL = /^(?:(?:近日|今日|今天|昨日|日前|最新|\d{1,2}\s*月\s*\d{1,2}\s*日|\d{1,2}\s*日)?\s*(?:向媒体|对外|正式|联合)?(?:发布|公布|印发|披露|通报)(?:了)?(?:的)?(?:最新)?(?:数据|消息|公报|报告|统计|公告|通知|标准)?|(?:最新|官方)?数据(?:显示|表明)|(?:发布|公布|披露)的(?:最新)?数据(?:显示|表明))/u;
function leadAgencyPublisher(material, agencyAliases) {
  if (!material || NON_EDITORIAL_MARK.test(material)) return null;
  const lead = material.slice(0, 180).toLowerCase();
  for (const [alias, name] of agencyAliases) {
    if (alias.length < 2) continue;
    let from = 0;
    while (from < lead.length) {
      const at = lead.indexOf(alias, from);
      if (at < 0) break;
      from = at + alias.length;
      const before = at === 0 ? "" : lead[at - 1];
      const after = lead.slice(at + alias.length, at + alias.length + 28);
      if (before === "从" && /^(?:获悉|了解到)/.test(after)) return name;
      if ((!before || /[\s【\[「『“（(：:，,。；;｜|]/.test(before)) && LEAD_AGENCY_TAIL.test(after)) {
        return name;
      }
    }
  }
  return null;
}

const matchedHost = (host, rule) => rule.suffix ? hostMatches(host, rule.host) : host === rule.host;
const applies = (rule, { path, title, context }) => (!rule.path || rule.path.test(path))
  && (!rule.exclude || !rule.exclude.test(path)) && (!rule.title || rule.title.test(title))
  && (!rule.claim || rule.claim.test(context));

function identifyOrigin(material, catalog, sourceUrl, title = "") {
  const explicit = creditedPublisher(material, catalog.aliases);
  if (explicit) return explicit;
  for (const [, original] of material.matchAll(/(?:原文链接|原文地址|来源链接)\s*[：:]\s*(https?:\/\/[^\s<>，。；、）)]+)/gi)) {
    if (original === sourceUrl) continue;
    const originalHost = hostOf(original);
    if (!originalHost) continue;
    const rule = catalog.rules.find((entry) => matchedHost(originalHost, entry) && entry.tier < 3 && !entry.attribution);
    if (rule) return rule.publisher;
    return registrableDomain(originalHost);
  }
  const dateline = datelinePublisher(material, catalog.aliases);
  if (dateline) return dateline;
  const reported = reportedPublisher(material, catalog.aliases);
  if (reported) return reported;
  return headlineAgencyPublisher(title, material, catalog.agencyAliases ?? []);
}

function sourceInfo(tier, publisher, group, rule, reason, scope, origin, extra = {}) {
  return { tier, publisher, group, rule, reason, scope, ...(origin ? { origin } : {}), ...extra };
}

// 维基百科正文条目（非讨论/分类/文件等命名空间），仅用于非时效学科/科普断言的条件升档。
const WIKI_NAMESPACE = /^(?:(?:Talk|User(?:\s+talk)?|Wikipedia(?:\s+talk)?|Help(?:\s+talk)?|Category(?:\s+talk)?|File(?:\s+talk)?|Template(?:\s+talk)?|Portal(?:\s+talk)?|Module(?:\s+talk)?|Special)|(?:讨论|对话|用户(?:讨论)?|维基百科(?:讨论)?|帮助(?:讨论)?|分类(?:讨论)?|文件(?:讨论)?|模板(?:讨论)?|主题(?:讨论)?|模块(?:讨论)?|特殊)):/i;
function isEncyclopediaArticlePath(host, path) {
  if (!hostMatches(host, "wikipedia.org")) return false;
  if (!/^\/wiki\//.test(path)) return false;
  let article = path.slice("/wiki/".length);
  try {
    article = decodeURIComponent(article);
  } catch {
    // 非法百分号编码保持原文判断
  }
  return Boolean(article) && !WIKI_NAMESPACE.test(article);
}

const LOCAL_SCOPE_MARK = /(?:全省|本省|我省|全市|本市|我市|全区|本区|我区|全县|本县|我县)/u;
const CENTRAL_ACTION_MARK = /(?:发布|印发|通知|公告|公报|政策|标准|解读|实施|调整|公布|文件|全文)/u;
const NATIONAL_STANDARD_RE = /\bGB(?:\/T)?\s*\d{3,5}-\d{4}\b/i;

export function factSourceFor(source, claim, catalog, options = {}) {
  const host = hostOf(source?.url);
  const group = registrableDomain(host);
  const title = String(source?.title ?? "");
  const material = [title, String(source?.snippet ?? ""), String(source?.attribution_hint ?? "")].filter(Boolean).join(" ");
  const context = [claim?.text, claim?.context?.entity, claim?.context?.trim, claim?.context?.title, ...(claim?.context?.qualifiers ?? [])].filter(Boolean).join(" ");
  if (!host) return sourceInfo(3, null, "", null, "无有效公开链接", null);
  const u = new URL(source.url);
  const path = u.pathname;
  const registered = catalog.rules.filter((rule) => matchedHost(host, rule));
  const candidates = registered.filter((rule) => applies(rule, { path, title, context }));
  // 匹配到具体主机时，栏目未命中也不向父域借档。
  const rule = candidates.find((entry) => entry.host === registered[0]?.host);
  const publisher = rule?.publisher ?? registered[0]?.publisher ?? null;
  const origin = identifyOrigin(material, catalog, source.url, title);
  const fromOther = origin && origin !== publisher ? origin : null;
  if (rule?.tier === 1 && !fromOther && !USER_AREA.test(path) &&
      (rule.category !== "vendor" || !COMPARATIVE.test(context))) {
    return sourceInfo(1, publisher, publisher, rule.id, rule.reason, rule.scope, null);
  }
  if (rule?.tier === 2 && (!USER_AREA.test(path) || rule.path)) {
    const resolvedOrigin = origin ?? (rule.attribution ? leadAgencyPublisher(material, catalog.agencyAliases ?? []) : null);
    const resolvedFromOther = resolvedOrigin && resolvedOrigin !== publisher ? resolvedOrigin : null;
    if (!rule.attribution || (resolvedOrigin && catalog.aliases.some(([, known]) => known === resolvedOrigin))) {
      return sourceInfo(2, publisher, resolvedOrigin ?? publisher, rule.id, rule.reason, rule.scope, resolvedFromOther,
        { ...(rule.encyclopedia ? { encyclopedia: true } : {}), ...(rule.answer_bank ? { answer_bank: true } : {}), ...(rule.textbook ? { textbook: true } : {}),
          ...(rule.science_ref ? { science_ref: true } : {}), ...(rule.course_platform ? { course_platform: true } : {}) });
    }
  }
  // 非时效学科/科普断言：维基百科正文条目有条件提升到二档，并标记来源类别供聚合层封顶与弹窗控制。
  if (options.timeless === true && isEncyclopediaArticlePath(host, path)) {
    return sourceInfo(2, "维基百科", "维基百科", "2:conditional:wikipedia.org",
      "非时效学科/科普断言，维基百科正文条目按条件升为二档", "非时效学科或科普事实的百科参考条目", null,
      { conditional_encyclopedia: true, encyclopedia: true });
  }
  const agency = catalog.fallback.find((entry) => matchedHost(host, entry) && host !== entry.host);
  // 表外机构只给职责与地域经材料显式对应的原始公开记录；转发中央政策或国家标准归入二档并按原机构归组。
  const namedAgency = title.match(/^([\p{Script=Han}]{2,24}(?:人民法院|公安局|统计局|人民政府|管理局|委员会))[：:（(\s]/u)?.[1];
  if (!registered.length && agency && applies(agency, { path, title, context }) &&
      namedAgency && hasMention(context, namedAgency) && !origin && !USER_AREA.test(path)) {
    return sourceInfo(1, namedAgency, namedAgency, agency.id, agency.reason, agency.scope, null);
  }
  if (!registered.length && agency && !USER_AREA.test(path) && !LOCAL_SCOPE_MARK.test(material)) {
    const agencyList = catalog.agencyAliases ?? [];
    const originAgency = origin && agencyList.some(([, known]) => known === origin) ? origin : null;
    const lowered = material.toLowerCase();
    const mentionedAgency = agencyList.find(([alias]) => lowered.includes(alias))?.[1] ?? null;
    const stdMatch = material.match(NATIONAL_STANDARD_RE)?.[0]?.toUpperCase().replace(/\s+/g, " ") ?? null;
    const centralOrigin = originAgency
      ?? (mentionedAgency && (mentionedAgency === "中国政府网" || CENTRAL_ACTION_MARK.test(material)) ? mentionedAgency : null)
      ?? (stdMatch && CENTRAL_ACTION_MARK.test(material) ? stdMatch : null);
    if (centralOrigin) {
      return sourceInfo(2, namedAgency ?? group, centralOrigin, agency.id, "政府机构渠道转发中央政策或国家标准，按原发布机构归组", "转发的中央政策、部委通知或国家标准", centralOrigin);
    }
  }
  const reason = rule?.tier === 3 ? rule.reason
    : registered.length ? "页面栏目、出处或断言范围未满足名单规则"
      : agency ? "政府机构渠道，原始发布与职责范围待核实" : "未命中可核实的来源规则";
  return sourceInfo(3, publisher, origin ?? publisher ?? group, rule?.id ?? registered[0]?.id ?? null, reason, rule?.scope ?? null, fromOther);
}

// 只衡量材料是否覆盖要核对的对象、条件和谓词。比较数值去掉，单位和版本标识保留。
const YEARS = /\b(?:19|20)\d{2}(?=年|\b)/g;
const VERSIONS = /(?:\b(?:v|python\s*)|(?![\d.]))\d+\.\d+(?:\.\d+)?(?=\s*(?:版本|版|起支持|开始支持|引入|\b(?![.\d%]|\s*[a-z])))/gi;
const COV_CJK_DIGITS = Object.freeze({ 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 });
const COV_UNIT_WORDS = "尼特|英寸|寸|小时|分钟|秒|瓦时|毫安时|毫安|吉赫兹|兆赫兹|赫兹|纳米|吉字节|毫秒|公里|千米|米|公斤|千克|克|万|亿|元|吨|台|辆|核|线程|毫米|度|伏|瓦|倍";
const COV_SPOKEN_UNIT_RE = new RegExp("([零〇一二两三四五六七八九十百千]{1,8})\\s*(?=" + COV_UNIT_WORDS + ")", "g");
const COV_LATIN_GEN_RE = /([a-z]{2,})\s*([一二三四五六七八九十]{1,2})(?=$|[\s的版款代系列]|[^\u3400-\u9fff])/gi;
const COV_STOP_CHARS = /[的了是在有和与及或把被将比从到很也都就还又而且那这为以于之]+/g;

function covParseCjkInt(run) {
  if (!run) return null;
  if (run.length === 1) return run === "十" ? 10 : (COV_CJK_DIGITS[run] ?? null);
  if (!/[十百千]/.test(run)) return null;
  let total = 0;
  let current = null;
  const units = { 千: 1000, 百: 100, 十: 10 };
  for (const ch of run) {
    if (Object.hasOwn(COV_CJK_DIGITS, ch)) current = COV_CJK_DIGITS[ch];
    else if (Object.hasOwn(units, ch)) {
      total += (current === null ? (ch === "十" ? 1 : 0) : current) * units[ch];
      current = null;
    } else return null;
  }
  if (current !== null) total += current;
  return Number.isSafeInteger(total) ? total : null;
}

// 仅用于选源覆盖率打分：将口语中文年份、小数版本号、型号代次与常见单位数词归一为阿拉伯数字。
function normaliseSpokenForCoverage(value) {
  let out = normaliseText(value);
  if (!out) return "";
  out = out.replace(/([零〇一二三四五六七八九]{4})(?=年)/g, (m, digits) =>
    [...digits].map((ch) => COV_CJK_DIGITS[ch]).join(""));
  out = out.replace(/([零〇一二两三四五六七八九十百千]{1,6})点([零〇一二三四五六七八九十]{1,3})(?![分钟半])/g, (m, intRaw, fracRaw) => {
    const intVal = covParseCjkInt(intRaw);
    if (intVal === null) return m;
    if (fracRaw.includes("十")) {
      const fracVal = covParseCjkInt(fracRaw);
      return fracVal === null ? m : `${intVal}.${fracVal}`;
    }
    const digits = [...fracRaw].map((ch) => COV_CJK_DIGITS[ch]);
    return digits.some((d) => d === undefined) ? m : `${intVal}.${digits.join("")}`;
  });
  out = out.replace(COV_LATIN_GEN_RE, (m, prefix, numRaw) => {
    const numVal = covParseCjkInt(numRaw);
    return numVal === null ? m : `${prefix} ${numVal}`;
  });
  out = out.replace(COV_SPOKEN_UNIT_RE, (m, numRaw) => {
    const numVal = covParseCjkInt(numRaw);
    return numVal === null ? m : String(numVal);
  });
  return out;
}

const CANONICAL_UNIT_RULES = Object.freeze([
  ["nit", /(?:\d+(?:\.\d+)?\s*)?(?:尼特|(?<![a-z])nits?\b)/gi],
  ["wh", /(?:\d+(?:\.\d+)?\s*)?(?:瓦时|(?<![a-z])wh\b)/gi],
  ["mah", /(?:\d+(?:\.\d+)?\s*)?(?:毫安时|(?<![a-z])mah\b)/gi],
  ["ghz", /(?:\d+(?:\.\d+)?\s*)?(?:吉赫兹|(?<![a-z])ghz\b)/gi],
  ["mhz", /(?:\d+(?:\.\d+)?\s*)?(?:兆赫兹|(?<![a-z])mhz\b)/gi],
  ["nm", /(?:\d+(?:\.\d+)?\s*)?(?:纳米|(?<![a-z0-9])nm\b)/gi],
  ["pp", /(?:\d+(?:\.\d+)?\s*)?(?:个?百分点)/gi],
  ["bp", /(?:\d+(?:\.\d+)?\s*)?(?:基点|(?<![a-z0-9])bps?\b)/gi],
  ["nmi", /(?:\d+(?:\.\d+)?\s*)?海里/gi],
  ["gb", /(?:\d+(?:\.\d+)?\s*)?(?:吉字节|(?:\d+(?:\.\d+)?\s*)(?<![a-z])gb\b)/gi],
  ["gbps", /(?:\d+(?:\.\d+)?\s*)?(?<![a-z])gbps\b/gi],
  ["inch", /(?:\d+(?:\.\d+)?\s*)?(?:英寸|(?<![a-z0-9])inch(?:es)?\b|\d+(?:\.\d+)?\s*寸(?!步))/gi],
  ["pct", /(?:\d+(?:\.\d+)?\s*[%％]|百分之)/gi],
  ["hz", /\d+(?:\.\d+)?\s*(?:(?<![吉兆])赫兹|(?<![a-zmg])hz\b)/gi],
  ["tb", /\d+(?:\.\d+)?\s*(?<![a-z])tb\b/gi],
  ["w", /\d+(?:\.\d+)?\s*(?:瓦(?!时)|(?<![a-z])w(?![ha-z]))/gi],
  ["ms", /\d+(?:\.\d+)?\s*(?:毫秒|(?<![a-z])ms\b)/gi],
  ["hour", /\d+(?:\.\d+)?\s*(?:小时|(?<![a-z0-9])hours?\b)/gi],
  ["km", /\d+(?:\.\d+)?\s*(?:千米|公里|(?<![a-z])km\b)/gi],
  ["mm", /\d+(?:\.\d+)?\s*(?:毫米|(?<![a-z])mm\b)/gi],
  ["kg", /\d+(?:\.\d+)?\s*(?:公斤|千克|(?<![a-z])kg\b)/gi],
  ["g", /\d+(?:\.\d+)?\s*(?<![千])克/gi],
  ["core", /\d+(?:\.\d+)?\s*核/gi],
  ["thread", /\d+(?:\.\d+)?\s*线程/gi],
  ["num_unit", /\d+(?:\.\d+)?\s*(‰|毫安|万|亿|人|名|位|元|吨|米|分钟|秒|天|岁|台|辆|件|例|条|倍)/gi],
]);

function extractCanonicalUnits(text) {
  const out = new Set();
  for (const [key, pattern] of CANONICAL_UNIT_RULES) {
    pattern.lastIndex = 0;
    if (key === "num_unit") {
      for (const m of text.matchAll(pattern)) out.add(m[1].toLowerCase());
    } else if (pattern.test(text)) {
      out.add(key);
    }
  }
  return out;
}

function claimTermRecall(normClaim, searchable) {
  const terms = new Set();
  for (const tok of normClaim.match(/[a-z0-9]+(?:[._-][a-z0-9]+)*/gi) ?? []) {
    if (tok.length >= 2) terms.add(tok.toLowerCase());
  }
  const stripped = normClaim.replace(/[a-z0-9._-]+/gi, " ").replace(COV_STOP_CHARS, " ");
  for (const chunk of stripped.match(/[\u3400-\u9fff]{2,}/g) ?? []) {
    if (chunk.length <= 4) terms.add(chunk);
    else {
      for (let i = 0; i <= chunk.length - 2; i += 1) terms.add(chunk.slice(i, i + 2));
    }
  }
  if (!terms.size) return 0;
  let hits = 0;
  for (const term of terms) if (searchable.includes(term)) hits += 1;
  return hits / terms.size;
}

const unique = (items) => [...new Set(items.filter(Boolean))];
const evidenceWords = (value) => normaliseText(value).toLowerCase().replace(/\d+(?:\.\d+)*/g, " ");
const matched = (text, target) => hasMention(text, target) || (/[\p{Script=Han}]/u.test(target) && text.includes(target));

function coverageOf(source, claim) {
  const text = normaliseSpokenForCoverage(claim?.text ?? "");
  const title = normaliseSpokenForCoverage(source.title);
  const snippet = normaliseSpokenForCoverage(source.snippet);
  const material = [title, snippet].join(" ");
  const entity = claim?.context?.entity;
  const identities = unique([
    entity && !isPublisherEntity(entity, text) ? entity : null,
    ...(claim?.context?.aliases ?? []),
    ...(Array.isArray(claim?.context?.en_aliases)
      ? claim.context.en_aliases.filter((value) => typeof value === "string")
      : []),
    claim?.context?.homophone_correction?.corrected ?? null,
    ...(claim?.context?.event ? eventNames(claim.context.event) : []),
    ...(claim?.plan?.anchors ?? []).filter((a) => a.kind === "entity" || a.kind === "model").map((a) => a.quote),
  ]);
  const versions = text.match(VERSIONS) ?? [];
  const resolvedYearValues = Object.values(claim?.context?.resolved_years ?? {})
    .flatMap((y) => [y, String(y).replace(/年$/, "")]);
  const conditions = unique([
    ...(claim?.context?.qualifiers ?? []),
    ...(claim?.plan?.anchors ?? []).filter((a) => a.kind === "year" || a.kind === "condition").flatMap((a) => (
      a.kind === "year" && a.resolved ? [a.resolved, String(a.resolved).replace(/年$/, "")] : [a.quote]
    )),
    ...resolvedYearValues,
    ...(text.match(YEARS) ?? []),
    ...versions,
  ]).filter((value) => !/^\d+(?:\.\d+)?$/.test(value) || /^(?:19|20)\d{2}$/.test(value) || versions.includes(value))
    .filter((value) => !/^\d+(?:\.\d+)?\s*(?:%|‰|万|亿|人|条|元|[a-z]+)$/i.test(value));
  const keys = metricKeysOf("", text);
  const units = extractCanonicalUnits(text);
  const searchable = material.toLowerCase();
  const inMaterial = (word) => matched(searchable, String(word).toLowerCase());
  const objectCount = identities.filter(inMaterial).length;
  const sameFamilyOther = identities.some((id) => !hasMention(material, id) &&
    siblingMentions(material, id).some((other) => !sameNamedObject(other, id)));
  const fit = sameFamilyOther ? -1 : objectCount;
  const conditionCount = conditions.filter(inMaterial).length;
  const materialUnits = extractCanonicalUnits(material);
  let unitHits = 0;
  for (const unit of units) if (materialUnits.has(unit)) unitHits += 1;
  const metric = keys.filter(inMaterial).length + unitHits;
  const predicate = evidenceWords(text);
  const needs = evidenceWords([claim?.plan?.evidence_needed, claim?.plan?.question].filter(Boolean).join(" "));
  const segments = [title, ...snippet.split(/[。！？；;\n,，]+/)].map(evidenceWords).filter(Boolean);
  const segmentOverlap = segments.length
    ? Math.max(...segments.map((line) => Math.max(similarity(predicate, line), similarity(needs, line))))
    : 0;
  const overlap = Math.max(segmentOverlap, claimTermRecall(text, searchable) * 0.85);
  return [fit, conditionCount, metric, overlap];
}

const compareUrl = (a, b) => a.url < b.url ? -1 : a.url > b.url ? 1 : 0;
const representativeOrder = (a, b) => b.coverage[0] - a.coverage[0] || b.coverage[1] - a.coverage[1]
  || b.coverage[2] - a.coverage[2] || b.coverage[3] - a.coverage[3]
  || a.fact_source.tier - b.fact_source.tier
  || Number(Boolean(a.fact_source.origin)) - Number(Boolean(b.fact_source.origin))
  || a.rank - b.rank || compareUrl(a, b);

// 原件归组可用于选源和送判后的计票。引文必须够长，免得短参数相同就误认为转载。
export function sameFactOrigin(a, b, threshold = VERIFY.thresholds.similarityJaccard) {
  if (a.fact_source?.group && a.fact_source.group === b.fact_source?.group) return true;
  const normalized = (value) => normaliseText(value).replace(/[\p{P}\p{S}\s]/gu, "").toLowerCase();
  const qa = normalized(a.quote);
  const qb = normalized(b.quote);
  if (qa.length >= 24 && qb.length >= 24 && (qa.includes(qb) || qb.includes(qa))) return true;
  const left = normalized(a.title + " " + (a.snippet ?? ""));
  const right = normalized(b.title + " " + (b.snippet ?? ""));
  return Math.min(left.length, right.length) >= 16 && similarity(left, right) >= threshold;
}

export function selectFactSources(results, claim, catalog, options = {}) {
  const thresholds = { ...VERIFY.thresholds, ...options.thresholds };
  const dropped = { same_site: 0, similar: 0, invalid: 0, limit: 0 };
  const omitted = [];
  const candidates = [];
  (Array.isArray(results) ? results : []).forEach((r, rank) => {
    const host = hostOf(r?.url);
    if (!host || !r?.title) { dropped.invalid += 1; return; }
    const source = {
      title: String(r.title), url: String(r.url), snippet: String(r.snippet ?? ""),
      site: String(r.site ?? registrableDomain(host)), published_at: r.published_at ?? null,
      tier: tierFor(r, claim), fact_source: factSourceFor(r, claim, catalog, options), rank,
    };
    candidates.push({ ...source, coverage: coverageOf(source, claim) });
  });

  const ranked = candidates.sort(representativeOrder);
  const judged = [];
  const related = [];
  // 先保留可送判的代表，参考链接跳过已有代表的转载。
  // 同一 tier 1 官方站点的不同独立文档（URL 不同且低相似度）不破坏选源 1 组 1 代表契约，
  // 而是记录到 alternates，供摘要层无法判定时进入正文补查择优使用。
  const alternates = [];
  const normalizedDoc = (item) => normaliseText((item.title ?? "") + " " + (item.snippet ?? "")).replace(/[\p{P}\p{S}\s]/gu, "").toLowerCase();
  const isDistinctTier1Doc = (kept, source) => {
    if (kept.fact_source?.tier !== 1 || source.fact_source?.tier !== 1) return false;
    if (!kept.fact_source?.group || kept.fact_source.group !== source.fact_source?.group) return false;
    if (kept.url === source.url) return false;
    return similarity(normalizedDoc(kept), normalizedDoc(source)) < 0.35;
  };
  for (const { coverage, ...source } of [...ranked.filter((r) => r.fact_source.tier < 3), ...ranked.filter((r) => r.fact_source.tier === 3)]) {
    const low = source.fact_source.tier === 3;
    const list = low ? related : judged;
    const limit = low ? thresholds.maxRelatedLinks : thresholds.maxJudgedSources;
    const same = (low ? [...judged, ...related] : judged).find((kept) => sameFactOrigin(kept, source, thresholds.similarityJaccard));
    const reason = same ? (same.fact_source.group === source.fact_source.group ? "same_site" : "similar") : list.length >= limit ? "limit" : null;
    if (reason) {
      dropped[reason] += 1;
      omitted.push({ url: source.url, fact_source: source.fact_source, reason, representative_url: same?.url ?? null });
      if (!low && reason === "same_site" && same && isDistinctTier1Doc(same, source)) {
        alternates.push({ ...source, representative_url: same.url });
      }
    } else list.push(source);
  }
  return { judged: judged.map((source, i) => ({ ...source, source_id: "s" + (i + 1) })), related, dropped, omitted, alternates };
}

// 宽召回只补空位，优先保留常规结果。三档线索单独交给查询规划，不能进入立场判断。
export function selectVerificationCandidates(results, alternatives, claim, catalog, options = {}) {
  const selected = selectFactSources(results, claim, catalog, options);
  const leads = [...selected.related];
  const extra = [];
  const limit = Math.min(VERIFY.thresholds.maxSupplementarySources, VERIFY.thresholds.maxJudgedSources - selected.judged.length);
  if (alternatives?.length) {
    const pool = mergeSearchResults(results, alternatives).slice(mergeSearchResults(results, []).length);
    const more = selectFactSources(pool, claim, catalog, { ...options, thresholds: { maxJudgedSources: pool.length } });
    for (const source of more.judged) {
      if (extra.length >= limit) break;
      if (selected.judged.some((s) => sameFactOrigin(s, source))) continue;
      const candidate = { ...source, source_id: "s" + (selected.judged.length + 1) };
      selected.judged.push(candidate);
      extra.push(candidate.url);
    }
    for (const source of more.related) {
      if (![...selected.judged, ...leads].some((s) => sameFactOrigin(s, source))) leads.push(source);
    }
  }
  const leadSources = leads.slice(0, 4);
  return { ...selected, extra, leadSources, leads: leadSources.map(({ title, snippet }) => ({ title, snippet })) };
}

// 首轮百科参考里紧跟中文对象的学名/外文名，供英文二轮检索做逐字可回溯的别名。
// 宁缺毋滥：只从白名单站点的标题与摘要前 150 字抽取，术语必须逐字出现在原文里。
const LEAD_ENGLISH_SITES = ["wikipedia.org", "baike.baidu.com", "zgbk.com", "baike.sogou.com", "kepuchina.cn"];
const LEAD_LABEL = /^(?:学名|拉丁名|英文名?|英语|外文名?|简称|又称|即|English|Latin)\s*[：:]\s*/i;
const LEAD_CITATION = /^[A-Z][a-z]+(?:\s+et\s+al\.?)?,?\s*(?:18|19|20)\d{2}$/;
const LEAD_LATIN = /^[\p{Script=Latin}0-9\s'’.-]+$/u;
const LEAD_ABBREVIATION = /^[A-Z]{2,5}$/;

function cleanLeadEnglishCandidate(raw) {
  const whole = String(raw ?? "").trim().replace(/^["'“”‘’\s]+|["'“”‘’\s]+$/g, "");
  if (!whole || LEAD_CITATION.test(whole)) return [];
  const segments = whole.split(/[;；,，]/);
  const out = [];
  for (const segment of segments) {
    let term = segment.trim().replace(/^["'“”‘’\s]+|["'“”‘’\s]+$/g, "");
    term = term.replace(LEAD_LABEL, "").trim();
    if (!term || term.length < 4 || term.length > 48) continue;
    if (LEAD_CITATION.test(term) || LEAD_ABBREVIATION.test(term)) continue;
    const chars = [...term].length;
    if (chars < 4 || chars > 48) continue;
    if (!LEAD_LATIN.test(term)) continue;
    if (!/[A-Za-z]{3,}/.test(asciiFold(term))) continue;
    out.push(term);
  }
  return out;
}

function asciiFold(term) {
  return term.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").trim();
}

export function extractLeadEnglishTerms(related, entity) {
  const name = typeof entity === "string" ? entity.trim() : "";
  if (!name) return [];
  const terms = [];
  const seen = new Set();
  const push = (term) => {
    const folded = asciiFold(term);
    for (const value of [term, folded]) {
      if (!value || seen.has(value)) continue;
      seen.add(value);
      terms.push(value);
    }
  };
  const list = (Array.isArray(related) ? related : []).filter((source) => {
    const host = hostOf(source?.url);
    return Boolean(host) && LEAD_ENGLISH_SITES.some((site) => hostMatches(host, site));
  }).slice(0, 4);
  for (const source of list) {
    const text = `${String(source.title ?? "")} ${String(source.snippet ?? "")}`.replace(/\s+/g, " ").trim();
    if (!text) continue;
    const excerpt = [...text].slice(0, 150).join("");
    const found = [];
    // 1) 紧跟在中文对象后 0–6 个字符内的括号内容
    let from = 0;
    while (from < excerpt.length) {
      const at = excerpt.indexOf(name, from);
      if (at < 0) break;
      from = at + name.length;
      const tail = excerpt.slice(from, from + 90);
      const bracket = tail.match(/^[^（(]{0,6}[（(]([^（）()]{2,80})[)）]/);
      if (bracket) found.push(...cleanLeadEnglishCandidate(bracket[1]));
    }
    // 2) 明确的学名/外文名标签
    for (const match of excerpt.matchAll(/(?:学名|拉丁名|英文名?|英语|外文名?|English|Latin)\s*[：:]\s*([^，。；;,\n()（）]{2,60})/gi)) {
      found.push(...cleanLeadEnglishCandidate(match[1]));
    }
    for (const term of found) {
      if (!excerpt.includes(term)) continue; // 必须逐字回溯到首轮百科原文
      push(term);
    }
  }
  return terms;
}

// 追踪参数不改变页面内容；其余查询参数（如 ?id=/aid/bvid/v/p/page）保留并规范化排序，避免独立文章被误判为同一篇。
const TRACKING_QUERY_PARAMS = new Set([
  "from", "spm", "vd_source", "share_source", "share_medium", "share_plat", "share_tag", "share_times",
  "unique_k", "bbid", "buvid", "trackid", "track_id",
]);
const isTrackingParam = (name) => /^utm_/i.test(name) || TRACKING_QUERY_PARAMS.has(name.toLowerCase());

// 同一 URL（忽略尾斜杠、www.、追踪参数，保留其余查询参数）只留第一次出现的，保持主服务商的结果在前
export function mergeSearchResults(a, b) {
  const seen = new Set();
  const out = [];
  for (const r of [...(a ?? []), ...(b ?? [])]) {
    let key = r?.url ?? "";
    try {
      const u = new URL(key);
      const params = [...u.searchParams.entries()]
        .filter(([name]) => !isTrackingParam(name))
        .sort(([an, av], [bn, bv]) => an.localeCompare(bn) || av.localeCompare(bv));
      const query = params.length ? "?" + new URLSearchParams(params).toString() : "";
      key = u.hostname.replace(/^www\./, "") + u.pathname.replace(/\/+$/, "") + query;
    } catch {
      // 非法 URL 交给选源函数处理
    }
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
}
