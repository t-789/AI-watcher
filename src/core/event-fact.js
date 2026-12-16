// 单一事件的逐字槽位。时间状语的位置、阶段副词和原文中的切分点决定边界，
// 动作保留完整谓语（包括宾语），不要求它出现在预设动词表中。
const CALENDAR = /(?<!\d)((?:19|20)\d{2}|(?:一九|二[零〇])[零〇一二三四五六七八九]{2})\s*年(?:\s*(\d{1,2}|[一二三四五六七八九十]{1,3})\s*月(?:\s*(\d{1,2}|[一二三四五六七八九十]{1,3})\s*[日号])?)?|(?<!\d)((?:19|20)\d{2})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)/gu;
const STAGE = /全面|正式|首次|第一次|开始|初步|逐步|陆续|再次|重新|相继|率先|最终|部分|提前|恢复|停止|宣布|获准|完成/u;
const UNCERTAIN = /并未|并非|没有|未曾|尚未|否认|不曾|并不|据称|传言|如果|计划于|预计|拟于|有望|可能|将于|截至|以来|周年|纪念日|[?？]/u;
const compact = (s) => s.replace(/\s+/gu, "");
const clean = (s) => s.trim().replace(/[。！!]$/u, "").trim();
const verbKey = (s) => compact(s).replace(/了$/u, "");
const localTime = /当地时间|北京时间|UTC|GMT|协调世界时|格林尼治时间/iu;

function numeral(s) {
  if (!s) return null;
  const digits = s.replace(/[零〇一二三四五六七八九]/gu, (c) => String("零一二三四五六七八九".indexOf(c === "〇" ? "零" : c)));
  if (!digits.includes("十")) return Number(digits);
  const pair = /^(\d)?十(\d)?$/u.exec(digits);
  return pair ? Number(pair[1] ?? 1) * 10 + Number(pair[2] ?? 0) : NaN;
}

function calendar(match) {
  const [y, m, d] = (match[1] ? match.slice(1, 4) : match.slice(4)).map(numeral);
  const dt = new Date(Date.UTC(y, (m ?? 1) - 1, d ?? 1));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() + 1 !== (m ?? 1) || dt.getUTCDate() !== (d ?? 1)) return null;
  return dt.toISOString().slice(0, d ? 10 : m ? 7 : 4);
}

function splitPredicate(phrase, names, hint) {
  const boundary = STAGE.exec(phrase);
  let at = boundary?.index ?? -1;
  if (at < 2 && typeof hint === "string" && hint.length >= 2 && phrase.endsWith(hint)) at = phrase.length - hint.length;
  if (at < 2) {
    const candidates = [...new Set(names.filter((name) => typeof name === "string" && name.length >= 2 &&
      phrase.startsWith(name) && phrase.length >= name.length + 2))];
    if (candidates.length !== 1) return null;
    at = candidates[0].length;
  }
  return [phrase.slice(0, at).trim(), phrase.slice(at).trim()];
}

export function eventFact(value, names = [], hint = null) {
  if (typeof value !== "string") return null;
  const text = clean(value);
  const dates = [...text.matchAll(CALENDAR)];
  if (dates.length !== 1 || UNCERTAIN.test(text) || /[。；;！!\n]/u.test(text)) return null;
  const [match] = dates;
  const time = calendar(match);
  if (!time) return null;
  const left = text.slice(0, match.index).trim().replace(localTime, "").trim();
  const right = text.slice(match.index + match[0].length).replace(/^\s*[,，]?\s*/u, "").replace(/^[（(](?:当地时间|北京时间|UTC|GMT)[）)]/iu, "").trim();
  let parts;
  if (/^(?:在|于)?$/u.test(left)) {
    parts = splitPredicate(right, names, hint);
  } else if (!right) {
    parts = splitPredicate(left.replace(/(?:的)?(?:日期|时间)?(?:是在|是|为|在|于)$/u, "").trim(), names, hint);
  } else if (/(?:在|于)$/u.test(left) || names.includes(left)) {
    parts = [left.replace(/[在于]$/u, "").trim(), right];
  }
  if (!parts) return null;
  const [subject, action] = parts;
  if (subject.length < 2 || subject.length > 48 || action.length < 2 || action.length > 40 ||
      /[，,、：:；;。%％]|(?:并且|随后|而后|同时|分别)/u.test(subject + action) ||
      /^(?:该|这个|那个|此次|这次|他|她|据|由于|从)/u.test(subject) ||
      /(?:将|未|不|没|拟|自|至|到|的时间|的日期)$/u.test(subject) ||
      /^(?:不|未|没|拟|将|或|才|前|后|时|起至|和|与|到|至|的|是|为|[0-9])/u.test(action)) return null;
  return { subject, action, date: match[0], time };
}

