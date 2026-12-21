// 解析 B 站视频链接、短链、纯 BV 号及 iframe 嵌入代码。

const BVID_STRICT_RE = /^BV[0-9A-Za-z]{10}$/;
const BVID_EMBED_RE = /(?:^|[^0-9A-Za-z])(BV[0-9A-Za-z]{10})(?:$|[^0-9A-Za-z])/;
const SHORT_URL_RE = /https?:\/\/b23\.tv\/([0-9A-Za-z_-]{4,24})/i;
const BILI_HOST_RE = /(^|\.)bilibili\.com$/i;
const DEFAULT_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function isAllowedBilibiliHost(hostname) {
  const host = String(hostname ?? "").trim().toLowerCase();
  return BILI_HOST_RE.test(host);
}

export function isValidBvid(value) {
  return BVID_STRICT_RE.test(String(value ?? "").trim());
}

/**
 * 纯函数提取 BV 号或识别 b23.tv 短链。
 * 返回：
 * - { kind: "bvid", bvid }
 * - { kind: "short_url", url }
 * - { kind: "invalid", reason }
 */
export function extractBvid(raw) {
  const text = String(raw ?? "").trim();
  if (!text) return { kind: "invalid", reason: "empty" };
  if (text.length > 2048) return { kind: "invalid", reason: "too_long" };

  if (BVID_STRICT_RE.test(text)) {
    return { kind: "bvid", bvid: text };
  }

  // 优先解析 iframe / player URL 中的 bvid 参数（含 HTML 实体 &amp;）。
  const normalized = text.replace(/&amp;/gi, "&");
  const queryMatch = normalized.match(/[?&]bvid=(BV[0-9A-Za-z]{10})(?=[&#"'<\s]|$)/i);
  if (queryMatch) {
    const candidate = "BV" + queryMatch[1].slice(2);
    if (BVID_STRICT_RE.test(candidate)) {
      return { kind: "bvid", bvid: candidate };
    }
  }

  // 匹配 /video/BV... 路径。
  const pathMatch = normalized.match(/bilibili\.com\/video\/(BV[0-9A-Za-z]{10})(?=[/?#"'<\s]|$)/i);
  if (pathMatch) {
    const candidate = "BV" + pathMatch[1].slice(2);
    if (BVID_STRICT_RE.test(candidate)) {
      return { kind: "bvid", bvid: candidate };
    }
  }

  // 匹配 b23.tv 短链，仅允许 https://b23.tv/<alnum>（防 SSRF）。
  const shortMatch = normalized.match(SHORT_URL_RE);
  if (shortMatch) {
    const code = shortMatch[1];
    if (!/^[0-9A-Za-z_-]+$/.test(code)) {
      return { kind: "invalid", reason: "bad_short_url" };
    }
    return { kind: "short_url", url: `https://b23.tv/${code}` };
  }

  // 若是纯文本中内嵌的 BV 号（不含非 B 站 URL 干扰）。
  if (!/^https?:\/\//i.test(text) && !/<iframe/i.test(text)) {
    const inlineMatch = normalized.match(BVID_EMBED_RE);
    if (inlineMatch && BVID_STRICT_RE.test(inlineMatch[1])) {
      return { kind: "bvid", bvid: inlineMatch[1] };
    }
  }

  return { kind: "invalid", reason: "unrecognized" };
}

export function buildEmbedUrl(bvid) {
  if (!isValidBvid(bvid)) throw new Error("非法的 BV 号");
  return `https://player.bilibili.com/player.html?bvid=${encodeURIComponent(bvid)}&isOutside=true&autoplay=0`;
}

export function buildVideoUrl(bvid) {
  if (!isValidBvid(bvid)) throw new Error("非法的 BV 号");
  return `https://www.bilibili.com/video/${encodeURIComponent(bvid)}/`;
}

/**
 * 解析用户输入为合法 bvid；b23.tv 短链仅允许跳转至 bilibili.com 域名。
 */
export async function resolveBilibiliInput(raw, fetchImpl = globalThis.fetch, { timeoutMs = 4000 } = {}) {
  const parsed = extractBvid(raw);
  if (parsed.kind === "bvid") {
    return { ok: true, bvid: parsed.bvid };
  }
  if (parsed.kind !== "short_url") {
    return {
      ok: false,
      code: "invalid_input",
      message: parsed.reason === "empty"
        ? "请输入 B 站视频链接、BV 号或嵌入代码"
        : parsed.reason === "too_long"
          ? "输入内容过长，请直接粘贴视频链接或 BV 号"
          : "未识别到有效的 B 站 BV 号，请检查链接、短链或嵌入代码",
    };
  }

  let currentUrl;
  try {
    currentUrl = new URL(parsed.url);
  } catch {
    return { ok: false, code: "invalid_input", message: "短链格式无效" };
  }
  if (currentUrl.protocol !== "https:" || currentUrl.hostname.toLowerCase() !== "b23.tv") {
    return { ok: false, code: "invalid_input", message: "仅支持 b23.tv 官方短链" };
  }

  try {
    let res = await fetchImpl(currentUrl.href, {
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "user-agent": DEFAULT_UA },
    });
    if (res.status === 405 || res.status === 403 || !res.headers?.get?.("location")) {
      res = await fetchImpl(currentUrl.href, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "user-agent": DEFAULT_UA },
      });
    }
    const location = res.headers?.get?.("location") ?? "";
    if (!location) {
      return { ok: false, code: "short_url_failed", message: "短链未能解析出目标视频，请粘贴完整链接或 BV 号" };
    }
    let target;
    try {
      target = new URL(location, currentUrl.href);
    } catch {
      return { ok: false, code: "short_url_blocked", message: "短链跳转目标无效" };
    }
    if ((target.protocol !== "https:" && target.protocol !== "http:") || !isAllowedBilibiliHost(target.hostname)) {
      return { ok: false, code: "short_url_blocked", message: "短链未指向 B 站域名，已拒绝解析" };
    }
    const resolved = extractBvid(target.href);
    if (resolved.kind !== "bvid") {
      return { ok: false, code: "short_url_failed", message: "短链目标中未找到有效的 BV 号" };
    }
    return { ok: true, bvid: resolved.bvid };
  } catch {
    return { ok: false, code: "short_url_failed", message: "短链解析超时或失败，请直接粘贴完整链接或 BV 号" };
  }
}

/**
 * 尝试匿名读取公开视频基础信息（标题、UP 主、简介、时长），失败静默降级。
 * 不带任何登录态/Cookie，不拉取字幕文件或音视频流。
 */
export async function fetchPublicVideoMeta(bvid, fetchImpl = globalThis.fetch, { timeoutMs = 4000 } = {}) {
  const empty = { ok: false, title: "", author: "", desc: "", duration_s: null };
  if (!isValidBvid(bvid)) return empty;
  const apiUrl = `https://api.bilibili.com/x/web-interface/view?bvid=${encodeURIComponent(bvid)}`;
  try {
    const res = await fetchImpl(apiUrl, {
      method: "GET",
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        "user-agent": DEFAULT_UA,
        accept: "application/json",
      },
    });
    if (!res.ok) return empty;
    const json = await res.json().catch(() => null);
    if (!json || json.code !== 0 || !json.data || typeof json.data !== "object") return empty;
    const data = json.data;
    const title = typeof data.title === "string" ? data.title.trim().slice(0, 120) : "";
    const author = typeof data.owner?.name === "string" ? data.owner.name.trim().slice(0, 60) : "";
    const desc = typeof data.desc === "string" ? data.desc.trim().slice(0, 300) : "";
    const durationNum = Number(data.duration);
    const duration_s = Number.isFinite(durationNum) && durationNum > 0 ? Math.round(durationNum) : null;
    if (!title && !author && !desc) return empty;
    return { ok: true, title, author, desc, duration_s };
  } catch {
    return empty;
  }
}
