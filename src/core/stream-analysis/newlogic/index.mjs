// index —— 代码级模型总装（N1–N20 的一次完整计算）
//
// 纯函数：输入是数据库行与用户声明，输出是模型层结果；不做 I/O、不读时钟（now 传入）。
// 这个文件**不接入插件**：它只证明"模型可以按链跑通"，接入由后续实现批次完成。

import { uncalibrated } from "./00_baseline.mjs";
import { scenarioOf } from "./01_events.mjs";
import { buildLedgers, mergeSessions } from "./02_ledger.mjs";
import { normalizePlan, conflictOf, progressOf, matchItem, upCountsOf } from "./03_plan.mjs";
import { supplyOf, formsOf } from "./04_shape.mjs";
import { gapsOf, normativeOf } from "./05_judge.mjs";
import { deriveClaims, prospectiveOf, strategyOf, adviceOf } from "./06_advise.mjs";
import { validateClaim } from "./07_learn.mjs";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

/** 给派生结论补治理四栏（D10），不合格的直接丢弃。 */
function govern(claims, { scope = "时段", grade = "B", temporality = "已发生" } = {}) {
  const kept = [];
  const dropped = [];
  for (const c of claims) {
    const claim = {
      ...c,
      temporality: c.kind === "normative" ? "已发生" : temporality,
      scope,
      grade,
      value: null,
      visible: true,
      counter: c.counter ?? [],
    };
    const v = validateClaim(claim);
    if (v.ok) kept.push(claim);
    else dropped.push({ id: c.id, missing: v.missing });
  }
  return { kept, dropped };
}

/**
 * 总装。
 * @param {object} input
 *   impressions/opens/plays/searches/items/goal/goalHistory/cfg/now/currentBvid/scenario/walkthrough
 */
export function runModels(input = {}) {
  const {
    impressions = [], opens = [], plays = [], searches = [], items = [],
    goal = null, goalHistory = [], cfg = {}, now, currentBvid = null, scenario = null, walkthrough = null,
  } = input;

  // N1–N4：事件 → 账本；访问级会话按活动间隔并成浏览会话（D1 §1.3）
  const ledgers = buildLedgers({ impressions, opens, plays, items, now });
  const sessions = mergeSessions(ledgers.sessions);
  // N5/N7：计划与预算（text 由调用方（M10）给；没有就按无方向处理）
  const plan = normalizePlan({ goal, text: input.text ?? null });
  const progress = progressOf({ plan, ledgers: ledgers.items, sessions, now });
  // N20：场景
  const scene = scenarioOf({ ...(scenario ?? {}), at: now });
  // N6/N8/N9：供给
  const classes = Array.isArray(cfg.classes) ? cfg.classes.length : 13;
  const supply = supplyOf({ impressions, opens, items, plan, classes, walkthrough });
  // N11：形态（取最后一个"有合格曝光"的会话——视频页那次访问可能只有 open/play，没有曝光）
  const lastSession = sessions[sessions.length - 1] ?? null;
  const sessionForForms = [...sessions].reverse().find((s) => (s.qualified ?? 0) > 0) ?? lastSession;
  const forms = formsOf({ session: sessionForForms, ledgers: ledgers.items, supply });
  // N10：差距
  const upCounts = upCountsOf(ledgers.items);
  const gaps = gapsOf({ plan, ledgers: ledgers.items, sessions, supply, searches, goalHistory, progress });
  // N12：规范（达成必须按用户自己写的判据算，见 D6 §2）
  const known = [...ledgers.items.values()].filter((l) => l.cat_l1).length;
  const sampleStats = { samples: ledgers.stats.exposures, known_rate: ledgers.items.size ? known / ledgers.items.size : 0 };
  const normative = normativeOf({ plan, gaps, sampleStats, ledgers: ledgers.items, progress });

  // N13：派生 + 治理
  const { kept: claims, dropped } = govern(deriveClaims({ forms, gaps, supply, normative }), { scope: "时段", grade: "B" });

  // N14：条目级前瞻（只在给定 currentBvid 时）
  let prospective = null, match = null, itemClaim = null;
  if (currentBvid && ledgers.items.has(currentBvid)) {
    const ledger = ledgers.items.get(currentBvid);
    const session = lastSession;
    match = matchItem(ledger, plan, session, upCounts, now);
    prospective = prospectiveOf({ ledger, session, plan, match, progress });
    if (prospective.state !== "abstain") {
      const g = { temporality: "当下", scope: "条目", grade: "B", value: null, visible: true, counter: ["若该条被重新归类或用户改计划则撤回"] };
      const claim = {
        id: "P1", kind: "prospective", inputs: ["ledger", "match"],
        rule: "d8", strength: prospective.state === "switch" ? "on" : "hint",
        claim: { subject: "这一条", relation: prospective.state === "continue" ? "与你写的方向一致且已在投入" : "不该继续", object: null },
        limits: ["只看当前会话与账本"], ...g,
      };
      itemClaim = validateClaim(claim).ok ? claim : null;
    }
  }

  // N15：策略。换方向 / 搜一下 / 关掉都不依赖"当前是哪一条"，所以没有 currentBvid 也要算；
  // 条目级的那两个动作（继续 / 换掉）仍然只在 D8 给出 continue/switch 时出现。
  const strategy = strategyOf({ normative, prospective, gaps, supply, plan, progress });

  return {
    plan, progress, scenario: scene, supply, forms, gaps, normative,
    claims, droppedClaims: dropped, prospective, match, strategy, itemClaim,
    advice: adviceOf({ strategy, supply }),
    session: lastSession,
    diagnostics: {
      uncalibrated: uncalibrated(),
      unobserved_rate: ledgers.stats.unobserved_rate,
      conflict: conflictOf(plan),
      samples: sampleStats,
      note: "模型层输出；未接入插件、未写库",
    },
  };
}
