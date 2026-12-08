// mine profile 装配：从库里取出本次运行的数据，交给 core 生成可渲染的 profile。
// 这一层只做 I/O 与可选 AI 改写；所有判断都在 core。
//
// v5 增量（counter/17 §5、counter/18 §2.2）：
//   取数 → facts → features → 各模型 → arbitrate → discourse / overview → 贴到 profile
//   新字段：verdict / discourse / overview / ball / baseline_version / internal
//   旧字段一律不动（conclusion / display / events / notes / blockers / diagnostics …）。
//   STREAM_ANALYSIS_INTERNAL=0 → 完全跳过这一层，响应与加这一层之前逐字段一致。
//
// v6（响应速度）：把"必须快的"和"可以慢的"拆开
//   · buildBall：只算判定与球的取值，跳过旧管线、历史、事件表、说话层。供悬浮球按秒轮询。
//   · 说话层（LLM 成句）改成后台任务：这次请求先回 speech.reason="pending"，下一轮轮询再取句子。
//     面板因此可以立刻画出框架与「依据」，只等「解读」那一块（不再整页空白）。
//   · 目标文本的模型解析同样不阻塞：先用纯规则（influence 更低，更保守），
//     模型结果进缓存后下一次请求自动切换，source 从 rule 变 llm（写进 internal.text_source）。
//   · 记忆化键里带上文本来源，规则结果与模型结果各用各的条目，互不污染。

import { createHash } from "node:crypto";
import { buildStreamAnalysisProfile } from "../../core/stream-analysis/index.js";
import { buildHistory } from "../../core/stream-analysis/history.js";
import { buildFacts } from "../../core/stream-analysis/facts.js";
import { buildFeatures } from "../../core/stream-analysis/features.js";
import { buildInternal } from "../../core/stream-analysis/internal.js";
import { currentExposure } from "../../core/stream-analysis/arbitrate.js";
import { runModels } from "../../core/stream-analysis/newlogic/index.mjs";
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

/** 记忆化键：运行 + 最后一条事件时间 + 目标内容 + 基准版本 + 文本来源（counter/18 §7）。 */
function cacheKeyOf(runId, impressions, opens, plays, goal, baselineVersion, textSource) {
  const lastImp = impressions.length ? impressions[impressions.length - 1]?.at ?? 0 : 0;
  const lastOpen = opens.length ? opens[opens.length - 1]?.at ?? 0 : 0;
  const lastPlay = plays.length ? plays[plays.length - 1]?.at ?? 0 : 0;
  const goalSig = goal ? [goal.version, goal.updated_at, goal.intent_mode, goal.goal_text].join("~") : "none";
  return [runId, lastImp, lastOpen, lastPlay, goalSig, baselineVersion, textSource || "rule"].join("|");
}

/** 目标文本：主库形态是 goal_text，也认 text（测试与旧数据）。 */
function goalTextOf(goal) {
  if (!goal) return null;
  if (typeof goal.goal_text === "string") return goal.goal_text;
  if (typeof goal.text === "string") return goal.text;
  return null;
}

const sha1 = (s) => createHash("sha1").update(s).digest("hex");

