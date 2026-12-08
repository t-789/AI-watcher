// mine profile 装配：从库里取出本次运行的数据，交给新逻辑判定层，再把结果交给表述层。
//
// 分层（2026-12-08 起）：
//   取数 → 新逻辑模型（N1–N20 / D1–D14）→ 事实块 facts → 事实单 → 表述层 expression
//
// 没有旧管线：conclusion / display / discourse / overview / speech 全部退役；
// 用户读到的文字只来自 `profile.expression`（解读 / 依据 / 概览）。
//
// 响应速度：表述层是后台任务，本次请求最多等 300ms，没算好先回 pending；
// 同一张事实单只跑一次，失败 60 秒内不重试。

import { createHash } from "node:crypto";
import { runModels } from "../../core/stream-analysis/newlogic/index.mjs";
import { buildFactSheet } from "../../core/stream-analysis/expression/facts.js";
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
  textLlm = null,
  express = null,
  now,
  log = () => {},
  getGoal = null,
  baseline = null,
}) {
  // 表述层后台任务：同一张事实单只跑一次，所有轮询共用同一个结果。
  const expressJobs = new Map();
  const EXPRESS_JOB_MAX = 16;
  const EXPRESS_INLINE_WAIT_MS = 300;
  const EXPRESS_RETRY_MS = 60 * 1000;
  const TEXT_INLINE_WAIT_MS = 300;
  const EXPRESS_JOIN_VERSION = "v1";
  const textJobs = new Map();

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

  /** 取数 + 运行信息 + 历史 + 目标。 */
  function readInputs(runId) {
    const runRow = store.getRun(runId);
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
    const goalHistory = store.getGoalHistory?.() ?? [];
    const run = {
      runId,
      startedAt: runRow?.started_at ?? now(),
      now: now(),
    };
    return { items, impressions, opens, plays, searches, run, goal, goalHistory };
  }

  /** 目标文本解析：缓存命中直接用；没有就先用纯规则，并把模型解析放后台（下一次请求切换）。 */
  async function resolveText(goalText, opts = {}) {
    const waitMs = Number.isFinite(opts.waitMs) ? opts.waitMs : TEXT_INLINE_WAIT_MS;
    const emptyText = typeof goalText !== "string" ? "" : goalText.trim();
    if (!emptyText) return { textProfile: null, textMeta: null, source: "rule" };
    const fallback = () => {
      const rule = parseText({ text: emptyText, B: cfg?.text ?? {} });
      return { textProfile: rule ?? null, textMeta: { source: "rule" }, source: "rule" };
    };
    if (!textLlm || textLlm.available !== true) return fallback();
    const key = "text|" + sha1(emptyText) + "|" + (textLlm.model ?? "");
    let job = textJobs.get(key) ?? null;
    if (!job) {
      if (textJobs.size >= 16) textJobs.delete(textJobs.keys().next().value);
      const promise = textLlm.parse({ text: emptyText, optionId: null, categories: cfg?.classes ?? [], B: cfg?.text ?? {} })
        .catch(() => ({ available: false, reason: "failed", parsed: null }));
      job = { promise, value: null };
      textJobs.set(key, job);
      promise.then((value) => { job.value = value; });
    }
    const raced = job.value ?? (await raceWith(job.promise, waitMs));
    if (raced && raced.parsed) return { textProfile: raced.parsed, textMeta: { source: "llm", reason: raced.reason }, source: "llm" };
    return fallback();
  }

  /** 新逻辑（D1–D14）总装：把库里的行喂给纯函数模型层。失败只记日志、返回 null。 */
  function modelsFor({ items, impressions, opens, plays, searches, goal, textProfile, currentBvid = null, at, goalHistory }) {
    try {
      return runModels({
        impressions,
        opens,
        plays,
        searches,
        items,
        goal,
        goalHistory,
        text: textProfile,
        cfg: { classes: cfg?.classes ?? [] },
        now: at,
        currentBvid,
        walkthrough: walkthrough(),
        scenario: null,
      });
    } catch (e) {
      log("[mine] 新逻辑模型失败：" + (e && e.message ? e.message : String(e)));
      return null;
    }
  }

  /** 表述层输出整形：字段固定，缺失一律按不可用处理。 */
  function shapeExpression(result) {
    return {
      available: result?.available === true,
      reason: typeof result?.reason === "string" ? result.reason : "failed",
      readout: Array.isArray(result?.readout) ? result.readout : [],
      evidence: Array.isArray(result?.evidence) ? result.evidence : [],
      overview: result?.overview && typeof result.overview === "object" ? result.overview : null,
      model: result?.model ?? null,
      cached: !!result?.cached,
      attempts: result?.attempts ?? null,
      dropped: Array.isArray(result?.dropped) ? result.dropped : [],
      coverage_missing: Array.isArray(result?.coverageMissing) ? result.coverageMissing : [],
    };
  }

  function pendingExpression() {
    return {
      available: false,
      reason: "pending",
      pending: true,
      readout: [],
      evidence: [],
      overview: null,
      model: express?.model ?? null,
      cached: false,
      attempts: null,
      dropped: [],
      coverage_missing: [],
    };
  }

  /** 事实单身份：任何结论/数字/计划变化都要重算。 */
  function sheetKey(sheet) {
    return sha1(JSON.stringify({ v: EXPRESS_JOIN_VERSION, sheet }));
  }

  /**
   * 表述层：有 Key 时当成后台任务，最多等 inlineWaitMs；没算好就先回 pending。
   * 没有可用模型 / 没有结论时不做后台任务，直接拿真实原因（不涉及网络）。
   */
  async function expressFor(sheet, inlineWaitMs) {
    if (!express || !sheet) return null;
    if ((sheet.claims ?? []).length === 0 || express.available !== true) {
      return shapeExpression(await express.express(sheet));
    }

    const key = sheetKey(sheet);
    let job = expressJobs.get(key) ?? null;
    // 失败了不每次轮询都重打一次模型：隔一分钟再试
    if (job && job.status === "done" && (job.value?.reason === "failed" || job.value?.reason === "noncompliant")
      && now() - (job.at ?? 0) > EXPRESS_RETRY_MS) {
      job = null;
    }
    if (!job) {
      if (expressJobs.size >= EXPRESS_JOB_MAX) expressJobs.delete(expressJobs.keys().next().value);
      const promise = express.express(sheet).catch((e) => {
        log("[mine] expression failed", e && e.message);
        return { available: false, reason: "failed", readout: [], evidence: [], overview: null, dropped: [], coverageMissing: [] };
      });
      job = { status: "running", promise, at: now(), value: null };
      expressJobs.set(key, job);
      promise.then((value) => {
        job.value = value;
        job.status = "done";
        job.at = now();
      });
    }
    if (job.status === "done") return shapeExpression(job.value);

    const raced = await raceWith(job.promise, inlineWaitMs);
    if (raced) return shapeExpression(raced);
    return pendingExpression();
  }

  /**
   * 面板 profile：判定层结果 + 表述层三块。
   * 不再返回 conclusion / display / discourse / overview / verdict / speech 等旧字段。
   */
  async function buildProfile(runId) {
    const data = readInputs(runId);
    const { textProfile, textMeta, source } = await resolveText(goalTextOf(data.goal), { waitMs: TEXT_INLINE_WAIT_MS });

    const profile = {
      config_hash: configHash,
      taxonomy_version: taxonomyVersion,
      ai: {
        enabled: true,
        mode: express ? (express.available ? "live" : "degraded") : "local",
        has_key: express?.available === true,
        model: express?.model ?? null,
      },
    };

    const models = modelsFor({
      items: data.items, impressions: data.impressions, opens: data.opens, plays: data.plays,
      searches: data.searches, goal: data.goal, textProfile, at: data.run.now, goalHistory: data.goalHistory,
    });

    if (!models) {
      profile.models_version = null;
      profile.expression = { available: false, reason: "no_facts", readout: [], evidence: [], overview: null, dropped: [], coverage_missing: [] };
      return profile;
    }

    profile.models_version = "newlogic/v1";
    profile.gaps = models.gaps;
    profile.forms = models.forms;
    profile.supply = models.supply;
    profile.normative = models.normative;
    profile.claims = models.claims;
    profile.strategy = models.strategy;
    profile.advice = models.advice;
    profile.facts = models.facts ?? null;
    profile.plan = {
      present: !!models.plan?.present,
      topics: models.plan?.topics ?? null,
      keywords: models.plan?.keywords ?? [],
      exclude: models.plan?.exclude ?? [],
      done: models.plan?.done ?? { kind: "unspecified" },
    };
    profile.progress = models.progress ?? null;
    profile.uncalibrated = Array.isArray(models.diagnostics?.uncalibrated) ? models.diagnostics.uncalibrated : [];
    profile.text_source = source;
    profile.text_meta = textMeta;

    const sheet = buildFactSheet(models);
    profile.expression = await expressFor(sheet, EXPRESS_INLINE_WAIT_MS);
    return profile;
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
    const goalHistory = store.getGoalHistory?.() ?? [];
    const models = modelsFor({ items, impressions, opens, plays, searches, goal, textProfile, currentBvid, at: now(), goalHistory });
    const advice = baseline ? {
      ball_min_visible_ms: baseline.BALL_MIN_VISIBLE_MS,
      cooldown_h: baseline.ADVICE_COOLDOWN_H,
      per_session_max: baseline.ADVICE_PER_SESSION_MAX,
      min_gap_s: baseline.ADVICE_MIN_GAP_S,
    } : null;

    if (!models) {
      return {
        ok: true, module: "mine", run_id: runId, at: now(), internal: false,
        ball: null, verdict: null, prospective: null, strategy: null, match: null,
        advice, ball_min_visible_ms: null, samples: null, baseline_version: null,
        text_source: "rule", took_ms: now() - startedAt,
      };
    }

    const p = models.prospective;
    const state = p?.state === "continue" ? "good" : p?.state === "switch" ? "bad" : null;
    const known = items.filter((i) => i.cat_l1).length;
    return {
      ok: true,
      module: "mine",
      run_id: runId,
      at: now(),
      internal: true,
      ball: state,
      verdict: p ? { state: p.state, reason: p.reason, decided_by: "D8" } : null,
      prospective: p,
      strategy: models.strategy ?? null,
      match: models.match ?? null,
      advice,
      ball_min_visible_ms: state ? (baseline?.BALL_MIN_VISIBLE_MS ?? null) : null,
      samples: {
        impressions: impressions.length,
        gazed: impressions.filter((e) => e.gazed === true || e.gazed === 1).length,
        known_rate: items.length ? Number((known / items.length).toFixed(4)) : null,
      },
      baseline_version: baseline?.VERSION ?? null,
      text_source: "rule",
      took_ms: now() - startedAt,
    };
  }

  return { buildProfile, buildBallModels };
}
