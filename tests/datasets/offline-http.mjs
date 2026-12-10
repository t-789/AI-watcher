import { Readable } from "node:stream";

// 直接经过 HTTP 请求处理器，第三方请求用注入的依赖模拟。
export async function callHandler(handler, method, url, body, headers = {}) {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]);
  Object.assign(req, { method, url, headers: { "content-type": "application/json", ...headers } });
  const response = Promise.withResolvers();
  const res = {
    headersSent: false,
    headers: {},
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; },
    getHeader(name) { return this.headers[name.toLowerCase()]; },
    writeHead(status, values = {}) {
      this.statusCode = status;
      this.headersSent = true;
      Object.assign(this.headers, values);
    },
    end(value = "") {
      let parsed = null;
      if (value && String(this.getHeader("content-type") ?? "").includes("json")) parsed = JSON.parse(value);
      response.resolve({ status: this.statusCode, body: parsed, text: String(value), headers: this.headers });
    },
  };
  await handler(req, res);
  return response.promise;
}
