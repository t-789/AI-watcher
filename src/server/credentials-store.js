import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DEFAULT_MODEL_BASE_URL, DEFAULT_MODEL_NAME, normaliseModelBaseUrl } from "./model-endpoint.js";

// 凭据库：每个服务数据目录内单设 credentials.sqlite，与浏览数据、导出、回放库隔离。
// 数据密钥（32 字节，随机）只交给当前 OS 用户的保护机制保管，绝不落盘、绝不进日志；
// 库里只存 AES-256-GCM 的密文、nonce 与 tag。
const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS credentials (",
  "  user_id TEXT NOT NULL, service TEXT NOT NULL, base_url TEXT, model TEXT,",
  "  key_cipher BLOB NOT NULL, key_nonce BLOB NOT NULL, key_tag BLOB NOT NULL,",
  "  encryption_version INTEGER NOT NULL, version INTEGER NOT NULL, updated_at INTEGER NOT NULL,",
  "  PRIMARY KEY (user_id, service)",
  ");",
  "CREATE TABLE IF NOT EXISTS migration (",
  "  name TEXT PRIMARY KEY, version INTEGER NOT NULL, applied_at INTEGER NOT NULL",
  ");",
  "CREATE TABLE IF NOT EXISTS sessions (",
  "  user_id TEXT NOT NULL, token_hash TEXT PRIMARY KEY, extension_id TEXT NOT NULL,",
  "  created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER",
  ");",
].join("\n");

const FILE_NAME = "credentials.sqlite";
const ENCRYPTION_VERSION = 1;
const CIPHER = "aes-256-gcm";
const DATA_KEY_BYTES = 32;
const NONCE_BYTES = 12;
const SERVICES = ["model", "search"];
const KEY_RE = /^[!-~]{1,512}$/;
const DEFAULT_USER_ID = "local";
const MIGRATION_NAME = "legacy-credentials";
const MIGRATION_VERSION = 1;
const DEFAULT_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const DATA_KEY_NAME = "data-key";
const KEYRING_SERVICE = "ai-watcher-credentials";
const KEYRING_LABEL = "AI Watcher 凭据数据密钥";

// 可恢复的凭据错误：code 只有三种，界面按它决定"重试 / 重新配对 / 让用户改配置"。
export class CredentialError extends Error {
  constructor(code, cause) {
    super("凭据操作失败：" + code);
    this.name = "CredentialError";
    this.code = code;
    if (cause !== undefined) this.cause = cause;
  }
}

const toCredentialError = (error) =>
  error instanceof CredentialError ? error : new CredentialError("credentials_unavailable", error);

// 系统钥匙串：只保管数据密钥，不接触用户 Key。
// 返回的 { available(), read(), write(secret) } 是全部契约；测试注入内存替身即可，绝不触碰真实钥匙串。
function keyringAccount(dataDir) {
  return createHash("sha256").update(String(dataDir)).digest("hex");
}

function runProcess(command, args, { input = null, timeoutMs = 8000 } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: [input === null ? "ignore" : "pipe", "pipe", "pipe"] });
    let stdout = "";
    // stderr 也要留：secret-tool 查询失败与「查无条目」退出码相同（都是 1），
    // 只有「是否产生错误诊断」能把两者分开。
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("系统钥匙串操作超时"));
    }, timeoutMs);
    child.stdout.setEncoding("utf8").on("data", (chunk) => { stdout += chunk; });
    child.stderr?.setEncoding("utf8").on("data", (chunk) => { stderr += chunk; });
    child.stdin?.on("error", () => {});
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
    if (input !== null) child.stdin.end(input);
  });
}

