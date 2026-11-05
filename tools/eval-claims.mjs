// 断言抽取评测：读 fixtures/verify-eval/*.jsonl，跑 ai.extractClaims，统计召回与「观点被当事实」比例。
// 用法：node tools/eval-claims.mjs [--check] [--dir <path>]    --check 只校验格式，不联网。
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createAI } from "../src/server/ai.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const dir = resolve(args.includes("--dir") ? args[args.indexOf("--dir") + 1] : join(ROOT, "fixtures", "verify-eval"));

const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".jsonl")) : [];
const rows = [];
const problems = [];
for (const file of files) {
  readFileSync(join(dir, file), "utf8").split("\n").forEach((line, index) => {
    if (!line.trim()) return;
    const where = file + ":" + (index + 1);
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      problems.push(where + " 不是合法 JSON");
      return;
    }
    if (!row.id || !row.title) problems.push(where + " 缺 id 或 title");
    if (row.expected_claims != null && !Array.isArray(row.expected_claims)) problems.push(where + " expected_claims 必须是数组");
    if (row.opinions != null && !Array.isArray(row.opinions)) problems.push(where + " opinions 必须是数组");
    rows.push(row);
  });
}

if (!rows.length) {
  console.log("没有评测数据：" + dir + "（先按 fixtures/verify-eval/README.md 标注）");
  process.exit(checkOnly ? 0 : 1);
}
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("格式检查通过：" + rows.length + " 条");
if (checkOnly) process.exit(0);

const ai = createAI({});
if (ai.mode === "degraded") {
  console.error("没有 DEEPSEEK_API_KEY，无法评测（可先用 --check）");
  process.exit(1);
}
const overlaps = (a, b) => a.includes(b) || b.includes(a);
let expectedTotal = 0, expectedHit = 0, returned = 0, opinionLeak = 0, opinionTotal = 0, degraded = 0;
for (const row of rows) {
  const out = await ai.extractClaims(row);
  if (out.degraded) {
    degraded += 1;
    continue;
  }
  returned += out.claims.length;
  for (const want of row.expected_claims ?? []) {
    expectedTotal += 1;
    if (out.claims.some((c) => overlaps(c.text, want))) expectedHit += 1;
  }
  for (const op of row.opinions ?? []) opinionTotal += 1;
  for (const claim of out.claims) if ((row.opinions ?? []).some((op) => overlaps(claim.text, op))) opinionLeak += 1;
}
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 + "%" : "n/a");
console.log("评测条数：" + rows.length + "（降级/失败 " + degraded + "），平均每条返回 " + (returned / Math.max(1, rows.length - degraded)).toFixed(2) + " 条断言");
console.log("召回（应抽的被抽到）：" + expectedHit + "/" + expectedTotal + " = " + pct(expectedHit, expectedTotal));
console.log("观点被当事实：" + opinionLeak + " 条（标注的观点共 " + opinionTotal + " 句）；占返回断言 " + pct(opinionLeak, returned) + "（验收线 ≤ 10%）");
console.log("模型请求数：" + ai.stats().requests);
