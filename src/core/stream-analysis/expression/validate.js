// 表述层校验器：模型文本一律视为不可信输入。
//
// 2026-12-12 起分两步校验（与两次调用对应）：
//   · validateReadout —— 解读 + 依据：**按"主结论的名字必须出现"来判覆盖**，不再按 claim id 排队点名；
//   · validateOverview —— 概览（方向建议），单独判，坏了不影响解读是否可用。
//
// 职责不变：只做"能不能用"的判定，不改写、不补句、不补模板。

import {
  hitInternal, hitBanned, hasCausal, hasPresumptive, hasHedge,
  hasConnective, splitSentences, ADVICE_IN_READOUT, METRIC_WORDS, hasCnQuantity, causalWord,
  ANCHOR_WORDS, hasEmptyConnective, hitMeta, hitAnaphora, hasCnCount, CN_COUNT,
  NAME_BY_CLAIM, FORM_NAME,
} from "./vocab.js";
import { numberTokens } from "./format.js";
import { CATEGORIES } from "../../taxonomy.js";
import { verdictTextOk, findingTextOk } from "./conclusions.js";
import { closingTextOk } from "./closing.js";

const MAX_PARAS = 6;              // 只做防爆上限：四步结构是 4 段，多出来的按结构判废
const MAX_EVIDENCE_MAIN = 1;      // 每条主结论有且只有一条依据
const MAX_EVIDENCE_SUPPORT = 2;   // 支撑结论的依据最多两条（多了就变成清单）
/** 四步结构（2026-12-12 定稿）：①你实际做的 ②平台那边 ③对照 ④结论。 */
const STEP_COUNT = 4;
/** ④ 里不许出现的**心理诊断词**。
 *  2026-12-13（语域自检，对照 `counter/调优/voice-gold.json`）：原来把「等待 / 其实」也拦了，
 *  连带把用户指定的基准句「你在等的，其实是一条你愿意看下去的内容」判成 `inner_mind`。
 *  这两条是当时为"别替用户编心理"设的代理规则；现在机制块已由 `mechanism_ok` 守门（没料不许写），
 *  代理规则可以收回到它真正要拦的东西：
 *    · 诊断（上瘾 / 失控 / 沉迷 / 上钩 / 不知不觉）——我们没有这类证据；
 *    · 「以为」——替用户认定他"想错了"；
 *    · 「等下一条 / 等它给 / 等平台」——把"等"写成"供给会自己来"，那是平台意图。
 *  「你在等的，是一条愿意看下去的」不在此列：它说的是他一直在找什么，有依据（点开多、看到底少）。
 */
const INNER_MIND = /以为|不知不觉|上瘾|失控|沉迷|上钩|等(?:待)?(下一条|它给|平台)/;
const FUTURE = /会越|将会|以后会|将来|越来越/;
/** 机制块的可判信号。
 *  2026-12-13：原来只认「原因 / 造成 / 导致」，于是用户基准句的收口「三件事合起来：…」
 *  被判成 `mechanism_missing`。三个环节各写一句、末尾"三件事合起来"是更自然的写法，不该判废。 */
const MECHANISM_SIGNAL = /原因|造成|导致|三件事合起来/;
/** ② 里不许出现的平台意图词。 */
const PLATFORM_INTENT = /平台想|想让你|想留住|试图让你|故意/;
/** ③ 里不许出现的"下判断"构件（判断属于 ④）。 */
const CONTRAST_JUDGING = /实际发生的是|不是.{0,10}而是|一句话说|说白了|说到底/;
/** 对偶装饰（定稿 §5.1，「是A，而不是B」「没有…也没有…」）：为节奏凑出来的对仗，读着像文案。
 *  只在 ①②③ 判废——④ 的命名可以用它（定稿例 1 的命名就是「在翻，不是在挑」）。 */
const DUAL_DECOR = /不是[^。，]{0,10}而是|而不是|没有[^。，]{0,12}也没有/;
/** 「对不上」的判断（2026-12-13 真机 I13：空点型也写了「你想准备考试，可你点开的这些和你要准备的事对不上」）。
 *  2026-12-19：“没对上”是同一判断的变体，旧正则漏掉，导致 optional 状态也能在④写“没对上”。 */
const FALSE_MISMATCH = /对不上|没对上|不符|没达成|差了一截/;
/** P4 机制信号：P4 不再要求“三件事合起来/原因有三”，只认真正的解释词；旧路径仍保留旧信号。 */
const P4_MECHANISM_SIGNAL = /原因|造成|导致/;
/** P4 禁止的旧模板/旧状态句。不是禁词表：只拦已经从测试输出里确认会复发的整句构件。 */
const P4_TEMPLATE = /三件事合起来|其实还有没碰的选择|两边只有这一处没对上|它给过别的类.{0,20}(?:一直)?没(?:点开|碰)/;
/** P4 的“无事件”首句。不能用 optional/skim 状态补位。 */
const P4_NO_EVENT_LEAD = /没有.{0,8}(?:出现|能单独说|可以单独说|形成).{0,8}(?:情况|处境)|暂时没有.{0,8}(?:可说|可判断)|没有出现能单独说的/;
/** P4.1：机制原句至少这么长才算“整句照抄”；短于它的多是“你想……”这类必须出现的意图短语。 */
const P4_MECHANISM_COPY_MIN = 12;
/** P4 不再强制收口，也不允许用评价/总结句代替事件。 */
const P4_META = /最明显|最突出|最值得注意|最值得留意|总体来说|总的来看|总的来说|可以说/;
/** P4 语义重复：这些条件族若已在①②③出现，④不能再来一遍；除非它本身是这次实际事件的一部分。 */
const P4_CONDITION_FAMILIES = Object.freeze([
  { id: "other_categories", re: /它给过别的类|推过别的类|别的类.{0,6}(?:出现|给|推)|也有别的类|还有别的类/ },
  { id: "unopened", re: /一条都没(?:点开|碰|打开)|一直没点开|没有点开|一条都没碰/ },
  { id: "no_search", re: /没有自己搜|没自己搜|一次都没.{0,4}搜|没有一次.{0,4}搜|也没自己找|没有自己找/ },
  { id: "no_completion", re: /没有一条看到底|没看完|没有看完|没看到底|没有看到底|也没看到底|看到底的少|没真正看进去/ },
  { id: "fast_skip", re: /点开没多久就划走|点开就划走|几乎没有停|划得很快|翻得很快/ },
  { id: "follow_feed", re: /一直顺着|跟着推荐|没有自己挑|基本都来自它递|点的基本来自推荐|来自它推的|仍基本来自它/ },
  { id: "short", re: /它给的那些都很短|点开就是下一条|都很短|偏短|时长短/ },
]);
/** ② 里混进用户谓语。只拦两类真正会误导读者的：
 *   · 「你点开的…」（拿用户的行为当平台的事实说）；
 *   · 「点开的也跟着多了一点」（主语省了，读起来像平台在描述用户）。
 *  不拦「你一条都没点开」——那是平台列举之后的自然补充，定稿例 2 的 ② 就这么写。 */
