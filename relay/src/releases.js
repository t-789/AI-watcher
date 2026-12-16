import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { streamFile } from "./stream-file.js";

const SAFE_FILENAME_RE = /^[a-zA-Z0-9._-]+$/;
const ARTIFACT_NAME_RE = /^AI-Watcher-([0-9]+\.[0-9]+\.[0-9]+(?:-[a-zA-Z0-9.-]+)?)-(mac-arm64|win-x64|linux-(?:x64|x86_64|amd64))\.(dmg|exe|zip|AppImage|deb)$/;

export const SUPPORTED_PLATFORMS = Object.freeze([
  {
    id: "darwin-arm64",
    os: "macos",
    arch: "arm64",
    name: "macOS",
    archLabel: "Apple Silicon (M1 / M2 / M3 / M4)",
    shortLabel: "macOS (Apple Silicon)",
    requirement: "macOS 14.2 及以上 · Apple Silicon",
    preferredKinds: ["dmg", "zip"],
  },
  {
    id: "win32-x64",
    os: "windows",
    arch: "x64",
    name: "Windows",
    archLabel: "64 位 (x64)",
    shortLabel: "Windows (64-bit)",
    requirement: "Windows 10 / 11 · 64 位系统",
    preferredKinds: ["exe", "zip"],
  },
  {
    id: "linux-x64",
    os: "linux",
    arch: "x64",
    name: "Linux",
    archLabel: "64 位 (x64)",
    shortLabel: "Linux (x64)",
    requirement: "主流桌面发行版 · x86_64 架构",
    preferredKinds: ["AppImage", "deb"],
  },
]);

const PLATFORM_KEY_BY_ARTIFACT = Object.freeze({
  "mac-arm64": "darwin-arm64",
  "win-x64": "win32-x64",
  "linux-x64": "linux-x64",
  "linux-x86_64": "linux-x64",
  "linux-amd64": "linux-x64",
});

const EXT_METADATA = Object.freeze({
  dmg: { kind: "installer", format: "dmg", label: "DMG 安装镜像（推荐）", primary: true },
  exe: { kind: "installer", format: "exe", label: "EXE 安装程序（推荐）", primary: true },
  AppImage: { kind: "installer", format: "AppImage", label: "AppImage 免安装包（推荐）", primary: true },
  deb: { kind: "package", format: "deb", label: "DEB 安装包（Debian / Ubuntu）", primary: false },
  zip: { kind: "portable", format: "zip", label: "ZIP 便携压缩包", primary: false },
});

function inferExt(filename) {
  for (const ext of ["AppImage", "dmg", "exe", "deb", "zip"]) {
    if (filename.endsWith("." + ext)) return ext;
  }
  return "";
}

function compareSemverDesc(a, b) {
  const pa = String(a ?? "").split(/[.-]/);
  const pb = String(b ?? "").split(/[.-]/);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const sa = pa[i] ?? "0";
    const sb = pb[i] ?? "0";
    const na = /^\d+$/.test(sa) ? Number(sa) : NaN;
    const nb = /^\d+$/.test(sb) ? Number(sb) : NaN;
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) {
      return nb - na;
    }
    if (sa !== sb) return sb.localeCompare(sa);
  }
  return 0;
}

export function isSafeAssetFilename(filename) {
  return typeof filename === "string"
    && filename.length > 0
    && filename.length <= 200
    && SAFE_FILENAME_RE.test(filename)
    && !filename.includes("..")
    && !filename.startsWith(".");
}

export function resolveSafeFile(rootDir, filename) {
  if (!rootDir || !isSafeAssetFilename(filename)) {
    return { ok: false, status: 400, code: "invalid_asset_name", message: "文件名格式无效" };
  }
  let rootReal;
  try {
    rootReal = realpathSync(rootDir);
  } catch {
    return { ok: false, status: 404, code: "downloads_not_ready", message: "下载目录不可用" };
  }
  let fileReal;
  let st;
  try {
    fileReal = realpathSync(join(rootReal, filename));
    if (fileReal !== rootReal && !fileReal.startsWith(rootReal + "/") && !fileReal.startsWith(rootReal + "\\")) {
      return { ok: false, status: 403, code: "forbidden", message: "禁止越界访问" };
    }
    st = statSync(fileReal);
    if (!st.isFile()) {
      return { ok: false, status: 404, code: "asset_not_found", message: "安装包文件不存在" };
    }
  } catch {
    return { ok: false, status: 404, code: "asset_not_found", message: "安装包文件不存在" };
  }
  return { ok: true, fileReal, st };
}

