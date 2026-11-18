// 独立缺陷探针：运行真实产品入口 + 注入固定模型响应，不联网；失败退出 1。
// 保留修复前相同的预期断言；当前 A01–A07 应全部通过，仍作为独立探针运行。
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createAI, validateStances, prepareClaimSources, validateClaims } from "../src/server/ai.js";
import { createVerifier } from "../src/server/verifier.js";
import { createStore } from "../src/server/store.js";
import { VERIFY } from "../src/core/constants.js";

const results = [];
const record = (id, title, expected, actual) => results.push({ id, title, expected, actual, pass: JSON.stringify(expected) === JSON.stringify(actual) });
const fakeAI = (value) => createAI({ apiKey: "test-only", fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(value) } }] }) }) });
const stance = (subject, quote, anchors, snippet = quote) => validateStances([{ source_id: "s1", stance: "contradict", subject, quote, diff: "number" }], [{ source_id: "s1", title: "模拟资料", snippet }], { anchors })[0].stance;
record("A01", "X2 Pro 不应通过 X2 对象护栏", "irrelevant", stance("青岚X2 Pro", "青岚X2 Pro容量6000mAh", ["青岚X2"]));
record("A02", "只匹配年份不能替代对象匹配", "irrelevant", stance("2024年海州市", "2024年海州市人口280万人", ["云港市", "2024"]));
record("A03", "主体在另一句出现不能给当前引文的参数背书", "irrelevant", stance("青岚X2", "青岚X2 Pro容量6000mAh", ["青岚X2"], "青岚X2容量5000mAh；青岚X2 Pro容量6000mAh"));

const sentences = Array.from({ length: 8 }, (_, i) => `青岚X${i + 1}的电池容量是${4000 + i * 100}mAh`);
const raw = sentences.map((text) => ({ text, kind: "number", is_opinion: false, query: text }));
const extracted = await fakeAI({ claims: raw }).extractClaims({ title: "青岚产品参数", desc: "", comments: [], segments: sentences.map((text, i) => ({ t: i * 20, text })) });
record("A04", "选择前应保留最多八条候选", VERIFY.candidateClaims, extracted.claims.length);
const selected = await fakeAI({ picked: [], skipped_known: [{ i: 0, why: "常识" }] }).selectClaims({ title: "青岚参数", claims: [{ text: sentences[0], kind: "number" }, { text: "我觉得这款设备非常漂亮", kind: "event" }] });
record("A05", "数字候选误标常识后应回到待核验列表", true, selected.picked.includes(0));
const validFact = "抗生素可以治疗病毒引起的普通感冒";
const factSources = prepareClaimSources({ title: "公共卫生科普", segments: [{ t: 10, text: validFact }] });
record("A06", "自足的无数字事实不应仅因标题未提对象被丢弃", 1, validateClaims([{ text: validFact, kind: "causal", entity: "抗生素", query: "抗生素 病毒 普通感冒" }], factSources).length);

const store = createStore();
try {
  const id = "synthetic-long-transcript";
  store.upsertItem({ content_id: id, platform: "bilibili", canonical_key: "https://video.example/long", url: "https://video.example/long", title: "测试讲解", desc: "", comments: [], origin: "synthetic", topics: [{ t: "tech", w: 1 }], value_notes: { content_type: "教程" }, annotation: { status: "ai" } });
  // 先构造恰好 12000 字的已处理前文，再追加一条新的事实。
  const previous = Array.from({ length: 120 }, (_, i) => ({ t: i * 15, text: `${String(i).padStart(3, "0")}${"甲".repeat(97)}` }));
  store.upsertSegments(id, previous);
  const observed = [];
  const ai = { extractClaims: async (input) => { observed.push(input.segments); return { claims: [], degraded: false, truncated: false }; } };
  let clock = Date.parse("2026-11-18T00:00:00Z");
  const verifier = createVerifier({ store, ai, now: () => clock++ });
  for (let i = 0; i < 4; i++) await verifier.run(id, { trigger: "manual", force: true });
  const tail = "青岚X9的电池容量是9000mAh";
  store.upsertSegments(id, [{ t: 1900, text: tail }]);
  const result = await verifier.run(id, { trigger: "manual", force: true });
  const delivered = observed.at(-1).some((s) => s.text === tail);
  record("A07", "未送模型的尾部字幕不能被标记处理完", true, delivered || verifier.peek(id).pending_chars > 0);
  results.at(-1).diagnostic = { delivered, pending_chars: verifier.peek(id).pending_chars, recorded_new_chars: result.last_round.new_chars, input_range: result.last_round.input_range, truncated: result.last_round.extract_truncated };
} finally { store.close(); }

const outIndex = process.argv.indexOf("--out");
const out = resolve(outIndex >= 0 ? process.argv[outIndex + 1] : "/private/tmp/ai-watcher-verify-audit.json");
const report = { at: new Date().toISOString(), mode: "offline_injected_model", limitations: "这是实现护栏反例，不是模型实际误判率；模拟响应故意含错配。", results };
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(report, null, 2) + "\n");
for (const row of results) console.log(`${row.pass ? "PASS" : "FAIL"} ${row.id} ${row.title}；预期 ${JSON.stringify(row.expected)}，实际 ${JSON.stringify(row.actual)}`);
console.log(`报告：${out}`);
process.exitCode = results.some((r) => !r.pass) ? 1 : 0;
