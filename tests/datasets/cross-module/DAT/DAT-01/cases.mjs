import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { ROOT, setupE2E, waitForChildOutput } from "../../../../../tools/e2e/harness.mjs";
import { callHttp } from "../../../../server/_helpers.mjs";
import { caseOf, regression } from "../../../reuse.mjs";

export const cases = [
  regression("DAT-01-01", "ENG-03 主库暂停、导出行类型与清空确认", "tests/server/api.test.js",
    "POST /api/pause 同步状态，暂停期间不写入其他页面的采集数据",
    "GET /api/export 输出 JSONL（items/exposures/actions/goal 各带 type）",
    "POST /api/reset 需要 confirm:true，清空后计数归零"),
  regression("DAT-01-02", "ENG-03 专业视角资料导出、重放与重启状态", "tests/perspectives/integration.test.js",
    "新表落盘/导出/重放保留，运行历史有界，重启 running 如实中断"),
  caseOf("DAT-01-03", "ENG-03 同一真实服务入口同时验证主库和浏览分析暂停、恢复、导出与确认清空", async () => {
    const workspace = await setupE2E({ name: "dataset-dat", defaultPort: 3794 });
    const env = { ...process.env, SEARCH_PROVIDER: "none", PERSPECTIVES_ENABLED: "0", DEEPSEEK_API_KEY: "", BOCHA_API_KEY: "" };
    const child = spawn(process.execPath, [ROOT + "/src/server/main.js", "--port", String(workspace.port), "--data-dir", workspace.dataDir],
      { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
    const closed = once(child, "close");
    try {
      await waitForChildOutput(child, /(?:^|\n)now: [^\n]+\(real\)/);
      child.stdout.resume();
      child.stderr.resume();
      const post = (path, body) => callHttp(workspace.base, "POST", path, body);
      const get = (path) => callHttp(workspace.base, "GET", path);
      const now = Date.now();
      const id = "BV1GJ411x7h0";
      const url = "https://www.bilibili.com/video/" + id;
      async function submit(suffix) {
        const common = { origin: "synthetic", session_id: "dataset-dat-" + suffix, observed_at: now, page_context: "home" };
        const main = await post("/api/ingest", { ...common, url: "https://www.bilibili.com/", cards: [{ title: "隔离测试教程", url, rank: 1 }], actions: [] });
        const mine = await post("/api/mine/ingest", { ...common, items: [{ bvid: id, title: "隔离测试教程", url }],
          events: [{ kind: "impression", bvid: id, at: now, visible_ms: 800, visible_ratio: 1, focused: true }] });
        return [main, mine];
      }
      const counts = async () => {
        const main = await get("/api/status");
        const mine = await get("/api/mine/status");
        assert.equal(main.status, 200);
        assert.equal(mine.status, 200);
        return [main.json.counts.exposures, mine.json.counts.events];
      };
      const first = await submit("first");
      assert.ok(first.every(({ status }) => status === 200), first.map(({ text }) => text).join("\n"));
      assert.deepEqual(await counts(), [1, 1]);
      assert.equal((await post("/api/pause", { paused: true })).status, 200);
      await submit("paused");
      assert.deepEqual(await counts(), [1, 1]);
      assert.equal((await post("/api/pause", { paused: false })).status, 200);
      await submit("resumed");
      assert.deepEqual(await counts(), [2, 2]);
      assert.match((await get("/api/export")).text, /"type":"exposure"/);
      assert.match((await get("/api/mine/export")).text, /隔离测试教程/);
      assert.equal((await post("/api/reset", {})).status, 400);
      assert.deepEqual(await counts(), [2, 2]);
      assert.equal((await post("/api/reset", { confirm: true })).status, 200);
      assert.deepEqual(await counts(), [0, 0]);
    } finally {
      child.kill("SIGTERM");
      await closed;
    }
  }),
];
