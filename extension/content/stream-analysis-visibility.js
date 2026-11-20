// 可见性计时：把"这张卡到底被看了多久"算成一个纯状态机。
//
// 为什么要单独一个文件（组员审查 P1-3）：
//   之前用 `可见时长 = 离开时刻 − 首次达标时刻`，卡片先 50% 可见 100ms、再降到 10% 挂 4 秒，
//   也会被算成"看了 4 秒"并判为注视。正确做法是**只在达标期间累加**。
//   抽成纯函数后可以直接用 node:vm 做回归测试，不需要浏览器。
//
// 约定：
//   · state 由调用方持有（每张卡一个）
//   · tick(state, { ts, ratio, threshold }) 每次采样调一次（IntersectionObserver 回调 + 定时器）
//   · 只有 ratio ≥ threshold 的时间段才计入 visibleMs；曝光和注视门槛按最长连续达标时长判断

(() => {
  const NS = (globalThis.__streamAnalysisVisibility = globalThis.__streamAnalysisVisibility || {});

  function createState() {
    return {
      visibleMs: 0, // 累计"达标可见"时长
      continuousMs: 0,
      longestMs: 0,
      lastTs: null, // 上次采样时刻
      qualifying: false, // 上次采样时是否达标
      enteredAt: null, // 首次达标时刻（作为这条曝光的 at）
      ratioMax: 0, // 达标期间见过的最大可见比
      samples: 0,
    };
  }

  /**
   * 采样一次。
   * @param {object} state createState() 的返回
   * @param {{ts:number, ratio:number, threshold:number, transition?:boolean}} input
   */
  function tick(state, input) {
    const ts = Number(input && input.ts);
    const ratio = Number(input && input.ratio);
    const threshold = Number(input && input.threshold);
    if (!Number.isFinite(ts)) return state;
    const safeRatio = Number.isFinite(ratio) ? ratio : 0;
    const safeThreshold = Number.isFinite(threshold) ? threshold : 0.5;

    const nowQualifying = safeRatio >= safeThreshold;

    // 观察器的离开通知带阈值跨越时刻，可以结算到该时刻。普通采样只计两次均达标之间的时间。
    if (state.lastTs != null && ts < state.lastTs) return state;
    if (state.lastTs != null && state.qualifying && (nowQualifying || input.transition)) {
      const delta = ts - state.lastTs;
      state.visibleMs += delta;
      state.continuousMs += delta;
      state.longestMs = Math.max(state.longestMs, state.continuousMs);
    }
    if (!nowQualifying) state.continuousMs = 0;
    state.lastTs = ts;
    state.samples += 1;

    // 2) 更新本次是否达标
    if (nowQualifying) {
      if (state.enteredAt == null) state.enteredAt = ts;
      if (safeRatio > state.ratioMax) state.ratioMax = safeRatio;
    }
    state.qualifying = nowQualifying;
    return state;
  }

  /** 这条曝光够不够格上报：最长连续达标时长与最大可见比都要过线。 */
  function qualifies(state, opts) {
    const visibleMsMin = (opts && opts.visibleMsMin) || 300;
    const ratioMin = (opts && opts.ratioMin) || 0.5;
    return state.longestMs >= visibleMsMin && state.ratioMax >= ratioMin;
  }

  /** 够不够格算"注视"：连续达标时长要更长（默认 1 秒）。 */
  function gazed(state, opts) {
    const gazeMsMin = (opts && opts.gazeMsMin) || 1000;
    return state.longestMs >= gazeMsMin;
  }

  NS.createState = createState;
  NS.tick = tick;
  NS.qualifies = qualifies;
  NS.gazed = gazed;
})();
