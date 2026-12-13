// selfcheck —— 代码级模型的自检（不接入插件、不写库、不改 tests/）
// 运行：node selfcheck.mjs   （退出码 0 = 全过）
//
// 2026-12-12（输入减法）之后自检的重点变了：
//   · 一半断言是"确认某样东西**不存在**"——被删掉的判据不能借尸还魂；
//   · 另一半是"确认剩下的链条还活着"：账本 / 供给 / 形态 / D6 / C06-C11 / 平台线 / 治理。
// 历史：第 8 节「采纳与有效性」随 D13 撤销删除（2026-12-11）。
// 台账：counter/建模/19_输入减法台账.md。

import { runModels } from "./index.mjs";
import { th } from "./00_baseline.mjs";
import { validateClaim, reviewText } from "./07_learn.mjs";
import { buildLedgers } from "./02_ledger.mjs";
import { buildFactSheet } from "../expression/facts.js";
import { checkOverview } from "../expression/validate.js";

const T0 = 1800000000000;
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok, detail });
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? "  — " + detail : ""));
};

/* ---------------- 合成数据 ---------------- */
const mkItem = (i, cat, up, dur, extra = {}) => ({
  bvid: "BV1" + String(i).padStart(9, "0"),
  title: "视频 " + i, cat_l1: cat, up_mid: up, duration_s: dur,
  is_ad: false, pubdate_ts: T0 - 86400000, ...extra,
});
// 池子 24 条（18 游戏 / 4 知识 / 2 美食）：供给类结论有 `N_MIN = 20` 的样本门槛。
const items = [
  ...Array.from({ length: 18 }, (_, i) => mkItem(i, "游戏", "u1", 300)),
  ...Array.from({ length: 4 }, (_, i) => mkItem(20 + i, "知识", "u2", 900)),
  mkItem(30, "美食", "u3", 240),
  mkItem(31, "美食", "u3", 240),
];
const byCat = (cat) => items.filter((x) => x.cat_l1 === cat);

const impressions = [];
let at = T0;
for (const it of items) {
  impressions.push({ bvid: it.bvid, session_id: "s1", page_context: "home", at, visible_ms: 4200, visible_ratio: 1, gazed: true, entry_index: 0 });
  at += 20 * 1000;
}
const gameA = byCat("游戏")[0].bvid;
const gameB = byCat("游戏")[1].bvid;
const opens = [
  { bvid: gameA, session_id: "s1", at: T0 + 1000 },
  { bvid: gameB, session_id: "s1", at: T0 + 200000 },
];
const plays = [
  { bvid: gameA, session_id: "s1", at: T0 + 3000, play_seconds: 2, progress_ratio: 0.01 },   // 强拒绝
  { bvid: gameB, session_id: "s1", at: T0 + 201000, play_seconds: 180, progress_ratio: 0.9 }, // 深看
];
const goal = { goal_text: "这周只想看游戏实况", intent_mode: "relax", updated_at: T0 - 3 * 86400000, version: 1 };

/* ---------------- 1. 总装 ---------------- */
const out = runModels({
  impressions, opens, plays, searches: [], items, goal, goalHistory: [{ version: 1 }], now: T0 + 600000,
  cfg: { classes: Array.from({ length: 13 }, (_, i) => "c" + i) },
});
check("总装返回存活节点", !!(out.intent && out.supply && out.forms && out.gaps && out.claims && out.facts && out.platform && out.combined));
check("账本：24 条", out.diagnostics.samples.samples === 24, "got " + out.diagnostics.samples.samples);
const led = buildLedgers({ impressions, opens, plays, items, now: T0 + 600000 });
check("账本识别强拒绝（gameA 播 2 秒）", led.items.get(gameA).responses.strong_reject >= 1);
check("账本识别接受（gameB 播 180 秒）", led.items.get(gameB).responses.accept >= 1);

