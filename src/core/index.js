export { PORT, PROFILE_ID, SCHEMA_VERSION, THRESHOLDS, TOPICS, TOPIC_LABELS, VERIFY_MODES, VERIFY_PROFILES, WINDOW_DAYS } from "./constants.js";
export { applyRelaxIntent, buildSnapshot, parseGoalText } from "./analyze.js";
export { distance, entropy, repeatRate } from "./metrics.js";
export { topK } from "./heap.js";
export { RingWindow } from "./ring.js";
// 契约 §10.2：确定性推荐排序（AI 只写 why）
export { rankRecommendations, RECO_WEIGHTS } from "./recommend.js";
// 字幕 / 观看覆盖与核验门控（契约 §11）
export { coverageRatio, gaps, mergeIntervals, watchedSeconds } from "./coverage.js";
export { gateVerification } from "./verify.js";
export { describeDwell } from "./dwell.js";
// 核验：来源分级/去重、档位聚合、固定文案（docs/VERIFY-SPEC.md）
export { aggregateVerdict, pickPopup } from "./verify.js";
export { selectForJudgement, tierFor, tierOfHost, similarity, hostOf } from "./sources.js";
export { renderVerdict, renderGuardianSummary, findBannedWord } from "./verify-text.js";
export { buildVerificationHighlight, deriveDeterministicMismatch, locateSpanInText, sanitizeMismatch } from "./verify-diff.js";
export { recordAdaptiveEvent, suggestVerifyMode } from "./verify-adaptive.js";
