// 推荐流分析面板（「推荐观察 → 浏览分析」）。
//
// 结构与顺序：
//   0. 结论：实际成立的模型事件（claims / forms），本地生成，不依赖模型。
//   1. 说明：表述层把事实单写成四段话（你实际做的 / 平台那边 / 对照 / 状态与机制）。
//      **没有 Key / 调用失败 / 输出不合规时不出任何固定文案**，只说"需要配置 API Key"或"这次没能生成"，
//      并把依据留在下面。它不再是“结论”，并明确按情况类型组织。
//   2. 依据：支撑模型事件与说明的事实（含精确数字，由本地计算）。
//
// 口径：说明里不出现数字；数字只留在依据区。
// 取数：打开抽屉时取一次，之后不自动刷新（见下方 PENDING_POLL_* 的说明）。
// 样式只注入本面板自己的 CSS，复用抽屉的 .aw-sec / .aw-btn。

(() => {
  const NS = (globalThis.__aiWatcherStreamAnalysis = globalThis.__aiWatcherStreamAnalysis || {});
  if (NS.__panelLoaded) return;
  NS.__panelLoaded = true;

  const HOST_ID = "ai-watcher-host";
  // 取数策略（2026-12-14 改）：**打开期间不自己刷新**。
  // 原来是 2 秒一取：数据每落一点（新曝光、可见时长累积）事实单就换一次身份，表述层就再调一次模型，
  // 于是面板开着不动也在反复请求，写出来的话几乎一样。现在的口径是——
  //   ① 打开时取一次（这次取的是"新结论"）；
  //   ② 只有说明还在生成时追取，且最多 PENDING_POLL_MAX 次就停；
  //   ③ 其余一律等用户自己点「刷新」，或关掉抽屉再打开。
  const PENDING_POLL_MS = 1500;
  // 单次生成最长 45s、外层还有重试；12 次退避约 100s，仍可能停在「正在生成」。
  // 20 次阶梯退避约 180s（测试守住 ≤20），并在等完后给出可重试出口。
  const PENDING_POLL_MAX = 20;
  const STYLE_ID = "stream-analysis-panel-style";

  const CSS = `
.stream-analysis-wrap { display: flex; flex-direction: column; gap: 12px; }
.stream-analysis-speech {
  position: relative; overflow: hidden; border-radius: 14px; padding: 16px;
  color: #ffffff; line-height: 1.68; font-size: var(--aw-text);
  background:
    radial-gradient(90% 80% at 100% 0%, rgba(59, 130, 246, 0.34) 0%, transparent 62%),
    radial-gradient(60% 60% at 0% 100%, rgba(14, 165, 233, 0.18) 0%, transparent 58%),
    linear-gradient(155deg, #0b1120 0%, #111c3a 58%, #162958 100%);
  box-shadow: 0 10px 26px rgba(15, 23, 42, 0.16), 0 2px 6px rgba(15, 23, 42, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.15);
}
.stream-analysis-speech p { margin: 0; color: #ffffff; }
.stream-analysis-speech p + p { margin-top: 8px; color: rgba(226, 232, 240, 0.94); }
.stream-analysis-speech-mark { display: block; margin-top: 10px; font-size: var(--aw-xs); color: rgba(148, 163, 184, 0.9); }
.stream-analysis-speech[data-state="hint"],
.stream-analysis-speech[data-state="loading"] {
  background: var(--aw-surface); color: var(--aw-ink);
  border: 1px solid var(--aw-card-border); box-shadow: var(--aw-slot-shadow);
}
.stream-analysis-speech[data-state="hint"] p,
.stream-analysis-speech[data-state="loading"] p { color: var(--aw-ink); }
.stream-analysis-speech[data-state="hint"] .stream-analysis-speech-body { color: var(--aw-secondary); }
.stream-analysis-speech[data-state="loading"] .stream-analysis-speech-mark { color: var(--aw-secondary); }
.stream-analysis-speech-title { font-size: var(--aw-text); font-weight: 650; }
.stream-analysis-speech-body { font-size: var(--aw-small); margin-top: 4px; }
.stream-analysis-block + .stream-analysis-block { margin-top: 10px; padding-top: 10px; border-top: 1px solid var(--aw-line); }
.stream-analysis-block-head { font-size: var(--aw-xs); font-weight: 650; color: var(--aw-secondary); margin: 0 0 4px; }
.stream-analysis-list { margin: 0; padding: 0; list-style: none; }
.stream-analysis-list li { font-size: var(--aw-small); color: var(--aw-ink); padding: 2px 0; line-height: 1.55; }
.stream-analysis-list a {
  display: inline-flex; align-items: center; gap: 5px; color: var(--aw-accent-soft-ink); font-weight: 600;
  text-decoration: none; background: var(--aw-accent-soft); padding: 4px 10px; border-radius: 8px;
  transition: background 120ms ease;
}
.stream-analysis-list a:hover, .stream-analysis-list a:focus-visible { background: var(--aw-accent-soft-hover); }
.stream-analysis-progress { font-size: var(--aw-text); color: var(--aw-ink); margin: 0; line-height: 1.6; }
.stream-analysis-caption { font-size: var(--aw-xs); color: var(--aw-secondary); margin-top: 4px; font-variant-numeric: tabular-nums; }
.stream-analysis-notes { font-size: var(--aw-xs); color: var(--aw-secondary); line-height: 1.5; }
.stream-analysis-units { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 8px; }
.stream-analysis-unit { padding: 8px 10px; border-radius: 8px; background: var(--aw-well); border: 1px solid var(--aw-line); }
.stream-analysis-unit-head { font-size: var(--aw-small); color: var(--aw-ink); line-height: 1.58; font-variant-numeric: tabular-nums; }
.stream-analysis-foot { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.stream-analysis-err { color: var(--aw-danger); padding: 6px 0; font-size: var(--aw-small); }
.stream-analysis-sk { display: flex; flex-direction: column; gap: 8px; }
.stream-analysis-sk-line { height: 11px; border-radius: 999px; background: linear-gradient(90deg, var(--aw-skel-a) 25%, var(--aw-skel-b) 50%, var(--aw-skel-a) 75%); background-size: 200% 100%; animation: awSkShimmerPanel 1.4s ease-in-out infinite; }
@media (prefers-reduced-motion: reduce) { .stream-analysis-sk-line { animation: none; } }
@keyframes awSkShimmerPanel { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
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

  // ---------- 状态 ----------

  let lastProfile = null;
  let lastError = null;
  let refreshing = false;
  let container = null;
  /** 本次打开是否已经取过：取过就不再自动取，切页签回来只重画。 */
  let loaded = false;
  /** 只给"说明还在生成"用的追取计时器。 */
  let pollTimer = null;
  let pollLeft = 0;
  /** 切走时还在追、切回来要接着追（内容已生成但还没拿到）。 */
  let pendingUnfinished = false;
  /** 本轮追取次数用完仍然是 pending：界面给"稍后重试"出口，而不是永远显示正在生成。 */
  let pendingExhausted = false;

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

  /**
   * 取一次 profile。
   * @param {boolean} fresh true = 让服务端丢掉这一份事实单的旧结论、重新生成（打开与手动刷新走这条）；
   *                        false = 能复用就复用（只在追"还在生成"的时候用）。
   * @returns {Promise<object|null>} 本次拿到的 profile（拿不到就是上一次的）
   */
  async function refresh(fresh = false) {
    if (refreshing) return lastProfile;
    refreshing = true;
    try {
      const res = await send(fresh ? { type: "mineProfile", fresh: true } : { type: "mineProfile" });
      if (res && res.ok && res.data) {
        lastProfile = res.data;
        lastError = null;
        if (lastProfile.expression?.reason !== "pending") pendingExhausted = false;
      } else {
        lastError = (res && res.error && res.error.message) || "本地服务未响应";
      }
      renderInto();
      return lastProfile;
    } finally {
      refreshing = false;
    }
  }

  function stopPoll() {
    if (pollTimer) clearTimeout(pollTimer);
    pollTimer = null;
    pollLeft = 0;
  }

  /**
   * 追取间隔：前几次 1.5s / 3s / 6s，之后 10s 封顶。
   * 次数上限仍是 PENDING_POLL_MAX（12 次），但总等待窗口约 100 秒——
   * 单次生成最长 45 秒、失败还会重试一轮，原来 12×1.5=18 秒根本等不到。
   */
  function pendingDelay() {
    const done = PENDING_POLL_MAX - pollLeft;
    return Math.min(10000, PENDING_POLL_MS * Math.pow(2, Math.min(done, 3)));
  }

  /** 说明还在生成时的追取：最多 PENDING_POLL_MAX 次，拿到结果或面板收起来就停。 */
  function startPoll() {
    if (pollTimer || pollLeft > 0) return;
    pendingExhausted = false;
    pollLeft = PENDING_POLL_MAX;
    const tick = async () => {
      pollTimer = null;
      if (!container || pollLeft <= 0) return;
      pollLeft -= 1;
      const profile = await refresh(false);
      if (!container) return;
      if (profile && profile.expression?.reason === "pending" && pollLeft <= 0) {
        pendingExhausted = true;
        renderInto();
      }
      if (!profile || profile.expression?.reason !== "pending" || pollLeft <= 0) return;
      pollTimer = setTimeout(tick, pendingDelay());
    };
    pollTimer = setTimeout(tick, PENDING_POLL_MS);
  }

  /**
   * 取一次。`fresh` 由调用方决定：打开面板与点「刷新」是真取新的，追 pending 是复用。
   * **不再有固定节拍**：这里只发一次请求，之后要么等用户动手，要么等生成结束。
   */
  async function load(fresh) {
    stopPoll();
    // **先记"取过了"**再等结果：请求还在路上时如果又画了一次，不该再发一次。
    loaded = true;
    const profile = await refresh(fresh === true);
    if (profile && profile.expression && profile.expression.reason === "pending") startPoll();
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
   * 骨架：还没有 profile 的时候先把框架画出来（说明 / 依据），
   * 拿到数据后再整块替换。用户看到的是"正在读取"，不是一片空白。
   */
  function renderSkeleton(note) {
    const wrap = h("div", "stream-analysis-wrap");
    wrap.dataset.state = "skeleton";

    const speech = h("section", "aw-sec");
    speech.dataset.block = "speech";
    speech.appendChild(h("h2", null, "说明"));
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

    return wrap;
  }

  function renderInto() {
    if (!container) return;
    const root = shadowRootOf();
    if (root) ensureStyle(root);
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
    const expression = profile.expression ?? null;

    // 0. 结论（2026-12-18）：只放实际成立的模型事件。它和 base / stages 里的
    //    “点开少、没看完、没搜过、有类没点开”分开——后者是记录与条件，不是模型事件。
    //    结论是本地投影，不经过模型；下面的四段降为“说明”，不再叫结论。
    //    数据不足/没有主结论时，连结论也不先上屏，避免和“先不判断”的提示打架。
    const insufficient = expression && (expression.analysis_state === "insufficient" || expression.analysis_state === "no_main");
    if (!insufficient) {
      const conclusion = renderConclusion(profile);
      if (conclusion) wrap.appendChild(conclusion);
    }

    // 1. 说明（四段保留：动作 / 平台 / 对照 / 情况与收口；结论仍见上方）
    wrap.appendChild(renderReadout(expression, profile));

    // 2. 依据（表述层：支撑上面每条结论的事实，含精确数字）
    wrap.appendChild(renderEvidence(expression));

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
        // 用户主动点：这是"看得见的一次请求"，取新的结论。
        await load(true);
      } finally {
        button.disabled = false;
        button.textContent = label;
      }
    });
    return button;
  }

  function validEventList(list) {
    return (Array.isArray(list) ? list : [])
      .filter((e) => e && typeof e.statement === "string" && e.statement.trim());
  }

  function conclusionOf(profile) {
    const direct = profile?.conclusion;
    if (direct && (direct.kind || direct.core_event || Array.isArray(direct.other_events))) return direct;
    // 兼容旧服务：上一版只有 event_report，没有 conclusion。
    const report = profile?.event_report;
    if (!report || !Array.isArray(report.events)) return null;
    const events = validEventList(report.events);
    const core = events.find((e) => e.is_core === true) ?? null;
    return {
      kind: events.length > 0 ? "event" : "no_event",
      event_count: events.length,
      core_event: core,
      other_events: events.filter((e) => e !== core),
      state: null,
    };
  }

  /**
   * 结论：只放判定层 claims / forms 里实际成立的模型事件。
   * 情况类型、记录条件和旧四段都不在这里；它们降为下面的“说明”。
   */
  function renderConclusion(profile) {
    const conclusion = conclusionOf(profile);
    if (!conclusion) return null;
    const core = validEventList(conclusion.core_event ? [conclusion.core_event] : [])[0] ?? null;
    const other = validEventList(conclusion.other_events);
    const events = core ? [core, ...other.filter((e) => e !== core)] : other;
    const sec = h("section", "aw-sec");
    sec.dataset.block = "conclusion";
    sec.appendChild(h("h2", null, "结论"));

    if (events.length === 0) {
      sec.appendChild(h("p", "stream-analysis-caption", "这次没有判出独立的模型事件。下面的说明仍按情况类型组织，不等同于结论。"));
      return sec;
    }

    const ul = h("ul", "stream-analysis-units");
    for (const event of events) {
      const li = h("li", "stream-analysis-unit");
      const isCore = event === core || event.is_core === true;
      li.dataset.role = isCore ? "core-event" : "event";
      li.appendChild(h("div", "stream-analysis-unit-head", event.statement.trim()));
      const fact = typeof event.fact === "string" && event.fact.trim() ? event.fact.trim() : "";
      const meta = [isCore ? "主要事件" : "", fact].filter(Boolean).join(" · ");
      if (meta) li.appendChild(h("div", "stream-analysis-caption", meta));
      ul.appendChild(li);
    }
    sec.appendChild(ul);

    const flags = profile?.event_report?.condition_flags ?? {};
    const hasCondition = flags.no_completion === true || flags.no_search === true || flags.unopened_categories === true;
    if (hasCondition) {
      sec.appendChild(h("p", "stream-analysis-caption", "点开、看完、搜索、点开的类目是判断用的记录；它们不是上面的结论，仍作为下面说明的依据出现。"));
    }
    return sec;
  }

  /** 说明区：四段都保留（动作 / 平台 / 对照 / 情况与收口），不隐藏第④段——**不补模板句**。 */
  function renderReadout(expression, profile = null) {
    const sec = h("section", "aw-sec");
    sec.dataset.block = "speech";
    sec.dataset.role = "explanation";
    sec.appendChild(h("h2", null, "说明"));
    const hasConclusion = conclusionOf(profile) !== null;
    const noConclusion = expression && (expression.analysis_state === "insufficient" || expression.analysis_state === "no_main");
    sec.appendChild(h(
      "div",
      "stream-analysis-caption",
      noConclusion
        ? "本次数据不足以形成事件结论，暂不显示结论。"
        : hasConclusion
          ? "下面是这次的四段说明：动作、平台、对照，以及这次的情况与收口；模型事件结论见上方。"
          : "下面四段是按情况类型组织的情况说明；模型事件结论见上方。",
    ));
    const box = h("div", "stream-analysis-speech");
    const paras = Array.isArray(expression?.readout) ? expression.readout.filter((p) => typeof p === "string" && p.trim()) : [];

    // 模型还在生成：先占住这一块，其他部分照常显示（骨架化，不整块空白）。
    if (expression && expression.reason === "pending") {
      if (pendingExhausted) {
        box.dataset.state = "hint";
        box.appendChild(h("p", "stream-analysis-speech-title", "这次没有等到说明"));
        box.appendChild(h("p", "stream-analysis-speech-body", "可以稍后点刷新再取，或先看下面的依据。"));
        sec.appendChild(box);
        const row = h("div", "stream-analysis-foot");
        row.appendChild(refreshButton("刷新"));
        sec.appendChild(row);
        return sec;
      }
      box.dataset.state = "loading";
      box.appendChild(skLines(["94%", "86%"]));
      box.appendChild(h("span", "stream-analysis-speech-mark", "正在生成说明…"));
      sec.appendChild(box);
      return sec;
    }

    if (expression && expression.available === true && paras.length > 0) {
      box.dataset.state = "ok";
      for (const para of paras) box.appendChild(h("p", null, para));
      box.appendChild(h("span", "stream-analysis-speech-mark", "措辞由模型生成；模型事件结论见上方，说明与数字由本地计算"));
      sec.appendChild(box);
      return sec;
    }

    // 数据不足必须在“生成”之前说清楚：没有可用的模型任务，也没有在等模型。
    // analysis_state 与 reason 分开，旧客户端读 reason 仍兼容。
    if (expression && (expression.analysis_state === "insufficient" || expression.analysis_state === "no_main")) {
      const title = expression.analysis_state === "no_main" ? "没有形成可用的说明" : "数据还不够";
      box.dataset.state = "hint";
      box.appendChild(h("p", "stream-analysis-speech-title", title));
      const reasons = (Array.isArray(expression.blockers) ? expression.blockers : [])
        .map((item) => (item && typeof item.text === "string" ? item.text.trim() : ""))
        .filter(Boolean);
      box.appendChild(h("p", "stream-analysis-speech-body", reasons.join(" ") || "这段时间的记录还不足以生成说明。"));
      sec.appendChild(box);
      return sec;
    }

    box.dataset.state = "hint";
    const reason = expression ? expression.reason : "no_facts";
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
    if (reason === "insufficient") {
      return {
        title: "数据还不够",
        body: "这段时间的记录还不足以生成说明。下面的依据照常显示。",
      };
    }
    if (reason === "no_facts") {
      return {
        title: "这次没有算出分析结果",
        body: "本地判定层没有返回可用结果，下面的依据可能不完整。",
      };
    }
    if (reason === "failed") {
      return {
        title: "这次没能生成说明",
        body: "模型调用没有成功。下面的依据照常显示，可以点重试再试一次。",
      };
    }
    if (reason === "noncompliant") {
      return {
        title: "这次生成的说明没有通过校验，已丢弃",
        body: "措辞与依据对不上时我们直接丢弃，不换成相近的说法。下面的依据照常显示。",
      };
    }
    if (reason === "no_claims") {
      return {
        title: "这次没有能立住的结论",
        body: "记录还不够给出一句说明。下面的依据照常显示。",
      };
    }
    if (reason === "no_key" || reason === "no_exit") {
      return {
        title: "需要连接模型才能生成说明",
        body: "请在 AI Watcher 桌面端「服务连接」配置模型后可用。依据与数字由本地计算。",
      };
    }
    return {
      title: "这次没有可用的说明",
      body: "下面的依据与数字仍由本地计算。可以点重试再取一次。",
    };
  }

  /**
   * 概览（抽屉「概览」页用）：最上面是"现在可以往哪走"，下面依次是这一步的依据、
   * 你想看的方向、按你写的判据。四块都由表述层写成话，这里只负责排版。
   */
  function renderOverview(profile) {
    if (!profile) return null;
    const expression = profile.expression ?? null;
    const ov = expression?.overview ?? null;
    const local = profile.advice && typeof profile.advice.text === "string" ? profile.advice.text.trim() : "";
    const pending = expression?.reason === "pending";
    if (expression?.analysis_state === "insufficient" || expression?.analysis_state === "no_main") {
      const title = expression.analysis_state === "no_main" ? "没有形成可用的说明" : "数据还不够";
      sec.appendChild(h("p", "stream-analysis-progress", title));
      const reasons = (Array.isArray(expression.blockers) ? expression.blockers : [])
        .map((item) => (item && typeof item.text === "string" ? item.text.trim() : ""))
        .filter(Boolean);
      if (reasons.length) sec.appendChild(h("div", "stream-analysis-caption", reasons.join(" ")));
      appendAdviceBasis(sec, profile);
      appendOverviewAction(sec, profile);
      appendOverviewLimits(sec, profile);
      return sec;
    }
    // 概览本身由本地事实单组装，不依赖模型。说明还在生成时也先把本地这条
    // 「现在可以做什么」放出来；等说明完成后再自动换成完整结果，而不是让整块
    // 停在「建议正在生成」。
    const headline = typeof ov?.headline === "string" && ov.headline.trim()
      ? ov.headline.trim()
      : local;
    const basis = typeof ov?.basis === "string" && ov.basis.trim() ? ov.basis.trim() : "";
    const sec = h("section", "aw-sec");
    sec.dataset.block = "overview";
    sec.appendChild(h("h2", null, "方向建议"));

    if (pending) {
      if (!headline) {
        sec.appendChild(h("div", "stream-analysis-caption", "建议正在生成…"));
        return sec;
      }
      sec.appendChild(h("p", "stream-analysis-progress", headline));
      if (basis) sec.appendChild(h("div", "stream-analysis-caption", basis));
      appendAdviceBasis(sec, profile);
      const note = h("div", "stream-analysis-caption", "说明还在生成，这条方向建议先按本地记录给出。");
      note.dataset.role = "overview-pending-note";
      note.setAttribute("role", "status");
      sec.appendChild(note);
      appendOverviewAction(sec, profile);
      appendOverviewLimits(sec, profile);
      return sec;
    }

    if (!headline) {
      sec.appendChild(h("p", "stream-analysis-progress",
        expression && (expression.reason === "no_key" || expression.reason === "no_exit")
          ? "需要连接模型才能给出方向建议。"
          : "这次没有可以给的方向建议。"));
      appendOverviewAction(sec, profile);
      appendOverviewLimits(sec, profile);
      return sec;
    }

    sec.appendChild(h("p", "stream-analysis-progress", headline));
    if (basis) sec.appendChild(h("div", "stream-analysis-caption", basis));
    appendAdviceBasis(sec, profile);
    appendOverviewAction(sec, profile);
    appendOverviewLimits(sec, profile);
    return sec;
  }

  /** 搜索动作的入口：链接地址与查询词由服务端给，这里只负责显示（不在文字里塞 URL）。 */
  function appendOverviewAction(sec, profile) {
    const search = profile.advice?.search ?? null;
    if (profile.advice?.action !== "search" || !search || typeof search.url !== "string" || !/^https?:\/\//.test(search.url)) return;
    const block = h("div", "stream-analysis-block");
    const ul = h("ul", "stream-analysis-list");
    const li = h("li");
    const link = h("a", null, "搜一下「" + (typeof search.query === "string" && search.query ? search.query : "相关方向") + "」");
    link.href = search.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.dataset.role = "search-link";
    li.appendChild(link);
    ul.appendChild(li);
    block.appendChild(ul);
    sec.appendChild(block);
  }

  function appendOverviewLimits(sec, profile) {
    // 判定阈值还没用真实数据校准：这句必须留着，别让读者以为数字已经验证过。
    if (Array.isArray(profile.uncalibrated) && profile.uncalibrated.length > 0) {
      sec.appendChild(h("div", "stream-analysis-caption", "判定用的 " + profile.uncalibrated.length + " 个阈值还没有用真实数据校准，先按设计值算。"));
    }
  }

  /**
   * P3：建议目前仍由 main_type 驱动。它可以是建议，但不能借“结论”的名字出现；
   * 在事件结论成为主结论后，这里必须明确告诉读者它按什么生成。
   */
  function appendAdviceBasis(sec, profile) {
    if (profile?.advice?.basis !== "main_type") return;
    sec.appendChild(h("div", "stream-analysis-caption", "这条建议按情况类型给出，不是上方的模型事件结论。"));
  }

  /** 依据区：默认折叠的雕塑感抽屉模块，点击按需展开精确数字。 */
  function renderEvidence(expression) {
    const fold = h("details", "aw-acc");
    fold.dataset.block = "evidence";
    // 依据是普通用户核对「这段话凭什么」的直接入口，默认展开；
    // 读者可以先看说明，再往下核对模型事件与说明对应的数字与事实。
    fold.open = true;
    const items = Array.isArray(expression?.evidence) ? expression.evidence.filter((e) => e && typeof e.text === "string" && e.text) : [];
    const sum = h("summary");
    const left = h("span", "aw-acc-left", "计算依据");
    const right = h("span", "aw-acc-right");
    if (items.length) right.appendChild(h("span", "aw-acc-count", String(items.length)));
    right.appendChild(h("span", "aw-acc-plus", "+"));
    sum.append(left, right);
    const body = h("div", "aw-acc-body");
    if (items.length === 0) {
      const copy = expression && expression.reason === "pending"
        ? "说明生成后，这里会列出对应的依据。"
        : "这次没有可列的依据。";
      body.appendChild(h("div", "stream-analysis-caption", copy));
    } else {
      const ul = h("ul", "stream-analysis-units");
      for (const item of items) {
        const li = h("li", "stream-analysis-unit");
        li.appendChild(h("div", "stream-analysis-unit-head", item.text));
        ul.appendChild(li);
      }
      body.appendChild(ul);
    }
    fold.append(sum, body);
    return fold;
  }

  function renderFoot(profile) {
    const sec = h("section", "aw-sec");
    const foot = h("div", "stream-analysis-foot");
    foot.appendChild(refreshButton("刷新"));

    const expression = profile.expression ?? null;
    const ai = profile.ai ?? {};
    let state;
    if (expression && expression.reason === "pending") state = pendingExhausted
      ? "这次没有等到说明 · 可以点刷新重试 · 依据为本地计算"
      : "说明正在生成 · 依据为本地计算";
    else if (expression && expression.available === true) state = "依据为本地计算";
    else state = "依据为本地计算";

    foot.appendChild(h("span", "stream-analysis-notes", state));
    if (ai.has_key !== true) {
      foot.appendChild(h("span", "stream-analysis-notes", "未连接模型"));
    }
    sec.appendChild(foot);
    const scopeNote = profile?.scope?.account_note;
    if (typeof scopeNote === "string" && scopeNote.trim()) {
      sec.appendChild(h("div", "stream-analysis-caption", scopeNote.trim()));
    }
    return sec;
  }

  // ---------- 对外接口（overlay.js 调用） ----------

  /**
   * 画进容器。**只在本次打开还没取过的时候发一次请求**：
   * 切页签切回来只重画，不会因为来回点就反复要新结论。
   */
  NS.render = function render(target) {
    container = target || null;
    // 先画（有上一次的就先给上一次的，没有就立骨架），再去取
    renderInto();
    if (!loaded) void load(true);
    // 切走时还在追：切回来接着追同一个结果（不重发 fresh，不重复调模型）。
    if (loaded && !refreshing && (pendingUnfinished || lastProfile?.expression?.reason === "pending")) {
      pendingUnfinished = false;
      if (!pollTimer) {
        stopPoll();
        startPoll();
      }
    }
  };

  /**
   * 抽屉打开时调用：本次打开算新的一轮。
   * 保留上一次的内容继续显示，只是允许再取一次新结论——不用先白一下。
   */
  NS.newSession = function newSession() {
    stopPoll();
    loaded = false;
    pendingUnfinished = false;
    pendingExhausted = false;
    lastError = null;
  };

  /** 抽屉收起 / 切到别的页签：停掉计时器，不留在页面上空转。 */
  NS.stop = function stop() {
    pendingUnfinished = Boolean(lastProfile && lastProfile.expression && lastProfile.expression.reason === "pending");
    stopPoll();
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
    const root = (typeof target.getRootNode === "function" && target.getRootNode() instanceof ShadowRoot)
      ? target.getRootNode()
      : shadowRootOf();
    if (root) ensureStyle(root);
    target.textContent = "";
    const node = renderOverview(profile);
    if (!node) return false;
    target.appendChild(node);
    return true;
  };

  /** 供调试：手动取一次 profile。 */
  NS.snapshot = () => lastProfile;
})();
