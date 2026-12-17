import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { hasCheckableQuantity, prepareClaimSources, validateClaims, validatePlanClaims } from "../../src/server/ai.js";

const ANON_SEGMENTS = [
  { t: 10, text: "网上流传的这条视频 这家有广泛影响力的传播主体 把反式脂肪酸说成毒药" },
  { t: 20, text: "某地方民生类传播账号 最近也在转发这条谣言" },
  { t: 30, text: "另一位主播 也在视频里 说了同样的话" },
  { t: 50, text: "中国食品报融媒体 调查发现 多家账号照搬了这则旧谣" },
  { t: 60, text: "国家食品安全风险评估专家委员会 在2012年发布的评估报告中给出反式脂肪酸摄入风险" },
  { t: 70, text: "《儿童零食通用要求》 是团体标准 不是国家标准" },
  { t: 80, text: "日本科学家若山照彦 通过克隆技术把小鼠连续传了58代" },
];
const ANON_SOURCES = prepareClaimSources({ title: "谁在做毒科普的帮凶", desc: "", comments: [], segments: ANON_SEGMENTS });

const base = (text, entity) => ({
  text, kind: "quote", entity, query: entity + " 核实",
  expression: "assertion", attitude: "endorsed", object_state: "resolved",
});

const ANON_CASES = [
  ["这家有广泛影响力的传播主体 把反式脂肪酸说成毒药", "传播主体"],
  ["某地方民生类传播账号 最近也在转发这条谣言", "某地方民生类传播账号"],
  ["另一位主播 也在视频里 说了同样的话", "另一位主播"],
];

test("validateClaims：匿名/打码泛指主体被拦下（anonymous_entity）并写入待解析", () => {
  const stats = {};
  const notes = [];
  const out = validateClaims(ANON_CASES.map(([text, entity]) => base(text, entity)), ANON_SOURCES, { stats, notes });
  assert.deepEqual(out, []);
  assert.equal(stats.anonymous_entity, 3);
  assert.equal(notes.filter((n) => n.reason === "ambiguous_entity" && /匿名或打码泛指/.test(n.missing)).length, 3);
});

test("validatePlanClaims：匿名主体断言被拦下，deferred 说明缺少具体对象", () => {
  const [text, entity] = ANON_CASES[1];
  const out = validatePlanClaims([{
    ...base(text, entity),
    question: "这个账号是否转发了谣言", query: "某地方民生类传播账号 谣言",
    anchors: [{ quote: entity, kind: "entity" }],
  }], ANON_SOURCES, []);
  assert.equal(out.claims.length, 0);
  assert.equal(out.dropped.anonymous_entity, 1);
  const deferred = out.deferred.find((d) => d.quote === text);
  assert.ok(deferred, JSON.stringify(out.deferred));
  assert.equal(deferred.reason, "ambiguous_entity");
  assert.match(deferred.missing, /匿名或打码泛指/);
});

test("匿名拦截不误伤具体专名：机构、标准、科学家照样放行", () => {
  const REAL = [
    ["中国食品报融媒体 调查发现 多家账号照搬了这则旧谣", "中国食品报融媒体"],
    ["国家食品安全风险评估专家委员会 在2012年发布的评估报告中给出反式脂肪酸摄入风险", "国家食品安全风险评估专家委员会"],
    ["《儿童零食通用要求》 是团体标准 不是国家标准", "儿童零食通用要求"],
    ["日本科学家若山照彦 通过克隆技术把小鼠连续传了58代", "若山照彦"],
  ];
  for (const [text, entity] of REAL) {
    const out = validateClaims([base(text, entity)], ANON_SOURCES);
    assert.equal(out.length, 1, entity + " 应正常放行");
    assert.equal(out[0].context.entity, entity);
  }
});

test("role 校验：合法枚举写入 claim.semantic.role，非法/缺失静默忽略且不丢断言", () => {
  const text = "《儿童零食通用要求》 是团体标准 不是国家标准";
  const entity = "儿童零食通用要求";
  const ok = validateClaims([{ ...base(text, entity), role: "debunk" }], ANON_SOURCES);
  assert.equal(ok.length, 1);
  assert.equal(ok[0].semantic.role, "debunk");
  const bad = validateClaims([{ ...base(text, entity), role: "谣言" }], ANON_SOURCES);
  assert.equal(bad.length, 1);
  assert.equal("role" in bad[0].semantic, false);
  const none = validateClaims([base(text, entity)], ANON_SOURCES);
  assert.equal(none.length, 1);
  assert.equal("role" in none[0].semantic, false);
  for (const role of ["core_claim", "evidence_data", "background"]) {
    const one = validateClaims([{ ...base(text, entity), role }], ANON_SOURCES);
    assert.equal(one[0].semantic.role, role);
  }
});

