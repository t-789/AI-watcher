// 启动时读取中转站的 /downloads/manifest.json，判断是否有新版本桌面端。
function parseVersion(raw) {
  const text = String(raw ?? "").trim().replace(/^v/i, "");
  const m = text.match(/^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

export function isNewerVersion(latest, current) {
  const a = parseVersion(latest);
  const b = parseVersion(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

export function platformKeyOf(platform, arch) {
  if (platform === "darwin" && arch === "arm64") return "darwin-arm64";
  if (platform === "win32" && arch === "x64") return "win32-x64";
  if (platform === "linux" && arch === "x64") return "linux-x64";
  return `${platform}-${arch}`;
}

export async function checkForUpdate({
  relayUrl,
  currentVersion,
  platform = process.platform,
  arch = process.arch,
  fetchImpl = globalThis.fetch,
  timeoutMs = 8000,
} = {}) {
  const base = String(relayUrl ?? "").trim().replace(/\/+$/, "");
  const result = {
    status: "unavailable",
    available: false,
    currentVersion: String(currentVersion ?? ""),
    latestVersion: "",
    downloadUrl: "",
    pageUrl: base ? `${base}/download` : "",
    notes: "",
    checkedAt: Date.now(),
    error: null,
  };
  if (!base) return { ...result, error: "尚未配置远程服务地址" };
  try {
    const res = await fetchImpl(`${base}/downloads/manifest.json`, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: "application/json" },
    });
    if (!res.ok) {
      return { ...result, status: "error", error: `HTTP ${res.status}` };
    }
    const manifest = await res.json();
    const platformKey = platformKeyOf(platform, arch);
    const entry = Array.isArray(manifest?.platforms)
      ? manifest.platforms.find((p) => p?.id === platformKey)
      : null;
    const platformVersion = entry?.version || manifest?.version || "";
    const primary = Array.isArray(entry?.files)
      ? entry.files.find((f) => f?.primary) || entry.files[0]
      : null;
    const available = Boolean(entry?.available && primary) && isNewerVersion(platformVersion, currentVersion);
    return {
      ...result,
      status: "checked",
      available,
      latestVersion: String(platformVersion || ""),
      downloadUrl: available && typeof primary?.url === "string"
        ? (primary.url.startsWith("http") ? primary.url : base + primary.url)
        : "",
      notes: typeof manifest?.notes === "string" ? manifest.notes : "",
    };
  } catch (error) {
    return { ...result, status: "error", error: String(error?.message ?? error) };
  }
}
