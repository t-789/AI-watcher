// 真机自检（手动运行，不进单测套件）：
//   node tests/stream-analysis/browser-check.mjs
// 用独立未登录 profile 启动 Chrome，通过 CDP 的 Extensions.loadUnpacked 装载扩展，
// 打开 B 站首页，检查：悬浮球存在 → 「推荐观察」里可打开「浏览分析」→ 分析页能取到 profile。
// 全程不登录、不点击任何平台按钮，跑完关掉临时 Chrome。

import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { makeExtensionCopy } from "./ext-copy.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..");
const EXT = join(ROOT, "extension");
const CHROME = process.env.CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";
const PORT = Number(process.env.CDP_PORT || 9333);
const SERVER = process.env.MINE_SERVER || "http://127.0.0.1:3790";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitPort(url, tries = 60) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
    } catch {
      /* 还没起来 */
    }
    await sleep(300);
  }
  throw new Error("CDP 端口没起来");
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
  const profile = mkdtempSync(join(tmpdir(), "stream-analysis-cdp-"));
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
      "--window-size=1400,900",
      "about:blank",
    ],
    { stdio: "ignore", detached: false },
  );

  let ws = null;
  let extCopy = null;
  try {
    const info = await waitPort("http://127.0.0.1:" + PORT + "/json/version");
    ws = new WebSocket(info.webSocketDebuggerUrl);
    await new Promise((ok, bad) => {
      ws.addEventListener("open", ok, { once: true });
      ws.addEventListener("error", bad, { once: true });
    });
    const cdp = new Cdp(ws);

    // 1) 装扩展（Chrome 126+ 的 CDP 命令；失败就明确报出来）
    try {
      extCopy = makeExtensionCopy(EXT, new URL(SERVER).port);
      const loaded = await cdp.send("Extensions.loadUnpacked", { path: extCopy.dir });
      console.log("loadUnpacked ok:", JSON.stringify(loaded));
    } catch (e) {
      console.log("loadUnpacked 失败（需要 Chrome 126+ 且开启开发者模式）：", e.message);
      throw e;
    }

    // 2) 打开 B 站首页
    const { targetId } = await cdp.send("Target.createTarget", { url: "https://www.bilibili.com/" });
    const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
    await cdp.send("Page.enable", {}, sessionId).catch(() => {});
    await cdp.send("Runtime.enable", {}, sessionId).catch(() => {});

    // 3) 等页面 + 扩展注入 + 采集几拍
    for (let i = 0; i < 20; i += 1) {
      await sleep(1000);
      const r = await cdp
        .send(
          "Runtime.evaluate",
          { expression: "!!document.getElementById('ai-watcher-host')", returnByValue: true },
          sessionId,
        )
        .catch(() => null);
      if (r?.result?.value === true) break;
    }

    // 4) 滚动若干次制造曝光（SOAK=1 时多滚几轮，看更真实的画像）
    const steps = Number(process.env.SCROLL_STEPS || (process.env.SOAK ? 8 : 1));
    for (let s = 0; s < steps; s += 1) {
      await cdp
        .send("Runtime.evaluate", { expression: `window.scrollBy(0, 900)`, returnByValue: true }, sessionId)
        .catch(() => {});
      // 模拟"鼠标在页面上动"（不点任何平台按钮）：让注视判定走 hover 分支
      await cdp
        .send(
          "Runtime.evaluate",
          {
            expression: `(() => {
              const cards = document.querySelectorAll('.bili-video-card');
              const el = cards[(cards.length * (${s} + 1) / ${steps} | 0) % Math.max(1, cards.length)];
              if (!el) return null;
              const r = el.getBoundingClientRect();
              for (const type of ['mouseover','mousemove']) {
                el.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: r.left + 20, clientY: r.top + 20 }));
              }
              return r.top;
            })()`,
            returnByValue: true,
          },
          sessionId,
        )
        .catch(() => {});
      await sleep(2500);
    }
    await sleep(6000);

    // 5) 检查抽屉结构
    const probe = await cdp.send(
      "Runtime.evaluate",
      {
        expression: `(() => {
          const host = document.getElementById('ai-watcher-host');
          if (!host || !host.shadowRoot) return { host: false };
          const root = host.shadowRoot;
          const tabs = root.querySelector('[data-role="observationTabs"]');
          const analysisPane = root.querySelector('[data-role="analysisPane"]');
          const captions = root.querySelector('[data-role="caption"]');
          return {
            host: true,
            hasTabs: !!tabs,
            tabsHidden: tabs ? tabs.hidden : null,
            tabLabels: tabs ? [...tabs.children].map((b) => b.textContent) : [],
            hasMineBody: !!analysisPane,
            caption: captions ? captions.textContent : null,
            analysisApi: !!globalThis.__aiWatcherStreamAnalysis,
            collector: globalThis.__aiWatcherStreamAnalysis?.collector?.getState?.() ?? null,
          };
        })()`,
        returnByValue: true,
      },
      sessionId,
    );

    console.log("页面探针:", JSON.stringify(probe.result.value, null, 2));

    // 6) 打开抽屉并切到「浏览分析」
    await cdp
      .send(
        "Runtime.evaluate",
        {
          expression: `(() => {
            const root = document.getElementById('ai-watcher-host').shadowRoot;
            const ball = root.querySelector('[data-role="ball"]');
            ball.click();
            return true;
          })()`,
          returnByValue: true,
        },
        sessionId,
      )
      .catch((e) => console.log("点球失败", e.message));
    await sleep(1200);
    await cdp
      .send(
        "Runtime.evaluate",
        {
          expression: `(() => {
            const root = document.getElementById('ai-watcher-host').shadowRoot;
            const tabs = root.querySelector('[data-role="observationTabs"]');
            const mineBtn = tabs && [...tabs.children].find(b => b.dataset.tab === 'analysis');
            if (mineBtn) mineBtn.click();
            return !!mineBtn;
          })()`,
          returnByValue: true,
        },
        sessionId,
      )
      .catch((e) => console.log("切页签失败", e.message));
    await sleep(2500);

    const mineView = await cdp.send(
      "Runtime.evaluate",
      {
        expression: `(() => {
          const root = document.getElementById('ai-watcher-host').shadowRoot;
          const analysisPane = root.querySelector('[data-role="analysisPane"]');
          const profilePane = root.querySelector('[data-role="profilePane"]');
          return {
            mineHidden: analysisPane ? analysisPane.hidden : null,
            hisHidden: profilePane ? profilePane.hidden : null,
            mineText: analysisPane ? analysisPane.textContent.slice(0, 600) : null,
            sections: analysisPane ? [...analysisPane.querySelectorAll('section h2')].map(h => h.textContent) : [],
          };
        })()`,
        returnByValue: true,
      },
      sessionId,
    );
    console.log("分析页内容:", JSON.stringify(mineView.result.value, null, 2));

    // 7) 服务端到底收到了什么
    const status = await (await fetch(SERVER + "/api/mine/status")).json();
    console.log("服务端推荐流分析 计数:", JSON.stringify(status.counts), "run:", status.run_id);
    const prof = await (await fetch(SERVER + "/api/mine/profile")).json();
    console.log(
      "服务端 profile: 曝光=",
      prof.samples.impressions,
      "注视=",
      prof.samples.gazed,
      "事件=",
      (prof.events ?? []).length,
    );
    console.log("主结论:", (prof.conclusion?.lines ?? []).join(""));
    console.log("事件:", (prof.events ?? []).map((e) => e.id + ":" + e.state).join(",") || "(无)");
    console.log("数据区:", (prof.display?.you ?? []).length + " / " + (prof.display?.it ?? []).length);

    // 断言：面板必须出现「主要结论」与「依据」，且结论非空
    const labels = mineView.result.value?.sections ?? [];
    if (!labels.includes("主要结论")) throw new Error("面板没有「主要结论」区块");
    if (!labels.includes("依据")) throw new Error("面板没有「依据」区块");
    if (!Array.isArray(prof.conclusion?.lines) || prof.conclusion.lines.length === 0) {
      throw new Error("主结论为空");
    }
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
      /* Chrome 可能还占着文件 */
    }
  }
}

main().catch((e) => {
  console.error("自检失败:", e && e.stack ? e.stack : e);
  process.exitCode = 1;
});
