// mine 面板：抽屉里"分析"页签的内容。
//
// 设计（counter/06 §3、counter/08 §3）：
//   · 四个区块：A 看了什么 / B 注意力 / C 平台 / 摘要
//   · 句子是 text（必出）+ reading（可选解读，默认隐藏，可一键打开）
//   · 某块一句都没有 → 整块隐藏（连标题也不显示）
//   · 全部为空 → 只显示那句空状态
//   · 每句可点开，展开它的 vars 与来源（对应要求书 R-09）
//
// 复用主模块的抽屉样式（.aw-sec/.aw-kv/.aw-muted/.aw-btn/.aw-bar-row），
// 只额外注入一小段我们自己的样式（不动 overlay.js 的 STYLE）。

(() => {
  const NS = (globalThis.__aiWatcherMine = globalThis.__aiWatcherMine || {});
  if (NS.__panelLoaded) return;
  NS.__panelLoaded = true;

  const HOST_ID = "ai-watcher-host";
  const REFRESH_MS = 2000;
  const STYLE_ID = "mine-panel-style";

  const CSS = `
.mine-wrap { display: flex; flex-direction: column; gap: 8px; }
.mine-meta { display: flex; flex-wrap: wrap; gap: 5px; }
.mine-pill { border-radius: 4px; padding: 1px 6px; font-size: 10px; background: #ece6da; color: #4a4438; font-variant-numeric: tabular-nums; }
.mine-pill[data-tone="ok"] { background: #d8f0dd; color: #1c6b34; }
.mine-pill[data-tone="warn"] { background: #ffe1d6; color: #9a3412; }
.mine-summary { border: 1px solid #e6ded0; border-radius: 8px; padding: 8px 10px; background: #fbf7f0; color: #2b2f38; line-height: 1.6; }
.mine-summary-mark { display: block; margin-top: 4px; font-size: 10px; color: #99917f; }
.mine-sent { padding: 3px 0; border-top: 1px dashed #f0eade; }
.mine-sent:first-child { border-top: 0; }
.mine-sent-text { color: #262c36; }
.mine-sent-reading { color: #857c6c; font-size: 11px; margin-top: 2px; }
.mine-sent-toggle { border: 0; background: transparent; color: #8a8272; font-size: 10px; cursor: pointer; padding: 0 2px; }
.mine-vars { margin-top: 3px; font-size: 10px; color: #857c6c; font-variant-numeric: tabular-nums; }
.mine-notes { font-size: 10px; color: #857c6c; line-height: 1.5; }
.mine-notes li { margin-left: 14px; }
.mine-foot { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding-top: 2px; border-top: 1px solid #ece7de; }
.mine-empty { color: #6d6558; padding: 6px 0; }
.mine-err { color: #9a3412; padding: 6px 0; }
.mine-tabs { display: flex; gap: 4px; margin-top: 6px; }
.mine-tab { border: 1px solid #ddd6c8; background: #fff; color: #4a4438; border-radius: 6px; padding: 3px 10px; font-size: 11px; cursor: pointer; font-family: inherit; }
.mine-tab[data-active="1"] { background: #2b5dd7; border-color: #2b5dd7; color: #fff; }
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
  let showReading = false;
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
    container.textContent = "";
    const wrap = h("div", "mine-wrap");

    if (!lastProfile && lastError) {
      wrap.appendChild(h("div", "mine-err", "分析服务连不上：" + lastError));
      wrap.appendChild(metaRow([{ text: "注意：这里的「分析」是我们新加的模块；它停了不影响上面的「画像」" }]));
      container.appendChild(wrap);
      return;
    }
    if (!lastProfile) {
      wrap.appendChild(h("div", "mine-empty", "正在读取本次数据…"));
      container.appendChild(wrap);
      return;
    }

    wrap.appendChild(renderMeta(lastProfile));
    wrap.appendChild(renderSummary(lastProfile));

    for (const block of lastProfile.blocks ?? []) {
      wrap.appendChild(renderBlock(block));
    }
    if ((lastProfile.blocks ?? []).length === 0) {
      const empty = h("section", "aw-sec");
      empty.appendChild(h("h2", null, "这次还没有可分析的内容"));
      empty.appendChild(h("div", "mine-empty", lastProfile.summary?.text ?? "还没攒够样本，先刷几分钟再说。"));
      wrap.appendChild(empty);
    }

    wrap.appendChild(renderNotes(lastProfile));
    wrap.appendChild(renderFoot(lastProfile));
    container.appendChild(wrap);
  }

  function metaRow(pills) {
    const row = h("div", "mine-meta");
    for (const p of pills) {
      const el = h("span", "mine-pill", p.text);
      if (p.tone) el.dataset.tone = p.tone;
      row.appendChild(el);
    }
    return row;
  }

  function renderMeta(profile) {
    const sec = h("section", "aw-sec");
    sec.appendChild(h("h2", null, "观察条件"));
    const s = profile.samples ?? {};
    const span = profile.run?.span_min;
    const pills = [
      { text: "本次" },
      { text: "推荐曝光 " + (s.impressions ?? 0) },
      { text: "搜索结果 " + (s.search_impressions ?? 0) },
      { text: "注视 " + (s.gazed ?? 0) },
      { text: "打开 " + (s.opens ?? 0) },
      { text: "内容 " + (s.unique_contents ?? 0) },
      { text: "归类率 " + (s.known_rate == null ? "—" : Math.round(s.known_rate * 100) + "%"), tone: (s.known_rate ?? 0) >= 0.8 ? "ok" : "warn" },
    ];
    if (typeof span === "number") pills.push({ text: "时长 " + (span < 1 ? "不足 1" : Math.round(span)) + " 分钟" });
    pills.push({ text: "校准 " + (profile.diagnostics?.calibration_tier ?? "T0"), tone: "warn" });
    sec.appendChild(metaRow(pills));
    return sec;
  }

  function renderSummary(profile) {
    const sec = h("section", "aw-sec");
    sec.appendChild(h("h2", null, "一句话"));
    const text = profile.summary?.text ?? "";
    const box = h("div", "mine-summary", text);
    const src = profile.summary?.source === "llm" ? "AI 改写（数字已校验）" : "本地模板";
    box.appendChild(h("span", "mine-summary-mark", "来源：" + src));
    sec.appendChild(box);
    return sec;
  }

  function renderBlock(block) {
    const sec = h("section", "aw-sec");
    sec.appendChild(h("h2", null, block.title));
    for (const s of block.sentences ?? []) {
      sec.appendChild(renderSentence(s));
    }
    return sec;
  }

  function renderSentence(s) {
    const row = h("div", "mine-sent");
    const line = h("div", "mine-sent-text");
    line.appendChild(document.createTextNode(s.text));
    if (s.vars && Object.keys(s.vars).length) {
      const toggle = h("button", "mine-sent-toggle", "依据");
      toggle.type = "button";
      const vars = h("div", "mine-vars", formatVars(s.vars));
      vars.hidden = true;
      toggle.addEventListener("click", () => {
        vars.hidden = !vars.hidden;
      });
      line.appendChild(document.createTextNode(" "));
      line.appendChild(toggle);
      row.appendChild(line);
      row.appendChild(vars);
    } else {
      row.appendChild(line);
    }
    if (showReading && s.reading) {
      row.appendChild(h("div", "mine-sent-reading", s.reading));
    }
    return row;
  }

  function formatVars(vars) {
    return Object.entries(vars)
      .map(([k, v]) => {
        if (typeof v === "number") return k + "=" + (Number.isInteger(v) ? v : Number(v.toFixed(4)));
        return k + "=" + String(v);
      })
      .join(" · ");
  }

  function renderNotes(profile) {
    const sec = h("section", "aw-sec");
    sec.appendChild(h("h2", null, "口径说明"));
    const ul = h("ul", "mine-notes");
    for (const n of profile.notes ?? []) ul.appendChild(h("li", null, n.text));
    sec.appendChild(ul);
    return sec;
  }

  function renderFoot(profile) {
    const sec = h("section", "aw-sec");
    const foot = h("div", "mine-foot");

    const readingBtn = h("button", "aw-btn", showReading ? "隐藏解读" : "显示解读");
    readingBtn.type = "button";
    readingBtn.addEventListener("click", () => {
      showReading = !showReading;
      renderInto();
    });
    foot.appendChild(readingBtn);

    const aiOn = !!(profile.ai && profile.ai.enabled);
    const aiBtn = h("button", "aw-btn", aiOn ? "AI 改写：开" : "AI 改写：关");
    aiBtn.type = "button";
    aiBtn.title = "需要自己配置 DEEPSEEK_API_KEY；不开也能看全部内容";
    aiBtn.addEventListener("click", async () => {
      aiBtn.disabled = true;
      const res = await send({ type: "mineAi", body: { enabled: !aiOn } });
      aiBtn.disabled = false;
      if (res && res.ok) {
        if (res.data && res.data.ai && res.data.ai.enabled === false && res.data.has_key === false) {
          aiBtn.title = "没有检测到 DEEPSEEK_API_KEY，已保持本地模板";
        }
        await refresh();
      }
    });
    foot.appendChild(aiBtn);

    const refreshBtn = h("button", "aw-btn", "刷新");
    refreshBtn.type = "button";
    refreshBtn.addEventListener("click", () => refresh());
    foot.appendChild(refreshBtn);

    const mode = aiOn ? (profile.ai.mode === "live" ? "AI 在线" : "AI 降级") : "本地模式";
    foot.appendChild(h("span", "mine-notes", mode));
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
