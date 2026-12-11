// 「用户设置 → 服务连接」页：在扩展来源隔离的 iframe 里运行。
// 页面只做表单与状态呈现：请求一律经 background 转发到 /api/local-credentials，
// 会话凭证由 background 注入请求头；API Key 明文只出现在这一层的输入框与单次保存请求里，
// 不写扩展存储、不渲染进任何文本节点、不写日志。
const DEFAULT_BASE_URL = "https://api.deepseek.com";
const DEFAULT_MODEL_NAME = "deepseek-flash";
const SERVICE_LABELS = { model: "内容分析 · 模型服务", search: "来源检索 · 博查" };
const ERROR_TEXT = {
  invalid_pairing_code: "配对码不正确或已过期。请查看启动本地服务的终端里最新打印的配对码后重试。",
  session_invalid: "配对会话已过期，需要重新配对。",
  invalid_key: "API Key 格式不正确，只能使用可见 ASCII 字符且不超过 512 个。",
  invalid_model: "模型名称格式不正确。",
  invalid_url: "API 基址不是有效网址，请填写完整的 https:// 地址。",
  unsupported_protocol: "API 基址只支持 http 或 https。",
  insecure_scheme: "远程地址必须使用 HTTPS，只有本机回环地址可以用 HTTP。",
  embedded_credentials: "API 基址不能包含用户名或密码。",
  query_not_allowed: "API 基址不能带查询串。",
  fragment_not_allowed: "API 基址不能带 # 片段。",
  invalid_provider: "不支持的服务类型。",
  invalid_config: "配置未通过校验，已保留原有配置。",
  key_required_for_new_endpoint: "更换服务地址需要同时填写该地址的 API Key。",
  credentials_unavailable: "本机凭据库不可用，暂时无法保存配置。稍后点「重新读取状态」重试。",
  credentials_locked: "本机密钥不可用，请重新录入 Key。",
  offline: "本地服务未启动或超时，请确认本机服务在运行。",
};
const EXPIRED_REASON = "配对会话已过期，需要重新配对。";
// 删除已保存的 Key 不可逆：二次确认先讲清后果，文案按服务区分。
const DELETE_REASON = {
  model: "删除后需要重新录入；标注与叙述会退回关键词分析，核验多半只能给出「待补证」。",
  search: "删除后需要重新录入；内容核验将无法检索来源，只能给出「待补证」。",
};
const DELETE_ERROR_TEXT = {
  credentials_unavailable: "本机凭据库暂时不可用，未能删除。稍后点「删除」重试。",
  invalid_provider: "不支持的服务类型。",
};
// 「测试连接」的诊断结论：服务端把它放在 200 响应体的 reason 里，冷却则是 429 的 too_many_tests。
const TEST_REASON_TEXT = {
  not_configured: "还没有保存模型配置，先保存再测试。",
  bad_base_url: "API 基址格式不正确，请填写完整的 https:// 地址。",
  auth_failed: "服务端拒绝了这把 Key（401/403），请检查 Key。",
  endpoint_not_found: "这个地址没有 /chat/completions 接口，请检查 API 基址。",
  request_rejected: "请求被拒绝（4xx），请检查基址与模型名。",
  upstream_error: "服务端错误（5xx），稍后重试。",
  timeout: "请求超时，请检查网络或服务地址。",
  network: "连不上这个地址，请检查基址与网络。",
  unexpected_output: "模型没有按约定返回 OK，可能不是兼容服务。",
  too_many_tests: "刚测试过，请几秒后再试。",
  // 配置存在但解不开：这里给的是恢复动作，不是"没保存"。
  credentials_locked: "本机密钥不可用，请重新录入 Key。",
  credentials_unavailable: "本机凭据库暂时不可用，请稍后重试。",
  session_unreadable: "暂时读不到本机会话凭证，请重试。",
};

