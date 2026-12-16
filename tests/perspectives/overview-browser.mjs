// 事件综述与专业解读的常显验收，隔离页面不使用真实服务或浏览数据。
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { join } from "node:path";
import { setupE2E, ROOT } from "../../tools/e2e/harness.mjs";
import { findChrome } from "../../tools/chrome-path.mjs";

const puppeteer = createRequire(ROOT + "/ignore/temp/e2e-deps/")("puppeteer-core");
const ws = await setupE2E({ name: "overview", defaultPort: 3794 });
const server = createServer((req, res) => res.end("<!doctype html><meta charset=utf-8><body>"));
let browser;
try {
  await new Promise((resolve, reject) => server.once("error", reject).listen(ws.port, "127.0.0.1", resolve));
  browser = await puppeteer.launch({ headless: true, executablePath: findChrome(), userDataDir: ws.profile });
  const page = await browser.newPage();
  await page.setViewport({ width: 354, height: 860 });
  await page.goto(ws.base + "/video/BVsynthetic/");
  await page.evaluate(() => {
    const root = document.body.appendChild(document.createElement("div"));
    root.id = "ai-watcher-host";
    const shadow = root.attachShadow({ mode: "open" });
    shadow.appendChild(document.createElement("div")).dataset.role = "perspectives-slot";
    window.q = selector => shadow.querySelector(selector);
    const refs = ["试行安排", "后续回应", "成本构成"].map((title, i) => ({
      title, site: "example.org", url: "https://example.org/" + i, source_id: "r" + i, snippet: title + "合成资料",
    }));
    const card = (role_id, text) => ({ role_id, evaluation: { text }, analysis: [{ text: "实际影响还取决于适用条件。".repeat(6) }] });
    const record = { run_id: "test", status: "done", expert_available: true, expert_status: "done",
      summary: "合成事件", references: refs, overview: ["企业提出调整方案。", "代表仍在讨论细节。"].map((text, i) =>
        ({ text, evidence: [{ source_id: refs[i].source_id, quote: refs[i].snippet }] })),
      roles: [{ id: "economics", title: "经济与成本" }, { id: "law_policy", title: "法律与政策" }],
      expert_cards: [card("economics", "注意成本分配。")] };
    window.chrome = { runtime: { sendMessage: async m => {
      if (m.type === "perspectivesStart" && m.scope === "experts") {
        record.status = "running";
        record.expert_cards = [];
        setTimeout(() => {
          record.status = "done";
          record.expert_cards = [card(m.role_ids[0], "仍处于提议阶段。")];
        }, 350);
      }
      return { ok: true, data: structuredClone(record) };
    } } };
  });
  await page.addScriptTag({ path: join(ws.extensionDir, "content/perspectives-panel.js") });
  await page.waitForFunction(() => q(".ps-card"), { timeout: 5000 });
  assert.ok(await page.evaluate(() => {
    const refs = q(".ps-overview .ps-references");
    if (!q(".ps-overview + .ps-experts .ps-card").checkVisibility() || refs.open) return false;
    refs.querySelector("summary").click();
    const select = q(".ps-experts select");
    select.focus();
    select.value = "law_policy";
    select.dispatchEvent(new Event("change"));
    return q(".ps-reference").checkVisibility();
  }));
  await page.waitForFunction(() => q(".ps-card")?.textContent.includes("提议阶段"), { timeout: 5000 });
  assert.ok(await page.evaluate(() => {
    q(".ps-references summary").click();
    if (q(".ps-expert-output").open) q(".ps-expert-output summary").click();
    return !q(".ps-reference").checkVisibility() && q(".ps-card").checkVisibility()
      && q(".ps-overview .ps-reading").checkVisibility() && q(".ps-overview").textContent.includes("代表仍在讨论")
      && q(".aw-persp").scrollWidth <= q(".aw-persp").clientWidth + 1;
  }));
  console.log("常显正文、独立开合、聚焦选角和延迟更新通过");
} finally {
  await browser?.close();
  server.close();
}
