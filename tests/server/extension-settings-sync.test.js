import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { createApp } from "../../src/server/app.js";
import { createStore } from "../../src/server/store.js";
import { callHttp, startServer } from "./_helpers.mjs";

function makeEnv() {
  const store = createStore(":memory:");
  const app = createApp({ store, clock: { now: () => 1_760_000_000_000 } });
  return { store, app };
}

test("GET /api/goal 返回空态与已保存目标，且不触发全量画像计算", async (t) => {
  const { store, app } = makeEnv();
  const server = await startServer(app);
  t.after(() => {
    server.close();
    store.close();
  });

  const empty = await callHttp(server.url, "GET", "/api/goal");
  assert.equal(empty.status, 200);
  assert.equal(empty.json.ok, true);
  assert.equal(empty.json.present, false);
  assert.equal(empty.json.goal, null);

  const saved = await callHttp(server.url, "POST", "/api/goal", {
    goal_text: "想系统学习芯片架构与科普知识",
    intent_mode: "skill",
    defer_analysis: true,
  });
  assert.equal(saved.status, 200);

  const loaded = await callHttp(server.url, "GET", "/api/goal");
  assert.equal(loaded.status, 200);
  assert.equal(loaded.json.ok, true);
  assert.equal(loaded.json.present, true);
  assert.equal(loaded.json.goal.text, "想系统学习芯片架构与科普知识");
  assert.equal(loaded.json.goal.intent_mode, "skill");
  assert.ok(Array.isArray(loaded.json.goal.topics));
});

test("GET / POST /api/verify/settings 支持 muted_kinds 校验、局部更新及清库保留", async (t) => {
  const { store, app } = makeEnv();
  const server = await startServer(app);
  t.after(() => {
    server.close();
    store.close();
  });

  const init = await callHttp(server.url, "GET", "/api/verify/settings");
  assert.equal(init.status, 200);
  assert.equal(init.json.mode, "standard");
  assert.deepEqual(init.json.muted_kinds, []);

  // 仅更新 muted_kinds，不影响 mode
  const setMuted = await callHttp(server.url, "POST", "/api/verify/settings", {
    muted_kinds: ["quote", "number", "quote"],
  });
  assert.equal(setMuted.status, 200);
  assert.equal(setMuted.json.mode, "standard");
  assert.deepEqual(setMuted.json.muted_kinds, ["number", "quote"]);

  // 仅更新 mode，保留 muted_kinds
  const setMode = await callHttp(server.url, "POST", "/api/verify/settings", { mode: "guardian" });
  assert.equal(setMode.status, 200);
  assert.equal(setMode.json.mode, "guardian");
  assert.deepEqual(setMode.json.muted_kinds, ["number", "quote"]);

  // 非法参数返回 400
  const badEmpty = await callHttp(server.url, "POST", "/api/verify/settings", {});
  assert.equal(badEmpty.status, 400);
  const badKinds = await callHttp(server.url, "POST", "/api/verify/settings", { muted_kinds: ["invalid_kind"] });
  assert.equal(badKinds.status, 400);
  const badKindType = await callHttp(server.url, "POST", "/api/verify/settings", { muted_kinds: "number" });
  assert.equal(badKindType.status, 400);

  // 清空数据时保留护航模式与提醒过滤设置
  const reset = await callHttp(server.url, "POST", "/api/reset", { confirm: true });
  assert.equal(reset.status, 200);
  const afterReset = await callHttp(server.url, "GET", "/api/verify/settings");
  assert.equal(afterReset.status, 200);
  assert.equal(afterReset.json.mode, "guardian");
  assert.deepEqual(afterReset.json.muted_kinds, ["number", "quote"]);
});