const statusLine = document.getElementById("status");
const providersList = document.getElementById("providers");
const retry = document.getElementById("retry");
const pairing = document.getElementById("pairing");
const pairForm = document.getElementById("pair-form");
const pairCode = document.getElementById("pair-code");
const pairFeedback = document.getElementById("pair-feedback");
const pairReload = document.getElementById("pair-reload");
const pairSubmit = document.getElementById("pair-submit");
const managedSection = document.getElementById("managed");
const managedDetails = document.getElementById("managed-details");
const managedReload = document.getElementById("managed-reload");
const sessionActions = document.getElementById("session-actions");
const unpair = document.getElementById("unpair");
const unpairFeedback = document.getElementById("unpair-feedback");

let parentOrigin = "";
let grantToken = "";

function notifyParent(type, data = {}) {
  if (parentOrigin) parent.postMessage({ type, ...data }, parentOrigin);
}

async function post(type, payload) {
  try {
    return await chrome.runtime.sendMessage({ type, token: grantToken, ...payload });
  } catch {
    return { ok: false, status: 0, error: { code: "offline" } };
  }
}
const request = (body) => post("serviceCredentials", { body });

function errorText(code, status = 0) {
  if (code && ERROR_TEXT[code]) return ERROR_TEXT[code];
  if (status === 401) return ERROR_TEXT.session_invalid;
  if (status === 503) return ERROR_TEXT.credentials_unavailable;
  if (status === 403) return "配置窗口已失效，请收起后重新打开。";
  if (!status) return ERROR_TEXT.offline;
  return "未能确认保存，请检查本地服务后重试。";
}

