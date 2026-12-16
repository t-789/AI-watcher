import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createAI, validateStances, stanceCacheKey } from "../../src/server/ai.js";
import { tempDir, cleanup } from "./_helpers.mjs";

const SOURCES = [
  { source_id: "s1", title: "小米首款RGB-Mini LED电视发布", snippet: "刷新率方面原生4K 180Hz，开启游戏模式后可达 360Hz", site: "sina.com.cn", url: "https://a.com/1" },
  { source_id: "s2", title: "小米电视评测", snippet: "刷新率为 144Hz，竞技模式 240Hz", site: "ithome.com", url: "https://b.com/2" },
  { source_id: "s3", title: "电视选购指南", snippet: "如何挑选一台合适的电视", site: "sohu.com", url: "https://c.com/3" },
];
const CLAIM = { text: "原生刷新率提高到了180Hz", kind: "number", query: "小米电视 180Hz" };

test("validateStances：合法的 support / contradict 原样保留，每个输入来源恰好一条且顺序一致", () => {
  const out = validateStances([
    { source_id: "s2", stance: "contradict", quote: "刷新率为 144Hz", diff: "number" },
    { source_id: "s1", stance: "support", quote: "原生4K 180Hz", diff: null },
    { source_id: "s3", stance: "irrelevant" },
  ], SOURCES);
  assert.deepEqual(out.map((s) => s.source_id), ["s1", "s2", "s3"]);
  assert.deepEqual(out[0], { source_id: "s1", stance: "support", quote: "原生4K 180Hz", diff: null });
  assert.deepEqual(out[1], { source_id: "s2", stance: "contradict", quote: "刷新率为 144Hz", diff: "number" });
  assert.equal(out[2].stance, "irrelevant");
});

test("validateStances：quote 不是来源原文的子串 → 降级为 irrelevant（模型编造的引文不采信）", () => {
  const out = validateStances([
    { source_id: "s1", stance: "support", quote: "官方宣布刷新率 180Hz" }, // 来源里没有这句
    { source_id: "s2", stance: "contradict", quote: "", diff: "number" }, // 没有 quote
    { source_id: "s3", stance: "support" }, // 缺 quote
  ], SOURCES);
  assert.deepEqual(out.map((s) => s.stance), ["irrelevant", "irrelevant", "irrelevant"]);
  assert.ok(out.every((s) => s.quote === null && s.diff === null));
});

test("validateStances：空白折叠后比较；quote 来自标题也算", () => {
  const out = validateStances([
    { source_id: "s1", stance: "support", quote: "原生4K   180Hz" },
    { source_id: "s2", stance: "support", quote: "小米电视评测" },
  ], SOURCES);
  assert.equal(out[0].stance, "support");
  assert.equal(out[1].stance, "support");
});

test("validateStances：非法 source_id 丢弃、同 id 只认第一条、非法 stance 降级、没被提到的来源视作 irrelevant", () => {
  const out = validateStances([
    { source_id: "s99", stance: "support", quote: "刷新率为 144Hz" },
    { source_id: "s1", stance: "support", quote: "原生4K 180Hz" },
    { source_id: "s1", stance: "contradict", quote: "原生4K 180Hz" },
    { source_id: "s2", stance: "maybe", quote: "刷新率为 144Hz" },
    null,
    "字符串",
  ], SOURCES);
  assert.equal(out.length, 3);
  assert.equal(out[0].stance, "support", "同 id 只认第一条");
  assert.equal(out[1].stance, "irrelevant", "非法 stance");
  assert.equal(out[2].stance, "irrelevant", "没被提到");
});

test("validateStances：diff 只允许出现在 contradict 上，且只认白名单", () => {
  const out = validateStances([
    { source_id: "s1", stance: "support", quote: "原生4K 180Hz", diff: "number" },
    { source_id: "s2", stance: "contradict", quote: "刷新率为 144Hz", diff: "color" },
  ], SOURCES);
  assert.equal(out[0].diff, null);
  assert.equal(out[1].diff, null, "不在白名单的 diff 丢弃，但立场仍保留");
  assert.equal(out[1].stance, "contradict");
  assert.equal(validateStances(null, SOURCES).every((s) => s.stance === "irrelevant"), true);
});

test("validateStances：模型额外输出的总体结论等字段被忽略", () => {
  const out = validateStances([{ source_id: "s1", stance: "support", quote: "原生4K 180Hz", verdict: "contradicted", overall: "视频是错的" }], SOURCES);
  assert.deepEqual(Object.keys(out[0]).sort(), ["diff", "quote", "source_id", "stance"]);
});

