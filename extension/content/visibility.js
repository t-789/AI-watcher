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
//   · 只有 ratio ≥ threshold 的时间段才计入 visibleMs

(() => {
  const NS = (globalThis.__mineVisibility = globalThis.__mineVisibility || {});

  function createState() {
    return {
      visibleMs: 0, // 累计"达标可见"时长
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
   * @param {{ts:number, ratio:number, threshold:number}} input
   */
  function tick(state, input) {
    const ts = Number(input && input.ts);
    const ratio = Number(input && input.ratio);
    const threshold = Number(input && input.threshold);
    if (!Number.isFinite(ts)) return state;
    const safeRatio = Number.isFinite(ratio) ? ratio : 0;
    const safeThreshold = Number.isFinite(threshold) ? threshold : 0.5;

    const nowQualifying = safeRatio >= safeThreshold;

    // 1) 只累计"上一次与这一次都达标"的区间——这是修 P1-3 的核心。
    //    为什么要求两次都达标：区间末端掉出视口时，我们只知道"此刻不达标"，
    //    不知道具体掉出的时刻；计入这段会高估。宁可少算一点，也不要多算。
    if (state.lastTs != null && state.qualifying && nowQualifying) {
      const delta = ts - state.lastTs;
      if (delta > 0) state.visibleMs += delta;
    }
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

  /** 这条曝光够不够格上报：累计达标时长与最大可见比都要过线。 */
  function qualifies(state, opts) {
    const visibleMsMin = (opts && opts.visibleMsMin) || 300;
    const ratioMin = (opts && opts.ratioMin) || 0.5;
    return state.visibleMs >= visibleMsMin && state.ratioMax >= ratioMin;
  }

  /** 够不够格算"注视"：累计达标时长要更长（默认 1 秒）。 */
  function gazed(state, opts) {
    const gazeMsMin = (opts && opts.gazeMsMin) || 1000;
    return state.visibleMs >= gazeMsMin;
  }

  NS.createState = createState;
  NS.tick = tick;
  NS.qualifies = qualifies;
  NS.gazed = gazed;
})();
