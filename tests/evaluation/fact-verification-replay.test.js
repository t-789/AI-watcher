import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../../tools/eval-fact-verification.mjs", import.meta.url));

test("冻结回放区分缺立场、已判无关与服务失败，保留全部断言分母", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "aw-fact-replay-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const snapshot = join(dir, "snapshot.db");
  const db = new DatabaseSync(snapshot);
  db.exec(`
    CREATE TABLE verifications (content_id TEXT, claim_text TEXT, result TEXT, checked_at INTEGER);
    CREATE TABLE verify_feedback (content_id TEXT, claim_text TEXT, kind TEXT);
  `);
  const insert = db.prepare("INSERT INTO verifications VALUES (?, ?, ?, ?)");
  const cached = [];
  const old = { title: "结婚登记统计简报", url: "https://www.news.cn/a/1", snippet: "报告披露了月份安排。", tier: 2, source_id: "s1", stance: "irrelevant" };
  const newSource = { title: "年度结婚登记汇总", url: "https://www.thepaper.cn/a/2", snippet: "汇总中给出各统计指标。", tier: 2 };
  for (const [index, reason, candidates] of [
    [1, "no_relevant", [old]],
    [2, "no_relevant", [old, newSource]],
    [3, "search_unavailable", [old, newSource]],
  ]) {
    const text = "结婚登记测试断言 " + index;
    const query = "结婚登记" + index;
    const result = { source_policy_version: "old", claim: { text, query }, verdict: "undetermined", reason, search_provider: "bocha",
      sources: reason === "search_unavailable" ? [] : [old] };
    insert.run("video", text, JSON.stringify(result), 10);
    cached.push({ k: createHash("sha1").update("bocha|" + query).digest("hex"), at: 9, results: candidates });
  }
  insert.run("video", "损坏的记录", "{", 10);
  db.close();
  writeFileSync(join(dir, "search-cache-bocha.jsonl"), cached.map((entry) => JSON.stringify(entry)).join("\n"));
  writeFileSync(join(dir, "search-cache.jsonl"), "");
  const run = spawnSync(process.execPath, [cli, snapshot, dir], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  const rows = run.stdout.split("\n").filter((line) => line.includes("'选源与聚合'"));
  const cells = (line) => line.split("│").slice(2, -1).map((value) => value.trim());
  // 总数、有效、待补证、未知、未判读页次、候选池缺失、服务失败、no_relevant。
  assert.deepEqual(cells(rows[0]).slice(1, 9), ["3", "2", "'[2, 3]/3'", "1", "1", "0", "1", "1"]);
  assert.deepEqual(cells(rows[1]).slice(1, 9), ["1", "0", "'[0, 1]/1'", "1", "0", "0", "0", "0"]);
});

test("多轮冻结检索按真实查询和服务商重建，补查缓存缺失只影响重选来源的两组", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "aw-fact-multi-replay-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const snapshot = join(dir, "snapshot.db");
  const db = new DatabaseSync(snapshot);
  db.exec(`
    CREATE TABLE verifications (content_id TEXT, claim_text TEXT, result TEXT, checked_at INTEGER);
    CREATE TABLE verify_feedback (content_id TEXT, claim_text TEXT, kind TEXT);
  `);
  const insert = db.prepare("INSERT INTO verifications VALUES (?, ?, ?, ?)");
  const source = (site, id) => ({
    title: "测试稿" + id, url: "https://www." + site + "/a/" + id, snippet: "预设材料" + id,
    site, tier: 2, source_id: "s" + id, stance: "irrelevant",
  });
  const first = source("news.cn", 1);
  const second = [source("thepaper.cn", 2), source("cctv.com", 3)];
  const traces = [
    { provider: "bocha", ok: true, results: 1 },
    { provider: "bocha", ok: false, results: 0 },
    { provider: "searxng", ok: true, results: 2 },
  ];
  const cacheRow = (provider, query, at, results) => ({
    k: createHash("sha1").update(provider + "|" + query).digest("hex"), at, results,
  });
  const bocha = [];
  const searxng = [];
  for (const policy of ["missing", "complete", "exact", "ambiguous"]) {
    const main = "首查 " + policy;
    const extra = "补查 " + policy;
    const text = "模拟的软件功能说明 " + policy;
    const notes = {
      plan: { query: main }, refine: { query: extra, ok: true, added: 2 }, attempts: traces,
      steps: [
        { step: "search", query: main, ok: true, from_cache: false, at_ms: 20 },
        { step: "refine_search", query: extra, ok: true, from_cache: false, at_ms: 30 },
        { step: "merge", queries: [main, extra], added: 2 },
      ],
    };
    if (policy === "exact") notes.search_runs = [
      { query: main, ...traces[0], fetched_at: 100 },
      { query: extra, ...traces[2], fetched_at: 110 },
    ];
    insert.run("video", text, JSON.stringify({
      source_policy_version: policy, search_provider: "bocha+searxng", verdict: "undetermined", reason: "no_relevant",
      claim: { text, query: main }, search_notes: notes, sources: policy === "missing" ? [first] : [first, ...second],
    }), 100);
    bocha.push(cacheRow("bocha", main, 100, [first]));
    // 同一改写词在失败服务商上有旧缓存。它不能替代本轮成功的服务商。
    bocha.push(cacheRow("bocha", extra, 99, second));
    if (policy !== "missing") searxng.push(cacheRow("searxng", extra, 110, second));
    if (policy === "exact" || policy === "ambiguous") searxng.push(cacheRow("searxng", extra, 109, [second[0], source("people.com.cn", 4)]));
  }
  db.close();
  writeFileSync(join(dir, "search-cache-bocha.jsonl"), bocha.map((row) => JSON.stringify(row)).join("\n"));
  writeFileSync(join(dir, "search-cache.jsonl"), searxng.map((row) => JSON.stringify(row)).join("\n"));
  const run = spawnSync(process.execPath, [cli, snapshot, dir], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  for (const policy of ["missing", "complete", "exact", "ambiguous"]) {
    const block = run.stdout.split("库内立场回放 " + policy + "\n")[1].split("\n库内立场回放 ")[0];
    const cells = (arm) => block.split("\n").find((line) => line.includes("'" + arm + "'")).split("│").slice(4, 13).map((value) => value.trim());
    const known = ["1", "'1/1'", "0", "0", "0", "0", "1", "0", "0"];
    const partial = ["0", "'[0, 1]/1'", "1", "0", "1", "0", "0", "1", "0"];
    for (const arm of ["仅选源", "选源与聚合"]) assert.deepEqual(cells(arm), ["missing", "ambiguous"].includes(policy) ? partial : known, policy + " " + arm);
    assert.deepEqual(cells("仅聚合"), known, policy);
  }
});

