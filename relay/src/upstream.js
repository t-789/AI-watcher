function sanitiseHost(rawUrl) {
  try {
    return new URL(rawUrl).host;
  } catch {
    return "invalid-host";
  }
}

function maskError(error) {
  const name = error?.name || "Error";
  const msg = String(error?.message || "unknown").replace(/Bearer\s+\S+/gi, "Bearer ***");
  return `${name}: ${msg}`;
}

export async function checkLlmStartup(config, fetchImpl = globalThis.fetch) {
  const url = `${config.llmBaseUrl}/chat/completions`;
  const host = sanitiseHost(config.llmBaseUrl);
  const started = Date.now();
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(config.llmStartupCheckTimeoutMs),
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.llmApiKey}`,
      },
      body: JSON.stringify({
        model: config.llmModel,
        messages: [{ role: "user", content: "Reply with OK" }],
        max_tokens: 8,
        temperature: 0,
        stream: false,
      }),
    });
    const latencyMs = Date.now() - started;
    if (!res.ok) {
      let detail = "";
      try {
        const errJson = await res.json();
        detail = String(errJson?.error?.message || errJson?.message || "").slice(0, 120);
      } catch {}
      return {
        ok: false,
        provider: config.llmProvider,
        host,
        model: config.llmModel,
        status: res.status,
        latencyMs,
        reason: detail ? `HTTP ${res.status}: ${detail}` : `HTTP ${res.status}`,
      };
    }
    const data = await res.json().catch(() => null);
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== "string") {
      return {
        ok: false,
        provider: config.llmProvider,
        host,
        model: config.llmModel,
        status: res.status,
        latencyMs,
        reason: "响应格式非 OpenAI 兼容（缺少 choices[0].message.content 字符串）",
      };
    }
    return {
      ok: true,
      provider: config.llmProvider,
      host,
      model: config.llmModel,
      status: res.status,
      latencyMs,
    };
  } catch (error) {
    return {
      ok: false,
      provider: config.llmProvider,
      host,
      model: config.llmModel,
      status: 0,
      latencyMs: Date.now() - started,
      reason: error?.name === "TimeoutError" ? "请求超时" : maskError(error),
    };
  }
}

export async function checkBochaStartup(config, fetchImpl = globalThis.fetch) {
  const host = sanitiseHost(config.bochaBaseUrl);
  const started = Date.now();
  try {
    const res = await fetchImpl(config.bochaBaseUrl, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(config.llmStartupCheckTimeoutMs),
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.bochaApiKey}`,
      },
      body: JSON.stringify({ query: "AI Watcher", freshness: "noLimit", summary: false, count: 1 }),
    });
    const data = await res.json().catch(() => null);
    const code = data?.code !== undefined ? Number(data.code) : res.status;
    if (!res.ok || (Number.isFinite(code) && code !== 200)) {
      return { ok: false, host, status: code || res.status, reason: String(data?.message || `HTTP ${res.status}`).slice(0, 120) };
    }
    return { ok: true, host, status: 200, latencyMs: Date.now() - started };
  } catch (error) {
    return { ok: false, host, status: 0, reason: error?.name === "TimeoutError" ? "请求超时" : maskError(error) };
  }
}

export async function forwardChatCompletions(config, payload, fetchImpl = globalThis.fetch) {
  const url = `${config.llmBaseUrl}/chat/completions`;
  const started = Date.now();
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(config.llmTimeoutMs),
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.llmApiKey}`,
      },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return {
      ok: true,
      status: res.status,
      contentType: res.headers.get("content-type") || "application/json; charset=utf-8",
      text,
      json,
      latencyMs: Date.now() - started,
    };
  } catch (error) {
    return {
      ok: false,
      timeout: error?.name === "TimeoutError",
      reason: error?.name === "TimeoutError" ? "upstream_timeout" : "upstream_unreachable",
      latencyMs: Date.now() - started,
    };
  }
}

export async function forwardBochaSearch(config, payload, fetchImpl = globalThis.fetch) {
  const started = Date.now();
  try {
    const res = await fetchImpl(config.bochaBaseUrl, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(config.llmTimeoutMs),
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.bochaApiKey}`,
      },
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return {
      ok: true,
      status: res.status,
      contentType: res.headers.get("content-type") || "application/json; charset=utf-8",
      text,
      json,
      latencyMs: Date.now() - started,
    };
  } catch (error) {
    return {
      ok: false,
      timeout: error?.name === "TimeoutError",
      reason: error?.name === "TimeoutError" ? "upstream_timeout" : "upstream_unreachable",
      latencyMs: Date.now() - started,
    };
  }
}
