// 结论层（2026-12-15）：把判定层已经判出来的主类型和主要发现，说成用户能读懂的一句话。
//
// 纪律：
//   · 这里不做判定、不改阈值、不加事实；只是把 main_type / 主要 findings 映射成用户语言；
//   · verdict 是"必须说出的主结论"，findings 是"必须体现的模型发现"；
//   · 不要求内部名称原样出现（避免重新回到"术语 + 冒号"的小标题）；
//   · anchors 只用于校验器判断"这句话有没有说结论"，不参与判定，也不进入提示词。
const isText = (v) => typeof v === "string" && v.trim().length > 0;

const VERDICT_SPECS = Object.freeze({
  skim: {
    title: "没有真正看进去",
    statement: "这一段时间你点开了一些内容，但没有真正看进去。",
    anchor: /只是在划|在划|没有在看|没在真正看|没有真正看|没真正看进去|没看进去|没真正看进去|点开就划走|看到底的少|没有一条看到底|没看完|没有看完|顺着推荐流翻看|没有.{0,8}停下来细看/,
  },
  mismatch: {
    title: "对不上",
    statement: "你想看的和它给的对不上。",
    anchor: /对不上|对不上号|没对上|不一致|不相符|差了一截|和你想.{0,8}(?:不同|不一样|不合|对不上)/,
  },
  optional: {
    title: "还有没碰的选择",
    statement: "它给过别的类，你一直没点开，其实还有没碰的选择。",
    anchor: /没点开|没有点开|没碰|没有碰|没打开|没有打开|一条都没点开|一条都没有点开|还有.{0,6}(?:没|别的|可点|可选|选择)|别的类.{0,6}(?:没|未|没碰)|它给过.{0,8}(?:别的|其他)/,
  },
  vanish: {
    title: "能看到的少了",
    statement: "这一段时间能看到的类比上一段少了。",
    anchor: /少了|变少|收窄|窄了|比上一段.{0,6}(?:少|窄)|不再出现|看不到了|能看到的类.{0,6}(?:少|变)|范围.{0,6}(?:窄|小)|少了几类/,
  },
  aligned: {
    title: "对上了",
    statement: "这一段时间你要的和它给的对上了。",
    anchor: /对上了|对得上|一致|符合|你要的.{0,10}它给|没有要注意的地方/,
  },
});

const NONE_SPECS = Object.freeze({
  unclassified: {
    title: "没有形成明确类型",
    statement: "这一段时间没有出现能明确归入某一类的情况。",
    anchor: /没有.{0,6}(?:出现|形成).{0,10}(?:明确|能归|可归|归类)|不能明确归入|看不出.{0,8}(?:是哪一|什么情况|哪一类|类型)|说不上.{0,6}(?:情况|哪一类)|没有明确(?:类型|归属|情况)|没有归入/,
  },
  insufficient: {
    title: "暂时判不了",
    statement: "这一段时间能确认的结论还不够，暂时判不了。",
    anchor: /判不了|还看不出|看不出来|记录.{0,6}(?:少|不够)|还说明不了|无法判断|能确认的.{0,6}不够|资料不足|说不了/,
  },
});