const PLATFORM_LEAK = /你(点开|划|翻|看|搜|停)[了过]?的|(点开|划走)的?(也|又|跟着)(多|少)了/;

/** 结论名 → 结论 id。用来拦"凭空多出一条结论"（见 ghostConclusion）。 */
const NAME_TO_ID = new Map([
  ...Object.entries(NAME_BY_CLAIM),
  ...Object.entries(FORM_NAME),
].map(([id, name]) => [name, id]));
/** 这些名字本来就**不会**出现在事实单里，不算凭空多出：
 *  F3「类型集中」与 C10「供给集中」同义，`facts.js` 有意不进单（进两次等于同一句话说两遍）。 */
const GHOST_EXEMPT = new Set(["F3"]);

/** 这段里有没有"表里存在、但本次事实单里没有"的结论名。
 *  2026-12-12 真机第三批：I02（D9=off）、I09（D9=unknown）、N12（D9=unknown）三份解读都写成了
 *  「按你选的目标：…」——**C29 这次根本没判出来**，等于凭空多一条结论。
 *  L1 的 `forbidden: ["C29"]` 只管判定层，管不到表述层；校验器原来也只查"该出的出没出"，
 *  不查"不该出的出没出"。这一条补的就是后者。 */
function ghostConclusion(text, ids) {
  for (const [name, id] of NAME_TO_ID) {
    if (GHOST_EXEMPT.has(id) || ids.has(id)) continue;
    if (text.includes(name)) return name;
  }
  return null;
}

/** 类目名：判断句里的"看得见的事"至少要落到一个具体类目上。 */
const CAT_NAMES = CATEGORIES.filter((c) => c && c !== "其他");

/** ④ 开头的命名句不许是"你 + 谓语"——那会读成对这个人下判断。
 *  「你在等的，其实是一条你愿意看下去的内容」不算：那是"的"字名词化（"你在等的东西"），
 *  主语是那件事，不是他。2026-12-13 之前一律拦「你」开头，把用户基准句也拦了下来。 */
function namingReadsAsJudgement(verdict) {
  const m = /^你([^，。]{0,12})([，。：])/.exec(String(verdict ?? ""));
  if (!m) return false;
  return !/的$/.test(m[1]);
}

/** 这段有没有"看得见的事"：具体类目名，或时间参照/相对量词。
 *  没有的话就是空话——结论名在、事实没了（用户原话：词不达意、黏在一起）。 */
function hasAnchor(text, sheet) {
  const t = String(text ?? "");
  if (ANCHOR_WORDS.some((w) => t.includes(w))) return true;
  // 2026-12-12（输入减法）：`plan.dirs` 与 `coverage` 都是"计划方向"的产物，已删除。
  // 锚点只认固定类目表里的名字——那是平台侧唯一稳定的具体词。
  void sheet;
  for (const cat of CAT_NAMES) if (cat && t.includes(cat)) return true;
  return false;
}

/**
 * ④ 的"写开了没有"：按「。？！；」切，只算 ≥8 字的分句。
 * 用户给的示范句用「；」分开三个环节，按「。」数会把它判成 2 句——判据必须能通过示范本身。
 * 要求每个分句 ≥8 字，是为了防止「游戏多；知识少；生活无；就这样」四个短语凑够四条。
 */
function verdictClauses(text) {
  return splitSentences(String(text ?? "").replace(/；/g, "。")).filter((s) => s.length >= 8);
}

/** 同段内两句是否在说同一句话（3-gram Jaccard）：同义反复也要拦。 */
function trigrams(s) {
  const t = String(s ?? "").replace(/\s+/g, "");
  const set = new Set();
  for (let i = 0; i + 3 <= t.length; i += 1) set.add(t.slice(i, i + 3));
  return set;
}
function maxSelfSimilarity(text) {
  const sents = splitSentences(text).filter((s) => s.length >= 8);
  let best = 0;
  for (let i = 0; i < sents.length; i += 1) {
    const A = trigrams(sents[i]);
    for (let k = i + 1; k < sents.length; k += 1) {
      const B = trigrams(sents[k]);
      let inter = 0;
      for (const x of A) if (B.has(x)) inter += 1;
      const jac = A.size + B.size ? inter / (A.size + B.size - inter) : 0;
      if (jac > best) best = jac;
    }
  }
  return best;
}

