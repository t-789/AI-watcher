import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const root = fileURLToPath(new URL("../../", import.meta.url));
const exec = promisify(execFile);

export const caseOf = (id, title, check, options = {}) => ({ id, title, check, ...options });

export function regression(id, title, file, ...names) {
  return caseOf(id, title, async () => {
    const directory = await mkdtemp(join(tmpdir(), "aiwatcher-regression-"));
    const eventFile = join(directory, "events.jsonl");
    let output;
    let events;
    try {
      // 每次由外层子进程隔离文件。报告单独写入，测试自己的日志仍保留在 stdout。
      const options = ["--test", "--experimental-test-isolation=none", "--test-reporter=./tests/datasets/regression-reporter.mjs",
        "--test-reporter-destination=" + eventFile];
      if (names.length) {
        const pattern = names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
        options.push("--test-name-pattern=^(?:" + pattern + ")$");
      }
      output = await runNode([...options, file]);
      const report = await readFile(eventFile, "utf8").catch((error) => {
        if (error.code !== "ENOENT") throw error;
        return "";
      });
      events = report.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
    const checks = names.length ? events.filter(({ name }) => names.includes(name)) : events;
    if (!checks.length || (names.length && names.some((name) => !checks.some((check) => check.name === name)))) {
      const messages = events.filter(({ passed }) => !passed).map(({ name, message }) => name + " " + message);
      const diagnostic = (output.stderr || output.stdout).trim();
      throw new Error("回归用例无法执行 " + file + " " + (messages.join("；") || names.join("；")) +
        (diagnostic ? "\n" + diagnostic.slice(-1800) : ""));
    }
    const assertionFailures = events.filter(({ passed, code }) => !passed && code === "ERR_ASSERTION");
    assert.equal(assertionFailures.length, 0, assertionFailures.map(({ name, message }) => name + " " + message).join("\n"));
    if (output.code !== 0 || checks.some(({ passed }) => !passed)) {
      throw new Error(checks.filter(({ passed }) => !passed).map(({ name, message }) => name + " " + message).join("\n") ||
        output.stderr || "回归执行失败 " + file);
    }
  }, { sources: [file], target: { file, names } });
}

export async function runNode(args, env = process.env, timeout = 120_000) {
  const childEnv = { ...env };
  delete childEnv.NODE_TEST_CONTEXT;
  try {
    const { stdout, stderr } = await exec(process.execPath, args, { cwd: root, env: childEnv, timeout, maxBuffer: 4 * 1024 * 1024 });
    return { stdout, stderr, code: 0 };
  } catch (error) {
    if (typeof error.code !== "number") throw error;
    return { stdout: error.stdout, stderr: error.stderr, code: error.code };
  }
}

export function script(id, title, file, args = [], extra = {}) {
  return caseOf(id, title, async ({ options } = {}) => {
    const output = await runNode([file, ...args], options?.env ?? process.env);
    if (output.code === 2 || /缺少 .*puppeteer|EADDRINUSE|DevTools.*超时|找不到.*Chrome|EPERM/.test(output.stderr)) {
      throw Object.assign(new Error((output.stderr || output.stdout).trim().slice(-2400)), { code: "DATASET_ENVIRONMENT" });
    }
    assert.equal(output.code, 0, (output.stderr || output.stdout).trim().slice(-2400));
    return output.stdout.trim().split("\n").slice(-3).join("\n");
  }, { sources: [file], ...extra });
}

export const manualCase = (id, title, card) => ({ id, title, mode: "manual", card, sources: [card] });
