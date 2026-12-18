// 事实核验断言轨道（Slot Track / Knowledge Track）：纯函数，无 I/O、不读系统时钟（now 由调用方传入）。
// 设计：verify-design-docs/DESIGN-KNOWLEDGE-TRACK-VERIFY-2026-12-18.md 模块 B/C。
// 原则：宁可保守归 slot，绝不让新闻/规格混入 knowledge；其余边界默认回落 slot，保证既有评测集零行为退化。
// 泛化分轨：视频主题、isTimelessAcademicClaim 与模型建议都不能单独推升 knowledge；
// 只有断言文本本身具备科学/学科证据，才进入 knowledge，否则一律回退 slot。
import { isStrictModelEntity } from "./claim-context.js";

export const VERIFY_TRACKS = Object.freeze(["slot", "knowledge"]);
export function normaliseTrack(value) {
  return typeof value === "string" && VERIFY_TRACKS.includes(value.trim()) ? value.trim() : null;
}

const YEAR4_RE = /(?<!\d)((?:19|20)\d{2})(?!\d)/g;
const FULL_DATE_RE = /(?:19|20)\d{2}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*[日号]/;
const VERSION_RE = /(?:\bv\d+(?:\.\d+)+|(?:版本|版号|软件|系统|固件|更新|升级|version|ver\.?|iOS|Android|Windows|macOS|HarmonyOS)\s*v?\d+(?:\.\d+)+)/i;
const EQUIPMENT_RE = /(?:试验机|试验台|测试机|光谱仪|显微镜|离心机|示波器|质谱仪|色谱仪|流量计|测力计|温度计|传感器|仪器|装置)/;
const EQUIPMENT_MODEL_CODE_RE = /[A-Za-z]{1,10}[-\s]?\d{1,5}/;

// 统计公报/财报/经济增速口径词，以及「累计晚点 4.7 万分钟」这类量化新闻口径。
const STATISTIC_RE = /(?:同比|环比|百分点|GDP|CPI|PPI|国内生产总值|出生人口|结婚登记|离婚登记|居民消费价格|失业率|进出口|出口额|进口额|贸易顺差|财政收入|财政支出|营业收入|营收|净利润|利润总额|市值|股价|票房|出货量|销量|产量|装机量|吞吐量|客运量|货运量|统计公报|统计年鉴|财报|年报|季报|招股书|晚点|延误)/;
const QUANTIFIED_LOSS_RE = /(?:晚点|延误|损失|累计)[^。；，\n]{0,12}\d+(?:\.\d+)?\s*(?:万|亿)?\s*(?:分钟|小时|人|次|架次|列次|元|吨)/;
const NEWS_EVENT_RE = /(?:航班|车次|班次|案件|事故|发布会|召回|停运|被罚|处罚|判决|宣判|逮捕|刑拘)/;
const ORG_ANNOUNCE_RE = /(?:政府|部|委|局|法院|检察院|公安|警方|公司|集团|企业|厂商|品牌|平台)[^。；，\n]{0,16}(?:发布|宣布|公告|通报|印发|召回|处罚|判决|停售|停产|要求)/;
const COMPANY_RE = /(?:有限公司|股份有限公司|集团公司|集团股份|公司公告)/;