// 同一专名词干的近义类别仅在阶段限定一致时使用。无阶段的起点不得借此合并。
// 其他名称须由输入里明确的简称、又称关系提供。
export function eventNames(fact, aliases = []) {
  const names = new Set([fact.subject, ...aliases]);
  const pair = /^([\p{Script=Han}]{2,16})(战争|冲突)$/u.exec(fact.subject);
  if (pair && /^全面(?:爆发|升级)了?$/u.test(fact.action)) {
    names.add(pair[1] + (pair[2] === "战争" ? "冲突" : "战争"));
  }
  return [...names];
}

// 支持引文可补出原句未指定的受众，不能覆盖原句已指定的对象，也不能用来证明反驳。
function sameAction(fact, candidate, stance) {
  const target = verbKey(fact.action);
  const observed = verbKey(candidate.action);
  if (observed === target) return true;
  if (stance !== "support") return false;
  // 只允许同一专名、同一全面阶段的成对改述。不能由相近措辞推出日期矛盾。
  if (fact.subject !== candidate.subject && eventNames(fact).includes(candidate.subject) &&
      eventNames(candidate).includes(fact.subject)) {
    const phase = (name) => name.endsWith("战争") ? "全面爆发" : "全面升级";
    return target === phase(fact.subject) && observed === phase(candidate.subject);
  }
  if (/向|对|给|为|仅|限/u.test(target)) return false;
  const modifier = STAGE.exec(target);
  const prefix = modifier?.index === 0 ? modifier[0] : "";
  const predicate = target.slice(prefix.length);
  if (predicate.length < 2 || !observed.startsWith(prefix) || !observed.endsWith(predicate)) return false;
  return /^(?:面向|向|对)(?:公众|社会|大众|全社会|社会公众)$/u.test(observed.slice(prefix.length, -predicate.length));
}

export function eventKey(fact) {
  return [fact.subject, verbKey(fact.action), fact.time];
}

// 通用单字国别/地区简称映射，用于双边或多边公共事件（如俄乌/巴以/中美）的参与方视角绑定。
const BILATERAL_ENTITY_MAP = Object.freeze({
  俄: ["俄罗斯", "俄方", "俄军", "俄总统", "俄宣布", "与俄"],
  乌: ["乌克兰", "乌方", "乌军", "乌总统", "乌全境", "乌领空", "在乌"],
  美: ["美国", "美方", "美军", "美总统"],
  中: ["中国", "中方", "中国政府"],
  以: ["以色列", "以方", "以军"],
  巴: ["巴勒斯坦", "巴基斯坦", "巴方"],
  朝: ["朝鲜", "朝方", "朝军"],
  韩: ["韩国", "韩方", "韩军"],
  日: ["日本", "日方"],
  印: ["印度", "印方", "印军"],
  伊: ["伊朗", "伊方", "伊拉克"],
  英: ["英国", "英方"],
  法: ["法国", "法方"],
  德: ["德国", "德方"],
});

