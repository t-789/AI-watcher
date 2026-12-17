import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { createAI, validateStances } from "../../src/server/ai.js";
import { bindQuote } from "../../src/core/claim-context.js";
import { createStore } from "../../src/server/store.js";
import { selectForJudgement } from "../../src/core/sources.js";
import { VERIFY } from "../../src/core/constants.js";
import { createVerifier } from "../../src/server/verifier.js";

const T0 = Date.parse("2026-11-18T08:00:00Z");
const ok = (payload) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }) });
const claimOf = (i) => ({ text: `青岚X${i}的电池容量是${5000 + i * 100}mAh`, kind: "number", entity: `青岚X${i}`, expression: "assertion", attitude: "endorsed", object_state: "resolved" });
function seed(claims) {
  const store = createStore();
  store.upsertItem({ content_id: "c", platform: "bilibili", canonical_key: "https://video.example/c", url: "https://video.example/c", title: "参数对比", origin: "synthetic", topics: [{ t: "tech", w: 1 }], value_notes: { content_type: "评测" }, annotation: { status: "ai" }, comments: [] });
  store.upsertSegments("c", claims.map((c, i) => ({ t: i * 15, text: c.text })));
  return store;
}
const search = { status: () => ({ mode: "live" }), search: async () => ({ ok: true, results: [], notes: {} }) };

for (const scenario of [
  { name: "错误型号", text: "X2容量5000mAh", entity: "X2", title: "AX2参数", quote: "AX2容量6000mAh", subject: "AX2", old: "contradict", expected: "irrelevant" },
  { name: "借用视频标题", text: "青岚X2容量5000mAh", entity: "青岚X2", title: "白鹭Z9参数", quote: "白鹭Z9容量5000mAh", subject: "青岚X2", old: "support", expected: "irrelevant" },
  { name: "容量误当年份", text: "青岚X2在2024年容量2000mAh", entity: "青岚X2", title: "青岚X2参数", quote: "青岚X2容量2000mAh", subject: "青岚X2", old: "irrelevant", expected: "support", year: true },
]) test(`C01 持久缓存升级：${scenario.name}`, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ai-watcher-stance-upgrade-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const claim = { text: scenario.text, kind: "number", context: { entity: scenario.entity, qualifiers: scenario.year ? ["2024"] : [], title: scenario.entity + "评测" } };
  const anchors = [{ kind: "entity", quote: scenario.entity }, ...(scenario.year ? [{ kind: "year", quote: "2024" }] : [])];
  const sources = [{ source_id: "s", title: scenario.title, snippet: scenario.quote, url: "https://source.example/a" }];
  const oldKey = createHash("sha1").update(["stances", "v8", claim.text, claim.kind, JSON.stringify(claim.context), JSON.stringify(anchors), ...sources.map((s) => [s.url, s.title, s.snippet].join("¦"))].join("|")).digest("hex");
  const cachePath = join(dir, "ai.jsonl");
  const stance = { source_id: "s", stance: "support", subject: scenario.subject, quote: scenario.quote };
  writeFileSync(cachePath, JSON.stringify({ k: oldKey, v: { stances: [{ ...stance, stance: scenario.old }] } }) + "\n");
  let calls = 0;
  const options = { apiKey: "test-only", cachePath, fetchImpl: async () => { calls++; return ok({ stances: [stance] }); } };
  const result = await createAI(options).judgeStances({ claim, sources, anchors });
  assert.equal(result.cached, false);
  assert.equal(result.stances[0].stance, scenario.expected);
  assert.equal(calls, 1);
  const reloaded = await createAI(options).judgeStances({ claim, sources, anchors });
  assert.equal(reloaded.cached, true);
  assert.equal(reloaded.stances[0].stance, scenario.expected);
  assert.equal(calls, 1, "重启后只复用新版校验的结果");
});

