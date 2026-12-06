// mine profile 装配：从库里取出本次运行的数据，交给 core 生成可渲染的 profile。
// 这一层只做 I/O 与可选 AI 改写；所有判断都在 core。
//
// v5 增量（counter/17 §5、counter/18 §2.2）：
//   取数 → facts → features → 各模型 → arbitrate → discourse / overview → 贴到 profile
//   新字段：verdict / discourse / overview / ball / baseline_version / internal
//   旧字段一律不动（conclusion / display / events / notes / blockers / diagnostics …）。
//   STREAM_ANALYSIS_INTERNAL=0 → 完全跳过这一层，响应与加这一层之前逐字段一致。

import { buildStreamAnalysisProfile } from "../../core/stream-analysis/index.js";
import { buildHistory } from "../../core/stream-analysis/history.js";
import { buildFacts } from "../../core/stream-analysis/facts.js";
import { buildFeatures } from "../../core/stream-analysis/features.js";
import { buildInternal } from "../../core/stream-analysis/internal.js";
import { parseText } from "../../core/stream-analysis/models/text.js";

/** 把 DB 行整形回 core 认识的形状（is_ad 是 0/1，core 用真值判断）。 */
function itemRowToInput(row) {
  return {
    bvid: row.bvid,
    title: row.title,
    url: row.url ?? null,
    up_mid: row.up_mid,
    up_name: row.up_name,
    duration_s: row.duration_s,
    view_count: row.view_count,
    danmaku_count: row.danmaku_count,
    pubdate_ts: row.pubdate_ts,
    is_ad: !!row.is_ad,
    cat_l1: row.cat_l1 ?? null,
    cat_source: row.cat_source ?? "unknown",
    cat_conf: row.cat_conf ?? 0,
  };
}

/** 记忆化键：运行 + 最后一条事件时间 + 目标内容 + 基准版本（counter/18 §7）。 */
function cacheKeyOf(runId, impressions, opens, plays, goal, baselineVersion) {
  const lastImp = impressions.length ? impressions[impressions.length - 1]?.at ?? 0 : 0;
  const lastOpen = opens.length ? opens[opens.length - 1]?.at ?? 0 : 0;
  const lastPlay = plays.length ? plays[plays.length - 1]?.at ?? 0 : 0;
  const goalSig = goal ? [goal.version, goal.updated_at, goal.intent_mode, goal.goal_text].join("~") : "none";
  return [runId, lastImp, lastOpen, lastPlay, goalSig, baselineVersion].join("|");
}