/** 有上限的等待：超过 ms 就当作"还没算好"，绝不把请求挂在那里。 */
function raceWith(promise, ms) {
  if (!(ms > 0)) return Promise.resolve(null);
  let timer = null;
  const guard = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
    if (typeof timer.unref === "function") timer.unref();
  });
  return Promise.race([Promise.resolve(promise).catch(() => null), guard]).finally(() => {
    if (timer) clearTimeout(timer);
  });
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
  // 记忆化只放 server 层（core 保持无状态）：面板轮询，命中直接复用上一次的内部判定。
  // 16 条：图形面板（profile）与球（ball）各占一半，规则文本与模型文本再各自分开。
  const cache = new Map();
  const CACHE_MAX = 16;
  // 说话层后台任务：一次成句只跑一次，同一批单元的所有轮询共用同一个结果。
  const speechJobs = new Map();
  const SPEECH_JOB_MAX = 16;
  // 两个"最多等多久"（毫秒）：只用来蹭掉已经快出结果的模型调用，绝不把首屏挂在这里。
  const SPEECH_INLINE_WAIT_MS = 300;
  const SPEECH_RETRY_MS = 60 * 1000;
  const TEXT_INLINE_WAIT_MS = 300;
  const SPEECH_JOIN_VERSION = "v1";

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

  /** 取数 + 运行信息 + 历史 + 目标。ball 用不到历史，单独走轻量路径。 */
  function readInputs(runId, { withHistory = true } = {}) {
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
    if (withHistory) {
      try {
        history = buildHistory(store.getRecentRuns(30), run.now, { excludeRunId: runId });
      } catch (e) {
        log("[mine] history build failed", e && e.message);
      }
    }

    // 目标由主模块注入：拿不到就当作没设目标，相关事件自然不判定
    let goal = null;
    try {
      goal = typeof getGoal === "function" ? getGoal() : null;
    } catch (e) {
      log("[mine] goal read failed", e && e.message);
    }

    return { items, impressions, opens, plays, searches, run, history, goal };
  }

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
      return { built, facts };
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
      return { error: errors[0], facts: null };
    }
  }

  /** "当前这条曝光"的最小摘要：只做诊断，不参与判定（判定在 core）。 */
  function currentDigest(facts) {
    const cur = facts ? currentExposure(facts) : null;
    if (!cur) return null;
    return {
      bvid: cur.bvid ?? null,
      at: cur.at ?? null,
      page_context: cur.page_context ?? null,
      visible_ms: typeof cur.visible_ms === "number" ? cur.visible_ms : null,
      gazed: cur.gazed === true,
    };
  }

  /**
   * 目标文本解析：优先用模型已经算好的结果，没有就先给纯规则。
   * @param {string|null} goalText
   * @param {{waitMs?: number}} opts waitMs>0 时最多等这么久（面板），0 表示一点不等（球）
   */
  async function resolveText(goalText, opts = {}) {
    const waitMs = Number(opts.waitMs) || 0;
    const text = typeof goalText === "string" ? goalText : "";
    if (!text.trim()) {
      return { textProfile: null, textMeta: { available: false, reason: "empty_text", model: null, dropped: [] }, source: "rule" };
    }
    if (!textLlm) {
      return { textProfile: null, textMeta: { available: false, reason: "no_exit", model: null, dropped: [] }, source: "rule" };
    }

    const input = { text, optionId: null, B: baseline, categories: cfg?.classes ?? [] };
    let result = typeof textLlm.peek === "function" ? textLlm.peek(input) : null;
    if (!result && typeof textLlm.warm === "function") {
      if (waitMs > 0) result = await raceWith(textLlm.warm(input), waitMs);
      // 球不等模型：开一次后台解析，结果进缓存后下一次请求直接命中
      else Promise.resolve(textLlm.warm(input)).catch(() => {});
    }

    if (result?.parsed) {
      return {
        textProfile: result.parsed,
        textMeta: {
          available: result.available === true,
          reason: typeof result.reason === "string" ? result.reason : "ok",
          model: result.model ?? null,
          dropped: result.dropped ?? [],
        },
        source: "llm",
      };
    }

    // 模型还没给结果：先按纯规则算，但把 influence 压到 0（等于不产生作用），
    // 与"模型失败"同一档——不让关键词匹配出来的东西替模型做决定。
    if (textLlm.available !== true) {
      return {
        textProfile: null,
        textMeta: { available: false, reason: textLlm.reason ?? "no_key", model: null, dropped: [] },
        source: "rule",
      };
    }
    const rule = parseText(text, null, baseline);
    return {
      textProfile: { ...rule, source: "rule", degraded_from: "llm", influence: 0, conf: 0 },
      textMeta: {
        available: true,
        reason: result?.reason ?? "warming",
        model: result?.model ?? null,
        dropped: result?.dropped ?? [],
        degraded: true,
      },
      source: "rule",
    };
  }

  /** 说话层的输出整形：字段固定，缺失一律按不可用处理。 */
  function shapeSpeech(result, textSource) {
    return {
      available: result?.available === true,
      reason: typeof result?.reason === "string" ? result.reason : "failed",
      lines: Array.isArray(result?.lines) ? result.lines : [],
      model: result?.model ?? null,
      cached: !!result?.cached,
      // 只进诊断：哪几句被哪条规则丢掉
      rejected: Array.isArray(result?.rejected) ? result.rejected : [],
      text_source: textSource,
    };
  }

  function pendingSpeech(textSource) {
    return {
      available: false,
      reason: "pending",
      pending: true,
      lines: [],
      model: speech?.model ?? null,
      cached: false,
      rejected: [],
      text_source: textSource,
    };
  }

  /**
   * 说话层：有 Key 时当成后台任务，最多等 inlineWaitMs；没算好就先回 pending。
   * 没有可用模型 / 没有可成句的单元时不做后台任务，直接拿真实原因（不涉及网络）。
   */
  async function speechFor(units, limit, source, inlineWaitMs) {
    if (!speech) return null;
    const textSource = source === "llm" ? "llm" : "rule";
    if (units.length === 0 || speech.available !== true) {
      const result = await speech.speak({ units, limit });
      return shapeSpeech(result, textSource);
    }

    const key = sha1(JSON.stringify({
      v: SPEECH_JOIN_VERSION,
      limit,
      textSource,
      items: units.map((u) => [u.id, u.strength, u.claim?.relation ?? null, u.claim?.object ?? null]),
    }));

    let job = speechJobs.get(key) ?? null;
    // 失败了不每次轮询都重打一次模型：隔一分钟再试
    if (job && job.status === "done" && (job.value?.reason === "failed" || job.value?.reason === "noncompliant")
      && now() - (job.at ?? 0) > SPEECH_RETRY_MS) {
      job = null;
    }
    if (!job) {
      if (speechJobs.size >= SPEECH_JOB_MAX) speechJobs.delete(speechJobs.keys().next().value);
      const promise = speech.speak({ units, limit }).catch((e) => {
        log("[mine] speech failed", e && e.message);
        return { available: false, reason: "failed", lines: [], model: null, cached: false, rejected: [] };
      });
      job = { status: "running", promise, at: now(), value: null };
      speechJobs.set(key, job);
      promise.then((value) => {
        job.value = value;
        job.status = "done";
        job.at = now();
      });
    }
    if (job.status === "done") return shapeSpeech(job.value, textSource);

    const raced = await raceWith(job.promise, inlineWaitMs);
    if (raced) return shapeSpeech(raced, textSource);
    return pendingSpeech(textSource);
  }

  /** 内部判定的记忆化：命中直接贴回 profile，未命中就算一次并落缓存。 */
  function internalFor(runId, profile, data, run, textProfile, source) {
    const key = cacheKeyOf(runId, data.impressions, data.opens, data.plays, data.goal, baseline.VERSION, source);
    const hit = cache.get(key);
    if (hit) {
      profile.verdict = hit.verdict;
      profile.discourse = hit.discourse;
      profile.overview = hit.overview;
      profile.ball = hit.ball;
      profile.baseline_version = hit.baseline_version;
      profile.internal = hit.internal;
      return hit;
    }
    const { built, facts } = attachInternal(profile, data, run, { text: textProfile });
    const entry = {
      verdict: profile.verdict,
      discourse: profile.discourse,
      overview: profile.overview,
      ball: profile.ball,
      baseline_version: profile.baseline_version,
      internal: profile.internal,
      current: currentDigest(facts),
      error: built?.error ?? null,
    };
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
    cache.set(key, entry);
    return entry;
  }

  /**
   * 新逻辑（D1–D14）总装：把库里的行喂给纯函数模型层。
   * 失败只记日志、返回 null，绝不影响旧字段。
   */
  function modelsFor({ items, impressions, opens, plays, searches, goal, textProfile, currentBvid = null, at }) {
    try {
      return runModels({
        impressions,
        opens,
        plays,
        searches,
        items,
        goal: goal ? { goal_text: goalTextOf(goal), updated_at: goal.updated_at, version: goal.version, done_text: goal.done_text ?? "" } : null,
        text: textProfile ?? null,
        goalHistory: typeof store.getGoalHistory === "function" ? store.getGoalHistory() : [],
        cfg,
        now: at,
        currentBvid,
        walkthrough: walkthrough(),
      });
    } catch (e) {
      log("[mine] models failed", e && e.message);
      return null;
    }
  }

  async function buildProfile(runId) {
    const data = readInputs(runId);
    const { items, impressions, opens, plays, searches, run, history, goal } = data;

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

      // 目标文本：模型结果已在缓存里就直接用；没有就先用纯规则，同时把模型解析放后台。
      const { textProfile, textMeta, source } = await resolveText(goalTextOf(goal), { waitMs: TEXT_INLINE_WAIT_MS });

      const entry = internalFor(runId, profile, data, run, textProfile, source);
      if (profile.internal) profile.internal.goal_version = goalVersion;
      if (profile.internal) profile.internal.text_source = source;

      // ---- 说话层（表达层）：SemUnit[] → 模型成句 ----
      // 硬规则：没有 Key / 调用失败 / 输出不合规 → available:false，**不生成任何本地模板句**。
      // 慢的只有模型调用：它在后台跑，本次请求先回 pending，面板先画框架和依据。
      if (speech) {
        const mainCount = Math.max(1, Number.isInteger(baseline.NARRATIVE_MAX) ? baseline.NARRATIVE_MAX : 2);
        const units = Array.isArray(profile.discourse) ? profile.discourse.slice(0, mainCount) : [];
        profile.speech = await speechFor(units, mainCount, source, SPEECH_INLINE_WAIT_MS);
        if (profile.speech && profile.internal) {
          profile.internal.text_llm = textMeta;
          profile.internal.speech = {
            available: profile.speech.available,
            reason: profile.speech.reason,
            lines: profile.speech.lines.length,
            rejected: profile.speech.rejected.length,
            pending: profile.speech.pending === true,
          };
        }
      }

      // 组装过程中出过错：写进 diagnostics.errors[]，但不 500、不影响旧字段。
      // 新逻辑（D1–D14）：差距 / 形态 / 规范 / 派生 / 策略。失败不影响旧字段。
      const models = modelsFor({ items, impressions, opens, plays, searches, goal, textProfile, at: run.now });
      if (models) {
        profile.models_version = "newlogic/v1";
        profile.gaps = models.gaps;
        profile.forms = models.forms;
        profile.supply = models.supply;
        profile.normative = models.normative;
        profile.claims = models.claims;
        profile.strategy = models.strategy;
        profile.advice = models.advice;
        profile.plan = {
          present: !!models.plan?.present,
          topics: models.plan?.topics ?? null,
          keywords: models.plan?.keywords ?? [],
          exclude: models.plan?.exclude ?? [],
          done: models.plan?.done ?? { kind: "unspecified" },
        };
        profile.progress = models.progress ?? null;
        // 哪些阈值还没校准：界面显示一行"未校准"，不给读者"这些数字已经验证过"的错觉。
        profile.uncalibrated = Array.isArray(models.diagnostics?.uncalibrated) ? models.diagnostics.uncalibrated : [];
      }

      if (entry?.error || profile.internal?.errors?.length) {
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
  }

  /**
   * 球的取值：只算判定与外观，**不碰**旧管线、历史、事件表和说话层。
   * 悬浮球按秒轮询它，所以这里每一毫秒都要省：命中记忆化时只读一次库、不跑任何模型。
   */
  async function buildBall(runId) {
    const startedAt = now();
    const advice = baseline ? {
      ball_min_visible_ms: baseline.BALL_MIN_VISIBLE_MS,
      cooldown_h: baseline.ADVICE_COOLDOWN_H,
      per_session_max: baseline.ADVICE_PER_SESSION_MAX,
      min_gap_s: baseline.ADVICE_MIN_GAP_S,
    } : null;

    if (!internalEnabled || !baseline) {
      return {
        ok: true, module: "mine", run_id: runId, at: now(), internal: false,
        ball: null, verdict: null, current: null, advice,
        ball_min_visible_ms: null, samples: null, baseline_version: null,
        text_source: "rule", took_ms: now() - startedAt,
      };
    }

    const items = store.getItems().map(itemRowToInput);
    const impressions = store.getImpressions(runId);
    const opens = store.getEvents(runId, "open");
    const plays = store.getPlays(runId);
    let goal = null;
    try {
      goal = typeof getGoal === "function" ? getGoal() : null;
    } catch (e) {
      log("[mine] goal read failed", e && e.message);
    }
    const { textProfile, source } = await resolveText(goalTextOf(goal), { waitMs: 0 });

    // 与 profile 分开存：球的条目没有事件表，不能拿去喂 discourse。
    const key = cacheKeyOf(runId, impressions, opens, plays, goal, baseline.VERSION, "ball:" + source);
    let entry = cache.get(key) ?? null;
    if (!entry) {
      const holder = { events: [] };
      const run = { runId, startedAt: store.getRun(runId)?.started_at ?? now(), now: now() };
      const { facts } = attachInternal(holder, { items, impressions, opens, plays, searches: [], goal }, run, { text: textProfile });
      entry = {
        verdict: holder.verdict,
        ball: holder.ball,
        current: currentDigest(facts),
        baseline_version: holder.baseline_version ?? baseline.VERSION,
      };
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
      cache.set(key, entry);
    }

    const known = items.filter((i) => i.cat_l1).length;
    return {
      ok: true,
      module: "mine",
      run_id: runId,
      at: now(),
      internal: true,
      ball: entry.ball ?? null,
      verdict: entry.verdict
        ? { state: entry.verdict.state ?? null, reason: entry.verdict.reason ?? null, decided_by: entry.verdict.decided_by ?? null }
        : null,
      current: entry.current ?? null,
      advice,
      ball_min_visible_ms: baseline.BALL_MIN_VISIBLE_MS,
      samples: {
        impressions: impressions.length,
        gazed: impressions.filter((e) => e.gazed === true || e.gazed === 1).length,
        known_rate: items.length ? Number((known / items.length).toFixed(4)) : null,
      },
      baseline_version: entry.baseline_version ?? baseline.VERSION,
      text_source: source,
      took_ms: now() - startedAt,
    };
  }

  /**
   * 新逻辑下的球：条目级前瞻（D8）+ 策略（D9）。
   * 返回 `ball` 只做外观映射（continue→good / switch→bad / abstain→null），
   * 判定细节在 `prospective` 里，冷却与次数仍由扩展执行。
   */
  async function buildBallModels(runId, currentBvid = null) {
    const startedAt = now();
    const items = store.getItems().map(itemRowToInput);
    const impressions = store.getImpressions(runId);
    const opens = store.getEvents(runId, "open");
    const plays = store.getPlays(runId);
    const searches = store.getEvents(runId, "search");
    let goal = null;
    try {
      goal = typeof getGoal === "function" ? getGoal() : null;
    } catch (e) {
      log("[mine] goal read failed", e && e.message);
    }
    const { textProfile } = await resolveText(goalTextOf(goal), { waitMs: 0 });
    const models = modelsFor({ items, impressions, opens, plays, searches, goal, textProfile, currentBvid, at: now() });
    const advice = baseline ? {
      ball_min_visible_ms: baseline.BALL_MIN_VISIBLE_MS,
      cooldown_h: baseline.ADVICE_COOLDOWN_H,
      per_session_max: baseline.ADVICE_PER_SESSION_MAX,
      min_gap_s: baseline.ADVICE_MIN_GAP_S,
    } : null;
    if (!models) {
      return { ok: true, module: "mine", run_id: runId, at: now(), internal: true, ball: null, verdict: null, advice, reason: "models_failed", took_ms: now() - startedAt };
    }
    const p = models.prospective ?? { state: "abstain", reason: "no_target", evidence: [] };
    const ball = p.state === "continue" ? "good" : p.state === "switch" ? "bad" : null;
    return {
      ok: true,
      module: "mine",
      run_id: runId,
      at: now(),
      internal: true,
      ball,
      prospective: p,
      strategy: models.strategy,
      match: models.match,
      verdict: { state: p.state, reason: p.reason, decided_by: "D8" },
      advice,
      ball_min_visible_ms: baseline?.BALL_MIN_VISIBLE_MS ?? null,
      samples: models.diagnostics?.samples ?? null,
      baseline_version: baseline?.VERSION ?? null,
      text_source: textProfile?.source === "llm" ? "llm" : "rule",
      took_ms: now() - startedAt,
    };
  }

  return { buildProfile, buildBall, buildBallModels };
}
