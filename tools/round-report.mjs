// 轮次诊断：只读打印最近几轮核验的记账（含正文补查的 pages/ok_pages/changed/items）。
// 用法：node tools/round-report.mjs <data-dir 或 aiwatcher.db 路径> [--limit 5]
// 只读打开数据库；不启动服务、不联网、不改任何数据。
import { DatabaseSync } from "node:sqlite";
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const target = args.find((arg) => !arg.startsWith("--"));
if (!target) throw new Error("用法：node tools/round-report.mjs <data-dir 或 aiwatcher.db 路径> [--limit 5]");
const limitAt = args.indexOf("--limit");
const limit = limitAt >= 0 ? Math.max(1, Math.min(50, Number(args[limitAt + 1]) || 5)) : 5;
const dbPath = statSync(target).isDirectory() ? join(target, "aiwatcher.db") : target;
if (!existsSync(dbPath)) throw new Error("找不到数据库：" + dbPath);

const db = new DatabaseSync(dbPath, { readOnly: true });
const rows = db.prepare("select payload, at from debug_records where kind='verify_round' order by rowid desc limit ?").all(limit);
if (!rows.length) console.log("没有轮次记录。");
for (const row of rows) {
  const round = JSON.parse(row.payload);
  const at = new Date(Number(round.at ?? row.at)).toISOString();
  console.log("\n[" + at + "] " + (round.trigger ?? "-") + " / " + (round.status ?? "-") +
    " · 断言 " + (round.claim_count ?? 0) + " · 已核 " + (round.checked ?? 0) + " · 复用 " + (round.reused ?? 0) +
    (round.errors?.length ? " · 错误 " + round.errors.join(",") : ""));
  if (round.title) console.log("  标题：" + round.title);
  const body = round.body_fetch;
  if (!body) console.log("  正文补查：未记录（本轮版本未启用或未运行）");
  else if (body.enabled === false) console.log("  正文补查：关闭（VERIFY_FETCH_BODY 未启用）");
  else {
    console.log("  正文补查：页 " + body.pages + "/" + body.limit_pages + " · 成功 " + body.ok_pages + " · 改变立场 " + body.changed + " · 耗时 " + body.elapsed_ms + "ms");
    for (const item of body.items ?? []) {
      console.log("    - " + (item.source_id ?? "-") + " " + (item.url ?? "") + " → " + (item.outcome ?? "-") +
        (item.reason ? "（" + item.reason + "）" : "") + (Number.isInteger(item.paragraph_index) ? " · 第 " + (item.paragraph_index + 1) + " 段" : "") +
        (item.from_cache ? " · 缓存" : ""));
    }
  }
  if (Array.isArray(round.gaps) && round.gaps.length) console.log("  缺口：" + JSON.stringify(round.gaps.slice(0, 3)));
}
console.log("\n数据库：" + dbPath + "（只读）");