export function createProfileService({
  store,
  cfg,
  configHash,
  taxonomyVersion,
  llm,
  textLlm = null,
  speech = null,
  now,
  log = () => {},
  getGoal = null,
  baseline = null,
  internalEnabled = true,
}) {
  // 记忆化只放 server 层（core 保持无状态）：面板 2 秒轮询一次，命中直接复用上一次的内部判定。
  const cache = new Map();
  const CACHE_MAX = 8;

  const walkthrough = () => {
    const raw = store.metaGet("walkthrough");
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      return null;
    }
  };

  /** 内部判定层：失败一律降级为 abstain，绝不 500、绝不填默认结论。 */
  function attachInternal(profile, data, run, opts = {}) {
    const errors = [];
    try {
      const facts = buildFacts({
        ...data,
        run,
        cfg,
        baseline,
      });
      const feats = buildFeatures(facts, baseline);
      const built = buildInternal(facts, feats, baseline, {
        events: profile.events ?? [],
        optionId: null,
        text: opts.text ?? null,
      });
      profile.verdict = built.verdict;
      profile.discourse = built.discourse;
      profile.overview = built.overview;
      profile.ball = built.ball;
      profile.baseline_version = baseline.VERSION;
      profile.internal = built.internal;
      return built;
    } catch (e) {
      errors.push({ module: "internal", message: String((e && e.message) || e) });
      profile.verdict = {
        state: "abstain",
        reason: "module_error:internal",
        evidence: [],
        decided_by: null,
        subject: null,
        conflicts: [],
        baseline_version: baseline?.VERSION ?? null,
      };
      profile.discourse = [];
      profile.overview = { search: [], candidates: [], progress: null };
      profile.ball = null;
      profile.baseline_version = baseline?.VERSION ?? null;
      profile.internal = { errors };
      return { error: errors[0] };
    }
  }

  return async function buildProfile(runId) {
    const runRow = store.getRun(runId);
    const items = store.getItems().map(itemRowToInput);
    const impressions = store.getImpressions(runId);
    const opens = store.getEvents(runId, "open");
    const plays = store.getPlays(runId);
    const searches = store.getEvents(runId, "search");

    const run = {
      runId,
      startedAt: runRow?.started_at ?? now(),
      now: now(),
    };

    // 跨天事件（E17/E18）需要历史；旧记录的 summary 为 null 也能安全处理
    let history = null;
    try {
      history = buildHistory(store.getRecentRuns(30), run.now, { excludeRunId: runId });
    } catch (e) {
      log("[mine] history build failed", e && e.message);
    }

    // 目标由主模块注入：拿不到就当作没设目标，相关事件自然不判定
    let goal = null;
    try {
      goal = typeof getGoal === "function" ? getGoal() : null;
    } catch (e) {
      log("[mine] goal read failed", e && e.message);
    }

    const profile = buildStreamAnalysisProfile({
      items,
      impressions,
      opens,
      plays,
      searches,
      run,
      cfg,
      walkthrough: walkthrough(),
      history,
      goal,
    });

    // ---- 内部判定层（v5 增量）----
    if (internalEnabled && baseline) {
      // G-2：目标一改就落一行版本史（append-only，同内容不重复写）。写失败只记日志。
      let goalVersion = null;
      try {
        const rec = store.recordGoalHistory(goal);
        if (rec?.inserted) log("[mine] goal_history +v" + rec.version);
        goalVersion = rec?.version ?? null;
      } catch (e) {
        log("[mine] goal_history write failed", e && e.message);
      }

      // 目标文本：先让模型解析（M10 的模型路径）。失败 / 输出全不合法 → 纯规则降级，
      // 并且把 influence 压到 0（"不产生作用"）：不报错、不输出「没听懂」，界面上也没有任何关于这段文字的解释。
      // 目标行的字段名是 goal_text（主库形态），这里两种写法都认。
      const goalText = typeof goal?.goal_text === "string" ? goal.goal_text : (typeof goal?.text === "string" ? goal.text : null);
      let textProfile = null;
      let textMeta = { available: false, reason: "no_exit", model: null, dropped: [] };
      if (textLlm) {
        try {
          const parsed = await textLlm.parse({
            text: goalText,
            optionId: null,
            B: baseline,
            categories: cfg?.classes ?? [],
          });
          textMeta = {
            available: parsed.available === true,
            reason: parsed.reason,
            model: parsed.model ?? null,
            dropped: parsed.dropped ?? [],
          };
          if (parsed.parsed) {
            textProfile = parsed.parsed;
          } else if (parsed.available === true && parsed.reason !== "empty_text") {
            const rule = parseText(goalText, null, baseline);
            textProfile = { ...rule, source: "rule", degraded_from: "llm", influence: 0, conf: 0 };
            textMeta.degraded = true;
          }
        } catch (e) {
          log("[mine] text-llm failed", e && e.message);
          textMeta = { available: false, reason: "failed", model: null, dropped: [] };
        }
      }

      const key = cacheKeyOf(runId, impressions, opens, plays, goal, baseline.VERSION);
      let built = cache.get(key) ?? null;
      if (!built) {
        built = attachInternal(profile, { items, impressions, opens, plays, searches, goal }, run, { text: textProfile });
        if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
        cache.set(key, {
          verdict: profile.verdict,
          discourse: profile.discourse,
          overview: profile.overview,
          ball: profile.ball,
          baseline_version: profile.baseline_version,
          internal: profile.internal,
          error: built?.error ?? null,
        });
      } else {
        profile.verdict = built.verdict;
        profile.discourse = built.discourse;
        profile.overview = built.overview;
        profile.ball = built.ball;
        profile.baseline_version = built.baseline_version;
        profile.internal = built.internal;
      }
      if (profile.internal) profile.internal.goal_version = goalVersion;
      if (profile.internal) profile.internal.text_source = textProfile?.source === "llm" ? "llm" : "rule";

      // ---- 说话层（表达层）：SemUnit[] → 模型成句 ----
      // 硬规则：没有 Key / 调用失败 / 输出不合规 → available:false，**不生成任何本地模板句**。
      // 结构化依据（discourse / display / events）照常返回，面板据此渲染"需要配置 API Key"提示 + 依据区。
      if (speech) {
        const mainCount = Math.max(1, Number.isInteger(baseline.NARRATIVE_MAX) ? baseline.NARRATIVE_MAX : 2);
        const units = Array.isArray(profile.discourse) ? profile.discourse.slice(0, mainCount) : [];
        let result;
        try {
          result = await speech.speak({ units, limit: mainCount });
        } catch (e) {
          log("[mine] speech failed", e && e.message);
          result = { available: false, reason: "failed", lines: [], model: null, cached: false, rejected: [] };
        }
        profile.speech = {
          available: result?.available === true,
          reason: typeof result?.reason === "string" ? result.reason : "failed",
          lines: Array.isArray(result?.lines) ? result.lines : [],
          model: result?.model ?? null,
          cached: !!result?.cached,
          // 只进诊断：哪几句被哪条规则丢掉
          rejected: Array.isArray(result?.rejected) ? result.rejected : [],
          text_source: textProfile?.source === "llm" ? "llm" : "rule",
        };
        if (profile.internal) {
          profile.internal.text_llm = textMeta;
          profile.internal.speech = {
            available: profile.speech.available,
            reason: profile.speech.reason,
            lines: profile.speech.lines.length,
            rejected: profile.speech.rejected.length,
          };
        }
      }

      // 组装过程中出过错：写进 diagnostics.errors[]，但不 500、不影响旧字段。
      if (built?.error || profile.internal?.errors?.length) {
        profile.diagnostics = profile.diagnostics ?? {};
        profile.diagnostics.errors = profile.internal?.errors ?? [];
      }
    }

    // 写入本次判定快照，供下次运行读取（复用 summary 列，零迁移）
    try {
      const firedIds = (profile.events ?? []).map((e) => e.id);
      store.setRunSummary(
        runId,
        JSON.stringify({
          v: 4,
          events: firedIds,
          main: profile.conclusion?.main_group ?? null,
          imp: profile.samples?.impressions ?? 0,
          gaze: profile.samples?.gazed ?? 0,
        }),
      );
    } catch (e) {
      log("[mine] summary write failed", e && e.message);
    }

    profile.config_hash = configHash;
    profile.taxonomy_version = taxonomyVersion;
    profile.ai = {
      // enabled 是旧的「结论改写」开关（保字段兼容）；现在用户看到的文字只来自 speech。
      enabled: !!llm?.enabled,
      mode: speech ? (speech.available ? "live" : "degraded") : "local",
      has_key: !!llm?.available,
    };

    // 旧路径（llm.join：把固定模板句交给模型润色）不再调用：
    // 本轮取消"不用大模型的说话模式"，用户看到的解读只来自 speech；conclusion.lines 仍留在响应里作为旧字段。
    return profile;
  };
}
