// 网页正文抽取与段落定位：纯函数（无 I/O、不读时钟、无 console）。
// 契约见 docs/PLAN-VERIFY-EVIDENCE-IMPL.md §2.4：
//   htmlToParagraphs(html) -> [{index, text}]，locateParagraphs(paragraphs, {anchors, numbers, metric}) -> [{index, score, reasons}]
// 手写有界抽取，不引入 HTML 解析库：只做"去掉标签 + 整块跳过噪声"，不建 DOM，也不保证覆盖全部畸形 HTML。
import { FETCH } from "./constants.js";

// 整块丢弃的标签：脚本、样式、页面框架、表单控件、页头页脚侧栏
const SKIP_TAGS = new Set([
  "script", "style", "noscript", "template", "svg", "math", "iframe", "object", "embed", "canvas",
  "head", "nav", "header", "footer", "aside", "form", "button", "select", "option", "textarea", "label",
]);
// 用 div 拼出来的噪声块：导航、面包屑、评论、相关推荐、分享栏、登录框、分页……
// 用 \b 而不是子串匹配，"commentary" 这类正文类名不会被误杀。
const NOISE_ATTR = /(?:class|id|role|aria-label|data-component|data-module)\s*=\s*["'][^"']*\b(?:nav|menu|breadcrumb|comment|footer|sidebar|share|social|related|recommend|advert|ads?|banner|popup|modal|login|subscribe|pagination|toolbar|hotlist)\b/i;
// 显式隐藏的节点不该出现在"用户能看到的正文"里
const HIDDEN_ATTR = /(?:^|[\s"'=])hidden(?:[\s"'>/]|$)|aria-hidden\s*=\s*["']true["']|display\s*:\s*none/i;
// 段落边界标签
const BLOCK_TAGS = new Set([
  "p", "div", "li", "ul", "ol", "dl", "dt", "dd", "tr", "td", "th", "table", "tbody", "thead", "tfoot",
  "section", "article", "main", "blockquote", "pre", "figure", "figcaption", "address", "details", "summary",
  "fieldset", "legend", "hr", "h1", "h2", "h3", "h4", "h5", "h6",
]);
const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);

const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const META_RE = /<meta\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
const META_ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
const ABSTRACT_META_NAMES = new Set(["citation_abstract", "dc.description"]);

const NAMED_ENTITIES = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’",
  hellip: "…", mdash: "—", ndash: "–", middot: "·", times: "×", deg: "°", permil: "‰", yen: "¥",
};

export function htmlToParagraphs(html, options = {}) {
  if (typeof html !== "string" || !html) return [];
  const maxParagraphs = positiveInt(options.maxParagraphs, FETCH.maxParagraphs);
  const maxParagraphChars = positiveInt(options.maxParagraphChars, FETCH.maxParagraphChars);
  const minParagraphChars = nonNegativeInt(options.minParagraphChars, FETCH.minParagraphChars);

  // 注释、CDATA 与 <!doctype> 之类的声明不属于正文
  const source = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, " ")
    .replace(/<![^>]*>/g, " ");
  const paragraphs = [];
  const seen = new Set();
  let buffer = "";
  let skip = null; // { tag, depth }：当前整块跳过区域的标签与同名嵌套深度
  let cursor = 0;

  const pushParagraph = (text) => {
    if (!text) return;
    const chars = [...text];
    if (chars.length < minParagraphChars) return;
    const bounded = chars.length > maxParagraphChars ? chars.slice(0, maxParagraphChars).join("") : text;
    const key = bounded.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    if (paragraphs.length >= maxParagraphs) return;
    paragraphs.push({ index: paragraphs.length, text: bounded });
  };

  // 学术页摘要兜底：citation_abstract / dc.description 的 meta 摘要作为高优先候选段，
  // 排在普通正文之前，仍受 min/maxParagraphChars 与 maxParagraphs 约束。
  for (const abstractText of readMetaAbstracts(source)) pushParagraph(cleanText(abstractText));

  const flush = () => {
    const text = cleanText(buffer);
    buffer = "";
    pushParagraph(text);
  };

  TAG_RE.lastIndex = 0;
  for (let match = TAG_RE.exec(source); match; match = TAG_RE.exec(source)) {
    const before = source.slice(cursor, match.index);
    cursor = TAG_RE.lastIndex;
    const name = match[2].toLowerCase();
    const closing = match[1] === "/";
    if (skip) {
      // 只跟踪同名标签的嵌套；跳过的内容一个字节都不进正文
      if (name === skip.tag) {
        if (closing) {
          skip.depth -= 1;
          if (skip.depth <= 0) skip = null;
        } else if (!VOID_TAGS.has(name) && !/\/\s*$/.test(match[3])) {
          skip.depth += 1;
        }
      }
      continue;
    }
    buffer += before;
    if (closing) {
      if (BLOCK_TAGS.has(name)) flush();
      continue;
    }
    if (SKIP_TAGS.has(name) || NOISE_ATTR.test(match[3]) || HIDDEN_ATTR.test(match[3])) {
      if (!VOID_TAGS.has(name) && !/\/\s*$/.test(match[3])) skip = { tag: name, depth: 1 };
      continue;
    }
    if (name === "br" || BLOCK_TAGS.has(name)) flush();
  }
  if (!skip) buffer += source.slice(cursor);
  flush();
  return paragraphs;
}

