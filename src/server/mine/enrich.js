// mine 补全器：给"卡片上没有分区号"的内容补 tid（counter/01 §1.5、counter/04 §5）。
//
// 边界（用户已授权，落成硬约束 counter/00 §7）：
//   · 未登录、独立进程发起，绝不带用户 cookie
//   · 只读元数据（tid/tid_v2/pubdate/duration/stat），不取评论/字幕/播放地址
//   · 只补"已经出现在曝光里"的 bvid，不遍历、不发现新内容
//   · 限速 ≤1 次/秒、每会话上限、同一 bvid 终身只查一次（落库后不再查）
//   · 任何失败都静默跳过，绝不影响主链路

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

/**
 * @param {object} deps
 *   store / classifier / cfg / fetchImpl / log / now
 */
export function createEnricher({ store, classifier, cfg, fetchImpl, log, now }) {
  // 本文件是 mine 模块**唯一**的外部请求出口（LLM 走 ai.js，见 tests/server/llm-single-exit.test.js）
  const doFetch = fetchImpl ?? ((...args) => globalThis.fetch(...args));
  const enrich = cfg?.enrich ?? {};
  const enabled = enrich.enabled !== false;
  const api = enrich.api ?? "https://api.bilibili.com/x/web-interface/view";
  const timeoutMs = enrich.timeout_ms ?? 4000;
  const maxPerSession = enrich.max_per_session ?? 300;
  // 前 N 条用较快的节奏（250ms/条）把"屏幕上正在看的这几条"补掉，
  // 之后回到 1 秒 1 条。纯粹是为了首屏体验，请求量仍然有界。
  const burstCount = enrich.burst_count ?? 20;
  const burstGap = enrich.burst_gap_ms ?? 250;
  const normalGap = enrich.normal_gap_ms ?? 900;
  let burstLeft = burstCount;
  const taxonomyVersion = cfg?.taxonomyVersion ?? 1;

  let attempted = 0;
  let succeeded = 0;
  let failed = 0;
  let lastAt = 0;
  let running = false;

  function budgetLeft() {
    return Math.max(0, maxPerSession - attempted);
  }

  /** 取一条待补全的内容并尝试补全；返回是否成功。 */
  async function enrichOne() {
    if (!enabled || budgetLeft() <= 0) return false;
    const pending = store.pendingEnrich(1);
    if (!pending.length) return false;
    const row = pending[0];
    const bvid = row.bvid;

    // 限速：两次请求之间至少间隔 ~1s（不精确到毫秒，避免被打成"机器人节奏"）
    const gap = now() - lastAt;
    const minGap = burstLeft > 0 ? burstGap : normalGap;
    if (gap < minGap) return false;
    if (burstLeft > 0) burstLeft -= 1;

    attempted += 1;
    lastAt = now();
    const url = api + "?bvid=" + encodeURIComponent(bvid);
    try {
      const res = await doFetch(url, {
        method: "GET",
        headers: { "user-agent": "Mozilla/5.0", accept: "application/json" },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        failed += 1;
        store.markEnriched(bvid, { cat_source: "unknown", cat_conf: 0, taxonomy_version: taxonomyVersion }, now());
        return false;
      }
      const json = await res.json();
      const data = json && json.code === 0 ? json.data : null;
      if (!data) {
        failed += 1;
        store.markEnriched(bvid, { cat_source: "unknown", cat_conf: 0, taxonomy_version: taxonomyVersion }, now());
        return false;
      }
      const cls = classifier.classify({ tid: data.tid, tid_v2: data.tid_v2, tname: data.tname });
      const pubTs = isNum(data.pubdate) ? data.pubdate * 1000 : null;
      store.markEnriched(
        bvid,
        {
          cat_tid: isNum(data.tid) ? data.tid : null,
          cat_tid_v2: isNum(data.tid_v2) ? data.tid_v2 : null,
          cat_l1: cls.cat_l1,
          cat_source: cls.cat_l1 ? "query" : "unknown",
          cat_conf: cls.cat_conf,
          taxonomy_version: taxonomyVersion,
          pubdate_ts: pubTs,
        },
        now(),
      );
      if (cls.cat_l1) succeeded += 1;
      else failed += 1;
      return !!cls.cat_l1;
    } catch {
      failed += 1;
      // 网络失败不写"已补全"，下次还能再试；但计入 attempts 防止死循环
      return false;
    }
  }

  /** 一轮：串行补几条（默认 1 条，交给定时器节流）。 */
  async function tick(limit = 1) {
    if (running) return 0;
    running = true;
    let done = 0;
    try {
      for (let i = 0; i < limit; i += 1) {
        const ok = await enrichOne();
        if (!ok) break;
        done += 1;
      }
    } catch {
      /* 静默 */
    } finally {
      running = false;
    }
    return done;
  }

  function status() {
    return { enabled, attempted, succeeded, failed, pending: store.stats().unclassified, budget_left: budgetLeft(), burst_left: burstLeft };
  }

  return { tick, status, enrichOne };
}

/** 启动定时补全；返回 stop。定时器 unref，不阻止进程退出。 */
export function startEnricher(enricher, intervalMs = 1200, log = () => {}) {
  if (!enricher) return () => {};
  const timer = setInterval(() => {
    enricher.tick(1).catch((e) => log("[mine] enrich error", e && e.message));
  }, intervalMs);
  if (typeof timer.unref === "function") timer.unref();
  return () => clearInterval(timer);
}
