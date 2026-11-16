// 核验结论的展示文案：固定模板，由代码拼，不让模型自由发挥（docs/VERIFY-SPEC.md §8）。
// 纯函数。我们自己写的措辞不得含 VERIFY.bannedWords；来源原文与断言原句只以「」引用。
import { VERIFY } from "./constants.js";

const HEADLINE = {
  contradicted: "检索到的来源与这句说法不一致。",
  partially_off: "这句说法与来源部分一致，但有出入",
  consistent: "检索到的来源与这句说法一致。",
};

const UNDETERMINED = {
  no_sources: "没有检索到相关来源，无法判断。",
  only_low_tier: "找到的来源尚不足以作为判断依据，可展开相关链接查看。",
  no_relevant: "检索摘要没有提供足够的对应信息，暂时无法判断。",
  conflict_unclear: "有来源给出了不同的说法，但不足以下结论。",
  single_source: "已找到 1 个独立来源支持这句说法，仍需交叉验证。",
  insufficient_support: "支持这句说法的独立来源数量不足，不足以确认。",
  judge_unavailable: "未能完成来源比对，无法判断。",
};

const SEARCH_DETAIL = {
  budget_exhausted: "今日核验额度已用完，未能检索。",
  all_engines_suspended: "检索服务暂时不可用，未能检索。",
  unreachable: "检索服务暂时不可用，未能检索。",
  engines_unresponsive: "部分检索引擎暂时无响应，未能完成检索。",
  timeout: "检索超时，未能检索。",
  disabled: "未启用检索，未能核验。",
  auth_failed: "检索服务的密钥无效，未能检索。",
  quota_exhausted: "检索服务余额不足，未能检索。",
  rate_limited: "检索请求过于频繁，暂时未能检索。",
  upstream_error: "检索服务暂时出错，未能检索。",
  bad_query: "没有可用的检索词，未能检索。",
};

const DIFF_LABEL = { number: "数字不同", time: "时间不同", scope: "范围不同" };
const STANCE_LABEL = { support: "[一致]", contradict: "[不一致]", irrelevant: "[无关]" };

function headline(v) {
  if (v.verdict === "partially_off") {
    const labels = (v.diffs ?? []).map((d) => DIFF_LABEL[d]).filter(Boolean);
    return HEADLINE.partially_off + (labels.length ? "（" + labels.join("、") + "）" : "") + "。";
  }
  if (v.verdict === "undetermined") {
    if (v.reason === "search_unavailable") return SEARCH_DETAIL[v.detail] ?? SEARCH_DETAIL.unreachable;
    return UNDETERMINED[v.reason] ?? "无法判断。";
  }
  return HEADLINE[v.verdict] ?? "";
}

// ctx: { basis, coverage:{ratio} }。返回多行字符串。
export function renderVerdict(v, ctx = {}) {
  const lines = [];
  lines.push("视频中的这句话：「" + (v.claim?.text ?? "") + "」");
  lines.push(headline(v));
  for (const s of v.sources ?? []) {
    const date = s.published_at ? "｜" + s.published_at : "";
    const quote = s.quote ? "｜「" + s.quote + "」" : "";
    lines.push("· " + STANCE_LABEL[s.stance] + " " + s.site + "｜" + s.title + "（" + s.url + "）" + date + quote);
  }
  if ((v.related ?? []).length) {
    lines.push("相关链接（不作为判断依据）：");
    for (const s of v.related) lines.push("· " + s.site + "｜" + s.title + "（" + s.url + "）" + (s.published_at ? "｜" + s.published_at : ""));
  }
  if (v.stale) lines.push("来源较旧，数据可能已变化。");
  const n = (v.sources?.length ?? 0) + (v.related?.length ?? 0);
  let scope = "依据范围：仅基于检索到的 " + n + " 个来源的标题与摘要，不代表全部信息。";
  if (ctx.basis === "partial_transcript" && Number.isFinite(ctx.coverage?.ratio)) {
    scope += "（视频你只看了 " + Math.round(ctx.coverage.ratio * 100) + "%，只核验了你看过的部分。）";
  }
  lines.push(scope);
  if (v.checked_at) lines.push("检索时间：" + new Date(v.checked_at).toISOString().slice(0, 10));
  return lines.join("\n");
}

// 返回命中的第一个禁用词（没有则 null）。用于单测遍历模板与 check 脚本。
export function findBannedWord(text) {
  const t = String(text ?? "");
  return VERIFY.bannedWords.find((w) => t.includes(w)) ?? null;
}

// 所有「我们自己写的」固定措辞（不含来源/断言引用），供测试遍历
export const TEMPLATE_STRINGS = [...Object.values(HEADLINE), ...Object.values(UNDETERMINED), ...Object.values(SEARCH_DETAIL), ...Object.values(DIFF_LABEL), ...Object.values(STANCE_LABEL)];