const ok = (payload) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }) });
function recordingFetch(payload) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push(JSON.parse(init.body));
    return ok(payload);
  };
  fn.calls = calls;
  return fn;
}
const GOOD = { stances: [{ source_id: "s1", stance: "support", quote: "原生4K 180Hz" }, { source_id: "s2", stance: "contradict", quote: "刷新率为 144Hz", diff: "number" }, { source_id: "s3", stance: "irrelevant" }] };

test("judgeStances：1 次请求拿到所有来源的立场；发给模型的只有断言与来源的标题/摘要等公开字段", async () => {
  // 两份参数材料明确指向同一型号、同一指标，避免把不同模式的刷新率当成冲突。
  const subject = "星云电视X65";
  const claim = { text: "星云电视X65的原生刷新率是180Hz", kind: "number", query: "星云电视X65 原生刷新率" };
  const sources = [
    { ...SOURCES[0], title: "星云电视X65参数公布", snippet: "星云电视X65的原生刷新率为180Hz，游戏模式下可达360Hz" },
    { ...SOURCES[1], title: "星云电视X65评测", snippet: "星云电视X65的原生刷新率为144Hz，竞技模式下可达240Hz" },
    SOURCES[2],
  ];
  const fetchImpl = recordingFetch({ stances: [
    { source_id: "s1", stance: "support", subject, quote: "星云电视X65的原生刷新率为180Hz" },
    { source_id: "s2", stance: "contradict", subject, quote: "星云电视X65的原生刷新率为144Hz", diff: "number" },
    { source_id: "s3", stance: "irrelevant" },
  ] });
  const ai = createAI({ apiKey: "k", fetchImpl });
  const out = await ai.judgeStances({ claim, sources });
  assert.equal(out.degraded, false);
  assert.deepEqual(out.stances.map((s) => s.stance), ["support", "contradict", "irrelevant"]);
  assert.equal(fetchImpl.calls.length, 1);
  const user = JSON.parse(fetchImpl.calls[0].messages[1].content);
  assert.deepEqual(Object.keys(user).sort(), ["claim", "context", "kind", "sources"]);
  assert.deepEqual(Object.keys(user.sources[0]).sort(), ["published_at", "site", "snippet", "source_id", "title"], "来源里没有 url 之外的任何标识（连 url 也不发）");
  assert.equal(JSON.stringify(user).includes("https://"), false);
});

test("judgeStances：同一断言 + 同样来源第二次命中缓存，不再请求；来源变了则重新请求", async () => {
  const fetchImpl = recordingFetch(GOOD);
  const ai = createAI({ apiKey: "k", fetchImpl });
  await ai.judgeStances({ claim: CLAIM, sources: SOURCES });
  const second = await ai.judgeStances({ claim: CLAIM, sources: SOURCES });
  assert.equal(second.cached, true);
  assert.equal(fetchImpl.calls.length, 1);
  await ai.judgeStances({ claim: CLAIM, sources: [{ ...SOURCES[0], snippet: "摘要变了" }, SOURCES[1], SOURCES[2]] });
  assert.equal(fetchImpl.calls.length, 2);
  assert.notEqual(stanceCacheKey(CLAIM, SOURCES), stanceCacheKey({ ...CLAIM, text: "别的断言" }, SOURCES));
});

test("judgeStances：无 key → degraded，不发请求、不写缓存；请求失败/乱码 → degraded 且之后可重试", async () => {
  const dir = tempDir("stances-nokey");
  try {
    const cachePath = join(dir, "c.jsonl");
    const f = recordingFetch(GOOD);
    const none = createAI({ apiKey: "", fetchImpl: f, cachePath });
    const out = await none.judgeStances({ claim: CLAIM, sources: SOURCES });
    assert.deepEqual([out.degraded, out.stances], [true, []]);
    assert.equal(f.calls.length, 0);
    assert.equal(existsSync(cachePath) && readFileSync(cachePath, "utf8").length > 0, false);
  } finally {
    cleanup(dir);
  }
  let n = 0;
  const flaky = async () => {
    n += 1;
    if (n === 1) return { ok: false, status: 400, json: async () => ({}) };
    if (n === 2) return ok({ nonsense: true });
    return ok(GOOD);
  };
  const ai = createAI({ apiKey: "k", fetchImpl: flaky });
  assert.equal((await ai.judgeStances({ claim: CLAIM, sources: SOURCES })).degraded, true);
  assert.equal((await ai.judgeStances({ claim: CLAIM, sources: SOURCES })).degraded, true);
  assert.equal((await ai.judgeStances({ claim: CLAIM, sources: SOURCES })).degraded, false);
});

test("judgeStances：没有来源 → 不发请求，也不算降级", async () => {
  const f = recordingFetch(GOOD);
  const out = await createAI({ apiKey: "k", fetchImpl: f }).judgeStances({ claim: CLAIM, sources: [] });
  assert.deepEqual([out.degraded, out.stances], [false, []]);
  assert.equal(f.calls.length, 0);
});

