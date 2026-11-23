import { hasAssessment } from "../core/verify.js";

// 只收录诊断需要的有限字段，禁止透传页面、请求、环境变量或异常对象。
export function captureSummary(raw = {}) {
  const out = {};
  for (const key of ["watched_s", "duration_s", "chars", "segments", "pending_segments", "send_failures"]) {
    if (Number.isFinite(raw[key]) && raw[key] >= 0) out[key] = Math.min(raw[key], 1e7);
  }
  out.capture_version = ["2026-11-16.1", "2026-11-18.1"].includes(raw.capture_version) ? raw.capture_version : null;
  out.subtitle_seen = raw.subtitle_seen === true;
  out.visibility = raw.visibility === "hidden" ? "hidden" : "visible";
  out.last_error = ["ingest_failed", "worker_unavailable"].includes(raw.last_error) ? raw.last_error : null;
  return out;
}

export function diagnosticReport({ items = [], visits = [], records = [], verifications = [] } = {}) {
  const names = new Map(items.map((i) => [i.content_id, i.title]));
  const clean = (s) => String(s ?? "").replace(/[\n\r|<>`]/g, " ").slice(0, 200);
  const rounds = records.filter((r) => r.kind === "verify_round");
  const links = records.filter((r) => r.kind === "source_link");
  const issues = records.filter((r) => r.kind === "issue");
  const lines = ["# AI Watcher 日常测试报告", "", "本地记录摘要；未点击问题不代表没有问题，自动结果不代表准确率已验证。", "",
    `访问记录 ${visits.length} 条；保留核验轮次 ${rounds.length} 条；问题标记 ${issues.length} 条。`, "",
    "## 看过的视频", "", "| 视频 | 前台播放媒体秒（去重） | 播放器时长 |", "| --- | ---: | ---: |"];
  for (const v of visits) lines.push(`| ${clean(names.get(v.content_id) || v.content_id)} | ${Math.round(v.watched_s ?? 0)} | ${v.duration_s ?? "未知"} |`);
  lines.push("", "## 核验轮次", "", "| 视频 | 触发 / 状态 | 策略 | 字幕范围 / 接收字数 | 耗时 / 错误 |", "| --- | --- | --- | --- | --- |");
  for (const r of rounds) lines.push(`| ${clean(names.get(r.content_id) || r.content_id)} | ${clean(r.trigger)} / ${clean(r.status)} | ${clean(r.strategy ?? "legacy")} | ${clean(r.input_range?.join("–") || "仅元信息")} / ${r.received_chars ?? 0} | ${r.elapsed_ms ?? "未结束"} ms / ${clean(r.errors?.join(","))} |`);
  // 检索计划与缺口：只在 agent 轮次里出现；这是诊断用的结构化记录，不是结论
  const planned = rounds.filter((r) => r.strategy === "agent");
  if (planned.length) {
    lines.push("", "## 检索计划与缺口（agent 策略）", "", "| 视频 | 外部请求 | 预算 | 缺口 / 停止原因 |", "| --- | --- | --- | --- |");
    for (const r of planned) {
      const gaps = (r.gaps ?? []).map((g) => `#${g.claim} ${clean(g.gap ?? "已定")}/${clean(g.stop_reason ?? "完成")}`).join("；");
      const limit = r.plan_limits ? `上限 ${r.plan_limits.maxExternalRequestsPerRound} 次 / ${Math.round((r.plan_limits.roundDeadlineMs ?? 0) / 1000)} 秒` : "未记录";
      lines.push(`| ${clean(names.get(r.content_id) || r.content_id)} | ${r.requests?.external ?? 0}（缓存 ${r.requests?.cached ?? 0}） | ${clean(limit)} | ${clean(gaps || "无")} |`);
    }
    const waiting = planned.flatMap((r) => r.deferred ?? []);
    if (waiting.length) {
      lines.push("", "待解析（指代/缺条件，本轮不猜也不检索）：", "");
      for (const d of waiting.slice(-10)) lines.push(`- ${clean(d.quote)} · ${clean(d.reason)} · ${clean(d.missing || "缺什么未记录")}`);
    }
  }
  // 用户点过「判错了」的结论：这是最直接的误报线索，单独列出来（结论本身不改写）
  const disputed = (Array.isArray(verifications) ? verifications : []).filter((v) => v?.user_disputed === true);
  if (disputed.length) {
    lines.push("", "## 用户标记「判错了」(" + disputed.length + " 条)", "", "只统计用户主动标记的；未标记不代表没有误报。", "");
    for (const v of disputed) lines.push(`- ${clean(names.get(v.content_id) || v.content_id)} · ${clean(v.claim?.text)} · ${clean(hasAssessment(v) ? v.assessment : v.verdict)}`);
  }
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
