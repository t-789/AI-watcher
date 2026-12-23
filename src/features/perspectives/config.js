// 多视角独立策略；时限是交互上限，不代表模型准确性或实测延迟。
export const POLICY_VERSION = "perspectives-2026-12-14-progressive";
export const LIMITS = Object.freeze({ coreMs: 90000, titleSearchMs: 5000, expertsMs: 75000, cacheMs: 86400000,
  maxRequests: 3, maxSources: 8, maxPassageChars: 3600, maxKnownFacts: 24, maxSearchSnapshots: 120,
  maxRuns: 12, maxFeedback: 1000, maxConcurrent: 2 });
export const THRESHOLDS = Object.freeze({ independent: 2, highTier: 1 });
export const DIMENSIONS = Object.freeze({ scope: "适用范围", condition: "成立条件", causality: "因果依据",
  metric: "评价指标", tradeoff: "收益与成本", stakeholder: "不同群体的处境" });
export const FEEDBACK = Object.freeze(["wrong_quote", "already_explained", "irrelevant", "unsupported", "less_role"]);
export const CONTEXT_KINDS = Object.freeze({ background: "背景与起因", timeline: "事件经过", stakeholders: "相关方与处境",
  response: "各方回应", impact: "影响与后续" });
export const AUTO = Object.freeze({ firstWatchS: 15, firstChars: 18, metadataWatchS: 20,
  minNewChars: 60, contextNewChars: 18, cooldownMs: 45000, contextRetryMs: 8000, failureBackoffMs: 120000,
  maxRounds: 6, windowMs: 86400000, maxContents: 200 });
