// 隔离合成页：搜索先返回，事件资料稍后到达。
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { join } from "node:path";
import { ROOT, setupE2E } from "../../tools/e2e/harness.mjs";
import { findChrome } from "../../tools/chrome-path.mjs";

const puppeteer = createRequire(ROOT + "/ignore/temp/e2e-deps/")("puppeteer-core");
const ws = await setupE2E({ name: "drawers", defaultPort: 3794 });
const server = createServer((req, res) => res.end("<!doctype html><meta charset=utf-8><body>"));
let browser;
try {
  await new Promise((resolve, reject) => server.once("error", reject).listen(ws.port, "127.0.0.1", resolve));
  browser = await puppeteer.launch({ headless: true, executablePath: findChrome(), userDataDir: ws.profile });
  const page = await browser.newPage();
  await page.setViewport({ width: 354, height: 820 });
  await page.goto(ws.base + "/video/BVsynthetic/");
  await page.evaluate(() => {
    const root = document.body.appendChild(document.createElement("div"));
    root.id = "ai-watcher-host";
    const shadow = root.attachShadow({ mode: "open" });
    shadow.appendChild(document.createElement("div")).dataset.role = "perspectives-slot";
    window.q = selector => shadow.querySelector(selector);
    const references = Array.from({ length: 6 }, (_, i) => ({
      title: "合成资料" + i, snippet: "公开报道摘要。".repeat(20), site: "example.org", url: "https://example.org/" + i,
    }));
    window.record = { status: "running", run_id: "first", references, fallback: { title: "合成视频" } };
    window.chrome = { runtime: { sendMessage: async () => ({ ok: true, data: structuredClone(record) }) } };
  });
  await page.addScriptTag({ path: join(ws.extensionDir, "content/perspectives-panel.js") });
  await page.waitForFunction(() => q(".ps-references"));
  assert.ok(await page.evaluate(() => {
    const refs = q(".ps-references");
    record.context = [{ kind: "response", text: "合成回应", status: "reported", novelty: "new", evidence: [] }];
    return !refs.open && !q(".ps-reference").checkVisibility() && refs.querySelector("summary").textContent.includes("（6）");
  }));
  await page.waitForFunction(() => q('[data-key="context"]'));
  assert.ok(await page.evaluate(() => {
    const event = q(".ps-hero + [data-key=context]");
    if (!event?.open || !event.querySelector("blockquote").checkVisibility() || q(".ps-references").open) return false;
    event.querySelector("summary").click();
    q(".ps-references summary").focus();
    return true;
  }));
  await page.keyboard.press("Enter");
  await page.evaluate(() => { record.references.pop(); });
  await page.waitForFunction(() => q(".ps-references summary").textContent.includes("（5）"));
  assert.ok(await page.evaluate(() => !q("[data-key=context]").open && q(".ps-references").open
    && !q(".ps-references details") && q(".ps-reference").checkVisibility()
    && q(".ps-references").scrollWidth <= q(".ps-references").clientWidth + 1));
  await page.evaluate(() => history.pushState(null, "", "?p=2"));
  await page.waitForFunction(() => q("[data-key=context]")?.open && !q(".ps-references").open);
  console.log("事件置顶、摘要折叠、键盘展开、刷新和分 P 状态通过");
} finally {
  await browser?.close();
  server.close();
}
