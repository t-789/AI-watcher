import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { join } from "node:path";

// 密钥经标准输入传入。Windows 在当前用户下加密，注册表只保存密文。
const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$request = [Console]::In.ReadToEnd() | ConvertFrom-Json
$path = 'Software\AIWatcher\Credentials\' + $request.scope
if ($request.operation -eq 'load') {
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
} else {
  $protected = ConvertTo-SecureString $request.key -AsPlainText -Force
  $encrypted = ConvertFrom-SecureString $protected
  $stored = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey($path)
  try {
    $stored.SetValue($request.provider, $encrypted, [Microsoft.Win32.RegistryValueKind]::String)
  } finally {
    $stored.Dispose()
  }
}
`;

export function createLocalCredentials(dataDir, platform = process.platform) {
  if (platform !== "win32") return null;
  const scope = createHash("sha256").update(dataDir.toLowerCase()).digest("hex");
  const shell = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");

  function run(request) {
    return new Promise((resolve, reject) => {
      const child = spawn(shell, ["-NoProfile", "-NonInteractive", "-Command", SCRIPT],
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
        if (code === 0) resolve(output);
        else reject(new Error("本机凭据操作失败"));
      });
      child.stdin.end(JSON.stringify({ scope, ...request }));
    });
  }
  return {
    async load() { return JSON.parse(await run({ operation: "load" })); },
    async save(provider, key) { await run({ operation: "save", provider, key }); },
  };
}

export function createCredentialHandler({ storage, initial, apply, enabled, canApply }) {
  let pending = Promise.resolve();
  const providers = ["deepseek", "bocha"];
  const saved = Object.fromEntries(providers.map((name) => [name, Boolean(initial?.[name])]));
  const status = () => ({
    available: Boolean(storage),
    providers: Object.fromEntries(providers.map((name) => [name, {
      saved: saved[name], configured: Boolean(enabled(name)), editable: Boolean(storage && canApply(name)),
    }])),
  });
  return async function credentials(req, res) {
    const respond = (code, body) => {
      res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };
    if (req.method !== "POST" || req.headers["x-ai-watcher-settings"] !== "1"
      || (req.headers.origin && !/^chrome-extension:\/\/[a-p]{32}$/.test(req.headers.origin))) {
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
        if (size > 4096) {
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
    if (request?.action === "status") {
      respond(200, status());
      return;
    }
    const provider = request?.provider;
    const key = typeof request?.key === "string" ? request.key.trim() : "";
    if (request?.action !== "save" || !providers.includes(provider) || !/^[!-~]{1,512}$/.test(key)) {
      respond(400, { error: { code: "invalid_key" } });
      return;
    }
    if (!storage || !canApply(provider)) {
      respond(503, { error: { code: "credentials_unavailable" } });
      return;
    }
    const update = pending.catch(() => {}).then(async () => {
      await storage.save(provider, key);
      apply(provider, key);
      saved[provider] = true;
    });
    pending = update;
    try {
      await update;
      respond(200, status());
    } catch {
      respond(503, { error: { code: "credentials_unavailable" } });
    }
  };
}
