import assert from "node:assert/strict";
import { applyRelaxIntent, buildSnapshot, parseGoalText } from "../../src/core/index.js";
import { createApp } from "../../src/server/app.js";
import { createStore } from "../../src/server/store.js";
import { MIN, NOW, mkAction, mkExposure, mkItem } from "../core/helpers.js";
import { callHttp, startServer } from "../server/_helpers.mjs";

export { NOW };

export function video(id, title, desc, topic) {
  return {
    ...mkItem(id, topic ? [{ t: topic, w: 1 }] : [], { title, origin: "synthetic" }),
    desc,
  };
}

export const videos = {
  network: video("home-network", "家用路由器与网线怎么选", "介绍家庭网络布线和千兆交换机选购。", "tech"),
  kernel: video("linux-kernel", "Linux 内核入门：从系统调用开始", "用 read 系统调用演示用户态进入内核态的路径。", "tech"),
  secondKernel: video("linux-process", "Linux 内核入门：进程调度", "用一个实验解释内核如何选择下一个运行进程。", "tech"),
  game: video("game", "十分钟轻松看完双人合作游戏", "剪辑有趣的合作游戏片段。", "game"),
  news: video("news", "本周时事简报：两地公共交通新规", "回顾本周发布的政策及生效时间。", "news"),
  unknown: video("unknown", "随手记录一下", "", null),
};

export const kernelGoal = {
  goal_text: "想看 Linux 内核入门",
  intent_mode: "skill",
  goal_topics: [{ t: "tech", w: 1 }],
  source: "user",
};

export function exposure(item, index, pageContext = "home") {
  return {
    ...mkExposure("exposure-" + index, item.content_id, NOW - 2 * MIN + index, { pageContext }),
    origin: "synthetic",
  };
}

export function action(item, actionType, index) {
  return {
    ...mkAction("action-" + index, item.content_id, actionType, NOW - MIN + index, { watchSeconds: 120 }),
    origin: "synthetic",
  };
}

export async function withScenario({ items = [], actions = [], exposures, deps = {} }, work) {
  const store = createStore({ file: ":memory:" });
  let server;
  try {
    items.forEach((item) => store.upsertItem(item));
    (exposures ?? items.map((item, index) => exposure(item, index))).forEach((record) => store.addExposure(record));
    actions.forEach((record) => store.addAction(record));
    server = await startServer(createApp({
      store,
      analyze: buildSnapshot,
      clock: { now: () => NOW },
      applyRelaxIntent,
      ...deps,
    }));
    const request = (method, path, body) => callHttp(server.url, method, path, body);
    return await work({ request, store });
  } finally {
    await server?.close();
    store.close();
  }
}

export async function getProfile(request, days = 7) {
  const response = await request("GET", "/api/profile?days=" + days);
  assert.equal(response.status, 200, response.text);
  return response.json;
}

export async function setGoal(request, goal) {
  const response = await request("POST", "/api/goal", goal);
  assert.equal(response.status, 200, response.text);
  assert.equal(response.json.goal_text, goal.goal_text);
  return response.json;
}

export async function recommendThroughApi({ items, actions, exposures, goal, deps }) {
  return withScenario({ items, actions, exposures, deps: { parseGoal: goal.goal_topics ? null : parseGoalText, ...deps } },
    async ({ request }) => {
      await setGoal(request, goal);
      const profile = await getProfile(request);
      assert.equal(profile.goal.text, goal.goal_text);
      if (!exposures) assert.equal(profile.window.exposure_count, items.length);
      return profile;
    });
}
