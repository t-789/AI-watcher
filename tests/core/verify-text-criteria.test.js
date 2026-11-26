import test from "node:test";
import assert from "node:assert/strict";
import { classifySource, groupSources, sourceMaterial, sourceEvidence, transcriptionNotes, SOURCE_CLASS, SOURCE_CLASS_ORDER, SOURCE_WHY, MISMATCH_CODES, CLAUSE_CODES, MISSING_LABEL, SHORT_STANCE } from "../../src/core/verify-text.js";
import { renderVerdict, findBannedWord, TEMPLATE_STRINGS } from "../../src/core/verify-text.js";

// 字段口径的唯一真源是 docs/PLAN-VERIFY-EVIDENCE-IMPL.md §2.1/§2.2；这里逐条锁住四类与缺字段兼容。
const source = (extra = {}) => ({ title: "某站文章", url: "https://example.com/a", site: "example.com", tier: 3, stance: "irrelevant", quote: null, ...extra });

test("四类：支持这句（stance=support 且无 downgraded）", () => {
  const s = source({ stance: "support", quote: "原生4K 180Hz" });
  const got = classifySource(s);
  assert.equal(got.kind, "support");
  assert.equal(got.label, SOURCE_CLASS.support);
  assert.equal(typeof got.why, "string");
  assert.equal(got.why, SOURCE_WHY.support);
});

test("四类：与这句有出入（stance=contradict），why 跟着 diff 变", () => {
  assert.equal(classifySource(source({ stance: "contradict", diff: "number" })).why, SOURCE_WHY.contradict_number);
  assert.equal(classifySource(source({ stance: "contradict", diff: "time" })).why, SOURCE_WHY.contradict_time);
  assert.equal(classifySource(source({ stance: "contradict", diff: "scope" })).why, SOURCE_WHY.contradict_scope);
  assert.equal(classifySource(source({ stance: "contradict", diff: null })).why, SOURCE_WHY.contradict_other);
  assert.equal(classifySource(source({ stance: "contradict" })).kind, "contradict");
});

test("四类：对象或条件对不上（七个降级码都归这一类）", () => {
  assert.deepEqual([...MISMATCH_CODES], ["subject_mismatch", "quote_subject_mismatch", "ambiguous_subject", "condition_mismatch", "value_mismatch", "metric_mismatch", "ratio_mismatch"]);
  for (const code of MISMATCH_CODES) {
    const got = classifySource(source({ downgraded: code }));
    assert.equal(got.kind, "mismatch", code);
    assert.equal(got.label, SOURCE_CLASS.mismatch, code);
    assert.ok(got.why && got.why.length > 0, code);
  }
});

test("why 能把两边分别说清：对象、年份、缺的条件", () => {
  const subject = classifySource(source({ downgraded: "subject_mismatch", subject: "嫦娥六号" }), { entity: "中国嫦娥6号" });
  assert.equal(subject.why, "对象是「嫦娥六号」，这句锚定「中国嫦娥6号」");
  const quote = classifySource(source({ downgraded: "quote_subject_mismatch" }), { entity: "嫦娥六号" });
  assert.match(quote.why, /引文里找不到这句说的对象「嫦娥六号」/);
  const condition = classifySource(source({ downgraded: "condition_mismatch", scope: { matched: [], mismatched: ["2022年"], unknown: [] } }));
  assert.match(condition.why, /来源写的是另一个年份/);
  assert.match(condition.why, /「2022年」/);
  const unknown = classifySource(source({ downgraded: "scope_unknown", scope: { matched: [], mismatched: [], unknown: ["3.12"] } }));
  assert.match(unknown.why, /材料缺少这项条件\/数值/);
  assert.match(unknown.why, /「3.12」/);
});

test("定稿表：scope_unknown / partial_coverage / evidence_conflict 都归「题目相关，缺少对应证据」，文案分开", () => {
  const partial = classifySource(source({ downgraded: "partial_coverage", subject: "嫦娥六号" }));
  assert.equal(partial.kind, "scope_unknown");
  assert.equal(partial.why, "来源讲的是后来的结果，未覆盖这句里的当时状态");
  const conflict = classifySource(source({ downgraded: "evidence_conflict", summary_stance: "support", evidence: "web_body" }));
  assert.equal(conflict.kind, "scope_unknown");
  assert.equal(conflict.why, "摘要与正文说法不一致，未据此判断（摘要原判支持）");
  const unknown = classifySource(source({ downgraded: "scope_unknown", scope: { matched: [], mismatched: [], unknown: ["3.12"] } }));
  assert.equal(unknown.kind, "scope_unknown");
  assert.equal(unknown.why, "材料缺少这项条件/数值（「3.12」）");
});

test("相关但没给降级码 / missing：仍算缺少对应证据，并写出缺哪一类", () => {
  assert.equal(classifySource(source({ stance: "irrelevant", relevant: true })).kind, "scope_unknown");
  const dated = classifySource(source({ stance: "irrelevant", relevant: true, missing: "date" }));
  assert.equal(dated.kind, "scope_unknown");
  assert.equal(dated.missing, "日期");
  assert.match(dated.why, /（缺：日期）/);
  // 不相关又没有判据字段才是材料不足，且不写缺什么（不推测）
  const idle = classifySource(source({ stance: "irrelevant", missing: "number", snippet: "只有摘要" }));
  assert.equal(idle.kind, "insufficient");
  assert.equal(idle.why, null);
  assert.equal(idle.missing, "数值");
});

