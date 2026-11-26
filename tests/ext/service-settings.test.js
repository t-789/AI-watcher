import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("../../extension/service-settings.js", import.meta.url), "utf8");
const html = readFileSync(new URL("../../extension/service-settings.html", import.meta.url), "utf8");

// 设置页是经典脚本，直接跑在扩展页里。这里用一个最小 DOM 桩执行它，
// 断言可观察的行为（可见区域、文案、发出的消息），不引入任何依赖。
class FakeNode {
  constructor(tag) {
    this.tagName = String(tag).toUpperCase();
    this.children = [];
    this.listeners = new Map();
    this.dataset = {};
    this.attributes = new Map();
    this.className = "";
    this.textContent = "";
    this.hidden = false;
    this.value = "";
    this.parentNode = null;
  }
  append(...kids) { for (const kid of kids) { if (!kid) continue; kid.parentNode = this; this.children.push(kid); } }
  appendChild(kid) { this.append(kid); return kid; }
  replaceChildren(...kids) { this.children = []; this.append(...kids); }
  get id() { return this.attributes.get("id") ?? ""; }
  set id(value) { this.attributes.set("id", String(value)); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  removeAttribute(name) { this.attributes.delete(name); }
  addEventListener(type, fn) { const list = this.listeners.get(type) || []; list.push(fn); this.listeners.set(type, list); }
  focus() { context.activeElement = this; }
  remove() { this.removed = true; }
  contains(node) { return node === this || this.children.some((kid) => kid.contains(node)); }
  querySelector() { return null; }
  getBoundingClientRect() { return { height: 320 }; }
  fire(type, event = {}) { for (const fn of this.listeners.get(type) || []) fn({ preventDefault() {}, ...event }); }
}

let context = { activeElement: null };
const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setTimeout(resolve, 0)); };
const walk = (node, out = []) => { out.push(node); for (const kid of node.children) walk(kid, out); return out; };
const textOf = (node) => [node.textContent, ...node.children.map(textOf)].join("");
const findById = (root, id) => walk(root).find((node) => node.id === id);
const findSection = (root, provider) => walk(root).find((node) => node.dataset.provider === provider);

function providerState(extra = {}) {
  return { configured: false, saved: false, version: null, base_url: null, model: null, available: true, editable: true, ...extra };
}
function status(paired, providers) {
  return {
    available: true, paired, session: paired ? { expires_at: Date.now() + 60000 } : null,
    pairing: paired ? null : { required: true, expires_at: Date.now() + 600000 },
    providers: providers ?? { model: providerState(), search: providerState() },
  };
}

function setup(respond) {
  context = { activeElement: null };
  const nodes = new Map();
  for (const id of ["status", "providers", "retry", "pairing", "pair-form", "pair-code", "pair-feedback", "pair-reload", "pair-submit"]) {
    const node = new FakeNode(id === "status" || id.endsWith("-feedback") ? "p" : "div");
    node.id = id;
    nodes.set(id, node);
  }
  nodes.get("pair-submit").tagName = "BUTTON";
  const main = new FakeNode("main");
  const documentStub = {
    documentElement: { dataset: {} },
    activeElement: null,
    getElementById: (id) => nodes.get(id) || null,
    createElement: (tag) => new FakeNode(tag),
    querySelector: (selector) => (selector === "main" ? main : null),
  };
  const posted = [];
  const parentStub = { postMessage: (message, origin) => posted.push({ message, origin }) };
  const windowListeners = new Map();
  const windowStub = {
    addEventListener: (type, fn) => { const list = windowListeners.get(type) || []; list.push(fn); windowListeners.set(type, list); },
    fire: (type, event) => { for (const fn of windowListeners.get(type) || []) fn(event); },
  };
  const sent = [];
  const chromeStub = { runtime: { sendMessage: async (message) => { sent.push(structuredClone(message)); return respond(message); } } };
  class FakeResizeObserver { constructor(fn) { this.fn = fn; } observe() {} }
  new Function("chrome", "window", "document", "parent", "ResizeObserver", source)(
    chromeStub, windowStub, documentStub, parentStub, FakeResizeObserver);
  const init = async () => {
    windowStub.fire("message", {
      source: parentStub, origin: "https://www.bilibili.com",
      data: { type: "aw-service-init", token: "grant-1", size: "standard" },
    });
    await settle();
  };
  return { nodes, sent, posted, windowStub, init, main };
}

test("未配对时显示配对区并说明配对码在终端；凭据库不可用时如实说明", async () => {
  const h = setup(async () => ({ ok: true, status: 200, data: status(false) }));
  await h.init();
  assert.equal(h.nodes.get("pairing").hidden, false);
  assert.equal(h.nodes.get("providers").hidden, true);
  assert.match(h.nodes.get("status").textContent, /终端/);
  assert.equal(h.nodes.get("pair-submit").attributes.get("aria-disabled"), undefined);
  assert.equal(h.nodes.get("pair-code").value, "");

  const broken = setup(async () => ({ ok: false, status: 503, error: { code: "credentials_unavailable" } }));
  await broken.init();
  assert.match(broken.nodes.get("status").textContent, /凭据库不可用/);
  assert.equal(broken.nodes.get("retry").hidden, false);
});