// 科学机制、学科原理、健康/医学/营养/生物共识断言的可观察特征。
const SCIENTIFIC_RE = /(?:原理|机制|机理|定理|定律|公式|方程|效应|反应|代谢|细胞|基因|DNA|RNA|染色体|蛋白|酶|分子|原子|电子|质子|中子|离子|化学键|化合物|元素|溶液|浓度|催化|氧化|还原|酸碱|光合|呼吸作用|细菌|病毒|微生物|免疫|抗体|疫苗|抗原|物种|进化|自然选择|生态|营养|维生素|矿物质|脂肪|糖类|胆固醇|血压|血糖|癌|肿瘤|医学|临床|患者|治疗|药物|抗生素|避孕|感染|流行病|样本量|消化|胃肠|肠道|激素|肾上腺素|神经|大脑|腰椎|椎间盘|骨骼|骨质|骨折|骨科|骨头|穴位|近视|视力|眼科|眼睛|眼球|眼压|眼部|白内障|青光眼|皮肤|血液|肝脏|肾脏|睡眠|致癌|防癌|预防|检测|筛查|流体|水流|流动|涡|螺旋|蜿蜒|不稳定性|力学|压力|张力|表面张力|粘性|黏性|湍流|层流|摩擦|磨损|润滑|导热|导电|电磁|磁场|电场|引力|相对论|量子|光谱|波长|频率|辐射|热力学|熵|天体|行星|恒星|宇宙|地质|地层|矿物|化石|实验|微米|纳米|毫米|颗粒|薄膜|膜|沉积|腐蚀|叶|植物)/;
const RESEARCH_HISTORY_RE = /(?:19|20)\d{2}\s*年[^。；\n]{0,48}(?:实验|试验|研究|论文|发现|提出|发表|证明|测试)/;
const ACADEMIC_SOURCE_RE = /(?:学术论文|论文|期刊|研究团队|课题组|学者|教授|大学|实验室|研究院|研究所|院士)/;

function topicsOf(videoMeta) {
  return (Array.isArray(videoMeta?.topics) ? videoMeta.topics : [])
    .filter((entry) => entry && typeof entry.t === "string")
    .map((entry) => ({ t: entry.t, w: Number.isFinite(Number(entry.w)) ? Number(entry.w) : 0 }));
}
function hasTopic(topics, ids) {
  return topics.some((entry) => ids.includes(entry.t) && entry.w > 0);
}
function anchorsOf(claim) {
  return Array.isArray(claim?.plan?.anchors) ? claim.plan.anchors.filter((a) => a && typeof a.quote === "string") : [];
}
function yearValuesOf(claim) {
  const out = [];
  const pushText = (value) => {
    if (typeof value !== "string") return;
    for (const m of value.matchAll(YEAR4_RE)) out.push(Number(m[1]));
  };
  pushText(claim?.text);
  for (const q of Array.isArray(claim?.context?.qualifiers) ? claim.context.qualifiers : []) pushText(String(q ?? ""));
  for (const a of anchorsOf(claim)) {
    pushText(a.quote);
    if (typeof a.resolved === "string") pushText(a.resolved);
  }
  if (claim?.context?.resolved_years && typeof claim.context.resolved_years === "object") {
    for (const v of Object.values(claim.context.resolved_years)) pushText(String(v ?? ""));
  }
  return out;
}
function isExperimentalEquipment(quote) {
  if (typeof quote !== "string" || !quote.trim()) return false;
  return EQUIPMENT_RE.test(quote) && !EQUIPMENT_MODEL_CODE_RE.test(quote);
}
function hasModelHardFeature(claim) {
  const anchors = anchorsOf(claim);
  if (anchors.some((a) => a.kind === "model" && !isExperimentalEquipment(a.quote))) return true;
  const text = typeof claim?.text === "string" ? claim.text : "";
  if (!text) return false;
  if (VERSION_RE.test(text)) return true;
  const entity = typeof claim?.context?.entity === "string" ? claim.context.entity : null;
  // 复用既有严格型号/硬件规格判定（设计 §B1）；entity 缺失时也对原句本身做同一校验。
  return isStrictModelEntity(entity ? { kind: "entity", quote: entity } : null, text);
}

