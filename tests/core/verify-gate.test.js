import test from "node:test";
import assert from "node:assert/strict";
import { gateVerification } from "../../src/core/verify.js";

const item = (topics, contentType, status = "ai") => ({
  topics: topics.map((t) => ({ t, w: 1 / topics.length })),
  value_notes: contentType ? { content_type: contentType } : null,
  annotation: { status },
});

test("门控：默认（standard）放行 资讯/教程/评测/观点/vlog + 相关主题 → eligible", () => {
  for (const type of ["资讯", "教程", "评测", "观点", "vlog"]) {
    assert.equal(gateVerification(item(["tech"], type)).status, "eligible", type);
  }
  assert.equal(gateVerification(item(["news"], "资讯")).status, "eligible");
  assert.equal(gateVerification(item(["life", "science"], "教程")).status, "eligible", "任一主题命中即可");
});

test("门控：默认（standard）拦截 娱乐，light 拦截 观点/vlog/娱乐，guardian 全部放行", () => {
  const stdEnt = gateVerification(item(["news"], "娱乐"));
  assert.equal(stdEnt.status, "not_applicable");
  assert.match(stdEnt.reason, /娱乐/);

  for (const type of ["观点", "vlog", "娱乐"]) {
    const lightGate = gateVerification(item(["news"], type), "light");
    assert.equal(lightGate.status, "not_applicable", "light: " + type);
    assert.match(lightGate.reason, new RegExp(type));
    assert.equal(gateVerification(item(["news"], type), "guardian").status, "eligible", "guardian: " + type);
  }
});

test("门控：主题与事实无关 → not_applicable", () => {
  assert.equal(gateVerification(item(["game"], "评测")).status, "not_applicable");
  assert.equal(gateVerification(item(["music", "anime"], "资讯")).status, "not_applicable");
});

test("门控：主题未知 → not_applicable，并说明是未知", () => {
  const gate = gateVerification(item([], "资讯"));
  assert.equal(gate.status, "not_applicable");
  assert.match(gate.reason, /未知/);
});

test("门控：还没打标 → pending，而不是误判为不适用", () => {
  assert.equal(gateVerification({ topics: [], value_notes: null, annotation: { status: "pending" } }).status, "pending");
});

test("门控：旧数据没记 content_type → 只按主题放行，且 reason 说明", () => {
  const gate = gateVerification(item(["science"], null));
  assert.equal(gate.status, "eligible");
  assert.match(gate.reason, /未记录/);
});

test("门控：入参缺字段不抛错", () => {
  assert.equal(gateVerification(null).status, "not_applicable");
  assert.equal(gateVerification({}).status, "not_applicable");
});