const BARE_MD = /(?<!\d)(\d{1,2}|[一二三四五六七八九十]{1,3})\s*月\s*(\d{1,2}|[一二三四五六七八九十]{1,3})\s*[日号]/gu;
const YEAR_ONLY = /(?<!\d)((?:19|20)\d{2}|(?:一九|二[零〇])[零〇一二三四五六七八九]{2})\s*年/gu;
const ONSET_ACTION = /(?:爆发|升级|打响|开战|开打|启动|开启|开始|实施|封城|停运|生效|落地|发动|发起|签署|成立|开业|上市|着陆|登月|发射|升空)/u;
const PERSPECTIVE_TRIGGER = /(?:发起|发动|开展|开始|启动|展开|实施|颁布|下令|签署|决定.{0,14}(?:发起|发动|开展|开始|启动|实施)|宣布.{0,14}(?:进入|开展|发起|发动|实施|断交|动员|停运|关闭|封锁|征收|加征)|进入(?:战时状态|紧急状态|全面)|特别军事行动|全面军事动员|戒严|断交|空袭|大规模袭击|全面进攻|暂停运营|关闭.{0,8}通道|着陆|发射|升空|生效)/u;
const CONFLICTING_PHASE = /(?:局部(?:升级|冲突)|小规模|零星|仍在持续|持续进行|继续进行|停火协议|局势缓和)/u;
const RIVAL_EVENT_SUBJECT = /(?:其他冲突|其他战争|另一个机构|另一场|另一家)/u;

function contextYears(text) {
  const years = new Set();
  for (const m of String(text ?? "").matchAll(YEAR_ONLY)) {
    const y = numeral(m[1]);
    if (Number.isInteger(y) && y >= 1900 && y <= 2099) years.add(y);
  }
  return [...years];
}

function datesInSentence(sentence, fallbackYear = null) {
  const out = [];
  const spans = [];
  for (const m of sentence.matchAll(CALENDAR)) {
    const time = calendar(m);
    if (!time) continue;
    spans.push([m.index, m.index + m[0].length]);
    out.push({ time, raw: m[0], index: m.index });
  }
  if (fallbackYear) {
    for (const m of sentence.matchAll(BARE_MD)) {
      if (spans.some(([s, e]) => m.index >= s && m.index < e)) continue;
      const month = numeral(m[1]);
      const day = numeral(m[2]);
      const dt = new Date(Date.UTC(fallbackYear, month - 1, day));
      if (dt.getUTCFullYear() !== fallbackYear || dt.getUTCMonth() + 1 !== month || dt.getUTCDate() !== day) continue;
      out.push({ time: dt.toISOString().slice(0, 10), raw: m[0], index: m.index, inferredYear: true });
    }
  }
  return out.sort((a, b) => a.index - b.index);
}

function eventAnchorTerms(fact, aliases = []) {
  const terms = new Set(eventNames(fact, aliases));
  const macro = /^([\p{Script=Han}]{2,12})(战争|冲突|危机|贸易战|局势|事件|案)$/u.exec(fact.subject);
  if (macro) {
    const stem = macro[1];
    for (const suffix of ["战争", "冲突", "危机", "局势", "战事"]) terms.add(stem + suffix);
  }
  return [...terms];
}

function participantSignals(fact) {
  const bilateral = /^([\p{Script=Han}])([\p{Script=Han}])(战争|冲突|贸易战|危机|谈判|关系|峰会)$/u.exec(fact.subject);
  if (bilateral) {
    const left = BILATERAL_ENTITY_MAP[bilateral[1]] ?? [];
    const right = BILATERAL_ENTITY_MAP[bilateral[2]] ?? [];
    return [...new Set([...left, ...right])];
  }
  const single = /^([\p{Script=Han}A-Za-z0-9]{2,12})(?:封城|事件|案|任务|行动|危机|冲突|战争)$/u.exec(fact.subject);
  return single ? [single[1]] : [];
}

