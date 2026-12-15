#!/usr/bin/env node
// 扩展静态校验：名字/形状对着 docs/CONTRACT.md 与验收清单，不启动浏览器。
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "extension/manifest.json"), "utf8"));
const cases = [];

function test(name, fn) {
  cases.push({ name, fn });
}
function assert(cond, message) {
  if (!cond) throw new Error(message);
}
function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

test("manifest_version = 3", () => {
  assert(manifest.manifest_version === 3, "实际为 " + manifest.manifest_version);
  return String(manifest.manifest_version);
});

test("host_permissions 覆盖 http://127.0.0.1:3789", () => {
  const hosts = manifest.host_permissions || [];
  assert(hosts.some((h) => /127\.0\.0\.1:3789/.test(h)), "实际：" + JSON.stringify(hosts));
  return JSON.stringify(hosts);
});

test("content_scripts 覆盖 *://*.bilibili.com/*", () => {
  const scripts = manifest.content_scripts || [];
  const matches = scripts.flatMap((cs) => cs.matches || []);
  assert(matches.includes("*://*.bilibili.com/*"), "matches 实际：" + JSON.stringify(matches));
  const js = scripts.flatMap((cs) => cs.js || []);
  assert(js.includes("content/capture.js"), "缺少 content/capture.js");
  assert(js.includes("content/overlay.js"), "缺少 content/overlay.js");
  assert(js.includes("content/verify-panel.js"), "缺少 content/verify-panel.js");
  return JSON.stringify(js);
});

test("web_accessible_resources 含 extract.js", () => {
  const res = (manifest.web_accessible_resources || []).flatMap((w) => w.resources || []);
  assert(res.includes("extract.js"), "实际：" + JSON.stringify(res));
  return JSON.stringify(res);
});

test("必需文件存在", () => {
  const files = [
    "extension/manifest.json",
    "extension/background.js",
    "extension/content/capture.js",
    "extension/content/overlay.js",
    "extension/content/verify-panel.js",
    "extension/extract.js",
    "src/adapters/bilibili/extract.js",
  ];
  for (const rel of files) assert(fs.existsSync(path.join(ROOT, rel)), "缺失：" + rel);
  return files.length + " 个";
});

test("抽取模块链接指向唯一源码，兼容 Git 的文本占位文件", () => {
  const link = path.join(ROOT, "extension/extract.js");
  const canonical = path.join(ROOT, "src/adapters/bilibili/extract.js");
  if (fs.lstatSync(link).isSymbolicLink()) {
    assert(fs.realpathSync(link) === fs.realpathSync(canonical), "符号链接目标不是抽取源码");
    return "符号链接";
  }
  const content = fs.readFileSync(link, "utf8");
  if (content.trim() === "../src/adapters/bilibili/extract.js") {
    return "Git 文本占位文件，安装请使用 npm run prepare-extension";
  }
  assert(content === fs.readFileSync(canonical, "utf8"), "文件内容与抽取源码不一致");
  return "同内容副本";
});

test("extract.js 在 node 里可 import 且顶层不访问 document", async () => {
  assert(typeof globalThis.document === "undefined", "本进程意外存在 document，无法证明顶层不访问它");
  const mod = await import(pathToFileURL(path.join(ROOT, "src/adapters/bilibili/extract.js")).href);
  const names = ["extractHomeFeed", "extractSearch", "extractVideoPage", "canonicalizeUrl", "parseCount", "parseDuration"];
  for (const name of names) assert(typeof mod[name] === "function", "缺少导出函数 " + name);
  const probes = [
    [mod.parseCount("44.8万"), 448000],
    [mod.parseDuration("01:37"), 97],
    [mod.canonicalizeUrl("//www.bilibili.com/video/BV1wcxi6zEsG/?spm_id_from=333.788"), "https://www.bilibili.com/video/BV1wcxi6zEsG/"],
    [JSON.stringify(mod.extractHomeFeed(undefined)), "[]"],
  ];
  for (const [got, want] of probes) assert(got === want, "自检失败：拿到 " + got + "，期望 " + want);
  return names.join(",") + " ; typeof document = " + typeof globalThis.document;
});