// findings 的校验锚点：只认"用日常说法说出了这个发现"，不认内部名字。
// 未知 id 不拦（宁可放过，不因词表不全把正常文本判死）；新增 claim 时应补到这里。
export const FINDING_ANCHORS = Object.freeze({
  C06: /目标.{0,6}(?:改|变|换)|换过目标|改过目标|目标版本/,
  C09: /同一类|同类|连着|连续|反复|重复|翻来覆去|一条接一条/,
  C10: /集中|大半|几乎只有|只剩|主要.{0,4}(?:是|给|推)|几类/,
  C11: /很短|偏短|时长.{0,4}短|一条接一条|几乎没有停|翻得快|节奏/,
  C15: /少了|变少|收窄|窄了|比上一段.{0,6}(?:少|窄)|不再出现|看不到了|能看到的类.{0,6}(?:少|变)|范围.{0,6}(?:窄|小)/,
  C16: /同一(?:位|个)?(?:作者|UP|来源)|同一来源|来源.{0,4}(?:单一|集中)|总是.{0,3}(?:同一位|同一个)/,
  C17: /热度|最热|火|播放量.{0,4}高|高播放/,
  C18: /新.{0,3}类目|新出现|出现.{0,3}新/,
  C19: /一直|持续|连着.{0,4}(?:天|一阵)|反复/,
  C20: /贴(?:着|合)|重合|你(?:在看|点开)的.{0,20}(?:推荐|推|给)|推荐.{0,12}(?:你(?:在看|点开)|都有)|和你(?:在看|点开)的.{0,8}(?:一致|对得上)/,
  C22: /顺着|跟着推荐|推荐.{0,4}(?:递|给|推)|来自.{0,6}推荐|没有自己(?:找|搜|挑)/,
  C28: /类.{0,8}(?:少|变窄)|构成.{0,8}窄|范围.{0,8}变窄|能看到的类.{0,8}少/,
  C29: /对不上|没对上|不一致|和你想|你想|按你|目标/,
  F1: /划走|翻得快|很快|几乎没停|看一眼/,
  F2: /看完|看到底|看到了底|看完整|从头.{0,4}看/,
  F3: /集中|一类/,
  F4: /分散|几类|多类|不止一类/,
  F5: /越看越(?:快|急)|后面.{0,6}(?:快|急)|越来越快/,
  F6: /来自.{0,6}推荐|推荐.{0,4}(?:递|给|推)|跟着推荐|只点.{0,4}推荐/,
  F7: /同一个视频|同一条.{0,6}(?:又|再次)|换过?位置|换了?位置|摆到过.{0,8}位置|不止一个位置|重复出现/,
});

function c21FindingOk(text) {
  const narrow = FINDING_ANCHORS.C15.test(text) || /范围.{0,6}(?:窄|小)|类.{0,6}少/.test(text);
  const repeat = FINDING_ANCHORS.C09.test(text);
  const fit = FINDING_ANCHORS.C20.test(text);
  return narrow && repeat && fit;
}

/** 判定层已判出的状态 → 主结论。不新增判定。 */
export function buildConclusions({ stages, judgements = {}, claims = [], gapsUnknown = [], intentForm = null } = {}) {
  const main = Array.isArray(judgements?.main) ? judgements.main : [];
  const firstType = stages?.main_type ?? "none";
  let state = firstType;
  let variant = null;
  let spec = VERDICT_SPECS[state] ?? null;
  if (state === "none" || !spec) {
    state = "none";
    variant = Array.isArray(claims) && claims.length > 0 ? "unclassified" : "insufficient";
    spec = NONE_SPECS[variant];
  }
  const limits = [];
  const addLimit = (text) => {
    if (isText(text) && !limits.includes(text.trim())) limits.push(text.trim());
  };
  for (const g of Array.isArray(gapsUnknown) ? gapsUnknown : []) {
    if (g?.key === "D9_intent_form") addLimit(g.text);
  }
  if (intentForm?.state === "unknown") addLimit(intentForm.reason_text);
  const findings = main.filter((j) => j && isText(j.id)).map((j) => ({
    id: j.id,
    title: j.name ?? null,
    statement: j.statement ?? stripName(j.name, j.judgement) ?? j.fact ?? "",
    strength: j.strength === "on" ? "on" : "hint",
    basis: [j.id],
  }));
  return {
    verdict: {
      state,
      variant,
      type_label: stages?.type_label ?? null,
      title: spec.title,
      statement: spec.statement,
      strength: "on",
      basis: main.map((j) => j.id).filter(Boolean),
      limits,
    },
    findings,
  };
}

function stripName(name, judgement) {
  if (!isText(judgement)) return null;
  const prefix = isText(name) ? name + "：" : "";
  return prefix && judgement.startsWith(prefix) ? judgement.slice(prefix.length) : judgement;
}

/** 主结论句是否说对了状态。text 传第④段第一句。 */
export function verdictTextOk(state, variant, text) {
  const s = String(text ?? "");
  if (!s.trim()) return false;
  const spec = state === "none"
    ? NONE_SPECS[variant] ?? NONE_SPECS.unclassified
    : VERDICT_SPECS[state] ?? null;
  return spec ? spec.anchor.test(s) : false;
}

/** 四段里有没有把人话的 finding 说出来。 */
export function findingTextOk(text, id) {
  if (id === "C21") return c21FindingOk(text);
  const anchor = FINDING_ANCHORS[id];
  return anchor ? anchor.test(text) : true;
}
