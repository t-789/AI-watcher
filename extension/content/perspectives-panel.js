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
    .aw-persp{font:inherit;color:var(--aw-ink);border-top:1px solid var(--aw-line);padding:12px 0 16px;margin-top:16px;overflow-wrap:anywhere}
    .aw-persp h2{font-size:var(--aw-heading);margin:0 0 8px}.aw-persp h3{font-size:inherit;margin:16px 0 8px}.aw-persp p{margin:8px 0}.aw-persp blockquote{margin:8px 0;padding:0 0 0 10px;border-left:2px solid #d4d9e2;color:#4b5360}
    .aw-persp .ps-note{font-size:var(--aw-small);color:var(--aw-secondary)}.aw-persp .ps-result{font-weight:600}.aw-persp .ps-warn{color:#805315}
    .aw-persp button,.aw-persp summary,.aw-persp select{font:inherit;min-height:40px;cursor:pointer}.aw-persp button{border:0;border-radius:8px;padding:7px 12px;background:#eef2fa;color:#294e9d;margin:4px 8px 4px 0}
    .aw-persp button.ps-primary{background:var(--aw-accent);color:white}.aw-persp button:disabled{opacity:.55;cursor:default}
    .aw-persp :focus-visible{outline:2px solid #2b5dd7;outline-offset:2px}.aw-persp details{margin:8px 0}.aw-persp summary{display:list-item;padding:6px 0;color:#384b73}
    .aw-persp a{color:#294e9d;text-decoration:underline;display:block;padding:4px 0}.aw-persp .ps-card{border-top:1px solid var(--aw-line);padding-top:8px}
    .aw-persp select{max-width:100%;border:1px solid var(--aw-control-line);border-radius:6px;background:white;color:#252a33;padding:4px}
    .aw-persp [hidden]{display:none!important}.aw-persp .ps-facts,.aw-persp .ps-topics{padding-left:20px}.aw-persp .ps-topics{margin:4px 0 8px}.aw-persp .ps-topics li{margin:4px 0}.aw-persp .ps-actions{display:flex;flex-wrap:wrap;align-items:center}
    @media(prefers-reduced-motion:reduce){.aw-persp *{animation:none;transition:none}}
  `;
  shadow.append(style);
  let page = "", data = null, error = "", busy = false, active = false, enabled = null, nextPoll = 0, requestSeq = 0, viewDeadline = 0, expiredRun = "";
  let autoEnabled = false, savingAuto = false, autoSettingsVersion = 0, autoSettingsError = "";
  let nextAuto = 0, autoActive = false, automatic = null, selectedRole = "", queuedRole = false, deadlinePhase = "", pageSeq = 0, lastProgress = "";
  const attemptedExperts = new Set();
  const openDetails = new Set();
  const running = () => ["running", "queued"].includes(data?.status);
  const node = (tag, text, cls) => { const n = document.createElement(tag); if (text != null) n.textContent = String(text); if (cls) n.className = cls; return n; };
  const send = async (msg) => {
    try { return await chrome.runtime.sendMessage({ consumer_id: currentConsumer, ...msg }); }
    catch { return { ok: false, error: { message: "本地服务暂时不可用。" } }; }
  };
  const drawerOpen = () => !shadow.querySelector('[data-role="drawer"]')?.hidden && !document.hidden;
  function button(text, action, primary = false, key = text) {
    const b = node("button", text, primary ? "ps-primary" : ""); b.type = "button"; b.dataset.focusKey = key;
    b.disabled = busy; b.addEventListener("click", action); return b;
  }
  function details(title, key, body) {
    const d = node("details"); d.dataset.key = key; d.open = openDetails.has(key);
    d.append(node("summary", title), body);
    d.addEventListener("toggle", () => { if (d.open) openDetails.add(key); else openDetails.delete(key); });
    return d;
  }
  function source(sourceId, quote) {
    const box = node("div"), s = (data?.previous_result && !data.context?.length ? data.previous_result.evidence : data?.evidence)?.find((s) => s.source_id === sourceId);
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
  const usefulCore = () => data?.core_status === "done" && data.context?.some((c) => c.status !== "general_context");
  const firstWatchS = () => data?.auto_policy?.first_watch_s ?? 3;
  const roleId = () => selectedRole || data?.role_ids?.[0] || data?.recommended_role || data?.roles?.[0]?.id || "research_methods";
  function accept(value) {
    enabled = value.enabled !== false;
    if (value.automatic) automatic = value.automatic;
    data = { ...value, roles: value.roles ?? data?.roles ?? [], fallback: value.fallback ?? data?.fallback };
    if (running()) {
      const phase = data.expert_status === "running" ? "experts" : "core";
      if (phase !== deadlinePhase || !viewDeadline) viewDeadline = Date.now() + (phase === "experts" ? 25000 : 20000);
      deadlinePhase = phase;
    } else { viewDeadline = 0; deadlinePhase = ""; }
    render();
  }
  async function start(scope = "core", roles = null, eventId = null, force = false) {
    if (enabled !== true || busy || running()) return;
    const url = page, seq = ++requestSeq, lease = currentConsumer;
    busy = true; error = ""; expiredRun = ""; render();
    if (scope === "core") queuedRole = false;
    if (scope === "core" && !eventId?.startsWith("headline:")) {
      const flushed = await globalThis.__aiWatcher?.flushForVerify?.().catch(() => false);
      if (url !== page || seq !== requestSeq) return;
      if (flushed === false) {
        busy = false;
        error = "暂未收到最新视频片段，请稍后重试。";
        render();
        return;
      }
    }
    const res = await send({ type: "perspectivesStart", url, scope, run_id: data?.run_id, role_ids: roles || [roleId()],
      event_id: eventId, consumer_id: lease, with_expert: scope === "core", force: force || scope === "core" && Boolean(data?.run_id) });
    if (url !== page || seq !== requestSeq) {
      if (res.ok && res.data.run_id) cancel(url, res.data.run_id, lease);
      return;
    }
    busy = false;
    if (res.ok) accept(res.data);
    else { error = res.error?.message || "暂时无法完成分析。"; render(); }
    nextPoll = Date.now() + 500;
  }
  async function cancel(url = page, runId = data?.run_id, lease = currentConsumer) {
    if (!runId) return;
    await send({ type: "perspectivesCancel", url, run_id: runId, consumer_id: lease });
    if (url === page && runId !== expiredRun) nextPoll = 0;
  }
  async function toggleAuto() {
    if (savingAuto) return;
    savingAuto = true; autoSettingsVersion += 1; autoSettingsError = ""; render();
    const res = await send({ type: "perspectivesSettings", auto_enabled: !autoEnabled });
    savingAuto = false;
    if (res.ok && typeof res.data?.auto_enabled === "boolean") autoEnabled = res.data.auto_enabled;
    else autoSettingsError = "无法确认设置已保存，请检查本地服务后重试。";
    nextPoll = 0; nextAuto = 0; render();
  }
  function ensureExpert() {
    if (!usefulCore() || busy || running() || document.hidden || (!queuedRole && (!autoEnabled || savingAuto))) return;
    if (data?.paused || globalThis.__aiWatcher?.getState?.().paused || (!queuedRole && (globalThis.__aiWatcher?.progress?.().watched_s || 0) < firstWatchS())) return;
    const id = roleId(), key = data.run_id + ":" + id;
    const cache = data.expert_cache?.[id];
    if ((cache && cache.version === data.roles?.find((r) => r.id === id)?.version) || data.expert_cards?.some((c) => c.role_id === id)) { queuedRole = false; return; }
    if (attemptedExperts.has(key) || data.expert_status === "degraded" && data.role_ids?.[0] === id && !queuedRole) return;
    attemptedExperts.add(key); queuedRole = false; start("experts", [id]);
  }
  async function autoTick() {
    const api = globalThis.__aiWatcher, progress = api?.progress?.(), capture = api?.getState?.();
    if (autoActive || busy || running() || savingAuto || !autoEnabled || document.hidden || data?.paused || capture?.paused
      || !api || (progress?.watched_s || 0) < firstWatchS()) return;
    autoActive = true; const url = page, seq = ++requestSeq, lease = currentConsumer;
    nextAuto = Date.now() + 2000;
    try {
      const flushed = typeof api.flushForVerify === "function" ? await api.flushForVerify() : false;
      if (url !== page || seq !== requestSeq || document.hidden || savingAuto || !autoEnabled) return;
      if (!flushed) { error = "片段尚未上传完成，稍后会自动再检查。"; render(); return; }
      const res = await send({ type: "perspectivesAuto", url, foreground: true, watched_s: api.progress?.().watched_s || 0,
        role_id: selectedRole || undefined, consumer_id: lease });
      if (url !== page || seq !== requestSeq || document.hidden || api.getState?.().paused) {
        if (res.ok && res.data.run_id && ["running", "queued"].includes(res.data.status)) cancel(url, res.data.run_id, lease);
        return;
      }
      if (res.ok) {
        error = ""; accept(res.data);
        if (running()) nextPoll = Date.now() + 500;
        if (automatic?.next_at) nextAuto = Math.max(nextAuto, Math.min(automatic.next_at, Date.now() + 5000));
      }
      else { error = res.error?.message || "连接暂时中断，稍后会自动重试。"; nextAuto = Date.now() + 30000; render(); }
    } finally { autoActive = false; }
  }
  function render() {
    if (!page) { slot.replaceChildren(); return; }
    const view = data?.previous_result && !data.context?.length ? { ...data, ...data.previous_result } : data;
    const progress = globalThis.__aiWatcher?.progress?.() || {};
    const role = data?.roles?.find((r) => r.id === roleId());
    const fallback = data?.fallback;
    const focus = shadow.activeElement?.dataset.focusKey;
    const choices = new Map([...slot.querySelectorAll("select[data-focus-key]")].map((s) => [s.dataset.focusKey, s.value]));
    // 状态更新前保留用户实际展开状态，避免轮询将其折叠。
    for (const d of slot.querySelectorAll("details[data-key]")) { if (d.open) openDetails.add(d.dataset.key); else openDetails.delete(d.dataset.key); }
    const section = node("section", null, "aw-persp"); section.setAttribute("aria-label", "多视角");
    section.append(node("h2", "多视角 · 事件补充"));
    if (enabled !== true) {
      const status = node("p", enabled === false ? "本地服务已停用专业视角。" : error || "正在等待当前视频信息。", "ps-note");
      status.setAttribute("role", "status");
      section.append(status);
      slot.replaceChildren(section);
      return;
    }
    if (data?.previous_result && !data.context?.length) section.append(node("p", "保留上次有出处的资料，当前片段仍在整理。", "ps-note"));
    const eventName = (e) => e.entity + (e.action && !e.entity.includes(e.action) ? " · " + e.action : "");
    if (view?.event) section.append(node("p", (view.context?.some((c) => c.status !== "general_context") ? "当前事件：" : "初步识别：") + eventName(view.event)));
    const autoLabels = { waiting_playback: "正在观察当前视频，积累线索后自动补充。", waiting_material: "正在接收片段；打开字幕能帮助定位事件。",
      waiting_new_material: "等待新的事件线索，收到足够片段后会自动更新。", cooldown: "已保留当前资料，新的片段会在稍后自动整理。",
      daily_limit: "本视频今天的自动分析已达上限，仍可手动更新。", model_disabled: "分析服务尚未配置；下方可先查看视频线索。", search_disabled: "检索暂不可用；下方保留视频线索和阅读提示。" };
    const phase = running() && data.core_status !== "done" ? ({ precheck: "正在准备片段…", extract: "正在识别事件与议题…", search: "正在查找背景和各方信息…", assess: "正在整理补充资料…" }[data.stage] || "正在分析…") : null;
    const summary = busy ? "正在提交分析…" : phase || (data?.paused ? "采集已暂停，恢复后可分析。" : data?.summary
      || (autoEnabled ? autoLabels[automatic?.state] || "正在接收事件线索，观看后将自动补充。" : "选择专业视角后，可分析当前视频涉及的事件。"));
    const status = node("p", summary, "ps-result");
    status.setAttribute("role", "status"); status.setAttribute("aria-live", "polite"); section.append(status);
    if (view?.event) {
      const ps = view.observed?.passages || [];
      const stamp = (ms) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
      const range = ps.length ? `（${stamp(ps[0].t_ms)}–${stamp(ps.at(-1).end_ms)}${view.observed.gaps ? "，含缺口" : ""}）` : "";
      section.append(node("p", view.stale ? "当前保留上次对照范围 · 可更新资料" : view.event.input_basis === "metadata_only"
        ? "本轮仅依据标题或简介定位，未对照字幕；事件细节以外部依据为限。" : `据已观察片段定位${range} · 可随时更新`, "ps-note"));
      if (view.context?.length) section.append(node("p", "以下是来源提供的信息，不代表已还原全部经过；当事方说法仍需核实。", "ps-note"));
      if (view.coverage?.search_complete === false) section.append(node("p", "本轮部分检索未完成，已保留可用资料。", "ps-note"));
    }
    if (error) section.append(node("p", error, "ps-note"));
    const headlineOptions = fallback?.event_options || [];
    const selectedHeadline = headlineOptions.find((e) => e.id === data?.requested_event_id);
    if (headlineOptions.length > 1) {
      const options = node("div", null, "ps-actions");
      const select = node("select"); select.setAttribute("aria-label", "选择一条标题线索"); select.dataset.focusKey = "headline-events";
      for (const { id, title } of headlineOptions) { const opt = node("option", title); opt.value = id; select.append(opt); }
      select.value = choices.get("headline-events") || selectedHeadline?.id || headlineOptions[0].id;
      if (!select.value) select.value = headlineOptions[0].id;
      const analyze = button("分析这件事", () => start("core", null, select.value), false, "analyze-headline");
      analyze.disabled = busy || running() || !!data?.paused;
      options.append(select, analyze);
      if (data?.event) section.append(details("合集中的其他标题线索", "headline-options", options));
      else section.append(node("p", "合集标题线索 · 未核实", "ps-note"), options);
    }
    if (!view?.event) {
      const waiting = node("div", null, "ps-fallback");
      if (headlineOptions.length) {
        if (selectedHeadline) waiting.append(node("p", `所选标题：${selectedHeadline.title}`, "ps-note"));
      } else if (fallback?.topics?.length) {
        const topics = node("ul", null, "ps-topics");
        for (const topic of fallback.topics) topics.append(node("li", topic));
        waiting.append(node("p", "标题线索 · 未核实", "ps-note"), topics);
      } else waiting.append(node("p", fallback?.title || document.title || "当前视频", "ps-result"));
      if (fallback?.excerpt) waiting.append(node("blockquote", fallback.excerpt));
      waiting.append(node("p", `已观察 ${Math.floor(progress.watched_s || fallback?.watched_s || 0)} 秒 · 收到 ${progress.chars || fallback?.chars || 0} 字线索`, "ps-note"));
      waiting.append(node("p", fallback?.excerpt ? "视频片段仅作为定位线索，尚未核实。" : "尚未收到字幕。打开字幕可补充线索，也可依据标题尝试定位事件。", "ps-note"));
      section.append(waiting);
    }
    if (view?.next_action === "verify") section.append(node("p", "可在上方核对这条说法。", "ps-note"));
    const statusLabels = { reported: "来源报道", party_statement: "当事方说法 · 待核实", disputed: "存在分歧 · 待核实", general_context: "通用背景 · 非事件事实" };
    const context = view?.context || [];
    const delta = context.filter((c) => c.novelty === "new");
    if (delta.length) {
      section.append(node("h3", "已观察片段未提及", "ps-result"));
      for (const c of delta.slice(0, 4)) {
        const preview = node("div", null, "ps-context");
        preview.append(node("p", c.label + " · " + (statusLabels[c.status] || "待核实"), "ps-note"), node("blockquote", c.text));
        if (c.evidence?.length) preview.append(source(c.evidence[0].source_id));
        section.append(preview);
      }
    }
    if (context.length) {
      const full = node("div");
      const comparisonLabels = { new: "已观察片段未提及", covered: "片段已提及", uncertain: "是否提及尚不确定", uncompared: "未对照视频" };
      for (const [kind, label] of Object.entries({ background: "背景与起因", timeline: "事件经过", stakeholders: "相关方与处境", response: "各方回应", impact: "影响与后续" })) {
        const items = context.filter((c) => c.kind === kind);
        if (!items.length) continue;
        full.append(node("p", label, "ps-result"));
        for (const c of items) {
          const label = [c.at, statusLabels[c.status] || "待核实", c.status !== "general_context" && (comparisonLabels[c.novelty] || "未对照视频")].filter(Boolean).join(" · ");
          full.append(node("p", label, "ps-note"), node("blockquote", c.text));
          for (const e of c.evidence) full.append(source(e.source_id, e.quote === c.text ? null : e.quote));
        }
      }
      section.append(details("事件资料与来源", "context", full));
    }
    if (view?.viewpoint_status === "complete" || view?.viewpoint_status === "unavailable" || view?.viewpoints?.length) {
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
      if (!view.viewpoints?.length) opinions.append(node("p", view.viewpoint_status === "unavailable" ? "其他观点的检索未完成。" : "本次未找到可补充且有明确出处的其他观点。", "ps-note"));
      section.append(opinions);
    }
    if (view?.open_questions?.length) {
      const unknown = node("div");
      unknown.append(node("p", "这些方面尚缺材料，未检索到不代表不存在。", "ps-note"));
      for (const question of view.open_questions) unknown.append(node("p", question));
      section.append(details("还需要了解什么", "unknowns", unknown));
    }
    if (view?.event || view?.evidence?.length) {
      const info = node("div");
      for (const a of view.event?.anchors || []) info.append(node("p", a.from === "passage" ? "已观察字幕" : a.from === "title" ? "视频标题" : "视频简介", "ps-note"), node("blockquote", a.quote));
      if (view.events?.length > 1) {
        const select = node("select"); select.setAttribute("aria-label", "选择事件或议题"); select.dataset.focusKey = "events";
        for (const e of view.events) { const opt = node("option", eventName(e)); opt.value = e.id; select.append(opt); }
        select.value = choices.get("events") || view.event.id;
        info.append(select, button("了解这件事", () => start("core", null, select.value)));
      }
      if (!context.length) for (const s of (view.evidence || []).slice(0, 3)) info.append(source(s.source_id));
      const ranges = (view.observed?.passages || []).map((p) => `${Math.floor(p.t_ms / 1000)}–${Math.floor(p.end_ms / 1000)}秒`).join("、");
      info.append(node("p", `观察范围：${ranges || "无字幕"}。依据仅为公开搜索标题与摘要；${view.checked_at ? new Date(view.checked_at).toLocaleString() : "尚未完成"}。`, "ps-note"));
      section.append(details("识别依据与范围", "evidence", info));
    }
    if (view?.claim_assessment?.assessment === "limited_scope" && !view.stale) {
      const note = node("div"); note.append(node("blockquote", view.claim.quote), node("p", view.claim_assessment.summary, "ps-warn"));
      for (const a of view.angles || []) note.append(node("p", a.label), source(a.source_id, a.quote));
      section.append(details("原说法的适用条件", "claim", note));
    }
    // 专业框架常驻且始终位于相关内容之前，只展示下拉框选中的一位。
    const experts = node("section", null, "ps-experts"); experts.setAttribute("aria-label", "专业视角");
    const head = node("div", null, "ps-actions"); head.append(node("h2", "专业视角"));
    const select = node("select"); select.setAttribute("aria-label", "选择专业视角"); select.dataset.focusKey = "roles";
    const roles = data?.roles?.length ? data.roles : [{ id: "research_methods", title: "研究方法视角" }];
    for (const r of roles) { const opt = node("option", r.title); opt.value = r.id; select.append(opt); }
    select.value = roleId();
    select.addEventListener("change", () => { selectedRole = select.value; queuedRole = true;
      attemptedExperts.delete(data?.run_id + ":" + selectedRole); render(); ensureExpert(); });
    head.append(select); experts.append(head, node("p", "AI 按所选专业框架生成的评价，非真实专家发言。", "ps-note"));
    const autoControls = node("div", null, "ps-actions");
    const autoButton = button("自动分析", toggleAuto, false, "auto-analysis");
    autoButton.disabled = false;
    autoButton.setAttribute("aria-disabled", String(savingAuto));
    autoButton.setAttribute("role", "switch");
    autoButton.setAttribute("aria-checked", String(autoEnabled));
    const autoStatus = node("span", autoSettingsError || (savingAuto ? "正在保存…" : autoEnabled ? "已开启" : "已关闭"), "ps-note");
    autoStatus.setAttribute("role", "status");
    autoControls.append(autoButton, autoStatus); experts.append(autoControls);
    if (!running() && !data?.paused && (!data?.run_id || !autoEnabled)) {
      experts.append(button(data?.run_id ? "更新事件资料" : "分析当前视频", () => start("core", null, selectedHeadline?.id), true, "analyze"));
    }
    const cached = view?.expert_cache?.[roleId()];
    const card = view?.expert_cards?.find((c) => c.role_id === roleId()) || (cached && role && cached.version === role.version ? cached.card : null);
    if (card) {
      const content = node("div", null, "ps-card");
      if (card.focus) content.append(node("p", card.focus, "ps-result"));
      if (card.evaluation?.text) content.append(node("p", "专业评价：" + card.evaluation.text));
      for (const a of card.analysis || []) content.append(node("p", "分析：" + a.text));
      const basis = node("div");
      for (const f of card.facts || []) { basis.append(node("p", f.text)); for (const e of f.evidence) basis.append(source(e.source_id, e.quote)); }
      if (card.evaluation?.value_premises?.length) basis.append(node("p", "评价标准：" + card.evaluation.value_premises.join("；"), "ps-note"));
      if (card.evaluation?.assumptions?.length) basis.append(node("p", "适用前提：" + card.evaluation.assumptions.join("；"), "ps-note"));
      for (const a of card.analysis || []) if (a.assumptions?.length) basis.append(node("p", "分析前提：" + a.assumptions.join("；"), "ps-note"));
      if (card.tradeoff?.text) basis.append(node("p", "取舍：" + card.tradeoff.text));
      if (card.tradeoff?.value_premises?.length) basis.append(node("p", "价值前提：" + card.tradeoff.value_premises.join("；"), "ps-note"));
      for (const c of card.conditions || []) basis.append(node("p", "需核对：" + c));
      if (card.uncertainty) basis.append(node("p", card.uncertainty, "ps-note"));
      if (card.question) basis.append(node("p", "可以追问：" + card.question));
      content.append(details("评价依据与边界", "expert-basis-" + roleId(), basis)); experts.append(content);
    } else if (usefulCore() && (running() || busy || queuedRole || data.expert_status === "idle")) {
      experts.append(node("p", queuedRole && running() ? "当前分析结束后，将切换到所选专业视角…" : data.stage === "review" ? "正在核对专业评价的依据…" : "正在整理所选专业评价…", "ps-note"));
    } else {
      experts.append(node("p", usefulCore() ? "本次专业评价暂未完成，事件资料仍可查看。" : "材料尚不足以评价具体事件，可先用这个框架观察：", "ps-note"));
      for (const question of role?.questions || fallback?.questions || ["涉及哪些主体？", "背景、各方回应和后续是否有依据？"]) experts.append(node("p", question));
      if (usefulCore()) experts.append(button("重试这个视角", () => start("experts", [roleId()], null, true)));
    }
    section.append(experts);
    if (view?.related_picks?.length) {
      const related = node("div");
      for (const pick of view.related_picks) {
        try { const u = new URL(pick.url); if (!["http:", "https:"].includes(u.protocol)) continue;
          const a = node("a", pick.title); a.href = u.href; a.target = "_blank"; a.rel = "noopener noreferrer"; related.append(a); } catch { /* 丢弃坏链接 */ }
      }
      section.append(details("相关内容", "related", related));
    }
    if (autoEnabled) {
      const operations = node("div"); operations.append(button("现在更新资料", () => start("core", null, selectedHeadline?.id, true)));
      section.append(details("手动更新", "manual", operations));
    }
    if (data?.run_id && !data.previous_result && !running()) {
      const feedback = node("div");
      for (const [kind, label] of [["wrong_quote", "事件识别有误"], ["already_explained", "视频已经说明"], ["irrelevant", "补充不相关"], ["unsupported", "来源不支持"]]) {
        feedback.append(button(label, async () => {
          const url = page, id = data.run_id;
          const res = await send({ type: "perspectivesFeedback", url, run_id: id, kind });
          if (url !== page || id !== view?.run_id) return;
          error = res.ok ? "已记录反馈，谢谢。" : "反馈暂未保存，请稍后再试。"; render();
        }));
      }
      section.append(details("反馈", "feedback", feedback));
    }
    slot.replaceChildren(section);
    if (focus) [...slot.querySelectorAll("[data-focus-key]")].find((n) => n.dataset.focusKey === focus)?.focus({ preventScroll: true });
  }
  async function poll() {
    if (active || busy || savingAuto || !page || document.hidden) return;
    active = true; const url = page, seq = requestSeq, settingsVersion = autoSettingsVersion;
    try {
      const res = await send({ type: "perspectives", url });
      if (url !== page || seq !== requestSeq || settingsVersion !== autoSettingsVersion) return;
      if (res.ok) {
        if (res.data.run_id === expiredRun && ["running", "queued"].includes(res.data.status)) return;
        if (typeof res.data.auto_enabled === "boolean") autoEnabled = res.data.auto_enabled;
        accept(res.data); nextPoll = Date.now() + (running() ? 1000 : 5000);
      } else { error = res.error?.message || "本地服务暂时不可用。"; nextPoll = Date.now() + (data ? 5000 : 1000); render(); }
    } finally { active = false; }
  }
  setInterval(() => {
    const next = /^\/video\//.test(location.pathname) ? location.origin + location.pathname : "";
    if (next !== page) {
      if (running()) cancel(page, data.run_id, currentConsumer);
      page = next; pageSeq += 1; currentConsumer = consumer + "-" + pageSeq;
      data = null; enabled = null; autoEnabled = false; error = ""; busy = false; requestSeq += 1; openDetails.clear(); attemptedExperts.clear();
      selectedRole = ""; queuedRole = false; automatic = null; nextPoll = 0; nextAuto = 0; viewDeadline = 0; deadlinePhase = ""; expiredRun = ""; render();
    }
    if (!page || document.hidden) return;
    if (running() && viewDeadline && Date.now() >= viewDeadline) {
      expiredRun = data.run_id; cancel();
      data = { ...data, status: "degraded", expert_status: data.expert_status === "running" ? "degraded" : data.expert_status,
        summary: data.core_status === "done" ? data.summary : "分析暂未完成，有新线索后会自动再试。" };
      viewDeadline = 0; nextPoll = Date.now() + 5000; nextAuto = Date.now() + 120000; render();
    }
    const progress = globalThis.__aiWatcher?.progress?.();
    const progressKey = Math.floor((progress?.watched_s || 0) / 2) + ":" + (progress?.chars || 0);
    if (!data?.event && drawerOpen() && progressKey !== lastProgress) { lastProgress = progressKey; render(); }
    if (Date.now() >= nextPoll) poll();
    if (Date.now() >= nextAuto) autoTick();
    if (!active && !autoActive) ensureExpert();
  }, 500);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && running()) cancel();
    if (!document.hidden) { nextPoll = 0; nextAuto = 0; }
  });
  window.addEventListener("pagehide", () => { if (running()) cancel(); });
})();