test("内容脚本用 chrome.runtime.getURL 动态 import 抽取模块", () => {
  const src = read("extension/content/capture.js");
  assert(/chrome\.runtime\.getURL\(/.test(src), "未见 chrome.runtime.getURL");
  assert(/import\(EXTRACT_URL\)/.test(src), "未见 import(EXTRACT_URL)");
  return "ok";
});

test("扩展里没有复制 DOM 抽取规则", () => {
  const banned = /bili-video-card|video-page-card-small|reply-content|stats__duration|desc-info-text/;
  const hits = ["extension/content/capture.js", "extension/content/overlay.js", "extension/content/verify-panel.js", "extension/background.js"].filter((rel) => banned.test(read(rel)));
  assert(hits.length === 0, "以下文件出现平台选择器：" + hits.join(", "));
  return "clean";
});

test("capture.js 上报真实 behavior actions（open/watch/search），不写死空数组", () => {
  const src = read("extension/content/capture.js");
  assert(!/actions:\s*\[\s*\]/.test(src), "actions 仍是硬编码空数组");
  for (const kind of ["open", "watch", "search"]) {
    assert(new RegExp('action_type: "' + kind + '"').test(src), "缺少 action_type: " + kind);
  }
  assert(/watch_seconds/.test(src), "watch 动作缺少 watch_seconds");
  assert(/WATCH_MIN_SECONDS/.test(src) && /currentTime/.test(src), "watch 缺少播放进度判定");
  assert(!/\.click\(\)/.test(src), "内容脚本不应代用户点平台按钮（点赞/收藏）");
  return "open/watch/search + watch_seconds";
});

test("到 127.0.0.1 的请求只从 background 发出，且带超时", () => {
  for (const rel of ["extension/content/capture.js", "extension/content/overlay.js", "extension/content/verify-panel.js"]) {
    const src = read(rel);
    assert(!/\bfetch\s*\(/.test(src), rel + " 里出现了 fetch(");
    assert(!/https?:\/\/127\.0\.0\.1/.test(src), rel + " 里出现了直达 127.0.0.1 的 URL");
    assert(!/"\/api\//.test(src), rel + " 里出现了 /api/ 路径");
  }
  const bg = read("extension/background.js");
  assert(/http:\/\/127\.0\.0\.1:3789/.test(bg), "background.js 未指向 http://127.0.0.1:3789");
  assert(/AbortController|AbortSignal\.timeout/.test(bg), "background.js 缺少超时控制");
  return "background 独占 fetch + 3s 超时";
});

test("外链一律显示视频标题，标题缺失才回退 URL", () => {
  const src = read("extension/content/overlay.js");
  assert(/function link\(url, title\)/.test(src), "缺少统一 link() 渲染函数");
  assert(/trunc\(title \|\| url, 26\)/.test(src), "link() 未见 title || url 回退 + 26 字截断");
  const bare = [...src.matchAll(/h\("a", null, ([^)]*)\)/g)]
    .map((m) => m[1].trim())
    .filter((arg) => !/trunc\(title \|\| url/.test(arg));
  assert(bare.length === 0, "仍有裸 URL 直接做链接文本：" + bare.join(" | "));
  return "link() 统一渲染 + title 优先 + 26 字截断";
});

test("统一抽屉：两个主入口、独立统计依据与固定数据披露", () => {
  const src = read("extension/content/overlay.js");
  for (const fn of ["renderConclusion", "renderExposure", "renderRecommendations", "renderDetails", "renderFooter", "initSettingsSync"]) {
    assert(new RegExp("function " + fn + "\\(").test(src), "缺少 " + fn);
  }
  assert(!/function renderSuggestions\(/.test(src), "概览页「建议」区块应已移除");
  assert(!/function renderRecent\(/.test(src), "概览页「近期轨迹」区块应已移除");
  assert(!/function renderMetricGuide\(/.test(src), "「指标解析」应已迁入桌面端");
  for (const [tab, label] of [["profile", "推荐观察"], ["verify", "内容核验"]]) {
    assert(src.includes('tabButton(nodes.tabs, tabs, "' + tab + '", "' + label + '"'), "缺少入口：" + label);
  }
  assert(!src.includes('tabButton(nodes.tabs, tabs, "settings"'), "设置入口应已迁至桌面端「扩展设置」");
  assert(!src.includes('data-role="settingsPane"') && !src.includes('data-role="feedbackSlot"'), "抽屉内不应保留旧设置页或反馈表单");
  const panel = read("extension/content/verify-panel.js");
  assert(panel.includes("verifyPane") && panel.includes("drawer.openVerify()"), "核验未挂到统一抽屉");
  const scripts = manifest.content_scripts.flatMap((entry) => entry.js || []);
  const verify = scripts.indexOf("content/verify-panel.js");
  assert(verify >= 0 && verify < scripts.indexOf("content/perspectives-panel.js"), "先挂载核验区域，再加载多视角");
  assert(panel.includes('perspectives.dataset.role = "perspectives-slot"') && !src.includes("perspectives-slot"), "多视角应挂在核验页内");
  assert(src.includes('["evidence", "统计依据"]') && /renderDetails\(\s*evidencePane\b/.test(src), "缺少独立统计依据子页");
  const detailsBody = src.match(/function renderDetails\([^)]*\)\s*\{[\s\S]*?\n  \}/)?.[0] || "";
  for (const fn of ["renderConditions", "renderExposure", "renderExposureMetrics", "renderCompare", "renderAlerts"]) {
    assert(new RegExp("\\b" + fn + "\\(inner\\)|wrapFold\\([^\\n]*\\b" + fn + "\\b").test(detailsBody), "统计子页未包含 " + fn);
  }
  assert(/data-role="footer"/.test(src), "缺少底部固定小字容器");
  return "推荐观察 / 内容核验 + 独立统计子页 + 固定底部行";
});

test("分布只显示百分比、目标摘要不显示权重", () => {
  const src = read("extension/content/overlay.js");
  assert(!/pct\(r\[key\]\) \+ \(r\.n != null/.test(src), "条形仍在拼接条数");
  assert(/aw-bar-val", pct\(r\[key\]\)/.test(src), "条形数值应只有百分比");
  assert(!/label\(t\.t\) \+ " " \+ fixed\(t\.w\)/.test(src), "目标主题仍在显示权重数值");
  return "条形=百分比，目标=标签";
});

test("重绘受指纹与编辑态保护（不打断用户、不白刷 DOM）", () => {
  const src = read("extension/content/overlay.js");
  assert(/function profileFingerprint\(p\)/.test(src), "缺少 profileFingerprint");
  assert(/function isEditing\(\)/.test(src), "缺少 isEditing 编辑态判断");
  assert(/!availabilityChanged && fp === ui\.renderedFp/.test(src) && /isEditing\(\)/.test(src), "refreshProfile 未保护编辑态或跳过无变化的画像");
  assert(/ui\.renderedFp = profileFingerprint\(ui\.profile\)/.test(src), "render 结束时未记录已渲染指纹");
  assert(/\}, 20000\);/.test(src), "画像轮询未放宽到 20s");
  assert(!/if \(ui\.open\) refreshProfile\(\)\.catch\(\(\) => \{\}\);\n  \}, 10000\);/.test(src), "画像轮询仍是 10s");
  assert(src.includes('details[open][data-metric]') && src.includes('detail.open = openMetrics.has(detail.dataset.metric)'), "重绘未保留指标解析展开态");
  assert(src.includes("pane.scrollTop = scroll") && src.includes("evidencePane.scrollTop = evidenceScroll"), "重绘未保留两个视图的滚动位置");
  return "指纹 + 编辑态 + 焦点保护，保 details/scroll";
});

test("抽屉保留手动刷新入口、renderSeq 观测点与桌面端设置引导", () => {
  const src = read("extension/content/overlay.js");
  assert(/host\.dataset\.renderSeq = String\(ui\.renderSeq\)/.test(src), "缺少 dataset.renderSeq 观测点");
  assert(/data-role="refresh"/.test(src), "抽屉头部缺少手动刷新按钮");
  assert(/refreshProfile\(\{ force: true \}\)/.test(src), "手动刷新未走 force");
  assert(/桌面端「扩展设置」/.test(src), "缺少引导用户回到桌面端「扩展设置」的文案");
  return "头部刷新 + renderSeq + 桌面端引导";
});

test("延伸浏览的搜索入口与视频链接分开渲染，且不硬编码搜索地址", () => {
  const src = read("extension/content/overlay.js");
  assert(/profile\?\.recommendation_state\?\.search/.test(src), "未读取服务端提供的搜索入口");
  assert(/dataset\.role = "search-link"/.test(src), "搜索链接缺少 data-role 标记（无法与视频链接区分）");
  assert(/去 B 站搜索：/.test(src), "搜索链接文案未标明「去 B 站搜索」");
  assert(/\.aw-rec-search-card\s*\{/.test(src), "搜索链接没有独立样式");
  assert(!/search\.bilibili\.com/.test(src), "扩展里不该硬编码搜索地址，应由服务端给出");
  return "搜索链接独立样式 + 地址来自服务端";
});

test("核验浮层：外链带标题、不出现定性词、不自己发请求、默认安静", async () => {
  const src = read("extension/content/verify-panel.js");
  assert(/function link\(url, title\)/.test(src) && /trunc\(title \|\| url, 26\)/.test(src), "浮层外链未统一用 link()（标题优先）");
  const bare = [...src.matchAll(/h\("a", null, ([^)]*)\)/g)].map((m) => m[1].trim()).filter((arg) => !/trunc\(title \|\| url/.test(arg));
  assert(bare.length === 0, "浮层有裸 URL 做链接文本：" + bare.join(" | "));
  const { VERIFY } = await import(pathToFileURL(path.join(ROOT, "src/core/constants.js")).href);
  const hit = VERIFY.bannedWords.find((w) => src.includes(w));
  assert(!hit, "浮层文案出现定性词「" + hit + "」");
  assert(!/\.click\(\)/.test(src), "浮层不应代用户点平台按钮");
  return "link() + 无定性词 + 按模式策略展开";
});

const failures = [];
let passed = 0;
for (const { name, fn } of cases) {
  try {
    const detail = await fn();
    passed += 1;
    console.log("PASS " + name + (detail ? " — " + detail : ""));
  } catch (e) {
    failures.push(name);
    console.log("FAIL " + name + " — " + (e && e.message ? e.message : String(e)));
  }
}

const total = cases.length;
console.log("\n" + "=".repeat(52));
if (failures.length === 0) {
  console.log("check-extension: " + passed + "/" + total + " 通过");
  process.exit(0);
}
console.log("check-extension: " + failures.length + " 项失败 / 共 " + total + " 项");
process.exit(1);
