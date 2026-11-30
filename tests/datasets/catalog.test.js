import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import test from "node:test";
import { datasets } from "./catalog.mjs";
import { createAI } from "../../src/server/ai.js";

const root = new URL("../../", import.meta.url);
const load = (path) => readFileSync(new URL(path, root), "utf8");

test("TEST-A 需求、TEST-B 场景家族与 CLI 用例编号均可回查", async () => {
  const required = new Set(load("docs/TEST-A.md").match(/\b(?:ENG|FUN|BND|UX)-\d{2}\b/g));
  const outline = load("docs/TEST-B.md").split("## B1 目录树")[1].split("## B2")[0];
  const families = new Set([...outline.matchAll(/\b([A-Z]{2,4}-\d{2})(?=（)/g)].map((match) => match[1]));
  const coverage = new Set();
  const found = new Set();
  const ids = new Set();
  for (const { modules } of datasets.values()) {
    for (const path of modules) {
      const { cases } = await import(new URL(path, root));
      for (const entry of cases) {
        assert.ok(!ids.has(entry.id), "重复用例编号 " + entry.id);
        ids.add(entry.id);
        const family = entry.id.replace(/-\d+$/, "");
        const requirement = /^((?:ENG|FUN|BND|UX)-\d{2})\b/.exec(entry.title)?.[1];
        assert.ok(families.has(family), entry.id);
        assert.ok(required.has(requirement), entry.title);
        found.add(family);
        coverage.add(requirement);
        if (entry.mode === "manual") assert.ok(existsSync(new URL(entry.card, root)), entry.card);
      }
    }
  }
  assert.equal(required.size, 27);
  assert.equal(families.size, 25);
  assert.deepEqual(found, families);
  assert.deepEqual(coverage, required);
});

test("推荐模型裁判只发送允许的字段，并核对评分枚举和理由", async () => {
  const payloads = [];
  const responses = [{ grade: "partial", reason: "只覆盖了前半项" }, { grade: "invented", reason: "非法档位" }];
  const ai = createAI({ apiKey: "test-only", fetchImpl: async (_url, options) => {
    const body = JSON.parse(options.body);
    payloads.push(JSON.parse(body.messages.at(-1).content));
    return Response.json({ choices: [{ message: { content: JSON.stringify(responses.shift()) } }] });
  } });
  const input = { goal: "学基础", title: "基础课", description: "入门讲解", history: ["私有测试标记"], expected: "partial" };
  const good = await ai.judgeRecommendationFit(input);
  assert.equal(good.grade, "partial");
  assert.equal(good.reason, "只覆盖了前半项");
  assert.equal((await ai.judgeRecommendationFit(input)).degraded, true);
  assert.deepEqual(payloads, Array(2).fill({ goal: input.goal, title: input.title, description: input.description }));
});
