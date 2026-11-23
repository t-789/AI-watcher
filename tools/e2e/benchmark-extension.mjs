// 固定的本地推荐页上交替测量，有扩展的一侧装载真实 MV3 测试副本。
import assert from "node:assert/strict";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { findChrome } from "../chrome-path.mjs";
import { ROOT, setupE2E, startTestServer } from "./harness.mjs";

const require = createRequire(ROOT + "/ignore/temp/e2e-deps/");
const puppeteer = require("puppeteer-core");
const pairs = 5;
const env = await setupE2E({ name: "benchmark-extension", defaultPort: 3798 });
const offlineEnv = { ...process.env, DEEPSEEK_API_KEY: "", BOCHA_API_KEY: "", SEARCH_PROVIDER: "none", PERSPECTIVES_ENABLED: "0" };
const fixture = createServer((req, res) => {
  res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
  res.end(`<!doctype html><title>合成推荐页</title>
    <style>main{display:grid;grid-template-columns:repeat(4,1fr)} article{height:150px}</style><main></main>
    <script>
      let next = 1;
      window.appendCards = (count) => {
        for (let i = 0; i < count; i++) {
          const id = 'BV' + String(next).padStart(10, '0');
          document.querySelector('main').insertAdjacentHTML('beforeend',
            '<article class="bili-video-card"><h3 class="bili-video-card__info--tit">' +
            '<a href="https://www.bilibili.com/video/' + id + '/">合成推荐视频 ' + next++ + '</a></h3></article>');
        }
      };
      window.appendCards(40);
    </script>`);
});

let browser;
let server;
try {
  server = await startTestServer({ port: env.port, dataDir: env.dataDir, env: offlineEnv });
  fixture.listen(0, "127.0.0.1");
  await once(fixture, "listening");
  const address = `http://benchmark.bilibili.com:${fixture.address().port}/`;
  browser = await puppeteer.launch({ executablePath: findChrome(), headless: "new", userDataDir: env.profile,
    enableExtensions: true, env: offlineEnv, defaultViewport: { width: 1440, height: 900 },
    args: ["--enable-unsafe-extension-debugging", "--no-first-run", "--disable-background-networking",
      "--no-proxy-server", "--host-resolver-rules=MAP benchmark.bilibili.com 127.0.0.1"] });
  const extensions = await browser.target().createCDPSession();
  const results = [];
  for (let i = 0; i < pairs; i++) {
    const enabledFirst = i % 2 === 1;
    const first = await measure(browser, extensions, env.extensionDir, address, enabledFirst);
    const second = await measure(browser, extensions, env.extensionDir, address, !enabledFirst);
    const [on, off] = enabledFirst ? [first, second] : [second, first];
    results.push({ on, off, delta: { main_thread_ms: on.main_thread_ms - off.main_thread_ms, live_js_heap_bytes: on.live_js_heap_bytes - off.live_js_heap_bytes } });
    console.log(`完成第 ${i + 1}/${pairs} 组对照`);
  }
  const status = await (await fetch(env.base + "/api/status")).json();
  assert.ok(status.counts?.exposures > 40, "滚动新增的卡片应由扩展实际采集并入库");
  const report = { browser: await browser.version(), platform: process.platform, arch: process.arch,
    origin: "synthetic", time_domain: "threadTicks", pairs, steps_per_run: 10, final_cards: 120,
    captured_exposures: status.counts.exposures, results,
    added_main_thread_ms: summarize(results.map(({ delta }) => delta.main_thread_ms)),
    added_live_js_heap_bytes: summarize(results.map(({ delta }) => delta.live_js_heap_bytes)),
  };
  const path = join(env.runDir, "extension-benchmark.json");
  writeFileSync(path, JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify({ report: path, ...report, results: undefined }, null, 2));
} finally {
  try { await browser?.close(); } finally {
    if (fixture.listening) await new Promise((resolve) => fixture.close(resolve));
    server?.kill("SIGTERM");
  }
}

async function measure(browser, extensions, extensionDir, address, enabled) {
  const extension = enabled ? await extensions.send("Extensions.loadUnpacked", { path: extensionDir }) : null;
  const page = await browser.newPage();
  try {
    await page.goto(address, { waitUntil: "load" });
    if (enabled) await page.waitForSelector("#ai-watcher-host");
    else assert.equal(await page.$("#ai-watcher-host"), null);
    const cdp = await page.createCDPSession();
    await cdp.send("HeapProfiler.collectGarbage");
    await cdp.send("Performance.enable", { timeDomain: "threadTicks" });
    const before = await mainThreadMs(cdp);
    const wallStarted = performance.now();
    const cards = await page.evaluate(async () => {
      for (let i = 0; i < 10; i++) {
        await new Promise((resolve) => setTimeout(resolve, 350));
        window.appendCards(8);
        window.scrollTo(0, document.body.scrollHeight);
      }
      await new Promise((resolve) => setTimeout(resolve, 1400));
      return document.querySelectorAll("article").length;
    });
    assert.equal(cards, 120);
    const main_thread_ms = await mainThreadMs(cdp) - before;
    const wall_ms = performance.now() - wallStarted;
    await cdp.send("HeapProfiler.collectGarbage");
    const { usedSize: live_js_heap_bytes } = await cdp.send("Runtime.getHeapUsage");
    return { main_thread_ms, wall_ms, live_js_heap_bytes };
  } finally {
    try { await page.close(); } finally {
      if (extension) await extensions.send("Extensions.uninstall", { id: extension.id });
    }
  }
}

async function mainThreadMs(cdp) {
  const { metrics } = await cdp.send("Performance.getMetrics");
  const task = metrics.find(({ name }) => name === "TaskDuration");
  assert.ok(task, "Chrome 未提供 TaskDuration");
  return task.value * 1000;
}

function summarize(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return { median: sorted[Math.floor(sorted.length / 2)], min: sorted[0], max: sorted.at(-1) };
}