test("C02 中文版本边界同时约束模型 subject、引文、来源标题与竞争对象", () => {
  const subject = "青岚X2";
  const anchors = [{ kind: "entity", quote: subject }];
  for (const suffix of ["青春版", "标准版", "增强版", "旗舰版", "典藏版"]) {
    const quote = subject + suffix + "容量4500mAh";
    for (const title of [subject + suffix + "参数", subject + "参数"]) {
      for (const modelSubject of [subject, subject + suffix]) {
        const result = validateStances([{ source_id: "s", stance: "contradict", subject: modelSubject, quote }], [{ source_id: "s", title, snippet: quote }], { anchors, claimText: subject + "容量5000mAh" });
        assert.equal(result[0].stance, "irrelevant", title + "/" + modelSubject);
      }
    }
    assert.equal(bindQuote({ quote: "容量5000mAh", subject, anchors, claimText: subject + "容量5000mAh", title: subject + suffix + "参数" }).ok, false);
    assert.equal(bindQuote({ quote: subject + "容量5000mAh，" + quote, subject, anchors }).ok, false);
  }
  for (const quote of [subject + "容量5000mAh", subject + "配备5000mAh电池", subject + "内置5000mAh电池", subject + "支持65W快充"]) assert.equal(bindQuote({ quote, subject, anchors }).ok, true);
  assert.equal(bindQuote({ quote: "容量5000mAh", subject, anchors, claimText: subject + "容量5000mAh", title: subject + "参数" }).ok, true);
  assert.equal(bindQuote({ quote: "荣耀WIN2容量5000mAh", subject: "WIN2", anchors: [{ kind: "entity", quote: "荣耀WIN2" }] }).ok, true);
});

test("C02 两个独立高档来源的中文版本错配不能聚合为反驳或弹窗", async (t) => {
  const claim = { ...claimOf(2), text: "青岚X2的电池容量是5000mAh" };
  const store = seed([claim]);
  t.after(() => store.close());
  const ai = createAI({ apiKey: "test-only", fetchImpl: async (_, init) => {
    const messages = JSON.parse(init.body).messages;
    if (messages[0].content.includes("断言抽取器")) return ok({ claims: [claim] });
    const input = JSON.parse(messages[1].content);
    return ok({ stances: input.sources.map((s) => ({ source_id: s.source_id, stance: "contradict", subject: "青岚X2", quote: s.snippet, diff: "number" })) });
  } });
  const results = ["xinhuanet.com", "people.com.cn"].map((site, i) => ({ title: i ? "产品信息与电池规格说明" : "青岚X2青春版参数", snippet: i ? "实际配置信息：青岚X2青春版搭载4500mAh电池，供电参数由制造商公布。" : "青岚X2青春版容量4500mAh", site, url: "https://www." + site + "/params", published_at: "2026-11-01", engines: ["bing"] }));
  const result = await createVerifier({ store, ai, search: { ...search, search: async () => ({ ok: true, results, notes: {} }) }, now: () => T0 }).run("c", { force: true });
  assert.equal(result.verifications[0].sources.length, 2);
  assert.deepEqual(result.verifications[0].sources.map((s) => s.stance), ["irrelevant", "irrelevant"]);
  assert.equal(result.verifications[0].verdict, "undetermined");
  assert.equal(result.popup, null);
});

