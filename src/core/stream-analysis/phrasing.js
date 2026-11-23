// 机制 C：档位化措辞（counter/13 §2）
//
// 作用：让同一个事件在不同量级下说出不同的话。旧版每个事件只有一句固定状态句，
// 导致「占比 50%」和「占比 100%」说出来一模一样。
//
// 三条纪律：
//   ① 档位只由指标算出，不引入主观判断
//   ② 词表封闭：每档固定一两句，不许自由发挥（否则无法测试、无法查重）
//   ③ 档位词不含阿拉伯数字（主结论「无数字」是硬规则）
//
// 本模块不 import events.js（避免循环依赖），因此自己保留几个只读取值器。

// ---------- 只读取值 ----------

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const num = (v, d) => (isNum(v) ? v : d);
const A = (m) => m?.activity ?? {};
const P = (m) => m?.platform ?? {};
const TM = (m) => m?.attentionMain ?? m?.attention ?? {};
const H = (m) => m?.history ?? {};
const WT = (m) => m?.walkthrough ?? null;
const GOAL = (m) => m?.goal ?? null;

/** 档位常量：1 轻、2 中、3 重。 */
export const GRADE = Object.freeze({ LIGHT: 1, MID: 2, HEAVY: 3 });

/**
 * 三档取值：低于 low 取 1，低于 high 取 2，否则 3。
 * 取不到值时返回 null，由调用方退回按强度分档。
 */
function band(v, low, high) {
  if (!isNum(v)) return null;
  if (v < low) return GRADE.LIGHT;
  if (v < high) return GRADE.MID;
  return GRADE.HEAVY;
}

/** 反向三档：值越小越重（用于"越紧凑越严重"的量）。 */
function bandDesc(v, high, low) {
  if (!isNum(v)) return null;
  if (v > high) return GRADE.LIGHT;
  if (v > low) return GRADE.MID;
  return GRADE.HEAVY;
}

/**
 * 事件的量级档。
 *
 * @param {string} id 事件 id
 * @param {object} m 指标
 * @param {object} cfg
 * @param {number} [strength] 判定强度，取不到指标时按它分档
 * @returns {1|2|3}
 */
export function gradeOf(id, m, cfg, strength) {
  let g = null;
  switch (id) {
    case "E1": g = band(num(A(m).continuousMin, null), 40, 70); break;
    case "E4": g = band(num(A(m).runSpanMin, null), 20, 40); break;
    // 判据要求 pace < 15 才成立，档位阈值必须低于它，否则只剩"重"一档（实测死档）
    case "E5": g = bandDesc(num(A(m).paceMedianSec, null), 12, 8); break;
    case "E6": {
      const share = P(m).ranked?.[0]?.[1];
      const cats = Array.isArray(P(m).ranked) ? P(m).ranked.length : null;
      g = band(num(share, null), 0.7, 0.85);
      // 类目越少、越集中，同一档里说得更重一档
      if (g === GRADE.MID && cats !== null && cats <= 2) g = GRADE.HEAVY;
      break;
    }
    // 补充：这些事件原来靠"判定强度"兜底分档，强度常常正好是 1，导致中档几乎不出现。
    // 现在改用该事件自己的量级，档位才有意义，也才能三档都可达。
    case "E2": g = band(num(A(m).completeRatio, null), 0.7, 0.9); break;
    case "E3": g = band(num(A(m).skipRate, null), 0.7, 0.85); break;
    case "E7": g = band(num(P(m).repeatRate, null), 0.5, 0.65); break;
    case "E8": g = band(num(P(m).topAuthorShare, null), 0.5, 0.7); break;
    case "E9": g = band(num(P(m).noveltyCount, null), 2.5, 3.5); break;
    case "E10": g = band(num(P(m).headShare, null), 0.65, 0.8); break;
    case "E11": g = band(num(GOAL(m)?.drift, null), 0.45, 0.65); break;
    case "E12": g = bandDesc(num(GOAL(m)?.drift, null), 0.12, 0.05); break;
    case "E13": g = band(num(TM(m).attentionShift ?? m?.attentionShift, null), 0.25, 0.4); break;
    case "E18": g = band(num(A(m).runSpanMin, null), 60, 100); break;
    case "E14": g = bandDesc(num(A(m).rhythmShift, null), -0.2, -0.35); break;
    case "E15": g = band(num(WT(m)?.closeSteps, null), 4, 6); break;
    // E16 的判据是"入口 < 3"，取值只有 1 或 2，三档不可能都出现（实测死档）。
    // 改成两级：两条路 = 轻，一条路 = 重；中档那句已删除。
    case "E16": g = num(WT(m)?.entryCount, null) === 1 ? GRADE.HEAVY : GRADE.LIGHT; break;
    case "E17": g = band(num(H(m).recurStreak, null), 4, 6); break;
    case "E19": g = band(num(P(m).impCount, null), 150, 300); break;
    default: g = null;
  }
  if (g !== null) return g;
  // 兜底：按判定强度分档（保证任何事件都有档位，不会出现 undefined）
  const s = num(strength, 0.8);
  if (s < 0.75) return GRADE.LIGHT;
  if (s < 0.95) return GRADE.MID;
  return GRADE.HEAVY;
}