/* ---------------- 2. 目标侧已整块删除（回归护栏） ---------------- */
const gone = ["plan", "progress", "normative", "prospective", "strategy", "advice", "match", "itemClaim"];
check("目标侧节点已删除（不借尸还魂）", gone.every((k) => out[k] === undefined), gone.filter((k) => out[k] !== undefined).join(","));
check("完整装配里没有计划对象", out.facts.plan === undefined && out.facts.progress === undefined && out.facts.normative === undefined);
check("事实块不再带 keywords / exclude / done / coverage", out.facts.plan === undefined
  && out.facts.coverage === undefined);
check("意图原样保留（分析的唯一目标来源）", out.intent.mode === "relax" && out.intent.present === true, JSON.stringify(out.intent));

/* ---------------- 3. 供给 ---------------- */
check("供给构成以游戏为主", (out.supply.comp["游戏"] ?? 0) > 0.7, JSON.stringify(out.supply.comp));
check("集中形态成立（F3）", out.forms.some((f) => f.form === "F3_concentrated"), JSON.stringify(out.forms.map((f) => f.form)));
check("覆盖缺口/对齐/探索仍不存在", out.supply.flags.coverage_gap === undefined && out.supply.alignment === undefined && out.supply.exploration === undefined);

/* ---------------- 4. 差距：D6 关闭 + D9 意图落差 ---------------- */
const g = new Map(out.gaps.map((x) => [x.key, x]));
check("差距只剩 D6 与 D9", out.gaps.length === 2 && g.has("D6_consistency") && g.has("D9_intent_form"), JSON.stringify([...g.keys()]));
for (const k of ["D1_direction", "D2_volume", "D3_horizon", "D4_depth", "D5_initiative", "D7_exclusion", "D8_feasibility"]) {
  check("差距 " + k + " 已删除", !g.has(k));
}
check("D6 恒判不了（threshold_uncalibrated，DR-N14）", g.get("D6_consistency").state === "unknown" && g.get("D6_consistency").reason === "threshold_uncalibrated", JSON.stringify(g.get("D6_consistency")));
check("relax + 同类反复且注意力不降 → D9=on", g.get("D9_intent_form").state === "on" && g.get("D9_intent_form").reason === "repeat_without_fatigue", JSON.stringify(g.get("D9_intent_form")));
check("D9 不产出数值（value 恒 null）", g.get("D9_intent_form").value === null);
check("D9 带人话原因（reason_text）", g.get("D9_intent_form").state === "on" || typeof g.get("D9_intent_form").reason_text === "string");

/* ---------------- 5. 派生结论 ---------------- */
check("派生结论带四栏", out.claims.every((c) => c.temporality && c.scope && c.grade && Array.isArray(c.counter)));
check("C09 供给重复成立", out.claims.some((c) => c.id === "C09"), JSON.stringify(out.claims.map((c) => c.id)));
const deadClaims = ["C01", "C02", "C03", "C04", "C05", "C07", "C08", "C12", "C13", "C14", "C23", "C24", "C25", "C26", "C27"];
check("判据/方向类结论已删除", !out.claims.some((c) => deadClaims.includes(c.id)), JSON.stringify(out.claims.map((c) => c.id)));
check("平台线仍在（C15–C21）", Array.isArray(out.platform) && out.platform.length === 7 && out.platform.every((c) => c.id?.startsWith("C1") || c.id?.startsWith("C2")));

/* ---------------- 6. 没有目标时如实收口 ---------------- */
const bare = runModels({ impressions, opens, plays, searches: [], items, goal: null, now: T0 + 600000, cfg: { classes: ["游戏"] } });
check("无目标 → D6 仍判不了（阈值未校准）", bare.gaps[0].state === "unknown" && bare.gaps[0].reason === "threshold_uncalibrated", JSON.stringify(bare.gaps[0]));
check("无目标 → D9 判不了（no_goal）", bare.intentForm.state === "unknown" && bare.intentForm.reason === "no_goal", JSON.stringify(bare.intentForm));
check("无目标 → 目标侧结论一条都不出", !bare.claims.some((c) => ["C06"].includes(c.id)));

