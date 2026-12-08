import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { normaliseModelBaseUrl } from "./model-endpoint.js";

// 旧实现把 DeepSeek / 博查的 Key 用 DPAPI 加密后写在当前用户注册表里。
// 现在只在首次迁移时读它：读到的值写入 credentials.sqlite，之后不再使用这条通道。
const LEGACY_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
$path = 'Software\AIWatcher\Credentials\' + $request.scope
$stored = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($path)
try {
  $result = @{}
  foreach ($name in @('deepseek', 'bocha')) {
    if (-not $stored) { break }
    $encrypted = $stored.GetValue($name)
    if ($encrypted) {
      $protected = ConvertTo-SecureString $encrypted
      $result[$name] = [System.Net.NetworkCredential]::new('', $protected).Password
    }
  }
  [Console]::Write(($result | ConvertTo-Json -Compress))
} finally {
  if ($stored) { $stored.Dispose() }
}
`;

export function createLegacyWindowsCredentials(dataDir, platform = process.platform) {
  if (platform !== "win32") return null;
  const scope = createHash("sha256").update(String(dataDir).toLowerCase()).digest("hex");
  const shell = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return {
    load() {
      return new Promise((resolve, reject) => {
        const child = spawn(shell, ["-NoProfile", "-NonInteractive", "-Command", LEGACY_SCRIPT],
          { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
        let output = "";
        const timer = setTimeout(() => {
          child.kill();
          reject(new Error("本机凭据存储超时"));
        }, 8000);
        child.stdout.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
        child.stdin.on("error", () => {});
        child.on("error", () => {
          clearTimeout(timer);
          reject(new Error("本机凭据存储不可用"));
        });
        child.on("close", (code) => {
          clearTimeout(timer);
          if (code === 0) resolve(JSON.parse(output || "{}"));
          else reject(new Error("本机凭据操作失败"));
        });
        child.stdin.end(JSON.stringify({ scope }));
      });
    },
  };
}

// 配对码用无歧义字符集：去掉 l/1/0/O 一类看错的组合。
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 8;
const PROVIDERS = ["model", "search"];
const MAX_BODY = 4096;
// 「测试连接」会真实调用一次模型（有成本），加个最小间隔，避免连点刷接口。
const TEST_COOLDOWN_MS = 5000;
const EXTENSION_ORIGIN = /^chrome-extension:\/\/[a-p]{32}$/;
const KEY_RE = /^[!-~]{1,512}$/;
const MODEL_RE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,63}$/;
const USER_ID = "local";

function randomCode(length = CODE_LENGTH) {
  const bytes = randomBytes(length);
  let out = "";
  for (const byte of bytes) out += CODE_ALPHABET[byte % CODE_ALPHABET.length];
  return out;
}

const digest = (value) => createHash("sha256").update(String(value)).digest();
// 定长摘要比较：不因为前缀相同而提前返回。
function sameSecret(a, b) {
  const left = digest(a);
  const right = digest(b);
  return timingSafeEqual(left, right);
}

export function normalisePairingCode(value) {
  return String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

// 凭据配置的 HTTP 入口（docs/CONTRACT.md「凭据与会话」）：
//   status 只回传非秘密字段，配对前也能读，便于设置页显示"未配对"；
//   pair   用本机服务打印的一次性配对码换取可过期、可撤销的会话凭证；
//   save   需要会话，新的地址/模型/Key 在同一事务提交，下一次调用立即生效。
// Key 明文只在这条保存链路里出现：不写日志、不回显、不进扩展存储。
export function createCredentialHandler({
  store, log = () => {}, now = () => Date.now(), onChanged = null, testConnection = null,
  getManagedStatus = null,
  pairingTtlMs = 10 * 60 * 1000, sessionTtlMs = 30 * 24 * 60 * 60 * 1000,
} = {}) {
  let pairing = null;
  let lastTestAt = Number.NEGATIVE_INFINITY;
  let pending = Promise.resolve();

  function issuePairing() {
    const code = randomCode();
    pairing = { code, expires_at: now() + pairingTtlMs };
    log("配对码：" + code.replace(/(.{4})(.{4})/, "$1-$2") + "（10 分钟内有效，在「用户设置 → 服务连接」输入）");
    return pairing;
  }

  function pairingState() {
    if (pairing && pairing.expires_at > now()) return { required: true, expires_at: pairing.expires_at };
    const issued = issuePairing();
    return { required: true, expires_at: issued.expires_at };
  }

  async function providerStatus(service, session) {
    let state = { configured: false, saved: false, locked: false, version: null, base_url: null, model: null };
    let available = false;
    try {
      available = await store.available();
      const read = await store.status({ userId: USER_ID, service });
      if (read) {
        state = {
          configured: read.configured === true,
          saved: read.configured === true,
          locked: false,
          version: read.version ?? null,
          base_url: read.baseUrl ?? null,
          model: read.model ?? null,
        };
        // 库里有一行不等于解不开：数据密钥丢失（换机器、删了钥匙串条目）时
        // 必须如实报 locked，否则界面显示「已配置」而每次调用都在静默降级。
        if (state.configured) {
          try {
            state.locked = (await store.probe({ userId: USER_ID, service })) === "locked";
          } catch {
            state.locked = true;
          }
        }
      }
    } catch {
      // 读不到就当未配置：状态接口不能因为密钥库异常而 500。
      available = false;
    }
    // editable 需要钥匙串（要重新加密写入）；deletable 只需要会话与可写的库——
    // 钥匙串不可用时仍应允许用户删掉旧配置，否则坏状态没有出口。
    return { ...state, available, editable: available && Boolean(session), deletable: Boolean(session) };
  }

  async function status(session) {
    const providers = {};
    for (const service of PROVIDERS) providers[service] = await providerStatus(service, session);
    return {
      managed_by_app: false,
      runtime_mode: "local_credentials",
      available: providers.model.available,
      paired: Boolean(session),
      session: session ? { expires_at: session.expires_at } : null,
      pairing: session ? null : pairingState(),
      providers,
    };
  }

  // 会话查询有三种结果，不能合并成"有没有会话"：
  //   ok    查到了且有效；none 明确无效（没带、过期、撤销、扩展身份不符）；error 暂时查不了库。
  // 只有 none 才能让页面清掉本地凭证——把 error 当成 none，会出现"界面回到配对页、旧会话其实仍然有效"。
  async function lookupSession(req, extensionId) {
    const token = typeof req.headers["x-ai-watcher-session"] === "string" ? req.headers["x-ai-watcher-session"].trim() : "";
    if (!token) return { state: "none" };
    try {
      const found = await store.verifySession({ token, extensionId });
      return found ? { state: "ok", session: { token, expires_at: found.expires_at ?? null } } : { state: "none" };
    } catch {
      return { state: "error" };
    }
  }

  // 需要会话的动作走这里：查不了库回 503（可重试，页面保留本地凭证），确认无效才回 401。
  async function requireSession(req, extensionId, respond) {
    const result = await lookupSession(req, extensionId);
    if (result.state === "ok") return result.session;
    if (result.state === "error") respond(503, { error: { code: "credentials_unavailable" } });
    else respond(401, { error: { code: "session_invalid" } });
    return null;
  }

  return async function credentials(req, res) {
    const respond = (code, body) => {
      res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };
    const origin = req.headers.origin ?? "";
    if (req.method !== "POST" || req.headers["x-ai-watcher-settings"] !== "1" || !EXTENSION_ORIGIN.test(origin)) {
      respond(403, { error: { code: "forbidden" } });
      return;
    }
    if (!/^application\/json(?:\s*;|$)/i.test(req.headers["content-type"] ?? "")) {
      respond(415, { error: { code: "invalid_type" } });
      return;
    }
    let request;
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > MAX_BODY) {
          respond(413, { error: { code: "payload_too_large" } });
          return;
        }
        chunks.push(chunk);
      }
      request = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      respond(400, { error: { code: "invalid_request" } });
      return;
    }
    const extensionId = origin.slice("chrome-extension://".length);
    const action = request?.action;
    const managed = typeof getManagedStatus === "function" ? getManagedStatus() : null;
    if (managed && managed.managed_by_app === true) {
      if (action === "status") {
        respond(200, managed);
        return;
      }
      respond(403, { error: { code: "managed_by_app" } });
      return;
    }
    if (action === "status") {
      const found = await lookupSession(req, extensionId);
      // 查不了库不等于没配对：报 200+paired:false 会把用户引去终端重新配对，而会话其实还有效。
      if (found.state === "error") {
        respond(503, { error: { code: "credentials_unavailable" } });
        return;
      }
      respond(200, await status(found.state === "ok" ? found.session : null));
      return;
    }
    if (action === "unpair") {
      // 退出配对只作废这次会话，不删已保存的 Key：用户下次配对后还能直接用。
      const session = await requireSession(req, extensionId, respond);
      if (!session) return;
      try {
        store.revokeSession({ token: session.token });
      } catch {
        respond(503, { error: { code: "credentials_unavailable" } });
        return;
      }
      respond(200, await status(null));
      return;
    }
    if (action === "clear") {
      // 删除是"清掉这条服务的配置"，不是退出配对：会话仍需有效，但不需要钥匙串。
      const session = await requireSession(req, extensionId, respond);
      if (!session) return;
      const service = request?.provider;
      if (!PROVIDERS.includes(service)) {
        respond(400, { error: { code: "invalid_provider" } });
        return;
      }
      try {
        await store.clear({ userId: USER_ID, service });
      } catch {
        respond(503, { error: { code: "credentials_unavailable" } });
        return;
      }
      log("已删除 " + (service === "model" ? "模型" : "检索") + "服务的 Key");
      if (typeof onChanged === "function") await Promise.resolve(onChanged(service)).catch(() => {});
      respond(200, await status(session));
      return;
    }
    if (action === "test") {
      const session = await requireSession(req, extensionId, respond);
      if (!session) return;
      if (typeof testConnection !== "function") {
        respond(503, { error: { code: "credentials_unavailable" } });
        return;
      }
      const at = now();
      if (at - lastTestAt < TEST_COOLDOWN_MS) {
        respond(429, { error: { code: "too_many_tests" } });
        return;
      }
      lastTestAt = at;
      // 诊断结果本身是"请求成功拿到答案"：失败原因放在 body 里回 200，界面按 reason 给文案。
      const result = await Promise.resolve()
        .then(() => testConnection())
        .catch(() => ({ ok: false, reason: "network" }));
      respond(200, result);
      return;
    }
    if (action === "pair") {
      const code = normalisePairingCode(request?.code);
      if (!pairing || pairing.expires_at <= now() || code.length !== CODE_LENGTH || !sameSecret(code, pairing.code)) {
        respond(401, { error: { code: "invalid_pairing_code" } });
        return;
      }
      pairing = null;
      let session;
      try {
        session = await store.createSession({ userId: USER_ID, extensionId, ttlMs: sessionTtlMs });
      } catch {
        respond(503, { error: { code: "credentials_unavailable" } });
        return;
      }
      respond(200, { ...(await status({ token: session.token, expires_at: session.expires_at })), token: session.token, expires_at: session.expires_at });
      return;
    }
    if (action !== "save") {
      respond(400, { error: { code: "invalid_action" } });
      return;
    }
    const session = await requireSession(req, extensionId, respond);
    if (!session) return;
    const service = request?.provider;
    if (!PROVIDERS.includes(service)) {
      respond(400, { error: { code: "invalid_provider" } });
      return;
    }
    const key = typeof request?.key === "string" ? request.key.trim() : "";
    if (key && !KEY_RE.test(key)) {
      respond(400, { error: { code: "invalid_key" } });
      return;
    }
    let baseUrl = null;
    let model = null;
    if (service === "model") {
      const endpoint = normaliseModelBaseUrl(request?.base_url);
      if (!endpoint.ok) {
        respond(400, { error: { code: endpoint.reason } });
        return;
      }
      model = typeof request?.model === "string" ? request.model.trim() : "";
      if (!MODEL_RE.test(model)) {
        respond(400, { error: { code: "invalid_model" } });
        return;
      }
      baseUrl = endpoint.base_url;
      // 换服务地址必须同时录入该目的地的 Key，避免把旧地址的凭据发给新服务。
      let stored = null;
      try {
        stored = await store.status({ userId: USER_ID, service });
      } catch {
        stored = null;
      }
      const changed = stored?.baseUrl && stored.baseUrl !== baseUrl;
      if (changed && !key) {
        respond(400, { error: { code: "key_required_for_new_endpoint" } });
        return;
      }
      if (!changed && !key && !stored?.configured) {
        respond(400, { error: { code: "invalid_key" } });
        return;
      }
    } else if (!key) {
      respond(400, { error: { code: "invalid_key" } });
      return;
    }
    const update = pending.catch(() => {}).then(async () => {
      const written = await store.write({ userId: USER_ID, service, key, baseUrl, model });
      // 保存即生效：下一次请求会自己读库，这里只把界面显示的可用状态刷新一下。
      if (typeof onChanged === "function") await Promise.resolve(onChanged(service)).catch(() => {});
      return written;
    });
    pending = update;
    try {
      await update;
    } catch (error) {
      // 三种失败要分开：配置非法（400）、旧密文解不开需要重新录入（409 credentials_locked）、
      // 凭据库/钥匙串暂不可用（503，可稍后重试）。设置页按码给不同的恢复路径。
      if (error?.code === "invalid_config") {
        respond(400, { error: { code: "invalid_config" } });
      } else if (error?.code === "credentials_locked") {
        respond(409, { error: { code: "credentials_locked" } });
      } else {
        respond(503, { error: { code: "credentials_unavailable" } });
      }
      return;
    }
    respond(200, await status(session));
  };
}
