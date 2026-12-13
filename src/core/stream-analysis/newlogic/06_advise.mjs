// 06_advise —— D7 派生结论（只留下不需要"用户计划"的那几条）
//
// 2026-12-12（输入减法）之后这里只剩四条：
//   C06 目标一致性、C09 供给重复、C10 供给集中、C11 推送节奏。
// 它们全部由"这段时间推了什么 + 用户改过几次目标"决定，不读文本框、不读预算/期限/判据。
//
// 删掉的：C02 预算不符、C03 期限不够、C04 判据要求深度、C05 主动性（这四条要一个计划）、
// C08 可行性（要预算+期限+判据）、C13/C14 判据达成/不一致（要判据），
// 以及此前的 C01 方向偏离 / C07 排除项失效 / C12 想看的没出现 / C24 错位 / C25 趋近 /
// C26 方向一致 / C27 计划松动。台账：counter/建模/19_输入减法台账.md。
//
// D8 条目级前瞻与 D9 四个动作一并删除：它们的判据是"这一条与用户写下的目标是否一致"，
// 目标侧只剩一个意图名，没有可观测判据；留一个恒为 abstain 的判据只是假装还在判断。

import { th } from "./00_baseline.mjs";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

/** 派生结论（D7 的剩余子集）。每条都带 inputs / rule / limits / counter。 */
export function deriveClaims({ forms = [], gaps = [], supply = null } = {}) {
  const out = [];
  const g = new Map(gaps.map((x) => [x.key, x]));
  const push = (id, kind, inputs, rule, claim, strength, limits, counter) =>
    // 2026-12-12（表述层四步改造）：补 `state` —— 平台线 7 条一直有 on/off/unknown，
    // 但这四条只有"存在即成立"，表述层无法区分"没成立"与"没算过"。
    out.push({ id, state: "on", kind, inputs, rule, claim, strength, limits, counter });

  if (g.get("D6_consistency")?.state === "on") {
    // 2026-12-12（DR-N14）：D6 已关闭，这段永远不会触发。留着是为了"D6 重新启用时 C06 自动回来"，
    // **不是死代码**——它记录的是 C06 与 D6 的绑定关系。
    push("C06", "discrepancy", ["D6_consistency"], "all",
      { subject: "你设定的目标", relation: "在这段时间里改过不止一次", object: null }, "on",
      ["只陈述改过几次，不评价改得对不对"], ["若版本来自系统而非用户修改则撤回"]);
  }

  // C09 供给重复：连续同类段过长，或同一位 UP 占比过高（D5 §2 的 rep_run / rep_up）。
  // D5 §3 要求"最少样本 20 条呈现"才谈构成与重复，样本不够就不出供给类结论。
  if (supply && supply.n >= th("N_MIN")) {
    const runLong = isNum(supply.rep_run) && supply.rep_run >= th("REP_RUN_MIN");
    const upHeavy = isNum(supply.rep_up) && supply.rep_up >= th("REP_UP_SHARE");
    if (runLong || upHeavy) {
      push("C09", "pattern", ["supply"], "threshold",
        { subject: "这段供给", relation: "同一类连着出现、或同一位作者反复出现", object: null }, "hint",
        ["同时报未被归类的比例", "连续段与同作者占比分开看"], ["若未归类比例过高则撤回"]);
    }
  }

  // C10 供给集中 / C11 节奏：都用供给层的判定式，不解释原因。
  for (const f of forms) {
    if (f.form === "F3_concentrated") {
      push("C10", "pattern", ["supply"], "threshold",
        { subject: "这段供给", relation: "集中在少数类目上", object: null }, "hint",
        ["同时报未被归类的比例"], ["若未归类比例过高则撤回"]);
    }
  }
  if (supply?.n >= th("N_MIN") && supply?.flags?.tempo_fast) {
    push("C11", "pattern", ["supply"], "threshold",
      { subject: "这段时间的推送", relation: "时长偏短、或两次接受之间挨得很近", object: null }, "hint",
      ["只报中位数与间隔，不解释原因"], ["若供给条数不足 20 则撤回"]);
  } else if (supply?.n >= th("N_MIN") && supply?.flags?.tempo_slow) {
    push("C11", "pattern", ["supply"], "threshold",
      { subject: "这段时间的推送", relation: "时长偏长", object: null }, "hint",
      ["只报中位数与间隔，不解释原因"], ["若供给条数不足 20 则撤回"]);
  }
  return out;
}

/**
 * C29 意图落差：由 D9 的 `on` 派生（M12/M13）。
 *
 * **强度恒为 `hint`**：五条意图判据没有一条是直接测量，全是代理（完成率 / 时效 / 相对趋势 / 重复与注意力）。
 * 说"有迹象"是准确，说"确定"是越界。
 *
 * @param {object|null} d9 09_intent 的返回
 * @returns {Array} 0 或 1 条
 */
export function intentClaimOf(d9 = null) {
  if (!d9 || d9.state !== "on" || !d9.reason) return [];
  const subject = "你选的目标";
  const relation = {
    // 2026-12-12：命题改成**事件式**。原句"而你看得并没有更快"把度量（前后半段停留）翻成形容词，
    // 模型会照抄成"越看越走得开"这类谁都听不懂的话（表述层真机第一批实测）。
    // 现在只说动作：翻得快不快，是用户自己能核对的事。
    repeat_without_fatigue: "这段时间推荐里同一类反复出现，你也没有越翻越快",
    stale_content: "这段时间点开的内容偏旧",
    low_completion: "这段时间点开的内容，看完的比例比你平时低",
    no_decrease: "这段时间的投入比上一段多",
  }[d9.reason] ?? "这段时间的形态与你选的目标不太一样";
  return [{
    id: "C29",
    state: "on",
    kind: "discrepancy",
    inputs: ["D9_intent_form"],
    rule: "threshold",
    claim: { subject, relation, object: null },
    strength: "hint",
    limits: [
      "只看这一段时间的形态，不解释原因",
      "判据是可观测的代理，不是对你的测量",
    ],
    counter: ["若这段时间里目标改过，则撤回", "若样本或归类不足，则撤回"],
  }];
}
