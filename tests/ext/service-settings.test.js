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
const buttonByText = (root, text) => walk(root).find((node) => node.tagName === "BUTTON" && node.textContent === text);
const modelSection = (h) => findSection(h.nodes.get("providers"), "model");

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
  for (const id of ["status", "providers", "retry", "pairing", "pair-form", "pair-code", "pair-feedback", "pair-reload",
    "pair-submit", "session-actions", "unpair", "unpair-feedback"]) {
    const node = new FakeNode(id === "status" || id.endsWith("-feedback") ? "p" : "div");
    node.id = id;
    node.hidden = id === "session-actions";
    nodes.set(id, node);
  }
  nodes.get("pair-submit").tagName = "BUTTON";
  nodes.get("unpair").tagName = "BUTTON";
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
  assert.equal(findById(model, "model-name").value, "deepseek-flash");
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
    model: providerState({ configured: true, saved: true, base_url: "https://api.deepseek.com", model: "deepseek-flash" }),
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
  assert.match(textOf(model), /模型名称：deepseek-flash/);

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
    base_url: "https://api.deepseek.com", model: "deepseek-flash", key: "sk-abc123456",
  });
  assert.equal(findById(model, "model-key").value, "", "保存成功后 Key 输入框必须清空");
  assert.equal(textOf(h.nodes.get("providers")).includes("sk-abc123456"), false, "Key 不能渲染进 DOM");
  assert.equal(h.sent.some((message) => message.type === "serviceSession"), false);
  assert.equal(JSON.stringify(h.sent.filter((message) => message.type !== "serviceCredentials")).includes("sk-"), false);
  assert.match(textOf(model), /已保存/);
});

