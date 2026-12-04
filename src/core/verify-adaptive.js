// 核验模块内部自适应护航建议：纯函数、无 I/O、不读系统时钟、无 console。
// 仅基于事实核验自身的交互事件做轻量切换建议，绝不越权自动切档。
import { DAY_MS } from "./constants.js";

export const ADAPTIVE_QUEUE_CAPACITY = 20;
export const ADAPTIVE_MIN_EVENTS = 5;
export const ADAPTIVE_COOLDOWN_MS = 7 * DAY_MS;

export const ADAPTIVE_HIGH_SIGNALS = Object.freeze([
  "manual_trigger",
  "expand_sources",
  "click_source_link",
  "gate_override",
]);
export const ADAPTIVE_LOW_SIGNALS = Object.freeze([
  "quick_dismiss_popup",
  "mute_kind",
]);
export const ADAPTIVE_SIGNAL_KINDS = Object.freeze([
  ...ADAPTIVE_HIGH_SIGNALS,
  ...ADAPTIVE_LOW_SIGNALS,
]);

const HIGH_SET = new Set(ADAPTIVE_HIGH_SIGNALS);
const VALID_SET = new Set(ADAPTIVE_SIGNAL_KINDS);

function normaliseEvents(events, capacity = ADAPTIVE_QUEUE_CAPACITY) {
  const cap = Number.isInteger(capacity) && capacity > 0 ? capacity : ADAPTIVE_QUEUE_CAPACITY;
  const list = Array.isArray(events) ? events : [];
  const valid = [];
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue;
    const kind = typeof entry.kind === "string" ? entry.kind : "";
    const at = Number(entry.at);
    if (!VALID_SET.has(kind) || !Number.isFinite(at)) continue;
    valid.push({ kind, at });
  }
  return valid.length > cap ? valid.slice(valid.length - cap) : valid;
}

export function recordAdaptiveEvent(events, event, capacity = ADAPTIVE_QUEUE_CAPACITY) {
  const base = normaliseEvents(events, capacity);
  if (!event || typeof event !== "object") return base;
  const kind = typeof event.kind === "string" ? event.kind : "";
  const at = Number(event.at);
  if (!VALID_SET.has(kind) || !Number.isFinite(at)) return base;
  const cap = Number.isInteger(capacity) && capacity > 0 ? capacity : ADAPTIVE_QUEUE_CAPACITY;
  const next = [...base, { kind, at }];
  return next.length > cap ? next.slice(next.length - cap) : next;
}

export function nextCooldownUntil(now, cooldownMs = ADAPTIVE_COOLDOWN_MS) {
  const duration = Number.isFinite(cooldownMs) && cooldownMs >= 0 ? cooldownMs : ADAPTIVE_COOLDOWN_MS;
  return Number.isFinite(now) ? now + duration : 0;
}

export function suggestVerifyMode(events, currentMode, now, cooldownUntil = 0) {
  const valid = normaliseEvents(events, ADAPTIVE_QUEUE_CAPACITY);
  if (valid.length < ADAPTIVE_MIN_EVENTS) return null;
  if (Number.isFinite(cooldownUntil) && Number.isFinite(now) && now < cooldownUntil) return null;

  const mode = currentMode === "light" || currentMode === "guardian" ? currentMode : "standard";

  // 降档优先：仅针对 guardian / standard
  if (mode === "guardian" || mode === "standard") {
    const consecutiveDismiss = valid.length >= 2
      && valid[valid.length - 1].kind === "quick_dismiss_popup"
      && valid[valid.length - 2].kind === "quick_dismiss_popup";
    const recentMutes = Number.isFinite(now)
      ? valid.filter((e) => e.kind === "mute_kind" && now - e.at >= 0 && now - e.at <= ADAPTIVE_COOLDOWN_MS).length
      : 0;
    if (consecutiveDismiss || recentMutes >= 2) {
      return { target: "light", reason: "low_disturbance" };
    }
  }

  // 升档：仅针对 light / standard
  if (mode === "light" || mode === "standard") {
    const highCount = valid.filter((e) => HIGH_SET.has(e.kind)).length;
    if (highCount >= 4 && highCount / valid.length >= 0.6) {
      return { target: "guardian", reason: "high_engagement" };
    }
  }

  return null;
}
