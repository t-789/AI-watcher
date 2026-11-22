// 推荐流分析面板。
// 分析口径由服务端决定，面板负责展示观察、解释和依据。

(() => {
  const NS = (globalThis.__aiWatcherStreamAnalysis = globalThis.__aiWatcherStreamAnalysis || {});
  if (NS.__panelLoaded) return;
  NS.__panelLoaded = true;

  const HOST_ID = "ai-watcher-host";
  const REFRESH_MS = 2000;
  const STYLE_ID = "stream-analysis-panel-style";

  const CSS = `
.stream-analysis-summary { font-weight: 700; }
.stream-analysis-sent + .stream-analysis-sent { margin-top: 12px; }
.stream-analysis-evidence { margin-top: 12px; }
.stream-analysis-evidence summary { min-height: 36px; padding: 6px 0; color: var(--aw-accent); cursor: pointer; }
.stream-analysis-evidence li + li { margin-top: 8px; }
.stream-analysis-notes, .stream-analysis-vars { font-size: var(--aw-small); color: var(--aw-secondary); }
.aw-kv.stream-analysis-vars { grid-template-columns: minmax(0, 1fr) fit-content(45%); margin-top: 4px; }
.stream-analysis-unit { white-space: nowrap; }
.stream-analysis-notes li { margin-left: 14px; }
.stream-analysis-foot { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; padding: 8px 0; }
.stream-analysis-empty { color: var(--aw-secondary); padding: 4px 0; }
.stream-analysis-err { color: #9a3412; padding: 6px 0; }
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

  // ---------- 数据 ----------

  let lastProfile = null;
  let showReading = true;
  let timer = null;
  let container = null;
  let lastError = null;
  let pending = null;
  let settingsBusy = false;
  let settingsMessage = "";
  let rendered = "";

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

  function refresh() {
    if (pending) return pending;
    pending = send({ type: "mineProfile" }).then((res) => {
      if (res?.ok && res.data) {
        lastProfile = res.data;
        lastError = null;
      } else lastError = true;
      renderInto();
    }).finally(() => { pending = null; });
    return pending;
  }

  // ---------- 渲染 ----------

  function renderInto() {
    if (!container) return;
    const root = shadowRootOf();
    if (root) ensureStyle(root);
    const span = lastProfile?.run?.span_min;
    const next = JSON.stringify([lastError, showReading, settingsBusy, settingsMessage, lastProfile?.blocks,
      lastProfile?.summary, lastProfile?.samples, lastProfile?.notes, lastProfile?.diagnostics?.calibration_tier,
      lastProfile?.diagnostics?.thresholds_used, lastProfile?.ai, typeof span === "number" ? (span < 1 ? "<1" : Math.round(span)) : null]);
    if (next === rendered && container.firstChild) return;
    rendered = next;
    const opened = new Set([...container.querySelectorAll("details[open]")].map((el) => el.dataset.viewKey));
    const activeKey = root?.activeElement?.dataset.viewKey;
    const scroll = container.scrollTop;
    const wrap = h("div", "stream-analysis-wrap");
    const commit = () => {
      for (const detail of wrap.querySelectorAll("details[data-view-key]")) detail.open = opened.has(detail.dataset.viewKey);
      container.replaceChildren(wrap);
      if (activeKey) {
        [...wrap.querySelectorAll("[data-view-key]")].find((el) => el.dataset.viewKey === activeKey)?.focus({ preventScroll: true });
      }
      container.scrollTop = scroll;
    };

    if (!lastProfile && lastError) {
      const error = h("p", "stream-analysis-err", "暂时无法读取浏览分析，请检查本地服务后重试。");
      error.setAttribute("role", "status");
      wrap.appendChild(error);
      wrap.appendChild(refreshButton("重试"));
      commit();
      return;
    }
    if (!lastProfile) {
      const loading = h("p", "stream-analysis-empty", "正在读取浏览记录…");
      loading.setAttribute("role", "status");
      wrap.appendChild(loading);
      commit();
      return;
    }

    const blocks = lastProfile.blocks ?? [];
    if (lastError) {
      const status = h("p", "stream-analysis-err", "更新失败，正在显示上次结果。");
      status.setAttribute("role", "status");
      wrap.appendChild(status);
    }
    if (!blocks.length) {
      const empty = h("section", "aw-sec");
      empty.appendChild(h("h2", null, "等待浏览样本"));
      empty.appendChild(h("div", "stream-analysis-empty", "继续浏览 B 站，积累样本后即可查看分析。"));
      wrap.appendChild(empty);
      wrap.appendChild(renderFoot(lastProfile, false));
      commit();
      return;
    }

    wrap.appendChild(renderSummary(lastProfile));
    for (const block of blocks) wrap.appendChild(renderBlock(block));
    const details = h("details", "aw-details");
    details.dataset.viewKey = "sample-details";
    const summary = h("summary", null, "样本与统计口径");
    summary.dataset.viewKey = "samples";
    const content = h("div", "aw-detail-body");
    content.append(renderMeta(lastProfile), renderNotes(lastProfile));
    details.append(summary, content);
    wrap.appendChild(details);
    wrap.appendChild(renderFoot(lastProfile));
    commit();
  }

  function refreshButton(label) {
    const button = h("button", "aw-btn", label);
    button.type = "button";
    button.dataset.viewKey = "refresh";
    button.addEventListener("click", async () => {
      if (button.getAttribute("aria-disabled") === "true") return;
      button.setAttribute("aria-disabled", "true");
      button.textContent = "读取中…";
      try {
        await refresh();
      } finally {
        button.removeAttribute("aria-disabled");
        button.textContent = label;
      }
    });
    return button;
  }

  function evidenceRows(rows) {
    const list = h("dl", "aw-kv stream-analysis-vars");
    for (const [label, value] of rows) {
      const unit = label.match(/（[^（）]+）$/);
      const term = h("dt", null, unit ? label.slice(0, unit.index) : label);
      if (unit) term.appendChild(h("span", "stream-analysis-unit", unit[0]));
      list.append(term, h("dd", null, value ?? "—"));
    }
    return list;
  }

  const percent = (value) => Number.isFinite(value) ? (value * 100).toFixed(1).replace(/\.0$/, "") + "%" : "—";
  const number = (value) => Number.isFinite(value) ? Number(value.toFixed(4)) : value;
  const blockTitles = { A: "浏览内容", B: "主题与停留", C: "推荐内容" };
  const varLabels = {
    n: "样本数", gaze: "停留达标次数", imp: "推荐曝光", ratio: "占比", shortStayMs: "短停留阈值（毫秒）",
    minutes: "连续浏览分钟数", pauseMin: "分段间隔（分钟）", open: "打开次数", seconds: "秒数", bvid: "视频编号",
    play: "播放样本", sessions: "浏览段数", longest: "最长一段（分钟）", dir: "变化方向", cat: "内容主题",
    share: "占比", level: "阈值档位", platform: "推荐占比", user: "停留达标占比", diff: "原始差值",
    total: "推荐曝光", unique: "不同内容数", rate: "重复曝光率", run: "连续出现条数", name: "UP 主",
    authors: "UP 主数", hours: "发布时限（小时）", days: "发布时限（天）", topPct: "播放量排名分位",
    gap: "间隔条数", every: "出现频率（每几条）", ads: "广告数", fromHour: "起始小时", toHour: "结束小时",
    steps: "操作步数", entries: "内容入口数", unknown: "未识别占比", repeat: "重复曝光率", skip: "短停留占比",
    short_stay_ms: "短停留阈值（毫秒）", short_ratio_high: "高短停留比例阈值", known_rate_floor: "已识别率下限",
    continuous_min_minutes: "连续浏览门槛（分钟）", window_items: "近期样本窗口上限",
  };

  function formatVars(vars) {
    return Object.entries(vars).map(([name, value]) => [varLabels[name] || name, String(number(value))]);
  }

  function renderMeta(profile) {
    const s = profile.samples ?? {};
    const span = profile.run?.span_min;
    return evidenceRows([
      ["推荐曝光", s.impressions ?? 0], ["搜索结果曝光", s.search_impressions ?? 0],
      ["停留达标次数", s.gazed ?? 0], ["打开次数", s.opens ?? 0], ["播放记录", s.plays],
      ["不同内容数", s.unique_contents ?? 0], ["已识别主题占比", percent(s.known_rate)],
      ["记录时长", typeof span === "number" ? (span < 1 ? "不足 1" : Math.round(span)) + " 分钟" : "—"],
      ["校准阶段", profile.diagnostics?.calibration_tier ?? "T0"],
      ...formatVars(profile.diagnostics?.thresholds_used || {}),
    ]);
  }

  function renderSummary(profile) {
    const sec = h("section", "aw-sec");
    sec.appendChild(h("h2", null, "浏览摘要"));
    const summary = profile.summary;
    const v = summary?.vars ?? {};
    const summaries = {
      empty: "推荐记录还不够，暂时看不出分布特点。",
      blind: "部分内容的主题尚未识别，下方分布只反映已识别的内容。",
      narrow_repeat: "最近的推荐集中在少数主题，也多次出现相同的内容。",
      narrow_fresh: "最近的推荐主题较集中，其中不少内容是近期发布的。",
      hot: "最近的推荐以近期发布的内容为主。",
      head_only: "最近的推荐中，播放量较高的内容较常出现。",
      stuck: "这次连续浏览的时间较长，近期记录中较多卡片在短时间内被划过。",
      pushed: "近期记录中，较多卡片在短时间内被划过。",
      quick_skip: "在这次浏览记录中，较多卡片的可见停留时间较短。",
      normal: v.cat ? "能够识别主题的内容中，「" + v.cat + "」最常见。" : "当前记录还看不出明显的主题倾向。",
    };
    const modelText = summary?.source === "llm" && !/曝光|熵|重复率|总变差|中位数|阈值|\d|[%％]/.test(summary.text) ? summary.text : "";
    const text = modelText || summaries[summary?.story] || "当前没有可展示的浏览摘要。";
    sec.append(h("p", "stream-analysis-summary", text),
      h("p", "aw-explanation", "摘要描述已记录的内容与可见停留，具体数字和适用范围见下方依据。"));
    if (Object.keys(v).length) {
      const detail = h("details", "stream-analysis-evidence");
      detail.dataset.viewKey = "summary-details";
      const label = h("summary", null, "查看摘要依据");
      label.dataset.viewKey = "summary-evidence";
      detail.append(label, evidenceRows(formatVars(v)));
      sec.appendChild(detail);
    }
    return sec;
  }

  const readingNotes = {
    imp_count: "同一内容可以在不同的推荐位置或浏览时段出现多次，曝光次数与不同内容数分别统计。",
    gaze_ratio: "卡片在视口内达到可见范围和时间门槛，用于区分快速划过和较长停留。",
    low_engage_continue: "这个比例越高，代表近期卡片更常在短时间内被划过。",
    continuous_minutes: "连续时长按浏览记录之间的间隔划分，用于描述一段浏览延续了多久。",
    play_median: "中位数是把有播放记录的视频按播放时长排序后取中间值。",
    attention_top: "这一分布只统计达到可见停留门槛且已识别主题的记录。",
    dist_diff: "两组占比使用同一页面范围。可见停留占比来自达到停留门槛的样本。",
    repeat_heavy: "每个不同内容的首次曝光算一次，其余曝光计为重复。",
    repeat_rate: "每个不同内容的首次曝光算一次，其余曝光计为重复。",
    author_one: "这个比例越高，样本中的推荐越集中在同一个来源。",
    attention_drag: "短停留比例描述划过的速度。",
    night_span: "按本地时间统计记录时段。",
    structure_steps: "该步数来自对页面设置的人工记录。",
    options_count: "入口数来自对当前页面结构的人工记录。",
  };

  function displaySentence(s) {
    const v = s.vars ?? {};
    switch (s.key) {
      case "gaze_ratio": return percent(v.ratio) + " 的推荐卡片达到可见停留门槛。";
      case "low_engage_continue":
      case "attention_drag": return "最近 " + v.n + " 条卡片中，" + percent(v.ratio) + " 的可见停留短于 " + number(v.shortStayMs / 1000) + " 秒。";
      case "continuous_minutes": return "连续浏览 " + number(v.minutes) + " 分钟，期间未出现超过 " + v.pauseMin + " 分钟的间隔。";
      case "pace_median": return "相邻记录间隔的中位数为 " + number(v.seconds) + " 秒。";
      case "attention_top": return "停留达标且已识别的内容中，「" + v.cat + "」占比最高，为 " + percent(v.share) + "。";
      case "attention_level": return "「" + v.cat + "」占 " + percent(v.share) + "，按当前阈值归为" + ({ 最强: "占比较高", 最弱: "占比较低", 居中: "占比居中" }[v.level] || "待评估") + "。";
      case "attention_second": return "停留达标且已识别的内容中，「" + v.cat + "」占 " + percent(v.share) + "。";
      case "dist_diff": return "「" + v.cat + "」占推荐样本的 " + percent(v.platform) + "，占停留达标样本的 " + percent(v.user) + "。";
      case "persona": return "所记录的推荐中，「" + v.cat + "」占 " + percent(v.share) + "。";
      case "night_span": return percent(v.ratio) + " 的推荐曝光记录于 " + v.fromHour + " 至 " + v.toHour + " 点。";
      default: return s.text;
    }
  }

  function renderBlock(block) {
    const sec = h("section", "aw-sec");
    const title = blockTitles[block.id] || block.title;
    sec.appendChild(h("h2", null, title));
    const evidence = h("details", "stream-analysis-evidence");
    evidence.dataset.viewKey = "block-" + block.id;
    const summary = h("summary", null, "查看依据");
    summary.dataset.viewKey = "evidence-" + block.id;
    summary.setAttribute("aria-label", "查看依据：" + title);
    const rows = h("ol", "stream-analysis-notes");
    for (const s of block.sentences ?? []) {
      const line = displaySentence(s);
      const row = h("div", "stream-analysis-sent");
      row.appendChild(h("p", null, line));
      if (showReading && readingNotes[s.key]) row.appendChild(h("p", "aw-explanation", readingNotes[s.key]));
      sec.appendChild(row);
      if (s.vars && Object.keys(s.vars).length) {
        const item = h("li");
        item.append(h("p", null, line), evidenceRows(formatVars(s.vars)));
        rows.appendChild(item);
      }
    }
    if (rows.childElementCount) {
      evidence.append(summary, rows);
      sec.appendChild(evidence);
    }
    return sec;
  }

  function renderNotes(profile) {
    const ul = h("ul", "stream-analysis-notes");
    for (const n of profile.notes ?? []) {
      const text = n.key === "scope_note" ? "统计范围为扩展记录的可见卡片，停留指标基于视口和时间门槛。"
        : n.key === "inferred_note" ? "部分类别根据标题识别，分类可能有偏差。"
        : n.key === "known_note" ? "分布仅统计能够识别主题的记录。部分类别可能未被识别。" : n.text;
      ul.appendChild(h("li", null, text));
    }
    return ul;
  }

  function renderFoot(profile, canRead = true) {
    const sec = h("div");
    const foot = h("div", "stream-analysis-foot");

    if (canRead && profile.blocks?.some((block) => block.sentences?.some((s) => readingNotes[s.key]))) {
      const readingBtn = h("button", "aw-btn", showReading ? "隐藏解读" : "显示解读");
      readingBtn.type = "button";
      readingBtn.dataset.viewKey = "reading";
      readingBtn.setAttribute("aria-pressed", String(showReading));
      readingBtn.addEventListener("click", () => {
        showReading = !showReading;
        renderInto();
      });
      foot.appendChild(readingBtn);
    }

    const aiOn = !!profile.ai?.enabled;
    const aiBtn = h("button", "aw-btn", aiOn ? "关闭摘要润色" : "开启摘要润色");
    aiBtn.type = "button";
    aiBtn.dataset.viewKey = "summary-setting";
    aiBtn.setAttribute("aria-disabled", String(settingsBusy));
    aiBtn.addEventListener("click", async () => {
      if (settingsBusy) return;
      settingsBusy = true;
      settingsMessage = "正在更新设置…";
      renderInto();
      const res = await send({ type: "mineAi", body: { enabled: !aiOn } });
      settingsBusy = false;
      settingsMessage = !res?.ok ? "未能更新设置，请重试。"
        : !aiOn && res.data?.has_key === false ? "摘要润色不可用，请检查服务配置。" : "设置已更新。";
      if (pending) await pending;
      if (res?.ok) await refresh();
      else renderInto();
    });
    foot.append(aiBtn, refreshButton("刷新"));
    const mode = aiOn && profile.ai.mode === "live" ? "摘要润色已开启"
      : aiOn ? "暂用基础摘要" : "使用基础摘要";
    foot.appendChild(h("span", "stream-analysis-notes", mode));
    const status = h("p", "aw-status", settingsMessage);
    status.setAttribute("role", "status");
    sec.append(foot, status);
    return sec;
  }

  // ---------- 对外接口（overlay.js 调用） ----------

  NS.render = function render(target) {
    container = target || null;
    renderInto();
    if (timer) clearInterval(timer);
    timer = setInterval(() => {
      if (!container || container.hidden) return;
      refresh().catch(() => {});
    }, REFRESH_MS);
    refresh().catch(() => {});
  };

  NS.stop = function stop() {
    if (timer) clearInterval(timer);
    timer = null;
    container = null;
  };

  /** overlay 用：面板是否可用（脚本加载失败时它就不显示页签）。 */
  NS.available = true;

  /** 供调试：手动取一次 profile。 */
  NS.snapshot = () => lastProfile;
})();
