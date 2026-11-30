import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { buildSnapshot } from "../../../../../src/core/index.js";
import { findChrome } from "../../../../../tools/chrome-path.mjs";
import { ROOT, setupE2E } from "../../../../../tools/e2e/harness.mjs";
import { exposure, kernelGoal, NOW, videos } from "../../../pilot-fixture.mjs";

import { runCases } from "../../../run-cases.mjs";

const search = {
  keyword: "Linux 内核入门",
  url: "https://search.bilibili.com/all?keyword=" + encodeURIComponent("Linux 内核入门"),
};
const kernelCard = {
  ...videos.kernel,
  page_context: "home",
  why: "从系统调用讲起，符合你的入门目标",
};
export const cases = [
  {
    id: "TASK-02-01",
    title: "UX-02 唯一匹配页的视频与搜索入口",
    path: "/case-a",
    items: [videos.kernel],
    recommendations: [kernelCard],
  },
  {
    id: "TASK-02-02",
    title: "UX-02 无候选页的搜索入口",
    path: "/case-b",
    items: [videos.game, videos.news],
    recommendations: [],
  },
];

function pageFor({ items, recommendations }) {
  const snapshot = buildSnapshot({
    items,
    exposures: items.map((item, index) => exposure(item, index)),
    actions: [],
    now: NOW,
    goal: kernelGoal,
  });
  const profile = {
    ...snapshot,
    recommendations,
    ai: { suggestions: [{ title: "可以搜索更多资料", search }] },
  };
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>推荐观察试测</title>
<p>请打开右下角的悬浮球。</p>
<script>
const profile = ${JSON.stringify(profile).replaceAll("<", "\\u003c")};
window.chrome.runtime = {
  sendMessage: async ({ type }) => {
    if (type === "profile") return { ok: true, data: profile };
    if (type === "status") return { ok: true, data: { data_mode: "synthetic", window: profile.window } };
    return { ok: false };
  },
};
</script><script src="/overlay.js"></script></html>`;
}

async function startPreview(selected) {
  const workspace = await setupE2E({ name: "task-02", defaultPort: 3796 });
  const overlay = readFileSync(ROOT + "/extension/content/overlay.js", "utf8");
  const server = createServer((req, res) => {
    if (req.url === "/overlay.js") {
      res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" });
      res.end(overlay);
      return;
    }
    const scenario = selected.find(({ path }) => path === req.url);
    res.writeHead(scenario ? 200 : 404, { "Content-Type": "text/html; charset=utf-8" });
    res.end(scenario ? pageFor(scenario) : "");
  });
  const listening = once(server, "listening");
  server.listen(workspace.port, "127.0.0.1");
  await listening;
  return { ...workspace, server };
}

export async function preview(selected) {
  const { base } = await startPreview(selected);
  console.log("本轮任务页（Ctrl+C 结束）");
  for (const { id, path } of selected) console.log(id + " " + base + path);
}

export async function run(selected) {
  const require = createRequire(ROOT + "/ignore/temp/e2e-deps/");
  let puppeteer;
  try {
    puppeteer = require("puppeteer-core");
  } catch (error) {
    if (error.code !== "MODULE_NOT_FOUND") throw error;
    throw new Error("缺少浏览器试测依赖 puppeteer-core，请按 docs/TESTING-QUICKSTART.md 准备。", { cause: error });
  }

  const { base, profile, server } = await startPreview(selected);
  let browser;
  try {
    browser = await puppeteer.launch({
      executablePath: findChrome(),
      headless: true,
      userDataDir: profile,
      args: ["--no-first-run", ...(process.env.E2E_NO_SANDBOX === "1" ? ["--no-sandbox"] : [])],
    });
    const [page] = await browser.pages();
    return await runCases(selected, async ({ id, path, recommendations, checkPage }) => {
      await page.goto(base + path, { waitUntil: "domcontentloaded" });
      await page.locator("#ai-watcher-host >>> [data-role=ball]").click();
      await page.locator("#ai-watcher-host >>> .aw-context").wait();
      const visible = await page.evaluate(() => {
        const root = document.getElementById("ai-watcher-host").shadowRoot;
        const links = (selector) => [...root.querySelectorAll(selector)]
          .filter((link) => link.getClientRects().length > 0)
          .map((link) => ({ text: link.innerText.trim(), url: link.href }));
        return {
          videos: [...root.querySelectorAll(".aw-rec a")]
            .filter((link) => link.getClientRects().length > 0)
            .map((link) => ({ title: link.title, text: link.innerText.trim(), url: link.href })),
          search: links("a[data-role=search-link]"),
          text: root.querySelector("[data-role=profilePane]").innerText,
        };
      });

      console.log("页面可见文字 " + id + "\n" + visible.text.trim());
      assert.deepEqual(visible.videos.map(({ title, url }) => ({ title, url })), recommendations.map(({ title, url }) => ({ title, url })));
      visible.videos.forEach(({ title, text }) => {
        const chars = [...title];
        assert.equal(text, chars.length > 26 ? chars.slice(0, 26).join("") + "…" : title);
      });
      assert.deepEqual(visible.search.map(({ url }) => url), [search.url]);
      assert.match(visible.search[0].text, /搜索/);
      await checkPage?.(page, visible);
    });
  } finally {
    try {
      await browser?.close();
    } finally {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  }
}
