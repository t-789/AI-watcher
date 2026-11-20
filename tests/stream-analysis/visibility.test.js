import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

// 可见性计时的回归测试：不需要浏览器，用 node:vm 把 content script 跑在假 globalThis 里。
// 直接对应组员审查 P1-3 的那个复现："50% 可见 100ms，降到 10% 后仍被记成 4 秒"。

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..", "..");
const SRC = readFileSync(join(ROOT, "extension/content/stream-analysis-visibility.js"), "utf8");

function load() {
  const sandbox = { globalThis: {} };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox);
  return sandbox.__streamAnalysisVisibility;
}

const V = load();
const THRESHOLD = 0.5;

test("≤50% 可见只有 100ms 然后降到 10% 挂 4 秒：不应算成 4 秒（组员复现的那条）", () => {
  const s = V.createState();
  V.tick(s, { ts: 0, ratio: 0.5, threshold: THRESHOLD }); // 达标，开始计时
  V.tick(s, { ts: 100, ratio: 0.5, threshold: THRESHOLD }); // 达标 100ms → 计入
  V.tick(s, { ts: 4100, ratio: 0.1, threshold: THRESHOLD }); // 掉到 10%：这段不计
  assert.equal(s.visibleMs, 100, "只应计入达标期间的 100ms，实际：" + s.visibleMs);
  assert.equal(V.qualifies(s, { visibleMsMin: 300, ratioMin: THRESHOLD }), false, "100ms 不够格成为曝光");
});

test("稳定 50% 可见 4 秒：算 4 秒，够格曝光也够格注视", () => {
  const s = V.createState();
  for (let t = 0; t <= 4000; t += 500) V.tick(s, { ts: t, ratio: 0.9, threshold: THRESHOLD });
  assert.equal(s.visibleMs, 4000);
  assert.equal(V.qualifies(s, { visibleMsMin: 300, ratioMin: THRESHOLD }), true);
  assert.equal(V.gazed(s, { gazeMsMin: 1000 }), true);
});

test("达标 800ms 后离开：够格曝光但不算注视", () => {
  const s = V.createState();
  V.tick(s, { ts: 0, ratio: 0.8, threshold: THRESHOLD });
  V.tick(s, { ts: 800, ratio: 0.8, threshold: THRESHOLD });
  V.tick(s, { ts: 900, ratio: 0, threshold: THRESHOLD });
  assert.equal(s.visibleMs, 800);
  assert.equal(V.qualifies(s, { visibleMsMin: 300, ratioMin: THRESHOLD }), true);
  assert.equal(V.gazed(s, { gazeMsMin: 1000 }), false);
});

test("可见比从没到过错觉：全程 40% 不算曝光", () => {
  const s = V.createState();
  for (let t = 0; t <= 5000; t += 500) V.tick(s, { ts: t, ratio: 0.4, threshold: THRESHOLD });
  assert.equal(s.visibleMs, 0);
  assert.equal(V.qualifies(s, { visibleMsMin: 300, ratioMin: THRESHOLD }), false);
  assert.equal(s.ratioMax, 0);
});

test("中断后重新达标：只累计达标段，不把中断期间算进去", () => {
  const s = V.createState();
  V.tick(s, { ts: 0, ratio: 0.7, threshold: THRESHOLD }); // 达标
  V.tick(s, { ts: 500, ratio: 0.7, threshold: THRESHOLD }); // +500
  V.tick(s, { ts: 2000, ratio: 0.2, threshold: THRESHOLD }); // 掉出：不加
  V.tick(s, { ts: 3000, ratio: 0.7, threshold: THRESHOLD }); // 回来：上一次不达标，不加
  V.tick(s, { ts: 3500, ratio: 0.7, threshold: THRESHOLD }); // +500
  assert.equal(s.visibleMs, 1000);
  assert.equal(s.enteredAt, 0, "enteredAt 保留首次达标时刻");
});

test("异常输入不炸：ratio 缺失按 0 处理", () => {
  const s = V.createState();
  V.tick(s, { ts: 0, ratio: undefined, threshold: THRESHOLD });
  assert.equal(s.qualifying, false);
  assert.equal(s.visibleMs, 0);
});

test("两段各 200ms 的可见时间不能凑成连续 300ms 曝光", () => {
  const s = V.createState();
  for (const [ts, ratio] of [[0, 0.6], [200, 0.1], [350, 0.6], [550, 0.1]]) {
    V.tick(s, { ts, ratio, threshold: THRESHOLD, transition: true });
  }
  assert.equal(s.visibleMs, 400);
  assert.equal(V.qualifies(s), false);
});

test("观察器在 300ms 时报告离开，短于固定采样间隔也能记为一次曝光", () => {
  const s = V.createState();
  V.tick(s, { ts: 0, ratio: 0.6, threshold: THRESHOLD, transition: true });
  V.tick(s, { ts: 300, ratio: 0.4, threshold: THRESHOLD, transition: true });
  assert.equal(s.visibleMs, 300);
  assert.equal(V.qualifies(s), true);
});