function readMetaAbstracts(source) {
  const abstracts = [];
  META_RE.lastIndex = 0;
  for (let match = META_RE.exec(source); match; match = META_RE.exec(source)) {
    const attrs = new Map();
    META_ATTR_RE.lastIndex = 0;
    for (let attr = META_ATTR_RE.exec(match[1]); attr; attr = META_ATTR_RE.exec(match[1])) {
      attrs.set(attr[1].toLowerCase(), attr[2] ?? attr[3] ?? attr[4] ?? "");
    }
    const name = String(attrs.get("name") ?? "").trim().toLowerCase();
    if (!ABSTRACT_META_NAMES.has(name)) continue;
    const content = String(attrs.get("content") ?? "").trim();
    if (content) abstracts.push(content);
  }
  return abstracts;
}

// 在已抽取的段落里定位 1–2 段：分值越高的段落越可能承载断言要求的对象/指标/数值。
// 第二条优先取同页直接给出否定/辟谣结论的非相邻段（提升错句召回）；否则在"相邻段"里取（邻句补上下文），取不到就只返回一段。顺序按段落序，结果确定。
const ANCHOR_WEIGHT = 3;
const NUMBER_WEIGHT = 4;
const METRIC_WEIGHT = 2;
const KEYWORD_WEIGHT = 3;
// 已命中对象/关键词的段落若直接给出否定、辟谣或“不成立”结论，优先作为第二段送判，提升错句召回。
// 英文只认明确的反驳/无效句式，不再用裸 `do not / does not / cannot`：
// 网页的免责声明、研究局限和订阅提示常含这些词，过宽会把正文定位带到无关段落。
const REFUTATION_CUE_RE = /(?:并不成立|不成立|没有科学依据|无科学依据|缺乏科学依据|没有证据|无证据|并不会|不会导致|不能导致|不能预防|无法预防|并非如此|并非事实|不是真的|不能作为|并不能|无法证明|没有效果|无效|不会引起|不能引起|否认|驳斥|辟谣|no evidence|does not (?:cause|prevent|increase|decrease|reduce|affect|protect|improve|lead to)|do not (?:cause|prevent|increase|decrease|reduce|affect|protect|improve)|doesn\x27t (?:cause|prevent|increase|decrease|reduce|affect|protect|improve)|don\x27t (?:cause|prevent|increase|decrease|reduce|affect|protect|improve)|cannot (?:cause|prevent|increase|decrease|reduce|prove|treat|cure)|can\x27t (?:cause|prevent|increase|decrease|reduce|prove|treat|cure)|not linked|not associated|isn\x27t linked|isn\x27t associated|ineffective|myth|debunk(?:ed|s)?)/i;

