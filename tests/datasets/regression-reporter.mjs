export default async function* report(events) {
  for await (const { type, data } of events) {
    if ((type !== "test:pass" && type !== "test:fail") || data.skip || data.todo) continue;
    if (data.details?.type === "suite") continue;
    const error = data.details?.error?.cause ?? data.details?.error;
    yield JSON.stringify({
      name: data.name,
      passed: type === "test:pass",
      code: error?.code,
      message: error?.message,
    }) + "\n";
  }
}