for (const mode of ["invalid", "throw", "absent"]) test(`C03 选择器 ${mode} 保留第4–8条及溢出候选，下一轮能补核`, async (t) => {
  let claims = Array.from({ length: 8 }, (_, i) => claimOf(i + 1));
  const store = seed(claims);
  t.after(() => store.close());
  let fail = false;
  const ai = {
    extractClaims: async () => ({ claims, degraded: false }),
    selectClaims: async ({ claims: candidates }) => {
      if (fail) { if (mode === "throw") throw new Error("offline"); return {}; }
      return { picked: [0, 1, 2], pending_budget: candidates.slice(3).map((_, i) => ({ i: i + 3 })), degraded: false };
    },
  };
  const verifier = createVerifier({ store, ai, search, now: () => T0 });
  await verifier.run("c", { force: true });
  assert.equal(store.getVerifyProgress("c").pending.length, 5);
  claims = Array.from({ length: 8 }, (_, i) => claimOf(i + 9));
  store.upsertSegments("c", claims.map((c, i) => ({ t: 200 + i * 15, text: c.text })));
  const selector = ai.selectClaims;
  fail = true;
  if (mode === "absent") delete ai.selectClaims;
  const result = await verifier.run("c", { trigger: "manual" });
  assert.equal(result.last_round.claim_count, 3);
  const pending = store.getVerifyProgress("c").pending.map((p) => p.quote);
  assert.equal(pending.length, 10);
  for (const claim of claims) {
    assert.ok(pending.includes(claim.text), claim.text);
    assert.ok(result.deferred.some((d) => d.quote === claim.text && d.reason === "pending_budget"));
  }
  assert.equal(result.last_round.selection.pending_budget.length, 5);
  // 不再抽出任何旧候选，仍从待办恢复；检索失败不能释放本轮安排的待办。
  claims = [];
  fail = false;
  ai.selectClaims = selector;
  const failed = createVerifier({ store, ai, search: { ...search, search: async () => ({ ok: false, results: [], notes: { reason: "unreachable" } }) }, now: () => T0 });
  await failed.run("c", { trigger: "manual" });
  assert.equal(store.getVerifyProgress("c").pending.length, 10);
  await verifier.run("c", { trigger: "manual" });
  assert.equal(store.getVerifyProgress("c").pending.length, 7, "补核三条后才释放");
});


test("C01 全链路：旧 b 结论与旧 v8 错误立场均不可复用为新版结果", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ai-watcher-verdict-upgrade-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const claim = { text: "X2容量5000mAh", kind: "number", context: { entity: "X2", qualifiers: [], title: "X2评测" } };
  const store = seed([claim]);
  t.after(() => store.close());
  store.upsertVerification({ content_id: "c", claim_text: claim.text, claim_kind: "number", checked_at: T0, verdict: "contradicted", result: { claim, verdict: "contradicted", source_policy_version: "2026-11-18b", checked_at: T0 } });
  const results = [{ title: "AX2参数", snippet: "AX2容量6000mAh", site: "xinhuanet.com", url: "https://www.xinhuanet.com/params", published_at: "2026-11-01", engines: ["bing"] }];
  const sources = selectForJudgement(results, claim).judged;
  const anchors = [{ kind: "entity", quote: "X2" }];
  const oldKey = createHash("sha1").update(["stances", "v8", claim.text, claim.kind, JSON.stringify(claim.context), JSON.stringify(anchors), ...sources.map((s) => [s.url, s.title, s.snippet].join("¦"))].join("|")).digest("hex");
  const cachePath = join(dir, "ai.jsonl");
  const stances = [{ source_id: "s1", stance: "contradict", subject: "AX2", quote: "AX2容量6000mAh" }];
  writeFileSync(cachePath, JSON.stringify({ k: oldKey, v: { stances } }) + "\n");
  let calls = 0;
  const ai = createAI({ apiKey: "test-only", cachePath, fetchImpl: async () => { calls++; return ok({ stances }); } });
  const verifier = createVerifier({ store, ai: { ...ai, extractClaims: async () => ({ claims: [claim], degraded: false }) }, search: { ...search, search: async () => ({ ok: true, results, notes: {} }) }, now: () => T0 });
  assert.equal(verifier.peek("c").popup, null, "b 版本结论已失去自动提示资格");
  const result = await verifier.run("c", { trigger: "manual" });
  assert.equal(calls, 1, "不能复用旧 v8 立场缓存");
  assert.equal(result.last_round.reused, 0, "不能复用旧 b 最终结论");
  assert.equal(result.verifications[0].source_policy_version, VERIFY.sourcePolicyVersion);
  assert.equal(result.verifications[0].verdict, "undetermined");
  assert.equal(result.verifications[0].sources[0].stance, "irrelevant");
  assert.equal(result.popup, null);
});