/** 2-gram：用来抓同一句内部的换词重复（3-gram 对“同一类/连着/好几条”这种换序会漏）。 */
function bigrams(s) {
  const t = String(s ?? "").replace(/\s+/g, "");
  const set = new Set();
  for (let i = 0; i + 2 <= t.length; i += 1) set.add(t.slice(i, i + 2));
  return set;
}
/** 同一句里两个分句是否在说同一件事。只在 P4 使用，避免旧路径的示范句被误伤。 */
function clauseRepeat(text) {
  const clauses = String(text ?? "").replace(/\s+/g, "").split(/[，,。；;！？!?\n]/).filter((s) => s.length >= 6);
  for (let i = 0; i < clauses.length; i += 1) {
    const A = bigrams(clauses[i]);
    for (let k = i + 1; k < clauses.length; k += 1) {
      const B = bigrams(clauses[k]);
      if (!A.size || !B.size) continue;
      let inter = 0;
      for (const x of A) if (B.has(x)) inter += 1;
      const jac = inter / (A.size + B.size - inter);
      const small = Math.min(A.size, B.size);
      const containment = small >= 6 ? inter / small : 0;
      if (jac >= 0.35 || containment >= 0.5) return true;
    }
  }
  return false;
}

/** P4 仅在生产事实单上开启（旧 fixed fixtures 没有 contract，继续走旧校验）。 */
function isP4(sheet) {
  return sheet?.conclusion_contract === true && sheet?.event_conclusion != null;
}