// Windows：DPAPI。加密后的数据密钥写在当前用户注册表，密钥经标准输入传入，不出现在命令行。
const DPAPI_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
$path = 'Software\AIWatcher\Credentials\' + $request.scope
if ($request.operation -eq 'load') {
  $value = $null
  $stored = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($path)
  try {
    if ($stored) { $value = $stored.GetValue($request.name) }
  } finally {
    if ($stored) { $stored.Dispose() }
  }
  if ($value) {
    $protected = ConvertTo-SecureString $value
    [Console]::Write(([System.Net.NetworkCredential]::new('', $protected)).Password)
  }
} else {
  $protected = ConvertTo-SecureString $request.secret -AsPlainText -Force
  $encrypted = ConvertFrom-SecureString $protected
  $stored = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($path)
  try {
    $stored.SetValue($request.name, $encrypted, [Microsoft.Win32.RegistryValueKind]::String)
  } finally {
    $stored.Dispose()
  }
}
`;

function windowsKeyring(dataDir) {
  const scope = keyringAccount(dataDir);
  const shell = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  async function run(request) {
    const { code, stdout } = await runProcess(shell, ["-NoProfile", "-NonInteractive", "-Command", DPAPI_SCRIPT],
      { input: JSON.stringify({ scope, ...request }) });
    if (code !== 0) throw new Error("系统钥匙串操作失败");
    return stdout;
  }
  return {
    available: () => existsSync(shell),
    async read() {
      const secret = (await run({ operation: "load", name: DATA_KEY_NAME })).trim();
      return secret || null;
    },
    async write(secret) {
      await run({ operation: "save", name: DATA_KEY_NAME, secret });
    },
  };
}

// macOS：写入命令走 security 的交互模式，数据密钥经标准输入传入。
// 不放进命令行参数——同机进程可以从进程列表里读到 argv。
export function darwinKeyringWriteCommand(account, secret) {
  const quote = (value) => '"' + String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
  return {
    args: ["-i"],
    input: "add-generic-password -s " + quote(KEYRING_SERVICE) + " -a " + quote(account) + " -w " + quote(secret) + " -U\n",
  };
}

// security 的退出码：0 取到、44 = errSecItemNotFound（条目确实不存在）、其它 = 读取失败。
// 这个区分很关键：把临时失败当成「条目没了」，随后的写入会生成新数据密钥，
// 把共用同一把密钥的另一项服务也无法解开。
export const KEYCHAIN_ITEM_NOT_FOUND = 44;

export function darwinKeyring(dataDir, run = runProcess) {
  const account = keyringAccount(dataDir);
  const security = "/usr/bin/security";
  return {
    available: () => existsSync(security),
    async read() {
      const { code, stdout } = await run(security, ["find-generic-password", "-s", KEYRING_SERVICE, "-a", account, "-w"]);
      if (code === KEYCHAIN_ITEM_NOT_FOUND) return null;
      if (code !== 0) throw new Error("系统钥匙串读取失败（退出码 " + code + "）");
      const secret = stdout.trim();
      return secret || null;
    },
    async write(secret) {
      const command = darwinKeyringWriteCommand(account, secret);
      const { code } = await run(security, command.args, { input: command.input });
      if (code !== 0) throw new Error("系统钥匙串写入失败");
    },
  };
}

function resolveExecutable(name) {
  const path = process.env.PATH ?? "";
  for (const dir of path.split(":")) {
    if (!dir) continue;
    const candidate = join(dir, name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

// secret-tool：1 = 没有这条，其它非零 = 读取失败（同样是「缺失」与「失败」必须分开）。
export const SECRET_TOOL_ITEM_NOT_FOUND = 1;

export function linuxKeyring(dataDir, run = runProcess) {
  const account = keyringAccount(dataDir);
  const attributes = ["service", KEYRING_SERVICE, "account", account];
  const command = () => resolveExecutable("secret-tool") ?? "secret-tool";
  return {
    available: () => resolveExecutable("secret-tool") !== null,
    async read() {
      const { code, stdout, stderr } = await run(command(), ["lookup", ...attributes]);
      if (code === 0) {
        const secret = stdout.trim();
        return secret || null;
      }
      // libsecret 的 lookup 两种情形都退出 1：查无条目时静默退出，查询失败时往 stderr 写字。
      // 只有「没有诊断」才能当条目不存在——否则临时故障会被当成丢失而轮换共用数据密钥。
      if (code === SECRET_TOOL_ITEM_NOT_FOUND && !String(stderr ?? "").trim()) return null;
      throw new Error("系统钥匙串读取失败（退出码 " + code + "）");
    },
    async write(secret) {
      const { code } = await run(command(), ["store", "--label", KEYRING_LABEL, ...attributes], { input: secret });
      if (code !== 0) throw new Error("系统钥匙串写入失败");
    },
  };
}

function platformKeyring(platform, dataDir) {
  if (platform === "win32") return windowsKeyring(dataDir);
  if (platform === "darwin") return darwinKeyring(dataDir);
  if (platform === "linux") return linuxKeyring(dataDir);
  return null;
}

// 注入的替身只需要 read/write，available 可选。
function normaliseKeyring(ring) {
  if (!ring) return null;
  if (typeof ring.read !== "function" || typeof ring.write !== "function") throw new CredentialError("invalid_config");
  return {
    available: typeof ring.available === "function" ? () => Boolean(ring.available()) : () => true,
    read: () => ring.read(),
    write: (secret) => ring.write(secret),
  };
}

const credentialAad = (userId, service, baseUrl) =>
  JSON.stringify({ user_id: userId, service, base_url: baseUrl ?? null, encryption_version: ENCRYPTION_VERSION });

function encryptKey(dataKey, plaintext, aad) {
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv(CIPHER, dataKey, nonce);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return { ciphertext, nonce, tag: cipher.getAuthTag() };
}

// 认证数据绑定用户、服务与目的地址：换地址的密文无法在新地址下通过校验。
function decryptKey(dataKey, row) {
  const decipher = createDecipheriv(CIPHER, dataKey, Buffer.from(row.key_nonce));
  decipher.setAAD(Buffer.from(credentialAad(row.user_id, row.service, row.base_url), "utf8"));
  decipher.setAuthTag(Buffer.from(row.key_tag));
  return Buffer.concat([decipher.update(Buffer.from(row.key_cipher)), decipher.final()]).toString("utf8");
}

export function createCredentialStore({ dataDir, platform = process.platform, keyring = null, now = () => Date.now() } = {}) {
  if (typeof dataDir !== "string" || !dataDir) throw new CredentialError("invalid_config");
  if (typeof now !== "function") throw new CredentialError("invalid_config");
  mkdirSync(dataDir, { recursive: true });

  const db = new DatabaseSync(join(dataDir, FILE_NAME));
  db.exec("PRAGMA journal_mode = WAL");
  db.exec("PRAGMA busy_timeout = 2000");
  db.exec(SCHEMA);

  const ring = keyring ? normaliseKeyring(keyring) : platformKeyring(platform, dataDir);
  const stmts = {
    selectCredential: db.prepare("SELECT * FROM credentials WHERE user_id = ? AND service = ?"),
    putCredential: db.prepare(
      "INSERT INTO credentials (user_id,service,base_url,model,key_cipher,key_nonce,key_tag,encryption_version,version,updated_at) " +
      "VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(user_id,service) DO UPDATE SET " +
      "base_url=excluded.base_url, model=excluded.model, key_cipher=excluded.key_cipher, key_nonce=excluded.key_nonce, " +
      "key_tag=excluded.key_tag, encryption_version=excluded.encryption_version, version=excluded.version, updated_at=excluded.updated_at",
    ),
    deleteCredential: db.prepare("DELETE FROM credentials WHERE user_id = ? AND service = ?"),
    selectMigration: db.prepare("SELECT version FROM migration WHERE name = ?"),
    putMigration: db.prepare(
      "INSERT INTO migration (name,version,applied_at) VALUES (?,?,?) " +
      "ON CONFLICT(name) DO UPDATE SET version=excluded.version, applied_at=excluded.applied_at",
    ),
    insertSession: db.prepare(
      "INSERT INTO sessions (user_id,token_hash,extension_id,created_at,expires_at,revoked_at) VALUES (?,?,?,?,?,NULL)",
    ),
    selectSession: db.prepare("SELECT * FROM sessions WHERE token_hash = ?"),
    revokeSession: db.prepare("UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL"),
  };

  // 同一实例内的写操作串行：数据密钥只在首次写入时生成，并发写不能各自造一把。
  let queue = Promise.resolve();
  function serialise(task) {
    const run = queue.catch(() => {}).then(task);
    queue = run.catch(() => {});
    return run;
  }

  function transaction(task) {
    let open = false;
    try {
      db.exec("BEGIN IMMEDIATE");
      open = true;
      const result = task();
      db.exec("COMMIT");
      open = false;
      return result;
    } catch (error) {
      if (open) {
        try { db.exec("ROLLBACK"); } catch { /* 回滚失败不影响抛出原因 */ }
      }
      throw error;
    }
  }

  // 数据密钥只从系统钥匙串取。读取报错与"条目真的不在了"必须分开：
  // 报错可能是临时故障，不生成新密钥；读到空说明条目已丢失，此时才允许新建——
  // 否则数据密钥一旦丢失，用户重新录入 Key 也永远修不回来。
  async function dataKey({ allowCreate }) {
    if (!ring) throw new CredentialError("credentials_unavailable");
    let secret;
    try {
      secret = await ring.read();
    } catch (error) {
      throw new CredentialError("credentials_unavailable", error);
    }
    if (secret) {
      const key = Buffer.from(String(secret).trim(), "base64");
      if (key.length !== DATA_KEY_BYTES) throw new CredentialError("credentials_locked");
      return key;
    }
    // 旧密文本来已经解不开；新建只用于重写本次录入的那一行，其它行继续如实报 locked。
    if (!allowCreate) throw new CredentialError("credentials_locked");
    const fresh = randomBytes(DATA_KEY_BYTES);
    try {
      await ring.write(fresh.toString("base64"));
    } catch (error) {
      throw new CredentialError("credentials_unavailable", error);
    }
    return fresh;
  }

  function assertService(service) {
    if (!SERVICES.includes(service)) throw new CredentialError("invalid_config");
  }

  function assertUser(userId) {
    if (typeof userId !== "string" || !userId.trim() || userId.length > 128) throw new CredentialError("invalid_config");
  }

  function rowOf(userId, service) {
    return stmts.selectCredential.get(userId, service) ?? null;
  }

  const tokenHash = (token) => createHash("sha256").update(token).digest("hex");

  return {
    available() {
      return Boolean(ring) && ring.available();
    },

    async read({ userId = DEFAULT_USER_ID, service } = {}) {
      assertService(service);
      assertUser(userId);
      const row = rowOf(userId, service);
      if (!row) return null;
      const key = await dataKey({ allowCreate: false });
      try {
        return { key: decryptKey(key, row), baseUrl: row.base_url ?? null, model: row.model ?? null, version: row.version };
      } catch (error) {
        throw new CredentialError("credentials_locked", error);
      }
    },

    // 只回报状态、不交出明文的探测：数据密钥丢失、密文损坏、AAD 不符都收敛成 "locked"，
    // 让界面能显示"已保存但当前解不开"，而不是把已配置的行误显示成可用的。
    // 删除一条服务的配置：只删这一行，不动另一项服务，也不轮换数据密钥。
    // 不需要解密，所以「本机密钥不可用」时同样可以删——这是坏状态下的出口。
    async clear({ userId = DEFAULT_USER_ID, service } = {}) {
      assertService(service);
      assertUser(userId);
      return serialise(async () => {
        try {
          const result = stmts.deleteCredential.run(userId, service);
          return { cleared: Number(result.changes) > 0 };
        } catch (error) {
          throw toCredentialError(error);
        }
      });
    },

    async probe({ userId = DEFAULT_USER_ID, service } = {}) {
      assertService(service);
      assertUser(userId);
      const row = rowOf(userId, service);
      if (!row) return "missing";
      try {
        decryptKey(await dataKey({ allowCreate: false }), row);
        return "ok";
      } catch {
        return "locked";
      }
    },

    async write({ userId = DEFAULT_USER_ID, service, key, baseUrl = null, model = null } = {}) {
      assertService(service);
      assertUser(userId);
      const supplied = typeof key === "string" ? key.trim() : "";
      if (supplied && !KEY_RE.test(supplied)) throw new CredentialError("invalid_config");

      let storedBaseUrl = null;
      let storedModel = null;
      if (service === "search") {
        // 检索服务地址固定，只接受 Key。
        if (baseUrl != null && baseUrl !== "" || model != null && model !== "") throw new CredentialError("invalid_config");
      } else {
        const endpoint = normaliseModelBaseUrl(baseUrl);
        if (!endpoint.ok) throw new CredentialError("invalid_config");
        const name = typeof model === "string" ? model.trim() : "";
        if (!name || name.length > 128) throw new CredentialError("invalid_config");
        storedBaseUrl = endpoint.base_url;
        storedModel = name;
      }

      return serialise(async () => {
        const existing = rowOf(userId, service);
        const aad = credentialAad(userId, service, storedBaseUrl);
        let sealed;
        if (supplied) {
          sealed = encryptKey(await dataKey({ allowCreate: true }), supplied, aad);
        } else {
          // 空 Key 表示"沿用已保存的 Key"，只有同一服务地址下才允许：认证数据不变才解得开。
          if (!existing) throw new CredentialError("invalid_config");
          if ((existing.base_url ?? null) !== storedBaseUrl) throw new CredentialError("invalid_config");
          // 数据密钥丢了还"沿用旧 Key"是空转：先试解一次，解不开就如实报 locked，
          // 而不是返回一个成功版本号让用户以为已经修好。
          // 但读取钥匙串本身失败要保留 credentials_unavailable（让用户重试），
          // 不能混成"需要重新录入 Key"——那个提示会把临时故障说成永久问题。
          const currentDataKey = await dataKey({ allowCreate: false });
          try {
            decryptKey(currentDataKey, existing);
          } catch {
            throw new CredentialError("credentials_locked");
          }
          sealed = { ciphertext: Buffer.from(existing.key_cipher), nonce: Buffer.from(existing.key_nonce), tag: Buffer.from(existing.key_tag) };
        }
        try {
          return transaction(() => {
            const current = rowOf(userId, service);
            const version = (current?.version ?? 0) + 1;
            stmts.putCredential.run(userId, service, storedBaseUrl, storedModel, sealed.ciphertext, sealed.nonce, sealed.tag,
              ENCRYPTION_VERSION, version, now());
            return { version };
          });
        } catch (error) {
          throw toCredentialError(error);
        }
      });
    },

    status({ userId = DEFAULT_USER_ID, service } = {}) {
      assertService(service);
      assertUser(userId);
      const row = rowOf(userId, service);
      if (!row) return { configured: false, version: 0, baseUrl: null, model: null, updated_at: null };
      return { configured: true, version: row.version, baseUrl: row.base_url ?? null, model: row.model ?? null, updated_at: row.updated_at };
    },

    // loader 由调用方注入（旧 Windows 凭据或离线测试替身），返回 {deepseek?, bocha?}。
    // 事务内写入并解密核对，成功后记录迁移版本；失败整体回滚，可重试。
    async migrateLegacy(loader) {
      const applied = stmts.selectMigration.get(MIGRATION_NAME);
      if (applied && applied.version >= MIGRATION_VERSION) return { migrated: [], version: applied.version };
      if (typeof loader !== "function") throw new CredentialError("invalid_config");
      let legacy;
      try {
        legacy = await loader();
      } catch (error) {
        throw new CredentialError("credentials_unavailable", error);
      }
      if (!legacy || typeof legacy !== "object") throw new CredentialError("credentials_unavailable");

      const deepseek = typeof legacy.deepseek === "string" ? legacy.deepseek.trim() : "";
      const bocha = typeof legacy.bocha === "string" ? legacy.bocha.trim() : "";
      const planned = [];
      if (deepseek && KEY_RE.test(deepseek)) {
        planned.push({ service: "model", key: deepseek, baseUrl: DEFAULT_MODEL_BASE_URL, model: DEFAULT_MODEL_NAME });
      }
      if (bocha && KEY_RE.test(bocha)) planned.push({ service: "search", key: bocha, baseUrl: null, model: null });

      return serialise(async () => {
        const pending = planned.filter((entry) => !rowOf(DEFAULT_USER_ID, entry.service));
        if (pending.length === 0) {
          transaction(() => {
            stmts.putMigration.run(MIGRATION_NAME, MIGRATION_VERSION, now());
          });
          return { migrated: [], version: MIGRATION_VERSION };
        }
        const key = await dataKey({ allowCreate: true });
        const sealed = pending.map((entry) => ({
          entry,
          sealed: encryptKey(key, entry.key, credentialAad(DEFAULT_USER_ID, entry.service, entry.baseUrl)),
        }));
        try {
          return transaction(() => {
            const migrated = [];
            for (const { entry, sealed: blob } of sealed) {
              if (rowOf(DEFAULT_USER_ID, entry.service)) continue;
              stmts.putCredential.run(DEFAULT_USER_ID, entry.service, entry.baseUrl, entry.model,
                blob.ciphertext, blob.nonce, blob.tag, ENCRYPTION_VERSION, 1, now());
              // 解密核对：写进去的东西必须解得回同一个 Key，否则整批回滚。
              const written = rowOf(DEFAULT_USER_ID, entry.service);
              if (decryptKey(key, written) !== entry.key) throw new CredentialError("credentials_locked");
              migrated.push(entry.service);
            }
            stmts.putMigration.run(MIGRATION_NAME, MIGRATION_VERSION, now());
            return { migrated, version: MIGRATION_VERSION };
          });
        } catch (error) {
          throw toCredentialError(error);
        }
      });
    },

    createSession({ userId, extensionId, ttlMs = DEFAULT_SESSION_TTL_MS } = {}) {
      assertUser(userId);
      if (typeof extensionId !== "string" || !extensionId.trim() || extensionId.length > 128) {
        throw new CredentialError("invalid_config");
      }
      if (typeof ttlMs !== "number" || !Number.isFinite(ttlMs) || ttlMs <= 0 || ttlMs > MAX_SESSION_TTL_MS) {
        throw new CredentialError("invalid_config");
      }
      const token = randomBytes(32).toString("base64url");
      const createdAt = now();
      const expiresAt = createdAt + Math.floor(ttlMs);
      try {
        stmts.insertSession.run(userId, tokenHash(token), extensionId, createdAt, expiresAt);
      } catch (error) {
        throw toCredentialError(error);
      }
      return { token, expires_at: expiresAt };
    },

    // 令牌只以 sha256 摘要入库；过期、撤销、扩展身份不符一律判无效。
    verifySession({ token, extensionId } = {}) {
      if (typeof token !== "string" || !token) return null;
      if (typeof extensionId !== "string" || !extensionId) return null;
      const row = stmts.selectSession.get(tokenHash(token));
      if (!row) return null;
      if (row.revoked_at != null) return null;
      if (row.expires_at <= now()) return null;
      if (row.extension_id !== extensionId) return null;
      return { userId: row.user_id, extensionId: row.extension_id, expires_at: row.expires_at };
    },

    revokeSession({ token } = {}) {
      if (typeof token !== "string" || !token) return false;
      const result = stmts.revokeSession.run(now(), tokenHash(token));
      return Number(result.changes) > 0;
    },

    close() {
      db.close();
    },
  };
}
