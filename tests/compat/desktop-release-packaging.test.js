import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("跨平台打包回归：.gitattributes 固定 JSONL 为 LF，Linux deb 具备 homepage/author，Windows 构建与冒烟无已知阻断项", () => {
  const gitattributes = readFileSync(new URL("../../.gitattributes", import.meta.url), "utf8");
  assert.match(gitattributes, /^\*\.jsonl\s+text\s+eol=lf$/m);

  const desktopPkg = JSON.parse(readFileSync(new URL("../../desktop/package.json", import.meta.url), "utf8"));
  assert.equal(typeof desktopPkg.homepage, "string");
  assert.match(desktopPkg.homepage, /^https?:\/\//);
  assert.ok(desktopPkg.author, "desktop/package.json 应配置 author");
  const authorEmail = typeof desktopPkg.author === "object" ? desktopPkg.author.email : "";
  assert.ok(
    typeof desktopPkg.author === "string" || (typeof desktopPkg.author.name === "string" && typeof authorEmail === "string"),
    "desktop/package.json 的 author 格式应有效",
  );

  const winAudioCpp = readFileSync(new URL("../../desktop/native/windows/audio-tap.cpp", import.meta.url), "utf8");
  assert.doesNotMatch(winAudioCpp, /\bCTRL_SIGTERM_EVENT\b/);
  assert.match(winAudioCpp, /#include <cstdlib>/);

  const buildNative = readFileSync(new URL("../../desktop/scripts/build-native-audio.mjs", import.meta.url), "utf8");
  assert.match(buildNative, /"\/utf-8"/);

  const smokeScript = readFileSync(new URL("../../desktop/scripts/smoke-packaged.mjs", import.meta.url), "utf8");
  assert.match(smokeScript, /process\.platform === "win32"/);
});
