// R1 正文修复：GB18030 乱码页重抓并重解码；验证码/反爬页标记为 blocked_captcha。
// 只读写 datasets 的 bodies/ 与 bodies/index.json，不碰根级 tools/、src/。
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPageReader } from "../../../../src/server/search.js";
import { bodyUrlSha1, normaliseBodyUrl } from "../../../../tools/lib/locked-input-v2.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const BODIES = join(DIR, "bodies");
const INDEX = join(BODIES, "index.json");
const argv = process.argv.slice(2);
const DRY = argv.includes("--dry");
const CAPTCHA = new Set([
  "0b1672ef78d343bff526635b106c1c29dd058997",
  "38b4d745501d673f4e83a590f2f920468e4598f3",
  "6f8460b670bd9505d401afc7ab8b409bebce8a3e",
  "b393129d0350df713ac786cabc580541de2bebff",
]);

const sha256 = (t) => createHash("sha256").update(t).digest("hex");
const ffCount = (paras) => (paras.join("").match(/\uFFFD/g) ?? []).length;
const cjkCount = (paras) => (paras.join("").match(/[\u4e00-\u9fff]/g) ?? []).length;

const index = JSON.parse(readFileSync(INDEX, "utf8"));
const garbled = [];
for (const name of (await import("node:fs")).readdirSync(BODIES)) {
  if (!name.endsWith(".json") || name === "index.json") continue;
  const rec = JSON.parse(readFileSync(join(BODIES, name), "utf8"));
  const bad = rec.ok === true && ffCount(rec.paragraphs ?? []) >= 20;
  if (bad || rec.reason === "garbled_encoding") garbled.push(name.replace(/\.json$/, ""));
}
console.log("待处理：" + garbled.length + " 份乱码 · " + CAPTCHA.size + " 份验证码/反爬");

// 让产品读取器按 GB18030 解码：把响应体解码成字符串后用 charset=utf-8 回给读取器
const gbFetch = async (url, init) => {
  const res = await fetch(url, { ...init, headers: { ...(init?.headers ?? {}), "user-agent": "Mozilla/5.0" } });
  const buf = Buffer.from(await res.arrayBuffer());
  const ct = res.headers.get("content-type") ?? "";
  const text = new TextDecoder("gb18030").decode(buf);
  return new Response(text, { status: res.status, headers: { "content-type": ct.replace(/charset=[^;]+/i, "") + "; charset=utf-8" } });
};
const reader = createPageReader({ lookupImpl: async (host) => {
  const r = await fetch("https://dns.alidns.com/resolve?name=" + encodeURIComponent(host) + "&type=A", { headers: { accept: "application/dns-json" } });
  const b = await r.json();
  const a = (b.Answer ?? []).filter((x) => x.type === 1).map((x) => ({ address: x.data, family: 4 }));
  if (!a.length) throw new Error("DoH 解析失败 " + host);
  return a;
}, fetchImpl: gbFetch });

let fixed = 0, failed = 0;
for (const name of garbled) {
  const path = join(BODIES, name + ".json");
  const rec = JSON.parse(readFileSync(path, "utf8"));
  if (DRY) { console.log("  [dry] 将重抓 " + rec.url.slice(0, 60)); continue; }
  let out = null;
  try { out = await reader.read(rec.url); } catch (e) { out = { ok: false, reason: "fetch_error:" + e.message, paragraphs: [] }; }
  const paras = ((out?.ok ? out.paragraphs : []) ?? []).map((x) => (typeof x === "string" ? x : String(x?.text ?? ""))).filter((x) => x.trim());
  const good = out?.ok && ffCount(paras) === 0 && cjkCount(paras) >= 50;
  if (good) {
    const next = { ...rec, ok: true, http_status: out.http_status ?? 200, reason: null, paragraphs: paras, sha256: sha256(JSON.stringify(paras)), bytes: JSON.stringify(paras).length, captured_at: new Date().toISOString().replace(/\.\d{3}Z$/, "Z") };
    writeFileSync(path, JSON.stringify(next, null, 2) + "\n");
    const row = index.find((r) => r.url_sha1 === name);
    if (row) { row.ok = true; row.reason = null; row.paragraph_count = paras.length; row.sha256 = next.sha256; }
    fixed += 1;
    console.log("  修复 " + rec.url.slice(0, 56) + " → 段落 " + paras.length + " · CJK " + cjkCount(paras));
  } else {
    const next = { ...rec, ok: false, reason: "garbled_encoding", paragraphs: [], sha256: null };
    writeFileSync(path, JSON.stringify(next, null, 2) + "\n");
    const row = index.find((r) => r.url_sha1 === name);
    if (row) { row.ok = false; row.reason = "garbled_encoding"; row.paragraph_count = 0; row.sha256 = null; }
    failed += 1;
    console.log("  无法恢复（标记 ok=false）" + rec.url.slice(0, 56) + " · " + (out?.reason ?? "utf8_only"));
  }
}
for (const sha of CAPTCHA) {
  const path = join(BODIES, sha + ".json");
  if (!existsSync(path)) continue;
  const rec = JSON.parse(readFileSync(path, "utf8"));
  if (DRY) { console.log("  [dry] 将标记验证码 " + rec.url.slice(0, 60)); continue; }
  writeFileSync(path, JSON.stringify({ ...rec, ok: false, reason: "blocked_captcha", paragraphs: [], sha256: null }, null, 2) + "\n");
  const row = index.find((r) => r.url_sha1 === sha);
  if (row) { row.ok = false; row.reason = "blocked_captcha"; row.paragraph_count = 0; row.sha256 = null; }
}
if (!DRY) {
  // 悬空指针清理：索引里指向不存在文件的记录剔除
  const names = new Set((await import("node:fs")).readdirSync(BODIES).filter((n) => n.endsWith(".json") && n !== "index.json").map((n) => n.replace(/\.json$/, "")));
  const alive = index.filter((r) => names.has(r.url_sha1));
  writeFileSync(INDEX, JSON.stringify(alive, null, 2) + "\n");
  console.log("完成：修复 " + fixed + " · 标记不可用 " + failed + " · 索引 " + index.length + " → " + alive.length);
}
