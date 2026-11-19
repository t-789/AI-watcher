// 可取消等待且不提前释放在途名额；多视角最多占一个网络并发槽。
export function createRequestQueue(max = 2) {
  let active = 0, perspectives = 0;
  const pending = [];
  function pump() {
    while (active < max) {
      const index = pending.findIndex((j) => !j.perspective || perspectives < 1);
      if (index < 0) return;
      const job = pending.splice(index, 1)[0];
      job.signal?.removeEventListener("abort", job.abort);
      if (job.signal?.aborted) { job.reject(job.signal.reason); continue; }
      active += 1; if (job.perspective) perspectives += 1;
      Promise.resolve().then(() => { job.signal?.throwIfAborted(); return job.task(); }).then(job.resolve, job.reject).finally(() => {
        active -= 1; if (job.perspective) perspectives -= 1; pump();
      });
    }
  }
  return (task, { signal, perspective = false } = {}) => new Promise((resolve, reject) => {
    const job = { task, signal, perspective, resolve, reject };
    job.abort = () => { const i = pending.indexOf(job); if (i >= 0) pending.splice(i, 1); reject(signal.reason); };
    if (signal?.aborted) return reject(signal.reason);
    signal?.addEventListener("abort", job.abort, { once: true });
    pending.push(job); pump();
  });
}
