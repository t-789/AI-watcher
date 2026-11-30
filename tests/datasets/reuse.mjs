import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const root = fileURLToPath(new URL("../../", import.meta.url));
const exec = promisify(execFile);

export const caseOf = (id, title, check, options = {}) => ({ id, title, check, ...options });

export function regression(id, title, file, ...names) {
  return caseOf(id, title, async () => {
    const options = ["--test", "--test-reporter=./tests/datasets/regression-reporter.mjs"];
    if (names.length) {
      const pattern = names.map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
      options.push("--test-name-pattern=^(?:" + pattern + ")$");
    }
    const output = await runNode([...options, file]);
    const events = output.stdout.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
    const checks = names.length ? events.filter(({ name }) => names.includes(name)) : events;
    if (!checks.length || (names.length && names.some((name) => !checks.some((check) => check.name === name)))) {
      const messages = events.filter(({ passed }) => !passed).map(({ name, message }) => name + " " + message);
      throw new Error("回归用例无法执行 " + file + " " + (messages.join("；") || names.join("；") || output.stderr));
    }
    assert.equal(checks.filter(({ passed, code }) => !passed && code === "ERR_ASSERTION").length, 0,
      checks.filter(({ passed }) => !passed).map(({ name, message }) => name + " " + message).join("\n"));
    if (output.code !== 0 || checks.some(({ passed }) => !passed)) {
      throw new Error(checks.filter(({ passed }) => !passed).map(({ name, message }) => name + " " + message).join("\n") ||
        output.stderr || "回归执行失败 " + file);
    }
  }, { sources: [file] });
}

export async function runNode(args, env = process.env, timeout = 120_000) {
  try {
    const { stdout, stderr } = await exec(process.execPath, args, { cwd: root, env, timeout, maxBuffer: 4 * 1024 * 1024 });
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
      throw new Error((output.stderr || output.stdout).trim().slice(-2400));
    }
    assert.equal(output.code, 0, (output.stderr || output.stdout).trim().slice(-2400));
    return output.stdout.trim().split("\n").slice(-3).join("\n");
  }, { sources: [file], ...extra });
}

export const manualCase = (id, title, card) => ({ id, title, mode: "manual", card, sources: [card] });
