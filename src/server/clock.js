// 真实采集用系统时钟；演示显式冻结在数据末尾，避免固定 fixture 随日历过期。
export function createClock({ mode = "real", latest = null, realNow = () => Date.now() } = {}) {
  if (mode === "real") return { mode, now: realNow };
  if (mode !== "dataset") throw new Error("--clock 只支持 real 或 dataset");
  if (!Number.isFinite(latest)) throw new Error("--clock dataset 需要有时间戳的数据；请先在独立 --data-dir 中 --replay --seed");
  // 窗口为 [start, end)，加 1ms 才能包含最后一条观测。
  const anchor = latest + 1;
  return { mode, now: () => anchor };
}
