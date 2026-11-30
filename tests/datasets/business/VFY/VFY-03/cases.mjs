import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setImmediate } from "node:timers/promises";
import vm from "node:vm";
import { createStore } from "../../../../../src/server/store.js";
import { createVerifier } from "../../../../../src/server/verifier.js";
import { caseOf, regression } from "../../../reuse.mjs";

const source = () => readFileSync(new URL("../../../../../extension/content/verify-panel.js", import.meta.url), "utf8");
const storageKey = "aiwatcher_verify_popups";
const start = Date.parse("2026-11-20T12:00:00");
const MIN = 60_000;

function node() {
  const children = [];
  return { dataset: {}, children, firstChild: null,
    append(...next) { children.push(...next); }, appendChild(next) { children.push(next); return next; },
    setAttribute() {}, addEventListener() {},
  };
}

function session() {
  let now = start;
  const storage = new Map();
  const tabs = [];
  function open(id, changes = {}) {
    let interval;
    const opened = [];
    const pane = node();
    const shadow = { querySelector: () => pane, appendChild() {} };
    const location = new URL("https://www.bilibili.com/video/" + id);
    const clock = class extends Date {
      constructor(...args) { super(...(args.length ? args : [now])); }
      static now() { return now; }
    };
    const state = {
      assessment: "strong_contradict", assessment_version: 1, assessment_label: "错误",
      auto_open_eligible: true, claim: { kind: "number", text: "合成测试断言" }, ...changes,
    };
    vm.runInNewContext(source(), {
      document: { getElementById: () => ({ shadowRoot: shadow }), createElement: node, createTextNode: (text) => text },
      Date: clock, location, URL, URLSearchParams,
      setInterval(callback) { interval = callback; },
      __aiWatcherDrawer: {
        mountVerify() {}, setVerifyCount() {}, isVerifyVisible: () => false, openVerify() { opened.push(id); },
      },
      chrome: {
        runtime: { sendMessage: async () => ({ ok: true, data: { gate: { status: "eligible" }, status: "done",
          popup: 0, verifications: [state] } }) },
        storage: { local: {
          async get(key) { return storage.has(key) ? { [key]: structuredClone(storage.get(key)) } : {}; },
          async set(value) { for (const [key, entry] of Object.entries(value)) storage.set(key, structuredClone(entry)); },
        } },
      },
    }, { filename: "verify-panel.js" });
    assert.equal(typeof interval, "function");
    tabs.push(opened);
    return interval;
  }

  return {
    storage, open,
    async tick(...intervals) {
      for (const interval of intervals) interval();
      await setImmediate();
    },
    advance(ms) { now += ms; },
    opened() { return tabs.flat(); },
  };
}

async function visit(s, id, changes) {
  const interval = s.open(id, changes);
  await s.tick(interval);
  s.advance(MIN);
  await s.tick(interval);
}

export const cases = [
  regression("VFY-03-01", "BND-05 单份反驳无自动展开，两份独立反驳可展开", "tests/core/fact-verification.test.js",
    "单一一手反驳显示错误，无提醒；检索失败、参考链接与无来源保留各自原因"),
  regression("VFY-03-02", "BND-05 手动越门控结果不能自动展开", "tests/server/gate-override.test.js",
    "手动越过门控：跑出结论、结论与轮次都打 gate_override、永不进自动弹窗",
    "POST /api/verify：只有手动触发才接受 override_gate；自动轮次一律忽略"),
  caseOf("VFY-03-03", "BND-05 同日第三次可展开，第四次受限，次日恢复但保留同视频去重", async () => {
    const s = session();
    await visit(s, "BVpopup01");
    await visit(s, "BVpopup02");
    await visit(s, "BVpopup03", { assessment: "conflicting", assessment_label: "来源矛盾" });
    await visit(s, "BVpopup04");
    assert.deepEqual(s.opened(), ["BVpopup01", "BVpopup02", "BVpopup03"]);
    assert.equal(s.storage.get(storageKey).count, 3);
    s.advance(24 * 60 * MIN);
    await visit(s, "BVpopup01");
    await visit(s, "BVpopup05");
    assert.deepEqual(s.opened(), ["BVpopup01", "BVpopup02", "BVpopup03", "BVpopup05"]);
    assert.equal(s.storage.get(storageKey).count, 1);
  }),
  caseOf("VFY-03-04", "BND-05 同一扩展存储的两标签并发读取同视频只展开一次", async () => {
    const s = session();
    const a = s.open("BVpopup01");
    const b = s.open("BVpopup01");
    await s.tick(a, b);
    s.advance(MIN);
    await s.tick(a, b);
    assert.deepEqual(s.opened(), ["BVpopup01"]);
  }),
  caseOf("VFY-03-05", "BND-05 静音、用户判错与旧策略继续限制弹出", async () => {
    const s = session();
    s.storage.set("aiwatcher_verify_muted_kinds", ["number"]);
    await visit(s, "BVpopup01");
    s.storage.delete("aiwatcher_verify_muted_kinds");
    await visit(s, "BVpopup02", { user_disputed: true });
    await visit(s, "BVpopup03", { needs_reverification: true });
    await visit(s, "BVpopup04", { gate_override: true });
    await visit(s, "BVpopup05");
    assert.deepEqual(s.opened(), ["BVpopup05"]);
  }),
];

cases.push(regression("VFY-03-06", "BND-05 两份独立反驳允许提醒，单份反驳保持安静", "tests/server/verify-flow.test.js",
  "严：来源里只有 1 个反驳 → undetermined，不弹窗；2 个独立有效反驳（含档位 2）→ contradicted 并弹窗"));