test("judgeStances：模型编造引文 → 该来源在返回里就已降级为 irrelevant", async () => {
  const f = recordingFetch({ stances: [{ source_id: "s1", stance: "contradict", quote: "来源里根本没有的话", diff: "number" }] });
  const out = await createAI({ apiKey: "k", fetchImpl: f }).judgeStances({ claim: CLAIM, sources: SOURCES });
  assert.ok(out.stances.every((s) => s.stance === "irrelevant"));
});

test("立场判断提示词：明确要求「印证全部关键事实」，只印证一部分判 irrelevant（真机样本：只确认了 165Hz 却被判成支持 180Hz）", async () => {
  const f = recordingFetch(GOOD);
  await createAI({ apiKey: "k", fetchImpl: f }).judgeStances({ claim: CLAIM, sources: SOURCES });
  const system = f.calls[0].messages[0].content;
  assert.match(system, /全部关键事实/);
  assert.match(system, /只印证了断言的一部分/);
  assert.match(system, /不要用你自己的知识/);
});

test("立场判断提示词 v3：同一系列的其它型号/尺寸/版本不算反驳（真机误判样本：65 英寸款 2160 分区 vs 断言 3744 分区）", async () => {
  const f = recordingFetch(GOOD);
  await createAI({ apiKey: "k", fetchImpl: f }).judgeStances({ claim: CLAIM, sources: SOURCES });
  const system = f.calls[0].messages[0].content;
  assert.match(system, /同一对象、同一指标/);
  assert.match(system, /其它型号、尺寸、规格、版本/);
});

test("发给模型的来源摘要最多 600 字（博查 summary 平均 568 字，截到 200 会丢掉大部分证据）；标题仍限 120 字", async () => {
  const f = recordingFetch(GOOD);
  const long = { ...SOURCES[0], title: "标".repeat(300), snippet: "字".repeat(900) };
  await createAI({ apiKey: "k", fetchImpl: f }).judgeStances({ claim: CLAIM, sources: [long] });
  const user = JSON.parse(f.calls[0].messages[1].content);
  assert.equal([...user.sources[0].snippet].length, 600);
  assert.equal([...user.sources[0].title].length, 120);
});

test("quote 只要出现在被发送的 600 字内即可采信；落在被截掉部分的引文不采信（与模型实际看到的一致）", () => {
  const sourcesSent = [{ source_id: "s1", title: "T", snippet: "前面的内容 " + "x".repeat(10) + " 原生4K 180Hz 在这里" }];
  assert.equal(validateStances([{ source_id: "s1", stance: "support", quote: "原生4K 180Hz" }], sourcesSent)[0].stance, "support");
  assert.equal(validateStances([{ source_id: "s1", stance: "support", quote: "不在摘要里的话" }], sourcesSent)[0].stance, "irrelevant");
});

test("立场判断提示词 v4：统计口径不同（平均 vs 最高）不算反驳（真机误判样本：平均 76 tokens/s vs 来源「每秒最高 75 个词」）", async () => {
  const f = recordingFetch(GOOD);
  await createAI({ apiKey: "k", fetchImpl: f }).judgeStances({ claim: CLAIM, sources: SOURCES });
  const system = f.calls[0].messages[0].content;
  assert.match(system, /平均 vs 最高/);
  assert.match(system, /统计口径或测试条件不同/);
});

test("validateStances：全/半角标点与中文旁排版空格差异回指来源原文子串；改写实质文字仍拦截", () => {
  const sourcesSent = [{
    source_id: "s1",
    title: "个人所得税法修改决定",
    snippet: "2024 年, 国内生产总值(GDP) 1294272亿元, 新规将于2018年10月1日起先行执行。",
  }];
  // 模型把半角逗号/括号与空格改成全角标点且去掉中文旁空格：应放行并切回真实原文
  const okOut = validateStances([{
    source_id: "s1",
    stance: "support",
    quote: "2024年，国内生产总值（GDP）1294272亿元",
  }], sourcesSent);
  assert.equal(okOut[0].stance, "support");
  assert.equal(okOut[0].quote, "2024 年, 国内生产总值(GDP) 1294272亿元");
  assert.ok(sourcesSent[0].snippet.includes(okOut[0].quote));

  // 模型哪怕只改动一个实质字（"先行" -> "全面"），仍必须严格降级为 irrelevant
  const tamperedOut = validateStances([{
    source_id: "s1",
    stance: "support",
    quote: "新规将于2018年10月1日起全面执行",
  }], sourcesSent);
  assert.equal(tamperedOut[0].stance, "irrelevant");
  assert.equal(tamperedOut[0].quote, null);
});
