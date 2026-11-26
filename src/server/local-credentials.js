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
  store, log = () => {}, now = () => Date.now(), onSaved = null,
  pairingTtlMs = 10 * 60 * 1000, sessionTtlMs = 30 * 24 * 60 * 60 * 1000,
} = {}) {
  let pairing = null;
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
    return { ...state, available, editable: available && Boolean(session) };
  }

  async function status(session) {
    const providers = {};
    for (const service of PROVIDERS) providers[service] = await providerStatus(service, session);
    return {
      available: providers.model.available,
      paired: Boolean(session),
      session: session ? { expires_at: session.expires_at } : null,
      pairing: session ? null : pairingState(),
      providers,
    };
  }

  async function sessionOf(req, extensionId) {
    const token = typeof req.headers["x-ai-watcher-session"] === "string" ? req.headers["x-ai-watcher-session"].trim() : "";
    if (!token) return null;
    try {
      const found = await store.verifySession({ token, extensionId });
      return found ? { token, expires_at: found.expires_at ?? null } : null;
    } catch {
      return null;
    }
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
    if (action === "status") {
      respond(200, await status(await sessionOf(req, extensionId)));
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
    const session = await sessionOf(req, extensionId);
    if (!session) {
      respond(401, { error: { code: "session_invalid" } });
      return;
    }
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
      if (typeof onSaved === "function") await Promise.resolve(onSaved(service)).catch(() => {});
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
