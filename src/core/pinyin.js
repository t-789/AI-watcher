// 零依赖静态拼音表（config/fact-verification/pinyin-index.json，由 Unicode Unihan_Readings.txt 离线生成）。
// 纯函数：不读时钟、无 I/O、无 console。用于 ASR/字幕同音错字的受限纠错校验。
import index from "../../config/fact-verification/pinyin-index.json" with { type: "json" };

const READINGS = new Map();
for (const [pinyin, chars] of Object.entries(index)) {
  for (const char of chars) {
    if (!READINGS.has(char)) READINGS.set(char, []);
    READINGS.get(char).push(pinyin);
  }
}

const HAN_ONLY = /^[\u3400-\u9fff]+$/u;
const HAN_CHAR = /^[\u3400-\u9fff]$/u;

// 模糊音归一：zh/ch/sh → z/c/s，ing/eng/ang → in/en/an，l → n。
// 所有映射都收拢到同一个代表形，因此双向可比较（n 与 l 都落到 n）。
export function fuzzyPinyin(pinyin) {
  return String(pinyin ?? "")
    .replace(/zh/g, "z")
    .replace(/ch/g, "c")
    .replace(/sh/g, "s")
    .replace(/ing/g, "in")
    .replace(/eng/g, "en")
    .replace(/ang/g, "an")
    .replace(/l/g, "n");
}

export function readingsOf(char) {
  return READINGS.get(char) ?? null;
}

// 单字同音相似度：精确同音 1.0，模糊近音 0.85，不同音 0。表外字无法比较时返回 0。
export function charSimilarity(original, corrected) {
  if (original === corrected) return 1;
  if (!HAN_CHAR.test(original) || !HAN_CHAR.test(corrected)) return 0;
  const left = READINGS.get(original);
  const right = READINGS.get(corrected);
  if (!left || !right) return 0;
  if (left.some((reading) => right.includes(reading))) return 1;
  const fuzzyLeft = new Set(left.map(fuzzyPinyin));
  if (right.some((reading) => fuzzyLeft.has(fuzzyPinyin(reading)))) return 0.85;
  return 0;
}

// 整词均分：逐字必须全部同音或近音（有完全不同音的字直接 null），否则返回均分。
export function homophoneScore(original, corrected) {
  const left = [...String(original ?? "")];
  const right = [...String(corrected ?? "")];
  if (!left.length || left.length !== right.length || !HAN_ONLY.test(left.join("")) || !HAN_ONLY.test(right.join(""))) return null;
  let total = 0;
  for (let i = 0; i < left.length; i += 1) {
    const score = charSimilarity(left[i], right[i]);
    if (score === 0) return null;
    total += score;
  }
  return total / left.length;
}

// 四道硬门槛（docs/VERIFY-SPEC.md「同音兜底」）：
// 1) 只改当前断言对象或 entity 锚点；2) 同字数、2–6 字（2 字仅允许精确同音）；
// 3) 每个字都同音/近音；4) 整词均分 ≥ 0.90。表外字只允许原字保留。
export function validateHomophoneCorrection({ original, corrected, entity = null, anchors = [] } = {}) {
  const source = typeof original === "string" ? original.trim() : "";
  const target = typeof corrected === "string" ? corrected.trim() : "";
  if (!source || !target) return { ok: false, reason: "empty" };
  if (source === target) return { ok: false, reason: "unchanged" };
  if (!HAN_ONLY.test(source) || !HAN_ONLY.test(target)) return { ok: false, reason: "not_chinese" };
  const entityNames = new Set([
    typeof entity === "string" ? entity.trim() : "",
    ...(Array.isArray(anchors) ? anchors.filter((anchor) => anchor?.kind === "entity").map((anchor) => String(anchor.quote ?? "").trim()) : []),
  ].filter(Boolean));
  if (!entityNames.has(source)) return { ok: false, reason: "not_entity" };
  const length = [...source].length;
  if (length !== [...target].length) return { ok: false, reason: "length_mismatch" };
  if (length < 2 || length > 6) return { ok: false, reason: "length_out_of_range" };
  const score = homophoneScore(source, target);
  if (score === null) return { ok: false, reason: "different_reading" };
  if (length === 2 && score < 1) return { ok: false, reason: "short_fuzzy" };
  if (score < 0.9) return { ok: false, reason: "score_below_threshold" };
  return { ok: true, score };
}

// 单条检索来源数/来源文本命中检查的辅助：用于判断原中文专名是否已在首轮结果中出现。
export function containsTerm(text, term) {
  if (typeof text !== "string" || typeof term !== "string" || !term) return false;
  return text.includes(term);
}
