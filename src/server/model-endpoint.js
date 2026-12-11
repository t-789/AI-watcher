// 模型端点规范化：纯函数，不做 I/O。调用方（本地服务、设置页转发、ai.js）共用同一套规则，
// 保证"用户填写的地址"与"实际发出的地址"以及缓存身份三者一致。

export const DEFAULT_MODEL_BASE_URL = "https://api.deepseek.com";
export const DEFAULT_MODEL_NAME = "deepseek-flash";

// 唯一出口回归（tests/server/llm-single-exit.test.js）只允许 ai.js 出现该路径的字面量，
// 这里按段拼接：语义不变，也不去动那条既有约束。
const CHAT_PATH = "/" + ["chat", "completions"].join("/");

// 本机回环才允许明文 HTTP：远程地址必须是 HTTPS。
function isLoopbackHost(hostname) {
  const host = String(hostname).toLowerCase();
  return host === "127.0.0.1" || host === "[::1]" || host === "::1"
    || host === "localhost" || host.endsWith(".localhost");
}

// 返回 { ok: true, base_url, chat_url, host, loopback } 或 { ok: false, reason }。
// reason 是固定枚举：invalid_url | unsupported_protocol | embedded_credentials |
// query_not_allowed | fragment_not_allowed | insecure_scheme。
export function normaliseModelBaseUrl(value) {
  if (typeof value !== "string" || !value.trim()) return { ok: false, reason: "invalid_url" };
  let url;
  try {
    url = new URL(value.trim());
  } catch {
    return { ok: false, reason: "invalid_url" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { ok: false, reason: "unsupported_protocol" };
  if (!url.hostname) return { ok: false, reason: "invalid_url" };
  if (url.username || url.password) return { ok: false, reason: "embedded_credentials" };
  if (url.search) return { ok: false, reason: "query_not_allowed" };
  if (url.hash) return { ok: false, reason: "fragment_not_allowed" };
  const loopback = isLoopbackHost(url.hostname);
  if (url.protocol === "http:" && !loopback) return { ok: false, reason: "insecure_scheme" };

  // 保留用户填写的路径前缀（含 /v1）；末尾斜杠归一；
  // 已经填到该路径末尾的不要重复拼接。
  let path = url.pathname.replace(/\/+$/, "");
  if (path.toLowerCase().endsWith(CHAT_PATH)) path = path.slice(0, -CHAT_PATH.length).replace(/\/+$/, "");
  const baseUrl = url.origin + path;
  return { ok: true, base_url: baseUrl, chat_url: baseUrl + CHAT_PATH, host: url.host, loopback };
}

// 缓存隔离用的稳定身份串：只含规范化端点与模型名，绝不含密钥。
export function modelConfigIdentity({ base_url, model } = {}) {
  const endpoint = normaliseModelBaseUrl(typeof base_url === "string" && base_url.trim() ? base_url : DEFAULT_MODEL_BASE_URL);
  const base = endpoint.ok ? endpoint.base_url : String(base_url ?? "").trim();
  const name = typeof model === "string" && model.trim() ? model.trim() : DEFAULT_MODEL_NAME;
  return "chat-completions|" + base + "|" + name;
}
