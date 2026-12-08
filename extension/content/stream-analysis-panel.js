// 推荐流分析面板（「推荐观察 → 浏览分析」）。
//
// 结构与顺序：
//   1. 解读：由说话层（src/server/stream-analysis/speech.js）把 SemUnit 成句，最多 NARRATIVE_MAX 句。
//      **没有 Key / 调用失败 / 输出不合规时不出任何固定文案**，只说"需要配置 API Key"或"这次没能生成"，
//      并把结构化依据留在下面（本轮硬规则：取消"不用大模型的说话模式"）。
//   2. 判定：新逻辑（D1–D14）的结构化产出——八种差距、行为形态、派生结论。
//      这三块**只摆字段**（名称 / 三态 / 依据 / 撤回条件），不生成句子；措辞那一步还没动。
//   3. 依据：两栏对照数据（这次我看了什么 / 平台正在推荐什么）、样本与口径、命中事件。
//
// 口径：解读句里不出现数字；数字只留在判定与依据区（带字段名，便于核对）。
// 样式只注入本面板自己的 CSS，复用抽屉的 .aw-sec / .aw-btn。

(() => {
  const NS = (globalThis.__aiWatcherStreamAnalysis = globalThis.__aiWatcherStreamAnalysis || {});
  if (NS.__panelLoaded) return;
  NS.__panelLoaded = true;

  const HOST_ID = "ai-watcher-host";
  const REFRESH_MS = 2000;
  const STYLE_ID = "stream-analysis-panel-style";

  // 配色取 docs/FRONTEND_DESIGN_SYSTEM.md §3：浅蓝 #EEF5FF / 观察结论 #E4EFFF / 冷灰正文 #F6F8FA /
  // 深色正文 #172136 / 主蓝 #2550AA / 分隔 #B9C5D4 / 控件描边 #697B92。
  const CSS = `
.stream-analysis-wrap { display: flex; flex-direction: column; gap: 8px; }
.stream-analysis-meta { display: flex; flex-wrap: wrap; gap: 5px; }
.stream-analysis-pill { border-radius: 4px; padding: 1px 6px; font-size: 13px; background: #eef5ff; color: #172136; font-variant-numeric: tabular-nums; }
.stream-analysis-pill[data-tone="ok"] { background: #d8f0dd; color: #1c6b34; }
.stream-analysis-pill[data-tone="warn"] { background: #ffe1d6; color: #9a3412; }
.stream-analysis-speech { border: 1px solid #b9c5d4; border-top: 2px solid #2550aa; border-radius: 8px; padding: 10px 12px; background: #eef5ff; color: #172136; line-height: 1.75; font-size: 15px; }
.stream-analysis-speech p { margin: 0; }
.stream-analysis-speech p + p { margin-top: 6px; }
.stream-analysis-speech-mark { display: block; margin-top: 6px; font-size: 13px; color: #5d6b7d; }
.stream-analysis-speech[data-state="hint"] { background: #f6f8fa; border-top-color: #b9c5d4; }
.stream-analysis-speech-title { font-size: 15px; color: #172136; }
.stream-analysis-speech-body { font-size: 13px; color: #5d6b7d; }
.stream-analysis-speech-body + .stream-analysis-speech-body { margin-top: 4px; }
.stream-analysis-block + .stream-analysis-block { margin-top: 10px; }
.stream-analysis-block-head { font-size: 13px; font-weight: 600; color: #4a5768; margin: 0 0 4px; }
.stream-analysis-list { margin: 0; padding: 0; list-style: none; }
.stream-analysis-list li { font-size: 15px; color: #172136; padding: 2px 0; line-height: 1.6; }
.stream-analysis-list a { color: #2550aa; text-decoration: none; border-bottom: 1px solid transparent; }
.stream-analysis-list a:hover, .stream-analysis-list a:focus-visible { border-bottom-color: #2550aa; }
.stream-analysis-progress { font-size: 15px; color: #172136; margin: 0; line-height: 1.65; }
.stream-analysis-caption { font-size: 13px; color: #5d6b7d; font-variant-numeric: tabular-nums; }
.stream-analysis-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 12px; }
.stream-analysis-col-head { font-size: 13px; color: #4a5768; border-bottom: 1px solid #d5dde8; padding-bottom: 3px; }
.stream-analysis-cell { font-size: 13px; color: #172136; padding: 3px 0; font-variant-numeric: tabular-nums; }
.stream-analysis-cell[data-side="empty"] { color: transparent; }
.stream-analysis-idx { color: #8a97a8; font-size: 12px; margin-right: 4px; font-variant-numeric: tabular-nums; }
.stream-analysis-more { font-size: 13px; color: #5d6b7d; padding-top: 4px; }
.stream-analysis-notes { font-size: 13px; color: #5d6b7d; line-height: 1.5; }
.stream-analysis-notes li { margin-left: 14px; }
.stream-analysis-units { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 8px; }
.stream-analysis-unit { border-left: 2px solid #b9c5d4; padding: 0 0 0 8px; }
.stream-analysis-unit-head { font-size: 15px; color: #172136; line-height: 1.65; }
.stream-analysis-unit-ev { font-size: 13px; color: #4a5768; line-height: 1.55; margin-top: 2px; word-break: break-all; font-variant-numeric: tabular-nums; }
.stream-analysis-unit-lim { font-size: 13px; color: #5d6b7d; line-height: 1.55; margin-top: 2px; }
/* 判定区：八种差距逐行对齐（名称 / 状态 / 依据），只摆字段，不写句子。 */
.stream-analysis-gap { display: grid; grid-template-columns: 6.2em 3.6em 1fr; gap: 2px 8px; align-items: baseline; padding: 2px 0; border-bottom: 1px solid #eef1f5; }
.stream-analysis-gap:last-child { border-bottom: 0; }
.stream-analysis-gap-name { font-size: 13px; color: #172136; }
.stream-analysis-gap-state { font-size: 13px; font-variant-numeric: tabular-nums; }
.stream-analysis-gap-state[data-state="on"] { color: #9a3412; }
.stream-analysis-gap-state[data-state="off"] { color: #1c6b34; }
.stream-analysis-gap-state[data-state="unknown"] { color: #5d6b7d; }
.stream-analysis-gap-ev { font-size: 13px; color: #5d6b7d; font-variant-numeric: tabular-nums; word-break: break-all; }
.stream-analysis-forms { display: flex; flex-wrap: wrap; gap: 5px; }
.stream-analysis-form { border: 1px solid #b9c5d4; border-radius: 4px; padding: 1px 6px; font-size: 13px; background: #f6f8fa; color: #172136; }
.stream-analysis-form-ev { display: block; font-size: 12px; color: #5d6b7d; font-variant-numeric: tabular-nums; }
.stream-analysis-events { font-size: 13px; color: #172136; line-height: 1.6; }
.stream-analysis-events li { margin-left: 14px; }
.stream-analysis-badge { display: inline-block; border-radius: 3px; padding: 0 4px; margin-right: 4px; font-size: 12px; }
.stream-analysis-badge[data-state="on"] { background: #d8f0dd; color: #1c6b34; }
.stream-analysis-badge[data-state="hint"] { background: #fff2cc; color: #7a5b00; }
.stream-analysis-foot { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding-top: 6px; border-top: 1px solid #d5dde8; }
.stream-analysis-empty { color: #4a5768; padding: 6px 0; font-size: 15px; }
.stream-analysis-err { color: #9a3412; padding: 6px 0; font-size: 15px; }
/* 等数据/等模型时的骨架：先把「解读 / 依据 / 观察条件」的框架立住，不做整块空白。 */
.stream-analysis-speech[data-state="loading"] { background: #f6f8fa; border-top-color: #b9c5d4; }
.stream-analysis-sk { display: flex; flex-direction: column; gap: 8px; }
.stream-analysis-sk-line { height: 12px; border-radius: 4px; background: linear-gradient(90deg, #e3ebf6 25%, #f2f6fb 37%, #e3ebf6 63%); background-size: 400% 100%; animation: awSkShimmerPanel 1.4s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) { .stream-analysis-sk-line { animation: none; } }
@keyframes awSkShimmerPanel { 0% { background-position: 100% 0; } 100% { background-position: 0 0; } }
`;

  function shadowRootOf() {
    const host = document.getElementById(HOST_ID);
    return host && host.shadowRoot ? host.shadowRoot : null;
  }

  function ensureStyle(root) {
    if (!root || root.getElementById?.(STYLE_ID)) return;
    if (root.querySelector("#" + STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = CSS;
    root.appendChild(style);
  }

  function h(tag, cls, textValue) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (textValue != null) el.textContent = String(textValue);
    return el;
  }

  // ---------- 名称表（只做显示名，判定仍在服务端） ----------
  // 差异名称取自 counter/建模/纯模型/D4 差距模型 §1；形态名称取自 D11 行为形态 §1。
  // 这里是显示层唯一的"翻译"，不做任何推断，也不补造新词。

  const GAP_LABELS = {
    D1_direction: "方向差距",
    D2_volume: "量差距",
    D3_horizon: "期限差距",
    D4_depth: "深度差距",
    D5_initiative: "主动性差距",
    D6_consistency: "一致性差距",
    D7_exclusion: "排除差距",
    D8_feasibility: "执行差距",
  };
  const GAP_STATE = { on: "成立", off: "不成立", unknown: "判不了" };
  // 判不了的原因（服务端给的是代码，这里只换成短标签，不加解释）。
  const GAP_REASON = {
    no_plan: "还没写下计划",
    no_plan_topics: "计划里没有可对照的方向",
    insufficient_known: "归类未知太多",
    no_budget: "没写时间预算",
    no_horizon_or_criteria: "缺期限或判据",
    no_pace_series: "缺跨天进度",
    no_criteria_or_samples: "缺判据或样本",
    plan_not_directed: "计划不是「找具体东西」",
    no_exclude: "没写排除项",
    missing_budget_horizon_criteria: "缺预算、期限或判据",
  };
  const FORM_LABELS = {
    F1_fast_switch: "快切",
    F2_deep_view: "深看",
    F3_concentrated: "集中",
    F4_spread: "分散",
    F5_accelerating: "加速",
    F6_follow_supply: "跟随供给",
    F7_revisit: "回访",
  };
  const STRENGTH = { on: "成立", hint: "有迹象" };
  const NORMATIVE_STATE = { achieved: "达成", deviated: "不一致", unknown: "判不了" };
  const NORMATIVE_REASON = {
    criteria_met: "判据已满足",
    gap_on: "有差距成立",
    no_gap_signal: "没有明确信号",
    no_plan: "还没写下计划",
    no_criteria: "没写完成判据",
    low_known: "归类未知太多",
    few_samples: "样本还不够",
  };
  // 策略依据的代码 → 短句（D9 / D8 的原因码，不新增原因）。
  const BASIS_TEXT = {
    on_dir_and_invested: "跟你写的方向一致，而且已经在投入",
    excluded: "它属于你写明不想看的内容",
    budget_over: "今天的时间预算已经用完",
    reopen_after_reject: "刚表示过不想看，又点开了，而且没看多久",
    evidence_thin: "证据还不够",
    D1_direction: "你写下的方向与实际投入不一致",
    D2_volume: "今天的时间预算已经用完",
    coverage: "你想看的方向这段时间几乎没出现",
    keywords: "你的计划里有具体想找的东西",
    normative: "按你写的判据",
  };
  const ADVICE_TEXT = {
    "continue:item": "这一条可以接着看",
    "switch:item": "这一条可以换掉",
    "switch:direction": "可以换个方向",
    "search:direction": "可以搜一下",
    "close:item": "这一条可以先放下",
    "close:session": "这次可以先停下",
  };

  // 结论里的 inputs 是模型字段名（D1…/F1…/supply），这里只换成中文短名。
  const INPUT_LABELS = { supply: "供给构成", coverage: "方向覆盖", normative: "判据", ledger: "条目账本", match: "条目匹配" };

  function codeLabel(code) {
    return GAP_LABELS[code] ?? FORM_LABELS[code] ?? INPUT_LABELS[code] ?? String(code);
  }

  function gapLabel(key) {
    return GAP_LABELS[key] ?? String(key);
  }

  // ---------- 状态 ----------

  let lastProfile = null;
  let timer = null;
  let container = null;
  let lastError = null;
  let refreshing = false;

  function send(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          if (chrome.runtime.lastError) resolve({ ok: false, error: { message: chrome.runtime.lastError.message } });
          else resolve(res);
        });
      } catch (e) {
        resolve({ ok: false, error: { message: String(e && e.message) } });
      }
    });
  }

  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    try {
      const res = await send({ type: "mineProfile" });
      if (res && res.ok && res.data) {
        lastProfile = res.data;
        lastError = null;
      } else {
        lastError = (res && res.error && res.error.message) || "本地服务未响应";
      }
      renderInto();
    } finally {
      refreshing = false;
    }
  }

  /** 解读还在生成时取快一点（服务端已经把慢的模型调用挪到后台）。 */
  function refreshDelay() {
    return lastProfile?.speech?.reason === "pending" ? 1000 : REFRESH_MS;
  }

  // ---------- 渲染 ----------

  /** 占位行：宽窄只表示"这里会有几行"，不表达任何结论。 */
  function skLines(widths) {
    const box = h("div", "stream-analysis-sk");
    for (const width of widths) {
      const line = h("div", "stream-analysis-sk-line");
      line.style.width = width;
      box.appendChild(line);
    }
    return box;
  }

  /**
   * 骨架：还没有 profile 的时候先把框架画出来（解读 / 依据 / 观察条件），
   * 拿到数据后再整块替换。用户看到的是"正在读取"，不是一片空白。
   */
  function renderSkeleton(note) {
    const wrap = h("div", "stream-analysis-wrap");
    wrap.dataset.state = "skeleton";

    const speech = h("section", "aw-sec");
    speech.dataset.block = "speech";
    speech.appendChild(h("h2", null, "解读"));
    const box = h("div", "stream-analysis-speech");
    box.dataset.state = "loading";
    box.appendChild(skLines(["96%", "88%"]));
    box.appendChild(h("span", "stream-analysis-speech-mark", note ?? "正在读取本次数据…"));
    speech.appendChild(box);
    wrap.appendChild(speech);

    const evidence = h("section", "aw-sec");
    evidence.dataset.block = "evidence";
    evidence.appendChild(h("h2", null, "依据"));
    evidence.appendChild(skLines(["90%", "84%", "78%", "86%"]));
    wrap.appendChild(evidence);

    const meta = h("section", "aw-sec");
    meta.appendChild(h("h2", null, "观察条件"));
    meta.appendChild(skLines(["64%", "52%"]));
    wrap.appendChild(meta);
    return wrap;
  }

  function renderInto() {
    if (!container) return;
    const root = shadowRootOf();
    if (root) ensureStyle(root);
    const previousDetailsOpen = container.querySelector(".stream-analysis-wrap > details")?.open ?? false;
    container.textContent = "";
    const wrap = h("div", "stream-analysis-wrap");

    if (!lastProfile && lastError) {
      wrap.appendChild(h("div", "stream-analysis-err", "暂时无法读取分析，请检查本地服务后重试。"));
      wrap.appendChild(refreshButton("重试"));
      container.appendChild(wrap);
      return;
    }
    if (!lastProfile) {
      container.appendChild(renderSkeleton());
      return;
    }

    if (lastError) wrap.appendChild(h("div", "stream-analysis-err", "更新失败，正在显示上次结果。"));

    const profile = lastProfile;
    const speech = profile.speech ?? null;
    const discourse = Array.isArray(profile.discourse) ? profile.discourse : [];

    // 内部判定层被关掉（STREAM_ANALYSIS_INTERNAL=0）时退回旧结构：结论 + 依据。
    if (!speech && discourse.length === 0 && profile.conclusion) {
      wrap.appendChild(renderLegacyConclusion(profile.conclusion));
      wrap.appendChild(renderData(profile.display));
      wrap.appendChild(renderDetails(profile, previousDetailsOpen));
      wrap.appendChild(renderFoot(profile));
      container.appendChild(wrap);
      return;
    }

    // 1. 解读（说话层）
    wrap.appendChild(renderSpeech(speech));

    // 2. 判定（新逻辑 D1–D14 的结构化产出）。模型层没接上时整节不出现，退回旧的依据列表。
    const hasModels = typeof profile.models_version === "string";
    const judgement = hasModels ? renderJudgement(profile) : null;
    if (judgement) wrap.appendChild(judgement);

    // 3. 依据
    wrap.appendChild(renderEvidence(profile.display, hasModels ? [] : discourse));
    wrap.appendChild(renderDetails(profile, previousDetailsOpen));
    wrap.appendChild(renderFoot(profile));
    container.appendChild(wrap);
  }

  function refreshButton(label) {
    const button = h("button", "aw-btn", label);
    button.type = "button";
    button.addEventListener("click", async () => {
      button.disabled = true;
      button.textContent = "读取中…";
      try {
        await refresh();
      } finally {
        button.disabled = false;
        button.textContent = label;
      }
    });
    return button;
  }

  function metaRow(pills) {
    const row = h("div", "stream-analysis-meta");
    for (const p of pills) {
      const el = h("span", "stream-analysis-pill", p.text);
      if (p.tone) el.dataset.tone = p.tone;
      row.appendChild(el);
    }
    return row;
  }

  /** 解读区：有句子就说句子，没有就说清为什么没有——**不补模板句**。 */
  function renderSpeech(speech) {
    const sec = h("section", "aw-sec");
    sec.dataset.block = "speech";
    sec.appendChild(h("h2", null, "解读"));
    const box = h("div", "stream-analysis-speech");
    const lines = Array.isArray(speech?.lines) ? speech.lines.filter((l) => l && typeof l.text === "string" && l.text) : [];

    // 模型还在成句：先占住这一块，其他部分照常显示（骨架化，不整块空白）。
    if (speech && speech.reason === "pending") {
      box.dataset.state = "loading";
      box.appendChild(skLines(["94%", "86%"]));
      box.appendChild(h("span", "stream-analysis-speech-mark", "判定与依据已就绪，解读正在生成…"));
      sec.appendChild(box);
      return sec;
    }

    if (speech && speech.available === true && lines.length > 0) {
      box.dataset.state = "ok";
      for (const line of lines) box.appendChild(h("p", null, line.text));
      box.appendChild(h("span", "stream-analysis-speech-mark", "措辞由模型生成，判定与依据由本地计算"));
      sec.appendChild(box);
      return sec;
    }

    box.dataset.state = "hint";
    // available=true 却没有句子是异常组合（服务端要求至少一句），按"这次没生成"处理，
    // 免得提示成"需要配置 API Key"——用户明明已经配好了。
    const reason = speech && speech.available === true ? "failed" : (speech ? speech.reason : "internal_off");
    const { title, body } = hintOf(reason);
    box.appendChild(h("p", "stream-analysis-speech-title", title));
    box.appendChild(h("p", "stream-analysis-speech-body", body));
    sec.appendChild(box);
    if (reason === "failed" || reason === "noncompliant") {
      const row = h("div", "stream-analysis-foot");
      row.appendChild(refreshButton("重试"));
      sec.appendChild(row);
    }
    return sec;
  }

  function hintOf(reason) {
    if (reason === "failed") {
      return {
        title: "这次没能生成解读",
        body: "模型调用没有成功。下面的判定与依据照常显示，可以点重试再试一次。",
      };
    }
    if (reason === "noncompliant") {
      return {
        title: "这次生成的解读没有通过校验，已丢弃",
        body: "措辞与依据对不上时我们直接丢弃，不换成相近的说法。下面的判定与依据照常显示。",
      };
    }
    if (reason === "no_units" || reason === "internal_off") {
      return {
        title: "这次没有可解读的内容",
        body: "记录还不够给出一句解读。下面的依据照常显示。",
      };
    }
    // no_key / no_exit：没有可用的模型配置
    return {
      title: "需要配置 API Key 才能生成解读",
      body: "在「用户设置 → 服务连接」填入 API Key 后可用。下面的判定与依据不依赖模型，照常显示。",
    };
  }

  /**
   * 概览（抽屉「概览」页用）：只回答"现在这一步做什么、按你写的判据算不算达成"。
   * 数据来自新逻辑：N15 策略（advice）、D5 方向覆盖（supply.coverage）、D6 判据三态（normative）。
   * 「可以点开看看」候选块已取消——旧口径的候选不再出现，避免同一件事在一页里出现两次。
   */
  function renderOverview(profile) {
    if (!profile) return null;
    const blocks = [renderAdvice(profile), renderDirection(profile), renderCriterion(profile)].filter(Boolean);
    // 模型层跑过但三块都空：说清"没有建议"，指到判定区看原因（不空着，也不催用户改计划）。
    if (blocks.length === 0) {
      if (typeof profile.models_version !== "string") return null;
      const empty = h("section", "aw-sec");
      empty.dataset.block = "overview";
      empty.appendChild(h("h2", null, "概览"));
      empty.appendChild(h("p", "stream-analysis-progress", "这次没有可以给的方向建议。"));
      empty.appendChild(h("div", "stream-analysis-caption", "「浏览分析 → 判定」里逐条写着每条差距为什么判不了。"));
      return empty;
    }
    const sec = h("section", "aw-sec");
    sec.dataset.block = "overview";
    sec.appendChild(h("h2", null, "概览"));
    for (const block of blocks) sec.appendChild(block);
    return sec;
  }

  /** 现在这一步：动作词 + 依据代码换成短句；搜索链接地址由服务端给出。 */
  function renderAdvice(profile) {
    const a = profile.advice;
    if (!a || !a.action) return null;
    const text = ADVICE_TEXT[a.action + ":" + (a.scope ?? "")];
    if (!text) return null;

    const block = h("div", "stream-analysis-block");
    block.appendChild(h("h3", "stream-analysis-block-head", "现在这一步"));
    block.appendChild(h("p", "stream-analysis-progress", text));

    const why = (Array.isArray(a.basis) ? a.basis : []).map((k) => BASIS_TEXT[k]).filter(Boolean);
    if (why.length > 0) block.appendChild(h("div", "stream-analysis-caption", why.join("；")));

    const url = a.search && typeof a.search.url === "string" ? a.search.url : null;
    if (a.action === "search" && url && /^https?:\/\//.test(url)) {
      const ul = h("ul", "stream-analysis-list");
      const li = h("li");
      const link = h("a", null, "去搜索：" + (typeof a.search.query === "string" && a.search.query ? a.search.query : "相关方向"));
      link.href = url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.dataset.role = "search-link";
      li.appendChild(link);
      ul.appendChild(li);
      block.appendChild(ul);
    }
    return block;
  }

  /** 你想看的方向：计划权重高、这段时间供给里几乎没出现的类目。 */
  function renderDirection(profile) {
    const coverage = Array.isArray(profile.supply?.coverage) ? profile.supply.coverage : [];
    const missing = coverage.filter((x) => x && x.gap === true && typeof x.cat === "string");
    if (missing.length === 0) return null;
    const block = h("div", "stream-analysis-block");
    block.appendChild(h("h3", "stream-analysis-block-head", "你想看的方向"));
    const ul = h("ul", "stream-analysis-list");
    for (const x of missing) {
      ul.appendChild(h("li", null, "「" + x.cat + "」计划 " + pctText(x.plan_weight) + " · 这段时间的供给 " + pctText(x.supply_share)));
    }
    block.appendChild(ul);
    return block;
  }

  /** 按你写的判据：三态 + 判不了的原因。没有判据就不出现（不劝用户写判据）。 */
  function renderCriterion(profile) {
    const n = profile.normative;
    if (!n || typeof n.state !== "string") return null;
    // unknown 里只有"数据不够"那一档值得说；没有计划/没写判据由用户自己决定，不在概览里催。
    if (n.state === "unknown" && n.reason !== "low_known" && n.reason !== "few_samples") return null;
    const block = h("div", "stream-analysis-block");
    block.appendChild(h("h3", "stream-analysis-block-head", "按你写的判据"));
    block.appendChild(h("p", "stream-analysis-progress", NORMATIVE_STATE[n.state] ?? "判不了"));
    const why = NORMATIVE_REASON[n.reason];
    if (why) block.appendChild(h("div", "stream-analysis-caption", why));
    return block;
  }

  function pctText(v) {
    return typeof v === "number" && Number.isFinite(v) ? Math.round(v * 100) + "%" : "—";
  }

  /**
   * 判定区：八种差距 / 行为形态 / 派生结论。
   * 三块都只是字段摆放（名称、三态、依据、撤回条件），**不生成任何句子**。
   */
  function renderJudgement(profile) {
    const gaps = Array.isArray(profile.gaps) ? profile.gaps : [];
    const forms = Array.isArray(profile.forms) ? profile.forms : [];
    const claims = Array.isArray(profile.claims) ? profile.claims : [];
    if (gaps.length === 0 && forms.length === 0 && claims.length === 0) return null;

    const sec = h("section", "aw-sec");
    sec.dataset.block = "judgement";
    sec.appendChild(h("h2", null, "判定"));

    if (gaps.length > 0) {
      const block = h("div", "stream-analysis-block");
      block.appendChild(h("h3", "stream-analysis-block-head", "与你的计划对照"));
      for (const g of gaps) block.appendChild(gapRow(g));
      sec.appendChild(block);
    }

    if (forms.length > 0) {
      const block = h("div", "stream-analysis-block");
      block.appendChild(h("h3", "stream-analysis-block-head", "这段浏览的形态"));
      const row = h("div", "stream-analysis-forms");
      for (const f of forms) {
        const tag = h("div", "stream-analysis-form", FORM_LABELS[f.form] ?? f.form);
        const ev = (Array.isArray(f.evidence) ? f.evidence : []).filter(Boolean);
        if (ev.length > 0) tag.appendChild(h("span", "stream-analysis-form-ev", ev.join(" · ")));
        row.appendChild(tag);
      }
      block.appendChild(row);
      sec.appendChild(block);
    }

    if (claims.length > 0) {
      const block = h("div", "stream-analysis-block");
      block.appendChild(h("h3", "stream-analysis-block-head", "由此得到的结论"));
      block.appendChild(claimList(claims));
      sec.appendChild(block);
    }

    const uncalibrated = Array.isArray(profile.uncalibrated) ? profile.uncalibrated.length : 0;
    if (uncalibrated > 0) {
      sec.appendChild(h("div", "stream-analysis-caption", "上面用的 " + uncalibrated + " 个阈值还没有用真实数据校准（T0），先按设计值算。"));
    }
    return sec;
  }

  function gapRow(g) {
    const row = h("div", "stream-analysis-gap");
    row.appendChild(h("span", "stream-analysis-gap-name", gapLabel(g?.key)));
    const state = h("span", "stream-analysis-gap-state", GAP_STATE[g?.state] ?? "判不了");
    state.dataset.state = g?.state === "on" || g?.state === "off" ? g.state : "unknown";
    row.appendChild(state);
    const bits = [];
    if (g?.state === "unknown" && g.reason) bits.push(GAP_REASON[g.reason] ?? g.reason);
    const ev = (Array.isArray(g?.evidence) ? g.evidence : []).filter(Boolean);
    if (ev.length > 0) bits.push(ev.join(" · "));
    row.appendChild(h("span", "stream-analysis-gap-ev", bits.join(" · ")));
    return row;
  }

  /** 派生结论：结论句由结构化字段拼回（claimText），后面跟依据、范围、撤回条件。 */
  function claimList(claims) {
    const ul = h("ul", "stream-analysis-units");
    for (const c of claims) {
      const li = h("li", "stream-analysis-unit");
      const head = h("div", "stream-analysis-unit-head");
      const badge = h("span", "stream-analysis-badge", STRENGTH[c.strength] ?? "有迹象");
      badge.dataset.state = c.strength === "on" ? "on" : "hint";
      head.appendChild(badge);
      head.appendChild(document.createTextNode(claimText(c.claim)));
      li.appendChild(head);

      const inputs = (Array.isArray(c.inputs) ? c.inputs : []).map(codeLabel).filter(Boolean);
      if (inputs.length > 0) li.appendChild(h("div", "stream-analysis-unit-ev", "依据：" + inputs.join(" · ")));
      const limits = (Array.isArray(c.limits) ? c.limits : []).filter(Boolean);
      if (limits.length > 0) li.appendChild(h("div", "stream-analysis-unit-lim", "范围：" + limits.join("；")));
      const counter = (Array.isArray(c.counter) ? c.counter : []).filter(Boolean);
      if (counter.length > 0) li.appendChild(h("div", "stream-analysis-unit-lim", "撤回：" + counter.join("；")));
      ul.appendChild(li);
    }
    return ul;
  }

  /** 依据区：旧口径的语义单元（仅旧路径）+ 两栏数据。 */
  function renderEvidence(display, discourse) {
    const sec = h("section", "aw-sec");
    sec.dataset.block = "evidence";
    sec.appendChild(h("h2", null, "依据"));

    const units = Array.isArray(discourse) ? discourse : [];
    if (units.length > 0) {
      const ul = h("ul", "stream-analysis-units");
      for (const unit of units) {
        const li = h("li", "stream-analysis-unit");
        const head = h("div", "stream-analysis-unit-head");
        const badge = h("span", "stream-analysis-badge", unit.strength === "on" ? "成立" : "有迹象");
        badge.dataset.state = unit.strength === "on" ? "on" : "hint";
        head.appendChild(badge);
        head.appendChild(document.createTextNode(claimText(unit.claim)));
        li.appendChild(head);
        const evidence = (Array.isArray(unit.evidence) ? unit.evidence : []).filter(Boolean);
        if (evidence.length > 0) li.appendChild(h("div", "stream-analysis-unit-ev", "依据：" + evidence.join(" · ")));
        const limits = (Array.isArray(unit.limits) ? unit.limits : []).filter(Boolean);
        if (limits.length > 0) li.appendChild(h("div", "stream-analysis-unit-lim", "范围：" + limits.join("；")));
        ul.appendChild(li);
      }
      sec.appendChild(ul);
    }

    const data = renderData(display, units.length > 0);
    if (data) {
      if (units.length > 0) data.classList.add("stream-analysis-block");
      sec.appendChild(data);
    }
    return sec;
  }

  /** claim → 一句中性陈述（结构化字段拼回去，不做修辞）。 */
  function claimText(claim) {
    if (!claim) return "";
    const subject = typeof claim.subject === "string" ? claim.subject : "";
    const relation = typeof claim.relation === "string" ? claim.relation : "";
    const object = typeof claim.object === "string" ? claim.object : "";
    if (!object) return subject + relation;
    return subject + relation + "，" + object;
  }

  // 机制 A：数据展示（两栏，行号对齐）——数字只在这里出现。
  function renderData(display, compact = false) {
    const you = display?.you ?? [];
    const it = display?.it ?? [];
    const hasRows = you.length > 0 || it.length > 0;
    const sec = compact ? h("div") : h("section", "aw-sec");

    if (!hasRows) {
      if (!compact) {
        sec.appendChild(h("div", "stream-analysis-caption", metaText(display)));
        sec.appendChild(h("div", "stream-analysis-empty", "这次记录到的还不够，暂时给不出对照数据。"));
        return sec;
      }
      return null;
    }

    if (!compact) sec.appendChild(h("div", "stream-analysis-caption", metaText(display)));

    const grid = h("div", "stream-analysis-cols");
    grid.appendChild(h("div", "stream-analysis-col-head", "这次我看了什么"));
    grid.appendChild(h("div", "stream-analysis-col-head", "平台正在推荐什么"));

    // 按行号把两侧对齐；同一行号可能各有多条
    const idxList = [];
    for (const r of [...you, ...it]) if (!idxList.includes(r.idx)) idxList.push(r.idx);
    idxList.sort((a, b) => a - b);

    for (const idx of idxList) {
      const ys = you.filter((r) => r.idx === idx);
      const ts = it.filter((r) => r.idx === idx);
      const rows = Math.max(ys.length, ts.length);
      for (let i = 0; i < rows; i += 1) {
        grid.appendChild(dataCell(ys[i], idx, i === 0));
        grid.appendChild(dataCell(ts[i], idx, i === 0));
      }
    }
    sec.appendChild(grid);

    if (display?.more > 0) {
      sec.appendChild(h("div", "stream-analysis-more", "还有 " + display.more + " 项这次也出现了，展开下面的事件明细可以看到。"));
    }
    return sec;
  }

  function dataCell(row, idx, showIdx) {
    if (!row) {
      const blank = h("div", "stream-analysis-cell");
      blank.dataset.side = "empty";
      blank.textContent = " ";
      return blank;
    }
    const cell = h("div", "stream-analysis-cell");
    if (showIdx) cell.appendChild(h("span", "stream-analysis-idx", String(idx)));
    cell.appendChild(document.createTextNode(row.text));
    return cell;
  }

  function metaText(display) {
    const meta = display?.meta;
    if (!meta) return "";
    const span = Number(meta.span_min);
    const spanText = !Number.isFinite(span) || span < 1 ? "不足 1 分钟" : Math.round(span) + " 分钟";
    const known = typeof meta.known_rate === "number" ? Math.round(meta.known_rate * 100) + "%" : "—";
    return "本次曝光 " + (meta.impressions ?? 0) + " 条 · 时长 " + spanText + " · 归类率 " + known + " · 校准 " + (meta.tier ?? "T0");
  }

  function renderDetails(profile, open) {
    const details = h("details", "aw-details");
    details.open = open;
    details.append(h("summary", null, "样本与口径"), renderMeta(profile), renderNotes(profile), renderEvents(profile));
    return details;
  }

  function renderMeta(profile) {
    const sec = h("section", "aw-sec");
    sec.appendChild(h("h2", null, "观察条件"));
    const s = profile.samples ?? {};
    const span = profile.run?.span_min;
    const pills = [
      { text: "推荐曝光 " + (s.impressions ?? 0) },
      { text: "搜索结果 " + (s.search_impressions ?? 0) },
      { text: "注视 " + (s.gazed ?? 0) },
      { text: "打开 " + (s.opens ?? 0) },
      { text: "内容 " + (s.unique_contents ?? 0) },
      { text: "命中事件 " + ((profile.events ?? []).length || 0) },
      {
        text: "归类率 " + (s.known_rate == null ? "—" : Math.round(s.known_rate * 100) + "%"),
        tone: (s.known_rate ?? 0) >= 0.8 ? "ok" : "warn",
      },
    ];
    if (typeof span === "number") pills.push({ text: "时长 " + (span < 1 ? "不足 1" : Math.round(span)) + " 分钟" });
    pills.push({ text: "校准 " + (profile.diagnostics?.calibration_tier ?? "T0"), tone: "warn" });
    sec.appendChild(metaRow(pills));
    return sec;
  }

  function renderNotes(profile) {
    const sec = h("section", "aw-sec");
    sec.appendChild(h("h2", null, "口径说明"));
    const ul = h("ul", "stream-analysis-notes");
    for (const n of profile.notes ?? []) ul.appendChild(h("li", null, n.text));
    sec.appendChild(ul);
    return sec;
  }

  // 事件明细：把"凭什么这么说"摊开，用户可反驳
  function renderEvents(profile) {
    const sec = h("section", "aw-sec");
    sec.appendChild(h("h2", null, "命中的事件"));
    const list = h("ul", "stream-analysis-events");
    const events = profile.events ?? [];
    if (events.length === 0) {
      list.appendChild(h("li", null, "这一次没有命中任何事件。"));
    } else {
      for (const e of events) {
        const li = h("li");
        const badge = h("span", "stream-analysis-badge", e.state === "on" ? "成立" : "有迹象");
        badge.dataset.state = e.state;
        li.appendChild(badge);
        li.appendChild(document.createTextNode(e.name + "：" + (e.state_text ?? "")));
        list.appendChild(li);
      }
    }
    sec.appendChild(list);
    return sec;
  }

  /** 旧结构（内部判定层关闭时）——只为了让回退开关仍能看清结论文本。 */
  function renderLegacyConclusion(conclusion) {
    const sec = h("section", "aw-sec");
    sec.appendChild(h("h2", null, "主要结论"));
    const box = h("div", "stream-analysis-speech");
    box.dataset.state = "hint";
    const lines = Array.isArray(conclusion.lines) ? conclusion.lines : [];
    if (lines.length === 0) box.appendChild(h("p", null, "现在还看不出什么。"));
    else for (const line of lines) box.appendChild(h("p", null, line));
    box.appendChild(h("span", "stream-analysis-speech-mark", "内部判定层已关闭：这里显示旧的本地文案"));
    sec.appendChild(box);
    return sec;
  }

  function renderFoot(profile) {
    const sec = h("section", "aw-sec");
    const foot = h("div", "stream-analysis-foot");
    foot.appendChild(refreshButton("刷新"));

    const speech = profile.speech ?? null;
    const ai = profile.ai ?? {};
    // 状态文字只说"现在是什么"，不写实现术语（前端规范 §8）。
    let state;
    if (speech && speech.reason === "pending") state = "解读正在生成 · 依据为本地计算";
    else if (speech && speech.available === true) state = "解读来自模型 · 依据为本地计算";
    else if (speech) state = "依据为本地计算";
    else state = "本地判定";

    foot.appendChild(h("span", "stream-analysis-notes", state));
    if (speech && speech.available === true && typeof speech.model === "string" && speech.model) {
      foot.appendChild(h("span", "stream-analysis-notes", "模型 " + speech.model));
    }
    if (ai.has_key !== true) {
      foot.appendChild(h("span", "stream-analysis-notes", "未配置 API Key"));
    }
    sec.appendChild(foot);
    return sec;
  }

  // ---------- 对外接口（overlay.js 调用） ----------

  NS.render = function render(target) {
    container = target || null;
    // 先立骨架：不用等第一次接口回来就有框架
    renderInto();
    refresh().catch(() => {}).finally(() => schedule());
  };

  /** 自己调度而不是固定节拍：解读还在生成时 1 秒一取，其余 2 秒。 */
  function schedule() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      if (!container) return;
      if (container.hidden) { schedule(); return; }
      refresh().catch(() => {}).finally(() => schedule());
    }, refreshDelay());
  }

  NS.stop = function stop() {
    if (timer) clearTimeout(timer);
    timer = null;
    container = null;
  };

  /** overlay 用：面板是否可用（脚本加载失败时它就不显示页签）。 */
  NS.available = true;

  /**
   * overlay 用：把概览画进指定容器（现在这一步 / 你想看的方向 / 按你写的判据）。
   * 数据来自浏览分析 profile 的新逻辑字段（advice / supply.coverage / normative）。
   * @param {HTMLElement} target
   * @param {object|null} profile 浏览分析 profile
   * @returns {boolean} 是否画出了内容
   */
  NS.renderOverviewInto = function renderOverviewInto(target, profile) {
    if (!target) return false;
    target.textContent = "";
    const node = renderOverview(profile);
    if (!node) return false;
    target.appendChild(node);
    return true;
  };

  /** 供调试：手动取一次 profile。 */
  NS.snapshot = () => lastProfile;
})();
