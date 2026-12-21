import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isValidBvid } from "./demo-input.js";

const BUILTIN_PRESETS_PATH = fileURLToPath(new URL("./demo-presets.json", import.meta.url));

function normalizePreset(raw, idx) {
  if (!raw || typeof raw !== "object") return null;
  const bvid = String(raw.bvid ?? "").trim();
  if (!isValidBvid(bvid)) return null;
  const ready = raw.ready === true && Boolean(raw.verification || raw.perspectives);
  const transcript = Array.isArray(raw.transcript)
    ? raw.transcript
      .filter((seg) => seg && typeof seg.text === "string" && seg.text.trim())
      .slice(0, 400)
      .map((seg) => ({
        t: Number.isFinite(Number(seg.t)) ? Math.max(0, Number(seg.t)) : 0,
        t_end: Number.isFinite(Number(seg.t_end)) ? Math.max(0, Number(seg.t_end)) : 0,
        text: seg.text.trim().slice(0, 400),
        source: seg.source === "asr" ? "asr" : "cc",
      }))
    : [];
  return {
    bvid,
    label: String(raw.label ?? `精选示例 ${idx + 1}`).trim().slice(0, 40) || `精选示例 ${idx + 1}`,
    tag: String(raw.tag ?? "示例视频").trim().slice(0, 20) || "示例视频",
    title: String(raw.title ?? bvid).trim().slice(0, 120) || bvid,
    author: String(raw.author ?? "").trim().slice(0, 60),
    desc: String(raw.desc ?? "").trim().slice(0, 300),
    duration_s: Number.isFinite(Number(raw.duration_s)) && Number(raw.duration_s) > 0
      ? Math.round(Number(raw.duration_s))
      : null,
    ready,
    transcript,
    verification: ready && raw.verification && typeof raw.verification === "object" ? raw.verification : null,
    perspectives: ready && raw.perspectives && typeof raw.perspectives === "object" ? raw.perspectives : null,
  };
}

function readPresetsFile(filePath) {
  if (!filePath || !existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(filePath, "utf8"));
    const rows = Array.isArray(parsed?.presets) ? parsed.presets : (Array.isArray(parsed) ? parsed : null);
    if (!rows) return null;
    const normalized = rows.map(normalizePreset).filter(Boolean);
    return normalized.length ? normalized : null;
  } catch {
    return null;
  }
}

export function loadDemoPresets({ customFile = "", dataDir = "" } = {}) {
  const candidates = [
    customFile,
    dataDir ? join(dataDir, "demo-presets.json") : "",
    BUILTIN_PRESETS_PATH,
  ].filter(Boolean);

  let presets = [];
  let source = "none";
  for (const file of candidates) {
    const loaded = readPresetsFile(file);
    if (loaded) {
      presets = loaded;
      source = file === BUILTIN_PRESETS_PATH ? "builtin" : "custom";
      break;
    }
  }

  const byBvid = new Map(presets.map((item) => [item.bvid, item]));
  return {
    source,
    list: () => presets,
    listPublic: () => presets.map((p) => ({
      bvid: p.bvid,
      label: p.label,
      tag: p.tag,
      title: p.title,
      author: p.author,
      duration_s: p.duration_s,
      ready: p.ready,
    })),
    get: (bvid) => byBvid.get(String(bvid ?? "").trim()) ?? null,
  };
}