test("配对成功把会话交后台持久化，只含 token/expires_at/userId，并展示模型区与博查区", async () => {
  const h = setup(async (message) => {
    if (message.type === "serviceSession") return { ok: true, status: 200, data: { paired: true } };
    if (message.body?.action === "pair") {
      assert.equal(message.body.code, "ABCDEFGH");
      return { ok: true, status: 200, data: { ...status(true), token: "sess-abc", expires_at: 4102444800000 } };
    }
    return { ok: true, status: 200, data: status(false) };
  });
  await h.init();
  assert.equal(h.sent[0].type, "serviceCredentials");
  h.nodes.get("pair-code").value = "abcd-efgh";
  h.nodes.get("pair-form").fire("submit");
  await settle();

  const persisted = h.sent.find((message) => message.type === "serviceSession");
  assert.ok(persisted, "配对成功后没有把会话交给后台");
  assert.deepEqual(persisted.session, { token: "sess-abc", expires_at: 4102444800000, userId: "local" });
  assert.deepEqual(Object.keys(persisted.session).sort(), ["expires_at", "token", "userId"]);
  assert.equal(persisted.token, "grant-1");

  assert.equal(h.nodes.get("pairing").hidden, true);
  assert.equal(h.nodes.get("providers").hidden, false);
  assert.match(h.nodes.get("status").textContent, /已连接本机服务/);
  const providers = h.nodes.get("providers");
  const model = findSection(providers, "model");
  assert.equal(findById(model, "model-base-url").value, "https://api.deepseek.com");
  assert.equal(findById(model, "model-name").value, "deepseek-chat");
  assert.equal(findById(model, "model-key").value, "");
  const search = findSection(providers, "search");
  assert.equal(findById(search, "search-key").value, "");
  assert.equal(findById(search, "model-base-url"), undefined);
  assert.match(textOf(providers), /内容分析 · 模型服务/);
  assert.match(textOf(providers), /来源检索 · 博查/);
  assert.equal(h.posted.some((entry) => entry.message.type === "aw-service-saved"), true);
});

test("保存 Key：请求体带 Key，成功后输入框清空，Key 不进 DOM 文本也不进任何会话消息", async () => {
  const configured = {
    model: providerState({ configured: true, saved: true, base_url: "https://api.deepseek.com", model: "deepseek-chat" }),
    search: providerState(),
  };
  const h = setup(async (message) => {
    if (message.body?.action === "save") {
      return {
        ok: true, status: 200,
        data: status(true, { ...configured, model: { ...configured.model, version: 2 } }),
      };
    }
    return { ok: true, status: 200, data: status(true, configured) };
  });
  await h.init();
  const model = findSection(h.nodes.get("providers"), "model");
  assert.match(textOf(model), /已配置/);
  assert.match(textOf(model), /API 基址：https:\/\/api\.deepseek\.com/);
  assert.match(textOf(model), /模型名称：deepseek-chat/);

  const edit = model.children[0].children[1];
  assert.equal(edit.textContent, "更换");
  edit.fire("click");
  const form = model.children[1];
  assert.equal(form.hidden, false);
  const keyInput = findById(model, "model-key");
  assert.equal(keyInput.value, "", "展开表单时 Key 输入框必须为空");
  keyInput.value = "sk-abc123456";

  form.fire("submit");
  await settle();
  const save = h.sent.find((message) => message.body?.action === "save");
  assert.deepEqual(save.body, {
    action: "save", provider: "model",
    base_url: "https://api.deepseek.com", model: "deepseek-chat", key: "sk-abc123456",
  });
  assert.equal(findById(model, "model-key").value, "", "保存成功后 Key 输入框必须清空");
  assert.equal(textOf(h.nodes.get("providers")).includes("sk-abc123456"), false, "Key 不能渲染进 DOM");
  assert.equal(h.sent.some((message) => message.type === "serviceSession"), false);
  assert.equal(JSON.stringify(h.sent.filter((message) => message.type !== "serviceCredentials")).includes("sk-"), false);
  assert.match(textOf(model), /已保存/);
});

