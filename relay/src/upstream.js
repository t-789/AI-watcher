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

async function readErrorBody(res) {
  let raw = "";
  let parsed = null;
  try {
    if (typeof res?.text === "function") {
      raw = await res.text();
      if (raw) {
        try {
          parsed = JSON.parse(raw);
        } catch {}
      }
    } else if (typeof res?.json === "function") {
      parsed = await res.json();
      raw = parsed ? JSON.stringify(parsed) : "";
    }
  } catch {}
  const detail = String(parsed?.error?.message || parsed?.message || "").slice(0, 120);
  return { raw, detail };
}

export async function checkLlmStartup(config, fetchImpl = globalThis.fetch) {
  const url = `${config.llmBaseUrl}/chat/completions`;
  const host = sanitiseHost(config.llmBaseUrl);
  const started = Date.now();
  const signal = AbortSignal.timeout(config.llmStartupCheckTimeoutMs);
  const sendProbe = (includeReasoningEffort) => fetchImpl(url, {
    method: "POST",
    redirect: "error",
    signal,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${config.llmApiKey}`,
    },
    body: JSON.stringify({
      model: config.llmModel,
      messages: [{ role: "user", content: "Reply with OK" }],
      // 启动探测关闭思考，并预留足够 max_tokens，避免不认 reasoning_effort 的思考模型将额度耗尽在思考段。
      ...(includeReasoningEffort ? { reasoning_effort: "none" } : {}),
      max_tokens: 256,
      temperature: 0,
      stream: false,
    }),
  });
  try {
    let res = await sendProbe(true);
    let errorInfo = null;
    if (!res.ok && res.status === 400) {
      errorInfo = await readErrorBody(res);
      if (/\breasoning_effort\b|unknown.*(?:param|field)|unrecognized.*(?:param|field|argument)|extra_forbidden|additional properties/i.test(errorInfo.raw)) {
        res = await sendProbe(false);
        errorInfo = null;
      }
    }
    const latencyMs = Date.now() - started;
    if (!res.ok) {
      const { detail } = errorInfo ?? await readErrorBody(res);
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

export async function forwardChatCompletions(config, payload, fetchImpl = globalThis.fetch, options = {}) {
  const url = `${config.llmBaseUrl}/chat/completions`;
  const started = Date.now();
  const { signal, onResponse } = options;
  const timeoutSignal = AbortSignal.timeout(config.llmTimeoutMs);
  const combinedSignal = signal ? AbortSignal.any([timeoutSignal, signal]) : timeoutSignal;
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      redirect: "error",
      signal: combinedSignal,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.llmApiKey}`,
      },
      body: JSON.stringify(payload),
    });
    onResponse?.(res.status);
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
    const aborted = Boolean(signal?.aborted);
    const timeout = !aborted && (error?.name === "TimeoutError" || timeoutSignal.aborted);
    return {
      ok: false,
      aborted,
      timeout,
      reason: aborted ? "client_aborted" : timeout ? "upstream_timeout" : "upstream_unreachable",
      latencyMs: Date.now() - started,
    };
  }
}

export function forwardBochaSearch(config, payload, fetchImpl = globalThis.fetch, options = {}) {
  const timeoutMs = config.bochaTimeoutMs ?? Math.min(config.llmTimeoutMs, 7500);
  return forwardSearch(config.bochaBaseUrl, config.bochaApiKey, payload, timeoutMs, fetchImpl, options);
}

// 语义兜底与博查检索同构：复用超时、客户端取消、错误脱敏与响应解析。
export async function forwardBochaJev(config, payload, fetchImpl = globalThis.fetch, options = {}) {
  const timeoutMs = config.bochaJevTimeoutMs ?? Math.min(config.llmTimeoutMs, 7500);
  return forwardSearch(config.bochaJevBaseUrl, config.bochaApiKey, payload, timeoutMs, fetchImpl, options);
}

export function forwardDeepSeekSearch(config, payload, fetchImpl = globalThis.fetch, options = {}) {
  return forwardSearch("https://api.deepseek.com/v1/tools/search", config.deepseekSearchApiKey,
    payload, Math.min(config.llmTimeoutMs, 7500), fetchImpl, options);
}

async function forwardSearch(url, key, payload, timeoutMs, fetchImpl, options = {}) {
  const started = Date.now();
  const { signal, onResponse } = options;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const combinedSignal = signal ? AbortSignal.any([timeoutSignal, signal]) : timeoutSignal;
  try {
    const res = await fetchImpl(url, {
      method: "POST",
      redirect: "error",
      signal: combinedSignal,
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${key}`,
      },
      body: JSON.stringify(payload),
    });
    onResponse?.(res.status);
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
    const aborted = Boolean(signal?.aborted);
    const timeout = !aborted && (error?.name === "TimeoutError" || timeoutSignal.aborted);
    return {
      ok: false,
      aborted,
      timeout,
      reason: aborted ? "client_aborted" : timeout ? "upstream_timeout" : "upstream_unreachable",
      latencyMs: Date.now() - started,
    };
  }
}
