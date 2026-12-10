import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { ROOT, setupE2E } from "./harness.mjs";
import { findChrome } from "../chrome-path.mjs";
import { createExpress } from "../../src/server/stream-analysis/express.js";
import { expressionFixture } from "../../tests/stream-analysis/newlogic-scenarios.mjs";

const require = createRequire(ROOT + "/ignore/temp/e2e-deps/");
let puppeteer;
try {
  puppeteer = require("puppeteer-core");
} catch (error) {
  if (error.code !== "MODULE_NOT_FOUND") throw error;
  console.error("缺少浏览器试测依赖 puppeteer-core");
  process.exit(2);
}
const workspace = await setupE2E({ name: "browse-analysis", defaultPort: 3797 });
const source = readFileSync(workspace.extensionDir + "/content/stream-analysis-panel.js", "utf8");
const { sheet, good } = expressionFixture();
const expressions = new Map([
  ["/available", await createExpress({ ai: { mode: "live", rawChat: async () => good } }).express(sheet)],
  ["/no-claims", await createExpress().express({ claims: [] })],
  ["/no-key", await createExpress({ ai: { mode: "degraded", rawChat: async () => assert.fail() } }).express(sheet)],
]);
const server = createServer((req, res) => {
  const expression = expressions.get(req.url);
  if (req.url === "/stream-analysis-panel.js") {
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
    res.end(source);
  } else if (expression) {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(`<!doctype html><meta charset="UTF-8"><div id="ai-watcher-host"></div>
      <script>
      const target = document.createElement('div');
      const root = document.getElementById('ai-watcher-host').attachShadow({ mode: 'open' });
      root.appendChild(target);
      window.chrome.runtime = { sendMessage(_, reply) { reply(${JSON.stringify({ ok: true, data: { expression } }).replaceAll("<", "\\u003c")}); } };
      </script><script src="/stream-analysis-panel.js"></script>
      <script>window.__aiWatcherStreamAnalysis.render(target);</script>`);
  } else {
    res.writeHead(404).end();
  }
});
let browser;
try {
  const listening = once(server, "listening");
  server.listen(workspace.port, "127.0.0.1");
  await listening;
  browser = await puppeteer.launch({ executablePath: findChrome(), headless: true, userDataDir: workspace.profile,
    args: ["--no-first-run", ...(process.env.E2E_NO_SANDBOX === "1" ? ["--no-sandbox"] : [])] });
  const [page] = await browser.pages();
  for (const [path, title] of [["/available", good.readout[0]], ["/no-claims", "没有能立住的结论"], ["/no-key", "需要连接模型"]]) {
    await page.goto(workspace.base + path, { waitUntil: "domcontentloaded" });
    const [readout, evidence] = await page.evaluate(() => {
      const root = document.getElementById("ai-watcher-host").shadowRoot;
      return ["speech", "evidence"].map((block) => root.querySelector('[data-block="' + block + '"]').innerText);
    });
    assert.ok(readout.includes(title), readout);
    for (const fact of good.evidence) assert.equal(evidence.includes(fact.text), path === "/available");
  }
  console.log("浏览分析合成页通过，解读、事实依据与两种状态可回查");
} finally {
  await browser?.close();
  if (server.listening) await new Promise((resolve) => server.close(resolve));
}
