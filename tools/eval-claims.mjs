// 断言评测：严格原句匹配；失败仍计召回分母；空目录或错误标签退出失败。
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createAI } from "../src/server/ai.js";
import { readCases, validateClaimCases, scoreClaims, summarizeClaims, fraction } from "./lib/verify-eval.mjs";
const args = process.argv.slice(2);
let dir = resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures/verify-eval");
let check = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--check") check = true;
  else if (args[i] === "--dir" && args[i + 1] && !args[i + 1].startsWith("--")) dir = resolve(args[++i]);
  else throw new Error(`未知或缺值参数：${args[i]}`);
}
const rows = validateClaimCases(readCases(dir));
console.log(`格式检查通过：${rows.length} 条（不代表准确率通过）`);
if (check) process.exit(0);
// 测评脚本自己显式读环境变量；产品运行时只从「服务连接」的凭据库取 Key。
const ai = createAI({ apiKey: String(process.env.DEEPSEEK_API_KEY ?? "").trim() });
if (ai.mode === "degraded") throw new Error("没有 DEEPSEEK_API_KEY，模型评测未执行");
const results = [];
for (const row of rows) {
  const output = await ai.extractClaims(row);
  const score = scoreClaims(row, output);
  results.push({ id: row.id, score });
  if (!score.exact) console.log(JSON.stringify({ id: row.id, ...score }));
}
const total = summarizeClaims(results);
console.log(`抽取严格召回：${fraction(total.hits, total.expected)}；严格精确率：${fraction(total.hits, total.returned)}；观点混入：${fraction(total.opinion_leaks, total.returned)}`);
console.log(`失败/降级 ${total.degraded}/${rows.length}；模型逻辑请求 ${ai.stats().requests}；这里只评抽取，不评选择器、检索与最终真伪。`);
process.exitCode = total.degraded ? 2 : total.exact < total.samples ? 1 : 0;