function normaliseFileItem(rawItem, rootDir, fallbackVersion) {
  const filename = typeof rawItem?.filename === "string" ? rawItem.filename.trim() : "";
  if (!isSafeAssetFilename(filename) || filename === "manifest.json") return null;
  const resolved = resolveSafeFile(rootDir, filename);
  if (!resolved.ok) return null;

  const ext = inferExt(filename);
  const meta = EXT_METADATA[ext] || { kind: "archive", format: ext || "file", label: filename, primary: false };
  const sha256 = typeof rawItem?.sha256 === "string" && /^[a-fA-F0-9]{64}$/.test(rawItem.sha256.trim())
    ? rawItem.sha256.trim().toLowerCase()
    : "";

  return {
    filename,
    url: `/downloads/${encodeURIComponent(filename)}`,
    version: typeof rawItem?.version === "string" && rawItem.version.trim() ? rawItem.version.trim() : fallbackVersion,
    format: typeof rawItem?.format === "string" && rawItem.format.trim() ? rawItem.format.trim() : meta.format,
    kind: typeof rawItem?.kind === "string" && rawItem.kind.trim() ? rawItem.kind.trim() : meta.kind,
    label: typeof rawItem?.label === "string" && rawItem.label.trim() ? rawItem.label.trim() : meta.label,
    primary: typeof rawItem?.primary === "boolean" ? rawItem.primary : meta.primary,
    size_bytes: resolved.st.size,
    sha256,
  };
}

function scanDirectoryArtifacts(rootDir) {
  const entries = readdirSync(rootDir);
  const parsed = [];
  for (const name of entries) {
    const match = name.match(ARTIFACT_NAME_RE);
    if (!match) continue;
    const [, version, platformTag, ext] = match;
    const platformId = PLATFORM_KEY_BY_ARTIFACT[platformTag];
    if (!platformId) continue;
    parsed.push({ filename: name, version, platformId, ext });
  }
  if (parsed.length === 0) {
    return { version: "", released_at: "", filesByPlatform: {} };
  }
  parsed.sort((a, b) => compareSemverDesc(a.version, b.version));
  const latestVersion = parsed[0].version;
  const filesByPlatform = {};
  for (const item of parsed) {
    if (item.version !== latestVersion) continue;
    const list = (filesByPlatform[item.platformId] ||= []);
    list.push({ filename: item.filename, version: item.version });
  }
  return { version: latestVersion, released_at: "", filesByPlatform };
}

export function loadReleasesManifest(downloadsDir) {
  const emptyPlatforms = SUPPORTED_PLATFORMS.map((p) => ({
    ...p,
    available: false,
    version: "",
    files: [],
  }));

  if (!downloadsDir || !existsSync(downloadsDir)) {
    return {
      schema_version: 1,
      configured: Boolean(downloadsDir),
      has_downloads: false,
      version: "",
      released_at: "",
      notes: "",
      platforms: emptyPlatforms,
    };
  }

  let version = "";
  let releasedAt = "";
  let notes = "";
  let rawByPlatform = {};
  let parsedManifest = null;

  const manifestPath = join(downloadsDir, "manifest.json");
  if (existsSync(manifestPath)) {
    try {
      const json = JSON.parse(readFileSync(manifestPath, "utf8"));
      if (json && typeof json === "object" && !Array.isArray(json)) {
        parsedManifest = json;
      }
    } catch {
      parsedManifest = null;
    }
  }

  if (parsedManifest) {
    version = typeof parsedManifest.version === "string" ? parsedManifest.version.trim() : "";
    releasedAt = typeof parsedManifest.released_at === "string" ? parsedManifest.released_at.trim() : "";
    notes = typeof parsedManifest.notes === "string" ? parsedManifest.notes.trim() : "";
    const platformsObj = parsedManifest.platforms && typeof parsedManifest.platforms === "object"
      ? parsedManifest.platforms
      : {};
    for (const p of SUPPORTED_PLATFORMS) {
      const entry = platformsObj[p.id];
      if (!entry || typeof entry !== "object") continue;
      if (Array.isArray(entry.files)) {
        rawByPlatform[p.id] = entry.files;
      } else if (typeof entry.filename === "string") {
        rawByPlatform[p.id] = [entry];
      }
    }
  } else {
    try {
      const scanned = scanDirectoryArtifacts(downloadsDir);
      version = scanned.version;
      releasedAt = scanned.released_at;
      rawByPlatform = scanned.filesByPlatform;
    } catch {
      rawByPlatform = {};
    }
  }

  let hasDownloads = false;
  const platforms = SUPPORTED_PLATFORMS.map((platform) => {
    const rawList = Array.isArray(rawByPlatform[platform.id]) ? rawByPlatform[platform.id] : [];
    const seen = new Set();
    const files = [];
    for (const rawItem of rawList) {
      const item = normaliseFileItem(rawItem, downloadsDir, version);
      if (!item || seen.has(item.filename)) continue;
      seen.add(item.filename);
      files.push(item);
    }
    // 排序：首选主安装包在前，再按平台偏好后缀顺序
    files.sort((a, b) => {
      if (a.primary !== b.primary) return a.primary ? -1 : 1;
      const ia = platform.preferredKinds.indexOf(a.format);
      const ib = platform.preferredKinds.indexOf(b.format);
      const ra = ia === -1 ? 99 : ia;
      const rb = ib === -1 ? 99 : ib;
      return ra - rb;
    });
    if (files.length > 0 && !files.some((f) => f.primary)) {
      files[0].primary = true;
    }
    if (files.length > 0) hasDownloads = true;
    const platformVersion = files[0]?.version || version;
    return {
      ...platform,
      available: files.length > 0,
      version: platformVersion,
      files,
    };
  });

  const resolvedVersion = version || platforms.find((p) => p.version)?.version || "";

  return {
    schema_version: 1,
    configured: true,
    has_downloads: hasDownloads,
    version: resolvedVersion,
    released_at: releasedAt,
    notes,
    platforms,
  };
}

