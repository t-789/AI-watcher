export function renderAdminHtml() {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>AI Watcher 中转服务 · 消耗管理</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #F6F8FA;
      --header: #EEF5FF;
      --card: #FFFFFF;
      --ink: #172136;
      --muted: #56667B;
      --line: #B9C5D4;
      --border: #697B92;
      --blue: #2550AA;
      --ok: #1F7A4D;
      --warn: #A15C00;
      --err: #B42318;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--ink);
      font: 15px/1.6 -apple-system, "PingFang SC", "Microsoft YaHei UI", "Segoe UI", sans-serif;
    }
    header {
      background: var(--header);
      border-bottom: 1px solid var(--line);
      padding: 16px 24px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      flex-wrap: wrap;
      gap: 12px;
    }
    header h1 { font-size: 20px; margin: 0; }
    main { max-width: 1080px; margin: 0 auto; padding: 24px; }
    .card {
      background: var(--card);
      border: 1px solid var(--line);
      border-radius: 6px;
      padding: 16px 20px;
      margin-bottom: 16px;
    }
    .login-card { max-width: 400px; margin: 48px auto; }
    h2 { font-size: 17px; margin: 0 0 12px; }
    label { display: block; font-size: 13px; color: var(--muted); margin-bottom: 4px; }
    input, button {
      font: inherit;
      border-radius: 6px;
      border: 1px solid var(--border);
      padding: 8px 12px;
      background: #fff;
      color: var(--ink);
    }
    input[type="text"], input[type="password"], input[type="date"], input[type="number"] {
      width: 100%;
    }
    .field { margin-bottom: 12px; }
    button { cursor: pointer; }
    button.primary { background: var(--blue); border-color: var(--blue); color: #fff; }
    button.primary:hover:not(:disabled) { background: #1e438f; border-color: #1e438f; color: #fff; }
    button.danger { border-color: var(--err); color: var(--err); }
    button:disabled { opacity: 0.6; cursor: not-allowed; }
    :focus-visible { outline: 2px solid var(--blue); outline-offset: 2px; }
    .grid {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(170px, 1fr));
      gap: 12px;
    }
    .stat { padding: 12px; background: var(--bg); border: 1px solid var(--line); border-radius: 6px; }
    .stat .k { font-size: 13px; color: var(--muted); }
    .stat .v { font-size: 20px; font-weight: 600; font-variant-numeric: tabular-nums; margin-top: 4px; }
    .toolbar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .toolbar input[type="date"] { width: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 14px; }
    th, td { text-align: left; padding: 10px 8px; border-bottom: 1px solid var(--line); vertical-align: middle; }
    th { color: var(--muted); font-weight: 600; font-size: 13px; }
    td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
    .tag { display: inline-block; padding: 2px 8px; border-radius: 4px; font-size: 12px; font-weight: 600; }
    .tag.ok { background: #E6F4EC; color: var(--ok); }
    .tag.err { background: #FEECEB; color: var(--err); }
    .tag.admin { background: #E4EFFF; color: var(--blue); }
    .status { font-size: 13px; color: var(--muted); margin: 8px 0 0; }
    .status.err { color: var(--err); }
    .inline-actions { display: flex; gap: 6px; justify-content: flex-end; align-items: center; }
    .inline-actions input[type="number"] { width: 84px; padding: 4px 8px; }
    [hidden] { display: none !important; }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>AI Watcher 中转服务 · 消耗管理</h1>
    </div>
    <div id="header-actions" class="toolbar" hidden>
      <span id="admin-name" style="font-size:13px;color:var(--muted)"></span>
      <button type="button" id="logout-btn">退出登录</button>
    </div>
  </header>
  <main>
    <section id="login-view" class="card login-card">
      <h2>管理员登录</h2>
      <p style="font-size:13px;color:var(--muted);margin:0 0 12px">登录状态保存在当前浏览器中，刷新页面无需重登；使用完毕请点击右上角「退出登录」。</p>
      <form id="login-form">
        <div class="field">
          <label for="username">管理员账号</label>
          <input id="username" type="text" autocomplete="username" required>
        </div>
        <div class="field">
          <label for="password">密码</label>
          <input id="password" type="password" autocomplete="current-password" required>
        </div>
        <button type="submit" class="primary" id="login-btn">登录</button>
        <p id="login-msg" class="status" role="status"></p>
      </form>
    </section>

    <section id="dash-view" hidden>
      <div class="card">
        <div class="toolbar" style="justify-content:space-between;margin-bottom:12px">
          <h2 style="margin:0">全站消耗总览</h2>
          <div class="toolbar">
            <label for="day-picker" style="margin:0">日期</label>
            <input id="day-picker" type="date">
            <button type="button" id="refresh-btn">刷新</button>
          </div>
        </div>
        <div id="overview-grid" class="grid"></div>
        <p id="provider-line" class="status"></p>
      </div>

      <div class="card">
        <h2>用户消耗与限额管理</h2>
        <div style="overflow-x:auto">
          <table>
            <thead>
              <tr>
                <th>用户名</th>
                <th>角色</th>
                <th>状态</th>
                <th class="num">今日积分 / 日限额</th>
                <th class="num">今日模型 / 检索</th>
                <th class="num">累计积分</th>
                <th class="num">累计 Token (入/出)</th>
                <th>最近调用</th>
                <th style="text-align:right">操作</th>
              </tr>
            </thead>
            <tbody id="users-body"></tbody>
          </table>
        </div>
        <p id="dash-msg" class="status" role="status"></p>
      </div>

      <div class="card">
        <div class="toolbar" style="justify-content:space-between;margin-bottom:12px">
          <h2 style="margin:0">核验误报反馈（脱敏）</h2>
          <div class="toolbar">
            <span id="feedback-count" class="status" style="margin:0"></span>
            <button type="button" id="feedback-export-btn">导出 JSON</button>
          </div>
        </div>
        <div style="overflow-x:auto">
          <table>
            <thead>
              <tr>
                <th>时间</th>
                <th>用户</th>
                <th>视频</th>
                <th>断言内容</th>
                <th>原结论</th>
                <th>说明</th>
                <th>版本</th>
              </tr>
            </thead>
            <tbody id="feedback-body"></tbody>
          </table>
        </div>
        <p id="feedback-msg" class="status" role="status"></p>
      </div>

      <div class="card">
        <div class="toolbar" style="justify-content:space-between;margin-bottom:12px">
          <h2 style="margin:0">管理员操作审计</h2>
          <span id="audit-count" class="status" style="margin:0"></span>
        </div>
        <div style="overflow-x:auto">
          <table>
            <thead>
              <tr>
                <th>时间</th>
                <th>管理员</th>
                <th>操作</th>
                <th>对象</th>
                <th>详情</th>
              </tr>
            </thead>
            <tbody id="audit-body"></tbody>
          </table>
        </div>
        <p id="audit-msg" class="status" role="status"></p>
      </div>
    </section>
  </main>
  <script>
    const TOKEN_STORAGE_KEY = "aiwatcher_relay_admin_token";
    let adminToken = "";
    function readStoredToken() {
      try { return localStorage.getItem(TOKEN_STORAGE_KEY) || ""; } catch { return ""; }
    }
    function writeStoredToken(token) {
      adminToken = token || "";
      try {
        if (adminToken) localStorage.setItem(TOKEN_STORAGE_KEY, adminToken);
        else localStorage.removeItem(TOKEN_STORAGE_KEY);
      } catch {}
    }
    function clearStoredToken() {
      writeStoredToken("");
    }

    adminToken = readStoredToken();
    const loginView = document.getElementById("login-view");
    const dashView = document.getElementById("dash-view");
    const headerActions = document.getElementById("header-actions");
    const adminName = document.getElementById("admin-name");
    const loginForm = document.getElementById("login-form");
    const loginBtn = document.getElementById("login-btn");
    const loginMsg = document.getElementById("login-msg");
    const dashMsg = document.getElementById("dash-msg");
    const dayPicker = document.getElementById("day-picker");
    const overviewGrid = document.getElementById("overview-grid");
    const providerLine = document.getElementById("provider-line");
    const usersBody = document.getElementById("users-body");
    const feedbackBody = document.getElementById("feedback-body");
    const feedbackCount = document.getElementById("feedback-count");
    const feedbackMsg = document.getElementById("feedback-msg");
    const feedbackExportBtn = document.getElementById("feedback-export-btn");
    const auditBody = document.getElementById("audit-body");
    const auditMsg = document.getElementById("audit-msg");
    const auditCount = document.getElementById("audit-count");
    let latestFeedbackItems = [];

    function fmtCredits(n) { return Number(n || 0).toFixed(1); }
    function fmtTime(ts) {
      if (!ts) return "—";
      try { return new Date(ts).toLocaleString("zh-CN", { hour12: false }); } catch { return "—"; }
    }
    async function api(path, init = {}) {
      const headers = { "content-type": "application/json", ...(init.headers || {}) };
      if (adminToken) headers.authorization = "Bearer " + adminToken;
      try {
        const res = await fetch(path, { ...init, headers });
        const data = await res.json().catch(() => ({}));
        return { ok: res.ok, status: res.status, data };
      } catch {
        return { ok: false, status: 0, data: { error: { code: "network_error", message: "网络连接失败，请稍后重试" } } };
      }
    }
    function clearDashboardData() {
      overviewGrid.replaceChildren();
      usersBody.replaceChildren();
      if (feedbackBody) feedbackBody.replaceChildren();
      if (feedbackCount) feedbackCount.textContent = "";
      if (feedbackMsg) { feedbackMsg.textContent = ""; feedbackMsg.className = "status"; }
      if (auditBody) auditBody.replaceChildren();
      if (auditCount) auditCount.textContent = "";
      if (auditMsg) { auditMsg.textContent = ""; auditMsg.className = "status"; }
      latestFeedbackItems = [];
      providerLine.textContent = "";
      dashMsg.textContent = "";
      dashMsg.className = "status";
    }
    function setSignedIn(username) {
      const signedIn = Boolean(username);
      loginView.hidden = signedIn;
      dashView.hidden = !signedIn;
      headerActions.hidden = !signedIn;
      adminName.textContent = signedIn ? "已登录：" + username : "";
      if (signedIn) {
        loginMsg.textContent = "";
        loginMsg.className = "status";
      }
    }
    async function loadDashboard() {
      dashMsg.textContent = "正在加载…";
      dashMsg.className = "status";
      const q = dayPicker.value ? "?date=" + encodeURIComponent(dayPicker.value) : "";
      const [ov, us, fb, au] = await Promise.all([
        api("/v1/admin/overview" + q),
        api("/v1/admin/users" + q),
        feedbackBody ? api("/v1/admin/feedback?limit=200") : Promise.resolve(null),
        auditBody ? api("/v1/admin/audit?limit=50") : Promise.resolve(null),
      ]);
      if (ov.status === 401 || us.status === 401 || ov.status === 403 || us.status === 403) {
        clearStoredToken();
        clearDashboardData();
        setSignedIn("");
        loginMsg.textContent = (ov.status === 403 || us.status === 403)
          ? "当前账号没有管理员权限，请重新登录。"
          : "登录状态已失效，请重新登录。";
        loginMsg.className = "status err";
        return;
      }
      if (!ov.ok || !us.ok) {
        dashMsg.textContent = (ov.data?.error?.message || us.data?.error?.message || "读取数据失败");
        dashMsg.className = "status err";
        return;
      }
      const o = ov.data;
      if (!dayPicker.value && o.day) dayPicker.value = o.day;
      const stats = [
        ["今日全站已用积分", fmtCredits(o.used_credits) + " / " + fmtCredits(o.global_cap_credits)],
        ["全站硬顶余量", fmtCredits(o.remaining_credits)],
        ["今日活跃 / 总用户", (o.active_users ?? 0) + " / " + (o.total_users ?? 0)],
        ["今日调用 (模型 / 检索)", (o.llm_count ?? 0) + " / " + ((o.bocha_count ?? 0) + (o.deepseek_search_count ?? 0))],
        ["今日 Jev 兜底", (o.jev_count ?? 0) + " 次"],
        ["今日总 Token", (o.total_tokens ?? 0).toLocaleString()],
      ];
      overviewGrid.replaceChildren(...stats.map(([k, v]) => {
        const d = document.createElement("div");
        d.className = "stat";
        const dk = document.createElement("div"); dk.className = "k"; dk.textContent = k;
        const dv = document.createElement("div"); dv.className = "v"; dv.textContent = v;
        d.append(dk, dv);
        return d;
      }));
      providerLine.textContent = "当前上游：" + o.provider + " · 模型：" + o.model + " · 日界线时区：" + o.timezone;
      const rows = (us.data.users || []).map((u) => {
        const tr = document.createElement("tr");
        const tdName = document.createElement("td"); tdName.textContent = u.username;
        const tdRole = document.createElement("td");
        const rTag = document.createElement("span");
        rTag.className = "tag" + (u.role === "admin" ? " admin" : "");
        rTag.textContent = u.role === "admin" ? "管理员" : "普通用户";
        tdRole.appendChild(rTag);
        const tdState = document.createElement("td");
        const sTag = document.createElement("span");
        sTag.className = "tag " + (u.disabled ? "err" : "ok");
        sTag.textContent = u.disabled ? "已停用" : "正常";
        tdState.appendChild(sTag);
        const tdToday = document.createElement("td"); tdToday.className = "num";
        tdToday.textContent = fmtCredits(u.used_today) + " / " + fmtCredits(u.daily_limit);
        const tdCalls = document.createElement("td"); tdCalls.className = "num";
        tdCalls.textContent = (u.llm_count_today ?? 0) + " / " + ((u.bocha_count_today ?? 0) + (u.deepseek_search_count_today ?? 0)) + " · Jev " + (u.jev_count_today ?? 0);
        const tdTotal = document.createElement("td"); tdTotal.className = "num";
        tdTotal.textContent = fmtCredits(u.total_credits);
        const tdTok = document.createElement("td"); tdTok.className = "num";
        tdTok.textContent = (u.total_prompt_tokens ?? 0) + " / " + (u.total_completion_tokens ?? 0);
        const tdTime = document.createElement("td");
        tdTime.textContent = fmtTime(u.last_used_at);
        const tdOps = document.createElement("td");
        const wrap = document.createElement("div"); wrap.className = "inline-actions";
        const limitInput = document.createElement("input");
        limitInput.type = "number"; limitInput.step = "10"; limitInput.min = "0";
        limitInput.value = String(fmtCredits(u.daily_limit));
        limitInput.setAttribute("aria-label", u.username + " 日限额");
        const saveBtn = document.createElement("button"); saveBtn.type = "button"; saveBtn.textContent = "改限额";
        saveBtn.addEventListener("click", async () => {
          const val = Number(limitInput.value);
          if (!Number.isFinite(val) || val < 0) return;
          const r = await api("/v1/admin/users/" + encodeURIComponent(u.username), {
            method: "PATCH", body: JSON.stringify({ daily_credits_limit: val }),
          });
          if (!r.ok) { dashMsg.textContent = r.data?.error?.message || "更新失败"; dashMsg.className = "status err"; return; }
          await loadDashboard();
        });
        const toggleBtn = document.createElement("button"); toggleBtn.type = "button";
        toggleBtn.className = u.disabled ? "" : "danger";
        toggleBtn.textContent = u.disabled ? "启用" : "停用";
        toggleBtn.addEventListener("click", async () => {
          const r = await api("/v1/admin/users/" + encodeURIComponent(u.username), {
            method: "PATCH", body: JSON.stringify({ disabled: !u.disabled }),
          });
          if (!r.ok) { dashMsg.textContent = r.data?.error?.message || "操作失败"; dashMsg.className = "status err"; return; }
          await loadDashboard();
        });
        const resetBtn = document.createElement("button"); resetBtn.type = "button";
        resetBtn.textContent = "重置密码";
        resetBtn.addEventListener("click", async () => {
          const r = await api("/v1/admin/users/" + encodeURIComponent(u.username) + "/reset-password", {
            method: "POST", body: "{}",
          });
          if (!r.ok) { dashMsg.textContent = r.data?.error?.message || "重置密码失败"; dashMsg.className = "status err"; return; }
          const temp = r.data?.temporary_password || "";
          await loadDashboard();
          dashMsg.textContent = "已重置 " + u.username + " 的密码，临时密码：" + temp + "（仅显示一次，请立即转告用户）";
          dashMsg.className = "status";
        });
        wrap.append(limitInput, saveBtn, toggleBtn, resetBtn);
        tdOps.appendChild(wrap);
        tr.append(tdName, tdRole, tdState, tdToday, tdCalls, tdTotal, tdTok, tdTime, tdOps);
        return tr;
      });
      usersBody.replaceChildren(...rows);
      dashMsg.textContent = "已更新（共 " + rows.length + " 个账号）。";
      if (feedbackBody && fb) {
        if (!fb.ok) {
          if (feedbackMsg) {
            feedbackMsg.textContent = fb.data?.error?.message || "读取反馈列表失败";
            feedbackMsg.className = "status err";
          }
        } else {
          const items = Array.isArray(fb.data?.items) ? fb.data.items : [];
          latestFeedbackItems = items;
          if (feedbackCount) feedbackCount.textContent = "累计 " + (fb.data?.total ?? items.length) + " 条";
          if (!items.length) {
            feedbackBody.replaceChildren();
            if (feedbackMsg) { feedbackMsg.textContent = "暂无用户提交的误报反馈。"; feedbackMsg.className = "status"; }
          } else {
            const fbRows = items.map((item) => {
              const tr = document.createElement("tr");
              const tdTime = document.createElement("td"); tdTime.textContent = fmtTime(item.created_at);
              const tdUser = document.createElement("td"); tdUser.textContent = item.username || "—";
              const tdVideo = document.createElement("td");
              if (item.bvid) {
                const a = document.createElement("a");
                a.href = "https://www.bilibili.com/video/" + encodeURIComponent(item.bvid);
                a.target = "_blank";
                a.rel = "noreferrer noopener";
                a.textContent = item.bvid;
                tdVideo.appendChild(a);
              } else {
                tdVideo.textContent = "—";
              }
              const tdClaim = document.createElement("td"); tdClaim.textContent = item.claim_text || "—";
              const tdLabel = document.createElement("td");
              const tag = document.createElement("span");
              tag.className = "tag err";
              tag.textContent = item.assessment_label || item.assessment || "—";
              tdLabel.appendChild(tag);
              const tdNote = document.createElement("td"); tdNote.textContent = item.note || "—";
              const tdVer = document.createElement("td"); tdVer.textContent = item.app_version || "—";
              tr.append(tdTime, tdUser, tdVideo, tdClaim, tdLabel, tdNote, tdVer);
              return tr;
            });
            feedbackBody.replaceChildren(...fbRows);
            if (feedbackMsg) { feedbackMsg.textContent = "显示最近 " + items.length + " 条脱敏反馈（仅含 BV 号、断言、结论与用户说明）。"; feedbackMsg.className = "status"; }
          }
        }
      }
      if (auditBody && au) {
        if (!au.ok) {
          if (auditMsg) {
            auditMsg.textContent = au.data?.error?.message || "读取操作审计失败";
            auditMsg.className = "status err";
          }
        } else {
          const items = Array.isArray(au.data?.items) ? au.data.items : [];
          if (auditCount) auditCount.textContent = "最近 " + items.length + " 条";
          const actionLabels = { reset_password: "重置密码", update_user: "修改用户" };
          const auditRows = items.map((item) => {
            const tr = document.createElement("tr");
            const tdTime = document.createElement("td"); tdTime.textContent = fmtTime(item.created_at);
            const tdAdmin = document.createElement("td"); tdAdmin.textContent = item.admin_username || "—";
            const tdAction = document.createElement("td"); tdAction.textContent = actionLabels[item.action] || item.action || "—";
            const tdTarget = document.createElement("td"); tdTarget.textContent = item.target_username || "—";
            const tdDetail = document.createElement("td"); tdDetail.textContent = item.detail || "—";
            tr.append(tdTime, tdAdmin, tdAction, tdTarget, tdDetail);
            return tr;
          });
          auditBody.replaceChildren(...auditRows);
          if (auditMsg) {
            auditMsg.textContent = items.length ? "显示最近 " + items.length + " 条管理员操作记录。" : "暂无管理员操作记录。";
            auditMsg.className = "status";
          }
        }
      }
    }

    if (feedbackExportBtn) {
      feedbackExportBtn.addEventListener("click", () => {
        const blob = new Blob([JSON.stringify(latestFeedbackItems, null, 2)], { type: "application/json;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = "ai-watcher-verify-feedback.json";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      });
    }

    loginForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      loginBtn.disabled = true;
      loginMsg.textContent = "正在登录…";
      loginMsg.className = "status";
      try {
        const username = document.getElementById("username").value.trim();
        const password = document.getElementById("password").value;
        const res = await api("/v1/auth/login", { method: "POST", body: JSON.stringify({ username, password }) });
        if (!res.ok) {
          loginMsg.textContent = res.data?.error?.message || "登录失败";
          loginMsg.className = "status err";
          return;
        }
        if (res.data?.user?.role !== "admin") {
          if (res.data?.token) {
            await fetch("/v1/auth/logout", {
              method: "POST",
              headers: { "content-type": "application/json", authorization: "Bearer " + res.data.token },
              body: "{}",
            }).catch(() => {});
          }
          loginMsg.textContent = "该账号不是管理员，无法进入管理台。";
          loginMsg.className = "status err";
          return;
        }
        writeStoredToken(res.data.token);
        document.getElementById("password").value = "";
        setSignedIn(res.data.user.username);
        await loadDashboard();
      } finally {
        loginBtn.disabled = false;
      }
    });
    document.getElementById("refresh-btn").addEventListener("click", () => { void loadDashboard(); });
    dayPicker.addEventListener("change", () => { void loadDashboard(); });
    document.getElementById("logout-btn").addEventListener("click", async () => {
      await api("/v1/auth/logout", { method: "POST", body: "{}" }).catch(() => {});
      clearStoredToken();
      clearDashboardData();
      setSignedIn("");
      loginMsg.textContent = "已退出登录。";
      loginMsg.className = "status";
    });

    async function restoreSession() {
      if (!adminToken) return;
      loginView.hidden = true;
      const me = await api("/v1/me");
      if (me.ok && me.data?.role === "admin" && me.data?.username) {
        setSignedIn(me.data.username);
        await loadDashboard();
        return;
      }
      if (me.status === 401 || me.status === 403 || (me.ok && me.data?.role !== "admin")) {
        clearStoredToken();
        clearDashboardData();
        setSignedIn("");
        loginMsg.textContent = me.ok ? "当前账号没有管理员权限，请重新登录。" : "登录状态已失效，请重新登录。";
        loginMsg.className = "status err";
        return;
      }
      setSignedIn("");
      loginMsg.textContent = me.data?.error?.message || "恢复登录状态失败，请刷新重试或重新登录。";
      loginMsg.className = "status err";
    }
    void restoreSession();
  </script>
</body>
</html>`;
}
