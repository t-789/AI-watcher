// 措辞变体池：让同一个处境每次说出来的话不一样。
//
// 分工：phrasing.js 保存"标准说法"（每个（事件,档位）一句，作为兜底与基准），
// 本文件保存"另外几种说法"。结论合成时如果拿到运行标识（runId），就按
// 哈希在本池里挑一条，保证：
//   · 确定性：同一 run、同一输入，结果逐字节相同（不读时钟、不用随机数）
//   · 有变化：换一次运行、换一个情形，选中的说法就换
//   · 不重复：同一次合成里用过的说法不再用第二次
//
// 所有句子必须过 language.checkLanguage（无数字、无绝对说法、不评价用户、不猜平台意图）。

/** 每个事件的额外状态说法（标准说法仍在 phrasing.js 里）。{cat} 会填成平台侧首位类目。 */
export const STATE_VARIANTS = {
  E1: {
    1: ["有时候你会多划两下才停", "你比平常多停留了一会儿", "想走的时候，还会再看一条"],
    2: ["想停下的时候，手还在往上划", "你几次想收手，最后还是往下翻", "手上的动作比脑子快一步"],
    3: ["一条接一条，中间几乎没停过", "你已经是一路划下去，很少停顿", "往下翻的动作几乎没断过"],
  },
  E2: {
    1: ["这几条是你自己挑的", "你看的都是自己点的"],
    2: ["你点开的都是想看的", "这次你挑得比较准"],
    3: ["你想看的，这次基本都点开了", "你挑得很准，几乎没白划"],
  },
  E3: {
    1: ["你还在物色想看的东西", "你还在往下找"],
    2: ["翻到现在，还没碰到想看的", "合适的还没出现"],
    3: ["你翻了很多，没一条对味", "找了很久，还是空手"],
  },
  E4: {
    1: ["有几条是直接划过去的", "有些内容你只是路过"],
    2: ["手在动，眼睛没跟上", "你在翻，但没往心里去"],
    3: ["一直在往下翻，几乎没停住看", "手指没停，注意力没落下来"],
  },
  E5: {
    1: ["你划走一条，下一条马上就跟上", "它补货的速度比你稍快", "刚划走，新的就来了"],
    2: ["划的速度上来了，看的时间短了", "你越划越快，看进去的越来越少", "手上快过眼睛"],
    3: ["你还没看完，新的已经顶上来了", "一条接一条，你几乎没停", "根本看不过来"],
  },
  E6: {
    1: ["你的推荐里，某几类偏多", "{cat}比别的类目多一些", "类目不算散，{cat}露脸更多"],
    2: ["翻来翻去，多是同一类", "大部分都落在{cat}这一块", "换个类目看看，机会不多", "类目越来越窄，只剩那几样"],
    3: ["几乎清一色是{cat}", "除了{cat}，别的类目很少露面", "想看点别的，得翻很久", "别类目几乎不出现了"],
  },
  E7: {
    1: ["有几条是之前看过的", "偶尔会碰到看过的内容", "有些眼熟的又出现了"],
    2: ["新面孔少了，旧内容又端上来", "看过的比例在变高", "重复的比新出现的多", "同一批内容反复出现"],
    3: ["翻来翻去都是给过的", "新的很少，基本都是旧的", "想找条没看过的，很难", "首页像在重播，几乎没新的"],
  },
  E8: {
    1: ["有几条是同一个 UP 主", "某位 UP 出现得偏多"],
    2: ["来源开始集中，视角变窄", "看来看去是那几个人"],
    3: ["几乎全是同一个 UP 主", "翻半天还是同一个人"],
  },
  E9: {
    1: ["方向来回调了几次", "它换过几次方向"],
    2: ["换来换去，还没找到能留住你的", "试了几种方向，都没留住你"],
    3: ["方向换了很多次，始终没定", "一直调方向，始终没定下来"],
  },
  E10: {
    1: ["给你的偏热门", "热门的多，冷门的少", "火的更容易落到你眼前"],
    2: ["不太热门的内容，你很少见到", "小众一点的东西几乎不露面", "越冷门，越难碰上"],
    3: ["几乎只给最火的那几条", "翻来翻去都是爆款", "冷门的基本见不到"],
  },
  E11: {
    1: ["和你说的想看的有些偏差", "方向和你说的有点错位"],
    2: ["你说想看的，还没出现", "想看的没怎么露面"],
    3: ["几乎没看到你想看的", "想看的那些，基本没来"],
  },
  E12: {
    1: ["方向大致对得上", "大体上是你想看的"],
    2: ["这次和你说的比较接近", "想看的出现得比之前多"],
    3: ["和你说的很接近", "方向和你说的几乎一致"],
  },
  E13: {
    1: ["注意力偏了一点", "眼神挪了一下"],
    2: ["注意力跟着换了一次", "注意力被带走了"],
    3: ["注意力整个转了过去", "注意力基本挪到另一边"],
  },
  E14: {
    1: ["节奏快了一点", "翻得比刚才急"],
    2: ["停留的时间在变短", "看的时间越来越短"],
    3: ["换条的速度越来越快", "越往后翻得越急"],
  },
  E15: {
    1: ["想换个看法，要多走几步", "关掉个性化，得先绕一下"],
    2: ["想换种看法，被卡了几步", "得先过几道设置才能改"],
    3: ["想换个看法，几乎找不到入口", "出口很难找，基本绕不出来"],
  },
  E16: {
    1: ["能换的路子不多，但还有别的", "还有一两个别的入口"],
    3: ["几乎只有默认这一条路", "除了默认，几乎没有别的入口"],
  },
  E17: {
    1: ["这几天都差不多", "最近几天都是这个样子"],
    2: ["好几个不同的日子都碰上了", "不是头一回遇到"],
    3: ["这事儿连着好些天了", "一天两天，已经好些天"],
  },
  E18: {
    1: ["这次停得比之前久一点", "比上次多待了一会儿"],
    2: ["每次停的时间在变长", "一次比一次多待一点"],
    3: ["一次比一次久", "每次都停得更长"],
  },
  E19: {
    1: ["你看的东西开始往同一处收", "内容在慢慢收窄"],
    2: ["越来越像同一类人会看的", "和同一类人看的越来越像"],
    3: ["几乎要变成同一类人的样子", "已经很像同一类人看的"],
  },
};

