const list = document.getElementById("providers");
const status = document.getElementById("status");
const retry = document.getElementById("retry");
const labels = { deepseek: "内容分析 · DeepSeek", bocha: "来源检索 · 博查" };
let parentOrigin = "";
let token = "";

function notifyParent(type, data = {}) {
  if (parentOrigin) parent.postMessage({ type, ...data }, parentOrigin);
}

async function request(body) {
  try {
    return await chrome.runtime.sendMessage({ type: "serviceCredentials", token, body });
  } catch {
    return { ok: false };
  }
}

function element(tag, text) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}

function providerRow(provider, state) {
  const section = element("section");
  const header = element("header");
  const title = element("div");
  const stateText = () => state.saved ? "已保存" : state.configured ? "已配置" : "未配置";
  const indicator = element("p", stateText());
  const edit = element("button", state.saved || state.configured ? "更换" : "配置");
  edit.type = "button";
  edit.hidden = !state.editable;
  edit.setAttribute("aria-label", edit.textContent + " " + labels[provider]);
  title.append(element("h2", labels[provider]), indicator);
  header.append(title, edit);

  const form = element("form");
  form.hidden = true;
  const label = element("label", "API Key");
  label.htmlFor = provider + "-key";
  const input = element("input");
  Object.assign(input, { type: "password", id: label.htmlFor, name: "api_key", autocomplete: "off", maxLength: 512, required: true, spellcheck: false });
  const actions = element("div");
  actions.className = "actions";
  const save = element("button", "保存");
  save.dataset.primary = "";
  const cancel = element("button", "取消");
  cancel.type = "button";
  const feedback = element("p");
  feedback.setAttribute("role", "status");
  let busy = false;
  const close = () => {
    input.value = "";
    form.hidden = true;
    edit.hidden = false;
    edit.focus();
  };
  edit.addEventListener("click", () => {
    feedback.textContent = "";
    form.hidden = false;
    edit.hidden = true;
    input.focus();
  });
  cancel.addEventListener("click", () => { if (!busy) close(); });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (busy) return;
    const key = input.value.trim();
    if (!/^[!-~]{1,512}$/.test(key)) {
      feedback.textContent = "请输入有效格式的 API Key。";
      input.focus();
      return;
    }
    busy = true;
    input.readOnly = true;
    save.setAttribute("aria-disabled", "true");
    cancel.setAttribute("aria-disabled", "true");
    feedback.textContent = "正在保存…";
    const response = await request({ action: "save", provider, key });
    busy = false;
    input.readOnly = false;
    save.removeAttribute("aria-disabled");
    cancel.removeAttribute("aria-disabled");
    if (!response?.ok) {
      feedback.textContent = response?.status === 403 ? "配置窗口已失效，请收起后重新打开。"
        : "未能确认保存，请检查本地服务后重试。";
      input.focus();
      return;
    }
    state = response.data.providers[provider];
    indicator.textContent = stateText();
    edit.textContent = "更换";
    edit.setAttribute("aria-label", "更换 " + labels[provider]);
    close();
    feedback.textContent = "API Key 已保存。";
    notifyParent("aw-service-saved");
  });
  actions.append(save, cancel);
  form.append(label, input, actions);
  section.append(header, form, feedback);
  return section;
}

async function load() {
  retry.hidden = true;
  status.textContent = "正在读取服务设置…";
  const response = await request({ action: "status" });
  if (!response?.ok) {
    status.textContent = response?.status === 403 ? "配置窗口已失效，请收起后重新打开。"
      : "暂时无法读取设置，请确认本地服务已启动。";
    retry.hidden = response?.status === 403;
    return;
  }
  status.textContent = response.data.available
    ? "密钥保存在当前 Windows 用户的本机凭据设置中。"
    : "当前无法使用本机凭据存储，可继续使用服务端配置。";
  list.replaceChildren(...Object.keys(labels).map((name) => providerRow(name, response.data.providers[name])));
}

retry.addEventListener("click", load);
window.addEventListener("message", (event) => {
  if (event.source !== parent || parent === window || !/^https:\/\/(?:[^./]+\.)*bilibili\.com$/i.test(event.origin)) return;
  if (event.data?.type === "aw-service-init" && !token && typeof event.data.token === "string") {
    parentOrigin = event.origin;
    token = event.data.token;
    document.documentElement.dataset.textSize = event.data.size || "standard";
    void load();
  } else if (event.data?.type === "aw-service-size" && token && event.origin === parentOrigin) {
    document.documentElement.dataset.textSize = event.data.size || "standard";
  }
});
window.addEventListener("keydown", (event) => {
  if (event.key === "Escape") notifyParent("aw-service-close");
});
new ResizeObserver(() => {
  notifyParent("aw-service-resize", { height: Math.ceil(document.querySelector("main").getBoundingClientRect().height) });
}).observe(document.querySelector("main"));
