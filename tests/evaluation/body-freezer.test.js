import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createPageReader } from "../../src/server/search.js";
import { freezeBodiesForSnapshots, selectBodyUrlsForSnapshot } from "../../tools/lib/body-freezer.mjs";
import { bodyUrlSha1 } from "../../tools/lib/locked-input-v2.mjs";

const recorderCli = fileURLToPath(new URL("../../tools/record-bocha-snapshots.mjs", import.meta.url));
const sha256 = (text) => createHash("sha256").update(text).digest("hex");

test("selectBodyUrlsForSnapshot：筛选一/二档与显式登记三档 URL", () => {
  const snap = {
    snapshot_id: "S-11111111",
    clean_query: "2023年国内生产总值 统计局",
    candidates: [
      { index: 1, url: "https://www.stats.gov.cn/sj/zxfb/202402/t20240228_1947915.html", title: "统计公报", snippet: "GDP 1260582亿元" },
      { index: 2, url: "https://www.xinhuanet.com/fortune/2024-02/29/c_123.htm", title: "新华社报道", snippet: "GDP" },
      { index: 3, url: "https://www.zhihu.com/question/123", title: "知乎讨论", snippet: "讨论" },
      { index: 4, url: "https://example.org/tier3-keep", title: "补充对照页", snippet: "三档" },
    ],
  };
  const picked = selectBodyUrlsForSnapshot(snap, { extraTier3Urls: ["https://example.org/tier3-keep"] });
  assert.equal(picked.length, 3);
  assert.deepEqual(picked.map((p) => p.tier), [1, 2, 3]);
  assert.equal(picked[2].explicit_tier3, true);
});

test("freezeBodiesForSnapshots：脱敏写入 bodies/<sha1>.json、记录失败状态并支持幂等复用", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "aw-freeze-bodies-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "snapshots"), { recursive: true });

  const okUrl = "https://www.stats.gov.cn/sj/zxfb/202402/t20240228_1947915.html";
  const failUrl = "https://www.xinhuanet.com/blocked/1.htm";
  const cands = [
    { index: 1, url: okUrl, title: "统计公报", snippet: "GDP" },
    { index: 2, url: failUrl, title: "受限页面", snippet: "403" },
    { index: 3, url: "https://www.zhihu.com/question/1", title: "知乎", snippet: "三档跳过" },
  ];
  const snap = {
    snapshot_id: "S-AAAAAAAA",
    query_id: "Q-1",
    provider: "bocha",
    query: "2023 GDP 统计局",
    clean_query: "2023 GDP 统计局",
    captured_at: "2026-11-29T08:00:00Z",
    http: { ok: true, status: 200 },
    raw_entries: cands,
    candidates: cands,
    sha256: { raw_entries: sha256(JSON.stringify(cands)), candidates: sha256(JSON.stringify(cands)) },
  };
  writeFileSync(join(dir, "snapshots", "S-AAAAAAAA.json"), JSON.stringify(snap));

  let fetches = 0;
  const pageReader = createPageReader({
    lookupImpl: async () => [{ address: "93.184.216.34", family: 4 }],
    fetchImpl: async (url) => {
      fetches += 1;
      if (url === failUrl) return { status: 403, headers: { get: () => null }, body: "" };
      return {
        status: 200,
        headers: { get: (k) => (String(k).toLowerCase() === "content-type" ? "text/html; charset=utf-8" : null) },
        body: "<html><body><nav>导航不留</nav><article><p>2023年国内生产总值1260582亿元，比上年增长5.2%。</p></article></body></html>",
      };
    },
  });

  const first = await freezeBodiesForSnapshots({ dir, pageReader, now: () => "2026-11-29T09:00:00Z" });
  assert.equal(first.total_urls, 2);
  assert.equal(first.fetched, 2);
  assert.equal(first.ok_count, 1);
  assert.equal(first.failed_count, 1);
  assert.equal(fetches, 2);

  const okFile = join(dir, "bodies", bodyUrlSha1(okUrl) + ".json");
  const okRec = JSON.parse(readFileSync(okFile, "utf8"));
  assert.equal(okRec.ok, true);
  assert.deepEqual(okRec.paragraphs, ["2023年国内生产总值1260582亿元，比上年增长5.2%。"]);
  assert.equal(okRec.sha256, sha256(JSON.stringify(okRec.paragraphs)));

  const failRec = JSON.parse(readFileSync(join(dir, "bodies", bodyUrlSha1(failUrl) + ".json"), "utf8"));
  assert.equal(failRec.ok, false);
  assert.equal(failRec.reason, "restricted");
  assert.equal(failRec.http_status, 403);

  const index = JSON.parse(readFileSync(join(dir, "bodies", "index.json"), "utf8"));
  assert.equal(index.length, 2);

  // 二次运行默认幂等复用，不重复抓取
  const second = await freezeBodiesForSnapshots({ dir, pageReader, now: () => "2026-11-29T10:00:00Z" });
  assert.equal(second.fetched, 0);
  assert.equal(second.reused, 2);
  assert.equal(fetches, 2);
});

test("record-bocha-snapshots.mjs：--stub --fetch-bodies 与 --bodies-only 离线完成录制与冻结", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "aw-rec-bodies-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, "inputs.jsonl"), JSON.stringify({ case_id: "ABCD2345", phase: "main" }) + "\n");
  writeFileSync(join(dir, "queries.jsonl"), JSON.stringify({
    query_id: "Q-01",
    query: "国内生产总值 1260582 亿元",
    clean_query: "国内生产总值 1260582 亿元",
    fingerprint: createHash("sha1").update("bocha|国内生产总值 1260582 亿元").digest("hex"),
    provider: "bocha",
    purpose: "main_claim",
    case_ids: ["ABCD2345"],
    claim_ids: ["C1"],
  }) + "\n");

  const res = spawnSync(process.execPath, [recorderCli, "--dir", dir, "--stub", "--fetch-bodies"], { encoding: "utf8" });
  assert.equal(res.status, 0, res.stderr + "\n" + res.stdout);
  assert.match(res.stdout, /正文冻结：目标 URL 1/);
  const okSha1 = bodyUrlSha1("https://www.stats.gov.cn/sj/zxfb/202402/t20240228_1947915.html");
  assert.equal(existsSync(join(dir, "bodies", okSha1 + ".json")), true);

  const res2 = spawnSync(process.execPath, [recorderCli, "--dir", dir, "--stub", "--bodies-only"], { encoding: "utf8" });
  assert.equal(res2.status, 0, res2.stderr + "\n" + res2.stdout);
  assert.match(res2.stdout, /复用 1/);
});