test("background.js status() 同步服务端暂停状态到本地存储，verifySettingsSet 透传 muted_kinds", async (t) => {
  const { store, app } = makeEnv();
  const server = await startServer(app);
  t.after(() => {
    server.close();
    store.close();
  });

  const storageData = { aiwatcher_paused: true };
  let listener = null;
  const source = readFileSync(new URL("../../extension/background.js", import.meta.url), "utf8");
  vm.runInNewContext(source, {
    chrome: {
      runtime: { onMessage: { addListener(fn) { listener = fn; } } },
      storage: {
        local: {
          async get(key) { return { [key]: storageData[key] }; },
          async set(patch) { Object.assign(storageData, patch); },
          async remove(key) { delete storageData[key]; },
        },
        session: { async get() { return {}; }, async set() {}, async remove() {} },
      },
    },
    fetch(target, options) {
      const parsed = new URL(target);
      return fetch(new URL(parsed.pathname + parsed.search, server.url), options);
    },
    setTimeout,
    clearTimeout,
    AbortController,
    URL,
    console,
  }, { filename: "background.js" });

  const send = (msg) => new Promise((resolve) => listener(msg, {}, resolve));

  // 服务端未暂停时，status() 应把历史遗留的本地暂停态清回 false
  const st1 = await send({ type: "status" });
  assert.equal(st1.ok, true);
  assert.equal(st1.data.paused, false);
  assert.equal(storageData.aiwatcher_paused, false);

  // 服务端暂停后，status() 应把本地存储同步为 true
  await callHttp(server.url, "POST", "/api/pause", { paused: true });
  const st2 = await send({ type: "status" });
  assert.equal(st2.ok, true);
  assert.equal(st2.data.paused, true);
  assert.equal(storageData.aiwatcher_paused, true);

  // verifySettingsSet 支持透传 muted_kinds
  const vs = await send({ type: "verifySettingsSet", mode: "light", muted_kinds: ["time", "causal"] });
  assert.equal(vs.ok, true);
  assert.equal(vs.data.mode, "light");
  assert.deepEqual(vs.data.muted_kinds, ["time", "causal"]);
});

test("桌面端「扩展设置」导航位置、扩展抽屉简化及多视角开关保留校验", () => {
  const html = readFileSync(new URL("../../desktop/src/renderer/index.html", import.meta.url), "utf8");
  const asrIdx = html.indexOf('data-nav="asr"');
  const extSettingsIdx = html.indexOf('data-nav="extension-settings"');
  const settingsIdx = html.indexOf('data-nav="settings"');
  assert.ok(asrIdx > 0 && extSettingsIdx > asrIdx && settingsIdx > extSettingsIdx, "「扩展设置」应位于「语音增强」下边、「设置与诊断」上边");
  assert.match(html, /data-nav="extension-settings">扩展设置</);

  const desktopApp = readFileSync(new URL("../../desktop/src/renderer/app.js", import.meta.url), "utf8");
  assert.match(desktopApp, /function renderExtensionSettingsPage\(/);
  assert.match(desktopApp, /我的目标/);
  assert.match(desktopApp, /核验护航模式/);
  assert.match(desktopApp, /允许自动展开的说法/);
  assert.match(desktopApp, /导出 JSONL/);
  assert.match(desktopApp, /导出测试报告/);
  assert.doesNotMatch(desktopApp, /问题反馈/);

  const overlay = readFileSync(new URL("../../extension/content/overlay.js", import.meta.url), "utf8");
  assert.match(overlay, /tabButton\(nodes\.tabs, tabs, "profile", "推荐观察"/);
  assert.match(overlay, /tabButton\(nodes\.tabs, tabs, "verify", "内容核验"/);
  assert.doesNotMatch(overlay, /tabButton\(nodes\.tabs, tabs, "settings"/);
  assert.doesNotMatch(overlay, /settingsPane|feedbackSlot|renderFeedback/);
  assert.match(overlay, /前往桌面端「扩展设置」/);
  assert.match(overlay, /请回到 AI Watcher 桌面端「扩展设置」设置目标后查看对照/);
  assert.match(overlay, /syncVerifySettingsFromServer/);

  // 内容核验中已移除扩展内「自动分析」开关（统一由桌面端管理）
  const perspectives = readFileSync(new URL("../../extension/content/perspectives-panel.js", import.meta.url), "utf8");
  assert.doesNotMatch(perspectives, /perspectivesSettings/);
  assert.doesNotMatch(perspectives, /auto-analysis|role",\s*"switch"/);
});