/* ---------------- 7. D6 关闭 → C06 不再出现；D9 的失败返回 ---------------- */
const churn = runModels({
  impressions, opens, plays, searches: [], items, goal,
  goalHistory: [{ version: 1 }, { version: 2 }], now: T0 + 600000,
  cfg: { classes: Array.from({ length: 13 }, (_, i) => "c" + i) },
});
check("目标改过两次也不再出 C06（D6 已关闭）", !churn.claims.some((c) => c.id === "C06"), JSON.stringify(churn.claims.map((c) => c.id)));
check("目标改过两次 D6 仍是 unknown", churn.gaps.find((x) => x.key === "D6_consistency").state === "unknown");
// 窗内改过目标（历史落在本窗内且版本 ≥2）→ D9 判不了
const changed = runModels({
  impressions, opens, plays, searches: [], items, goal,
  goalHistory: [{ version: 1, effective_from: T0 + 1000 }, { version: 2, effective_from: T0 + 2000 }],
  now: T0 + 600000, cfg: { classes: Array.from({ length: 13 }, (_, i) => "c" + i) },
});
check("窗内改过目标 → D9=unknown(goal_changed)", changed.intentForm.state === "unknown" && changed.intentForm.reason === "goal_changed", JSON.stringify(changed.intentForm));
check("D9 判不了时不出 C29", !changed.claims.some((c) => c.id === "C29"));
// 意图不认识 → intent_unknown
const weird = runModels({
  impressions, opens, plays, searches: [], items,
  goal: { ...goal, intent_mode: "nope" }, goalHistory: [{ version: 1 }], now: T0 + 600000,
  cfg: { classes: Array.from({ length: 13 }, (_, i) => "c" + i) },
});
check("未知意图 → D9=unknown(intent_unknown)", weird.intentForm.reason === "intent_unknown", JSON.stringify(weird.intentForm));
// 没有重复供给 → relax 判 off（判据未触发，不是达成）
const flatItems = Array.from({ length: 24 }, (_, i) => mkItem(100 + i, i % 2 ? "知识" : "游戏", "up" + i, 300));
const flatImps = flatItems.map((it, i) => ({
  bvid: it.bvid, session_id: "s1", page_context: "home", at: T0 + i * 5000,
  visible_ms: 4200, visible_ratio: 1, gazed: true, entry_index: 0,
}));
const noRepeat = runModels({
  impressions: flatImps, opens: [], plays: [], searches: [], items: flatItems, goal,
  goalHistory: [{ version: 1 }], now: T0 + 600000, cfg: { classes: ["游戏", "知识"] },
});
check("没有重复供给 → D9=off(no_repeat)", noRepeat.intentForm.state === "off" && noRepeat.intentForm.reason === "no_repeat", JSON.stringify(noRepeat.intentForm));

/* ---------------- 7b. C29 与归因 ---------------- */
const c29 = out.claims.find((c) => c.id === "C29");
check("D9=on → 出 C29", !!c29, JSON.stringify(out.claims.map((c) => c.id)));
check("C29 强度恒为 hint（代理，不是测量）", c29?.strength === "hint", String(c29?.strength));
check("C29 带 counter（可撤回）与 limits", Array.isArray(c29?.counter) && c29.counter.length > 0 && Array.isArray(c29?.limits));
check("归因在 D9=on 时给出两侧事实", out.attribution?.state === "on" && out.attribution.platform.length > 0 && out.attribution.user.length > 0, JSON.stringify(out.attribution));
check("归因每侧不超过 2 条", out.attribution.platform.length <= 2 && out.attribution.user.length <= 2);
check("归因不产出因果词", !/因为|所以|导致|使得/.test(JSON.stringify(out.attribution)));
check("D9 判不了时归因 state=off", changed.attribution.state === "off" && changed.attribution.reason === "no_gap", JSON.stringify(changed.attribution));