function downloadContentType(filename) {
  if (filename.endsWith(".dmg")) return "application/x-apple-diskimage";
  if (filename.endsWith(".exe")) return "application/vnd.microsoft.portable-executable";
  if (filename.endsWith(".zip")) return "application/zip";
  if (filename.endsWith(".deb")) return "application/vnd.debian.binary-package";
  if (filename.endsWith(".AppImage")) return "application/octet-stream";
  if (filename.endsWith(".tar.gz")) return "application/gzip";
  return "application/octet-stream";
}

export function serveDownloadFile(req, res, method, downloadsDir, filename) {
  if (!downloadsDir) {
    res.writeHead(404, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify({ ok: false, error: { code: "downloads_disabled", message: "未启用安装包托管" } }));
    return;
  }
  if (filename === "manifest.json") {
    const manifest = loadReleasesManifest(downloadsDir);
    const body = JSON.stringify(manifest);
    res.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
      "content-length": String(Buffer.byteLength(body)),
      "cache-control": "public, max-age=60",
    });
    if (method === "HEAD") {
      res.end();
      return;
    }
    res.end(body);
    return;
  }

  const resolved = resolveSafeFile(downloadsDir, filename);
  if (!resolved.ok) {
    res.writeHead(resolved.status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify({ ok: false, error: { code: resolved.code, message: resolved.message } }));
    return;
  }

  const { fileReal, st } = resolved;
  const contentType = downloadContentType(filename);
  const etag = `"${st.size}-${Math.trunc(st.mtimeMs)}"`;
  const commonHeaders = {
    "content-type": contentType,
    "content-disposition": `attachment; filename="${filename}"`,
    "accept-ranges": "bytes",
    "cache-control": "public, max-age=3600",
    "x-content-type-options": "nosniff",
    etag,
  };

  const rangeHeader = typeof req.headers.range === "string" ? req.headers.range.trim() : "";
  if (rangeHeader && st.size > 0) {
    const m = rangeHeader.match(/^bytes=(\d*)-(\d*)$/i);
    if (!m || (!m[1] && !m[2])) {
      res.writeHead(416, { "content-range": `bytes */${st.size}` });
      res.end();
      return;
    }
    let start = m[1] ? Number(m[1]) : Math.max(0, st.size - Number(m[2]));
    let end = m[2] && m[1] ? Number(m[2]) : st.size - 1;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start >= st.size || end < start) {
      res.writeHead(416, { "content-range": `bytes */${st.size}` });
      res.end();
      return;
    }
    end = Math.min(end, st.size - 1);
    const len = end - start + 1;
    res.writeHead(206, {
      ...commonHeaders,
      "content-length": String(len),
      "content-range": `bytes ${start}-${end}/${st.size}`,
    });
    if (method === "HEAD") {
      res.end();
      return;
    }
    streamFile(res, fileReal, { start, end });
    return;
  }

  res.writeHead(200, {
    ...commonHeaders,
    "content-length": String(st.size),
  });
  if (method === "HEAD") {
    res.end();
    return;
  }
  streamFile(res, fileReal);
}
