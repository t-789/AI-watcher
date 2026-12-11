import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_MODEL_BASE_URL, DEFAULT_MODEL_NAME, modelConfigIdentity, normaliseModelBaseUrl } from "../../src/server/model-endpoint.js";

function accept(value) {
  const result = normaliseModelBaseUrl(value);
  assert.equal(result.ok, true, JSON.stringify(value) + " 应被接受，实际 " + JSON.stringify(result));
  return result;
}

function reject(value, reason) {
  const result = normaliseModelBaseUrl(value);
  assert.equal(result.ok, false, JSON.stringify(value) + " 应被拒绝，实际 " + JSON.stringify(result));
  assert.equal(result.reason, reason);
  return result;
}

const chatCount = (url) => url.split("/chat/completions").length - 1;

test("默认常量仍指向 DeepSeek，默认地址可直接规范化", () => {
  assert.equal(DEFAULT_MODEL_BASE_URL, "https://api.deepseek.com");
  assert.equal(DEFAULT_MODEL_NAME, "deepseek-flash");
  assert.deepEqual(normaliseModelBaseUrl(DEFAULT_MODEL_BASE_URL),
    { ok: true, base_url: "https://api.deepseek.com", chat_url: "https://api.deepseek.com/chat/completions", host: "api.deepseek.com", loopback: false });
});

test("远程地址必须是 https，后端只拼一次 /chat/completions", () => {
  const remote = accept("https://api.example.com");
  assert.deepEqual(remote, { ok: true, base_url: "https://api.example.com", chat_url: "https://api.example.com/chat/completions", host: "api.example.com", loopback: false });
  assert.equal(chatCount(remote.chat_url), 1);
  assert.equal(accept("https://api.example.com:8443").base_url, "https://api.example.com:8443");
  assert.equal(accept("https://api.example.com:8443").host, "api.example.com:8443");
});

test("保留用户填写的路径前缀（含 /v1），末尾斜杠归一", () => {
  const versioned = accept("https://api.example.com/v1");
  assert.equal(versioned.base_url, "https://api.example.com/v1");
  assert.equal(versioned.chat_url, "https://api.example.com/v1/chat/completions");
  assert.equal(accept("https://api.example.com/v1/").base_url, "https://api.example.com/v1");
  assert.equal(accept("https://api.example.com/v1//").base_url, "https://api.example.com/v1");
  assert.equal(accept("https://api.example.com/proxy/openai/v1").chat_url, "https://api.example.com/proxy/openai/v1/chat/completions");
  assert.equal(accept("https://api.example.com/").base_url, "https://api.example.com");
});

test("已经填到 /chat/completions 的不重复拼接", () => {
  const done = accept("https://api.example.com/v1/chat/completions");
  assert.equal(done.base_url, "https://api.example.com/v1");
  assert.equal(done.chat_url, "https://api.example.com/v1/chat/completions");
  assert.equal(chatCount(done.chat_url), 1);
  assert.equal(accept("https://api.example.com/v1/chat/completions/").base_url, "https://api.example.com/v1");
  assert.equal(accept("https://api.example.com/chat/completions").base_url, "https://api.example.com");
  assert.equal(chatCount(accept("https://api.example.com/chat/completions").chat_url), 1);
});

test("回环地址可显式使用 http", () => {
  for (const value of ["http://127.0.0.1:8080/v1", "http://localhost/v1", "http://LocalHost:1234", "http://[::1]:8000", "http://app.localhost/v1"]) {
    const result = accept(value);
    assert.equal(result.loopback, true, value);
    assert.equal(chatCount(result.chat_url), 1);
  }
  assert.equal(accept("http://127.0.0.1:8080").chat_url, "http://127.0.0.1:8080/chat/completions");
  assert.equal(accept("http://[::1]:8000/v1").host, "[::1]:8000");
  assert.equal(accept("http://[::1]:8000/v1").base_url, "http://[::1]:8000/v1");
});

test("非回环地址用 http 一律拒绝", () => {
  assert.equal(reject("http://api.example.com", "insecure_scheme").reason, "insecure_scheme");
  assert.equal(reject("http://192.168.1.10:8080/v1", "insecure_scheme").reason, "insecure_scheme");
  assert.equal(reject("http://127.0.0.2:8080", "insecure_scheme").reason, "insecure_scheme");
});

test("拒绝 URL 里的用户名、密码、查询串与片段", () => {
  reject("https://user@api.example.com", "embedded_credentials");
  reject("https://user:pass@api.example.com/v1", "embedded_credentials");
  reject("https://api.example.com/v1?key=abc", "query_not_allowed");
  reject("https://api.example.com/v1#fragment", "fragment_not_allowed");
});

test("非法输入给出固定枚举原因", () => {
  for (const value of [undefined, null, 42, {}, [], "", "   ", "api.example.com", "/v1", "https://"]) {
    reject(value, "invalid_url");
  }
  reject("ftp://api.example.com", "unsupported_protocol");
  reject("javascript:alert(1)", "unsupported_protocol");
  reject("file:///etc/passwd", "unsupported_protocol");
});

test("modelConfigIdentity 稳定、等价于端点归一化，且不含密钥", () => {
  const identity = modelConfigIdentity({ base_url: "https://api.example.com/v1/", model: "gpt-style" });
  assert.equal(identity, modelConfigIdentity({ base_url: "https://api.example.com/v1", model: " gpt-style " }));
  assert.equal(identity, modelConfigIdentity({ base_url: "https://api.example.com/v1/chat/completions", model: "gpt-style" }));
  assert.notEqual(identity, modelConfigIdentity({ base_url: "https://api.example.com/v2", model: "gpt-style" }));
  assert.notEqual(identity, modelConfigIdentity({ base_url: "https://api.example.com/v1", model: "other-model" }));
  assert.match(identity, /api\.example\.com\/v1/);
  assert.doesNotMatch(identity, /sk-|secret|Bearer/i);

  // 身份串只由端点与模型决定，传入密钥也不改变结果
  assert.equal(modelConfigIdentity({ key: "sk-should-not-matter" }), modelConfigIdentity({}));
  assert.equal(modelConfigIdentity(), "chat-completions|" + DEFAULT_MODEL_BASE_URL + "|" + DEFAULT_MODEL_NAME);
  assert.equal(modelConfigIdentity({ base_url: "http://127.0.0.1:8080/v1", model: "m" }), "chat-completions|http://127.0.0.1:8080/v1|m");
  assert.equal(modelConfigIdentity({ base_url: "http://api.example.com", model: "m" }), "chat-completions|http://api.example.com|m");
});