/* ---------------- 7c. 概览两块（M15） ---------------- */
const sheetO = buildFactSheet(out);
check("概览 headline 非空", typeof sheetO?.overview?.headline === "string" && sheetO.overview.headline.length > 0, JSON.stringify(sheetO?.overview));
// 2026-12-12（四步改造）：概览从"形态描述 + 目标原话"改成"⑤ 建议 + 一句理由"，且**零数字**。
// 数字只在依据区——这是用户裁定，也是面板上前置位置的唯一硬要求。
check("概览零数字（数字只在依据区）", !/[0-9０-９]/.test(JSON.stringify(sheetO?.overview ?? {})), JSON.stringify(sheetO?.overview));
check("概览第二块是理由（不再引用户原话）", typeof sheetO?.overview?.basis === "string" && sheetO.overview.basis.length > 0, JSON.stringify(sheetO?.overview?.basis));
check("概览不产出 direction / criteria（前端标题写死）", sheetO?.overview?.direction === undefined && sheetO?.overview?.criteria === undefined);
check("概览校验通过（checkOverview）", checkOverview(sheetO?.overview).ok === true, JSON.stringify(checkOverview(sheetO?.overview)));
check("事实单不再带 plan / coverage / normative", sheetO?.plan === undefined && sheetO?.coverage === undefined && sheetO?.normative === undefined);
check("事实单带 intent_form 与 attribution", !!sheetO?.intent_form && !!sheetO?.attribution);

/* ---------------- 8. 供给节奏 ---------------- */
check("节奏间隔按两次接受算（tempo_gap）", out.supply.tempo_gap === 199, String(out.supply.tempo_gap));
check("重复：连续同类段与同作者占比都算出来", out.supply.rep_run >= 3 && out.supply.rep_up > 0.5, JSON.stringify({ run: out.supply.rep_run, up: out.supply.rep_up }));

/* ---------------- 9. 只有 open/play、没有曝光的条目（直接打开的视频页） ---------------- */
const direct = buildLedgers({
  impressions: [],
  opens: [{ bvid: "BV1onlyopen0", session_id: "s9", at: T0 + 5000 }],
  plays: [{ bvid: "BV1onlyopen0", session_id: "s9", at: T0 + 6000, play_seconds: 90, progress_ratio: 0.5 }],
  items: [{ bvid: "BV1onlyopen0", title: "直接打开的视频", cat_l1: "游戏", up_mid: "u9", duration_s: 300, is_ad: false }],
  now: T0 + 600000,
});
const directLg = direct.items.get("BV1onlyopen0");
check("账本收下没有曝光、只有 open/play 的条目", !!directLg);
check("那种条目记 not_rendered（不当 0）", directLg?.unobserved.includes("not_rendered") && directLg?.n_exposures === 0, JSON.stringify(directLg?.unobserved));
check("那种条目照样算一次接受", directLg?.responses.accept === 1, JSON.stringify(directLg?.responses));
check("会话也能从 open 建起来（视频页访问）",
  direct.sessions.length === 1 && direct.sessions[0].accepts === 1 && direct.sessions[0].impressions === 0,
  JSON.stringify(direct.sessions.map((s) => ({ a: s.accepts, i: s.impressions }))));

/* ---------------- 10. 治理与禁语 ---------------- */
check("治理：缺 counter 被拒", validateClaim({ temporality: "已发生", scope: "条目", grade: "B", counter: [] }).ok === false);
check("治理：C 级带数值被拒", validateClaim({ temporality: "已发生", scope: "时段", grade: "C", value: 1, counter: ["x"] }).ok === false);
check("治理：当下 + 时段 被拒", validateClaim({ temporality: "当下", scope: "时段", grade: "B", counter: ["x"] }).ok === false);
check("禁语审查：平台想 → RC1", reviewText("平台想留住你").hits.includes("RC1"));
check("禁语审查：数字 → RC9", reviewText("你看了 70 分钟").hits.includes("RC9"));
check("阈值表可读", th("N_MIN") === 20);

/* ---------------- 汇总 ---------------- */
const failed = results.filter((r) => !r.ok);
console.log("\n" + (failed.length ? "FAIL " + failed.length + " 项 / 共 " + results.length : "全部 " + results.length + " 项 PASS"));
process.exit(failed.length ? 1 : 0);
