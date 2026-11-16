// 视频页核验浮层（PLAN-VERIFY 阶段 5；口径 docs/VERIFY-SPEC.md §8–9）。
// 只在视频页出现，与抽屉互不嵌套；只展示服务端给的结论与固定文案，不做任何判断。
// 默认安静：只有「不一致 / 部分偏离」两档会自动展开一次（同一视频一次、每天最多 3 次），其余点开才看到。
(() => {
  const HOST_ID = "ai-watcher-verify-host";
  if (document.getElementById(HOST_ID)) return;

  const TRIGGER_SECONDS = 30; // 时长未知时的保守下限；已知时长按 20%，夹在 30–180 秒
  const DAILY_POPUPS = 3;
  const TICK_MS = 1000;
  const PEEK_RETRY_MS = 10000;
  const PEEK_RETRY_MAX = 6;
  const POLL_MS = 5000;
  const RUN_GIVE_UP_MS = 180000;
  const POPUP_VERDICTS = ["contradicted", "partially_off"];
  const STORE_POPUPS = "aiwatcher_verify_popups";
  const STORE_MUTED = "aiwatcher_verify_muted_kinds";
  const STORE_SUBHINT = "aiwatcher_verify_subhint_off";
  const STANCE = { support: "一致", contradict: "不一致", irrelevant: "无关" };

  const STYLE = "\n:host { all: initial; }\n.vp, .vp * { box-sizing: border-box; margin: 0; padding: 0; }\n.vp {\n  font-family: -apple-system, BlinkMacSystemFont, \"Segoe UI\", \"PingFang SC\", \"Hiragino Sans GB\", \"Microsoft YaHei\", sans-serif;\n  font-size: 12px; line-height: 1.5; color: #1b1f27; text-align: left;\n  position: absolute; right: 18px; bottom: 130px; width: min(340px, calc(100vw - 36px)); display: flex; flex-direction: column; align-items: flex-end; gap: 6px;\n}\n.vp-pill {\n  cursor: pointer; border: 1px solid #d7d2c7; background: #fffdfa; color: #4a4438; border-radius: 999px;\n  max-width: 100%; white-space: nowrap; padding: 3px 10px; font-size: 11px; font-family: inherit; box-shadow: 0 4px 12px rgba(24, 28, 36, .12); display: flex; align-items: center; gap: 5px;\n}\n.vp-pill:hover { background: #f4f1ea; }\n.vp-dot { width: 7px; height: 7px; border-radius: 50%; background: #c9622f; display: none; }\n.vp-pill[data-alert=\"1\"] { border-color: #e8c3b1; color: #9a3412; }\n.vp-pill[data-alert=\"1\"] .vp-dot { display: inline-block; }\n.vp-card {\n  width: 100%; max-height: min(60vh, calc(100vh - 180px)); overflow-y: auto; background: #fffdfa; border: 1px solid #e6e1d8; border-radius: 10px;\n  box-shadow: 0 12px 32px rgba(24, 28, 36, .16); padding: 10px 12px;\n}\n.vp-card[hidden] { display: none; }\n.vp-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px; }\n.vp-title { font-size: 13px; font-weight: 700; }\n.vp-close { border: 0; background: transparent; cursor: pointer; font-size: 14px; color: #6d6558; padding: 0 4px; }\n.vp-muted { color: #857c6c; }\n.vp-hint { background: #f7f3ec; border-radius: 6px; padding: 6px 8px; margin-bottom: 8px; color: #4a4438; }\n.vp-claim { border-top: 1px dashed #ece7de; padding-top: 7px; margin-top: 7px; }\n.vp-claim:first-of-type { border-top: 0; margin-top: 0; padding-top: 0; }\n.vp-quote { font-weight: 700; }\n.vp-verdict { margin: 3px 0; }\n.vp-claim[data-verdict=\"contradicted\"] .vp-verdict, .vp-claim[data-verdict=\"partially_off\"] .vp-verdict { color: #9a3412; font-weight: 700; }\n.vp-src { display: flex; flex-direction: column; gap: 2px; margin: 4px 0; }\n.vp-src-row { color: #4a4438; }\n.vp-src a { color: #2b5dd7; text-decoration: none; }\n.vp-src a:hover { text-decoration: underline; }\n.vp-tag { display: inline-block; border-radius: 3px; padding: 0 4px; margin-right: 4px; font-size: 10px; background: #ece6da; color: #4a4438; }\n.vp-tag[data-stance=\"contradict\"] { background: #ffe1d6; color: #9a3412; }\n.vp-tag[data-stance=\"support\"] { background: #d8f0dd; color: #1c6b34; }\n.vp-scope { font-size: 11px; color: #857c6c; margin-top: 3px; }\n.vp-btns { display: flex; gap: 6px; margin-top: 5px; }\n.vp-btn { border: 1px solid #cfc7b7; background: #fff; color: #2c323c; border-radius: 6px; padding: 2px 8px; font-size: 11px; cursor: pointer; font-family: inherit; }\n.vp-btn:hover { background: #f4f1ea; }\n.vp-btn:disabled { opacity: .55; cursor: default; }\n";

  const host = document.createElement("div");
  host.id = HOST_ID;
  host.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;z-index:2147482999;display:none;";
  const shadow = host.attachShadow({ mode: "open" });
  const style = document.createElement("style");
  style.textContent = STYLE;
  shadow.appendChild(style);

  function h(tag, cls, textValue) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (textValue != null) el.textContent = String(textValue);
    return el;
  }
  function trunc(value, n) {
    const chars = [...String(value == null ? "" : value)];
    return chars.length > n ? chars.slice(0, n).join("") + "…" : chars.join("");
  }
  // 外链一律显示标题，标题缺失才回退 URL（与 overlay.js 同一规则）
  function link(url, title) {
    if (!url) return null;
    const a = h("a", null, trunc(title || url, 26));
    a.href = url;
    a.target = "_blank";
    a.rel = "noreferrer noopener";
    a.title = title ? String(title) : String(url);
    return a;
  }
  function send(msg) {
    try {
      return Promise.resolve(chrome.runtime.sendMessage(msg)).catch(() => ({ ok: false, status: 0 }));
    } catch {
      return Promise.resolve({ ok: false, status: 0 });
    }
  }
  async function getLocal(key, fallback) {
    try {
      const got = await chrome.storage.local.get(key);
      return got && key in got ? got[key] : fallback;
    } catch {
      return fallback;
    }
  }
  async function setLocal(key, value) {
    try {
      await chrome.storage.local.set({ [key]: value });
    } catch {
      /* 存不下就当这次没记，不影响展示 */
    }
  }
  function today() {
    const d = new Date();
    return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
  }
  function isVideoPage() {
    return /^\/video\/|^\/bangumi\/play\//.test(location.pathname);
  }
  function pageKey() {
    const p = new URLSearchParams(location.search).get("p");
    return location.pathname.replace(/\/+$/, "") + (p ? "?p=" + p : "");
  }
  function captureApi() {
    return globalThis.__aiWatcher || null;
  }

  const wrap = h("div", "vp");
  const card = h("div", "vp-card");
  card.hidden = true;
  const pill = h("button", "vp-pill");
  pill.type = "button";
  const dot = h("span", "vp-dot");
  const pillText = h("span", null, "核验");
  pill.appendChild(dot);
  pill.appendChild(pillText);
  wrap.appendChild(card);
  wrap.appendChild(pill);
  shadow.appendChild(wrap);

  // 每个视频一份状态；换视频（SPA 路由）就重来
  let v = null;
  function fresh(key) {
    return {
      key, url: location.href, phase: "probe", // probe | idle | running | done | none | timeout | hidden
      peekTries: 0, nextPeekAt: Date.now() + 2000, startedAt: 0,
      data: null, open: false, autoChecked: false, feedback: new Map(), nextAutoAt: 0, autoRuns: 0, renderSeq: 0,
    };
  }

  function setVisible(show) {
    host.style.display = show ? "block" : "none";
  }

  function popupVerification() {
    const d = v && v.data;
    if (!d || d.popup == null) return null;
    const hit = (d.verifications || [])[d.popup];
    return hit && POPUP_VERDICTS.includes(hit.verdict) ? hit : null;
  }

  function renderPill() {
    const alertHit = popupVerification();
    pill.dataset.alert = alertHit ? "1" : "0";
    const n = (v.data && v.data.verifications ? v.data.verifications.length : 0);
    const text = {
      idle: "核验",
      running: "核验中…",
      done: alertHit ? "有出入" : "已核验 " + n + " 条",
      none: "没有可核验的说法",
      timeout: "核验未完成",
    }[v.phase] || "核验";
    pillText.textContent = text;
    pill.title = "点开查看进度、核验新内容或记录问题";
  }

  async function renderCard() {
    const current = v;
    const seq = ++current.renderSeq;
    card.textContent = "";
    card.hidden = !v.open;
    if (!v.open) return;
    const head = h("div", "vp-head");
    head.appendChild(h("div", "vp-title", "内容核验"));
    const close = h("button", "vp-close", "✕");
    close.type = "button";
    close.addEventListener("click", () => {
      v.open = false;
      renderCard();
    });
    head.appendChild(close);
    card.appendChild(head);

    const d = v.data || {};
    const subOff = await getLocal(STORE_SUBHINT, false);
    if (v !== current || seq !== current.renderSeq) return;
    if (!subOff && d.transcript && d.transcript.subtitle_seen === false) {
      const hint = h("div", "vp-hint", "开启字幕后，我能帮你核对视频里的说法；现在只能根据标题、简介和热评。");
      const off = h("button", "vp-btn", "不再提示");
      off.type = "button";
      off.style.marginLeft = "6px";
      off.addEventListener("click", async () => {
        await setLocal(STORE_SUBHINT, true);
        renderCard();
      });
      hint.appendChild(off);
      card.appendChild(hint);
    }

    if (v.phase === "running") card.appendChild(h("div", "vp-muted", "正在检索并比对来源，通常需要几十秒。"));
    else if (v.phase === "none") card.appendChild(h("div", "vp-muted", "这轮已接收的内容中没有找到可查证的具体说法。继续观看、出现新字幕后还会核验。"));
    else if (v.phase === "timeout") card.appendChild(h("div", "vp-muted", "这轮核验未完成或服务不可用。可以重试；下方保留已有结论。"));
    else if (v.phase === "idle") {
      card.appendChild(h("div", "vp-muted", "会从视频里挑出可以查证的具体说法，检索公开来源进行对照。只说明来源怎么说，不评价视频。"));
    }
    const progress = captureApi()?.progress?.() || {};
    const threshold = Math.max(30, Math.min(180, (progress.duration_s || 150) * (v.data?.schedule?.fraction || 0.2)));
    card.appendChild(h("div", "vp-scope", "前台已播放 " + Math.floor(progress.watched_s ?? 0) + " 秒；首轮门槛 " + Math.ceil(threshold) + " 秒。倍速按媒体秒、重复区间去重。"));
    if (d.last_round) card.appendChild(h("div", "vp-scope", "最近轮次：" + ({ done: "已完成", no_claims: "未找到具体说法", failed: "未完成", running: "处理中" }[d.last_round.status] || "待重试") + "；接收字幕 " + (d.transcript?.chars || 0) + " 字；待核验新字幕 " + (d.pending_chars || 0) + " 字。"));
    const row = h("div", "vp-btns");
    if (v.phase !== "running") {
      const go = h("button", "vp-btn", v.phase === "timeout" ? "重试" : v.phase === "idle" ? "现在核验" : "核验新内容");
      go.addEventListener("click", () => startVerify("manual", v.phase === "timeout"));
      row.appendChild(go);
      if (v.phase === "done" || v.phase === "none") {
        const retry = h("button", "vp-btn", "重新核验");
        retry.addEventListener("click", () => startVerify("manual", true));
        row.appendChild(retry);
      }
    }
    const issue = h("button", "vp-btn", "记录问题");
    issue.addEventListener("click", async () => {
      issue.disabled = true;
      const res = await captureApi()?.reportIssue?.("other", "", current.phase);
      issue.textContent = res?.ok ? (res.data?.queued ? "已暂存，联网后补交" : "已记录") : "记录失败，请重试";
      issue.disabled = false;
    });
    row.appendChild(issue);
    card.appendChild(row);

    for (const item of (d.verifications || [])) card.appendChild(renderClaim(item));
  }

  function renderClaim(item) {
    const box = h("div", "vp-claim");
    box.dataset.verdict = item.verdict || "";
    const claim = item.claim || {};
    box.appendChild(h("div", "vp-quote", "「" + (claim.text || "") + "」"));
    if (claim.context?.entity) box.appendChild(h("div", "vp-scope", "对象与限定：" + [claim.context.entity, ...(claim.context.qualifiers || [])].join(" · ")));
    const lines = String(item.text || "").split("\n");
    if (lines[1]) box.appendChild(h("div", "vp-verdict", lines[1]));

    const sources = item.sources || [];
    if (sources.length) {
      const list = h("div", "vp-src");
      for (const s of sources) {
        const row = h("div", "vp-src-row");
        const tag = h("span", "vp-tag", STANCE[s.stance] || "");
        tag.dataset.stance = s.stance || "";
        row.appendChild(tag);
        row.appendChild(document.createTextNode((s.site || "") + " · "));
        const a = link(s.url, s.title);
        if (a) row.appendChild(a);
        if (s.published_at) row.appendChild(document.createTextNode(" · " + s.published_at));
        if (s.quote) row.appendChild(h("div", "vp-muted", "「" + s.quote + "」"));
        list.appendChild(row);
      }
      box.appendChild(list);
    }
    const related = item.related || [];
    if (related.length) {
      const list = h("div", "vp-src");
      list.appendChild(h("div", "vp-muted", "相关链接（不作为判断依据）"));
      for (const s of related) {
        const row = h("div", "vp-src-row");
        row.appendChild(document.createTextNode((s.site || "") + " · "));
        const a = link(s.url, s.title);
        if (a) row.appendChild(a);
        list.appendChild(row);
      }
      box.appendChild(list);
    }
    for (const line of lines) {
      if (/^(来源较旧|依据范围|检索时间)/.test(line)) box.appendChild(h("div", "vp-scope", line));
    }

    if (item.verdict) {
      const row = h("div", "vp-btns");
      const done = v.feedback.get(claim.text);
      if (done) row.appendChild(h("div", "vp-muted", done));
      else {
        row.appendChild(feedbackButton("判错了", "wrong", claim, "已记录，谢谢。会用来校准判断。"));
        row.appendChild(feedbackButton("不再提示这类", "mute", claim, "这类说法以后不会再自动弹出。"));
      }
      box.appendChild(row);
    }
    return box;
  }

  function feedbackButton(label, kind, claim, thanks) {
    const btn = h("button", "vp-btn", label);
    btn.type = "button";
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      const current = v;
      const res = await send({ type: "verifyFeedback", url: current.url, claim_text: claim.text, kind });
      if (kind === "mute" && claim.kind) {
        const muted = await getLocal(STORE_MUTED, []);
        if (!muted.includes(claim.kind)) await setLocal(STORE_MUTED, [...muted, claim.kind]);
      }
      if (v !== current) return;
      v.feedback.set(claim.text, res && res.ok ? thanks : "没能记录，服务可能没启动。");
      renderCard();
    });
    return btn;
  }

  // 自动展开：只限两档、同一视频一次、每天最多 3 次、用户没有关掉这类
  async function maybeAutoOpen() {
    if (v.autoChecked) return;
    const current = v;
    const hit = popupVerification();
    if (!hit) return;
    const muted = await getLocal(STORE_MUTED, []);
    if (hit.claim && muted.includes(hit.claim.kind)) return;
    const rec = await getLocal(STORE_POPUPS, null);
    if (v !== current) return;
    const day = today();
    const book = rec && rec.day === day ? rec : { day, count: 0, shown: (rec && rec.shown) || [] };
    if (book.shown.includes(v.key) || book.count >= DAILY_POPUPS) return;
    book.count += 1;
    book.shown = [...book.shown, v.key].slice(-200);
    await setLocal(STORE_POPUPS, book);
    if (v !== current) return;
    v.autoChecked = true;
    v.open = true;
  }

  async function peek() {
    const current = v;
    const res = await send({ type: "verify", url: v.url });
    if (v !== current || pageKey() !== current.key) return;
    v.nextPeekAt = Date.now() + POLL_MS;
    if (!res || !res.ok) {
      // 404：内容还没入库（采集稍后才上报），过一会儿再看；其余（离线等）先隐藏
      if (res && res.status === 404 && v.peekTries < PEEK_RETRY_MAX) {
        v.peekTries += 1;
        v.nextPeekAt = Date.now() + PEEK_RETRY_MS;
        return;
      }
      v.phase = "timeout";
      return;
    }
    const d = res.data || {};
    if (d.enabled === false) {
      v.phase = "hidden";
      return;
    }
    v.data = d;
    const gate = d.gate && d.gate.status;
    if (gate === "pending" && v.peekTries < PEEK_RETRY_MAX) {
      v.peekTries += 1;
      v.nextPeekAt = Date.now() + PEEK_RETRY_MS;
      return;
    }
    if (gate !== "eligible") {
      v.phase = "hidden"; // 不适用（娱乐 / vlog / 观点等）：不显示
      return;
    }
    if (d.status === "running") v.phase = "running";
    else if (d.status === "done") v.phase = "done";
    else if (["failed", "interrupted"].includes(d.status)) v.phase = "timeout";
    else if (d.status === "no_claims") v.phase = "none";
    else v.phase = "idle";
    if (v.phase === "running") v.nextPeekAt = Date.now() + POLL_MS;
    if (v.phase === "done") await maybeAutoOpen();
  }

  async function startVerify(trigger = "manual", force = false) {
    if (!v || v.phase === "running" || v.phase === "hidden") return;
    const current = v;
    v.startedAt = Date.now();
    v.nextAutoAt = Date.now() + (v.data?.schedule?.cooldown_ms || 60000);
    v.phase = "running";
    draw();
    const api = captureApi();
    const flushed = api?.flushForVerify ? await api.flushForVerify() : true;
    if (v !== current || pageKey() !== current.key) return;
    if (!flushed) { v.phase = "timeout"; draw(); return; }
    const res = await send({ type: "verifyStart", url: current.url, trigger, force });
    if (v !== current || pageKey() !== current.key) return;
    if (!res?.ok) v.phase = "timeout";
    else if (res.data?.status === "waiting") v.phase = "idle";
    else if (res.data?.status === "done") v.phase = "done";
    else if (res.data?.status === "no_claims") v.phase = "none";
    if (trigger === "auto") v.autoRuns++;
    v.nextPeekAt = Date.now() + POLL_MS;
    draw();
  }

  function draw() {
    if (!v || v.phase === "hidden" || v.phase === "probe") {
      setVisible(false);
      return;
    }
    setVisible(true);
    host.style.visibility = globalThis.__aiWatcherDrawerOpen ? "hidden" : "visible";
    renderPill();
    renderCard();
  }

  pill.addEventListener("click", () => {
    if (!v) return;
    v.open = !v.open;
    if (v.open && v.phase === "idle") {
      startVerify();
      return;
    }
    draw();
  });

  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const api = captureApi();
      const st = api && typeof api.getState === "function" ? api.getState() : null;
      if (!isVideoPage() || (st && st.paused)) {
        v = null;
        setVisible(false);
        return;
      }
      const key = pageKey();
      if (!v || v.key !== key) {
        v = fresh(key);
        draw();
      }
      v.url = location.href;
      const now = Date.now();
      host.style.visibility = globalThis.__aiWatcherDrawerOpen ? "hidden" : "visible";
      if (now >= v.nextPeekAt) {
        if (v.phase === "running" && v.startedAt && now - v.startedAt > RUN_GIVE_UP_MS) v.phase = "timeout";
        else await peek();
        draw();
      }
      const progress = api?.progress?.() || { watched_s: api?.watchSeconds?.() || 0, duration_s: null, chars: 0 };
      const threshold = Math.max(30, Math.min(180, (progress.duration_s || 150) * (v.data?.schedule?.fraction || 0.2)));
      const last = v.data?.last_round;
      const enoughNew = !last || (v.data?.pending_chars || 0) >= (v.data?.schedule?.min_new_chars || 120) || progress.chars - (last.received_chars || 0) >= (v.data?.schedule?.min_new_chars || 120);
      if (["idle", "done", "none", "timeout"].includes(v.phase) && v.data?.gate?.status === "eligible" &&
          progress.visibility !== "hidden" && progress.watched_s >= threshold && enoughNew && now >= v.nextAutoAt && v.autoRuns < 6) {
        await startVerify("auto");
      }
    } finally {
      busy = false;
    }
  }

  document.documentElement.appendChild(host);
  setInterval(() => {
    tick().catch(() => {});
  }, TICK_MS);
})();