function element(tag, text = "", className = "") {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function setBusy(buttons, busy) {
  for (const button of buttons) {
    if (busy) button.setAttribute("aria-disabled", "true");
    else button.removeAttribute("aria-disabled");
  }
}

function normaliseBaseUrl(value) {
  return String(value || "").trim().replace(/\/+$/, "").toLowerCase();
}

function field(id, labelText, options = {}) {
  const wrapper = element("div", "", "field");
  const label = element("label", labelText);
  label.htmlFor = id;
  const input = document.createElement("input");
  Object.assign(input, {
    id, name: id, type: options.type || "text",
    autocomplete: "off", spellcheck: false,
  });
  if (options.maxLength) input.maxLength = options.maxLength;
  if (options.placeholder) input.placeholder = options.placeholder;
  if (options.value) input.value = options.value;
  wrapper.append(label, input);
  if (options.hint) {
    const hint = element("p", options.hint, "hint");
    hint.id = id + "-hint";
    input.setAttribute("aria-describedby", hint.id);
    wrapper.append(hint);
  }
  return { wrapper, input };
}

// 每个服务一节：状态行 + 「更换」入口 + 按需展开的表单。
function providerSection(name, initial) {
  let state = initial || {};
  const section = element("section");
  section.dataset.provider = name;
  const header = element("header");
  const title = element("div", "", "title");
  const heading = element("h2", SERVICE_LABELS[name]);
  const indicator = element("p");
  const meta = element("div");
  const edit = element("button", "配置");
  edit.type = "button";
  // 「删除」排在「更换 / 重新录入」之后，主操作不被挤掉；本机密钥不可用（locked）时同样可用，
  // 因为删除不需要钥匙串，它是坏状态的出口。
  const del = element("button", "删除");
  del.type = "button";
  del.setAttribute("aria-expanded", "false");
  del.setAttribute("aria-controls", name + "-confirm");
  title.append(heading, indicator, meta);
  header.append(title, edit, del);

  // 「测试连接」只测服务端已保存的配置，不拿表单草稿发请求：未配置时隐藏，title 说明要先保存。
  const test = name === "model" ? element("button", "测试连接") : null;
  if (test) {
    test.type = "button";
    test.id = "model-test";
    test.title = "先保存模型配置，再测试连接。";
    test.hidden = true;
    header.append(test);
  }

  const form = document.createElement("form");
  form.setAttribute("novalidate", "");
  form.hidden = true;
  const inputs = {};
  if (name === "model") {
    const base = field("model-base-url", "API 基址", {
      placeholder: DEFAULT_BASE_URL, value: DEFAULT_BASE_URL,
    });
    const model = field("model-name", "模型名称", {
      placeholder: DEFAULT_MODEL_NAME, value: DEFAULT_MODEL_NAME,
    });
    inputs.baseUrl = base.input;
    inputs.model = model.input;
    form.append(base.wrapper, model.wrapper);
  }
  const keyField = field(name + "-key", "API Key", {
    type: "password", maxLength: 512,
    hint: name === "model" ? "留空表示继续使用已保存的 Key；换服务地址时必须重新填写。" : "博查的 Key 单独填写。",
  });
  inputs.key = keyField.input;
  form.append(keyField.wrapper);

  const actions = element("div", "", "actions");
  const save = element("button", "保存");
  save.dataset.primary = "";
  const cancel = element("button", "取消");
  cancel.type = "button";
  actions.append(save, cancel);
  form.append(actions);

  const feedback = element("p");
  feedback.setAttribute("role", "status");
  feedback.setAttribute("aria-live", "polite");

  // 行内二次确认，不弹模态框：一句后果说明 + 确认/取消，末位插入以免打乱现有区块顺序。
  const confirm = element("div", "", "confirm");
  confirm.id = name + "-confirm";
  confirm.hidden = true;
  confirm.setAttribute("role", "group");
  confirm.setAttribute("aria-label", "删除" + SERVICE_LABELS[name] + "的 Key");
  const confirmActions = element("div", "", "actions");
  const confirmYes = element("button", "确认删除");
  confirmYes.type = "button";
  const confirmNo = element("button", "取消");
  confirmNo.type = "button";
  confirmActions.append(confirmYes, confirmNo);
  confirm.append(element("p", DELETE_REASON[name], "confirm-text"), confirmActions);

  let busy = false;
  const buttons = [save, cancel, edit, del, confirmYes, confirmNo, ...(test ? [test] : [])];

  function syncTest() {
    // 已配置但本机密钥解不开时测试必然失败，收起入口并让「重新录入」承担恢复动作。
    if (test) test.hidden = state.configured !== true || state.locked === true || form.hidden === false;
  }

  // 删除只对已保存的配置有意义；填表或状态未知时收起入口，同时收起可能展开的确认区。
  function syncDelete() {
    // 删除只需要已配对会话与可写的库，不依赖钥匙串：本机密钥不可用时仍要能删掉旧配置。
    del.hidden = state.configured !== true || state.deletable === false || form.hidden === false;
    if (del.hidden) {
      confirm.hidden = true;
      del.setAttribute("aria-expanded", "false");
    }
  }

  function openConfirm() {
    if (state.configured !== true) return;
    feedback.textContent = "";
    confirm.hidden = false;
    del.setAttribute("aria-expanded", "true");
    confirmYes.focus();
  }

  function closeConfirm() {
    confirm.hidden = true;
    del.setAttribute("aria-expanded", "false");
    feedback.textContent = "";
    del.focus();
  }

  // 三态：未配置 / 已配置 / 已配置但本机密钥不可用（数据密钥丢失时后端锁定该条配置）。
  function refresh(next) {
    state = next || {};
    const locked = state.configured === true && state.locked === true;
    indicator.textContent = !state.configured ? "未配置"
      : locked ? "已配置，但本机密钥不可用，请重新录入 Key" : "已配置";
    indicator.dataset.state = !state.configured ? "empty" : locked ? "locked" : "configured";
    const lines = [];
    if (name === "model" && state.configured) {
      lines.push("API 基址：" + (state.base_url || "未记录"), "模型名称：" + (state.model || "未记录"));
    }
    meta.replaceChildren(...lines.map((text) => element("p", text, "value")));
    edit.textContent = locked ? "重新录入" : state.configured ? "更换" : "配置";
    edit.setAttribute("aria-label", edit.textContent + " " + SERVICE_LABELS[name]);
    edit.hidden = state.editable === false;
    syncTest();
    syncDelete();
  }

  function open() {
    if (busy) return;
    feedback.textContent = "";
    if (inputs.key) inputs.key.value = "";
    if (inputs.baseUrl) inputs.baseUrl.value = state.base_url || DEFAULT_BASE_URL;
    if (inputs.model) inputs.model.value = state.model || DEFAULT_MODEL_NAME;
    form.hidden = false;
    edit.hidden = true;
    syncTest();
    syncDelete();
    (inputs.baseUrl || inputs.key).focus();
  }

  function close() {
    if (inputs.key) inputs.key.value = "";
    form.hidden = true;
    edit.hidden = false;
    syncTest();
    syncDelete();
    edit.focus();
  }

  edit.addEventListener("click", open);
  cancel.addEventListener("click", () => { if (!busy) close(); });
  del.addEventListener("click", () => { if (!busy) openConfirm(); });
  confirmNo.addEventListener("click", () => { if (!busy) closeConfirm(); });

  confirmYes.addEventListener("click", async () => {
    if (busy || state.configured !== true) return;
    busy = true;
    setBusy(buttons, true);
    feedback.textContent = "正在删除…";
    const response = await request({ action: "clear", provider: name });
    busy = false;
    setBusy(buttons, false);
    if (!response?.ok) {
      if (response?.status === 401) {
        // 会话已失效：本地凭证一并清掉，否则界面会拿同一份失效凭证重试。
        await post("serviceSession", { clear: true });
        resetToPairing(EXPIRED_REASON);
        return;
      }
      const code = response?.error?.code;
      // 服务端没删掉就保持原配置显示：不能让人以为已经删了。
      feedback.textContent = DELETE_ERROR_TEXT[code] || "未能删除该服务的 Key，请检查本地服务后重试。";
      return;
    }
    refresh(response.data?.providers?.[name]);
    feedback.textContent = "已删除该服务的 Key。";
    edit.focus();
    notifyParent("aw-service-saved");
  });

  test?.addEventListener("click", async () => {
    if (busy || state.configured !== true) return;
    busy = true;
    setBusy(buttons, true);
    feedback.textContent = "正在测试连接…";
    const response = await request({ action: "test" });
    busy = false;
    setBusy(buttons, false);
    if (!response?.ok) {
      if (response?.status === 401) {
        resetToPairing(EXPIRED_REASON);
        return;
      }
      const code = response?.error?.code;
      feedback.textContent = TEST_REASON_TEXT[code] || errorText(code, response?.status);
      return;
    }
    const data = response.data || {};
    if (data.ok === true) {
      const model = data.model || state.model || "当前模型";
      feedback.textContent = Number.isFinite(data.latency_ms)
        ? "连接正常（" + model + "，" + data.latency_ms + " ms）"
        : "连接正常（" + model + "）";
      return;
    }
    feedback.textContent = TEST_REASON_TEXT[data.reason] || "测试未能完成，请稍后重试。";
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    feedback.textContent = "";
    const body = { action: "save", provider: name };
    if (name === "model") {
      const baseUrl = inputs.baseUrl.value.trim();
      if (!baseUrl) {
        feedback.textContent = "请填写 API 基址。";
        inputs.baseUrl.focus();
        return;
      }
      const model = inputs.model.value.trim();
      if (!model) {
        feedback.textContent = "请填写模型名称。";
        inputs.model.focus();
        return;
      }
      body.base_url = baseUrl;
      body.model = model;
    }
    const key = inputs.key.value.trim();
    if (key) {
      if (!/^[!-~]{1,512}$/.test(key)) {
        feedback.textContent = ERROR_TEXT.invalid_key;
        inputs.key.focus();
        return;
      }
      body.key = key;
    } else if (name === "search" || !state.configured) {
      feedback.textContent = "请填写 " + SERVICE_LABELS[name] + " 的 API Key。";
      inputs.key.focus();
      return;
    } else if (normaliseBaseUrl(inputs.baseUrl.value) !== normaliseBaseUrl(state.base_url)) {
      feedback.textContent = ERROR_TEXT.key_required_for_new_endpoint;
      inputs.key.focus();
      return;
    }

    busy = true;
    setBusy(buttons, true);
    inputs.key.readOnly = true;
    if (inputs.baseUrl) inputs.baseUrl.readOnly = true;
    if (inputs.model) inputs.model.readOnly = true;
    feedback.textContent = "正在保存…";
    const response = await request(body);
    busy = false;
    inputs.key.readOnly = false;
    if (inputs.baseUrl) inputs.baseUrl.readOnly = false;
    if (inputs.model) inputs.model.readOnly = false;
    setBusy(buttons, false);
    if (!response?.ok) {
      if (response?.status === 401) {
        resetToPairing(EXPIRED_REASON);
        return;
      }
      feedback.textContent = errorText(response?.error?.code, response?.status);
      inputs.key.focus();
      return;
    }
    inputs.key.value = "";
    refresh(response.data?.providers?.[name]);
    close();
    feedback.textContent = "已保存，新配置从下一次调用生效。";
    statusLine.textContent = SERVICE_LABELS[name] + "：已保存，新配置从下一次调用生效。";
    notifyParent("aw-service-saved");
  });

  section.append(header, form, feedback, confirm);
  refresh(initial);
  return section;
}

function renderProviders(providers) {
  providersList.replaceChildren(
    ...Object.keys(SERVICE_LABELS).map((name) => providerSection(name, providers?.[name])));
}

function resetToPairing(reason) {
  providersList.replaceChildren();
  providersList.hidden = true;
  sessionActions.hidden = true;
  pairing.hidden = false;
  pairCode.value = "";
  unpairFeedback.textContent = "";
  statusLine.textContent = reason;
  pairFeedback.textContent = reason;
  pairCode.focus();
}

function applyStatus(data, note = "") {
  if (data?.managed_by_app === true) {
    pairing.hidden = true;
    providersList.replaceChildren();
    providersList.hidden = true;
    sessionActions.hidden = true;
    if (managedSection) managedSection.hidden = false;
    const modeMap = {
      relay: "远程账号服务",
      byok: "自定义 API Key",
      offline: "仅本地分析",
    };
    const modeLabel = modeMap[data.runtime_mode] || "桌面端托管";
    const accountText = data.runtime_mode === "relay" && data.account?.username
      ? "（" + data.account.username + "）" : "";
    const modelState = data.providers?.model;
    const searchState = data.providers?.search;
    const modelText = modelState?.live ? "已连接" : modelState?.configured ? "已配置（暂不可用）" : "未配置";
    const searchText = searchState?.live ? "已连接" : searchState?.configured ? "已配置（暂不可用）" : "未配置";
    managedDetails?.replaceChildren(
      element("p", "当前模式：" + modeLabel + accountText, "value"),
      element("p", "模型服务：" + modelText + (modelState?.model ? "（" + modelState.model + "）" : ""), "value"),
      element("p", "来源检索：" + searchText, "value"),
    );
    statusLine.textContent = note || "当前由 AI Watcher 桌面端统一管理服务连接。";
    return;
  }
  if (managedSection) managedSection.hidden = true;
  const available = data?.available !== false;
  if (data?.paired === true) {
    pairing.hidden = true;
    providersList.hidden = false;
    sessionActions.hidden = false;
    renderProviders(data.providers);
    pairFeedback.textContent = "";
    unpairFeedback.textContent = "";
    statusLine.textContent = note || (available
      ? "已连接本机服务。模型与检索的配置由本机服务保存，这里只显示基址、模型名和是否已配置。"
      : ERROR_TEXT.credentials_unavailable);
    return;
  }
  providersList.replaceChildren();
  providersList.hidden = true;
  sessionActions.hidden = true;
  pairing.hidden = false;
  pairFeedback.textContent = "";
  unpairFeedback.textContent = "";
  statusLine.textContent = note || (available
    ? "尚未连接本机服务。在启动本地服务的终端里查看一次性配对码。"
    : ERROR_TEXT.credentials_unavailable);
}

async function load() {
  retry.hidden = true;
  statusLine.textContent = "正在读取服务设置…";
  const response = await request({ action: "status" });
  if (!response?.ok) {
    statusLine.textContent = errorText(response?.error?.code, response?.status);
    retry.hidden = response?.status === 403;
    return;
  }
  applyStatus(response.data);
}

let pairBusy = false;
pairForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (pairBusy) return;
  const code = String(pairCode.value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (code.length !== 8) {
    pairFeedback.textContent = "配对码为 8 位字符，形如 XXXX-XXXX。";
    pairCode.focus();
    return;
  }
  pairBusy = true;
  const pairButtons = [pairSubmit, pairReload];
  setBusy(pairButtons, true);
  pairFeedback.textContent = "正在配对…";
  const response = await request({ action: "pair", code });
  pairBusy = false;
  setBusy(pairButtons, false);
  if (!response?.ok) {
    pairFeedback.textContent = response?.status === 401
      ? ERROR_TEXT.invalid_pairing_code
      : errorText(response?.error?.code, response?.status);
    pairCode.focus();
    return;
  }
  const data = response.data || {};
  pairCode.value = "";
  // 会话凭证是唯一持久化到扩展存储的凭据类数据；Key 从不经过这里。
  const persisted = await post("serviceSession", {
    session: { token: data.token, expires_at: data.expires_at, userId: "local" },
  });
  applyStatus(data, persisted?.ok
    ? "已连接本机服务。可以填写模型与检索的 Key，保存后从下一次调用生效。"
    : "已配对，但未能保存会话凭证，请重新打开设置页重试。");
  if (persisted?.ok) notifyParent("aw-service-saved");
});

