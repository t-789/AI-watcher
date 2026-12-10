import { execFileSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  closeSync, constants, copyFileSync, mkdirSync, openSync, readFileSync,
  readdirSync, renameSync, rmSync, unlinkSync, writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const LOGIN = /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i;
const REPORT_NAME = /^fail-\d{8}T\d{9}Z-(?:RUN[A-F0-9]{10}|[a-f0-9-]{36})\.json$/;
const RUN_ID = /^(?:RUN[A-F0-9]{10}|[a-f0-9-]{36})$/;

function git(root, args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
}

export function reportActor(explicit, root = ROOT) {
  const configured = explicit ?? process.env.AIWATCHER_TEST_ACTOR;
  if (configured == null) {
    try {
      const name = git(root, ["config", "--get", "user.name"]);
      if (LOGIN.test(name)) return name;
    } catch {
      // 未配置时由命令参数提供。
    }
  } else if (LOGIN.test(configured)) {
    return configured;
  }
  throw new Error("请用 --actor 指定组员的仓库账号，或设置 AIWATCHER_TEST_ACTOR。");
}

export function datasetVersion(files, root = ROOT) {
  const hash = createHash("sha256");
  for (const file of [...new Set(files)].sort()) {
    hash.update(file + "\0");
    hash.update(readFileSync(resolve(root, file)));
    hash.update("\0");
  }
  return "sha256:" + hash.digest("hex");
}

export function runMetadata({ actor, mode, scope, splits, dataVersion }, root = ROOT) {
  return {
    run_id: "RUN" + randomBytes(5).toString("hex").toUpperCase(),
    actor,
    mode,
    scope,
    splits,
    data_version: dataVersion,
    code_version: git(root, ["rev-parse", "HEAD"]),
    working_tree_dirty: Boolean(git(root, ["status", "--porcelain", "--untracked-files=normal", "--",
      "src", "extension", "config", "tests", "tools", "package.json", ":(exclude)tests/datasets/runs.jsonl"])),
  };
}

async function withLock(path, operation) {
  mkdirSync(dirname(path), { recursive: true });
  let lock;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      lock = openSync(path, "wx");
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      await delay(50);
    }
  }
  if (lock === undefined) throw new Error("运行总表正在写入或留有锁文件 " + path);
  try {
    return operation();
  } finally {
    closeSync(lock);
    unlinkSync(path);
  }
}

function readRows(path) {
  try {
    return readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

function replaceRows(path, rows) {
  const pending = path + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(pending, rows.map((row) => JSON.stringify(row)).join("\n") + "\n", { flag: "wx" });
    renameSync(pending, path);
  } finally {
    rmSync(pending, { force: true });
  }
}

function readDetail(path, actor, id) {
  try {
    const detail = JSON.parse(readFileSync(path, "utf8"));
    return detail.actor === actor && detail.run_id === id && Array.isArray(detail.failures) ? detail : null;
  } catch (error) {
    if (error.code === "ENOENT" || error instanceof SyntaxError) return null;
    throw error;
  }
}

function removeOlderDetails(directory, actor, currentName, rows) {
  const prefix = actor + ":";
  const older = new Map(rows
    .filter(({ actor: owner, kept, detail }) => owner === actor && !kept && detail?.startsWith(prefix))
    .map(({ run_id, detail }) => [detail.slice(prefix.length), run_id]));
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const name = entry.name;
    if (!entry.isFile() || name === currentName || !REPORT_NAME.test(name) || !older.has(name)) continue;
    const path = join(directory, name);
    if (readDetail(path, actor, older.get(name))) unlinkSync(path);
  }
}

function caseDetail({ id, title, error, split }, mode) {
  return {
    case_id: id,
    requirement: /^((?:ENG|FUN|BND|UX)-\d{2})\b/.exec(title)?.[1] ?? null,
    criterion: title,
    expected: error?.expected instanceof RegExp ? String(error.expected) : error?.expected ?? null,
    actual: error?.actual ?? null,
    message: error?.message ?? null,
    retest_command: "npm run test:dataset -- --case " + id + " --mode " + mode + (split === "holdout" ? " --split holdout" : ""),
  };
}