/** 只用于字面复制判定：去标点和空白，不改写实词。 */
function compactForMatch(value) {
  return String(value ?? "").replace(/[\s，。；、！？：,.!?;:'"“”‘’（）()【】\[\]《》<>—–-]/g, "");
}

/** 事件命题本身是“或者……”的析取时，整条照抄只是定义，不是这次成立的那一支。 */
function eventDefinitionLead(event, text) {
  const statement = String(event?.statement ?? "");
  if (!/或者|或是/.test(statement)) return false;
  const asOr = (v) => compactForMatch(v).replace(/或者|或是/g, "或");
  const needle = asOr(statement);
  return !!needle && asOr(text).includes(needle);
}

/** ④ 是否整句照抄了 mechanism.parts；若它不是这次事件本身的内容，就判为复制。 */
function mechanismCopyKind(sheet, text) {
  const parts = sheet?.stages?.verdict?.mechanism;
  if (!parts || typeof parts !== "object") return null;
  const ec = sheet?.event_conclusion ?? {};
  const events = [ec.core_event, ...(Array.isArray(ec.other_events) ? ec.other_events : [])].filter(Boolean);
  const eventText = events.map((e) => [e.name, e.statement, e.fact].filter(Boolean).join(" ")).join(" ");
  const hay = compactForMatch(text);
  const eventHay = compactForMatch(eventText);
  for (const [kind, part] of Object.entries(parts)) {
    const raw = typeof part === "string" ? part : part?.text;
    const needle = compactForMatch(raw);
    if (needle.length < P4_MECHANISM_COPY_MIN || !hay.includes(needle)) continue;
    if (eventHay.includes(needle)) continue;
    return kind;
  }
  return null;
}

/** 第④段第一句是否落到了实际事件上。 */
function eventLeadTextOk(event, text) {
  if (!event || !event.id) return false;
  if (findingTextOk(text, event.id)) return true;
  if (event.name && String(text ?? "").includes(event.name)) return true;
  // C29 的命题本身就可能是“推荐里同一类反复出现，你也没有越翻越快”这类状态向事实；
  // 首句原样说出来就是事件，不一定再补一句“对不上”。用命题包含关系兜底，避免把忠实表述判错。
  const norm = (v) => String(v ?? "").replace(/[。！？；，,\s]/g, "");
  const a = norm(text);
  const b = norm(event.statement);
  if (a && b && (a.includes(b) || b.includes(a))) return true;
  return false;
}

/** ④是否复述了①②③已经说过的条件；若该条件本身就是这次事件的一部分，放行。 */
function conditionRepeat(sheet, verdict, previous) {
  const ec = sheet?.event_conclusion ?? null;
  if (!ec) return null;
  const events = [ec.core_event, ...(Array.isArray(ec.other_events) ? ec.other_events : [])].filter(Boolean);
  const eventText = events.map((e) => [e.name, e.statement, e.fact].filter(Boolean).join(" ")).join(" ");
  for (const family of P4_CONDITION_FAMILIES) {
    if (!family.re.test(verdict)) continue;
    if (eventText && family.re.test(eventText)) continue;
    if (family.re.test(previous)) return family.id;
  }
  return null;
}

/** "清单式堆叠"的实测形态是**短句并排**（「游戏很多。知识很少。生活一条没有。」）。
 *  2026-12-12 真机 L1.5 第一批：`no_connective` 出现 15 次，**全部是长句成段被误判**——
 *  典型原句：「按你选的目标：这段时间推荐里同一类连着出现，而你看得并没有更快。同一类内容连着出现十几条，
 *  后半段停留时间跟前面持平。推荐贴着你在看的东西走，节奏没有变化。」三句各自都完整，读者不会觉得在念清单。
 *  所以只在句子偏短（并排堆着）时才强制连接词。阈值取 18 字：低于它是"短语罗列"，高于它是正常叙述。 */
const LIST_SENTENCE_CHARS = 18;
const avgSentenceChars = (sentences) => {
  const lens = sentences.map((s) => String(s).replace(/\s+/g, "").length).filter((n) => n > 0);
  return lens.length ? lens.reduce((a, b) => a + b, 0) / lens.length : 0;
};

/** 该结论允许出现的数字：它自己所有 stat 的数字并集。 */
function claimNumbers(entry) {
  const set = new Set();
  for (const s of entry.stats ?? []) for (const t of s.tokens ?? []) set.add(t);
  return set;
}

/** 解读里允许出现的数字：只来自"名字"（类目名；关键词/判据/排除项随输入减法删除）。 */
function nameDigits(sheet) {
  const set = new Set();
  const add = (s) => { for (const d of String(s ?? "").matchAll(/[0-9]+/g)) set.add(d[0]); };
  for (const cat of CAT_NAMES) add(cat);
  void sheet;
  return set;
}

function cleanText(value) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

/** 依据区的术语换人话。
 *  2026-12-12 真机：386 条依据里 144 条（37%）含"等效类目数 / 重合度 / 中位停留"这类内部词，
 *  用户看不懂。**只换说法，不动数字**——数字必须与 stats 原句一致，否则用户核对不上。 */
const EVIDENCE_WORDS = Object.freeze([
  ["等效类目数", "能看到的类目数"],
  ["可用类目数", "能看到的类目数"],
  ["中位停留", "停留时间"],
  ["中位发布时长", "发布时长"],
  ["重合的部分占", "两边重合的部分占"],
  ["同一位 UP 主占", "同一位作者占"],
]);
function humanizeEvidence(text) {
  let out = String(text ?? "");
  for (const [from, to] of EVIDENCE_WORDS) out = out.split(from).join(to);
  return out;
}

/**
 * 四步结构检查（2026-12-12 定稿 §2）：① 你实际做的 ② 平台那边 ③ 对照 ④ 结论。
 *
 * 只查"结构上能被指认"的东西——主语、顺序、④ 的三块、类目配额、机制块该不该有。
 * **不查措辞好坏**（那是抽读的事），也不查"某条结论有没有提到"（名字覆盖已废）。
 */
export function checkStages(readout, sheet) {
  const out = [];
  const list = Array.isArray(readout) ? readout.filter((p) => typeof p === "string" && p.trim()) : [];
  if (list.length < STEP_COUNT) {
    out.push({ where: "bundle", why: "steps_short:" + list.length });
    return out;
  }
  // 正好四段：第 5 段一定是"这些还说不清"这类补充，读者会以为整份说法有折扣（真机 P10/M04 两例）。
  if (list.length > STEP_COUNT) {
    out.push({ where: "bundle", why: "steps_long:" + list.length });
    return out;
  }
  const [did, platform, contrast, verdict] = list;

  // ① 主语必须是"你"：这一段讲的是用户自己做了什么。
  if (!/你/.test(did)) out.push({ where: "readout[0]", why: "did_subject_not_you" });
  // ② 主语必须是平台或"它"，且不许写平台意图。
  if (!/平台|它/.test(platform)) out.push({ where: "readout[1]", why: "platform_subject_missing" });
  if (PLATFORM_INTENT.test(platform)) out.push({ where: "readout[1]", why: "platform_intent" });
  // ③ 只讲关系：不许下判断、不许给名字。
  if (CONTRAST_JUDGING.test(contrast)) out.push({ where: "readout[2]", why: "contrast_judging" });

  // ④ 三块：命名 + 机制（有料时）+ 收口。机器只查"能被指认"的部分。
  // 2026-12-13（用户裁定）：写得太短就是没讲清楚。有机制时 ④ 至少 4 句
  // （命名 + 三条机制 + 收口；三条压成一句会被这里挡住）。
  //
  // 2026-12-14：**数法要能通过用户给的示范句本身**。用户那句是
  //   「造成这个现象的原因有三：一是…；二是…；三是…。三件事合起来：…」
  // ——三个环节用「；」分开，按「。」数只有 2 句，于是示范句自己被这条闸门判废
  // （`probe-voice` 的份级检查一直在报 `verdict_too_short`）。三个环节写成三个「；」分句
  // 本身就是"写开了"，所以这里按「。？！；」一起切，并要求每个分句 ≥8 字（防止四个短语凑数）。
  const p4 = isP4(sheet);
  const mechanismOk = sheet?.stages?.verdict?.mechanism_ok === true;
  const minVerdictSentences = p4 ? 1 : (mechanismOk ? 4 : 2);
  if (verdictClauses(verdict).length < minVerdictSentences) out.push({ where: "readout[3]", why: "verdict_too_short" });
  // P4 的④首句可能是“你想看的和它给的对不上”这种事件命题；旧“你+谓语”判法会误伤。
  if (!p4 && namingReadsAsJudgement(verdict)) out.push({ where: "readout[3]", why: "naming_subject_is_you" });
  if (INNER_MIND.test(verdict)) out.push({ where: "readout[3]", why: "inner_mind" });
  // 对不上型必须说出用户选的那一项（"你想放松…"），否则读者看不出谁跟谁对不上（真机第一批 20+ 份）。
  if (sheet?.stages?.verdict?.main_type === "mismatch") {
    const mode = sheet?.intent_form?.mode ?? null;
    const OPTION = {
      relax: /放松|松下来/, learn_event: /最近|新鲜|新的|发生了什么/,
      skill: /学会|上手|学一门/, exam: /考试|备考/, cure: /少刷|少看/,
    }[mode];
    if (OPTION && !OPTION.test(contrast) && !OPTION.test(verdict)) {
      out.push({ where: "readout[2]", why: "option_missing" });
    }
  }
  if (FUTURE.test(verdict)) out.push({ where: "readout[3]", why: "future_claim" });
  // 机制块：旧路径有料时必须写（含“三件事合起来”的旧信号）；P4 不强制，只禁止无料时硬写。
  if (!p4) {
    const hasMechanismText = MECHANISM_SIGNAL.test(verdict);
    if (mechanismOk && !hasMechanismText) out.push({ where: "readout[3]", why: "mechanism_missing" });
    if (!mechanismOk && hasMechanismText) out.push({ where: "readout[3]", why: "mechanism_not_allowed" });
  } else if (!mechanismOk && P4_MECHANISM_SIGNAL.test(verdict)) {
    out.push({ where: "readout[3]", why: "mechanism_not_allowed" });
  }

  // 类目：**只在 ③④ 判**，② 是唯一允许枚举的地方。
  // 2026-12-13 真机第一批（M01）：原来按"整份最多三个"判，把 ② 里正常的枚举
  // （「推给你的大半是生活、游戏、美食」+「它也推过知识、体育、音乐」= 6 个）整份判废。
  // 定稿 §6 例 2 的 ② 本身就点了 7 个类目——**分档规则管的是结论段，不是供给段**。
  const used = CAT_NAMES.filter((c) => c && list.join(" ").includes(c));
  if (CAT_NAMES.some((c) => c && (contrast.includes(c) || verdict.includes(c))) && used.length > 1) {
    out.push({ where: "readout[2]", why: "cats_in_verdict" });
  }

  // 2026-12-13 真机暴露的三类"结构没问题、话是错的"：
  // 1) 空点/可选项说"对不上"——那个判断这次没成立（I13）。
  const isMismatch = sheet?.stages?.verdict?.main_type === "mismatch";
  if (!isMismatch && FALSE_MISMATCH.test(contrast + " " + verdict)) {
    out.push({ where: "readout[2]", why: "false_mismatch" });
  }
  // 2) ② 里混进用户的谓语（「你点开的也多了」「它给的多，点开的也跟着多了一点」）。
  if (PLATFORM_LEAK.test(platform)) out.push({ where: "readout[1]", why: "platform_subject_leak" });
  // 3) ③ 和 ④ 说的是同一句话（命名和收口各来一遍）。
  if (crossRepeat(contrast, verdict)) out.push({ where: "readout[2]", why: "cross_repeat" });
  return out;
}

function crossRepeat(a, b) {
  const A = splitSentences(a).filter((s) => s.length >= 8).map(trigrams);
  const B = splitSentences(b).filter((s) => s.length >= 8).map(trigrams);
  for (const x of A) {
    for (const y of B) {
      const small = Math.min(x.size, y.size);
      if (small < 6) continue;
      let inter = 0;
      for (const t of x) if (y.has(t)) inter += 1;
      if (inter / small >= 0.7) return true;
    }
  }
  return false;
}

/** P4：③和④的同一个小句（如“你点开的仍基本来自它推的”）不能原样搬过去。
 *  旧 crossRepeat 以整句为单位；④把③的从句塞进一句更长的话时，整句 Jaccard 会掉到阈值以下。 */
function crossClauseRepeat(a, b) {
  const units = (v) => String(v ?? "").replace(/\s+/g, "").split(/[，,。；;！？!?\n]/).filter((s) => s.length >= 6);
  const A = units(a);
  const B = units(b);
  for (const x of A) {
    for (const y of B) {
      if (x === y || x.includes(y) || y.includes(x)) return true;
      const X = trigrams(x);
      const Y = trigrams(y);
      const small = Math.min(X.size, Y.size);
      if (small < 6) continue;
      let inter = 0;
      for (const t of X) if (Y.has(t)) inter += 1;
      if (inter / small >= 0.7) return true;
    }
  }
  return false;
}

/* ---------------- 解读 + 依据 ---------------- */

/**
 * @param {object} bundle 模型 JSON（readout / readout_claims / evidence）
 * @param {object} sheet  事实单
 * @returns {{available:boolean, readout:string[], evidence:Array, dropped:Array, coverageMissing:string[], judgementMissing:string[]}}
 */
export function validateReadout(bundle, sheet) {
  const dropped = [];
  const claims = sheet?.claims ?? [];
  const ids = new Set(claims.map((c) => c.id));
  const byId = new Map(claims.map((c) => [c.id, c]));
  const mainList = Array.isArray(sheet?.judgements?.main) ? sheet.judgements.main : [];
  const supportIds = new Set((sheet?.judgements?.support ?? []).map((j) => j.id));
  if (!bundle || typeof bundle !== "object") {
    return {
      available: false, readout: [], evidence: [],
      dropped: [{ where: "bundle", why: "not_object" }],
      coverageMissing: mainList.map((j) => j.id), judgementMissing: [],
    };
  }

  const readout = [];
  const p4 = isP4(sheet);
  const nameNums = nameDigits(sheet);
  const mainNames = mainList.map((j) => j.name).filter(Boolean);
  const rawList = Array.isArray(bundle.readout) ? bundle.readout : (typeof bundle.readout === "string" ? [bundle.readout] : []);
  // 结构级问题要说出来：模型偶尔把 readout 写成对象 / 换了个键名，结果是"一个段落都没有"，
  // 而旧代码不给任何原因（不是空的 dropped，就查不出为什么整份作废）。
  if (rawList.length === 0) dropped.push({ where: "bundle", why: "no_readout" });
  const droppedReadout = [];
  for (const [i, para] of rawList.slice(0, MAX_PARAS).entries()) {
    const text = cleanText(para);
    if (!text) { dropped.push({ where: "readout[" + i + "]", why: "empty" }); droppedReadout.push(i); continue; }
    // 不许凭空多出一条结论（该出的要出，不该出的也不许出）
    const ghost = ghostConclusion(text, ids);
    if (ghost) { dropped.push({ where: "readout[" + i + "]", why: "dead_conclusion:" + ghost }); droppedReadout.push(i); continue; }
    const outsideDigits = numberTokens(text).filter((t) => !nameNums.has(t));
    if (outsideDigits.length) { dropped.push({ where: "readout[" + i + "]", why: "digit:" + outsideDigits[0] }); droppedReadout.push(i); continue; }
    const internal = hitInternal(text);
    if (internal) { dropped.push({ where: "readout[" + i + "]", why: "internal:" + internal }); droppedReadout.push(i); continue; }
    const banned = hitBanned(text);
    if (banned) { dropped.push({ where: "readout[" + i + "]", why: "banned:" + banned }); droppedReadout.push(i); continue; }
    // P4：旧模板句/旧状态句不再进生产；句内换词重复也在这里拦（旧路径保留自己的宽松口径）。
    if (p4 && i === STEP_COUNT - 1 && P4_TEMPLATE.test(text)) { dropped.push({ where: "readout[" + i + "]", why: "template_phrase" }); droppedReadout.push(i); continue; }
    if (p4 && i === STEP_COUNT - 1 && P4_META.test(text)) { dropped.push({ where: "readout[" + i + "]", why: "meta_summary" }); droppedReadout.push(i); continue; }
    if (p4 && clauseRepeat(text)) { dropped.push({ where: "readout[" + i + "]", why: "clause_repeat" }); droppedReadout.push(i); continue; }
    // 因果词：③ 之前一律禁；④ 的机制块允许"造成…的原因/导致"（结构性因果），
    // 但平台意图与未来预测仍然禁（用户 2026-12-12 裁定，见定稿 §3.5）。
    if (hasCausal(text) && i < STEP_COUNT - 1) { dropped.push({ where: "readout[" + i + "]", why: "causal:" + (causalWord(text) ?? "") }); droppedReadout.push(i); continue; }
    if (hasPresumptive(text)) { dropped.push({ where: "readout[" + i + "]", why: "presumptive" }); droppedReadout.push(i); continue; }
    // 我们的建议只归概览：解读里既不许出建议，也不许评估用户是否照做
    if (ADVICE_IN_READOUT.test(text)) { dropped.push({ where: "readout[" + i + "]", why: "advice_in_readout" }); droppedReadout.push(i); continue; }
    // 对偶装饰：①②③ 一律不许（"是A，而不是B"是为节奏造句，不是信息）。④ 的命名允许。
    if (i < STEP_COUNT - 1 && DUAL_DECOR.test(text)) { dropped.push({ where: "readout[" + i + "]", why: "dual_decor" }); droppedReadout.push(i); continue; }
    // 判断句不写口径（D15）：出现"占比/条数/集中度"这类词，说明在复述统计而不是在下判断
    const metric = METRIC_WORDS.find((w) => text.includes(w));
    if (metric) { dropped.push({ where: "readout[" + i + "]", why: "metric_word:" + metric }); droppedReadout.push(i); continue; }
    // 中文数字写的统计量（六点零 / 九成）：换了口气，但还是数字
    if (hasCnQuantity(text)) { dropped.push({ where: "readout[" + i + "]", why: "cn_quantity" }); droppedReadout.push(i); continue; }
    // 中文数字的计数（"十六条""九十多分钟"）：同样是把依据里的数复述一遍
    const cnCount = hasCnCount(text) ? CN_COUNT.exec(text)[0] : null;
    if (cnCount) { dropped.push({ where: "readout[" + i + "]", why: "cn_count:" + cnCount }); droppedReadout.push(i); continue; }
    // 空转连接：说了等于没说（"换句话说"后面还是同一句 / "这两条说的是同一件事"）
    const empty = hasEmptyConnective(text);
    if (empty) { dropped.push({ where: "readout[" + i + "]", why: "empty_connective:" + empty }); droppedReadout.push(i); continue; }
    // 讲文章结构而不讲用户的事
    const meta = hitMeta(text);
    if (meta) { dropped.push({ where: "readout[" + i + "]", why: "meta:" + meta }); droppedReadout.push(i); continue; }
    // 悬空指代：只有"前面还没点过名"时才算错；同段先说了类目名，后面用"这一类"是正常的
    const ana = hitAnaphora(text);
    if (ana && !hasAnchor(text.slice(0, text.indexOf(ana)), sheet)) {
      dropped.push({ where: "readout[" + i + "]", why: "anaphora:" + ana });
      droppedReadout.push(i);
      continue;
    }
    // 说了主结论、却没有一件"看得见的事"（类目名 / 时间参照 / 相对量）→ 就是在讲空话
    if (mainNames.some((n) => text.includes(n)) && !hasAnchor(text, sheet)) {
      dropped.push({ where: "readout[" + i + "]", why: "no_anchor" });
      droppedReadout.push(i);
      continue;
    }
    // 同段两句同义反复
    if (maxSelfSimilarity(text) >= 0.62) {
      dropped.push({ where: "readout[" + i + "]", why: "self_repeat" });
      droppedReadout.push(i);
      continue;
    }
    // ≥3 句并且句子偏短（并排堆着）时必须有连接词，否则就是把句子并排堆着（"清单感"的根因）。
    // 长句成段不算清单——见 LIST_SENTENCE_CHARS 的注释（真机第一批 15 次误判）。
    const sentences = splitSentences(text);
    if (sentences.length >= 3 && avgSentenceChars(sentences) < LIST_SENTENCE_CHARS && !hasConnective(text)) {
      dropped.push({ where: "readout[" + i + "]", why: "no_connective" });
      droppedReadout.push(i);
      continue;
    }
    readout.push(text);
  }

  // 第二道：段落之间不许重复同一句话（M04 实测出现过"游戏、知识、生活合起来占满了整段曝光，
  // 其中游戏类就占了十条"在第 1、2 段各说一遍——读者会觉得这模型在凑字数）。
  const kept = [];
  const keptSents = [];
  for (const [idx, text] of readout.entries()) {
    const sents = splitSentences(text).filter((s) => s.length >= 10);
    let dup = null;
    for (const s of sents) {
      const A = trigrams(s);
      for (const prev of keptSents) {
        const B = trigrams(prev);
        let inter = 0;
        for (const x of A) if (B.has(x)) inter += 1;
        const jac = A.size + B.size ? inter / (A.size + B.size - inter) : 0;
        if (jac >= 0.7) { dup = s; break; }
      }
      if (dup) break;
    }
    if (dup) {
      dropped.push({ where: "readout[" + idx + "]", why: "repeat_paragraph" });
      droppedReadout.push(idx);
      continue;
    }
    kept.push({ idx, text });
    keptSents.push(...sents);
  }
  const finalReadout = kept.map((k) => k.text);
  // 覆盖校验从"结论名必须原样出现"改成"四步结构齐全"（2026-12-12 定稿）：
  // 名字覆盖是"术语标题段"的根，而证据覆盖（每条主结论一条依据）本来就是独立的一道。
  const coverageMissing = [];
  const judgementMissing = [];
  const stageDrops = checkStages(finalReadout, sheet);
  for (const d of stageDrops) dropped.push(d);

  // 结论契约：生产事实单显式开启。旧调用方与固定测试样本没有这个标记，保持原校验语义。
  // 1) ④ 第一句必须是主结论（不是“点开多少/看完多少”的事实复述）；
  // 2) conclusions.findings 的主要模型发现必须在四段里有人话；
  // 3) 结论不能和 base 的完成数直接打架。
  const contractDrops = [];
  if (sheet?.conclusion_contract === true) {
    const contractDrop = (entry) => { dropped.push(entry); contractDrops.push(entry); };
    const fourth = finalReadout[3] ?? rawList.map((p) => String(p ?? "")).filter(Boolean)[3] ?? "";
    const firstSentence = splitSentences(fourth)[0] ?? "";

    if (p4) {
      // P4：④首句必须是事件本身，不是 optional/skim 状态，也不是条件清单。
      const ec = sheet?.event_conclusion ?? null;
      if (!ec) {
        contractDrop({ where: "readout[3]", why: "event_conclusion_missing" });
      } else if (ec.kind === "event") {
        const core = ec.core_event ?? null;
        if (core) {
          if (!eventLeadTextOk(core, firstSentence)) contractDrop({ where: "readout[3]", why: "event_lead_missing" });
        } else {
          const events = Array.isArray(ec.other_events) ? ec.other_events : [];
          if (!events.some((e) => eventLeadTextOk(e, firstSentence))) {
            contractDrop({ where: "readout[3]", why: "event_lead_missing" });
          }
        }
      } else if (ec.kind === "no_event") {
        if (!P4_NO_EVENT_LEAD.test(firstSentence)) contractDrop({ where: "readout[3]", why: "no_event_lead_missing" });
      } else {
        contractDrop({ where: "readout[3]", why: "event_conclusion_missing" });
      }
      if (ec && ec.kind === "event") {
        const eventCandidates = ec.core_event ? [ec.core_event] : (Array.isArray(ec.other_events) ? ec.other_events : []);
        const leadEvent = eventCandidates.find((e) => eventLeadTextOk(e, firstSentence));
        if (leadEvent && eventDefinitionLead(leadEvent, firstSentence)) {
          contractDrop({ where: "readout[3]", why: "event_definition_lead" });
        }
        const repeat = conditionRepeat(
          sheet,
          fourth,
          [finalReadout[0], finalReadout[1], finalReadout[2]].filter(Boolean).join(" "),
        );
        if (repeat) contractDrop({ where: "readout[3]", why: "condition_repeat:" + repeat });
        if (crossClauseRepeat(finalReadout[2] ?? "", fourth)) {
          contractDrop({ where: "readout[3]", why: "cross_repeat" });
        }
      }
      const copied = mechanismCopyKind(sheet, fourth);
      if (copied) contractDrop({ where: "readout[3]", why: "mechanism_copy:" + copied });
    } else {
      const verdict = sheet?.conclusions?.verdict ?? null;
      if (!verdict) {
        contractDrop({ where: "readout[3]", why: "conclusion_missing" });
      } else {
        if (!verdictTextOk(verdict.state, verdict.variant, firstSentence)) {
          contractDrop({ where: "readout[3]", why: "conclusion_missing" });
        }
        const allText = (finalReadout.length ? finalReadout : rawList).join("\n");
        const findings = Array.isArray(sheet?.conclusions?.findings) ? sheet.conclusions.findings : [];
        for (const f of findings) {
          if (f?.id && !findingTextOk(allText, f.id)) {
            contractDrop({ where: "readout", why: "finding_missing:" + f.id });
          }
        }
      }
    }

    // 收口焦点（2026-12-18）：④ 最后一句必须落到这次实际事件上。
    // 只查最后一句，不要求中间句重复关键词；没有事件（no_event）时不出这道闸门。
    const focus = sheet?.closing_focus ?? null;
    if (!p4 && focus?.kind === "event") {
      const closing = splitSentences(fourth).at(-1) ?? "";
      if (!closingTextOk(focus, closing)) {
        contractDrop({ where: "readout[3]", why: "closing_missing" });
      }
    }
    const accepted = sheet?.base?.opens?.accepted;
    const completed = sheet?.base?.opens?.completed;
    if (Number.isFinite(accepted) && accepted > 0 && completed === accepted
      && /没有看完|没看完|没看到底|没有一条看到底|看到底的少|没真正看进去/.test(fourth)) {
      contractDrop({ where: "readout[3]", why: "conclusion_contradiction" });
    }
    // 四步里的关系必须和 stages.contrast.relation 一致；模型不能为了写满②而编出“别的类目”。
    const relation = sheet?.stages?.contrast?.relation ?? null;
    const platformText = finalReadout[1] ?? "";
    const contrastText = finalReadout[2] ?? "";
    const otherCatMention = /别的类目|别的类|其他类|还推过/.test(platformText);
    const otherCatNegated = /(?:没有|没|未)(?:出现|给|推|见到)|没(?:有)?别的类/.test(platformText);
    if (relation === "flat" && (/也推过|还推过/.test(platformText) || (otherCatMention && !otherCatNegated))) {
      contractDrop({ where: "readout[1]", why: "platform_extra" });
    }
    if (relation === "mixed" && /(?:别的类|其他类).{0,8}(?:没有|没|未).{0,4}(?:出现|给|推)|没(?:有)?别的类/.test(platformText)) {
      contractDrop({ where: "readout[1]", why: "platform_missing_other" });
    }
    if (relation === "mixed" && /它给什么.{0,6}点|两边.{0,6}(?:对得上|一致)|没得挑|只给了一类|一头在收|一头没动|在收窄|收窄|能看到的类.{0,4}少/.test(contrastText)) {
      contractDrop({ where: "readout[2]", why: "relation_mismatch" });
    } else if (relation && relation !== "flat" && /只给了一类|只有一类.{0,6}没得挑|没得挑/.test(contrastText)) {
      contractDrop({ where: "readout[2]", why: "relation_mismatch" });
    }
  }

  // ---------- 依据 ----------
  const evidence = [];
  const used = new Map(); // claim_id → 条数
  const rawEvidence = Array.isArray(bundle.evidence) ? bundle.evidence : [];
  for (const [i, item] of rawEvidence.entries()) {
    const claimId = typeof item?.claim_id === "string" ? item.claim_id : "";
    const text = cleanText(item?.text);
    const entry = byId.get(claimId);
    if (!entry) { dropped.push({ where: "evidence[" + i + "]", why: "unknown_claim" }); continue; }
    if (!text) { dropped.push({ where: "evidence[" + i + "]", why: "empty" }); continue; }
    const cap = supportIds.has(claimId) ? MAX_EVIDENCE_SUPPORT : MAX_EVIDENCE_MAIN;
    if ((used.get(claimId) ?? 0) >= cap) { dropped.push({ where: "evidence[" + i + "]", why: "duplicate_claim" }); continue; }
    const banned = hitBanned(text);
    if (banned) { dropped.push({ where: "evidence[" + i + "]", why: "banned:" + banned }); continue; }
    if (hasCausal(text)) { dropped.push({ where: "evidence[" + i + "]", why: "causal" }); continue; }
    if (hasPresumptive(text)) { dropped.push({ where: "evidence[" + i + "]", why: "presumptive" }); continue; }
    const internal = hitInternal(text);
    if (internal) { dropped.push({ where: "evidence[" + i + "]", why: "internal:" + internal }); continue; }
    if (entry.strength === "on" && hasHedge(text)) { dropped.push({ where: "evidence[" + i + "]", why: "strength_softened" }); continue; }
    const tokens = numberTokens(text);
    const own = claimNumbers(entry);
    const outside = tokens.filter((t) => !own.has(t));
    if (outside.length) { dropped.push({ where: "evidence[" + i + "]", why: "foreign_number:" + outside[0] }); continue; }
    const statOk = (entry.stats ?? []).some((s) => (s.tokens ?? []).length
      ? (s.tokens ?? []).every((t) => tokens.includes(t))
      : text.includes(s.text));
    if (!statOk) { dropped.push({ where: "evidence[" + i + "]", why: "no_stat_used" }); continue; }
    // 2026-12-12（四步改造）：依据区是用户唯一能核对数字的地方。
    // 两处改动：① 每条前面标上它支撑哪条结论（前端只显示 item.text，所以拼进 text）；
    //          ② 把内部术语换成日常说法（equivalents 见 humanizeEvidence）。
    evidence.push({ claim_id: claimId, text: (entry.name ? entry.name + "：" : "") + humanizeEvidence(text) });
    used.set(claimId, (used.get(claimId) ?? 0) + 1);
  }

  // 每条主结论必须有依据；没有依据的判断不许说
  for (const j of mainList) {
    if (!used.has(j.id)) dropped.push({ where: "evidence:" + j.id, why: "missing_evidence" });
  }
  const covered = evidence.filter((e) => ids.has(e.claim_id));
  const mainMissingEvidence = mainList.filter((j) => !used.has(j.id)).length;

  const available = finalReadout.length > 0 && droppedReadout.length === 0
    && stageDrops.length === 0 && contractDrops.length === 0
    && covered.length > 0 && mainMissingEvidence === 0;
  return { available, readout: finalReadout, evidence, dropped, coverageMissing, judgementMissing, stages: sheet?.stages ?? null };
}

/* ---------------- 概览（M15）：本地组装，只校验四条 ---------------- */

/**
 * 概览由 `facts.js` 的 `overviewOf` 拼成，**不经过模型**，内容只有两块：⑤ 建议 + 一句理由。
 * 这里校验它自己的四条纪律（2026-12-12 定稿 §3.1）：
 *   1. `headline` 非空（它非空也顺手挡住了面板那句写死的"没有方向建议"兜底）；
 *   2. **零数字**——要核对的数字全在依据区；
 *   3. 不许出现内部术语与禁词；
 *   4. 这段文字**允许给建议**（它是唯一允许的地方），所以不再套 `ADVICE_IN_READOUT`。
 */
export function checkOverview(overview) {
  const dropped = [];
  const ov = overview && typeof overview === "object" ? overview : null;
  if (!ov) return { ok: false, dropped: [{ where: "overview", why: "missing" }] };
  if (typeof ov.headline !== "string" || !ov.headline.trim()) {
    return { ok: false, dropped: [{ where: "overview", why: "no_headline" }] };
  }
  const text = [ov.headline, ov.basis].filter((x) => typeof x === "string").join(" ");
  if (/[0-9０-９]/.test(text) || numberTokens(text).length > 0) {
    return { ok: false, dropped: [{ where: "overview", why: "digit" }] };
  }
  if (hitBanned(text)) return { ok: false, dropped: [{ where: "overview", why: "banned" }] };
  if (hitInternal(text)) return { ok: false, dropped: [{ where: "overview", why: "internal_word" }] };
  return { ok: true, dropped };
}

/** 兼容旧入口：只校验解读与依据（概览见 `checkOverview`）。 */
export const validateBundle = validateReadout;
