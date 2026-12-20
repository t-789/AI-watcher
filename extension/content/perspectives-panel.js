// 复用原抽屉；前台观看自动补充，一次展示一个专业视角，内容脚本不直接联网。
(() => {
  const shadow = document.getElementById("ai-watcher-host")?.shadowRoot;
  const slot = shadow?.querySelector('[data-role="perspectives-slot"]');
  if (!slot || slot.dataset.mounted) return;
  slot.dataset.mounted = "1";
  const consumer = crypto.randomUUID();
  let currentConsumer = consumer;
  const style = document.createElement("style");
  style.textContent = `
    .aw-persp{font:inherit;color:var(--aw-ink);display:flex;flex-direction:column;gap:12px;overflow-wrap:anywhere}
    .aw-persp h2{font-size:var(--aw-xs);font-weight:650;margin:0;color:rgba(125,211,252,.95)}
    .aw-persp h3{font-size:var(--aw-heading);font-weight:700;margin:0 0 8px;color:var(--aw-ink)}
    .aw-persp p{margin:6px 0;font-size:var(--aw-small);line-height:1.6}
    .aw-persp blockquote{margin:8px 0;padding:8px 10px;border-radius:8px;background:var(--aw-well);color:var(--aw-ink);border:1px solid var(--aw-line);font-size:var(--aw-small)}
    .aw-persp .ps-note{font-size:var(--aw-xs);color:var(--aw-secondary)}.aw-persp .ps-result{font-weight:650}.aw-persp .ps-warn{color:var(--aw-warn)}
    .aw-persp .ps-expert-notice{margin:8px 0 6px;padding:8px 10px;border-radius:8px;background:var(--aw-well);border:1px solid var(--aw-line);font-size:var(--aw-xs);line-height:1.55;color:var(--aw-ink)}
    .aw-persp .ps-expert-notice-tag{font-weight:650;color:var(--aw-secondary)}
    .aw-persp .ps-expert-notice-tag.ps-warn{color:var(--aw-warn)}
    .aw-persp button,.aw-persp summary,.aw-persp select{font:inherit;min-height:34px;cursor:pointer}
    .aw-persp button{border:1px solid var(--aw-control-line);border-radius:8px;padding:5px 12px;background:var(--aw-surface);color:var(--aw-ink);font-size:var(--aw-xs);font-weight:600;margin:4px 8px 4px 0;transition:background 120ms ease,transform 90ms ease}
    .aw-persp button:hover:not(:disabled){background:var(--aw-hover)}
    .aw-persp button:active:not(:disabled){transform:scale(0.97)}
    .aw-persp button:disabled{opacity:.55;cursor:default}
    .aw-persp :focus-visible{outline:2px solid var(--aw-accent);outline-offset:2px}
    .aw-persp .ps-hero{
      position:relative;overflow:hidden;border-radius:14px;padding:16px;color:#ffffff;
      background:radial-gradient(88% 76% at 100% 0%,rgba(14,165,233,.32) 0%,transparent 62%),radial-gradient(58% 58% at 0% 100%,rgba(16,185,129,.22) 0%,transparent 58%),linear-gradient(155deg,#0b141a 0%,#0f2433 58%,#123648 100%);
      box-shadow:0 10px 26px rgba(15,23,42,.16),0 2px 6px rgba(15,23,42,.08),inset 0 1px 0 rgba(255,255,255,.15);
    }
    .aw-persp .ps-hero .ps-result{color:#ffffff;font-size:var(--aw-heading);line-height:1.45;margin:8px 0 4px}
    .aw-persp .ps-hero p{color:rgba(226,232,240,.92)}
    .aw-persp .ps-hero .ps-note{color:rgba(203,213,225,.88)}
    .aw-persp .ps-settings{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-top:12px}
    .aw-persp .ps-settings .ps-command{margin:0;min-height:34px;font-size:var(--aw-small);border:0;background:var(--aw-accent-btn);color:#ffffff}
    .aw-persp .ps-settings .ps-command:hover:not(:disabled){background:var(--aw-accent-btn-hover)}
    .aw-persp details{margin:0;background:var(--aw-surface);border-radius:12px;border:1px solid var(--aw-card-border);box-shadow:var(--aw-slot-shadow);overflow:hidden}
    .aw-persp summary{list-style:none;display:flex;align-items:center;justify-content:space-between;gap:8px;box-sizing:border-box;padding:10px 12px;min-height:44px;color:var(--aw-ink);font-size:var(--aw-small);font-weight:600;transition:background 120ms ease}
    .aw-persp summary:hover{background:var(--aw-hover)}
    .aw-persp summary::-webkit-details-marker{display:none}
    .aw-persp summary::after{content:"+";width:24px;height:24px;border-radius:999px;background:var(--aw-well);color:var(--aw-secondary);display:inline-flex;align-items:center;justify-content:center;font-size:var(--aw-small);font-weight:600;flex-shrink:0;transition:background 140ms ease,color 140ms ease,transform 200ms var(--aw-spring)}
    .aw-persp details[open]>summary::after{background:var(--aw-accent-btn);color:#ffffff;transform:rotate(45deg)}
    .aw-persp details>div{padding:10px 12px 12px;border-top:1px solid var(--aw-line);background:var(--aw-surface-subtle)}
    .aw-persp .ps-reference{padding:8px 0;border-bottom:1px solid var(--aw-line)}
    .aw-persp .ps-reference:last-child{border-bottom:0}
    .aw-persp .ps-reference p{margin:4px 0}.aw-persp .ps-reference a{font-weight:600}
    .aw-persp a{color:var(--aw-accent);text-decoration:none;display:block;padding:2px 0;font-weight:600}
    .aw-persp a:hover{text-decoration:underline}
    .aw-persp .ps-card{padding-top:10px}
    .aw-persp select{width:100%;max-width:100%;min-height:36px;border:1px solid var(--aw-control-line);border-radius:8px;background:var(--aw-well);color:var(--aw-ink);padding:6px 10px;box-shadow:var(--aw-well-shadow)}
    .aw-persp [hidden]{display:none!important}.aw-persp .ps-facts,.aw-persp .ps-topics{padding-left:18px}.aw-persp .ps-topics{margin:4px 0 8px}.aw-persp .ps-topics li{margin:4px 0}.aw-persp .ps-actions{display:flex;flex-wrap:wrap;align-items:center;gap:6px}
    .aw-persp .ps-heading-row,.aw-persp .ps-expert-heading{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 10px}
    .aw-persp .ps-heading-row h2,.aw-persp .ps-expert-heading h3{margin:0}
    .aw-persp .ps-experts,.aw-persp .ps-overview{background:var(--aw-surface);border-radius:13px;padding:14px;border:1px solid var(--aw-card-border);box-shadow:var(--aw-slot-shadow)}
    .aw-persp .ps-expert-heading{margin-bottom:8px}
    .aw-persp .ps-fold-label{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 8px}
    .aw-persp .ps-fold-label .ps-note{font-weight:400}
    .aw-persp .ps-expert-output{margin:10px 0 0;border:0;box-shadow:none;background:transparent}
    .aw-persp .ps-expert-output>summary{display:block;padding:0;cursor:pointer}
    .aw-persp .ps-expert-output>summary::after{display:none}
    .aw-persp .ps-reading{display:block;margin:8px 0 12px;font-size:var(--aw-text);line-height:1.75;font-weight:400;color:var(--aw-ink)}
    .aw-persp .ps-reading.ps-result{font-weight:650}
    .aw-persp .ps-overview .ps-reading{margin:8px 0 12px;font-size:var(--aw-text)}
    .aw-persp .ps-cite{color:var(--aw-accent);font-size:var(--aw-xs);white-space:nowrap}
    .aw-persp .ps-references{border:0;border-top:1px solid var(--aw-line);border-radius:0;box-shadow:none;background:transparent}
    .aw-persp .ps-references>summary,.aw-persp .ps-references>div{padding:8px 0 0;background:transparent}
    .aw-persp .ps-basis-label{display:block;padding:8px 0;border-top:1px solid var(--aw-line);color:var(--aw-accent)}
    .aw-persp .ps-basis-label::after{content:"＋";float:right}
    .aw-persp details[open] .ps-basis-label::after{content:"－"}
    .aw-persp .ps-expert-output>div{padding:4px 0 0;border-top:0;background:transparent}
    .aw-persp .ps-viewpoints{background:var(--aw-surface);border-radius:13px;padding:14px;border:1px solid var(--aw-card-border);box-shadow:var(--aw-slot-shadow)}
    .aw-persp .ps-reference a{font-size:var(--aw-text);line-height:1.45}
    .aw-persp .ps-reference .ps-snippet{color:var(--aw-secondary);line-height:1.55}
    .aw-persp .ps-experts select{font-size:var(--aw-small);font-weight:600;min-height:40px}
    .aw-persp .ps-expert-output>summary:hover{background:transparent;color:var(--aw-accent)}
    @media(prefers-reduced-motion:reduce){.aw-persp *{animation:none;transition:none}}
  `;
  shadow.append(style);
  let page = "", data = null, error = "", busy = false, active = false, enabled = null, nextPoll = 0, requestSeq = 0, firstPollUntil = 0;
  let autoEnabled = false;
  let nextAuto = 0, autoActive = false, automatic = null, selectedRole = "", queuedRole = false, pageSeq = 0, lastProgress = "";
  let lastDataFp = "", selectInteracting = false, pendingRender = false;
  const attemptedExperts = new Set();
  const detailStates = new Map();
  let pendingStart = null;
  const running = () => ["running", "queued"].includes(data?.status);
  const isSelectFocused = () => {
    const activeEl = shadow.activeElement;
    if (globalThis.CSS?.supports?.("selector(select:open)")) {
      return activeEl?.tagName === "SELECT" && slot.contains(activeEl) && activeEl.matches(":open");
    }
    return selectInteracting;
  };
  function guardSelect(selectEl) {
    const enter = () => { selectInteracting = true; };
    const leave = () => {
      if (!selectInteracting && !pendingRender) return;
      selectInteracting = false;
      if (pendingRender) {
        pendingRender = false;
        render({ force: true });
      }
    };
    selectEl.addEventListener("pointerdown", enter);
    selectEl.addEventListener("mousedown", enter);
    selectEl.addEventListener("keydown", enter);
    selectEl.addEventListener("change", () => { selectInteracting = false; });
    selectEl.addEventListener("blur", leave);
    return selectEl;
  }
  function fingerprintOf(value, autoFlag) {
    try { return JSON.stringify(value) + "|" + String(autoFlag); }
    catch { return ""; }
  }
  const node = (tag, text, cls) => { const n = document.createElement(tag); if (text != null) n.textContent = String(text); if (cls) n.className = cls; return n; };
  const send = async (msg) => {
    try { return await chrome.runtime.sendMessage({ consumer_id: currentConsumer, ...msg }); }
    catch { return { ok: false, error: { message: "本地服务暂时不可用。" } }; }
  };
  const drawerOpen = () => !shadow.querySelector('[data-role="drawer"]')?.hidden && !document.hidden;
  function button(text, action, key = text, className) {
    const b = node("button", text, className); b.type = "button"; b.dataset.focusKey = key;
    b.disabled = busy; b.addEventListener("click", action); return b;
  }
  function details(title, key, body, className, stage) {
    const d = node("details", null, className); d.dataset.key = key; d.open = detailStates.get(key) ?? false;
    const summary = node("summary"); summary.dataset.focusKey = "fold-" + key;
    if (stage) {
      const label = node("span", null, "ps-fold-label");
      label.append(node("span", title), node("span", stage, "ps-note"));
      summary.append(label);
    } else summary.textContent = title;
    d.append(summary, body);
    return d;
  }
  function expertReading(lines, basis, scope) {
    const output = details("", "expert-output", basis, "ps-expert-output");
    const summary = output.querySelector("summary");
    summary.append(node("span", scope, "ps-note"), lines, node("span", "分析依据与边界", "ps-basis-label"));
    return output;
  }
  function source(sourceId, quote) {
    const displayed = data?.previous_result && !data.context?.length && !data.overview?.length ? data.previous_result : data;
    const s = (displayed?.evidence ?? []).find((s) => s.source_id === sourceId)
      ?? (displayed?.references ?? []).find((s) => s.source_id === sourceId);
    return sourceLink(s, quote);
  }
  function sourceLink(s, quote) {
    const box = node("div");
    if (!s) return box;
    try {
      const u = new URL(s.url);
      if (!["http:", "https:"].includes(u.protocol) || u.username || u.password) return box;
      const a = node("a", s.title); a.href = u.href; a.target = "_blank"; a.rel = "noopener noreferrer"; box.append(a);
    } catch { return box; }
    box.append(node("p", `${s.site} · ${s.published_at || "日期未提供"}`, "ps-note"));
    if (quote) box.append(node("blockquote", quote));
    return box;
  }
  const usefulCore = () => data?.expert_available ?? (data?.core_status === "done" && data.context?.some((c) => c.status !== "general_context"));
  const firstWatchS = () => data?.auto_policy?.first_watch_s ?? 3;
  const roleId = () => selectedRole || data?.role_ids?.[0] || data?.cached_result?.last_role_id || data?.recommended_role || data?.roles?.[0]?.id || "research_methods";
  function currentVideoUrl() {
    if (!/^\/video\//.test(location.pathname)) return "";
    const rawP = (new URLSearchParams(location.search || "").get("p") || "").trim();
    const part = /^\d+$/.test(rawP) ? Number(rawP) : 1;
    return location.origin + location.pathname + (part >= 2 ? "?p=" + part : "");
  }
  function accept(value) {
    enabled = value.enabled !== false;
    if (value.automatic) automatic = value.automatic;
    if (value.run_id !== data?.run_id) firstPollUntil = Date.now() + 5000;
    data = { ...value, roles: value.roles ?? data?.roles ?? [], fallback: value.fallback ?? data?.fallback };
    lastDataFp = fingerprintOf(value, autoEnabled);
    if (!running() || data.references?.length) firstPollUntil = 0;
    render();
  }
  async function start(scope = "core", roles = null, eventId = null, force = false) {
    if (enabled !== true || busy || running()) return;
    // 自动门控尚未返回时，保留最后一次手动操作，避免取消同一消费者刚启动的任务。
    if (autoActive) {
      pendingStart = { scope, roles, eventId, force };
      return;
    }
    const url = page, seq = ++requestSeq, lease = currentConsumer;
    busy = true; error = ""; render();
    if (scope === "core") queuedRole = false;
    if (scope === "core" && !eventId?.startsWith("headline:")) {
      const flushed = await globalThis.__aiWatcher?.flushForVerify?.().catch(() => false);
      if (url !== page || url !== currentVideoUrl() || seq !== requestSeq) return;
      if (flushed === false) error = "最新片段尚未上传，本轮使用现有资料。";
    }
    const res = await send({ type: "perspectivesStart", url, scope, run_id: data?.run_id, role_ids: roles || [roleId()],
      event_id: eventId, consumer_id: lease, with_expert: scope === "core", force: force || scope === "core" && Boolean(data?.run_id) });
    if (url !== page || seq !== requestSeq || url !== currentVideoUrl()) {
      if (res.ok && res.data.run_id) cancel(url, res.data.run_id, lease);
      return;
    }
    busy = false;
    if (res.ok) accept(res.data);
    else { error = res.error?.message || "暂时无法完成分析。"; render(); }
    nextPoll = Date.now() + 150;
  }
  async function cancel(url = page, runId = data?.run_id, lease = currentConsumer) {
    if (!runId) return;
    await send({ type: "perspectivesCancel", url, run_id: runId, consumer_id: lease });
    if (url === page) nextPoll = 0;
  }
  function ensureExpert() {
    if (!usefulCore() || busy || autoActive || running() || document.hidden || (!queuedRole && !autoEnabled)) return;
    if (data?.paused || globalThis.__aiWatcher?.getState?.().paused || (!queuedRole && (globalThis.__aiWatcher?.progress?.().watched_s || 0) < firstWatchS())) return;
    const id = roleId(), key = data.run_id + ":" + id;
    const cache = data.expert_cache?.[id];
    if ((cache && cache.version === data.roles?.find((r) => r.id === id)?.version) || data.expert_cards?.some((c) => c.role_id === id)) { queuedRole = false; return; }
    if (attemptedExperts.has(key) || !queuedRole && (data.core_status === "degraded" ||
      data.expert_status === "degraded" && data.role_ids?.[0] === id)) return;
    attemptedExperts.add(key); queuedRole = false; start("experts", [id]);
  }
  async function autoTick() {
    const api = globalThis.__aiWatcher, progress = api?.progress?.(), capture = api?.getState?.();
    if (autoActive || busy || running() || !autoEnabled || document.hidden || data?.paused || capture?.paused
      || !api || (progress?.watched_s || 0) < firstWatchS()) return;
    autoActive = true; const url = page, seq = ++requestSeq, lease = currentConsumer;
    nextAuto = Date.now() + 2000;
    try {
      const flushed = typeof api.flushForVerify === "function" ? await api.flushForVerify() : false;
      if (url !== page || url !== currentVideoUrl() || seq !== requestSeq || document.hidden || !autoEnabled) return;
      if (!flushed) { error = "片段尚未上传完成，稍后会自动再检查。"; render(); return; }
      const res = await send({ type: "perspectivesAuto", url, foreground: true, watched_s: api.progress?.().watched_s || 0,
        role_id: selectedRole || undefined, consumer_id: lease });
      if (url !== page || url !== currentVideoUrl() || seq !== requestSeq || api.getState?.().paused) {
        if (res.ok && res.data.run_id && ["running", "queued"].includes(res.data.status)) cancel(url, res.data.run_id, lease);
        return;
      }
      if (res.ok) {
        if (res.data.auto_enabled === false) autoEnabled = false;
        error = ""; accept(res.data);
        if (running()) nextPoll = Date.now() + 150;
        if (automatic?.next_at) nextAuto = Math.max(nextAuto, automatic.next_at);
        else if (automatic?.state === "waiting_new_material") nextAuto = Date.now() + 8000;
        else if (automatic?.state === "daily_limit") nextAuto = Date.now() + 60000;
      }
      else { error = res.error?.message || "连接暂时中断，稍后会自动重试。"; nextAuto = Date.now() + 30000; render(); }
    } finally {
      autoActive = false;
      const pending = pendingStart;
      pendingStart = null;
      if (pending && url === page && url === currentVideoUrl() && !running() && !data?.paused && !api.getState?.().paused) {
        start(pending.scope, pending.roles, pending.eventId, pending.force);
      }
    }
  }
  function render(options = {}) {
    if (!page) { selectInteracting = false; pendingRender = false; slot.replaceChildren(); return; }
    // 用户正展开或聚焦下拉选择框时延迟重绘，避免轮询刷新把原生下拉菜单直接销毁。
    if (!options.force && isSelectFocused()) {
      pendingRender = true;
      return;
    }
    pendingRender = false;
    const view = data?.previous_result && !data.context?.length && !data.overview?.length ? { ...data, ...data.previous_result } : data;
    const asr = data?.asr || null;
    const tr = data?.transcript || null;
    const trHasAsr = tr?.has_asr === true;
    const trHasCc = (tr?.cc_segments ?? 0) > 0;
    const viewHasAsr = view?.observed?.has_asr === true || (Boolean(view?.observed?.passages?.length) && trHasAsr && view?.observed?.has_asr !== false);
    const viewHasCc = view?.observed?.cc_segments != null ? view.observed.cc_segments > 0 : trHasCc;
    const progress = globalThis.__aiWatcher?.progress?.() || {};
    const role = data?.roles?.find((r) => r.id === roleId());
    const fallback = data?.fallback;
    const focus = shadow.activeElement?.dataset.focusKey;
    const choices = new Map([...slot.querySelectorAll("select[data-focus-key]")].map((s) => [s.dataset.focusKey, s.value]));
    // 状态更新前保留用户实际展开状态，避免轮询将其折叠。
    for (const d of slot.querySelectorAll("details[data-key]")) detailStates.set(d.dataset.key, d.open);
    const section = node("section", null, "aw-persp"); section.setAttribute("aria-label", "事件与视角");
    const hero = node("div", null, "ps-hero");
    const heading = node("div", null, "ps-heading-row");
    heading.append(node("h2", "事件与视角"));
    hero.append(heading);
    section.append(hero);
    if (enabled !== true) {
      const status = node("p", enabled === false ? "本地服务已停用事件与视角。" : error || "正在等待当前视频信息。", "ps-note");
      status.setAttribute("role", "status");
      hero.append(status);
      slot.replaceChildren(section);
      return;
    }
    if (data?.previous_result && !data.context?.length) hero.append(node("p", "含上次资料，尚未对照当前片段。", "ps-note"));
    const eventName = (e) => e.entity + (e.action && !e.entity.includes(e.action) ? " · " + e.action : "");
    if (view?.event) hero.append(node("p", (view.context?.some((c) => c.status !== "general_context") ? "当前事件：" : "初步识别：") + eventName(view.event)));
    const autoLabels = { waiting_playback: "正在观察当前视频，积累线索后自动补充。",
      waiting_material: asr?.running === true && !trHasCc ? "正在通过本地语音转写接收片段…" : "正在接收片段；打开字幕能帮助定位事件。",
      waiting_new_material: "等待新的事件线索，收到足够片段后会自动更新。", cooldown: "已保留当前资料，新的片段会在稍后自动整理。",
      daily_limit: "本视频今天的自动分析已达上限，仍可手动更新。", model_disabled: "分析服务尚未配置，可先查看视频线索。", search_disabled: "检索暂不可用，可先查看视频线索。" };
    const phase = running() && data.expert_status !== "running" && data.core_status !== "done"
      ? ({ precheck: "正在准备片段…", extract: "正在查找相关资料并识别事件…", search: "正在查找背景和各方信息…", assess: "正在整理补充资料…" }[data.stage] || "正在分析…") : null;
    const lastSummary = ["cancelled", "interrupted"].includes(data?.status) && data.core_status !== "done"
      ? "上次分析中断，可重新分析。" : data?.summary;
    const summary = busy ? "正在提交分析…" : phase || (data?.paused ? "采集已暂停，恢复后可分析。" : lastSummary
      || (autoEnabled ? autoLabels[automatic?.state] || "正在接收事件线索，观看后将自动补充。" : fallback?.title || "等待视频线索。"));
    const status = node("p", summary, "ps-result");
    status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite"); hero.append(status);
    let asrHintText = "";
    if (asr?.running === true && !trHasCc) asrHintText = "正在本机离线转写视频语音…";
    else if (asr?.state === "paused_multi_audible") asrHintText = "检测到其他标签页发声，已暂停本地语音转写";
    else if (asr?.state === "paused_high_speed") asrHintText = "倍速高于 1.5x，已暂停本地语音转写";
    else if (asr?.state === "permission_needed") asrHintText = "请在 AI Watcher 桌面端授予系统音频录制权限以启用语音转写";
    if (asrHintText) {
      const asrNote = node("p", asrHintText, "ps-note");
      asrNote.dataset.role = "asr-status-hint";
      hero.append(asrNote);
    }
    if (view?.event) {
      const ps = view.observed?.passages || [];
      const stamp = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
      const range = ps.length ? `（${stamp(ps[0].t_ms)}–${stamp(ps.at(-1).end_ms)}${view.observed.gaps ? "，含缺口" : ""}）` : "";
      const scopeBasisText = view.stale
        ? "当前保留上次对照范围 · 可更新资料"
        : view.event.input_basis === "metadata_only"
          ? "本轮仅依据标题或简介定位，未对照字幕；事件细节以外部依据为限。"
          : viewHasAsr
            ? (viewHasCc ? `据已观察片段（含本地语音转写）定位${range} · 可随时更新` : `据本地语音转写片段定位${range} · 可随时更新`)
            : `据已观察片段定位${range} · 可随时更新`;
      hero.append(node("p", scopeBasisText, "ps-note"));
      if (view.coverage?.search_complete === false) hero.append(node("p", "本轮部分检索未完成，已保留可用资料。", "ps-note"));
    }
    if (error) hero.append(node("p", error, "ps-note"));
    const cached = data?.cached_result || null;
    const references = data?.references?.length ? data.references : view?.references?.length ? view.references : cached?.references || [];
    const context = view?.context?.length ? view.context : cached?.context || [];
    const report = data?.overview?.length ? data : view?.overview?.length ? view : cached?.overview?.length ? cached : view;
    const reportRefs = report === cached ? [...(cached?.overview_references || []), ...(cached?.references || [])] : (report?.references || []);
    const reportEvidence = report === cached ? [...(cached?.overview_evidence || []), ...(cached?.evidence || [])] : (report?.evidence || []);
    const overview = report?.overview || [];
    const materials = new Map();
    for (const ref of [...references, ...reportRefs, ...reportEvidence]) {
      if (!materials.has(ref.url)) materials.set(ref.url, { ref, index: materials.size + 1, quotes: new Set(), labels: new Set() });
    }
    if (overview.length || context.length || materials.size) {
      const module = node("section", null, "ps-overview");
      const statusLabels = { reported: "来源报道", party_statement: "当事方说法 · 待核实", disputed: "存在分歧 · 待核实", general_context: "通用背景 · 非事件事实" };
      const novelty = { new: "已观察片段未提及", covered: "片段已提及", uncertain: "是否提及尚不确定", uncompared: "未对照视频" };
      for (const entry of report?.context || []) {
        for (const e of entry.evidence || []) {
          const ref = reportEvidence.find(s => s.source_id === e.source_id);
          const item = materials.get(ref?.url);
          if (!item) continue;
          item.labels.add([entry.at, statusLabels[entry.status], novelty[entry.novelty]].filter(Boolean).join(" · "));
          if (e.quote && !item.ref.snippet?.includes(e.quote)) item.quotes.add(e.quote);
        }
      }
      const heading = node("div", null, "ps-expert-heading");
      const scope = overview.length ? (report !== data || report.stale ? "上次综述" : "AI 综述") : "初步整理";
      heading.append(node("h3", "事件综述"), node("span", scope, "ps-note"));
      module.append(heading);
      function paragraph(text, evidence) {
        const p = node("p", text, "ps-reading");
        const numbers = new Set();
        for (const e of evidence || []) {
          const ref = reportEvidence.find(s => s.source_id === e.source_id)
            ?? reportRefs.find(s => s.source_id === e.source_id);
          const item = materials.get(ref?.url);
          if (!item) continue;
          numbers.add(item.index);
          if (e.quote && !item.ref.snippet?.includes(e.quote)) item.quotes.add(e.quote);
        }
        for (const n of numbers) p.append(node("sup", " [" + n + "]", "ps-cite"));
        module.append(p);
      }
      if (overview.length) {
        for (const p of overview) paragraph(p.text, p.evidence);
      } else {
        const labels = { reported: "据报道", party_statement: "当事方称（待核实）", disputed: "有争议的说法" };
        const matched = context.filter(c => c.status !== "general_context");
        if (matched.length) {
          for (const c of matched.slice(0, 4)) paragraph((labels[c.status] || "资料提及") + "：“" + c.text + "”", c.evidence);
        } else {
          const topic = report?.event ? eventName(report.event) : report?.observed?.title || fallback?.title;
          if (topic) module.append(node("p", topic, "ps-reading ps-result"));
          const leads = references.filter(s => s.tier <= 3).slice(0, 2);
          if (leads.length) {
            module.append(node("p", "以下为相关报道，尚未确认与视频所述事件一致。", "ps-note"));
            for (const s of leads) paragraph(s.title, [s]);
          } else module.append(node("p", "现有资料仅供参考，暂不足以概括事件。", "ps-note"));
        }
      }
      if (materials.size) {
        const refBody = node("div");
        for (const { ref, index, quotes, labels } of materials.values()) {
          const item = node("article", null, "ps-reference");
          item.append(sourceLink({ ...ref, title: "[" + index + "] " + ref.title }));
          for (const label of labels) if (label) item.append(node("p", label, "ps-note"));
          item.append(node("p", ref.snippet, "ps-snippet"));
          for (const quote of quotes) item.append(node("blockquote", quote));
          refBody.append(item);
        }
        module.append(details(`相关资料（${materials.size}）`, "references", refBody, "ps-references", "公开搜索摘要"));
      }
      section.append(module);
    }
    // 专业框架常驻且始终位于相关内容之前，只展示下拉框选中的一位。
    const experts = node("section", null, "ps-experts"); experts.setAttribute("aria-label", "专业视角");
    const head = node("div", null, "ps-expert-heading");
    head.append(node("h3", "专业视角"), node("span", "AI 生成 · 非真实专家发言", "ps-note"));
    const select = guardSelect(node("select")); select.setAttribute("aria-label", "选择专业视角"); select.dataset.focusKey = "roles";
    const roles = data?.roles?.length ? data.roles : [{ id: "research_methods", title: "研究方法视角" }];
    for (const r of roles) { const opt = node("option", r.title); opt.value = r.id; select.append(opt); }
    select.value = roleId();
    select.addEventListener("change", () => {
      selectInteracting = false;
      pendingRender = false;
      selectedRole = select.value;
      queuedRole = true;
      detailStates.set("expert-output", true);
      const output = slot.querySelector('details[data-key="expert-output"]');
      if (output) output.open = true;
      attemptedExperts.delete(data?.run_id + ":" + selectedRole);
      render({ force: true });
      ensureExpert();
    });
    experts.append(head, select);
    const resolveCard = (record) => {
      if (!record) return null;
      const direct = record.expert_cards?.find(c => c.role_id === roleId());
      if (direct) return { card: direct, owner: record, sourcesOwner: record };
      const cachedEntry = record.expert_cache?.[roleId()];
      if (cachedEntry?.card && role && cachedEntry.version === role.version) {
        const sourcesOwner = (cachedEntry.references?.length || cachedEntry.evidence?.length) ? cachedEntry : record;
        return { card: cachedEntry.card, owner: record, sourcesOwner };
      }
      return null;
    };
    const resolved = resolveCard(data) || resolveCard(view) || resolveCard(cached);
    const card = resolved?.card || null;
    const owner = resolved?.owner || null;
    const sourcesOwner = resolved?.sourcesOwner || owner;
    const fromCachedFallback = Boolean(card && owner !== data);
    const sameRole = !data?.role_ids?.length || data.role_ids[0] === roleId();
    const notice = data?.expert_notice || data?.model_notice;
    const kind = data?.expert_failure_kind || (data?.model_notice ? "model_error" : null);
    const renderExpertStatus = (hasFallbackCard) => {
      if (usefulCore() && (running() || busy || queuedRole)) {
        const runningText = data.stage === "review" ? "正在核对专业评价的依据…"
          : data.stage === "revise" ? "部分依据未通过核验，正在自动修正…"
          : hasFallbackCard ? "正在重新整理所选专业评价…" : "正在整理所选专业评价…";
        experts.append(node("p", runningText, "ps-note"));
      } else if (usefulCore() && !data?.paused) {
        const showNotice = sameRole && data.expert_status === "degraded" && notice;
        if (showNotice) {
          const box = node("div", null, "ps-expert-notice");
          box.setAttribute("role", "status");
          const label = kind === "insufficient_evidence" ? "证据不足" : "模型异常";
          const suffix = hasFallbackCard ? "已保留上次成功结果。" : "";
          box.append(
            node("span", label, kind === "model_error" ? "ps-expert-notice-tag ps-warn" : "ps-expert-notice-tag"),
            node("span", "：" + notice + suffix),
          );
          experts.append(box);
        }
        if (!hasFallbackCard || showNotice) {
          experts.append(button("重试这个视角", () => start("experts", [roleId()], null, true), "retry-expert", "ps-command"));
        }
      }
    };
    if (card) {
      const content = node("span", null, "ps-card");
      if (card.focus) content.append(node("span", card.focus, "ps-reading ps-result"));
      if (card.evaluation?.text) content.append(node("span", card.evaluation.text, "ps-reading ps-result"));
      for (const a of card.analysis || []) content.append(node("span", a.text, "ps-reading"));
      const basis = node("div");
      for (const f of card.facts || []) {
        basis.append(node("p", f.text));
        for (const e of f.evidence) {
          const ref = sourcesOwner?.references?.find((s) => s.source_id === e.source_id)
            ?? sourcesOwner?.evidence?.find((s) => s.source_id === e.source_id)
            ?? owner?.references?.find((s) => s.source_id === e.source_id)
            ?? owner?.evidence?.find((s) => s.source_id === e.source_id);
          basis.append(sourceLink(ref, e.quote));
        }
      }
      if (card.evaluation?.value_premises?.length) basis.append(node("p", "评价标准：" + card.evaluation.value_premises.join("；"), "ps-note"));
      if (card.evaluation?.assumptions?.length) basis.append(node("p", "适用前提：" + card.evaluation.assumptions.join("；"), "ps-note"));
      for (const a of card.analysis || []) if (a.assumptions?.length) basis.append(node("p", "分析前提：" + a.assumptions.join("；"), "ps-note"));
      if (card.tradeoff?.text) basis.append(node("p", "取舍：" + card.tradeoff.text));
      if (card.tradeoff?.value_premises?.length) basis.append(node("p", "价值前提：" + card.tradeoff.value_premises.join("；"), "ps-note"));
      for (const c of card.conditions || []) basis.append(node("p", "需核对：" + c));
      if (card.uncertainty) basis.append(node("p", card.uncertainty, "ps-note"));
      if (card.question) basis.append(node("p", "可以追问：" + card.question));
      experts.append(expertReading(content, basis,
        fromCachedFallback ? "上次解读" : card.reference_scope === "title_only" ? "基于相关资料" : "基于事件资料"));
      if (fromCachedFallback || (sameRole && data?.expert_status === "degraded")) renderExpertStatus(true);
    } else {
      const note = data?.expert_notes?.[roleId()];
      if (note) {
        const basis = node("div");
        const cited = context.find(c => c.status !== "general_context" && c.evidence?.some(e => e.source_id === data.note_source_id));
        const ref = references.find(s => s.source_id === data.note_source_id)
          ?? view?.evidence?.find(s => s.source_id === data.note_source_id);
        if (cited) basis.append(source(data.note_source_id, cited.evidence.find(e => e.source_id === data.note_source_id).quote));
        else if (ref) basis.append(sourceLink(ref, ref.snippet));
        experts.append(expertReading(node("span", note, "ps-reading"), basis, "初步解读"));
      }
      renderExpertStatus(false);
    }
    section.append(experts);
    const headlineOptions = fallback?.event_options || [];
    const selectedHeadline = headlineOptions.find((e) => e.id === data?.requested_event_id);
    const updateEvent = button(data?.run_id ? "更新事件资料" : "分析当前视频",
      () => start("core", null, selectedHeadline?.id), "analyze", "ps-command");
    updateEvent.disabled = busy || running() || !!data?.paused;
    if (headlineOptions.length > 1) {
      const options = node("div", null, "ps-actions");
      const select = guardSelect(node("select")); select.setAttribute("aria-label", "选择一条标题线索"); select.dataset.focusKey = "headline-events";
      for (const { id, title } of headlineOptions) { const opt = node("option", title); opt.value = id; select.append(opt); }
      select.value = choices.get("headline-events") || selectedHeadline?.id || headlineOptions[0].id;
      if (!select.value) select.value = headlineOptions[0].id;
      const analyze = button("分析这件事", () => start("core", null, select.value), "analyze-headline");
      analyze.disabled = busy || running() || !!data?.paused;
      options.append(select, analyze);
      if (data?.event) section.append(details("合集中的其他标题线索", "headline-options", options));
      else section.append(node("p", "合集标题线索 · 未核实", "ps-note"), options);
    }
    if (fallback || view?.event) {
      const waiting = node("div", null, "ps-fallback");
      if (headlineOptions.length) {
        if (selectedHeadline) waiting.append(node("p", `所选标题：${selectedHeadline.title}`, "ps-note"));
      } else if (fallback?.topics?.length) {
        const topics = node("ul", null, "ps-topics");
        for (const topic of fallback.topics) topics.append(node("li", topic));
        waiting.append(node("p", "标题线索 · 未核实", "ps-note"), topics);
      } else waiting.append(node("p", fallback?.title || document.title || "当前视频", "ps-result"));
      if (fallback?.excerpt) waiting.append(node("blockquote", fallback.excerpt));
      const collectedChars = Math.max(progress.chars || 0, fallback?.chars || 0, tr?.chars || 0);
      const sourceNote = trHasAsr ? (trHasCc ? "（含本地语音转写）" : "（来自本地语音转写）") : "";
      waiting.append(node("p", `已观察 ${Math.floor(progress.watched_s || fallback?.watched_s || 0)} 秒 · 收到 ${collectedChars} 字线索${sourceNote}`, "ps-note"));
      const clueHint = fallback?.excerpt
        ? (trHasAsr ? "视频片段（含本地语音转写）仅作为定位线索，尚未核实。" : "视频片段仅作为定位线索，尚未核实。")
        : (asr?.running === true
          ? "正在本机离线转写视频语音，收集片段后可作为定位线索（尚未核实），也可依据标题尝试定位事件。"
          : "尚未收到字幕。打开字幕可补充线索，也可依据标题尝试定位事件。");
      waiting.append(node("p", clueHint, "ps-note"));
      section.append(details("已收集的视频线索", "collected", waiting));
    }
    if (view?.next_action === "verify") {
      const verifyRow = node("div", null, "ps-actions");
      verifyRow.append(
        node("p", "这条说法适合进一步核对事实来源。", "ps-note"),
        button("查看事实核验", () => {
          const targetClaim = view?.claim?.quote || null;
          if (typeof globalThis.__aiWatcherDrawer?.showVerifyFacts === "function") {
            globalThis.__aiWatcherDrawer.showVerifyFacts(targetClaim);
          } else if (typeof globalThis.__aiWatcherDrawer?.openVerify === "function") {
            globalThis.__aiWatcherDrawer.openVerify();
          }
        }),
      );
      section.append(verifyRow);
    }
    if (view?.viewpoints?.length) {
      const opinions = node("section", null, "ps-viewpoints");
      const labels = { disagrees: "不同判断", conditional_support: "有条件支持", different_priority: "不同取舍" };
      opinions.append(node("h3", "其他公开观点", "ps-result"));
      if (view.claim?.quote) {
        const line = node("div"); line.append(node("blockquote", view.claim.quote));
        if (Number.isFinite(view.claim.t_ms)) line.append(node("p", `片段位置：${Math.floor(view.claim.t_ms / 1000)}秒`, "ps-note"));
        opinions.append(details("视频中的说法", "original-viewpoint", line));
      }
      for (const v of view.viewpoints || []) {
        opinions.append(node("p", `${v.speaker} · ${labels[v.relation] || "公开观点"}`, "ps-note"), node("blockquote", v.quote), source(v.source_id));
      }
      section.append(opinions);
    } else if (view?.event && !view.stale) {
      const vpHintMap = {
        unavailable: "公开观点检索当前不可用，暂未能补充其他公开观点。",
        complete: "已完成公开检索，暂未找到可可靠引用的不同公开观点。",
        not_applicable: "当前视频未识别到适合对照的明确公开观点。",
      };
      const vpHint = vpHintMap[view.viewpoint_status];
      if (vpHint) {
        const emptyVp = node("section", null, "ps-viewpoints");
        emptyVp.append(node("h3", "其他公开观点", "ps-result"), node("p", vpHint, "ps-note"));
        section.append(emptyVp);
      }
    }
    if (view?.event || view?.evidence?.length) {
      const info = node("div");
      for (const a of view.event?.anchors || []) {
        const anchorSource = a.from === "passage"
          ? (viewHasAsr ? (viewHasCc ? "已观察字幕 / 本地语音转写" : "本地语音转写") : "已观察字幕")
          : a.from === "title" ? "视频标题" : "视频简介";
        info.append(node("p", anchorSource, "ps-note"), node("blockquote", a.quote));
      }
      if (view.events?.length > 1) {
        const select = guardSelect(node("select")); select.setAttribute("aria-label", "选择事件或议题"); select.dataset.focusKey = "events";
        for (const e of view.events) { const opt = node("option", eventName(e)); opt.value = e.id; select.append(opt); }
        select.value = choices.get("events") || view.event.id;
        info.append(select, button("了解这件事", () => start("core", null, select.value)));
      }
      if (!context.length) for (const s of (view.evidence || []).slice(0, 3)) info.append(source(s.source_id));
      const ranges = (view.observed?.passages || []).map((p) => `${Math.floor(p.t_ms / 1000)}–${Math.floor(p.end_ms / 1000)}秒`).join("、");
      const rangeText = ranges
        ? (viewHasAsr ? `${ranges}（${viewHasCc ? "含已显示字幕与本地语音转写" : "来自本地语音转写"}）` : ranges)
        : (asr?.running === true ? "正在转写语音，本轮尚未收到字幕或转写片段" : "无字幕");
      info.append(node("p", `观察范围：${rangeText}。依据仅为公开搜索标题与摘要；${view.checked_at ? new Date(view.checked_at).toLocaleString() : "尚未完成"}。`, "ps-note"));
      section.append(details("识别依据与范围", "evidence", info));
    }
    if (view?.claim_assessment?.assessment === "limited_scope" && !view.stale) {
      const note = node("div"); note.append(node("blockquote", view.claim.quote), node("p", view.claim_assessment.summary, "ps-warn"));
      for (const a of view.angles || []) note.append(node("p", a.label), source(a.source_id, a.quote));
      section.append(details("原说法的适用条件", "claim", note));
    }
    if (view?.related_picks?.length) {
      const related = node("div");
      for (const pick of view.related_picks) {
        try { const u = new URL(pick.url); if (!["http:", "https:"].includes(u.protocol)) continue;
          const a = node("a", pick.title); a.href = u.href; a.target = "_blank"; a.rel = "noopener noreferrer"; related.append(a); } catch { /* 丢弃坏链接 */ }
      }
      section.append(details("相关内容", "related", related, "ps-disclosure ps-related"));
    }
    const settings = node("div", null, "ps-settings");
    settings.append(updateEvent);
    hero.append(settings);
    slot.replaceChildren(section);
    if (focus) [...slot.querySelectorAll("[data-focus-key]")].find((n) => n.dataset.focusKey === focus)?.focus({ preventScroll: true });
  }
  async function poll() {
    if (active || busy || !page || document.hidden) return;
    active = true; const url = page, seq = requestSeq;
    try {
      const res = await send({ type: "perspectives", url });
      if (url !== page || seq !== requestSeq || url !== currentVideoUrl()) return;
      if (res.ok) {
        const nextAutoEnabled = typeof res.data.auto_enabled === "boolean" ? res.data.auto_enabled : autoEnabled;
        const nextFp = fingerprintOf(res.data, nextAutoEnabled);
        const unchanged = Boolean(data) && !error && (
          (nextFp && nextFp === lastDataFp)
          || (running() && data.result_version != null
            && data.run_id === res.data.run_id && data.result_version === res.data.result_version
            && data.status === res.data.status && autoEnabled === nextAutoEnabled
            && data.paused === res.data.paused && data.asr?.state === res.data.asr?.state)
        );
        autoEnabled = nextAutoEnabled;
        if (!unchanged) { error = ""; accept(res.data); }
        nextPoll = Date.now() + (!running() ? 5000 : drawerOpen() && Date.now() < firstPollUntil ? 150 : 800);
      } else { error = res.error?.message || "本地服务暂时不可用。"; lastDataFp = ""; nextPoll = Date.now() + (data ? 5000 : 1000); render(); }
    } finally { active = false; }
  }
  let loopTimer = null;
  function resetPageState(next) {
    if (running()) cancel(page, data.run_id, currentConsumer);
    page = next; pageSeq += 1; currentConsumer = consumer + "-" + pageSeq;
    data = null; enabled = null; autoEnabled = false; error = ""; busy = false; requestSeq += 1;
    lastDataFp = ""; selectInteracting = false; pendingRender = false;
    detailStates.clear(); attemptedExperts.clear();
    slot.replaceChildren();
    selectedRole = ""; queuedRole = false; pendingStart = null; automatic = null; nextPoll = 0; nextAuto = 0; firstPollUntil = 0; render({ force: true });
  }
  function stopVideoLoop() {
    if (loopTimer !== null) {
      clearInterval(loopTimer);
      loopTimer = null;
    }
  }
  function tickVideo() {
    const next = currentVideoUrl();
    if (next !== page) resetPageState(next);
    if (!next) {
      stopVideoLoop();
      return;
    }
    if (document.hidden) return;
    const progress = globalThis.__aiWatcher?.progress?.();
    const progressKey = [
      Math.floor((progress?.watched_s || 0) / 2),
      progress?.chars || 0,
      data?.transcript?.chars || 0,
      data?.asr?.state || "",
    ].join(":");
    if (!data?.event && drawerOpen() && progressKey !== lastProgress) { lastProgress = progressKey; render(); }
    if (Date.now() >= nextAuto && !active) autoTick();
    if (pendingRender && !isSelectFocused()) render();
    if (Date.now() >= nextPoll && !autoActive) poll();
    if (!active && !autoActive) ensureExpert();
  }
  function syncLoopForUrl() {
    const next = currentVideoUrl();
    if (next !== page) resetPageState(next);
    if (next && loopTimer === null) {
      loopTimer = setInterval(tickVideo, 200);
    } else if (!next && loopTimer !== null) {
      stopVideoLoop();
    }
  }
  globalThis.__aiWatcherPerspectivesRefresh = async () => {
    if (!currentVideoUrl()) return;
    syncLoopForUrl();
    if (busy || running()) return;
    if (data?.event) await start("core");
    else await poll();
  };
  syncLoopForUrl();
  if (typeof window.addEventListener === "function") {
    window.addEventListener("popstate", syncLoopForUrl);
  }
  if (typeof history === "object" && history) {
    for (const method of ["pushState", "replaceState"]) {
      const original = history[method];
      if (typeof original === "function") {
        history[method] = function patchedHistory(...args) {
          const out = original.apply(this, args);
          syncLoopForUrl();
          return out;
        };
      }
    }
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) { syncLoopForUrl(); nextPoll = 0; nextAuto = 0; if (page && page === currentVideoUrl()) poll(); }
  });
  window.addEventListener("pagehide", () => {
    stopVideoLoop();
    requestSeq += 1;
    if (running()) cancel();
    busy = false;
  });
})();
