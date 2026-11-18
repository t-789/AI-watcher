import test from "node:test";
import assert from "node:assert/strict";
import {
  ANCHOR_ROLES,
  bindQuote,
  findMentions,
  hasMention,
  identityAnchors,
  identityKey,
  normaliseAnchors,
  sameIdentity,
  scopeAnchors,
  scopeMatch,
  siblingMentions,
} from "../../src/core/claim-context.js";

// 对象身份与引文归属（docs/PLAN-VERIFY-IMPROVEMENTS-2026-11-18.md §4）。
// 每条用例都对应一次真机误报：把"同一系列的另一款/另一代"当成同一个对象，就会拿别款的参数判视频说错。

test("sameIdentity：忽略大小写与空白，但不吞型号后缀/代次——X2 不是 X2 Pro、也不是 X20", () => {
  // 锁住的缺陷：规范化把 "X2 Pro" 压成 "X2" 之后，另一款的参数会被当成这一款的反驳证据
  assert.equal(sameIdentity("X2", "x 2"), true);
  assert.equal(sameIdentity("荣耀 WIN2", "荣耀win2"), true);
  assert.equal(sameIdentity("X2", "X2 Pro"), false);
  assert.equal(sameIdentity("X2", "X20"), false);
  assert.equal(sameIdentity("联想小新 2024", "联想小新 Air 2024"), false);
  assert.equal(sameIdentity("", "X2"), false);
  // identityKey 只去掉空白与标点，型号边界保留
  assert.equal(identityKey("荣耀 WIN2 Pro"), "荣耀win2pro");
});

test("findMentions：落在更长型号里的提及不算一次提及", () => {
  // 锁住的缺陷：子串匹配让 "X2" 命中 "X20"/"X2 Pro" 里的字符，"WIN2" 命中 "WIN RT2" 旁边的文字
  assert.deepEqual(findMentions("X2 的电池是5000mAh", "X2"), [{ index: 0, end: 2 }]);
  assert.deepEqual(findMentions("X2 Pro 的电池是6000mAh", "X2"), []);
  assert.deepEqual(findMentions("X20 的电池是5500mAh", "X2"), []);
  assert.deepEqual(findMentions("荣耀WIN RT2首发12070mAh电池", "荣耀WIN2"), []);
  assert.deepEqual(findMentions("", "X2"), []);
  assert.deepEqual(findMentions("X2 的电池", ""), []);
  assert.equal(hasMention("荣耀WIN2内置10100mAh电池", "荣耀WIN2"), true);
});

test("siblingMentions：只认与对象只差后缀的同族型号；X20 不是同族后缀", () => {
  assert.deepEqual(siblingMentions("X2 Pro 的电池是6000mAh", "X2"), [{ index: 0, text: "X2 pro" }]);
  assert.deepEqual(siblingMentions("X2 Max 与 X2 的对比", "X2"), [{ index: 0, text: "X2 max" }]);
  assert.deepEqual(siblingMentions("X20 的电池是5500mAh", "X2"), []);
  assert.deepEqual(siblingMentions("X2 的电池是5000mAh", "X2"), []);
});

test("normaliseAnchors：对象/型号是身份，年份/单位/条件是限定", () => {
  const anchors = normaliseAnchors(["2024年", "X2", { kind: "unit", quote: "mAh" }, { kind: "model", quote: "X20" }]);
  assert.deepEqual(anchors, [
    { kind: "year", quote: "2024年" },
    { kind: "entity", quote: "X2" },
    { kind: "condition", quote: "mAh" },
    { kind: "model", quote: "X20" },
  ]);
  assert.deepEqual(identityAnchors(["2024年", "X2", { kind: "model", quote: "X20" }]).map((a) => a.quote), ["X2", "X20"]);
  assert.deepEqual(scopeAnchors(["2024年", "X2"]).map((a) => a.quote), ["2024年"]);
  // 角色表：只有 entity/model 决定"是谁"
  assert.equal(ANCHOR_ROLES.year, "scope");
  assert.equal(ANCHOR_ROLES.model, "identity");
});

test("只同年份不能建立对象匹配：年份是限定，不是身份", () => {
  // 锁住的缺陷：把锚点里的年份当对象，于是"2024 款"和"2025 款"互相背书
  assert.deepEqual(identityAnchors([{ kind: "year", quote: "2024年" }]), []);
  assert.equal(sameIdentity("2024年", "2025年"), false);
  // 只有年份锚点时不做对象身份校验（结果只记 scope：出现/没出现）
  assert.deepEqual(bindQuote({ quote: "X20 2024年的电池是6000mAh", subject: "X20", anchors: [{ kind: "year", quote: "2024年" }] }), { ok: true, reason: null });
});

