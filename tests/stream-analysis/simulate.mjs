// 真实模拟"用户刷 B 站"：不登录、独立 profile，全程只读。
//   node tests/stream-analysis/simulate.mjs
// 会做：滚首页 → 悬停卡片 → 打开抽屉 → 切到「浏览分析」→ 进一个视频页 → 滚相关推荐 → 回首页。
// 同时把关键画面截图到 _artifacts/，并把服务端 profile 打印出来。

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { makeExtensionCopy } from "./ext-copy.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..");
const EXT = join(ROOT, "extension");
const OUT = join(ROOT, "ignore", "temp", "stream-analysis-artifacts");
const CHROME = process.env.CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = Number(process.env.CDP_PORT || 9334);
const SERVER = process.env.MINE_SERVER || "http://127.0.0.1:3790";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitJson(url, tries = 80) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
    } catch {
      /* 还没起来 */
    }
    await sleep(300);
  }
  throw new Error("CDP 端口没起来: " + url);
}

class Cdp {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve: ok, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(JSON.stringify(msg.error)));
        else ok(msg.result);
      }
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    this.ws.send(JSON.stringify(payload));
    return new Promise((ok, bad) => this.pending.set(id, { resolve: ok, reject: bad }));
  }
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  const profile = mkdtempSync(join(tmpdir(), "stream-analysis-sim-"));
  const chrome = spawn(
    CHROME,
    [
      "--remote-debugging-port=" + PORT,
      "--user-data-dir=" + profile,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-gpu",
      "--mute-audio",
      "--autoplay-policy=user-gesture-required",
      "--window-size=1440,960",
      "about:blank",
    ],
    { stdio: "ignore" },
  );

  let ws = null;
  let extCopy = null;
  const shots = [];
  try {
    const info = await waitJson("http://127.0.0.1:" + PORT + "/json/version");
    ws = new WebSocket(info.webSocketDebuggerUrl);
    await new Promise((ok, bad) => {
      ws.addEventListener("open", ok, { once: true });
      ws.addEventListener("error", bad, { once: true });
    });
    const cdp = new Cdp(ws);
    extCopy = makeExtensionCopy(EXT, new URL(SERVER).port);
    await cdp.send("Extensions.loadUnpacked", { path: extCopy.dir });

    const { targetId } = await cdp.send("Target.createTarget", { url: "https://www.bilibili.com/" });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    await cdp.send("Page.enable", {}, sessionId);
    await cdp.send("Runtime.enable", {}, sessionId);

    const evalJs = async (expression) => {
      const r = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true }, sessionId).catch(() => null);
      return r?.result?.value ?? null;
    };
    const shot = async (name) => {
      const r = await cdp.send("Page.captureScreenshot", { format: "png" }, sessionId).catch(() => null);
      if (!r?.data) return;
      const file = join(OUT, name + ".png");
      writeFileSync(file, Buffer.from(r.data, "base64"));
      shots.push(file);
    };

    // 等扩展注入
    for (let i = 0; i < 25; i += 1) {
      await sleep(1000);
      if (await evalJs("!!document.getElementById('ai-watcher-host')")) break;
    }

    // ---- 第 1 段：刷首页（滚动 + 悬停），制造曝光与"注视" ----
    const hoverCard = async (idx) => {
      await evalJs(`(() => {
        const cards = [...document.querySelectorAll('.bili-video-card')].filter(c => c.querySelector('a[href*="/video/"]'));
        const el = cards[${idx} % Math.max(1, cards.length)];
        if (!el) return null;
        el.scrollIntoView({ block: 'center' });
        const r = el.getBoundingClientRect();
        for (const t of ['mouseover','mousemove']) {
          el.dispatchEvent(new MouseEvent(t, { bubbles: true, clientX: r.left + 30, clientY: r.top + 30 }));
        }
        return el.querySelector('a[href*="/video/"]')?.href ?? null;
      })()`);
    };

    let videoUrl = null;
    for (let round = 0; round < 4; round += 1) {
      await evalJs("window.scrollBy(0, 1100)");
      await sleep(700);
      const url = await hoverCard(round * 3 + 1);
      if (!url && round === 0) videoUrl = await hoverCard(0);
      else if (url) videoUrl = url;
      await sleep(2600);
    }
    await shot("01-home");

    // ---- 第 2 段：打开抽屉，查看推荐概览和浏览分析 ----
    await evalJs(`(() => { const r = document.getElementById('ai-watcher-host').shadowRoot; r.querySelector('[data-role="ball"]').click(); return true; })()`);
    await sleep(1500);
    await shot("02-drawer-profile");

    await evalJs(`(() => {
      const r = document.getElementById('ai-watcher-host').shadowRoot;
      const tabs = r.querySelector('[data-role="observationTabs"]');
      const b = tabs && [...tabs.children].find(x => x.dataset.tab === 'analysis');
      if (b) b.click();
      return !!b;
    })()`);
    await sleep(2500);
    await shot("03-drawer-mine");
    const panelText = await evalJs(`(() => {
      const r = document.getElementById('ai-watcher-host').shadowRoot;
      const b = r.querySelector('[data-role="analysisPane"]');
      return b ? b.textContent.replace(/\\s+/g, ' ').slice(0, 1200) : null;
    })()`);

    // ---- 第 3 段：点进一个视频（同标签页 navigate），看相关推荐 ----
    if (!videoUrl) videoUrl = await evalJs(`(() => document.querySelector('.bili-video-card a[href*="/video/"]')?.href ?? null)()`);
    if (videoUrl) {
      await cdp.send("Page.navigate", { url: videoUrl }, sessionId);
      await sleep(6000);
      // 等扩展重新注入
      for (let i = 0; i < 15; i += 1) {
        await sleep(1000);
        if (await evalJs("!!document.getElementById('ai-watcher-host')")) break;
      }
      // 滚右侧相关推荐，并悬停几条
      for (let i = 0; i < 3; i += 1) {
        await evalJs(`(() => {
          const list = document.querySelector('.video-page-card-small, .related-list, .recommend-list');
          const cards = [...document.querySelectorAll('.video-page-card-small')];
          const el = cards[${i}];
          if (el) { el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect();
            for (const t of ['mouseover','mousemove']) el.dispatchEvent(new MouseEvent(t, { bubbles: true, clientX: r.left + 20, clientY: r.top + 20 })); }
          return cards.length;
        })()`);
        await sleep(2200);
      }
      await shot("04-video-page");
      // 打开抽屉看分析（视频页）
      await evalJs(`(() => { const r = document.getElementById('ai-watcher-host').shadowRoot; r.querySelector('[data-role="ball"]')?.click(); return true; })()`);
      await sleep(1200);
      await evalJs(`(() => { const r = document.getElementById('ai-watcher-host').shadowRoot; const b = r.querySelector('[data-role="observationTabs"] [data-tab="analysis"]'); if (b) b.click(); return !!b; })()`);
      await sleep(2500);
      await shot("05-video-page-mine");
    }

    // ---- 第 4 段：回首页再刷一会（让主上下文恢复） ----
    await cdp.send("Page.navigate", { url: "https://www.bilibili.com/" }, sessionId);
    await sleep(5000);
    for (let i = 0; i < 3; i += 1) {
      await evalJs("window.scrollBy(0, 900)");
      await sleep(600);
      await hoverCard(i + 2);
      await sleep(2000);
    }
    await shot("06-home-again");

    // ---- 第 5 段：验证「暂停采集」真的停得下来（组员审查 P1-1） ----
    const postJson = async (path, body) => {
      const r = await fetch(SERVER + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      return r.status;
    };
    const pauseChecks = {};
    {
      const beforePause = (await (await fetch(SERVER + "/api/mine/status")).json()).counts;
      await postJson("/api/pause", { paused: true });
      await sleep(1200);
      for (let i = 0; i < 3; i += 1) {
        await evalJs("window.scrollBy(0, 800)");
        await sleep(900);
        await hoverCard(i + 5);
        await sleep(1500);
      }
      await sleep(3000);
      const afterPause = (await (await fetch(SERVER + "/api/mine/status")).json()).counts;
      pauseChecks.paused_events_delta = afterPause.events - beforePause.events;
      pauseChecks.paused_items_delta = afterPause.items - beforePause.items;

      await postJson("/api/pause", { paused: false });
      await sleep(1500);
      for (let i = 0; i < 2; i += 1) {
        await evalJs("window.scrollBy(0, 900)");
        await sleep(900);
        await hoverCard(i + 7);
        await sleep(1800);
      }
      await sleep(2500);
      const afterResume = (await (await fetch(SERVER + "/api/mine/status")).json()).counts;
      pauseChecks.resumed_events_delta = afterResume.events - afterPause.events;
    }

    // 先抓一份"清空前"的服务端状态，用于最终报告（清空会把库清掉）
    const snapshotBeforeReset = {
      mineStatus: await (await fetch(SERVER + "/api/mine/status")).json(),
      mineProfile: await (await fetch(SERVER + "/api/mine/profile")).json(),
      hisStatus: await (await fetch(SERVER + "/api/status")).json(),
      hisProfile: await (await fetch(SERVER + "/api/profile?days=7")).json(),
    };

    // ---- 第 6 段：验证「清空数据」会把分析库一起清掉（组员审查 P1-1） ----
    const resetChecks = {};
    {
      const before = (await (await fetch(SERVER + "/api/mine/status")).json()).counts;
      await postJson("/api/reset", { confirm: true });
      await sleep(1200);
      const after = (await (await fetch(SERVER + "/api/mine/status")).json()).counts;
      resetChecks.before = before;
      resetChecks.after = after;
    }

    // ---- 服务端视角 ----
    const mineStatus = snapshotBeforeReset.mineStatus;
    const mineProfile = snapshotBeforeReset.mineProfile;
    const hisStatus = snapshotBeforeReset.hisStatus;
    const hisProfile = snapshotBeforeReset.hisProfile;

    const report = {
      pauseChecks,
      resetChecks,
      screenshots: shots.map((s) => s.replace(ROOT + "\\", "")),
      panelText,
      mine: {
        counts: mineStatus.counts,
        enrich: mineStatus.enrich,
        ai: mineStatus.ai,
        main_context: mineProfile.diagnostics?.platform?.main_context,
        ctx_counts: mineProfile.diagnostics?.platform?.ctx_counts,
        samples: mineProfile.samples,
        conclusion: mineProfile.conclusion?.lines ?? [],
        events: (mineProfile.events ?? []).map((e) => e.id + ":" + e.state),
        display: {
          you: (mineProfile.display?.you ?? []).map((r) => r.text),
          it: (mineProfile.display?.it ?? []).map((r) => r.text),
        },
        notes: (mineProfile.notes ?? []).map((n) => n.key),
      },
      his: {
        ok: hisStatus.ok,
        data_mode: hisStatus.data_mode,
        counts: hisStatus.counts,
        window: { exposures: hisProfile.window?.exposure_count, items: hisProfile.window?.unique_items },
        exposure_available: hisProfile.exposure?.available,
        alerts: (hisProfile.alerts ?? []).length,
      },
    };
    console.log(JSON.stringify(report, null, 2));
  } finally {
    try {
      ws?.close();
    } catch {
      /* 忽略 */
    }
    chrome.kill();
    await sleep(800);
    try {
      extCopy?.cleanup();
    } catch {
      /* 忽略 */
    }
    try {
      rmSync(profile, { recursive: true, force: true });
    } catch {
      /* Chrome 占着文件 */
    }
  }
}

main().catch((e) => {
  console.error("模拟失败:", e && e.stack ? e.stack : e);
  process.exitCode = 1;
});
