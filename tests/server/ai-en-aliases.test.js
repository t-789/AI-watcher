import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createAI, planCacheKey, prepareClaimSources, stanceCacheKey, validatePlanClaims, validateStances } from "../../src/server/ai.js";

const ok = (payload) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }) });

function planSources(title, text) {
  return prepareClaimSources({ title, desc: "", comments: [], segments: [{ t: 10, text }] });
}

const DIATOM = {
  text: "中心硅藻是海洋中光合作用效率最高的浮游植物",
  kind: "quote",
  entity: "中心硅藻",
  anchors: [{ quote: "中心硅藻", kind: "entity" }],
  query: "中心硅藻 光合作用",
};
const DIATOM_SOURCES = planSources("中心硅藻科普", DIATOM.text);

function planContext(enAliases, entry = {}) {
  const out = validatePlanClaims([{ ...DIATOM, ...entry, ...(enAliases === undefined ? {} : { en_aliases: enAliases }) }], DIATOM_SOURCES, []);
  assert.equal(out.claims.length, 1);
  return out.claims[0].context;
}

test("版本递增：PLAN_PROMPT_VERSION=v22、STANCE_PROMPT_VERSION=v39，提示词含新规则", () => {
  const src = readFileSync(new URL("../../src/server/ai.js", import.meta.url), "utf8");
  assert.match(src, /const PLAN_PROMPT_VERSION = "v22";/);
  assert.match(src, /const STANCE_PROMPT_VERSION = "v39";/);
  assert.match(src, /2–8 字核心实体名/);
  assert.match(src, /context\.en_aliases 是代码校验过的纯中文 entity 的英文写法/);
  const sources = DIATOM_SOURCES;
  assert.equal(planCacheKey(sources), planCacheKey(sources, "v22"));
  assert.notEqual(planCacheKey(sources), planCacheKey(sources, "v21"));
});

test("validatePlanClaims：合法 en_aliases 校验后写入 context，trim 并大小写不敏感去重、最多 2 个", () => {
  const ctx = planContext(["  Centrales  ", "centrales", "Center Diatom", "Coscinodiscus"]);
  assert.equal(ctx.entity, "中心硅藻");
  assert.deepEqual(ctx.en_aliases, ["Centrales", "Center Diatom"]);
});

test("validatePlanClaims：非法 en_aliases 项静默丢弃，断言与合法项保留", () => {
  const ctx = planContext([
    123, null, {}, "", "ab", "a".repeat(49), "Centrales 2", "Center Diatom",
    "中心硅藻", "The Study", "science video", "-Centrales", "Centrales!", "whale's",
  ]);
  // "whale's" 合法；合法项超过 2 个时只留前两个：Center Diatom、whale's
  assert.deepEqual(ctx.en_aliases, ["Center Diatom", "whale's"]);
  const onlyStop = planContext(["The Study", "science video", "OF THE", "aqueous"]);
  assert.deepEqual(onlyStop.en_aliases, ["aqueous"]);
});

test("validatePlanClaims：en_aliases 全部非法时不写该字段，旧 context 形状不变", () => {
  const noField = planContext(undefined);
  assert.equal("en_aliases" in noField, false);
  const empty = planContext([]);
  assert.equal("en_aliases" in empty, false);
  const allBad = planContext(["The Study", "science video", 42, "ab", "RTX 4090", "中心硅藻"]);
  assert.equal("en_aliases" in allBad, false);
});

test("validatePlanClaims：仅纯中文且不含数字的 context.entity 才保留 en_aliases", () => {
  const modelSources = planSources("X2 评测", "X2 的电池容量是 5000mAh");
  const model = validatePlanClaims([{
    text: "X2 的电池容量是 5000mAh", kind: "number", entity: "X2", en_aliases: ["Model X"],
    anchors: [{ quote: "X2", kind: "model" }], query: "X2 电池容量 5000mAh",
  }], modelSources, []);
  assert.equal(model.claims.length, 1);
  assert.equal("en_aliases" in model.claims[0].context, false);

  const digitSources = planSources("第58代克隆鼠研究", "第58代克隆鼠是体细胞克隆的后代");
  const digit = validatePlanClaims([{
    text: "第58代克隆鼠是体细胞克隆的后代", kind: "quote", entity: "第58代克隆鼠", en_aliases: ["Cloned Mouse"],
    anchors: [{ quote: "第58代克隆鼠", kind: "entity" }], query: "第58代克隆鼠 体细胞克隆",
  }], digitSources, []);
  assert.equal(digit.claims.length, 1);
  assert.equal("en_aliases" in digit.claims[0].context, false);

  // 含汉字且无数字的纯中文对象保留
  const ctx = planContext(["Centrales"]);
  assert.deepEqual(ctx.en_aliases, ["Centrales"]);
});

test("validateStances：来源带 fact_source 元信息时透传校验不报错，结果与缺失时一致", () => {
  const claim = { text: "青岚 X2 的电池容量是 5000mAh", kind: "number", context: { entity: "青岚 X2" } };
  const base = { source_id: "s1", url: "https://example.org/a", title: "青岚 X2 上手", snippet: "青岚 X2 的电池容量是 5000mAh。" };
  const raw = [{ source_id: "s1", stance: "support", subject: "青岚 X2", quote: base.snippet }];
  const options = { claimText: claim.text, anchors: [{ kind: "entity", quote: "青岚 X2" }] };
  const plain = validateStances(raw, [base], options);
  const tier1 = validateStances(raw, [{ ...base, fact_source: { tier: 1, group: "example.org", science_ref: true } }], options);
  const nulled = validateStances(raw, [{ ...base, fact_source: null }], options);
  assert.equal(plain[0].stance, "support");
  assert.deepEqual(tier1, plain);
  assert.deepEqual(nulled, plain);
});

test("judgeStances：校验用来源带 fact_source，但模型 payload 不含它；缺失时照旧可用", async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(JSON.parse(init.body));
    return ok({ stances: [{ source_id: "s1", stance: "support", quote: "中心硅藻的光合作用效率很高", subject: "中心硅藻" }] });
  };
  const ai = createAI({ apiKey: "test", fetchImpl });
  const claim = { text: "中心硅藻的光合作用效率很高", kind: "quote", context: { entity: "中心硅藻", en_aliases: ["Centrales"] } };
  const source = { source_id: "s1", url: "https://example.org/a", title: "中心硅藻", snippet: "中心硅藻的光合作用效率很高", fact_source: { tier: 1, group: "example.org", science_ref: true } };
  const out = await ai.judgeStances({ claim, sources: [source], anchors: [] });
  assert.equal(out.degraded, false);
  assert.equal(out.stances[0].stance, "support");
  const sent = JSON.stringify(calls[0]);
  assert.equal(sent.includes("fact_source"), false);
  assert.equal(sent.includes("en_aliases"), true);

  const ai2 = createAI({ apiKey: "test", fetchImpl });
  const noMeta = { source_id: "s1", url: "https://example.org/a", title: "中心硅藻", snippet: "中心硅藻的光合作用效率很高" };
  const out2 = await ai2.judgeStances({ claim, sources: [noMeta], anchors: [] });
  assert.equal(out2.degraded, false);
  assert.equal(out2.stances[0].stance, "support");

  // claim.context（含 en_aliases）进入立场缓存键，不与其他对象混用
  assert.notEqual(
    stanceCacheKey(claim, [source, noMeta], []),
    stanceCacheKey({ ...claim, context: { entity: "中心硅藻", en_aliases: ["Coscinodiscus"] } }, [{ ...source, url: "https://example.org/a" }, noMeta], []),
  );
});