test("疑似转写差异：并排字幕与来源的原文，不并进判据句里", () => {
  const got = classifySource(source({
    stance: "irrelevant",
    downgraded: "scope_unknown",
    scope: { matched: [], mismatched: [], unknown: ["一车一池"], components: { value: [{ quote: "一车一电", state: "suspected_transcription", near: "一车一池" }] } },
  }));
  assert.equal(got.why, "材料缺少这项条件/数值", "有字面差异时由下面那行说明");
  assert.deepEqual(got.notes, ["字幕写「一车一电」，来源写「一车一池」，疑似转写差异"]);
  assert.ok([...got.notes[0]].length <= 40);
  assert.deepEqual(classifySource(source({ stance: "support" })).notes, []);
});

test("正文段落号：index 从 0 起，显示成第 N 段", () => {
  assert.equal(classifySource(source({ stance: "support", evidence: "web_body", paragraph: { index: 2 } })).paragraph, "第 3 段");
  assert.equal(classifySource(source({ stance: "support" })).paragraph, null);
  assert.equal(classifySource(source({ stance: "support", evidence: "web_body", paragraph: {} })).paragraph, null);
});

test("四类：题目相关但缺少对应证据（scope_unknown 码，或没有冲突项而只有未出现项）", () => {
  assert.equal(classifySource(source({ stance: "irrelevant", downgraded: "scope_unknown" })).kind, "scope_unknown");
  const byScope = classifySource(source({ stance: "irrelevant", scope: { matched: ["中国"], mismatched: [], unknown: ["2024年"] } }));
  assert.equal(byScope.kind, "scope_unknown");
  assert.match(byScope.why, /2024年/);
  // 降级码缺失但 scope 明确写了另一年份：不是「材料不足」
  const noCode = classifySource(source({ stance: "irrelevant", scope: { matched: [], mismatched: ["2022年"], unknown: [] } }));
  assert.equal(noCode.kind, "mismatch");
  assert.match(noCode.why, /另一个年份/);
  // 有明确冲突项时归「对不上」，不是「缺证据」
  const conflict = classifySource(source({ stance: "irrelevant", downgraded: "condition_mismatch", scope: { matched: [], mismatched: ["2022年"], unknown: ["2024年"] } }));
  assert.equal(conflict.kind, "mismatch");
});

test("四类：以上都不成立 → 当前材料不足，只给材料、不给原因", () => {
  const s = source({ stance: "irrelevant", snippet: "2024年全年出生人口954万人，比上年增加52万人" });
  const got = classifySource(s);
  assert.equal(got.kind, "insufficient");
  assert.equal(got.label, SOURCE_CLASS.insufficient);
  assert.equal(got.why, null, "材料不足时不推测原因");
  assert.match(got.material, /2024年全年出生人口954万人/);
});

test("缺字段的旧记录也正常：没有 downgraded/scope/evidence 时按摘要口径", () => {
  const old = { title: "只有标题的旧来源", url: "https://example.com/old", site: "example.com", stance: "support", quote: null };
  const got = classifySource(old);
  assert.equal(got.kind, "support");
  assert.equal(got.evidence, "search_snippet");
  assert.equal(got.evidenceLabel, null);
  assert.equal(got.code, null);
  assert.equal(sourceMaterial(old), "只有标题的旧来源");
  const empty = classifySource(undefined);
  assert.equal(empty.kind, "insufficient");
  assert.equal(empty.material, "");
  assert.equal(empty.evidence, "search_snippet");
});

test("网页正文标记：evidence=web_body 才有，缺失按摘要处理", () => {
  assert.equal(classifySource(source({ stance: "support", evidence: "web_body" })).evidenceLabel, "网页正文");
  assert.equal(sourceEvidence({ evidence: "web_body" }), "web_body");
  assert.equal(sourceEvidence({}), "search_snippet");
  assert.equal(classifySource(source({ stance: "support", evidence: "search_snippet" })).evidenceLabel, null);
});

test("文本有界：判据短句与材料摘要素单行 ≤40 字", () => {
  const long = "某".repeat(200);
  const cases = [
    source({ stance: "support", basis: "corroborated_case_name" }),
    source({ stance: "contradict", diff: "number" }),
    source({ downgraded: "subject_mismatch", subject: long }),
    source({ downgraded: "quote_subject_mismatch" }),
    source({ downgraded: "condition_mismatch", scope: { matched: [], mismatched: [long], unknown: [] } }),
    source({ downgraded: "scope_unknown", scope: { matched: [], mismatched: [], unknown: [long, long] } }),
  ];
  for (const s of [...cases, source({ stance: "irrelevant", snippet: long })]) {
    const got = classifySource(s, { entity: long });
    assert.ok(got.why == null || [...got.why].length <= 40, "why 超长：" + got.why);
    assert.ok([...got.material].length <= 40, "material 超长：" + got.material);
  }
});