test("validatePlanClaims：role 随规划断言保留（经 validateClaims 校验）", () => {
  const text = "《儿童零食通用要求》 是团体标准 不是国家标准";
  const entity = "儿童零食通用要求";
  const out = validatePlanClaims([{
    ...base(text, entity), role: "debunk",
    question: "《儿童零食通用要求》是团体标准还是国家标准",
    query: "儿童零食通用要求 团体标准",
    anchors: [{ quote: entity, kind: "entity" }],
  }], ANON_SOURCES, []);
  assert.equal(out.claims.length, 1, JSON.stringify(out.dropped));
  assert.equal(out.claims[0].semantic.role, "debunk");
});

test("hasCheckableQuantity：模糊地质大数不再误触发回填，精确数值继续受保护", () => {
  assert.equal(hasCheckableQuantity("而在23亿多年前 氧气刚刚弥漫到整个地球大气"), false);
  assert.equal(hasCheckableQuantity("从30多亿年前 生命开始出现"), false);
  assert.equal(hasCheckableQuantity("几万年前 人类学会了用火"), false);
  assert.equal(hasCheckableQuantity("3.8亿多年前 鱼类开始登陆"), false);
  assert.equal(hasCheckableQuantity("太阳寿命约100亿年"), false);
  // 无模糊修饰的精确年代不应被擦除
  assert.equal(hasCheckableQuantity("恐龙在6600万年前灭绝"), true);
  assert.equal(hasCheckableQuantity("人类20万年前走出非洲"), true);
  assert.equal(hasCheckableQuantity("3.8亿年前的泥盆纪"), true);
  assert.equal(hasCheckableQuantity("每天0.47克，供能比仅占0.19%"), true);
  assert.equal(hasCheckableQuantity("重复到第58代克隆小鼠"), true);
  assert.equal(hasCheckableQuantity("每百克0.3克"), true);
  assert.equal(hasCheckableQuantity("2012年 发布评估报告"), true);
});

test("匿名拦截：提示词列举的匿名代称形态都能被正则覆盖并拦下", () => {
  const cases = [
    ["同一单位旗下另一账号 把这处错误原封不动照搬了过去", "同一单位旗下另一账号"],
    ["这家有广泛影响力的传播主体 把反式脂肪酸说成毒药", "这家有广泛影响力的传播主体"],
    ["这家科普账号 最近也在发布这条旧闻", "这家科普账号"],
    ["某营销号 把旧谣言改头换面又发了一遍", "某营销号"],
    ["一则所谓科普视频 把儿童零食说成毒药", "一则所谓科普视频"],
  ];
  for (const [text, entity] of cases) {
    const sources = prepareClaimSources({ title: "t", desc: "", comments: [], segments: [{ t: 10, text }] });
    const stats = {};
    const notes = [];
    const out = validateClaims([base(text, entity)], sources, { stats, notes });
    assert.equal(out.length, 0, entity);
    assert.equal(stats.anonymous_entity, 1, entity);
    assert.equal(notes.length, 1, entity);
  }
});

test("匿名拦截顺序：attitude=rejected 的匿名原话走 author_rejected，不进待解析、不触发跨跨度过滤", () => {
  const text = "另一位主播 在视频里说 反式脂肪酸代谢需要 51 天";
  const sources = prepareClaimSources({ title: "毒科普辨析", desc: "", comments: [], segments: [{ t: 10, text: "我听过 另一位主播 在视频里说 反式脂肪酸代谢需要 51 天 其实并不是这样" }] });
  const raw = {
    text, kind: "quote", entity: "另一位主播", query: "另一位主播 反式脂肪酸 51天",
    expression: "reported", attitude: "rejected", object_state: "resolved",
  };
  const stats = {};
  const notes = [];
  const out = validateClaims([raw], sources, { stats, notes });
  assert.equal(out.length, 0);
  assert.equal(stats.author_rejected, 1);
  assert.equal(stats.anonymous_entity, undefined);
  assert.equal(notes.length, 0, "被批驳的谣言原话不写进待解析");
  const planned = validatePlanClaims([{ ...raw, question: "反式脂肪酸代谢需要多少天", anchors: [{ quote: "另一位主播", kind: "entity" }] }], sources, []);
  assert.equal(planned.claims.length, 0);
  assert.equal(planned.dropped.author_rejected, 1);
  assert.equal(planned.dropped.anonymous_entity, undefined);
  assert.equal(planned.deferred.some((d) => d.quote === text), false);
  assert.equal(planned.dropped.ambiguous_conflict, undefined);
});

test("版本递增：CLAIM_PROMPT_VERSION=v20、PLAN_PROMPT_VERSION=v17", () => {
  const src = readFileSync(new URL("../../src/server/ai.js", import.meta.url), "utf8");
  assert.match(src, /const CLAIM_PROMPT_VERSION = "v20";/);
  assert.match(src, /const PLAN_PROMPT_VERSION = "v17";/);
});
