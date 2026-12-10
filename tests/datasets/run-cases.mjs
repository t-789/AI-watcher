import { isDeepStrictEqual, inspect } from "node:util";

export function statusOf(error) {
  if (error?.code === "ERR_ASSERTION") return "FAIL";
  if (error?.code === "DATASET_NOT_RUN") return "NOT_RUN";
  if (["EACCES", "EADDRINUSE", "EPERM", "DATASET_ENVIRONMENT"].includes(error?.code) ||
      /listen (?:EACCES|EPERM|EADDRINUSE)|缺少.*(?:puppeteer|API key|凭据)|找不到.*Chrome|DevTools.*超时|配置.*模型凭据/i.test(error?.message ?? "")) {
    return "BLOCKED";
  }
  return "ENTRY_ERROR";
}

export async function runCases(cases, check = (entry) => entry.check()) {
  const results = [];
  for (const entry of cases) {
    try {
      const observation = await check(entry);
      results.push({ ...entry, status: "PASS", observation });
    } catch (error) {
      results.push({ ...entry, status: statusOf(error), error });
    }
  }
  return results;
}

export function printResults(results) {
  for (const { id, title, status, error, observation } of results) {
    console.log(status + " " + id + " " + title);
    if (typeof observation === "string" && observation) console.log("  " + observation);
    if (!error) continue;
    console.log("  " + (error.message ?? String(error)));
    if (Object.hasOwn(error, "actual") && Object.hasOwn(error, "expected") && !isDeepStrictEqual(error.actual, error.expected)) {
      console.log("  预期 " + inspect(error.expected) + "，实际 " + inspect(error.actual));
    }
  }
  const count = (status) => results.filter((result) => result.status === status).length;
  console.log("合计 " + results.length + " 条，通过 " + count("PASS") + "，断言失败 " + count("FAIL") +
    "，入口故障 " + count("ENTRY_ERROR") + "，环境阻塞 " + count("BLOCKED") + "，未执行 " + count("NOT_RUN"));
  if (count("FAIL") > 0) return 1;
  return count("PASS") === 0 || count("PASS") !== results.length ? 2 : 0;
}
