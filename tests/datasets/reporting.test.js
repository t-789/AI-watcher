import assert, { AssertionError } from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { cleanup, tempDir } from "../server/_helpers.mjs";
import { createReportStore } from "./reporting.mjs";

const actor = "member-a";
const pass = { status: "PASS" };
const blocked = { status: "BLOCKED", id: "DET-01-01", title: "ENG-02 固定输入", error: new Error("环境阻塞") };
const fail = {
  status: "FAIL",
  id: "REC-04-03",
  title: "BND-02 唯一明确匹配",
  error: new AssertionError({ expected: ["linux-kernel"], actual: ["linux-kernel", "game"] }),
};

function metadata() {
  return { actor, run_id: "RUN" + randomBytes(5).toString("hex").toUpperCase(), mode: "offline" };
}

function fixture(t, directory) {
  const root = tempDir("dataset-report");
  t.after(() => cleanup(root));
  mkdirSync(join(root, "tests", "datasets"), { recursive: true });
  return createReportStore({ root, actor, directory });
}

function rowsOf({ summaryPath }) {
  return readFileSync(summaryPath, "utf8").trim().split("\n").map((line) => JSON.parse(line));
}

test("总表追加通过和失败，纯阻塞不入表，失败详情写出断言与复测指令", async (t) => {
  const store = fixture(t);
  const first = await store.save(metadata(), [pass]);
  assert.equal(first.detailPath, null);
  assert.equal(await store.save(metadata(), [blocked]), null);

  const failed = await store.save(metadata(), [pass, fail, blocked]);
  const rows = rowsOf(failed);
  assert.deepEqual(rows.map(({ result }) => result), ["PASS", "FAIL"]);
  assert.equal(rows[0].run_id, first.runId);
  assert.deepEqual(rows[1].counts, { passed: 1, failed: 1, blocked: 1 });
  assert.match(failed.detailPath, /tests[/\\]datasets[/\\]results[/\\]member-a[/\\]fail-\d{8}T\d{9}Z-RUN[A-F0-9]{10}\.json$/);
  const detail = JSON.parse(readFileSync(failed.detailPath));
  assert.equal(detail.run_id, rows[1].run_id);
  assert.equal(detail.failures[0].requirement, "BND-02");
  assert.deepEqual(detail.failures[0].expected, ["linux-kernel"]);
  assert.deepEqual(detail.failures[0].actual, ["linux-kernel", "game"]);
  assert.match(detail.failures[0].retest_command, /--case REC-04-03/);
  assert.equal(detail.blocked[0].case_id, blocked.id);
});

test("普通失败详情轮换，长期保留与无关文件完整保留", async (t) => {
  const store = fixture(t, "local-results");
  const pinned = await store.save(metadata(), [fail], { keep: true });
  const ordinary = await store.save({ ...metadata(), run_id: randomUUID() }, [fail]);
  const other = join(ordinary.detailPath, "..", "notes.json");
  writeFileSync(other, "{}");
  await store.save(metadata(), [pass]);
  assert.equal(existsSync(ordinary.detailPath), true);

  const latest = await store.save(metadata(), [fail]);
  assert.equal(existsSync(ordinary.detailPath), false);
  await assert.rejects(store.keepResult(ordinary.runId), /已清理/);
  assert.equal(existsSync(other), true);
  const promoted = await store.keepResult(latest.runId);
  assert.equal(existsSync(latest.detailPath), false);
  assert.equal(existsSync(promoted.detailPath), true);
  assert.deepEqual(await store.keepResult(latest.runId), promoted);

  const next = await store.save(metadata(), [fail]);
  assert.equal(existsSync(pinned.detailPath), true);
  assert.equal(existsSync(promoted.detailPath), true);
  assert.equal(existsSync(next.detailPath), true);
  const rows = rowsOf(next);
  assert.equal(rows.length, 5);
  assert.deepEqual(rows.filter(({ kept }) => kept).map(({ run_id }) => run_id), [pinned.runId, latest.runId]);
});