test("重选来源组的旧票须对齐摘要或保存的正文，固定旧材料组独立计算", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "aw-fact-material-replay-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const snapshot = join(dir, "snapshot.db");
  const db = new DatabaseSync(snapshot);
  db.exec(`
    CREATE TABLE verifications (content_id TEXT, claim_text TEXT, result TEXT, checked_at INTEGER);
    CREATE TABLE verify_feedback (content_id TEXT, claim_text TEXT, kind TEXT);
  `);
  const insert = db.prepare("INSERT INTO verifications VALUES (?, ?, ?, ?)");
  const quote = "2023年全国结婚登记768.2万对";
  const changed = "2023年全国结婚登记700.0万对";
  const source = { url: "https://www.stats.gov.cn/sj/ndsj/2024/table", title: "2023年全国结婚登记统计", tier: 1, source_id: "s1" };
  const entries = [];
  for (const [policy, prior, cached] of [
    ["same", { quote, stance: "support" }, { snippet: quote + "。" }],
    ["changed", { quote, stance: "support" }, { snippet: changed }],
    ["prefix", { snippet: quote, stance: "irrelevant" }, { snippet: changed }],
    ["body-same", { quote, stance: "support", evidence: "web_body", paragraph: { index: 2, url: source.url, clause: quote } }, { snippet: "只提供目录" }],
    ["body-changed", { quote, stance: "support", evidence: "web_body", paragraph: { index: 2, url: source.url, clause: changed } }, { snippet: quote }],
  ]) {
    const query = "登记统计 " + policy;
    const result = { source_policy_version: policy, claim: { text: quote, query }, verdict: "undetermined",
      reason: prior.stance === "support" ? "single_source" : "no_relevant", search_provider: "bocha", sources: [{ ...source, ...prior }],
      search_notes: { search_runs: [{ query, provider: "bocha", ok: true, results: 1, fetched_at: 10 }] } };
    insert.run(policy, quote, JSON.stringify(result), 10);
    entries.push({ k: createHash("sha1").update("bocha|" + query).digest("hex"), at: 10, results: [{ ...source, ...cached }] });
  }
  db.close();
  writeFileSync(join(dir, "search-cache-bocha.jsonl"), entries.map((entry) => JSON.stringify(entry)).join("\n"));
  const run = spawnSync(process.execPath, [cli, snapshot, dir], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  for (const policy of ["same", "changed", "prefix", "body-same", "body-changed"]) {
    const block = run.stdout.split("库内立场回放 " + policy + "\n")[1].split("\n库内立场回放 ")[0];
    const cells = (arm) => block.split("\n").find((line) => line.includes("'" + arm + "'")).split("│").slice(4, -1).map((value) => value.trim());
    const same = ["same", "body-same"].includes(policy);
    for (const arm of ["仅选源", "选源与聚合"]) {
      const observed = cells(arm);
      assert.deepEqual(observed.slice(0, 4), same ? ["1", arm === "仅选源" ? "'1/1'" : "'0/1'", "0", "0"] : ["0", "'[0, 1]/1'", "1", "0"], policy);
      assert.equal(observed.at(-1), same ? "0" : "1", policy);
    }
    assert.deepEqual(cells("仅聚合").slice(0, 4), ["1", policy === "prefix" ? "'1/1'" : "'0/1'", "0", "0"], policy);
  }
});