test("scopeMatch：出现=matched、来源写了另一个年份=mismatched、没写=unknown（审核 F05）", () => {
  assert.deepEqual(scopeMatch("2024年发布，电池 5000mAh", [{ kind: "year", quote: "2024年" }, { kind: "unit", quote: "mAh" }, { kind: "unit", quote: "克" }]), {
    matched: ["2024年"],
    mismatched: [],
    unknown: ["mAh", "克"],
  });
  // 来源明确写了另一个年份：是"讲的是另一个时点"，不是"缺条件"
  assert.deepEqual(scopeMatch("云港市2023年人口为280万人", [{ kind: "year", quote: "2024" }]), { matched: [], mismatched: ["2024"], unknown: [] });
  // 年份没写：保留 unknown，不自动认定一致
  assert.deepEqual(scopeMatch("云港市人口为280万人", [{ kind: "year", quote: "2024" }]), { matched: [], mismatched: [], unknown: ["2024"] });
});

test("bindQuote：subject 必须真在引文里；有对象锚点时还与锚点是同一个对象", () => {
  const entity = [{ kind: "entity", quote: "X2" }];
  assert.deepEqual(bindQuote({ quote: "X2 的电池是5000mAh", subject: "X2", anchors: entity }), { ok: true, reason: null });
  // 引文里根本没有这个对象
  assert.deepEqual(bindQuote({ quote: "电池是5000mAh", subject: "X2", anchors: entity }), { ok: false, reason: "quote_subject_mismatch" });
  // 引文里是另一款：X20 讲的是它自己的数据
  assert.deepEqual(bindQuote({ quote: "X20 的电池是6000mAh", subject: "X20", anchors: entity }), { ok: false, reason: "subject_mismatch" });
  // 大小写差异是同一个对象（比对键忽略大小写）
  assert.deepEqual(bindQuote({ quote: "荣耀WIN2内置10100mAh电池", subject: "荣耀win2", anchors: [{ kind: "entity", quote: "荣耀WIN2" }] }), { ok: true, reason: null });
  // 没有对象锚点时不做这一层（对象只由 subject 逐字出处决定）
  assert.deepEqual(bindQuote({ quote: "电池是5000mAh", subject: "电池", anchors: [] }), { ok: true, reason: null });
});

test("bindQuote：引文里出现同族另一款型号 → 整段不采信（顺序无关），多对象整段不因含 subject 就通过", () => {
  // 锁住的缺陷：一句里同时写了 X2 与 X2 Pro，指标归属不明时仍按 X2 采信
  const entity = [{ kind: "entity", quote: "X2" }];
  assert.deepEqual(
    bindQuote({ quote: "X2 的电池是5000mAh，X2 Pro 是6000mAh", subject: "X2", anchors: entity }),
    { ok: false, reason: "ambiguous_subject" },
  );
  // 审核 F01：竞争对象写在**前面**、跨分号/句号都不能因为"里面提到了 subject"就通过
  assert.deepEqual(
    bindQuote({ quote: "X2 Pro容量6000mAh，X2容量5000mAh", subject: "X2", anchors: entity, claimText: "X2的电池容量是5000mAh" }),
    { ok: false, reason: "ambiguous_subject" },
  );
  assert.deepEqual(
    bindQuote({ quote: "X2 Pro 的电池是6000mAh。X2 的电池是5000mAh", subject: "X2", anchors: entity, claimText: "X2的电池容量是5000mAh" }),
    { ok: false, reason: "ambiguous_subject" },
  );
});

test("bindQuote：标题提供对象、摘要提供参数（引文里没有对象名）时，指标在引文里才算同一对象", () => {
  const entity = [{ kind: "entity", quote: "荣耀WIN2" }];
  // 审核 §4.3：真正验证"标题辅助归属"的形态——quote 本身不写对象
  assert.deepEqual(
    bindQuote({ quote: "内置10100mAh电池 支持66W快充", subject: "荣耀WIN2", anchors: entity, claimText: "荣耀WIN2的电池容量是10100mAh", title: "荣耀WIN2上手评测" }),
    { ok: true, reason: null, basis: "title" },
  );
  // 指标不在引文里：归属不成立
  assert.deepEqual(
    bindQuote({ quote: "支持66W快充", subject: "荣耀WIN2", anchors: entity, claimText: "荣耀WIN2的电池容量是10100mAh", title: "荣耀WIN2上手评测" }),
    { ok: false, reason: "quote_subject_mismatch" },
  );
  // 标题里也没有这个对象：不成立
  assert.deepEqual(
    bindQuote({ quote: "内置10100mAh电池", subject: "荣耀WIN2", anchors: entity, claimText: "荣耀WIN2的电池容量是10100mAh", title: "两款手机对比" }),
    { ok: false, reason: "quote_subject_mismatch" },
  );
});