function matchEventPerspective(fact, quote, aliases, context) {
  if (!context || typeof context !== "object") return null;
  const quoteText = String(quote ?? "").trim();
  if (!quoteText || UNCERTAIN.test(quoteText) || RIVAL_EVENT_SUBJECT.test(quoteText)) return null;
  if (/^全面/u.test(fact.action) && CONFLICTING_PHASE.test(quoteText)) return null;
  if (!ONSET_ACTION.test(fact.action)) return null;

  // 1) 来源级事件锚定：必须由来源标题或含上下文的材料锚定，不能只靠裸单句引文自身。
  const title = String(context.title ?? "").trim();
  const extraMaterials = [context.snippet, context.body, ...(Array.isArray(context.materials) ? context.materials : [])]
    .map((v) => String(v ?? "").trim())
    .filter((v) => v && v !== quoteText);
  const anchorPool = [title, ...extraMaterials].filter(Boolean).join(" ");
  if (!anchorPool) return null;
  const anchorTerms = eventAnchorTerms(fact, aliases);
  if (!anchorTerms.some((term) => anchorPool.includes(term))) return null;

  // 2) 若引文直接以事件主体为主语但写了矛盾动作/弱化阶段（无参与方触发动作），仍应拒绝。
  const names = eventNames(fact, aliases);
  const targetYear = Number(fact.time.slice(0, 4));
  // 裸月日继承年份：仅接受引文本身或来源标题/摘要上下文明确写出目标年份且在标题中无年份冲突时。
  const quoteYears = contextYears(quoteText);
  const titleYears = contextYears(title);
  const poolYears = contextYears(anchorPool);
  let fallbackYear = null;
  if (quoteYears.length === 1) fallbackYear = quoteYears[0];
  else if (!quoteYears.length && titleYears.length === 1 && titleYears[0] === targetYear) fallbackYear = targetYear;
  else if (!quoteYears.length && !titleYears.length && poolYears.includes(targetYear) && poolYears.length === 1) fallbackYear = targetYear;

  const allDates = datesInSentence(quoteText, fallbackYear);
  const matchedDates = allDates.filter((d) => d.time.startsWith(fact.time));
  if (!matchedDates.length || matchedDates.length !== allDates.length) return null;
  if (allDates.some((d) => d.time.length < fact.time.length)) return null;
  if (/次日|翌日|第二天|前一天/u.test(quoteText)) return null;

  // 3) 检查命中目标日期的句子是否包含参与方实体和实质触发行动。
  const signals = participantSignals(fact);
  const sentences = quoteText.split(/[。；;！!\n]/u).map((s) => s.trim()).filter(Boolean);
  let dateSentenceMatched = false;
  let foundSignal = null;
  for (const sentence of sentences) {
    if (UNCERTAIN.test(sentence)) continue;
    const sDates = datesInSentence(sentence, fallbackYear);
    if (!sDates.some((d) => d.time.startsWith(fact.time))) continue;
    // 如果这一句本身是 "<事件名>于<日期>爆发" 这类直接弱化阶段句且不含参与方行动，不放行。
    const directWeak = names.some((n) => sentence.includes(n)) && !PERSPECTIVE_TRIGGER.test(sentence);
    if (directWeak) return null;
    const sig = signals.find((token) => sentence.includes(token));
    if (sig && PERSPECTIVE_TRIGGER.test(sentence)) {
      dateSentenceMatched = true;
      foundSignal = sig;
      break;
    }
  }
  if (!dateSentenceMatched) return null;

  const given = typeof context.subject === "string" ? context.subject.trim() : "";
  const resolvedSubject = (given && quoteText.includes(given) && !CALENDAR.test(given))
    ? given
    : (names.find((n) => quoteText.includes(n)) ?? foundSignal);
  CALENDAR.lastIndex = 0;
  if (!resolvedSubject) return null;
  return { subject: resolvedSubject, basis: "event_anchored" };
}

