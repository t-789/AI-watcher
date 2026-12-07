// 推荐流分析面板（「推荐观察 → 浏览分析」）。
//
// 结构与顺序（M8 / M11 / 前端规范 §7）：
//   1. 解读：由说话层（src/server/stream-analysis/speech.js）把 SemUnit 成句，最多 NARRATIVE_MAX 句。
//      **没有 Key / 调用失败 / 输出不合规时不出任何固定文案**，只说"需要配置 API Key"或"这次没能生成"，
//      并把结构化依据留在下面（本轮硬规则：取消"不用大模型的说话模式"）。
//   2. 概览三块：建议搜索 / 可以点开看看 / 目标完成度。每块单独为空就整块不显示，不用「暂无」占位。
//   3. 依据：语义单元（claim + evidence + limits）、两栏对照数据、样本与口径、命中事件。
//
// 口径：解读句里不出现数字；数字只留在依据区与概览的完成度一行。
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
.stream-analysis-events { font-size: 13px; color: #172136; line-height: 1.6; }
.stream-analysis-events li { margin-left: 14px; }
.stream-analysis-badge { display: inline-block; border-radius: 3px; padding: 0 4px; margin-right: 4px; font-size: 12px; }
.stream-analysis-badge[data-state="on"] { background: #d8f0dd; color: #1c6b34; }
.stream-analysis-badge[data-state="hint"] { background: #fff2cc; color: #7a5b00; }
.stream-analysis-foot { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding-top: 6px; border-top: 1px solid #d5dde8; }
.stream-analysis-empty { color: #4a5768; padding: 6px 0; font-size: 15px; }
.stream-analysis-err { color: #9a3412; padding: 6px 0; font-size: 15px; }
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
  let timer = null;
  let container = null;
  let lastError = null;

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
    const res = await send({ type: "mineProfile" });
    if (res && res.ok && res.data) {
      lastProfile = res.data;
      lastError = null;
    } else {
      lastError = (res && res.error && res.error.message) || "本地服务未响应";
    }
    renderInto();
  }

  // ---------- 渲染 ----------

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
      wrap.appendChild(h("div", "stream-analysis-empty", "正在读取本次数据…"));
      container.appendChild(wrap);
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

    // 2. 概览三块已经搬到「概览」页（overlay 里渲染），这里不再重复画一遍。
    //    理由：同一份建议在抽屉里出现两次会让人以为是两条不同结论。

    // 3. 依据
    wrap.appendChild(renderEvidence(discourse, profile.display));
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

  /** 概览三块：各自为空就不显示；三块都空则整节不出现。 */
  function renderOverview(overview) {
    if (!overview) return null;
    const search = Array.isArray(overview.search) ? overview.search : [];
    const candidates = Array.isArray(overview.candidates) ? overview.candidates : [];
    const progress = typeof overview.progress === "string" && overview.progress ? overview.progress : null;
    if (search.length === 0 && candidates.length === 0 && !progress) return null;

    const sec = h("section", "aw-sec");
    sec.dataset.block = "overview";
    sec.appendChild(h("h2", null, "概览"));

    if (search.length > 0) {
      const block = h("div", "stream-analysis-block");
      block.appendChild(h("h3", "stream-analysis-block-head", "建议搜索"));
      const ul = h("ul", "stream-analysis-list");
      for (const item of search) {
        const label = typeof item?.label === "string" && item.label ? item.label : (typeof item?.query === "string" ? item.query : null);
        if (!label) continue;
        ul.appendChild(h("li", null, label));
      }
      if (ul.childElementCount > 0) block.appendChild(ul);
      if (block.childElementCount > 1) sec.appendChild(block);
    }

    if (candidates.length > 0) {
      const block = h("div", "stream-analysis-block");
      block.appendChild(h("h3", "stream-analysis-block-head", "可以点开看看"));
      const ul = h("ul", "stream-analysis-list");
      for (const item of candidates) {
        const title = typeof item?.title === "string" && item.title ? item.title : null;
        if (!title) continue;
        const li = h("li");
        if (typeof item?.url === "string" && /^https?:\/\//.test(item.url)) {
          // 链接带标题（前端规范 §5），新标签打开，不接管平台页面
          const a = h("a", null, title);
          a.href = item.url;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          li.appendChild(a);
        } else {
          li.textContent = title;
        }
        ul.appendChild(li);
      }
      if (ul.childElementCount > 0) block.appendChild(ul);
      if (block.childElementCount > 1) sec.appendChild(block);
    }

    if (progress) {
      const block = h("div", "stream-analysis-block");
      block.appendChild(h("h3", "stream-analysis-block-head", "目标完成度"));
      block.appendChild(h("p", "stream-analysis-progress", progress));
      sec.appendChild(block);
    }

    return sec.childElementCount > 1 ? sec : null;
  }

  /** 依据区：语义单元（claim / 依据 / 适用范围）+ 两栏数据。 */
  function renderEvidence(discourse, display) {
    const sec = h("section", "aw-sec");
    sec.dataset.block = "evidence";
    sec.appendChild(h("h2", null, "依据"));

    if (discourse.length > 0) {
      const ul = h("ul", "stream-analysis-units");
      for (const unit of discourse) {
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

    const data = renderData(display, discourse.length > 0);
    if (data) {
      if (discourse.length > 0) data.classList.add("stream-analysis-block");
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
    if (speech && speech.available === true) state = "解读来自模型 · 依据为本地计算";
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

  /**
   * overlay 用：把「概览三块」（建议搜索 / 可以点开看看 / 目标完成度）画进指定容器。
   * 三块现在归「概览」页，浏览分析页只留解读与依据，避免同一份建议出现两次。
   * @param {HTMLElement} target
   * @param {object|null} overview profile.overview
   * @returns {boolean} 是否画出了内容
   */
  NS.renderOverviewInto = function renderOverviewInto(target, overview) {
    if (!target) return false;
    const root = (typeof target.getRootNode === "function" && target.getRootNode() instanceof ShadowRoot)
      ? target.getRootNode()
      : shadowRootOf();
    if (root) ensureStyle(root);
    target.textContent = "";
    const node = renderOverview(overview);
    if (!node) return false;
    target.appendChild(node);
    return true;
  };

  /** 供调试：手动取一次 profile。 */
  NS.snapshot = () => lastProfile;
})();
