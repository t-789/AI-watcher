// 只收录诊断需要的有限字段，禁止透传页面、请求、环境变量或异常对象。
export function captureSummary(raw = {}) {
  const out = {};
  for (const key of ["watched_s", "duration_s", "chars", "segments", "pending_segments", "send_failures"]) {
    if (Number.isFinite(raw[key]) && raw[key] >= 0) out[key] = Math.min(raw[key], 1e7);
  }
  out.capture_version = raw.capture_version === "2026-11-16.1" ? raw.capture_version : null;
  out.subtitle_seen = raw.subtitle_seen === true;
  out.visibility = raw.visibility === "hidden" ? "hidden" : "visible";
  out.last_error = ["ingest_failed", "worker_unavailable"].includes(raw.last_error) ? raw.last_error : null;
  return out;
}

export function diagnosticReport({ items = [], visits = [], records = [] } = {}) {
  const names = new Map(items.map((i) => [i.content_id, i.title]));
  const clean = (s) => String(s ?? "").replace(/[\n\r|<>`]/g, " ").slice(0, 200);
  const rounds = records.filter((r) => r.kind === "verify_round");
  const links = records.filter((r) => r.kind === "source_link");
  const issues = records.filter((r) => r.kind === "issue");
  const lines = ["# AI Watcher 日常测试报告", "", "本地记录摘要；未点击问题不代表没有问题，自动结果不代表准确率已验证。", "",
    `访问记录 ${visits.length} 条；保留核验轮次 ${rounds.length} 条；问题标记 ${issues.length} 条。`, "",
    "## 看过的视频", "", "| 视频 | 前台播放媒体秒（去重） | 播放器时长 |", "| --- | ---: | ---: |"];
  for (const v of visits) lines.push(`| ${clean(names.get(v.content_id) || v.content_id)} | ${Math.round(v.watched_s ?? 0)} | ${v.duration_s ?? "未知"} |`);
  lines.push("", "## 核验轮次", "", "| 视频 | 触发 / 状态 | 字幕范围 / 接收字数 | 耗时 / 错误 |", "| --- | --- | --- | --- |");
  for (const r of rounds) lines.push(`| ${clean(names.get(r.content_id) || r.content_id)} | ${clean(r.trigger)} / ${clean(r.status)} | ${clean(r.input_range?.join("–") || "仅元信息")} / ${r.received_chars ?? 0} | ${r.elapsed_ms ?? "未结束"} ms / ${clean(r.errors?.join(","))} |`);
  lines.push("", "## 问题标记", "");
  for (const r of issues) {
    lines.push(`- ${new Date(r.at).toISOString()} · ${clean(r.category)} · ${clean(names.get(r.content_id) || r.title || r.url)}`);
    lines.push(`  ${clean(r.note || "未填写补充说明")}；界面状态 ${clean(r.phase)}；问题编号 ${clean(r.id)}`);
    lines.push(`  采集：${JSON.stringify(r.capture ?? {})}；最近轮次：${clean(r.round_id || "无")}`);
  }
  if (links.length) {
    lines.push("", "## 来源链接检查（HEAD）", "", "检查状态只反映当时服务器响应，不代表正文已读取或浏览器一定可打开。", "");
    for (const r of links) lines.push(`- ${clean(r.source_url)} · ${clean(r.result?.state)} · HTTP ${r.result?.http_status ?? "未知"}`);
  }
  lines.push("", "完整输入范围、来源和上下文见同次 JSONL 导出的 debug / verification / transcript 行。导出含私人浏览内容，请自行决定分享范围。", "");
  return lines.join("\n");
}
