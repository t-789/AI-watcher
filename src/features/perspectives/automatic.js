// 自动门控为纯函数；读取状态、持久化和启动任务由 service 负责。
import { AUTO } from "./config.js";
export function automaticDecision({ previous = {}, observation, inputHash, watchedS = 0, foreground = false,
  latest, busy = false, searchReady = true, now, policy = AUTO }) {
  const attempts = (previous.attempts || []).filter((t) => Number.isFinite(t) && t <= now && now - t < policy.windowMs);
  const result = { state: "waiting_material", scheduled: false, remaining: Math.max(0, policy.maxRounds - attempts.length),
    watched_s: Math.floor(watchedS), chars: observation.chars, next_at: null };
  if (!foreground) return { ...result, state: "background" };
  if (busy) return { ...result, state: "running" };
  if (watchedS < policy.firstWatchS) return { ...result, state: "waiting_playback" };
  if (observation.chars < policy.firstChars && !(observation.hasTitle && watchedS >= policy.metadataWatchS)) return result;
  if (!result.remaining) return { ...result, state: "daily_limit" };
  if (["cancelled", "interrupted"].includes(latest?.status) && latest.core_status !== "done") {
    const next = (attempts.at(-1) ?? 0) + policy.contextRetryMs;
    return now < next ? { ...result, state: "cooldown", next_at: next } : { ...result, state: "ready" };
  }
  const known = new Set(previous.keys || []);
  const novel = observation.keys.filter((s) => !known.has(s.key)).reduce((sum, s) => sum + s.chars, 0);
  const unconfigured = latest?.reason_codes?.some((code) => code === "search_disabled" || code === "no_api_key");
  if (unconfigured && searchReady) return { ...result, state: "ready" };
  const failed = !unconfigured && (["degraded", "running"].includes(latest?.core_status) || ["cancelled", "interrupted"].includes(latest?.status));
  const contextMissing = ["needs_context", "not_applicable"].includes(latest?.eligibility)
    || latest?.event?.input_basis === "metadata_only";
  const retryFailure = failed && attempts.length && now - attempts.at(-1) >= policy.failureBackoffMs;
  const minNew = contextMissing ? policy.contextNewChars : policy.minNewChars;
  if (!retryFailure && attempts.length && (previous.input_hash === inputHash || novel < minNew && previous.title_hash === observation.titleHash)) {
    return { ...result, state: "waiting_new_material" };
  }
  const delay = failed ? policy.failureBackoffMs : contextMissing ? policy.contextRetryMs : policy.cooldownMs;
  const next = attempts.length ? attempts.at(-1) + delay : 0;
  if (now < next) return { ...result, state: "cooldown", next_at: next };
  return { ...result, state: "ready" };
}
const QUESTIONS = {
  research_methods: ["哪些信息已有直接证据，哪些还只是说法？", "不同来源是否独立，能否互相印证？"],
  engineering: ["实际使用条件与技术限制是什么？", "有哪些失效情境和替代方案？"],
  economics: ["收益和成本分别由谁承担？", "短期与长期的效果是否不同？"],
  law_policy: ["适用哪个地区和时点的规则？", "目前处于回应、调查还是裁决阶段？"],
  society_stakeholders: ["哪些人直接受影响，他们是否已经发声？", "不同群体承担的风险有何差异？"],
  ethics: ["效率、公平、隐私和安全如何取舍？", "评价采用了什么标准，谁承担代价？"],
  media_literacy: ["这段内容来自谁，属于报道还是转述？", "哪些背景或后续仍未交代？"],
  public_health: ["证据针对哪些人群和健康结果？", "群体研究能否支持这里的具体建议？"],
};
export const readingQuestions = (roleId) => QUESTIONS[roleId] || QUESTIONS.research_methods;
export function headlineTopics(title) {
  const headline = title.replace(/^(?:【[\d年月日时:\s上午下午晚间.-]+】|\[[\d年月日时:\s上午下午晚间.-]+\])\s*/, "");
  return [...new Set(headline.split(/[；;｜|\n]/).map((part) => part.trim())
    .filter((part) => (part.match(/\p{L}/gu)?.length || 0) >= 4 && part.length >= 6))].slice(0, 6);
}
export function buildFallback(input, roleId, watchedS = 0, eventOptions = []) {
  const recent = input.passages.at(-1);
  return { title: input.title || "正在接收当前视频信息", excerpt: recent?.text.slice(-180) || "",
    topics: headlineTopics(input.title).slice(0, 3), event_options: eventOptions,
    excerpt_at: recent?.t_ms ?? null, chars: input.passages.reduce((n, p) => n + p.text.length, 0),
    watched_s: Math.floor(watchedS), questions: readingQuestions(roleId),
    basis: "video_material", note: "以下仅是视频线索与阅读提示，尚不是已核实的事件信息或专业评价。" };
}
