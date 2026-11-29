import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { locateParagraphs } from "../../src/core/page-text.js";
import {
  bodyUrlSha1,
  buildLockedInputV2,
  claimForJudgeV2,
  contextFromSpan,
  createFrozenPageReader,
  normaliseBodyUrl,
  resolveLocalEntity,
} from "../../tools/lib/locked-input-v2.mjs";

const CASE_ROW = {
  case_id: "TD77USNA",
  title: "全国研发经费投入情况解读",
  segments: [
    { line_id: "L01", t_ms: 1000, text: "先看整体研发盘子" },
    { line_id: "L02", t_ms: 2000, text: "全国研发经费三万六千亿元" },
    { line_id: "L03", t_ms: 3000, text: "这是最近一年的数据" },
    { line_id: "L04", t_ms: 4000, text: "规模以上高技术制造业研发经费八千四百三十点七亿元" },
    { line_id: "L05", t_ms: 5000, text: "再看细分比例" },
    { line_id: "L06", t_ms: 6000, text: "投入强度是百分之三点三八" },
    { line_id: "L07", t_ms: 7000, text: "这个比例和往年相比变化明显" },
    { line_id: "L08", t_ms: 8000, text: "后面我们看分省份统计" },
    { line_id: "L09", t_ms: 9000, text: "其中东部地区占比最高" },
    { line_id: "L10", t_ms: 10000, text: "西部增速也比较快" },
  ],
};

test("contextFromSpan：standard 截取 ±3 行邻句，truncated 退回 ±1 行", () => {
  const claim = {
    claim_id: "C1",
    claim_text: "投入强度是百分之三点三八",
    claim_span: [{ line_id: "L06", start: 0, end: 12 }],
  };
  const std = contextFromSpan(CASE_ROW, claim, { contextMode: "standard" });
  assert.equal(std.context_mode, "standard");
  assert.deepEqual(std.before_lines, [
    "这是最近一年的数据",
    "规模以上高技术制造业研发经费八千四百三十点七亿元",
    "再看细分比例",
  ]);
  assert.deepEqual(std.after_lines, [
    "这个比例和往年相比变化明显",
    "后面我们看分省份统计",
    "其中东部地区占比最高",
  ]);
  assert.equal(std.lines.length, 7);
  assert.equal(std.lines[1].t, 4);

  const trunc = contextFromSpan(CASE_ROW, claim, { contextMode: "truncated" });
  assert.equal(trunc.context_mode, "truncated");
  assert.deepEqual(trunc.before_lines, ["再看细分比例"]);
  assert.deepEqual(trunc.after_lines, ["这个比例和往年相比变化明显"]);
  assert.equal(trunc.lines.length, 3);
  assert.throws(() => contextFromSpan(CASE_ROW, claim, { contextMode: "unknown" }), RangeError);
});

test("resolveLocalEntity 与 buildLockedInputV2：仅允许局部窗口实体且绝不泄露 scoring_only", () => {
  const claim = {
    claim_id: "C1",
    claim_text: "投入强度是百分之三点三八",
    claim_span: [{ line_id: "L06", start: 0, end: 12 }],
    resolved_entity: "规模以上高技术制造业",
  };
  const ctxStd = contextFromSpan(CASE_ROW, claim, { contextMode: "standard" });
  assert.deepEqual(resolveLocalEntity(CASE_ROW, claim, ctxStd, "standard"), {
    entity: "规模以上高技术制造业",
    entity_source: "local",
  });
  // ±1 行截断窗口看不到 L04，即使传入 resolved_entity 也强制为 null
  assert.deepEqual(resolveLocalEntity(CASE_ROW, claim, ctxStd, "truncated"), {
    entity: null,
    entity_source: null,
  });
  // 泛指/裸指标名与窗外文本均被拦截
  for (const bad of ["这款设备", "投入强度", "不在窗口里的主体"]) {
    assert.deepEqual(
      resolveLocalEntity(CASE_ROW, { ...claim, resolved_entity: bad }, ctxStd, "standard"),
      { entity: null, entity_source: null },
    );
  }
  const titleClaim = { ...claim, resolved_entity: "全国研发经费" };
  assert.deepEqual(resolveLocalEntity(CASE_ROW, titleClaim, ctxStd, "standard"), {
    entity: "全国研发经费",
    entity_source: "title",
  });

  const goldRow = {
    case_id: "TD77USNA",
    candidates: [{
      claim_id: "C1",
      kind: "extract",
      quote: "投入强度是百分之三点三八",
      span: [{ line_id: "L06", start: 0, end: 12 }],
      subject: "保密金标主体答案",
      conditions: "金标私有纠正",
      time: "2024年",
      value: { number: 3.38, unit: "%" },
    }],
  };
  const snap = {
    snapshot_id: "S-12345678",
    candidates: [{ index: 1, url: "https://stats.gov.cn/a.html", title: "公报", snippet: "投入强度 2.80%" }],
  };
  const builtStd = buildLockedInputV2({ caseRow: CASE_ROW, claim, snapshot: snap, goldRow });
  assert.equal(builtStd.context.entity, "规模以上高技术制造业");
  assert.equal(builtStd.scoring_only.subject, "保密金标主体答案");
  assert.ok(!JSON.stringify(builtStd.context).includes("保密金标主体答案"));
  assert.ok(!JSON.stringify(builtStd.context).includes("金标私有纠正"));

  // scoring_only 改变不得改变 input_hash
  const builtWithoutGold = buildLockedInputV2({ caseRow: CASE_ROW, claim, snapshot: snap, goldRow: null });
  assert.equal(builtStd.input_hash, builtWithoutGold.input_hash);

  const builtTrunc = buildLockedInputV2({ caseRow: CASE_ROW, claim, snapshot: snap, goldRow, contextMode: "truncated" });
  assert.equal(builtTrunc.context.entity, null);
  assert.equal(builtTrunc.context.neighbours.length, 2);
  assert.notEqual(builtStd.input_hash, builtTrunc.input_hash);
  const judgeV2 = claimForJudgeV2({ claim_text: claim.claim_text, context: ctxStd, context_mode: "standard", resolved_entity: "规模以上高技术制造业" });
  assert.equal(judgeV2.context.neighbours.length, 6);
});

