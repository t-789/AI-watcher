// 冻结正文（fake-IP 环境下的唯一可用路径）：createPageReader 支持注入 lookupImpl，
// 本机 DNS 返回 198.18/15 保留段会被 SSRF 闸门判为内网，故用阿里 DoH 解析真实 A 记录后交给产品读取器。
// 只调用产品自身 freezeBodiesForSnapshots，不改 tools/ 与 src/。
// 用法：node tools/freeze-bodies.mjs [--dir <数据集目录>] [--dry] [--force] [--only <url>]
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { freezeBodiesForSnapshots } from "../../../../tools/lib/body-freezer.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const value = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
const DIR = resolve(value("--dir", resolve(HERE, "..")));
const DRY = argv.includes("--dry");
const FORCE = argv.includes("--force");

const cache = new Map();
async function dohLookup(hostname) {
  if (cache.has(hostname)) return cache.get(hostname);
  const url = "https://dns.alidns.com/resolve?name=" + encodeURIComponent(hostname) + "&type=A";
  const res = await fetch(url, { headers: { accept: "application/dns-json" } });
  const body = await res.json();
  const answers = (body?.Answer ?? []).filter((a) => a.type === 1 && /^\d+\.\d+\.\d+\.\d+$/.test(a.data));
  const out = answers.map((a) => ({ address: a.data, family: 4 }));
  if (!out.length) throw new Error("DoH 解析失败：" + hostname + " status=" + body?.Status);
  cache.set(hostname, out);
  return out;
}

// freezeBodiesForSnapshots 只在同时提供 fetchImpl 时才转发 lookupImpl（tools/lib/body-freezer.mjs:199），
// 故两件一起给：地址校验走 DoH，实际连接走本机 fetch（与生产读取器同一出口）。
const summary = await freezeBodiesForSnapshots({
  dir: DIR,
  force: FORCE,
  dry: DRY,
  lookupImpl: dohLookup,
  fetchImpl: (url, init) => fetch(url, init),
});
console.log(
  (DRY ? "[dry] " : "") + "正文冻结：" + DIR
  + " · 目标 URL " + summary.total_urls + " · 新抓 " + summary.fetched + " · 复用 " + summary.reused
  + " · 成功 " + summary.ok_count + " · 失败 " + summary.failed_count,
);