/** 额外机制句（缺省用 phrasing 之外的 events.js 原句）。E2/E18 本来就只有状态句。 */
export const MECH_VARIANTS = {
  E1: ["它把你想要的隔几条才给一次"],
  E3: ["你一直在往下找想看的"],
  E4: ["内容一直在往下滚"],
  E5: ["你划走一条，它立刻补上一条"],
  E6: ["它给你的大多集中在同一类"],
  E7: ["它把看过的内容又端上来了", "旧内容被重新端上来", "同一批东西反复出现"],
  E8: ["它给的内容多来自同一个人"],
  // 不写"像在试哪一种能留住你"：那是在猜平台意图
  E9: ["它一直在换方向给你"],
  E10: ["它偏向把最多人看的给你"],
  E11: ["它给的和你说的不是一路"],
  E12: ["它给的离你想看的比较近"],
  E13: ["你看到的内容中途换了方向"],
  E14: ["内容的节奏越来越快"],
  E15: ["想关掉个性化推荐，得绕几步"],
  E16: ["可用的入口只有默认那一条"],
  E17: ["这种样子不是今天才有"],
  // 不写"平台把你归进某一类"：那是在推断平台画像
  E19: ["它给你的内容在向同一类收"],
};

/** 额外连接词（原有三种之外）。同一次合成里每个最多用一次。 */
export const CONNECTOR_VARIANTS = ["与此同时，", "此外，", "再看另一边，"];

/** 收束句的额外说法，键与 closerFor 的判定维度一致。 */
export const CLOSER_VARIANTS = {
  sameTwo: ["这两件事是一路来的", "它们连着一起出现"],
  crossTwoBoth: ["你这边一件，它那边一件", "一头是你，一头是它"],
  crossTwoOne: ["这两件事一起出现"],
  sameThree: ["这三件是同一回事的三个面"],
  crossThreeBoth: ["两边一起压过来"],
  crossThreeOne: ["三件事同时压过来"],
};

/**
 * 两句话是否共享 3 字以上的片段。机制句与状态句拼在一起时要避开，
 * 否则会出现"之前给过的…又端上来了，旧内容又端上来"这种同义反复。
 */
export function sharesPhrase(a, b, n = 3) {
  const x = String(a ?? "");
  const y = String(b ?? "");
  if (x.length < n || y.length < n) return false;
  for (let i = 0; i + n <= x.length; i += 1) {
    if (y.includes(x.slice(i, i + n))) return true;
  }
  return false;
}

