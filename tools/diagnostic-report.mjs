// 从用户自行导出的 JSONL 生成摘要，不启动服务，不修改数据库。
import { readFileSync } from "node:fs";
import { diagnosticReport } from "../src/server/diagnostics.js";
if (!process.argv[2]) throw new Error("用法：node tools/diagnostic-report.mjs <导出.jsonl>；报告写到标准输出");
const rows = readFileSync(process.argv[2], "utf8").split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
console.log(diagnosticReport({ items: rows.filter((r) => r.type === "item"), visits: rows.filter((r) => r.type === "visit"), records: rows.filter((r) => r.type === "debug") }));