/** 首位类目名，可能为空。 */
function topCat(m) {
  const c = P(m).ranked?.[0]?.[0];
  return typeof c === "string" && c ? c : null;
}

// ---------- 状态句词表（封闭）----------
//
// 每条都是「你」的一侧：说这个人正在变成什么样，不复述"它做了什么"（那是机制句的活）。
// 三条纪律写在文件头，这里只放词。

const STATE = {
  E1: {
    1: "你已经不太容易中途停下",
    2: "你已经很难在中途停下来",
    3: "你几乎是一次接一次地往下划",
  },
  E2: {
    1: "这一次你是挑着看的",
    2: "这一次你是挑着看的",
    3: "这一次你挑得很准，看的都是想看的",
  },
  E3: {
    1: "你还在找想看的",
    2: "到现在还没找到",
    3: "你翻了很久，一条都没找到想看的",
  },
  E4: {
    1: "你有几条是划过去的",
    2: "你在翻，但没在看",
    3: "你一直在翻，几乎没有在看",
  },
  E5: {
    1: "它补得比你划的稍快一点",
    2: "你越划越快，看进去的越来越少",
    3: "你划得飞快，它补得更快",
  },
  E6: {
    1: "你看的东西比一般人集中一些",
    2: "你看的大部分都是同一类",
    3: "你几乎看不到别的类目",
  },
  E7: {
    1: "偶尔有之前看过的东西又出现",
    2: "你看到的新东西变少了",
    3: "你看到的基本都是之前给过的",
  },
  E8: {
    1: "有几条出自同一个 UP 主",
    2: "你看到的视角变得单一",
    3: "几乎全是同一个人做的",
  },
  E9: {
    1: "它换过几次方向",
    2: "到现在还没有一种真正留住你",
    3: "它换了很多次方向，始终没定下来",
  },
  E10: {
    1: "它偏向热门的东西",
    2: "你很少看到没那么热门的东西",
    3: "它几乎只给你最火的那几条",
  },
  E11: {
    1: "它给的和你说的有些出入",
    2: "你想要的没有出现",
    3: "它给的几乎没有你想看的",
  },
  E12: {
    1: "这次方向基本是对的",
    2: "这次方向是对的",
    3: "这次方向和你说的很一致",
  },
  E13: {
    1: "你的注意力挪了一点",
    2: "你的注意力也跟着换了一次",
    3: "你的注意力整个转了过去",
  },
  E14: {
    1: "节奏稍微快了一点",
    2: "你停留的时间越来越短",
    3: "你换条的速度一直在加快",
  },
  // 注意：E15 的机制句已经在说"要绕好几步"，状态句必须换一个侧面（你这一侧的代价），
  // 否则两句话同义重复（counter/13 §5-1）。
  E15: {
    1: "你想换一种看法，得先过这一关",
    2: "你想换一种看法，得先过这一关",
    3: "你想换个看法，几乎找不到出口",
  },
  // 只有两级：E16 的取值只有 1 / 2 个入口
  E16: {
    1: "能换的路子不多，但还不止一条",
    3: "你几乎只有一条路可走",
  },
  E17: {
    1: "这几天都是这个样子",
    2: "你已经在好几个不同的日子遇到同样的情形",
    3: "这件事已经连着好些天了",
  },
  E18: {
    1: "你这次比之前停得久一点",
    2: "你每次停留的时间在变长",
    3: "你一次比一次停得更久",
  },
  E19: {
    1: "你看的东西可能会越来越像同一类人看的",
    2: "你看的东西会越来越像同一类人看的",
    3: "你看的东西几乎要变成同一类人会看的样子",
  },
};

/**
 * 取某个事件在指定档位下的状态句。
 * 没有档位词表的事件（如兜底 E20）返回 null，由调用方退回事件自带的 state。
 */
export function stateOf(id, grade) {
  const row = STATE[id];
  if (!row) return null;
  // 两级档位的事件没有中档；缺档时退到最接近的已定义档，绝不返回 null（否则那句话会整句消失）
  return row[grade] ?? row[GRADE.MID] ?? row[GRADE.HEAVY] ?? row[GRADE.LIGHT] ?? null;
}