// 返回 "slot" | "knowledge"。模型可以在 claim.track 给建议，但最终由本函数决定。
export function classifyVerificationTrack(claim, videoMeta = null, now = null) {
  if (!claim || typeof claim.text !== "string" || !claim.text.trim()) return "slot";
  const text = claim.text;
  const meta = videoMeta && typeof videoMeta === "object" ? videoMeta : null;
  const topics = topicsOf(meta);
  const contentType = typeof meta?.value_notes?.content_type === "string" ? meta.value_notes.content_type : null;

  // 1) 硬件型号 / 软件版本 / 商业规格：强制 slot
  if (hasModelHardFeature(claim)) return "slot";

  // 2) 近期时效 / 新闻事件 / 统计公报：强制 slot
  if (hasTopic(topics, ["news"]) || contentType === "评测") return "slot";
  const currentYear = Number.isFinite(now) ? new Date(now).getUTCFullYear() : null;
  const years = yearValuesOf(claim);
  if (currentYear !== null && years.some((year) => year >= currentYear - 3)) return "slot";
  if (FULL_DATE_RE.test(text)) return "slot";
  if (STATISTIC_RE.test(text) || QUANTIFIED_LOSS_RE.test(text)) return "slot";
  if (NEWS_EVENT_RE.test(text) || ORG_ANNOUNCE_RE.test(text) || COMPANY_RE.test(text)) return "slot";

  // 没有视频主题信息时无法判定科普语境，保守回落 slot（既有评测集零退化）。
  if (!meta) return "slot";
  const academicTopic = hasTopic(topics, ["science", "study", "life"]);
  if (!academicTopic) return "slot";

  // 3) 只有断言文本本身带有科学/学科证据才进入 knowledge。
  // 视频主题、时效谓词或模型 track 建议都不是充分条件：上游主题误标为 science/study 时，
  // 新闻、财政、公共事件等断言会因为没有科学内容证据而自动回落 slot。
  if (SCIENTIFIC_RE.test(text)) return "knowledge";
  if (RESEARCH_HISTORY_RE.test(text)) return "knowledge";
  if (ACADEMIC_SOURCE_RE.test(text) && (/(?:19|20)\d{2}\s*年/.test(text) || /实验|研究|论文|发现|结论|机制|原理/.test(text))) return "knowledge";

  // 4) 其余边界默认回落 slot
  return "slot";
}

const QUERY_EN_STOPWORDS = new Set([
  "the", "and", "of", "in", "on", "for", "with", "from", "to", "a", "an", "is", "are", "was", "were",
  "that", "this", "these", "those", "science", "study", "video", "claim", "research",
  "be", "been", "being", "by", "as", "at", "or", "it", "its", "about",
]);

// 可选英文查询词：≤8 个实词，仅拉丁字母/数字/连字符/空格（设计 §C1）。
export function validateQueryEn(raw) {
  if (typeof raw !== "string") return null;
  const text = raw.trim().replace(/\s+/g, " ");
  if (!text || text.length > 80) return null;
  if (!/^[A-Za-z0-9-]+(?: [A-Za-z0-9-]+)*$/.test(text)) return null;
  const words = text.split(" ").filter(Boolean);
  if (!words.length || words.length > 8) return null;
  if (!words.some((word) => /[A-Za-z]{2,}/.test(word) && !QUERY_EN_STOPWORDS.has(word.toLowerCase()))) return null;
  return text;
}

// 可选规范化科学命题：≤80 字，仅用于检索与 Judge 理解，绝不覆盖 claim.text。
export function validateProposition(raw) {
  if (typeof raw !== "string") return null;
  const text = raw.replace(/\s+/g, " ").trim();
  if (!text) return null;
  const chars = [...text];
  if (chars.length > 80) return null;
  return text;
}

// 把 query_en 与 context.en_aliases 拆成英文检索实词（长度 ≥3，去停用词）。
export function englishQueryTerms(...values) {
  const out = [];
  const seen = new Set();
  for (const value of values) {
    const list = Array.isArray(value) ? value : [value];
    for (const item of list) {
      if (typeof item !== "string") continue;
      for (const word of item.toLowerCase().match(/[a-z][a-z0-9-]{2,}/g) ?? []) {
        if (QUERY_EN_STOPWORDS.has(word) || seen.has(word)) continue;
        seen.add(word);
        out.push(word);
      }
    }
  }
  return out;
}