// 每个候选子句独立解析。日期前置允许一个逗号，其他分句不能补主体、谓语或日期。
// support 在满足来源事件锚定、精确日期与参与方触发行动时，支持从直接参与方视角印证同一事件。
export function matchEvent(fact, quote, stance, aliases = [], context = null) {
  const names = stance === "support" ? eventNames(fact, aliases) : [fact.subject, ...aliases];
  const rows = [];
  const quoteText = String(quote ?? "");
  const titleYears = context?.title ? contextYears(context.title) : [];
  const targetYear = Number(fact.time.slice(0, 4));
  const fallbackYear = stance === "support" && !contextYears(quoteText).length && titleYears.length === 1 && titleYears[0] === targetYear
    ? targetYear : null;
  for (const sentence of quoteText.split(/[。；;！!\n]/u)) {
    if (UNCERTAIN.test(sentence)) continue;
    const clauses = sentence.split(/[,，]/u);
    for (let i = 0; i < clauses.length; i++) {
      let clause = clauses[i].trim();
      let date = [...clause.matchAll(CALENDAR)][0];
      if (!date && fallbackYear) {
        const bare = [...clause.matchAll(BARE_MD)][0];
        if (bare) {
          clause = clause.slice(0, bare.index) + fallbackYear + "年" + clause.slice(bare.index);
          date = [...clause.matchAll(CALENDAR)][0];
        }
      }
      const front = date && /^(?:在|于)?$/u.test(clause.slice(0, date.index).replace(localTime, "").trim()) &&
        date.index + date[0].length === clause.length;
      const candidate = eventFact(front ? clause + "，" + (clauses[i + 1] ?? "") : clause, names);
      if (candidate && names.includes(candidate.subject) && sameAction(fact, candidate, stance)) rows.push(candidate);
    }
  }
  const same = rows.filter((r) => r.time.startsWith(fact.time));
  if (stance === "support" && same.length && same.length === rows.length) return { subject: same[0].subject };
  if (stance === "contradict" && !same.length && rows.length === 1) {
    const [other] = rows;
    const near = fact.time.length === 10 && localTime.test(quoteText) && Math.abs(Date.parse(other.time) - Date.parse(fact.time)) <= 86400000;
    if (other.time.length >= fact.time.length && !near) return { subject: other.subject };
  }
  if (stance === "support" && !rows.length && context) {
    const perspective = matchEventPerspective(fact, quoteText, aliases, context);
    if (perspective) return perspective;
  }
  const anchorPool = [quoteText, context?.title ?? ""].join(" ");
  return { reason: names.some((name) => anchorPool.includes(name)) ? "event_date_mismatch" : "subject_mismatch" };
}

// 只从待核原句取值。日期和包含谓语的旧主体可以纠正，独立的对象约束不得被替换。
export function claimEvent({ text, kind, context, plan, action } = {}, anchors = []) {
  if ((kind && !["event", "time"].includes(kind)) || context?.referent || context?.focus_year) return null;
  const names = [context?.entity, ...(plan?.anchors ?? []), ...anchors].flatMap((a) =>
    typeof a === "string" ? [a] : a?.kind === "entity" ? [a.quote] : []).filter(Boolean);
  const fact = eventFact(text, names, action ?? context?.event?.action);
  if (!fact || !/\p{Script=Han}/u.test(fact.subject) ||
      /[A-Za-z].*(?:\d|[一二三四五六七八九]点)|[0-9]+(?:万|亿|元|人|吨|件)|[=％%]/u.test(fact.subject) ||
      /[0-9%％]|同比|环比|增长|下降|达到|超过|大约|约为|营收|总计|合计/u.test(fact.action)) return null;
  if (names.some((n) => !fact.date.includes(n) && !fact.action.includes(n) && !(text.includes(n) && n.includes(fact.subject)) && !fact.subject.includes(n) &&
      !context?.aliases?.includes(n) && !eventNames(fact).includes(n))) return null;
  return fact;
}