export function locateParagraphs(paragraphs, options = {}) {
  const list = Array.isArray(paragraphs) ? paragraphs : [];
  if (!list.length) return [];
  const anchors = uniqueNeedles(options?.anchors);
  const numbers = uniqueNeedles(options?.numbers).map(normaliseNumberText).filter(Boolean);
  const metric = typeof options?.metric === "string" ? options.metric.trim() : "";
  const keywords = uniqueNeedles(options?.keywords);
  const excludeNorm = typeof options?.excludeText === "string" ? compactAlnumCjk(options.excludeText) : "";

  const scored = [];
  for (let position = 0; position < list.length; position += 1) {
    const raw = list[position];
    const text = typeof raw === "string" ? raw : String(raw?.text ?? "");
    if (!text) continue;
    const covered = Boolean(excludeNorm) && isCoveredBySnippet(text, excludeNorm);
    const refute = REFUTATION_CUE_RE.test(text);
    const hay = text.toLowerCase();
    const hayNumber = normaliseNumberText(hay);
    const reasons = [];
    let score = 0;
    for (const needle of anchors) {
      if (matchesNeedle(hay, needle)) {
        score += ANCHOR_WEIGHT;
        reasons.push("anchor:" + needle);
      }
    }
    for (const needle of numbers) {
      if (containsNumber(hayNumber, needle.toLowerCase())) {
        score += NUMBER_WEIGHT;
        reasons.push("number:" + needle);
      }
    }
    if (metric && hay.includes(metric.toLowerCase())) {
      score += METRIC_WEIGHT;
      reasons.push("metric:" + metric);
    }
    for (const needle of keywords) {
      if (matchesNeedle(hay, needle)) {
        score += KEYWORD_WEIGHT;
        reasons.push("keyword:" + needle);
      }
    }
    if (!score) continue;
    if (covered) {
      // 已被原摘要高度覆盖的段落做软降权而非硬丢弃：单页无新段时仍可回退使用，多页对比时优先选真正新增正文。
      score = Math.max(1, Math.floor(score * 0.25));
      reasons.push("covered_by_snippet");
    }
    const index = Number.isInteger(raw?.index) ? raw.index : position;
    scored.push({ index, position, score, reasons, refute });
  }
  if (!scored.length) return [];
  scored.sort((a, b) => b.score - a.score || a.position - b.position);
  const best = scored[0];
  const chosen = [best];
  let second = null;
  if (!best.refute) {
    // 含直接否定/辟谣线索的段落优先于普通邻段，相邻与否都参与排序；
    // 同分时近段优先，避免反驳结论正好在 best 相邻段却输给另一侧得分略高的普通邻段。
    const refuting = scored
      .filter((entry) => entry !== best && entry.refute)
      .sort((a, b) => b.score - a.score || Math.abs(a.position - best.position) - Math.abs(b.position - best.position) || a.position - b.position);
    if (refuting.length) second = refuting[0];
  }
  if (!second) {
    const neighbours = scored.filter((entry) => entry !== best && Math.abs(entry.position - best.position) === 1);
    neighbours.sort((a, b) => b.score - a.score || a.position - b.position);
    if (neighbours.length) second = neighbours[0];
  }
  if (second) chosen.push(second);
  chosen.sort((a, b) => a.position - b.position);
  return chosen.map(({ index, score, reasons }) => ({ index, score, reasons }));
}

