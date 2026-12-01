// 推荐流分析面板。
//
// 设计（counter/10、counter/11）：
//   · 上方「主要结论」：抽象事件的判定，1–4 句，不含数字、不含术语
//   · 下方两栏「这次我看了什么 | 平台正在推荐什么」：证据，含数字，行号对齐
//   · 折叠区：观察条件、口径说明、命中的事件明细
//   · 结论为空态时只说「看不出」+ 还差什么，绝不编造
//
// 复用主模块的抽屉样式（.aw-sec/.aw-btn 等），只额外注入本面板的一小段样式。

(() => {
  const NS = (globalThis.__aiWatcherStreamAnalysis = globalThis.__aiWatcherStreamAnalysis || {});
  if (NS.__panelLoaded) return;
  NS.__panelLoaded = true;

  const HOST_ID = "ai-watcher-host";
  const REFRESH_MS = 2000;
  const STYLE_ID = "stream-analysis-panel-style";

  const CSS = `
.stream-analysis-wrap { display: flex; flex-direction: column; gap: 8px; }
.stream-analysis-meta { display: flex; flex-wrap: wrap; gap: 5px; }
.stream-analysis-pill { border-radius: 4px; padding: 1px 6px; font-size: 12px; background: #ece6da; color: #4a4438; font-variant-numeric: tabular-nums; }
.stream-analysis-pill[data-tone="ok"] { background: #d8f0dd; color: #1c6b34; }
.stream-analysis-pill[data-tone="warn"] { background: #ffe1d6; color: #9a3412; }
.stream-analysis-summary { border: 1px solid #e6ded0; border-radius: 8px; padding: 10px 12px; background: #fbf7f0; color: #23282f; line-height: 1.75; font-size: 15px; }
.stream-analysis-summary p { margin: 0; }
.stream-analysis-summary p + p { margin-top: 6px; }
.stream-analysis-summary-mark { display: block; margin-top: 6px; font-size: 12px; color: #99917f; }
.stream-analysis-caption { font-size: 12px; color: #857c6c; font-variant-numeric: tabular-nums; }
.stream-analysis-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 2px 12px; }
.stream-analysis-col-head { font-size: 12px; color: #6d6558; border-bottom: 1px solid #ece7de; padding-bottom: 3px; }
.stream-analysis-cell { font-size: 13px; color: #2b2f38; padding: 3px 0; font-variant-numeric: tabular-nums; }
.stream-analysis-cell[data-side="empty"] { color: transparent; }
.stream-analysis-idx { color: #b0a894; font-size: 11px; margin-right: 4px; font-variant-numeric: tabular-nums; }
.stream-analysis-more { font-size: 12px; color: #857c6c; padding-top: 4px; }
.stream-analysis-notes { font-size: 12px; color: #857c6c; line-height: 1.5; }
.stream-analysis-notes li { margin-left: 14px; }
.stream-analysis-events { font-size: 12px; color: #4a4438; line-height: 1.6; }
.stream-analysis-events li { margin-left: 14px; }
.stream-analysis-badge { display: inline-block; border-radius: 3px; padding: 0 4px; margin-right: 4px; font-size: 11px; }
.stream-analysis-badge[data-state="on"] { background: #d8f0dd; color: #1c6b34; }
.stream-analysis-badge[data-state="hint"] { background: #fff2cc; color: #7a5b00; }
.stream-analysis-foot { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding-top: 2px; border-top: 1px solid #ece7de; }
.stream-analysis-empty { color: #6d6558; padding: 6px 0; }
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

    const conclusion = lastProfile.conclusion ?? null;
    const display = lastProfile.display ?? null;

    // 完全没有样本：只说等样本，不出现空的两栏
    if (!conclusion) {
      const empty = h("section", "aw-sec");
      empty.appendChild(h("h2", null, "等待浏览样本"));
      empty.appendChild(h("div", "stream-analysis-empty", "继续浏览 B 站，积累样本后即可查看分析。"));
      wrap.appendChild(empty);
    } else {
      wrap.appendChild(renderConclusion(conclusion));
      wrap.appendChild(renderData(display));
    }

    const details = h("details", "aw-details");
    details.open = previousDetailsOpen;
    details.append(h("summary", null, "样本与口径"), renderMeta(lastProfile), renderNotes(lastProfile), renderEvents(lastProfile));
    wrap.appendChild(details);
    wrap.appendChild(renderFoot(lastProfile));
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

  // 机制 B：主要结论
  function renderConclusion(conclusion) {
    const sec = h("section", "aw-sec");
    sec.appendChild(h("h2", null, "主要结论"));
    const box = h("div", "stream-analysis-summary");
    const lines = Array.isArray(conclusion.lines) ? conclusion.lines : [];
    if (lines.length === 0) {
      box.appendChild(h("p", null, "现在还看不出什么。"));
    } else {
      for (const line of lines) box.appendChild(h("p", null, line));
    }
    const src = conclusion.source === "llm" ? "AI 改写（只改措辞，判定仍由本地完成）" : "本地判定";
    box.appendChild(h("span", "stream-analysis-summary-mark", "来源：" + src));
    sec.appendChild(box);
    return sec;
  }

  // 机制 A：数据展示（两栏，行号对齐）
  function renderData(display) {
    const sec = h("section", "aw-sec");
    const you = display?.you ?? [];
    const it = display?.it ?? [];

    if (you.length === 0 && it.length === 0) {
      // 空态：不摆两个空栏，只说明记录得还不够
      sec.appendChild(h("h2", null, "依据"));
      sec.appendChild(h("div", "stream-analysis-caption", metaText(display)));
      sec.appendChild(h("div", "stream-analysis-empty", "这次记录到的还不够，暂时给不出对照数据。"));
      return sec;
    }

    sec.appendChild(h("h2", null, "依据"));
    const cap = h("div", "stream-analysis-caption", metaText(display));
    sec.appendChild(cap);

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

  function renderFoot(profile) {
    const sec = h("section", "aw-sec");
    const foot = h("div", "stream-analysis-foot");

    // 三态：没配 Key（禁用 + 指路）／可用未开／已开。
    // 说明只放在按钮的可访问名称与提示里，不额外占版面（前端规范 §5）。
    const ai = profile.ai ?? {};
    const hasKey = ai.has_key === true;
    const aiOn = !!ai.enabled;
    const aiBtn = h(
      "button",
      "aw-btn",
      !hasKey ? "AI 改写：需配置 API Key" : aiOn ? "AI 改写：开" : "AI 改写：关",
    );
    aiBtn.type = "button";
    aiBtn.disabled = !hasKey;
    aiBtn.title = !hasKey
      ? "先在「用户设置」里填入 API Key；开启后只改措辞，判定与依据仍由本地计算"
      : aiOn
        ? "已开启：措辞由模型润色，判定与依据仍是本地结果"
        : "开启后用模型润色措辞；不开也能看全部内容";
    aiBtn.addEventListener("click", async () => {
      if (!hasKey) return;
      aiBtn.disabled = true;
      const res = await send({ type: "mineAi", body: { enabled: !aiOn } });
      aiBtn.disabled = false;
      if (res && res.ok) await refresh();
      else aiBtn.title = "切换失败，请稍后重试";
    });
    foot.appendChild(aiBtn);
    if (!hasKey) {
      // 空状态下的指引：告诉用户去哪儿、以及不开也能用（前端规范 §6 空状态）
      foot.appendChild(h("span", null, "　在「用户设置」里填 API Key 后可用；不开也能看全部内容"));
    }

    foot.appendChild(refreshButton("刷新"));

    const mode = aiOn ? (profile.ai.mode === "live" ? "AI 在线" : "AI 降级") : "本地模式";
    foot.appendChild(h("span", "stream-analysis-notes", mode));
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

  /** 供调试：手动取一次 profile。 */
  NS.snapshot = () => lastProfile;
})();