cases.push(caseOf("VFY-03-07", "BND-05 当天已有两次提醒时，两个不同标签仅剩一个名额", async () => {
  const s = session();
  await visit(s, "BVpopup01");
  await visit(s, "BVpopup02");
  const a = s.open("BVpopup03");
  const b = s.open("BVpopup04", { assessment: "conflicting", assessment_label: "来源矛盾" });
  await s.tick(a, b);
  s.advance(MIN);
  await s.tick(a, b);
  assert.equal(s.opened().length, 3, "当天实际展开 " + JSON.stringify(s.opened()));
  assert.equal(s.storage.get(storageKey).count, 3);
}));

for (const [id, duration, threshold] of [["VFY-03-08", 100, 30], ["VFY-03-09", 300, 60], ["VFY-03-10", 1000, 180]]) {
  cases.push(caseOf(id, "BND-05 自动首轮在 " + duration + " 秒视频的 " + threshold + " 已播放秒门槛前后", async () => {
    const store = createStore({ file: ":memory:" });
    const received = [];
    const verifier = createVerifier({ store, now: () => start, ai: {
      async extractClaims(input) { received.push(input.title); return { claims: [], degraded: false }; },
    } });
    try {
      for (const offset of [-1, 0, 1]) {
        const contentId = "watch-boundary-" + offset;
        const title = "青岩运维记录 " + offset;
        store.upsertItem({ content_id: contentId, title, origin: "synthetic", topics: [{ t: "tech", w: 1 }],
          value_notes: { content_type: "资讯" }, annotation: { status: "ai" } });
        store.setCoverage({ content_id: contentId, intervals: [[10, 10 + threshold + offset]], duration_s: duration });
        const before = received.length;
        const result = await verifier.start(contentId, { trigger: "auto" });
        if (offset < 0) {
          assert.deepEqual(result, { status: "waiting", reason: "need_watch" });
          assert.equal(received.length, before);
          assert.equal(verifier.isRunning(contentId), false);
        } else {
          assert.equal(result.status, "running");
          // 等待同一轮完成，再核对抽取入口和最终状态。
          await verifier.run(contentId, { trigger: "auto" });
          assert.deepEqual(received.slice(before), [title]);
          assert.equal(verifier.peek(contentId).status, "no_claims");
        }
      }
    } finally {
      store.close();
    }
  }));
}

cases.push(regression("VFY-03-11", "BND-05 证据门槛的单份反驳、同源重复与两份独立反驳对照",
  "tests/core/fact-verification.test.js", "同稿转载与独立实测按原件计票：contradict"));

async function withAutoRound(check) {
  const store = createStore({ file: ":memory:" });
  let now = start;
  const received = [];
  const contentId = "verify-overlap-and-cooldown";
  const verifier = createVerifier({ store, now: () => now, ai: {
    async extractClaims(input) { received.push(input); return { claims: [], degraded: false }; },
  } });
  try {
    store.upsertItem({ content_id: contentId, title: "青岩设备运维记录", origin: "synthetic", topics: [{ t: "tech", w: 1 }],
      value_notes: { content_type: "资讯" }, annotation: { status: "ai" } });
    await check({ received,
      cover(intervals) { store.setCoverage({ content_id: contentId, intervals, duration_s: 600 }); },
      subtitle(t, text) { store.upsertSegments(contentId, [{ t, text }], { origin: "synthetic" }); },
      advance(ms) { now += ms; },
      async tryRound() {
        const result = await verifier.start(contentId, { trigger: "auto" });
        if (result.status === "running") await verifier.run(contentId, { trigger: "auto" });
        return result;
      },
    });
  } finally {
    store.close();
  }
}

cases.push(caseOf("VFY-03-12", "BND-05 拖动进度和重播不凑观看时长，区间并集满门槛才送核", async () => {
  await withAutoRound(async ({ cover, tryRound, received }) => {
    // 已播放 110 秒。即便进度已经到 560 秒，重叠的 30 秒也只能算一次。
    cover([[540, 560], [30, 90], [0, 60]]);
    assert.deepEqual(await tryRound(), { status: "waiting", reason: "need_watch" });
    assert.equal(received.length, 0);

    cover([[540, 570], [30, 90], [0, 60]]);
    assert.equal((await tryRound()).status, "running");
    assert.equal(received.length, 1);
  });
}));

cases.push(caseOf("VFY-03-13", "BND-05 冷却和新增字幕同时到临界点，旧字幕不凑满 120 字", async () => {
  await withAutoRound(async ({ cover, subtitle, advance, tryRound, received }) => {
    cover([[0, 200]]);
    subtitle(10, "首轮运维记录核对结束".repeat(14));
    assert.equal((await tryRound()).status, "running");
    assert.equal(received.length, 1);

    subtitle(100, "新增负载记录与测试结果".repeat(12).slice(0, 119));
    advance(59_999);
    assert.deepEqual(await tryRound(), { status: "waiting", reason: "cooldown" });
    advance(1);
    assert.deepEqual(await tryRound(), { status: "waiting", reason: "need_new_text" });
    assert.equal(received.length, 1);

    subtitle(110, "完");
    assert.equal((await tryRound()).status, "running");
    assert.equal(received.length, 2);
    const fresh = received[1].segments.filter(({ is_new }) => is_new);
    assert.deepEqual(fresh.map(({ t, text }) => [t, text.length]), [[100, 119], [110, 1]]);
  });
}));