test("错误码映射到可见文案；会话过期回到配对区并说明原因", async () => {
  const configured = { model: providerState({ configured: true, saved: true, base_url: "https://api.deepseek.com", model: "deepseek-flash" }), search: providerState() };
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
  const lockedModel = providerState({ configured: true, saved: true, locked: true, base_url: "https://api.deepseek.com", model: "deepseek-flash" });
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
  assert.equal(findById(model, "model-name").value, "deepseek-flash");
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
    model: providerState({ configured: true, saved: true, base_url: "https://api.deepseek.com", model: "deepseek-flash" }),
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

test("退出配对：作废会话后清本地凭证、回配对区，并说明已保存的 Key 不会删除", async () => {
  const configured = {
    model: providerState({ configured: true, saved: true, base_url: "https://api.deepseek.com", model: "deepseek-flash" }),
    search: providerState({ configured: true, saved: true }),
  };
  let unpairResponse = { ok: true, status: 200, data: status(false) };
  const h = setup(async (message) => {
    if (message.body?.action === "unpair") return unpairResponse;
    if (message.type === "serviceSession") return { ok: true, status: 200, data: { paired: false } };
    return { ok: true, status: 200, data: status(true, configured) };
  });
  await h.init();
  assert.equal(h.nodes.get("session-actions").hidden, false, "已配对时应显示退出配对入口");
  assert.match(html, /id="unpair"[^>]*>退出配对</, "按钮文案由静态 HTML 提供，复用现有 button 样式");
  assert.match(html, /id="unpair-feedback"[^>]*role="status"/, "退出配对的提示要可被读屏播报");

  h.nodes.get("unpair").fire("click");
  await settle();

  // 只作废会话：先发 unpair，成功后清本地凭证，其余凭据一概不落地。
  const unpairAt = h.sent.findIndex((message) => message.body?.action === "unpair");
  const clearAt = h.sent.findIndex((message) => message.type === "serviceSession");
  assert.ok(unpairAt >= 0, "没有发出 unpair 请求");
  assert.deepEqual(h.sent[unpairAt].body, { action: "unpair" });
  assert.ok(clearAt > unpairAt, "应先作废会话，再清本地凭证");
  assert.deepEqual(h.sent[clearAt], { type: "serviceSession", token: "grant-1", clear: true });

  assert.equal(h.nodes.get("pairing").hidden, false, "退出配对后应回到配对区");
  assert.equal(h.nodes.get("providers").hidden, true);
  assert.equal(h.nodes.get("session-actions").hidden, true);
  assert.match(h.nodes.get("status").textContent, /已退出配对；已保存的 Key 不会被删除/);
  assert.equal(h.posted.some((entry) => entry.message.type === "aw-service-saved"), false, "退出配对不是保存");

  // 服务端说会话早已失效：同样清本地凭证并回配对区，提示会话已过期。
  const fresh = setup(async (message) => {
    if (message.body?.action === "unpair") return { ok: false, status: 401, error: { code: "session_invalid" } };
    if (message.type === "serviceSession") return { ok: true, status: 200, data: { paired: false } };
    return { ok: true, status: 200, data: status(true, configured) };
  });
  await fresh.init();
  fresh.nodes.get("unpair").fire("click");
  await settle();
  assert.equal(fresh.sent.some((message) => message.type === "serviceSession" && message.clear === true), true,
    "401 时也要清掉本地的失效凭证");
  assert.equal(fresh.nodes.get("pairing").hidden, false);
  assert.equal(fresh.nodes.get("providers").hidden, true);
  assert.equal(fresh.nodes.get("session-actions").hidden, true);
  assert.match(fresh.nodes.get("status").textContent, /配对会话已过期/);
});

test("测试连接：未配置时不显示；点击只测已保存配置，过程中禁用其它提交，成功给出型号与耗时", async () => {
  const configured = {
    model: providerState({ configured: true, saved: true, base_url: "https://api.deepseek.com", model: "deepseek-flash" }),
    search: providerState(),
  };
  let during = null;
  let h;
  h = setup(async (message) => {
    if (message.body?.action === "test") {
      const model = modelSection(h);
      during = {
        feedback: textOf(model.children[2]),
        save: buttonByText(model, "保存").attributes.get("aria-disabled"),
        cancel: buttonByText(model, "取消").attributes.get("aria-disabled"),
        test: findById(model, "model-test").attributes.get("aria-disabled"),
        edit: model.children[0].children[1].attributes.get("aria-disabled"),
      };
      return { ok: true, status: 200, data: { ok: true, model: "deepseek-flash", endpoint: "https://api.deepseek.com/chat/completions", latency_ms: 123 } };
    }
    return { ok: true, status: 200, data: status(true, configured) };
  });
  await h.init();

  const model = modelSection(h);
  const test = findById(model, "model-test");
  assert.equal(test.textContent, "测试连接");
  assert.match(test.title, /先保存模型配置/);
  assert.equal(test.hidden, false, "已配置后应显示测试连接");

  // 展开表单时隐藏测试入口：它测的是已保存的配置，不是草稿。
  model.children[0].children[1].fire("click");
  assert.equal(findById(model, "model-test").hidden, true);
  findById(model, "model-key").value = "sk-draft-should-not-leak";
  buttonByText(model, "取消").fire("click");
  assert.equal(findById(model, "model-test").hidden, false);
  assert.equal(findById(model, "model-key").value, "");

  findById(model, "model-test").fire("click");
  await settle();

  const sent = h.sent.find((message) => message.body?.action === "test");
  assert.ok(sent, "没有发出测试请求");
  assert.deepEqual(sent.body, { action: "test" }, "测试只发 action，不带表单里的基址/模型名/Key");
  assert.ok(during, "没有观察到测试中的状态");
  assert.equal(during.feedback, "正在测试连接…");
  assert.equal(during.save, "true", "测试中应禁用保存");
  assert.equal(during.cancel, "true", "测试中应禁用取消");
  assert.equal(during.test, "true", "测试中应禁用测试按钮");
  assert.equal(during.edit, "true", "测试中应禁用更换入口");

  assert.equal(findById(model, "model-test").attributes.get("aria-disabled"), undefined, "测试结束后应恢复按钮");
  assert.equal(buttonByText(model, "保存").attributes.get("aria-disabled"), undefined);
  assert.equal(textOf(model.children[2]), "连接正常（deepseek-flash，123 ms）");
  assert.equal(textOf(h.nodes.get("providers")).includes("sk-draft-should-not-leak"), false, "Key 不能出现在 DOM");
  assert.equal(textOf(h.nodes.get("providers")).includes("sk-abc"), false);

  // 未配置的服务不显示测试入口。
  const fresh = setup(async () => ({ ok: true, status: 200, data: status(true, { model: providerState(), search: providerState() }) }));
  await fresh.init();
  const blank = modelSection(fresh);
  assert.equal(findById(blank, "model-test").hidden, true, "未配置时不应显示测试连接");
  assert.match(findById(blank, "model-test").title, /先保存模型配置/);
});

test("测试连接失败：按 reason 给文案，冷却给 429 文案，会话失效回配对区", async () => {
  const configured = {
    model: providerState({ configured: true, saved: true, base_url: "https://api.deepseek.com", model: "deepseek-flash" }),
    search: providerState(),
  };
  const cases = [
    [{ ok: true, status: 200, data: { ok: false, reason: "auth_failed", model: "deepseek-flash", endpoint: "https://api.deepseek.com/chat/completions", latency_ms: 42, status: 401 } },
      /服务端拒绝了这把 Key（401\/403），请检查 Key/],
    [{ ok: true, status: 200, data: { ok: false, reason: "timeout", model: "deepseek-flash", endpoint: "https://api.deepseek.com/chat/completions" } },
      /请求超时，请检查网络或服务地址/],
    [{ ok: false, status: 429, error: { code: "too_many_tests" } }, /刚测试过，请几秒后再试/],
    [{ ok: true, status: 200, data: { ok: false, reason: "unexpected_output", model: "x", endpoint: "https://api.deepseek.com" } },
      /模型没有按约定返回 OK/],
  ];
  for (const [response, expected] of cases) {
    const h = setup(async (message) => (message.body?.action === "test" ? response
      : { ok: true, status: 200, data: status(true, configured) }));
    await h.init();
    const model = modelSection(h);
    findById(model, "model-test").fire("click");
    await settle();
    const feedback = textOf(model.children[2]);
    assert.match(feedback, expected);
    assert.equal(findById(model, "model-test").attributes.get("aria-disabled"), undefined, "失败后按钮应恢复可点");
    assert.equal(h.nodes.get("pairing").hidden, true, "普通失败不回配对区");
  }

  const expired = setup(async (message) => (message.body?.action === "test"
    ? { ok: false, status: 401, error: { code: "session_invalid" } }
    : { ok: true, status: 200, data: status(true, configured) }));
  await expired.init();
  findById(modelSection(expired), "model-test").fire("click");
  await settle();
  assert.equal(expired.nodes.get("pairing").hidden, false, "会话失效应回到配对区");
  assert.equal(expired.nodes.get("providers").hidden, true);
  assert.match(expired.nodes.get("status").textContent, /配对会话已过期/);
});

test("删除入口：两个服务区在「已配置」时各有一个「删除」，未配置时不出现，确认区默认收起", async () => {
  const configured = {
    model: providerState({ configured: true, saved: true, base_url: "https://api.deepseek.com", model: "deepseek-flash" }),
    search: providerState({ configured: true, saved: true }),
  };
  const h = setup(async () => ({ ok: true, status: 200, data: status(true, configured) }));
  await h.init();
  const model = findSection(h.nodes.get("providers"), "model");
  const search = findSection(h.nodes.get("providers"), "search");
  const del = buttonByText(model, "删除");
  assert.ok(del, "模型区没有删除入口");
  assert.ok(buttonByText(search, "删除"), "博查区没有删除入口");
  assert.equal(del.hidden, false);

  // 位置在「更换」右侧，主操作仍是区块内的第一个按钮；样式沿用现有 button，不引入危险色。
  assert.equal(model.children[0].children[1].textContent, "更换");
  assert.equal(model.children[0].children[2], del);
  assert.equal(del.className, "");
  assert.equal(del.attributes.get("style"), undefined);
  assert.equal(textOf(del), "删除");

  // 二次确认默认收起；删除/确认/取消都在文档里，展开即可 Tab 到。
  const confirm = findById(model, "model-confirm");
  assert.equal(confirm.hidden, true);
  assert.equal(del.attributes.get("aria-expanded"), "false");
  assert.equal(del.attributes.get("aria-controls"), "model-confirm");
  assert.equal(buttonByText(confirm, "确认删除").textContent, "确认删除");
  assert.equal(buttonByText(confirm, "取消").textContent, "取消");
  assert.equal(buttonByText(model, "删除").children.length, 0, "删除是纯文字按钮，不带图标或 Key");

  const blank = setup(async () => ({ ok: true, status: 200, data: status(true, { model: providerState(), search: providerState() }) }));
  await blank.init();
  const blankContainer = blank.nodes.get("providers");
  assert.equal(buttonByText(findSection(blankContainer, "model"), "删除").hidden, true, "未配置时不该出现删除");
  assert.equal(buttonByText(findSection(blankContainer, "search"), "删除").hidden, true);
  assert.equal(findById(findSection(blankContainer, "model"), "model-confirm").hidden, true, "确认区只在点删除后展开");
});

test("点「删除」展开行内二次确认：文案按服务区分，取消后收起、焦点回到删除按钮、不发请求", async () => {
  const configured = {
    model: providerState({ configured: true, saved: true, base_url: "https://api.deepseek.com", model: "deepseek-flash" }),
    search: providerState({ configured: true, saved: true, locked: true }),
  };
  const h = setup(async () => ({ ok: true, status: 200, data: status(true, configured) }));
  await h.init();
  const model = findSection(h.nodes.get("providers"), "model");
  const search = findSection(h.nodes.get("providers"), "search");

  const del = buttonByText(model, "删除");
  del.fire("click");
  const confirm = findById(model, "model-confirm");
  assert.equal(confirm.hidden, false, "点删除应展开行内确认区");
  assert.equal(del.attributes.get("aria-expanded"), "true");
  assert.equal(confirm.attributes.get("role"), "group");
  assert.equal(textOf(confirm),
    "删除后需要重新录入；标注与叙述会退回关键词分析，核验多半只能给出「待补证」。" + "确认删除" + "取消");
  assert.equal(model.children[1].hidden, true, "删除不是填表：不展开表单");
  assert.equal(context.activeElement, buttonByText(confirm, "确认删除"), "展开后焦点先落在确认按钮");

  const before = h.sent.length;
  buttonByText(confirm, "取消").fire("click");
  assert.equal(findById(model, "model-confirm").hidden, true, "取消后收起确认区");
  assert.equal(del.attributes.get("aria-expanded"), "false");
  assert.equal(context.activeElement, buttonByText(model, "删除"), "取消后焦点回到删除按钮");
  assert.equal(h.sent.length, before, "取消不应发出任何请求");
  assert.equal(textOf(model.children[2]), "", "取消后不留提示");
  assert.match(textOf(model), /已配置/, "取消后原配置仍在");

  // 博查区文案不同；本机密钥不可用时仍能删除（坏状态的出口）。
  const searchDel = buttonByText(search, "删除");
  assert.equal(searchDel.hidden, false, "本机密钥不可用时也要能删除");
  searchDel.fire("click");
  assert.equal(textOf(findById(search, "search-confirm")),
    "删除后需要重新录入；内容核验将无法检索来源，只能给出「待补证」。" + "确认删除" + "取消");
  assert.equal(findById(model, "model-confirm").hidden, true, "两个区各自独立，不串开确认");
});

test("确认删除：只发 {action:\"clear\", provider}，用返回的 status 重新渲染，另一项服务不受影响", async () => {
  const configured = {
    model: providerState({ configured: true, saved: true, base_url: "https://api.deepseek.com", model: "deepseek-flash" }),
    search: providerState({ configured: true, saved: true }),
  };
  const afterClear = { model: providerState(), search: configured.search };
  let during = null;
  let h;
  h = setup(async (message) => {
    if (message.body?.action === "clear") {
      const section = modelSection(h);
      during = {
        feedback: textOf(section.children[2]),
        delete: buttonByText(section, "删除").attributes.get("aria-disabled"),
        confirm: buttonByText(findById(section, "model-confirm"), "确认删除").attributes.get("aria-disabled"),
        cancel: buttonByText(findById(section, "model-confirm"), "取消").attributes.get("aria-disabled"),
        edit: section.children[0].children[1].attributes.get("aria-disabled"),
        save: buttonByText(section, "保存").attributes.get("aria-disabled"),
      };
      return { ok: true, status: 200, data: status(true, afterClear) };
    }
    return { ok: true, status: 200, data: status(true, configured) };
  });
  await h.init();
  const model = modelSection(h);
  const search = findSection(h.nodes.get("providers"), "search");
  buttonByText(model, "删除").fire("click");
  buttonByText(findById(model, "model-confirm"), "取消");
  buttonByText(model, "删除").fire("click");
  buttonByText(findById(model, "model-confirm"), "确认删除").fire("click");
  await settle();

  const clear = h.sent.find((message) => message.body?.action === "clear");
  assert.ok(clear, "没有发出删除请求");
  assert.equal(clear.type, "serviceCredentials");
  assert.equal(clear.token, "grant-1");
  assert.deepEqual(clear.body, { action: "clear", provider: "model" }, "删除只带动作与服务名");
  assert.equal("key" in clear.body, false);

  assert.ok(during, "没有观察到删除中的状态");
  assert.equal(during.feedback, "正在删除…");
  assert.equal(during.delete, "true", "删除中应禁用删除入口");
  assert.equal(during.confirm, "true", "删除中应禁用确认");
  assert.equal(during.cancel, "true", "删除中应禁用取消");
  assert.equal(during.edit, "true", "删除中应禁用更换");
  assert.equal(during.save, "true", "删除中应禁用保存");

  // 用返回的 status 重新渲染：该区变未配置，基址与模型名不再显示。
  assert.match(textOf(model), /未配置/);
  const meta = model.children[0].children[0].children[2];
  assert.equal(textOf(meta), "", "删除后状态行不再显示基址与模型名");
  assert.equal(model.children[0].children[1].textContent, "配置");
  assert.equal(buttonByText(model, "删除").hidden, true, "删除后入口收起");
  assert.equal(findById(model, "model-confirm").hidden, true);
  assert.equal(context.activeElement, model.children[0].children[1], "确认后焦点落到「配置」按钮");
  assert.equal(textOf(model.children[2]), "已删除该服务的 Key。");
  assert.equal(buttonByText(model, "保存").attributes.get("aria-disabled"), undefined, "删除结束后应恢复按钮");

  // 另一项服务保持原样。
  assert.match(textOf(search), /已配置/);
  assert.equal(buttonByText(search, "删除").hidden, false);
  assert.equal(h.sent.some((message) => message.body?.provider === "search"), false, "不应动另一项服务");
  assert.equal(h.nodes.get("pairing").hidden, true, "删除成功不回配对区");

  // 任何 Key 都不进 DOM。
  assert.equal(/sk-/.test(textOf(h.nodes.get("providers"))), false);
  assert.equal(h.posted.some((entry) => entry.message.type === "aw-service-saved"), true, "配置变更要通知抽屉刷新");
});

test("删除遇 503：提示稍后重试，原配置显示保持不变", async () => {
  const configured = {
    model: providerState({ configured: true, saved: true, base_url: "https://api.deepseek.com", model: "deepseek-flash" }),
    search: providerState(),
  };
  const h = setup(async (message) => (message.body?.action === "clear"
    ? { ok: false, status: 503, error: { code: "credentials_unavailable" } }
    : { ok: true, status: 200, data: status(true, configured) }));
  await h.init();
  const model = modelSection(h);
  buttonByText(model, "删除").fire("click");
  buttonByText(findById(model, "model-confirm"), "确认删除").fire("click");
  await settle();

  assert.match(textOf(model.children[2]), /本机凭据库暂时不可用，未能删除。稍后点「删除」重试/);
  assert.match(textOf(model), /已配置/);
  assert.match(textOf(model), /API 基址：https:\/\/api\.deepseek\.com/, "503 时基址保持不变");
  assert.match(textOf(model), /模型名称：deepseek-flash/);
  assert.equal(model.children[0].children[1].textContent, "更换");
  assert.equal(buttonByText(model, "删除").hidden, false, "删除失败后入口仍在");
  assert.equal(h.nodes.get("pairing").hidden, true);
  assert.equal(h.sent.filter((message) => message.body?.action === "status").length, 1, "503 不重新读取状态");
});

test("删除遇 401：清本地会话并回到配对区", async () => {
  const configured = {
    model: providerState({ configured: true, saved: true, base_url: "https://api.deepseek.com", model: "deepseek-flash" }),
    search: providerState({ configured: true, saved: true }),
  };
  const h = setup(async (message) => {
    if (message.body?.action === "clear") return { ok: false, status: 401, error: { code: "session_invalid" } };
    if (message.type === "serviceSession") return { ok: true, status: 200, data: { paired: false } };
    return { ok: true, status: 200, data: status(true, configured) };
  });
  await h.init();
  const model = modelSection(h);
  buttonByText(model, "删除").fire("click");
  buttonByText(findById(model, "model-confirm"), "确认删除").fire("click");
  await settle();

  const cleared = h.sent.find((message) => message.type === "serviceSession");
  assert.ok(cleared, "401 后要清掉本地失效凭证");
  assert.deepEqual(cleared, { type: "serviceSession", token: "grant-1", clear: true });
  const clearAt = h.sent.findIndex((message) => message.body?.action === "clear");
  const sessionAt = h.sent.findIndex((message) => message.type === "serviceSession");
  assert.ok(sessionAt > clearAt, "先删配置失败拿到 401，再清本地会话");
  assert.equal(h.nodes.get("pairing").hidden, false, "会话失效应回到配对区");
  assert.equal(h.nodes.get("providers").hidden, true);
  assert.equal(h.nodes.get("session-actions").hidden, true);
  assert.match(h.nodes.get("status").textContent, /配对会话已过期/);
});
