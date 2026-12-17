import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createAI, selectCacheKey } from "../../src/server/ai.js";

const ok = (payload) => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: JSON.stringify(payload) } }] }) });
function recordingFetch(payload) {
  const calls = [];
  const fn = async (url, init) => { calls.push(JSON.parse(init.body)); return ok(payload); };
  fn.calls = calls;
  return fn;
}

const LINES = [
  { t: 10, text: "先看第一个问题 这些年一直有人转发这则旧谣" },
  { t: 12, text: "《儿童零食通用要求》是团体标准" },
  { t: 14, text: "并不是国家标准 这则视频把两者混为一谈" },
];
const claims = [
  {
    text: "《儿童零食通用要求》是团体标准", kind: "quote",
    context: { entity: "儿童零食通用要求", qualifiers: [], lines: LINES },
    semantic: { expression: "assertion", attitude: "endorsed", object_state: "resolved", role: "debunk" },
  },
  {
    text: "这则视频把两者混为一谈", kind: "quote",
    context: { entity: null, qualifiers: [], lines: [] },
    semantic: { expression: "assertion", attitude: "endorsed", object_state: "resolved" },
  },
];

test("selectClaims：候选带 role 与邻句 snippet（≤120 字、不含断言原文）", async () => {
  const fetchImpl = recordingFetch({ picked: [{ i: 0, why: "核心纠偏" }], skipped_known: [] });
  const ai = createAI({ apiKey: "test", fetchImpl });
  await ai.selectClaims({ title: "谁在做毒科普的帮凶", claims });
  const body = fetchImpl.calls[0];
  assert.match(body.messages[0].content, /role=debunk/);
  assert.match(body.messages[0].content, /skipped_known/);
  const payload = JSON.parse(body.messages[1].content);
  const [first, second] = payload.candidates;
  assert.equal(first.role, "debunk");
  assert.equal(second.role, null);
  assert.ok(first.snippet.length > 0);
  assert.ok([...first.snippet].length <= 120);
  assert.equal(first.snippet.includes(claims[0].text), false, "snippet 不得重复断言原文");
  assert.match(first.snippet, /先看第一个问题/);
  assert.match(first.snippet, /并不是国家标准/);
  assert.equal(second.snippet, "");
});

test("selectClaims：snippet 前后对称截断，总长 ≤120 字，前后文都保留", async () => {
  const before = "前".repeat(200);
  const after = "后".repeat(200);
  const fetchImpl = recordingFetch({ picked: [], skipped_known: [] });
  const ai = createAI({ apiKey: "test", fetchImpl });
  await ai.selectClaims({
    title: "t",
    claims: [
      { text: "《儿童零食通用要求》是团体标准", kind: "quote", context: { entity: null, qualifiers: [], lines: [{ t: 1, text: before }, { t: 2, text: "《儿童零食通用要求》是团体标准" }, { t: 3, text: after }] } },
      { text: "反式脂肪酸不是人工添加剂", kind: "quote", context: { entity: null, qualifiers: [], lines: [] } },
    ],
  });
  const payload = JSON.parse(fetchImpl.calls[0].messages[1].content);
  const snippet = payload.candidates[0].snippet;
  assert.ok([...snippet].length <= 120);
  assert.ok(snippet.includes("前"), "前文保留");
  assert.ok(snippet.includes("后"), "后文保留（不被前文挤掉）");
});

test("selectClaims：断言位于长字幕行中间时，同行前后的紧邻半句进入 snippet", async () => {
  const fetchImpl = recordingFetch({ picked: [], skipped_known: [] });
  const ai = createAI({ apiKey: "test", fetchImpl });
  await ai.selectClaims({
    title: "t",
    claims: [
      { text: "《儿童零食通用要求》是团体标准", kind: "quote", context: { entity: null, qualifiers: [], lines: [
        { t: 1, text: "先看前面这一句铺垫 话说回来 《儿童零食通用要求》是团体标准 但这并不是国家标准" },
      ] } },
      { text: "反式脂肪酸不是人工添加剂", kind: "quote", context: { entity: null, qualifiers: [], lines: [] } },
    ],
  });
  const payload = JSON.parse(fetchImpl.calls[0].messages[1].content);
  const snippet = payload.candidates[0].snippet;
  assert.match(snippet, /先看前面这一句铺垫/);
  assert.match(snippet, /这但不是国家标准|这并不是国家标准/);
  assert.equal(snippet.includes("《儿童零食通用要求》是团体标准"), false);
});

test("selectClaims：unselected 即使含数字也不会被自动回填进 picked", async () => {
  const two = [
    { text: "而在23亿多年前 氧气刚刚弥漫到整个地球大气", kind: "number", context: null },
    { text: "国标规定溶解性总固体不超过1000mg/L", kind: "number", context: null },
  ];
  const fetchImpl = recordingFetch({ picked: [], skipped_known: [] });
  const ai = createAI({ apiKey: "test", fetchImpl });
  const out = await ai.selectClaims({ title: "t", claims: two });
  assert.deepEqual(out.picked, []);
  assert.deepEqual(out.unselected, [0, 1]);
});

test("selectClaims：模糊地质大数可进 skipped_known，含精确数值的仍回填；宁少不滥返回空 picked", async () => {
  const two = [
    { text: "而在23亿多年前 氧气刚刚弥漫到整个地球大气", kind: "number", context: null },
    { text: "国标规定溶解性总固体不超过1000mg/L", kind: "number", context: null },
  ];
  const fetchImpl = recordingFetch({ picked: [], skipped_known: [{ i: 0, why: "宏观背景" }, { i: 1, why: "常识" }] });
  const ai = createAI({ apiKey: "test", fetchImpl });
  const out = await ai.selectClaims({ title: "t", claims: two });
  assert.deepEqual(out.picked, [1], "带 1000mg/L 的精确数值必须回填");
  assert.deepEqual(out.skipped_known.map((e) => e.i), [0], "模糊地质大数可留在 skipped_known");
});

test("selectCacheKey：role 与 snippet 变化会区分缓存；SELECT_PROMPT_VERSION=v4", () => {
  const src = readFileSync(new URL("../../src/server/ai.js", import.meta.url), "utf8");
  assert.match(src, /const SELECT_PROMPT_VERSION = "v4";/);
  const a = [{ i: 0, text: "《儿童零食通用要求》是团体标准", kind: "quote", entity: "儿童零食通用要求", role: "debunk", snippet: "前一句 后一句" }];
  const b = [{ ...a[0], role: "background" }];
  const c = [{ ...a[0], snippet: "另一句上下文" }];
  assert.notEqual(selectCacheKey("t", a), selectCacheKey("t", b));
  assert.notEqual(selectCacheKey("t", a), selectCacheKey("t", c));
  assert.equal(selectCacheKey("t", a), selectCacheKey("t", a.map((x) => ({ ...x }))));
});