/** 全绿分支（没出现需要提醒的处境）的说法变体。 */
export const CLEAR_VARIANTS = {
  head: ["这一次没看到需要提醒的处境", "这次没有需要提醒的地方", "这一轮没什么要提醒的"],
  flat: ["没有哪一项特别突出", "看不出哪一项占得特别多", "各项都还好，没有明显偏的"],
  tail: ["这几件事都还算正常，仅供参考", "整体看比较平稳，仅供参考", "这些只是参考，不用当成结论"],
  P2: ["它给的东西挺散，没有哪一类压得很重", "类目分得比较开，没有压倒性的一类"],
  P3: ["这次的绝大部分内容都是新出现的", "重复的很少，大多是没见过的"],
  P4: ["来源挺分散，不是总那几个人", "出处比较多样，没有集中到少数人"],
  P5: ["你没有一路划到底，中间有停下来", "中间停过，不是从头划到尾"],
  P7: ["想换个看法时，路不算难找", "改设置的入口不算深"],
};

/** FNV-1a：小、快、稳定，用于把种子映射到下标。 */
export function hashSeed(text) {
  let h = 2166136261;
  const s = String(text ?? "");
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * 从候选里挑一条：确定性、避开本次已用过的说法。
 * @param {string[]} list
 * @param {string} seedText
 * @param {Set<string>} used
 * @returns {string|null}
 */
export function pickVariant(list, seedText, used) {
  if (!Array.isArray(list) || list.length === 0) return null;
  const start = hashSeed(seedText) % list.length;
  for (let k = 0; k < list.length; k += 1) {
    const cand = list[(start + k) % list.length];
    if (!used || !used.has(cand)) return cand;
  }
  return null;
}

/** 取平台侧首位类目名，用于把 {cat} 填成具体对象；没有就返回 null。 */
export function topCategory(m) {
  const ranked = m?.platform?.ranked;
  if (!Array.isArray(ranked) || ranked.length === 0) return null;
  const first = ranked[0];
  const name = Array.isArray(first) ? first[0] : first?.cat;
  return typeof name === "string" && name.trim() ? name.trim() : null;
}

/** 把占位符填成具体类目；没有类目信息时返回 null（调用方退回不带类目的说法）。 */
export function fillCategory(template, m) {
  const cat = topCategory(m);
  if (template.includes("{cat}")) {
    if (!cat) return null;
    return template.replace(/\{cat\}/g, cat);
  }
  return template;
}

/** 收束句的键：与 closerFor 的判定顺序保持一致。 */
export function closerKey({ count, families, sides, crossDay, goal }) {
  const bothSides = sides instanceof Set ? sides.has("you") && sides.has("it") : false;
  if (count === 2) {
    if (families === 1) return "sameTwo";
    return bothSides ? "crossTwoBoth" : "crossTwoOne";
  }
  if (count >= 3) {
    if (families === 1) return "sameThree";
    return bothSides ? "crossThreeBoth" : "crossThreeOne";
  }
  return null;
}

/**
 * 一次合成的取词器：把"种子 + 已用集合"包起来，避免调用处到处传参数。
 * @param {string} seed 运行标识（runId）
 */
export function createPicker(seed) {
  const used = new Set();
  const at = (key) => String(seed ?? "") + "|" + key;
  return {
    /** 额外状态说法；没有可用变体时返回 null，调用方用标准说法。 */
    state(id, grade, m, avoid = null) {
      const list = STATE_VARIANTS[id]?.[grade];
      if (!list) return null;
      const filled = list.map((t) => fillCategory(t, m)).filter(Boolean);
      if (filled.length === 0) return null;
      const seedText = at("state|" + id + "|" + grade);
      // 先按哈希顺序找一条不与机制句撞词、也没用过的；都不行才返回 null（调用方退回标准说法）
      const start = hashSeed(seedText) % filled.length;
      for (let k = 0; k < filled.length; k += 1) {
        const cand = filled[(start + k) % filled.length];
        if (used.has(cand)) continue;
        if (avoid && sharesPhrase(String(avoid), cand)) continue;
        return cand;
      }
      return null;
    },
    mech(id) {
      const list = MECH_VARIANTS[id];
      if (!list) return null;
      return pickVariant(list, at("mech|" + id), used);
    },
    connector(i, seedKey) {
      return pickVariant(CONNECTOR_VARIANTS, at("conn|" + seedKey), used);
    },
    clear(key) {
      const list = CLEAR_VARIANTS[key];
      if (!list) return null;
      return pickVariant(list, at("clear|" + key), used);
    },
    closer(key) {
      const list = CLOSER_VARIANTS[key];
      if (!list) return null;
      return pickVariant(list, at("closer|" + key), used);
    },
    /** 记录一句已经用过的文本（标准说法与模型改写也要记，避免与变体重合）。 */
    remember(text) {
      if (text) used.add(String(text));
    },
    used,
  };
}
