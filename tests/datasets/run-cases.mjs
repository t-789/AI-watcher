import { isDeepStrictEqual, inspect } from "node:util";

export async function runCases(cases, check = (entry) => entry.check()) {
  const results = [];
  for (const entry of cases) {
    try {
      const observation = await check(entry);
      results.push({ ...entry, status: "PASS", observation });
    } catch (error) {
      const status = error?.code === "ERR_ASSERTION" ? "FAIL" : "BLOCKED";
      results.push({ ...entry, status, error });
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
  console.log("合计 " + results.length + " 条，通过 " + count("PASS") + "，失败 " + count("FAIL") + "，阻塞 " + count("BLOCKED"));
  if (count("FAIL") > 0) return 1;
  return count("BLOCKED") > 0 || results.length === 0 ? 2 : 0;
}
