function validateRelayBaseUrl(raw) {
  const text = String(raw ?? "").trim().replace(/\/+$/, "");
  if (!text) return { ok: false, message: "尚未配置远程服务地址，可在「设置与诊断」中填写。" };
  let url;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, message: "远程服务地址格式不正确，请检查是否以 https:// 开头。" };
  }
  const host = url.hostname.toLowerCase();
  const isLoopback = host === "127.0.0.1" || host === "::1" || host === "[::1]" || host === "localhost";
  if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback)) {
    return { ok: false, message: "远程服务地址必须使用 HTTPS。" };
  }
  return { ok: true, baseUrl: url.origin + url.pathname.replace(/\/+$/, "") };
}

function formatRelayError(status, body, action) {
  const code = body?.error?.code;
  const retry = Number(body?.error?.retry_after_s);
  if (code === "invalid_credentials") {
    return retry > 0
      ? `登录失败：用户名或密码不正确。连续输错多次后需等待 ${retry} 秒再试。`
      : "登录失败：用户名或密码不正确。请核对账号密码后重试。";
  }
  if (code === "login_locked") {
    return `登录已暂时冷却：连续输错密码次数过多。请等待 ${retry > 0 ? retry : 60} 秒后再试。`;
  }
  if (code === "user_disabled") {
    return "该账号已被管理员停用，AI 功能暂时不可用，请联系项目组或切换为自定义 API Key。";
  }
  if (code === "invalid_invite_code") {
    return "注册失败：邀请码不正确。请核对项目组提供的邀请码后重试。";
  }
  if (code === "username_taken") {
    return "注册失败：该用户名已被使用，请更换一个用户名。";
  }
  if (code === "invalid_username") {
    return "用户名格式不符合要求，请使用 3–32 位字母、数字、下划线或连字符。";
  }
  if (code === "invalid_password") {
    return "密码长度需不少于 8 位。";
  }
  if (code === "rate_limited") {
    return `尝试次数过多，请等待 ${retry > 0 ? retry : 60} 秒后再试。`;
  }
  if (status === 401 || code === "invalid_token" || code === "unauthorized") {
    return "远程账号登录状态已失效，AI 功能暂停，请重新登录。";
  }
  if (status === 0) {
    return `${action}失败：无法连接到远程服务，请检查网络连接或服务地址。`;
  }
  if (status >= 500) {
    return `${action}失败（HTTP ${status}）：${body?.error?.message || "远程服务暂时不可用，请稍后重试。"}`;
  }
  return `${action}失败（HTTP ${status}）：${body?.error?.message || "请稍后重试。"}`;
}

async function callRelay(baseUrl, path, { method = "GET", token = "", body = null, action = "请求", fetchImpl = globalThis.fetch } = {}) {
  const checked = validateRelayBaseUrl(baseUrl);
  if (!checked.ok) return { ok: false, status: 0, code: "bad_relay_url", message: checked.message };
  const headers = { "content-type": "application/json" };
  if (token) headers.authorization = `Bearer ${token}`;
  try {
    const res = await fetchImpl(`${checked.baseUrl}${path}`, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(15000),
      headers,
      ...(body !== null ? { body: JSON.stringify(body) } : {}),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        code: data?.error?.code || `http_${res.status}`,
        message: formatRelayError(res.status, data, action),
      };
    }
    return { ok: true, status: res.status, data };
  } catch (error) {
    const timeout = error?.name === "TimeoutError";
    return {
      ok: false,
      status: 0,
      code: timeout ? "timeout" : "network",
      message: timeout
        ? `${action}超时：远程服务响应过慢，请检查网络后重试。`
        : `${action}失败：无法连接远程服务，请检查网络或服务地址。`,
    };
  }
}

export function relayLogin({ relayUrl, username, password, fetchImpl } = {}) {
  return callRelay(relayUrl, "/v1/auth/login", {
    method: "POST",
    body: { username, password },
    action: "登录",
    fetchImpl,
  });
}

export function relayRegister({ relayUrl, username, password, inviteCode, fetchImpl } = {}) {
  return callRelay(relayUrl, "/v1/auth/register", {
    method: "POST",
    body: { username, password, invite_code: inviteCode },
    action: "注册",
    fetchImpl,
  });
}

export function relayLogout({ relayUrl, token, fetchImpl } = {}) {
  return callRelay(relayUrl, "/v1/auth/logout", {
    method: "POST",
    token,
    body: {},
    action: "退出登录",
    fetchImpl,
  });
}

export function relayGetMe({ relayUrl, token, fetchImpl } = {}) {
  return callRelay(relayUrl, "/v1/me", {
    method: "GET",
    token,
    action: "刷新额度",
    fetchImpl,
  });
}