// ---------- 机制 D：正向表述 ----------
//
// 只保留"只有负向都不成立时才说得出"的正向项。
// P1（挑着看）与 E2 同义、P6（方向对得上）与 E12 同义，它们的条件必然先触发对应事件，
// 于是永远进不了全绿分支 —— 已删除，避免"表里有、永远出不来"的死分支。
//
// 原则（counter/13 §3.1）：
//   ① 报喜必须由数据支持——没有正向判据成立就不说
//   ② 报喜不能盖过报忧——只在"一条负向都没成立"时进正文
//   ③ "没事"与"看不出"必须分开——数据不足仍然只说"看不出"

const POSITIVE = [
  {
    id: "P2",
    test: (m) => {
      const ranked = P(m).ranked ?? [];
      const top = num(ranked[0]?.[1], 1);
      return ranked.length >= 5 || top < 0.3;
    },
    text: "它给的东西挺散，没有哪一类压得很重",
  },
  {
    id: "P3",
    test: (m) => num(P(m).repeatRate, 1) < 0.15,
    text: "这次的绝大部分内容都是新出现的",
  },
  {
    id: "P4",
    test: (m) => num(P(m).authorCount, 0) >= 20 || num(P(m).authorHhi, 1) < 0.2,
    text: "这些内容来自很多不同的 UP 主",
  },
  {
    id: "P5",
    test: (m) => {
      const skip = num(A(m).skipRate, 1);
      const imp = num(A(m).impCount, 0);
      return imp >= 20 && skip < 0.4;
    },
    text: "你没有一路划到底，中间是停下来看的",
  },
  {
    id: "P7",
    test: (m) => {
      const w = WT(m);
      if (!w) return false;
      return num(w.closeSteps, 99) <= 2 && num(w.entryCount, 0) >= 3;
    },
    text: "想关的时候能很快关掉，路子也不止一条",
  },
];

/** 正向项的 id 列表（测试与工具用，避免分母写死）。 */
export const POSITIVE_IDS = Object.freeze(POSITIVE.map((x) => x.id));

/** 取所有成立的正向表述（最多两条），按固定顺序，保证确定性。 */
export function evaluatePositive(m) {
  const out = [];
  for (const p of POSITIVE) {
    let ok = false;
    try {
      ok = !!p.test(m);
    } catch {
      ok = false;
    }
    if (ok) out.push({ id: p.id, text: p.text });
    if (out.length >= 2) break;
  }
  return out;
}

/** 全绿时的一句话总述。 */
export const POSITIVE_HEAD = "这一次没出现需要提醒的处境";
/** 全绿但没有具体正向时的兜底（仍然只陈述事实）。 */
export const POSITIVE_FLAT = "没有哪一项特别突出";
/** 全绿的收束，明确不给建议。 */
export const POSITIVE_TAIL = "这几件事都还算正常，仅供参考";

// ---------- 连接词（C2）----------

/**
 * 同族用递进，异族用并列；同一个连接词全篇最多出现一次（counter/13 §5-2）。
 * usedSame / usedCross 是"这一类已经用过几次"，第二次开始换词。
 */
export function connectorFor(index, sameFamilyAsPrev, usedSame = 0, usedCross = 0) {
  if (index === 0) return "";
  if (sameFamilyAsPrev) return usedSame === 0 ? "而且，" : "更明显的是，";
  return usedCross === 0 ? "同时，" : "另一方面，";
}

// ---------- 收束句（C3）----------

/**
 * 收束句由（事件数 × 是否同族 × 跨天 × 目标方向）决定，最多一句，修饰最多一个。
 * @param {{count:number, families:number, crossDay:boolean, goal:string|null}} x
 * @returns {string|null} 只有一件事时不需要收束
 */
export function closerFor(x) {
  const count = num(x?.count, 0);
  if (count <= 1) return null;
  const same = num(x?.families, count) === 1;
  // "一件事在你这头"只有在两件事确实分处两侧时才成立；
  // 全在"它"那侧时说这句是错的（抽样 300 组里抓到过）。
  const sides = x?.sides instanceof Set ? x.sides : new Set(x?.sides ?? []);
  const bothSides = sides.has("you") && sides.has("it");
  let s;
  if (count === 2) s = same ? "这两件事是连在一起的" : bothSides ? "一件事在你这头，一件事在它那头" : "这两件事是同时出现的";
  else s = same ? "同一件事的三个面" : bothSides ? "你这头的和它那头的，一起压过来" : "三件事一起压过来的时候，更难自己察觉";
  if (x?.crossDay) s += "，而且这不是今天才有的事";
  else if (x?.goal === "drift") s += "，而且方向和你自己说的对不上";
  else if (x?.goal === "aligned") s += "，方向倒是和你自己说的一致";
  return s + "。";
}
