import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../../tools/replay-authored-dataset.mjs", import.meta.url));
const moon = "Y6SXNZ8D/C1/S-8AE8A876";
const river = "XRAAK9M8/C2/S-037F7606";
const pending = "BATCH3AA/C2/S-B88B3257";

function run(...args) {
  return spawnSync(process.execPath, [cli, "--offline-check", ...args], { encoding: "utf8" });
}

test("定点回放只跑指定断言和快照，重复项去重，待审项单列", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "aw-targeted-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, "judge.json");
  const picked = [moon, river, pending, moon].join(",");
  const result = run("--tasks", picked, "--out", out);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(readFileSync(out, "utf8"));
  assert.deepEqual(report.stages, ["judge"]);
  assert.deepEqual(report.selected_task_ids.sort(), [moon, river, pending].sort());
  const tasks = report.cases.flatMap(entry => entry.judge);
  assert.deepEqual(tasks.map(task => task.task_id).sort(), [moon, river].sort());
  assert.ok(tasks.every(task => task.status === "done" && task.sent_input_hash === task.expected_input_hash));
  assert.deepEqual(report.cases.flatMap(entry => entry.skipped_pending), [pending]);
  assert.equal(report.usage.http_attempts, 0);
  assert.equal(report.search_requests, 0);
  const list = run("--list-tasks", "--tasks", river);
  assert.equal(list.status, 0, list.stderr);
  assert.match(list.stdout, /公报只给了全国合计数没有按流域拆开/);
  assert.doesNotMatch(list.stdout, /XRAAK9M8\/C1/);
});

test("定点回放有无效题号、划分不符或选题参数拼错时整批拒绝", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "aw-selection-error-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const out = join(dir, "judge.json");
  for (const args of [["--tasks", moon + ",unknown"], ["--tasks", moon, "--split", "holdout"],
    ["--tasks", ""], ["--task", moon], ["--tasks", moon, "--stage", "extract,judge"]]) {
    const result = run(...args, "--out", out);
    assert.notEqual(result.status, 0);
    assert.equal(existsSync(out), false);
  }
});
