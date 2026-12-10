import assert from "node:assert/strict";

export async function within(promise, description) {
  let timer;
  try {
    // 只给失败路径设上界。请求的相对顺序由各场景的屏障决定。
    return await Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new assert.AssertionError({
        message: description, actual: "10 秒内未到达", expected: "到达指定阶段",
      })), 10000);
    })]);
  } finally {
    clearTimeout(timer);
  }
}

export function barrier(description) {
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  return {
    wait: () => within(entered.promise, description),
    release: () => release.resolve(),
    async hold() {
      entered.resolve();
      await release.promise;
    },
  };
}