// 退出配对只作废会话：已保存的 Key 留在本机服务里，下次配对后还能直接用。
let unpairBusy = false;
unpair.addEventListener("click", async () => {
  if (unpairBusy) return;
  unpairBusy = true;
  setBusy([unpair], true);
  unpairFeedback.textContent = "正在退出配对…";
  const response = await request({ action: "unpair" });
  unpairBusy = false;
  setBusy([unpair], false);
  if (!response?.ok && response?.status !== 401) {
    unpairFeedback.textContent = errorText(response?.error?.code, response?.status);
    unpair.focus();
    return;
  }
  // 会话已被服务端作废（或本来就失效）：本地凭证也要清掉，否则界面会拿同一份失效凭证重试。
  await post("serviceSession", { clear: true });
  if (response?.status === 401) {
    resetToPairing(EXPIRED_REASON);
    return;
  }
  applyStatus(response.data, "已退出配对；已保存的 Key 不会被删除。");
  if (!pairing.hidden) pairCode.focus();
});

retry.addEventListener("click", load);
pairReload.addEventListener("click", load);
managedReload?.addEventListener("click", load);

window.addEventListener("message", (event) => {
  if (event.source !== parent || parent === window || !/^https:\/\/(?:[^./]+\.)*bilibili\.com$/i.test(event.origin)) return;
  if (event.data?.type === "aw-service-init" && !grantToken && typeof event.data.token === "string") {
    parentOrigin = event.origin;
    grantToken = event.data.token;
    document.documentElement.dataset.textSize = event.data.size || "standard";
    void load();
  } else if (event.data?.type === "aw-service-size" && grantToken && event.origin === parentOrigin) {
    document.documentElement.dataset.textSize = event.data.size || "standard";
  }
});
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") notifyParent("aw-service-close");
});
new ResizeObserver(() => {
  notifyParent("aw-service-resize", { height: Math.ceil(document.querySelector("main").getBoundingClientRect().height) });
}).observe(document.querySelector("main"));