test("错误码映射到可见文案；会话过期回到配对区并说明原因", async () => {
  const configured = { model: providerState({ configured: true, saved: true, base_url: "https://api.deepseek.com", model: "deepseek-chat" }), search: providerState() };
  let failure = { ok: false, status: 400, error: { code: "invalid_url" } };
  const h = setup(async (message) => {
    if (message.body?.action === "save") return failure;
    return { ok: true, status: 200, data: status(true, configured) };
  });
  await h.init();
  const model = findSection(h.nodes.get("providers"), "model");
  const openModelForm = () => model.children[0].children[1].fire("click");
  const feedback = () => textOf(model.children[2]);

  openModelForm();
  findById(model, "model-key").value = "sk-abc123456";
  model.children[1].fire("submit");
  await settle();
  assert.match(feedback(), /基址不是有效网址/);
  assert.equal(findById(model, "model-key").value, "sk-abc123456", "校验失败应保留草稿");
  assert.equal(feedback().includes("sk-abc123456"), false, "错误文案不得回显 Key");

  // 换地址但没给新 Key：客户端先拦下，不发保存请求
  findById(model, "model-key").value = "";
  findById(model, "model-base-url").value = "https://api.example.com/v1";
  const before = h.sent.length;
  model.children[1].fire("submit");
  await settle();
  assert.equal(h.sent.length, before, "缺 Key 时不应发出保存请求");
  assert.match(feedback(), /更换服务地址需要同时填写该地址的 API Key/);

  // 凭据库不可用
  failure = { ok: false, status: 503, error: { code: "credentials_unavailable" } };
  findById(model, "model-key").value = "sk-abc123456";
  findById(model, "model-base-url").value = "https://api.deepseek.com";
  model.children[1].fire("submit");
  await settle();
  assert.match(feedback(), /凭据库不可用/);

  // 会话过期：回到配对区并说明原因
  failure = { ok: false, status: 401, error: { code: "session_invalid" } };
  model.children[1].fire("submit");
  await settle();
  assert.equal(h.nodes.get("pairing").hidden, false);
  assert.equal(h.nodes.get("providers").hidden, true);
  assert.match(h.nodes.get("status").textContent, /配对会话已过期/);
});

test("页面不碰扩展存储，也不在 HTML 里预置 Key", () => {
  assert.equal(/chrome\.storage/.test(source), false, "设置页不应直接读写扩展存储");
  assert.equal(/console\./.test(source), false, "设置页不应打印任何内容（可能泄露 Key）");
  assert.equal(/sk-/.test(html), false);
  assert.match(html, /在启动本地服务的终端里查看配对码|配对码只出现在启动本地服务的终端里/);
  assert.match(html, /id="pair-code"/);
});

test("数据密钥丢失（locked）：状态写明本机密钥不可用，主按钮改为「重新录入」", async () => {
  const lockedModel = providerState({ configured: true, saved: true, locked: true, base_url: "https://api.deepseek.com", model: "deepseek-chat" });
  const lockedSearch = providerState({ configured: true, saved: true, locked: true });
  const providers = { model: lockedModel, search: lockedSearch };
  const h = setup(async (message) => {
    if (message.body?.action === "save") return { ok: false, status: 400, error: { code: "credentials_locked" } };
    return { ok: true, status: 200, data: status(true, providers) };
  });
  await h.init();
  const model = findSection(h.nodes.get("providers"), "model");
  assert.match(textOf(model), /已配置，但本机密钥不可用，请重新录入 Key/);
  const edit = model.children[0].children[1];
  assert.equal(edit.textContent, "重新录入");
  assert.equal(edit.attributes.get("aria-label"), "重新录入 " + "内容分析 · 模型服务");

  const search = findSection(h.nodes.get("providers"), "search");
  assert.match(textOf(search), /已配置，但本机密钥不可用，请重新录入 Key/);
  assert.equal(search.children[0].children[1].textContent, "重新录入");

  // 展开后仍是同一张表单：基址/模型名预填当前值，Key 为空。
  edit.fire("click");
  assert.equal(model.children[1].hidden, false);
  assert.equal(findById(model, "model-base-url").value, "https://api.deepseek.com");
  assert.equal(findById(model, "model-name").value, "deepseek-chat");
  assert.equal(findById(model, "model-key").value, "");
  assert.equal(textOf(h.nodes.get("providers")).includes("sk-"), false);

  // 后端把该错误码作为 credentials_unavailable 回传时，仍显示凭据库不可用（映射不改）。
  findById(model, "model-key").value = "sk-locked-test";
  model.children[1].fire("submit");
  await settle();
  assert.match(textOf(model.children[2]), /本机密钥不可用，请重新录入 Key/);
  assert.equal(textOf(h.nodes.get("providers")).includes("sk-locked-test"), false);
});

test("未锁定（locked:false 或缺该字段）时保持现有「已配置 / 更换」表现", async () => {
  const providers = {
    model: providerState({ configured: true, saved: true, base_url: "https://api.deepseek.com", model: "deepseek-chat" }),
    search: providerState({ configured: true, saved: true, locked: false }),
  };
  const h = setup(async () => ({ ok: true, status: 200, data: status(true, providers) }));
  await h.init();
  const container = h.nodes.get("providers");
  assert.equal(textOf(container).includes("本机密钥不可用"), false);
  const model = findSection(container, "model");
  const search = findSection(container, "search");
  assert.match(textOf(model), /已配置/);
  assert.equal(model.children[0].children[1].textContent, "更换");
  assert.equal(search.children[0].children[1].textContent, "更换");
  model.children[0].children[1].fire("click");
  assert.equal(findById(model, "model-key").value, "");
  assert.equal(findById(model, "model-key").attributes.get("id"), "model-key");
  assert.equal(textOf(container).includes("sk-"), false);
});
