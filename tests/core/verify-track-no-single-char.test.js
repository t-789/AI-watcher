// 分轨器不用裸单字 骨/眼，避免「眼前/显眼/主心骨/骨干」被误推到 knowledge。
import test from "node:test";
import assert from "node:assert/strict";
import { classifyVerificationTrack } from "../../src/core/verify-track.js";

const NOW = Date.parse("2026-12-18T08:00:00Z");
const META = { title: "生活小知识", topics: [{ t: "life", w: 0.5 }, { t: "study", w: 0.5 }], value_notes: { content_type: "教程" } };
const claim = (text) => ({ text, context: { entity: null, qualifiers: [], title: META.title, lines: [] }, plan: { anchors: [] } });

test("裸单字 骨/眼 不再把普通生活句推入 knowledge", () => {
  for (const text of ["这件事就摆在眼前", "他是团队的主心骨", "骨干员工都参加了培训", "眼光要放长远"]) {
    assert.equal(classifyVerificationTrack(claim(text), META, NOW), "slot", text);
  }
});

test("多字骨科/眼科词仍进入 knowledge", () => {
  for (const text of ["骨质流失会加快骨折风险", "眼球结构和眼压需要定期检查", "白内障和青光眼与年龄相关"]) {
    assert.equal(classifyVerificationTrack(claim(text), META, NOW), "knowledge", text);
  }
});