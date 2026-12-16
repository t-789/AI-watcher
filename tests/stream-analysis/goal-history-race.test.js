// 回归：桌面端 defer_analysis 先写关键词主题、模型返回后再补主题时，
// 同一次用户保存只能产生一个目标版本；否则 D9 会把这次异步更新误判为“窗内改过目标”。
import assert from "node:assert/strict";
import test from "node:test";
import { join } from "node:path";
import { createStreamAnalysisStore } from "../../src/server/stream-analysis/store.js";
import { cleanup, tempDir } from "../server/_helpers.mjs";

test("同一用户保存的异步主题更新只更新当前版本，不追加伪版本", (t) => {
  const dir = tempDir("goal-history-race");
  const store = createStreamAnalysisStore(join(dir, "mine.db"));
  t.after(() => {
    store.close();
    cleanup(dir);
  });

  const savedAt = 1_800_000_000_000;
  const base = {
    profile_id: "local-default",
    goal_text: "只看 Linux 内核",
    intent_mode: "skill",
    goal_topics: [{ t: "tech", w: 1 }],
    exclusions: [],
    exploration_level: 0.5,
    updated_at: savedAt,
    version: 1,
    source: "keyword",
  };

  const first = store.recordGoalHistory(base);
  assert.equal(first.inserted, true);
  assert.equal(first.version, 1);

  const ai = store.recordGoalHistory({
    ...base,
    goal_topics: [{ t: "tech", w: 0.8 }, { t: "study", w: 0.2 }],
    source: "ai",
  });
  assert.equal(ai.inserted, false);
  assert.equal(ai.version, 1);
  let rows = store.getGoalHistory("local-default");
  assert.equal(rows.length, 1, "异步主题更新不应增加目标版本数");
  assert.equal(rows[0].source, "ai");
  assert.deepEqual(JSON.parse(rows[0].goal_topics), [{ t: "tech", w: 0.8 }, { t: "study", w: 0.2 }]);

  const next = store.recordGoalHistory({
    ...base,
    goal_text: "换一个目标",
    goal_topics: [{ t: "study", w: 1 }],
    updated_at: savedAt + 1000,
    version: 2,
  });
  assert.equal(next.inserted, true);
  assert.equal(next.version, 2);
  rows = store.getGoalHistory("local-default");
  assert.equal(rows.length, 2, "真正的新用户保存仍应产生新版本");
});
