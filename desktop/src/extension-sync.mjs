import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";

function computeDirFingerprint(rootDir) {
  const hash = createHash("sha256");
  const files = [];
  const walk = (dir, prefix = "") => {
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name === ".DS_Store") continue;
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full, rel);
      else if (entry.isFile() || entry.isSymbolicLink()) files.push({ rel, full });
    }
  };
  try {
    walk(rootDir);
  } catch {
    return null;
  }
  files.sort((a, b) => (a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0));
  for (const file of files) {
    hash.update(file.rel);
    hash.update("\0");
    hash.update(readFileSync(file.full));
    hash.update("\0");
  }
  return hash.digest("hex");
}

function readManifestVersion(dir) {
  const file = join(dir, "manifest.json");
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return typeof parsed?.version === "string" ? parsed.version : null;
  } catch {
    return null;
  }
}

export function syncExtensionDir({ sourceDir, targetDir, log = () => {} }) {
  const sourceVersion = readManifestVersion(sourceDir);
  if (!sourceVersion || !existsSync(join(sourceDir, "extract.js"))) {
    const existingVersion = readManifestVersion(targetDir);
    const err = "应用内置扩展源文件缺失，请重新安装或构建扩展产物";
    log("[extension-sync] " + err + " (" + sourceDir + ")");
    return {
      status: "error",
      version: existingVersion,
      sourceVersion,
      path: targetDir,
      error: err,
    };
  }

  const targetVersion = readManifestVersion(targetDir);
  const targetExtractOk = existsSync(join(targetDir, "extract.js"));
  const sourceFingerprint = computeDirFingerprint(sourceDir);
  const targetFingerprint = targetExtractOk ? computeDirFingerprint(targetDir) : null;
  if (targetVersion === sourceVersion && targetExtractOk && sourceFingerprint && targetFingerprint === sourceFingerprint) {
    return {
      status: "synced",
      version: targetVersion,
      sourceVersion,
      path: targetDir,
      error: null,
    };
  }

  const parent = dirname(targetDir);
  mkdirSync(parent, { recursive: true });
  const stamp = `${process.pid}-${Date.now()}`;
  const tmpDir = join(parent, `.extension-sync-tmp-${stamp}`);
  const backupDir = join(parent, `.extension-backup-${stamp}`);
  const hadExisting = existsSync(targetDir);

  try {
    cpSync(sourceDir, tmpDir, {
      recursive: true,
      dereference: true,
      filter: (src) => basename(src) !== ".DS_Store",
    });
    if (!existsSync(join(tmpDir, "manifest.json")) || !existsSync(join(tmpDir, "extract.js"))) {
      throw new Error("扩展副本完整性校验失败");
    }
    if (hadExisting) {
      renameSync(targetDir, backupDir);
    }
    try {
      renameSync(tmpDir, targetDir);
    } catch (swapError) {
      if (hadExisting && existsSync(backupDir) && !existsSync(targetDir)) {
        try {
          renameSync(backupDir, targetDir);
        } catch {}
      }
      throw swapError;
    }
    if (existsSync(backupDir)) {
      rmSync(backupDir, { recursive: true, force: true });
    }
    log(`[extension-sync] 已同步扩展 v${sourceVersion} -> ${targetDir}`);
    return {
      status: "updated",
      version: sourceVersion,
      sourceVersion,
      path: targetDir,
      error: null,
    };
  } catch (error) {
    try {
      if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
    const msg = String(error?.message ?? error);
    log("[extension-sync] 同步失败：" + msg);
    return {
      status: "error",
      version: targetVersion,
      sourceVersion,
      path: targetDir,
      error: msg,
    };
  }
}
