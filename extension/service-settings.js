// 「用户设置 → 服务连接」页：在扩展来源隔离的 iframe 里运行。
// 页面只做表单与状态呈现：请求一律经 background 转发到 /api/local-credentials，
// 会话凭证由 background 注入请求头；API Key 明文只出现在这一层的输入框与单次保存请求里，
// 不写扩展存储、不渲染进任何文本节点、不写日志。
const DEFAULT_BASE_URL = "https://api.deepseek.com";
const DEFAULT_MODEL_NAME = "deepseek-chat";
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

const statusLine = document.getElementById("status");
const providersList = document.getElementById("providers");
const retry = document.getElementById("retry");
const pairing = document.getElementById("pairing");
const pairForm = document.getElementById("pair-form");
const pairCode = document.getElementById("pair-code");
const pairFeedback = document.getElementById("pair-feedback");
const pairReload = document.getElementById("pair-reload");
const pairSubmit = document.getElementById("pair-submit");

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
  title.append(heading, indicator, meta);
  header.append(title, edit);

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

  let busy = false;
  const buttons = [save, cancel];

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
  }

  function open() {
    if (busy) return;
    feedback.textContent = "";
    if (inputs.key) inputs.key.value = "";
    if (inputs.baseUrl) inputs.baseUrl.value = state.base_url || DEFAULT_BASE_URL;
    if (inputs.model) inputs.model.value = state.model || DEFAULT_MODEL_NAME;
    form.hidden = false;
    edit.hidden = true;
    (inputs.baseUrl || inputs.key).focus();
  }

  function close() {
    if (inputs.key) inputs.key.value = "";
    form.hidden = true;
    edit.hidden = false;
    edit.focus();
  }

  edit.addEventListener("click", open);
  cancel.addEventListener("click", () => { if (!busy) close(); });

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

  section.append(header, form, feedback);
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
  pairing.hidden = false;
  pairCode.value = "";
  statusLine.textContent = reason;
  pairFeedback.textContent = reason;
  pairCode.focus();
}

function applyStatus(data, note = "") {
  const available = data?.available !== false;
  if (data?.paired === true) {
    pairing.hidden = true;
    providersList.hidden = false;
    renderProviders(data.providers);
    pairFeedback.textContent = "";
    statusLine.textContent = note || (available
      ? "已连接本机服务。模型与检索的配置由本机服务保存，这里只显示基址、模型名和是否已配置。"
      : ERROR_TEXT.credentials_unavailable);
    return;
  }
  providersList.replaceChildren();
  providersList.hidden = true;
  pairing.hidden = false;
  pairFeedback.textContent = "";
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

retry.addEventListener("click", load);
pairReload.addEventListener("click", load);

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