// 中文/混合词沿用子串匹配；纯拉丁词按词边界匹配（大小写不敏感，允许常见屈折词尾与连字符/空格互换），
// 短词不做无边界子串兜底，避免 rat 命中 rate、gene 命中 general 这类碎片误命中。
function matchesNeedle(hay, needle) {
  const lower = needle.toLowerCase().trim();
  if (!lower) return false;
  if (!/[a-z]/.test(lower) || /[\u3400-\u9fff]/.test(lower)) return hay.includes(lower);
  const words = lower.split(/[\s-]+/).filter(Boolean);
  if (!words.length) return false;
  const pattern = words.map(escapeRegExp).join("[\\s-]+");
  const letters = lower.replace(/[^a-z]/g, "");
  const suffix = /[a-z]$/.test(lower) ? (letters.length >= 5 ? "(?:s|es|ed|d|ing|ly)?" : "s?") : "";
  const left = /^[a-z]+$/.test(lower) ? "(?<![a-z])" : "(?<![a-z0-9])";
  const boundary = new RegExp(left + pattern + suffix + "(?![a-z0-9])");
  if (boundary.test(hay)) return true;
  // 较长拉丁词允许子串兜底（如 diatom → diatomaceous、methylation → hypermethylation）
  return letters.length >= 6 && hay.includes(lower);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function uniqueNeedles(values) {
  const out = [];
  const seen = new Set();
  for (const value of Array.isArray(values) ? values : []) {
    const text = typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

// 数字比对前把全角数字转半角、去掉千分位逗号与空白："1,234" 与 "1234"、"９５４" 与 "954" 视为同一个值
function normaliseNumberText(value) {
  return String(value ?? "")
    .replace(/[０-９]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/[,\s]/g, "");
}

// 纯数字必须整段命中：hay 里的"1"不能靠"2024"里的 1 蒙到分数，"52"也不能算进"521"，"12"也不能算进"12.2"或"0.12"
function containsNumber(hay, needle) {
  if (!needle) return false;
  if (!/^[0-9]+$/.test(needle)) return hay.includes(needle);
  let from = 0;
  for (;;) {
    const at = hay.indexOf(needle, from);
    if (at < 0) return false;
    const before = hay[at - 1] ?? "";
    const after = hay[at + needle.length] ?? "";
    const prevDot = before === "." && /[0-9]/.test(hay[at - 2] ?? "");
    const nextDot = after === "." && /[0-9]/.test(hay[at + needle.length + 1] ?? "");
    if (!/[0-9]/.test(before) && !/[0-9]/.test(after) && !prevDot && !nextDot) return true;
    from = at + 1;
  }
}

function compactAlnumCjk(value) {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9\u3400-\u9fff]+/g, "");
}

// 正文补查旨在找摘要之外的新增证据：若整段文字已高度被原摘要覆盖（直接包含或 bigram 重合度 ≥ 0.78），跳过该段以免浪费模型复判机会。
function isCoveredBySnippet(paragraphText, excludeNorm) {
  const p = compactAlnumCjk(paragraphText);
  if (p.length < 10) return false;
  if (excludeNorm.includes(p)) return true;
  if (p.length >= 24 && excludeNorm.includes(p.slice(0, Math.min(p.length, 40))) && excludeNorm.includes(p.slice(-20))) return true;
  if (excludeNorm.length < 10) return false;
  const exBigrams = new Set();
  for (let i = 0; i < excludeNorm.length - 1; i += 1) exBigrams.add(excludeNorm.slice(i, i + 2));
  let hit = 0;
  const total = p.length - 1;
  for (let i = 0; i < total; i += 1) if (exBigrams.has(p.slice(i, i + 2))) hit += 1;
  return total > 0 && (hit / total) >= 0.78;
}

function cleanText(value) {
  return decodeEntities(String(value ?? ""))
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, " ")
    .replace(/[\u00a0\u200b\u200c\u200d\ufeff]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function decodeEntities(text) {
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (whole, body) => {
    if (body[0] === "#") {
      const code = /^#[xX]/.test(body) ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    const named = NAMED_ENTITIES[body.toLowerCase()];
    return named === undefined ? whole : named;
  });
}

function positiveInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
}

function nonNegativeInt(value, fallback) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}