test("createFrozenPageReader：离线读取 bodies/、URL 规范化且适配 locateParagraphs", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "aw-bodies-v2-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bodiesDir = join(dir, "bodies");
  mkdirSync(bodiesDir, { recursive: true });

  const okUrl = "https://www.stats.gov.cn/sj/zxfb/202502/t20250228_1958817.html";
  const okSha1 = bodyUrlSha1(okUrl);
  const paragraphs = [
    "全年研究与试验发展（R&D）经费支出36130亿元，比上年增长8.3%。",
    "其中，规模以上高技术制造业研发经费8430.7亿元，投入强度为3.38%。",
  ];
  writeFileSync(join(bodiesDir, okSha1 + ".json"), JSON.stringify({
    url: okUrl,
    url_sha1: okSha1,
    captured_at: "2026-11-29T12:00:00Z",
    http_status: 200,
    ok: true,
    reason: null,
    published_at: "2025-02-28",
    paragraphs,
    sha256: createHash("sha256").update(JSON.stringify(paragraphs)).digest("hex"),
  }));

  const failUrl = "https://example.org/paywall";
  const failSha1 = bodyUrlSha1(failUrl);
  writeFileSync(join(bodiesDir, failSha1 + ".json"), JSON.stringify({
    url: failUrl,
    url_sha1: failSha1,
    captured_at: "2026-11-29T12:00:00Z",
    http_status: 403,
    ok: false,
    reason: "restricted",
    paragraphs: [],
    sha256: createHash("sha256").update("[]").digest("hex"),
  }));
  writeFileSync(join(bodiesDir, "index.json"), JSON.stringify([{ url_sha1: okSha1, url: okUrl, ok: true }]));

  assert.equal(normaliseBodyUrl("HTTPS://www.stats.gov.cn:443/a/#sec"), "https://www.stats.gov.cn/a");
  const reader = createFrozenPageReader(bodiesDir);
  const resOk = await reader.read(okUrl + "#top");
  assert.equal(resOk.ok, true);
  assert.equal(resOk.from_cache, true);
  assert.equal(resOk.paragraphs[1].index, 1);
  assert.equal(resOk.paragraphs[1].text, paragraphs[1]);

  const located = locateParagraphs(resOk.paragraphs, { anchors: ["高技术制造业"], numbers: ["3.38"] });
  assert.equal(located[0].index, 1);

  const resFail = await reader.read(failUrl);
  assert.equal(resFail.ok, false);
  assert.equal(resFail.reason, "restricted");

  const resMiss = await reader.read("https://example.org/not-frozen");
  assert.equal(resMiss.ok, false);
  assert.equal(resMiss.reason, "not_in_frozen_bodies");

  const stats = reader.stats();
  assert.equal(stats.requests, 3);
  assert.equal(stats.hits, 1);
  assert.equal(stats.failed_frozen, 1);
  assert.equal(stats.misses, 1);
});
