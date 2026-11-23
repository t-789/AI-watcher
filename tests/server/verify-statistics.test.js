// 合成回归数据；不复制人工浏览记录或私人字幕。
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAI, stanceCacheKey, validateStances, prepareClaimSources } from "../../src/server/ai.js";
import { mergeSubtitleSamples, transcriptSummary, segmentKey } from "../../src/core/transcript-window.js";
import { createStore } from "../../src/server/store.js";
import { createVerifier } from "../../src/server/verifier.js";
import { captureSummary } from "../../src/server/diagnostics.js";
import { sameClaimSubject, sameObjectStrict, bindQuote } from "../../src/core/claim-context.js";
import { aggregateVerdict } from "../../src/core/verify.js";
import { selectForJudgement } from "../../src/core/sources.js";
import { VERIFY } from "../../src/core/constants.js";

const claim = { text: "42多万条设备记录被非法倒卖", kind: "number", context: { entity: "设备记录", qualifiers: ["42多万条"] } };
const anchors = [{ kind: "entity", quote: "设备记录" }, { kind: "condition", quote: "42多万条" }];
const sources = [
  { title: "42万条设备记录被倒卖", snippet: "警方查获设备记录非法交易案件。", site: "cctv.com", url: "https://news.cctv.com/synthetic-test" },
  { title: "42余万条设备记录被倒卖", snippet: "专项调查披露一起信息泄露事件。", site: "people.com.cn", url: "https://www.people.com.cn/synthetic-test" },
];
const ok = (payload) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }) });

test("数量修饰只从对象身份中剥离，型号、尺寸、年份、范围与版本保持严格", () => {
  for (const subject of ["42万条设备记录", "42余万条设备记录", "42多万条设备记录", "四十二万条设备记录"]) {
    assert.equal(sameObjectStrict(subject, "设备记录"), false);
    assert.equal(sameClaimSubject(subject, "设备记录"), true);
    assert.equal(bindQuote({ quote: subject + "被倒卖", subject, anchors, claimText: claim.text }).ok, true);
  }
  for (const [a, b] of [["85英寸电视", "电视"], ["2024年设备记录", "设备记录"], ["X2 Pro", "X2"], ["X20", "X2"], ["X2青春版", "X2"], ["42万条个人记录", "设备记录"], ["42万条上海设备记录", "设备记录"]]) {
    assert.equal(sameClaimSubject(a, b), false, a);
  }
});

test("现有二级来源经真实 AI 校验入口，不因 subject 带数量而被清为无关", async () => {
  const { judged } = selectForJudgement(sources, claim);
  assert.deepEqual(judged.map((s) => s.tier), [2, 2]);
  const ai = createAI({ apiKey: "test-only", fetchImpl: async (_, init) => {
    const payload = JSON.parse(JSON.parse(init.body).messages[1].content);
    return ok({ stances: payload.sources.map((s) => ({ source_id: s.source_id, stance: "support", quote: s.title, subject: s.title.replace("被倒卖", "") })) });
  } });
  const result = await ai.judgeStances({ claim, sources: judged, anchors });
  assert.deepEqual(result.stances.map((s) => s.stance), ["support", "support"]);
  const verdict = aggregateVerdict({ claim, judged: judged.map((s, i) => ({ ...s, ...result.stances[i] })), now: 0 });
  assert.equal(verdict.verdict, "consistent");
  assert.equal(verdict.counts.S, 2);
  assert.equal(verdict.source_policy_version, VERIFY.sourcePolicyVersion);
  assert.ok(verdict.sources.every((s) => s.subject && s.scope.unknown.includes("42多万条")));
});

test("保留模型逐来源的立场，数量不同不会由对象匹配代码改成支持", () => {
  const source = { source_id: "s", title: "设备记录调查", snippet: "15万条设备记录被倒卖" };
  const stances = validateStances([{ source_id: "s", stance: "contradict", quote: source.snippet, subject: "15万条设备记录", diff: "number" }], [source], { anchors, claimText: claim.text });
  assert.equal(stances[0].stance, "contradict");
  assert.equal(aggregateVerdict({ claim, judged: [{ ...source, ...stances[0], tier: 2 }], now: 0 }).reason, "conflict_unclear");
});

test("聚合与落库结果保留降级原因和条件诊断", () => {
  const source = { source_id: "s", title: "X2青春版容量4500mAh", snippet: "" };
  const stances = validateStances([{ source_id: "s", stance: "support", quote: source.title, subject: "X2青春版" }], [source], { anchors: [{ kind: "entity", quote: "X2" }] });
  const result = aggregateVerdict({ claim, judged: [{ ...source, ...stances[0], tier: 2 }], now: 0 });
  assert.equal(result.sources[0].downgraded, "subject_mismatch");
  assert.equal(result.sources[0].subject, "X2青春版");
});