test("纯函数：确定、不读时钟、不改入参、不丢来源", () => {
  const input = [source({ stance: "support" }), source({ stance: "contradict", diff: "time" }), source({ downgraded: "subject_mismatch", subject: "嫦娥六号" }), source({ downgraded: "scope_unknown", scope: { matched: [], mismatched: [], unknown: ["3.12"] } }), source({ stance: "irrelevant", snippet: "只提到 3.6" })];
  const snapshot = JSON.stringify(input);
  const realNow = Date.now;
  Date.now = () => { throw new Error("classifySource 不得读时钟"); };
  try {
    const a = groupSources(input, { entity: "嫦娥六号" });
    const b = groupSources([...input].reverse(), { entity: "嫦娥六号" });
    assert.deepEqual(a.map((g) => [g.kind, g.entries.length]), b.map((g) => [g.kind, g.entries.length]));
    assert.deepEqual(a.map((g) => g.kind), [...SOURCE_CLASS_ORDER].filter((kind) => a.some((g) => g.kind === kind)));
  } finally {
    Date.now = realNow;
  }
  assert.equal(JSON.stringify(input), snapshot, "不得修改入参");
  assert.equal(groupSources(input).reduce((n, g) => n + g.entries.length, 0), input.length, "分组不得丢来源");
  assert.deepEqual(groupSources([]), []);
});

test("定性词：来源卡新增的固定措辞不含 VERIFY.bannedWords", () => {
  for (const text of [...Object.values(SOURCE_CLASS), ...Object.values(SOURCE_WHY)]) {
    assert.equal(findBannedWord(text), null, "模板含禁用词：" + text);
    assert.ok(TEMPLATE_STRINGS.includes(text), "新增措辞要进 TEMPLATE_STRINGS：" + text);
  }
  for (const s of [source({ stance: "support" }), source({ downgraded: "metric_mismatch" }), source({ downgraded: "scope_unknown", scope: { matched: [], mismatched: [], unknown: ["3.12"] } })]) {
    assert.equal(findBannedWord(classifySource(s).why), null);
  }
});

test("renderVerdict 的来源行改用四类标签，正文补查另标；旧记录不带该标记", () => {
  const base = { verdict: "undetermined", reason: "no_relevant", claim: { text: "原生刷新率提高到了180Hz" }, checked_at: Date.parse("2026-11-09T08:00:00Z"), related: [] };
  const fresh = renderVerdict({ ...base, sources: [source({ stance: "contradict", diff: "number", quote: "刷新率为165Hz", evidence: "web_body", site: "xinhuanet.com" })] }, {});
  assert.match(fresh, /· \[与这句有出入\] xinhuanet\.com｜某站文章（https:\/\/example\.com\/a）｜网页正文｜「刷新率为165Hz」/);
  assert.match(fresh, /依据范围：仅基于检索到的 1 个来源的标题、摘要与网页正文/);
  const old = renderVerdict({ ...base, sources: [source({ stance: "support", quote: "原生4K 180Hz", published_at: "2026-09-23" })] }, {});
  assert.match(old, /· \[支持这句\] example\.com｜某站文章（https:\/\/example\.com\/a）｜2026-09-23｜「原生4K 180Hz」/);
  assert.match(old, /依据范围：仅基于检索到的 1 个来源的标题与摘要/);
  assert.doesNotMatch(old, /网页正文/);
});

test("分句绑定：四个新降级码各自说明「这条材料为什么不计票」，不落到通用文案", () => {
  // 2026-11-25：材料讲的是同一事件的另一个动作/另一天、另一个比较基期、几组合并的合计，
  // 或者没覆盖到这句的必要子句——只说这条材料为什么没参与判断，不给用户下结论。
  assert.deepEqual([...Object.keys(CLAUSE_CODES)], ["event_date_mismatch", "base_period_mismatch", "cross_group_aggregate", "clause_uncovered"]);
  for (const [code, kind] of Object.entries(CLAUSE_CODES)) {
    const got = classifySource(source({ downgraded: code }));
    assert.equal(got.kind, kind, code);
    assert.equal(got.label, SOURCE_CLASS[kind], code);
    assert.equal(got.why, SOURCE_WHY[code], code);
    assert.notEqual(got.why, SOURCE_WHY.unknown_code, "不能落到通用兜底：" + code);
    assert.notEqual(got.why, SOURCE_WHY.scope_unknown, "不能只说缺条件/数值：" + code);
    assert.match(got.why, /材料/, "说明的是这条材料本身：" + code);
    assert.ok([...got.why].length <= 40, "why 超长：" + code);
    assert.equal(findBannedWord(got.why), null, code);
  }
  // 与既有的对象/条件码分开：不改已有的七个码，也不并进同一组
  for (const code of Object.keys(CLAUSE_CODES)) assert.equal(MISMATCH_CODES.includes(code), false, code);
  assert.equal(MISMATCH_CODES.length, 7);
  // 旧记录没有这些字段时行为不变
  assert.equal(classifySource(source({ stance: "irrelevant" })).kind, "insufficient");
});

