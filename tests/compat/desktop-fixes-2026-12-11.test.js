import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createAI } from "../../src/server/ai.js";

test("testConnection：已填写有效密钥但接口地址不合法时回报 bad_base_url，不再误报 not_configured", async () => {
  const badUrls = [
    "api.deepseek.com",
    "http://api.deepseek.com",
    "https://api.deepseek.com/v1?foo=bar",
  ];
  for (const baseUrl of badUrls) {
    const ai = createAI({
      resolveConfig: async () => ({
        version: 1,
        key: "sk-valid-synthetic-key",
        baseUrl,
        model: "deepseek-flash",
      }),
      fetchImpl: async () => {
        throw new Error("非法地址不应发出网络请求");
      },
      cachePath: null,
    });
    const res = await ai.testConnection();
    assert.equal(res.ok, false, baseUrl);
    assert.equal(res.reason, "bad_base_url", baseUrl);
  }

  const missingKey = createAI({
    resolveConfig: async () => ({
      version: 1,
      key: "",
      baseUrl: "https://api.deepseek.com",
      model: "deepseek-flash",
    }),
    fetchImpl: async () => {
      throw new Error("无密钥不应发出网络请求");
    },
    cachePath: null,
  });
  const missingRes = await missingKey.testConnection();
  assert.equal(missingRes.ok, false);
  assert.equal(missingRes.reason, "not_configured");
});

test("桌面端默认模型、各平台定位引导与 Linux 构建配置齐备", () => {
  const configStore = readFileSync(new URL("../../desktop/src/config-store.mjs", import.meta.url), "utf8");
  const renderer = readFileSync(new URL("../../desktop/src/renderer/app.js", import.meta.url), "utf8");
  const builderYml = readFileSync(new URL("../../desktop/electron-builder.yml", import.meta.url), "utf8");
  const desktopPkg = JSON.parse(readFileSync(new URL("../../desktop/package.json", import.meta.url), "utf8"));
  const releaseYml = readFileSync(new URL("../../.github/workflows/desktop-release.yml", import.meta.url), "utf8");

  assert.match(configStore, /const DEFAULT_MODEL_NAME = "deepseek-flash";/);
  assert.match(renderer, /model:\s*"deepseek-flash"/);
  assert.match(renderer, /syncByokDraftFromDom/);
  assert.match(renderer, /Command \(⌘\) \+ Shift \+ G/);
  assert.match(renderer, /Alt \+ D/);
  assert.match(renderer, /Ctrl \+ L/);

  assert.equal(typeof desktopPkg.scripts["build:linux"], "string");
  assert.match(builderYml, /\blinux:/);
  assert.match(builderYml, /AppImage/);
  assert.match(builderYml, /\bdeb\b/);
  assert.match(releaseYml, /ubuntu-latest/);
  assert.match(releaseYml, /\*\.AppImage/);
  assert.match(releaseYml, /\*\.deb/);
});

test("扩展抽屉在桌面端托管模式下引导回到桌面应用，独立 CLI 模式文案保留", () => {
  const overlay = readFileSync(new URL("../../extension/content/overlay.js", import.meta.url), "utf8");
  assert.match(overlay, /请回到 AI Watcher 桌面端「服务连接」配置/);
  assert.match(overlay, /managed \? "查看说明" : "去配置"/);
  assert.match(overlay, /服务连接、远程账号登录与 API Key 由 AI Watcher 桌面端统一管理/);
  assert.match(overlay, /首次连接需要一次性配对码，它只出现在启动本地服务的终端里。/);
});
