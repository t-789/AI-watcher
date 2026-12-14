// 表述层 v14 的两条新写法要在校验器层面成立（2026-12-14）。
//
// 背景：v14 给"没有判出机制"的那一批单独开了一条出路——④ 只写「命名 + 这一次还说不清是哪一环 + 收口」。
// 如果这条写法自己过不了 `validateReadout`，提示词写它就是白写（模型照做，然后整份被判废）。
// 同时钉住另一半：示范句用「；」分开三个环节时不能被 `verdict_too_short` 判废，
// 但两句话的 ④ 该拦还是要拦——闸门不能顺势放水。
import test from "node:test";
import assert from "node:assert/strict";
import { runModels } from "../../src/core/stream-analysis/newlogic/index.mjs";
import { buildFactSheet } from "../../src/core/stream-analysis/expression/facts.js";
import { validateReadout } from "../../src/core/stream-analysis/expression/validate.js";

const DAY = 86400000;
const NOW = 1800000000000;
const SESSION = "s1";
const CLASSES = ["游戏", "知识", "美食", "音乐", "生活"];

/** 一份"平台线 + 用户线都成立"的事实单（与 probe-express / probe-facts 同构）。 */
function fixture() {
  const items = [];
  const imps = [];
  const plays = [];
  const opens = [];
  const mk = (b, cat, up, vc) => ({
    bvid: b, title: "t-" + b, cat_l1: cat, up_mid: up, duration_s: 300,
    view_count: vc, pubdate_ts: NOW - 10 * DAY, is_ad: false,
  });
  const imp = (b, at) => ({
    bvid: b, session_id: SESSION, page_context: "home", at,
    visible_ms: 4000, visible_ratio: 1, gazed: true, entry_index: 0,
  });
  CLASSES.forEach((cat, ci) => {
    for (let i = 0; i < 5; i += 1) {
      const b = `P${ci}${i}`;
      items.push(mk(b, cat, "u" + ci, 3e5));
      imps.push(imp(b, NOW - 10 * DAY + i * 1000));
    }
  });
  for (let i = 0; i < 14; i += 1) { const b = `N${i}`; items.push(mk(b, "游戏", "upA", 1.2e6)); imps.push(imp(b, NOW - 2 * DAY + i * 1000)); }
  for (let i = 0; i < 6; i += 1) { const b = `M${i}`; items.push(mk(b, "知识", "u2", 1e5)); imps.push(imp(b, NOW - 2 * DAY + 30000 + i * 1000)); }
  for (let i = 0; i < 4; i += 1) { const b = `F${i}`; items.push(mk(b, "美食", "u3", 1e5)); imps.push(imp(b, NOW - 2 * DAY + 60000 + i * 1000)); }
  for (const b of ["M0", "M1", "M2", "M3", "F0", "F1", "F2", "N0"]) {
    plays.push({ bvid: b, session_id: SESSION, at: NOW - 2 * DAY + 90000, play_seconds: 120, progress_ratio: 0.6 });
    opens.push({ bvid: b, session_id: SESSION, at: NOW - 2 * DAY + 80000 });
  }
  const models = runModels({
    impressions: imps, opens, plays, searches: [], items,
    goal: { goal_text: "这周看游戏", intent_mode: "relax", updated_at: NOW - 9e6, version: 1 },
    goalHistory: [{ version: 1 }], now: NOW, cfg: { classes: CLASSES },
  });
  return buildFactSheet(models);
}

const sheet = fixture();
const mains = sheet.judgements.main;
const byId = new Map(sheet.claims.map((c) => [c.id, c]));

/** 合规的四段（④ 按当前口径写：命名 + 机制三条 + 收口）。 */
function bundle(verdictText) {
  return {
    readout: [
      "这段时间你点开的不多，基本是点开就划走，没有一条看到底。",
      "平台一直在给你新的，推来推去都是同一类；它也推过别的几类，你一条都没有点开。",
      "你想放松。把两边放在一起看：它给的那些和你点开的那些，是一条线上的。",
      verdictText,
    ],
    evidence: mains.map((j) => ({ claim_id: j.id, text: byId.get(j.id)?.stats?.[0]?.text ?? "（无）" })),
  };
}

/** 把事实单改成"没有机制可用"（机制两端都清掉，与 stages.js 里返回 null 的形状一致）。 */
function withoutMechanism() {
  return {
    ...sheet,
    stages: { ...sheet.stages, verdict: { ...sheet.stages.verdict, mechanism_ok: false, mechanism: null } },
  };
}

test("有机制时：④ 不写机制判 mechanism_missing", () => {
  assert.equal(sheet.stages.verdict.mechanism_ok, true, "这份样例事实单应当判出机制（否则下面的用例没意义）");
  const result = validateReadout(bundle("这段时间你没有在看，只是在划。没有哪一条让你停下来，你也没有离开。"), sheet);
  assert.equal(result.available, false);
  assert.ok(result.dropped.some((d) => d.why === "mechanism_missing"), JSON.stringify(result.dropped.slice(0, 3)));
});

test("没有机制时：写了机制判 mechanism_not_allowed", () => {
  const result = validateReadout(
    bundle("这段时间你没有在看，只是在划。造成这个现象的原因是它一直在给同类的东西。"),
    withoutMechanism(),
  );
  assert.equal(result.available, false);
  assert.ok(result.dropped.some((d) => d.why === "mechanism_not_allowed"), JSON.stringify(result.dropped.slice(0, 3)));
});

test("没有机制时：v14 的逃生写法（命名 + 说不清 + 收口）必须能通过", () => {
  // 提示词让模型在没料时这么写；如果校验器把这种写法判废，那条提示词就是自相矛盾的。
  const result = validateReadout(
    bundle("这段时间你没有在看，只是在划。这一次还说不清是哪一环。没有哪一条让你停下来，你也没有离开。"),
    withoutMechanism(),
  );
  assert.deepEqual(result.dropped, []);
  assert.equal(result.available, true);
});

test("示范句用「；」分开三个环节，算写开了（不再 verdict_too_short）", () => {
  // 用户给的基准句就是这个句式：「造成这个现象的原因有三：一是…；二是…；三是…。三件事合起来：…」
  // 按「。」数只有 2 句，曾经被"④ 至少 4 句"判废——判据必须能通过示范本身。
  const text = "这段时间你没有在看，只是在划。"
    + "造成这个现象的原因有三：一是你点开的每一条都来自平台推荐，这个月你极少自己查找；"
    + "二是接下来看什么几乎完全由平台决定，你只需要继续往下滑；"
    + "三是它推给你的那些，多数你点开就划走，你在等的其实是一条你愿意看下去的内容。"
    + "三件事合起来：你一直在等，而它一直能给下一条。";
  const result = validateReadout(bundle(text), sheet);
  assert.deepEqual(result.dropped, []);
  assert.equal(result.available, true);
});

test("闸门没放水：有机制时两句话的 ④ 仍判 verdict_too_short", () => {
  const result = validateReadout(bundle("这段时间你没有在看，只是在划。没有哪一条让你停下来。"), sheet);
  assert.equal(result.available, false);
  assert.ok(result.dropped.some((d) => d.why === "verdict_too_short"), JSON.stringify(result.dropped.slice(0, 3)));
});
