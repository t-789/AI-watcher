import assert from "node:assert/strict";
import { biliCard } from "../../../../server/_helpers.mjs";
import { caseOf, manualCase, regression } from "../../../reuse.mjs";
import { NOW, getProfile, kernelGoal, setGoal, withScenario } from "../../../pilot-fixture.mjs";

export const cases = [
  caseOf("REC-06-01", "FUN-07 正式登记点开后移除候选，改目标后返回新方向候选及对应理由", async () => {
    const cards = ["Linux 内核课", "Linux 设备驱动", "纪录片剪辑"].map((title, i) => ({ ...biliCard(i), title }));
    await withScenario({
      deps: { recommendWhy: async ({ recommendations, goal }) => ({
        reasons: recommendations.map(({ content_id }) => ({ content_id, why: goal.text })),
      }) },
    }, async ({ request, store }) => {
      const packet = {
        session_id: "rec06", page_context: "home", origin: "synthetic",
        observed_at: NOW - 60_000, url: "https://www.bilibili.com/",
      };
      let ingested = await request("POST", "/api/ingest", { ...packet, cards });
      assert.equal(ingested.status, 200, ingested.text);
      for (const item of store.getItems()) {
        store.patchItem(item.content_id, { topics: [{ t: item.title === cards[2].title ? "film_tv" : "tech", w: 1 }] });
      }
      const goal1 = await setGoal(request, kernelGoal);
      const first = (await getProfile(request)).recommendations[0];
      assert.ok(cards.slice(0, 2).some(({ title }) => title === first.title));
      ingested = await request("POST", "/api/ingest", { ...packet, cards: [],
        actions: [{ action_type: "open", url: first.url, at: NOW - 30_000 }] });
      assert.equal(ingested.status, 200, ingested.text);
      assert.equal(ingested.json.accepted.actions, 1);
      assert.ok(!(await getProfile(request)).recommendations.some(({ content_id }) => content_id === first.content_id));
      const newText = "想学习纪录片剪辑";
      const goal2 = await setGoal(request, { goal_text: newText, intent_mode: "skill", goal_topics: [{ t: "film_tv", w: 1 }] });
      const profile = await getProfile(request);
      assert.equal(goal2.version, goal1.version + 1);
      assert.equal(profile.goal.text, newText);
      assert.equal(profile.recommendations[0]?.title, cards[2].title);
      assert.equal(profile.recommendations[0]?.why, newText);
    });
  }),
  regression("REC-06-02", "FUN-07 旧异步目标迟到不会覆盖新版本", "tests/server/goal.test.js",
    "异步分析先确认保存，旧请求完成后也不会覆盖新目标"),
  regression("REC-06-03", "FUN-07 保存新版本后旧叙述缓存失效", "tests/server/narrative-cache.test.js",
    "目标版本变化会让叙述失效（目标主题变了，结论也会变）"),
  manualCase("REC-06-04", "FUN-07 人工记录点开和更新目标后的抽屉刷新时间", "tests/datasets/user-tasks/TASK/TASK-01/README.md"),
];
