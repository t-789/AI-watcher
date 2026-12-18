// 回归：浏览分析在样本不足/无主结论时不能进入模型，也不能只回一个 pending。
import test from "node:test";
import assert from "node:assert/strict";
import { createProfileService } from "../../src/server/stream-analysis/profile.js";

const NOW = 1_800_000_000_000;
const RUN = "insufficient-run";

function rows() {
  const items = [];
  const impressions = [];
  for (let i = 0; i < 20; i += 1) {
    const bvid = "BVlow" + String(i).padStart(4, "0");
    items.push({
      bvid, title: "低样本样本 " + i, url: "https://www.bilibili.com/video/" + bvid,
      source_name: "测试UP", source_id: "up1", up_mid: "up1", up_name: "测试UP",
      duration_s: 300, view_count: 1000, danmaku_count: 1, pubdate_ts: NOW - 86400000, is_ad: false,
      cat_l1: i < 15 ? "游戏" : "知识", cat_source: "tag", cat_conf: 0.8,
    });
    impressions.push({
      bvid, session_id: "s1", page_context: "home", at: NOW - 120000 + i * 2000,
      visible_ms: 4000, visible_ratio: 1, gazed: true, entry_index: 0,
    });
  }
  return { items, impressions, opens: [], plays: [], searches: [] };
}

test("样本不足时不调用模型，返回可解释的 insufficient 状态", async () => {
  const data = rows();
  let calls = 0;
  const express = {
    available: true,
    model: "stub",
    async express() {
      calls += 1;
      return {
        available: true, reason: "ok", readout: ["一", "二", "三", "四"],
        evidence: [], overview: null, dropped: [], coverageMissing: [], judgementMissing: [],
      };
    },
    invalidate() {},
  };
  const service = createProfileService({
    store: {
      getRun: () => ({ run_id: RUN, started_at: NOW - 86400000 }),
      getItems: () => data.items,
      getImpressionsSince: () => data.impressions,
      getEventsSince: (kind, _since) => (kind === "open" ? data.opens : kind === "search" ? data.searches : []),
      getPlaysSince: () => data.plays,
      metaGet: () => null,
      recordGoalHistory: () => {},
      getGoalHistory: () => [],
    },
    cfg: { classes: ["游戏", "知识"] },
    configHash: "h",
    taxonomyVersion: "v",
    express,
    now: () => NOW,
    getGoal: () => null,
  });

  const profile = await service.buildProfile(RUN);
  assert.equal(calls, 0, "样本不足不得调用模型");
  assert.equal(profile.expression.available, false);
  assert.equal(profile.expression.pending, undefined);
  assert.equal(profile.expression.analysis_state, "insufficient");
  assert.ok(profile.expression.blockers.some((b) => b.code === "few_opens"));
  assert.ok(profile.claims.length > 0, "这个案例必须有 claim，才能验证“不是只有空库才跳过”");
  assert.equal(profile.expression.reason, "insufficient");
});

test("不同事实单的后台任务不互相阻塞，pending 只属于真正在跑的那一张", async () => {
  const data = rows();
  data.opens = data.items.slice(0, 5).map((it, i) => ({ bvid: it.bvid, session_id: "s1", at: NOW - 60000 + i * 1000 }));
  data.plays = data.opens.map((op, i) => ({ ...op, at: NOW - 50000 + i * 1000, play_seconds: 60, progress_ratio: 0.2 }));
  data.searches = [];
  let current = data;
  const state = { calls: 0, concurrent: 0, peak: 0, delay: 600 };
  const express = {
    available: true,
    model: "stub",
    async express() {
      state.calls += 1;
      state.concurrent += 1;
      state.peak = Math.max(state.peak, state.concurrent);
      try {
        await new Promise((resolve) => setTimeout(resolve, state.delay));
        return {
          available: true, reason: "ok", readout: ["一", "二", "三", "四"],
          evidence: [], overview: null, dropped: [], coverageMissing: [], judgementMissing: [],
        };
      } finally {
        state.concurrent -= 1;
      }
    },
    invalidate() {},
  };
  const service = createProfileService({
    store: {
      getRun: () => ({ run_id: RUN, started_at: NOW - 86400000 }),
      getItems: () => current.items,
      getImpressionsSince: () => current.impressions,
      getEventsSince: (kind, _since) => (kind === "open" ? current.opens : kind === "search" ? current.searches : []),
      getPlaysSince: () => current.plays,
      metaGet: () => null,
      recordGoalHistory: () => {},
      getGoalHistory: () => [],
    },
    cfg: { classes: ["游戏", "知识", "体育"] },
    configHash: "h",
    taxonomyVersion: "v",
    express,
    now: () => NOW,
    getGoal: () => null,
  });

  const first = service.buildProfile(RUN, { fresh: true });
  // 第一张还在跑时，数据里多了一类一直没点开的内容：这是另一张事实单。
  const extraItems = Array.from({ length: 6 }, (_, i) => ({
    bvid: "BVextra" + i, title: "新类目 " + i, url: "https://www.bilibili.com/video/BVextra" + i,
    source_name: "新UP", source_id: "up2", up_mid: "up2", up_name: "新UP",
    duration_s: 300, view_count: 1000, danmaku_count: 1, pubdate_ts: NOW - 86400000, is_ad: false,
    cat_l1: "体育", cat_source: "tag", cat_conf: 0.8,
  }));
  const extraImpressions = extraItems.map((it, i) => ({
    bvid: it.bvid, session_id: "s1", page_context: "home", at: NOW - 30000 + i * 1000,
    visible_ms: 4000, visible_ratio: 1, gazed: true, entry_index: 0,
  }));
  current = {
    ...current,
    items: [...current.items, ...extraItems],
    impressions: [...current.impressions, ...extraImpressions],
  };
  const second = service.buildProfile(RUN);
  const [p1, p2] = await Promise.all([first, second]);
  assert.equal(p1.expression.reason, "pending");
  assert.equal(p2.expression.reason, "pending");
  assert.equal(state.calls, 2, "不同事实单应各自启动生成，而不是被全局 running job 挡成 pending");
  assert.equal(state.peak, 2);
  await new Promise((resolve) => setTimeout(resolve, 700));
});