export function createReportStore({ root = ROOT, actor, directory } = {}) {
  if (!LOGIN.test(actor ?? "")) throw new Error("缺少有效的仓库账号");
  const localRoot = join(root, "tests", "datasets", "results");
  const reportDir = directory === undefined ? join(localRoot, actor) : resolve(root, directory);
  const summaryPath = join(root, "tests", "datasets", "runs.jsonl");
  const lockPath = join(localRoot, "runs.lock");

  async function save(metadata, results, { keep = false } = {}) {
    const failures = results.filter(({ status }) => status === "FAIL");
    const blocked = results.filter(({ status }) => status === "BLOCKED");
    const incomplete = results.filter(({ status }) => status === "ENTRY_ERROR" || status === "NOT_RUN");
    const passed = results.filter(({ status }) => status === "PASS").length;
    if (failures.length === 0 && !results.every(({ status }) => status === "PASS")) return null;
    if (results.length === 0) return null;

    return withLock(lockPath, () => {
      const rows = readRows(summaryPath);
      if (rows.some(({ run_id }) => run_id === metadata.run_id)) {
        throw new Error("运行编号已存在，请重新运行：" + metadata.run_id);
      }
      const time = new Date().toISOString();
      const stamp = time.replace(/[-:.]/g, "");
      const failureName = failures.length ? "fail-" + stamp + "-" + metadata.run_id + ".json" : null;
      const relative = failureName && (keep ? "kept/" + failureName : failureName);
      const row = {
        ...metadata,
        time,
        result: failures.length ? "FAIL" : "PASS",
        counts: { passed, failed: failures.length, blocked: blocked.length },
        detail: relative ? actor + ":" + relative : null,
        kept: Boolean(relative && keep),
      };
      for (const [status, key] of [["ENTRY_ERROR", "entry_errors"], ["NOT_RUN", "not_run"]]) {
        const count = incomplete.filter((entry) => entry.status === status).length;
        if (count) row.counts[key] = count;
      }
      const detailPath = relative ? join(reportDir, relative) : null;
      if (detailPath) {
        mkdirSync(dirname(detailPath), { recursive: true });
        const detail = {
          ...metadata,
          time,
          result: row.result,
          counts: row.counts,
          failures: failures.map((entry) => caseDetail(entry, metadata.mode)),
          blocked: blocked.map(({ id, title, error }) => ({ case_id: id, criterion: title, reason: error?.message ?? null })),
        };
        if (incomplete.length) detail.incomplete = incomplete.map((entry) => ({ ...caseDetail(entry, metadata.mode), status: entry.status }));
        writeFileSync(detailPath, JSON.stringify(detail, null, 2) + "\n", { flag: "wx" });
      }
      try {
        replaceRows(summaryPath, [...rows, row]);
      } catch (error) {
        if (detailPath) rmSync(detailPath, { force: true });
        throw error;
      }
      let cleanupWarning;
      if (failureName && !keep) {
        try {
          removeOlderDetails(reportDir, actor, failureName, rows);
        } catch (error) {
          cleanupWarning = "历史普通失败详情未能清理：" + error.message;
        }
      }
      return { runId: row.run_id, summaryPath, detailPath, cleanupWarning };
    });
  }

  async function keepResult(id) {
    if (!RUN_ID.test(id)) throw new Error("无效运行编号 " + id);
    return withLock(lockPath, () => {
      const rows = readRows(summaryPath);
      const row = rows.find(({ run_id, actor: owner }) => run_id === id && owner === actor);
      if (!row || row.result !== "FAIL") throw new Error("找不到该账号的失败运行 " + id);

      const prefix = actor + ":";
      if (typeof row.detail !== "string" || !row.detail.startsWith(prefix)) throw new Error("总表缺少有效的失败详情路径");
      const filename = row.detail.slice(prefix.length + (row.kept ? "kept/".length : 0));
      if (!REPORT_NAME.test(filename)) throw new Error("总表缺少有效的失败详情路径");
      const keptPath = join(reportDir, "kept", filename);
      if (row.kept) {
        if (!readDetail(keptPath, actor, id)) throw new Error("未找到长期保留详情 " + keptPath);
        return { runId: id, summaryPath, detailPath: keptPath };
      }

      const source = join(reportDir, filename);
      if (!readDetail(source, actor, id)) throw new Error("普通详情已清理，或当前目录中没有该运行的详情 " + id);
      mkdirSync(dirname(keptPath), { recursive: true });
      copyFileSync(source, keptPath, constants.COPYFILE_EXCL);
      try {
        row.detail = prefix + "kept/" + filename;
        row.kept = true;
        replaceRows(summaryPath, rows);
      } catch (error) {
        rmSync(keptPath, { force: true });
        throw error;
      }
      unlinkSync(source);
      return { runId: id, summaryPath, detailPath: keptPath };
    });
  }

  return { save, keepResult };
}