test("旧统计立场缓存不复用，新版结果可持久复用", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "ai-watcher-statistics-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { createHash } = await import("node:crypto");
  const source = { ...sources[0], source_id: "s" };
  const cachePath = join(dir, "ai.jsonl");
  const oldKeys = ["v9", "v17", "v18", "v19"].map((version) => {
    const input = [source.url, source.title, source.snippet];
    if (version !== "v9") input.push("-");
    return createHash("sha1").update(["stances", version, claim.text, claim.kind, JSON.stringify(claim.context), JSON.stringify(anchors), input.join("¦")].join("|")).digest("hex");
  });
  for (const key of oldKeys) assert.notEqual(stanceCacheKey(claim, [source], anchors), key);
  writeFileSync(cachePath, oldKeys.map((k) => JSON.stringify({ k, v: { stances: [{ source_id: "s", stance: "irrelevant" }] } })).join("\n") + "\n");
  let calls = 0;
  const options = { apiKey: "test-only", cachePath, fetchImpl: async () => {
    calls++;
    return ok({ stances: [{ source_id: "s", stance: "support", quote: source.title, subject: "42万条设备记录" }] });
  } };
  assert.equal((await createAI(options).judgeStances({ claim, sources: [source], anchors })).stances[0].stance, "support");
  assert.equal((await createAI(options).judgeStances({ claim, sources: [source], anchors })).cached, true);
  assert.equal(calls, 1);
});

test("案件名漏叠字必须同时有金额与多项案情佐证，原文不改写", () => {
  const original = "2016年 林珊案 山东女孩被诈骗电话骗走8800块学费后心脏骤停去世";
  const quote = "林珊珊被诈骗电话骗走8800元学费后心脏骤停";
  const source = { source_id: "s", title: "林珊珊案调查", snippet: quote };
  const opts = { claimText: original, anchors: [{ kind: "entity", quote: "林珊案" }, { kind: "year", quote: "2016年" }] };
  const entry = { source_id: "s", stance: "support", subject: "林珊珊", quote };
  const result = validateStances([entry], [source], opts)[0];
  assert.equal(result.stance, "support");
  assert.equal(result.basis, "corroborated_case_name");
  assert.equal(original.includes("林珊珊"), false);
  for (const [snippet, subject] of [[quote.replace("8800", "9900"), "林珊珊"], ["林珊珊涉及8800元资金", "林珊珊"], [quote.replaceAll("林珊珊", "林杉杉"), "林杉杉"], ["2017年" + quote, "林珊珊"]]) {
    assert.equal(validateStances([{ ...entry, quote: snippet, subject }], [{ ...source, snippet }], opts)[0].stance, "irrelevant");
  }
  assert.equal(validateStances([{ ...entry, quote: "林珊珊被诈骗" }], [{ ...source, snippet: "林珊珊被诈骗" }], opts)[0].stance, "irrelevant");
});

test("重看字幕按同文和相邻时间合并，隔句重复也能合并，远处重复保留，全部原键可确认", () => {
  const segments = [{ t: 1, text: "指标下降到了42分钟" }, { t: 2, text: "下一句内容" }, { t: 2.5, text: "指标下降到了42分钟", is_new: true }, { t: 20, text: "指标下降到了42分钟" }];
  const merged = mergeSubtitleSamples(segments);
  assert.equal(merged.length, 3);
  assert.equal(merged[0].is_new, true);
  assert.deepEqual(merged[0].sample_keys, [segmentKey(segments[0]), segmentKey(segments[2])]);
  const summary = transcriptSummary(segments);
  assert.equal(summary.duplicate_chars, segments[0].text.length);
  assert.equal(summary.chars, segments.reduce((n, s) => n + s.text.length, 0));
  const prepared = prepareClaimSources({ title: "合成报告", segments });
  assert.equal(prepared.lines.length, 3);
  assert.deepEqual(new Set(prepared.accepted_keys), new Set(segments.map(segmentKey)));
  assert.equal(captureSummary({ capture_version: "2026-11-18.1" }).capture_version, "2026-11-18.1");
  assert.equal(captureSummary({ capture_version: "arbitrary" }).capture_version, null);
});

test("旧版结论即使新字幕不再抽到，也优先补核；超出三条留待办，不靠选择器再次选中", async (t) => {
  const store = createStore();
  t.after(() => store.close());
  store.upsertItem({ content_id: "c", platform: "bilibili", canonical_key: "https://video.example/c", title: "合成报告", topics: [{ t: "news", w: 1 }], annotation: { status: "ai" }, value_notes: { content_type: "资讯" } });
  for (let i = 0; i < 4; i++) {
    const oldClaim = { text: `设备记录第${i}组共42万条`, kind: "number", t: i * 10 };
    const old = { ...aggregateVerdict({ claim: oldClaim, judged: [], now: 0 }), source_policy_version: "2026-11-18d", checked_at: 1 };
    store.upsertVerification({ content_id: "c", claim_text: oldClaim.text, claim_kind: oldClaim.kind, claim_t: oldClaim.t, verdict: old.verdict, reason: old.reason, checked_at: old.checked_at, result: old });
  }
  const ai = { extractClaims: async () => ({ claims: [], degraded: false }), selectClaims: async () => { throw new Error("旧结论必须直接重核"); } };
  const search = { status: () => ({ mode: "live" }), search: async () => ({ ok: true, results: [], notes: {} }) };
  const verifier = createVerifier({ store, ai, search, now: () => 1000 });
  assert.equal(verifier.peek("c").verifications.filter((v) => v.needs_reverification).length, 4);
  const first = await verifier.run("c", { trigger: "manual" });
  assert.equal(first.last_round.checked, 3);
  assert.equal(first.last_round.selection.revalidation, 4);
  assert.equal(first.verifications.filter((v) => v.needs_reverification).length, 1);
  assert.equal(store.getVerifyProgress("c").pending.length, 1);
  const second = await verifier.run("c", { trigger: "manual" });
  assert.equal(second.last_round.checked, 1);
  assert.equal(second.verifications.some((v) => v.needs_reverification), false);
});
