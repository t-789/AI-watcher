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
//
// 2026-12-12（输入减法）：**文本解析整条删除**。用户最终确认的输入只有两个——文本框与意图下拉；
// 分析只读意图（`intent_mode`），文本框只服务概览与推荐。此前这里会把 goal_text 交给
// M10（规则解析 + 一次 LLM 调用）解析成 categories/keywords/exclude/horizon/constraints/mode，
// 再喂给判定层当"计划"。那套东西已随选项（预算/期限/判据/排除项）一起删除。
// 台账：counter/建模/19_输入减法台账.md。

import { createHash } from "node:crypto";
import { runModels } from "../../core/stream-analysis/newlogic/index.mjs";
import { th } from "../../core/stream-analysis/newlogic/00_baseline.mjs";
import { buildFactSheet } from "../../core/stream-analysis/expression/facts.js";
import { isPrimaryRecommendationExposure } from "../primary-exposure.js";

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

const sha1 = (s) => createHash("sha1").update(s).digest("hex");
const DEBUG_SHEET = process.env.MINE_DEBUG_SHEET === "1";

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
  // P4（v2）、P4.1（v3）、实测后的载荷收紧（v4）、P4.2 核心改选（v5）与 P4.3 F5 范围头（v6）
  // 都改了生产表述；升版本避免同进程复用旧 readout。
  const EXPRESS_JOIN_VERSION = "v6";
  /**
   * 取数窗口：**30 天**（够判定层的三个窗：now 7 天 + prev 7 天 + ref 7 天 = 21 天，再留余量）。
   * 为什么不是 7：判定层要拿"这一段"和"上一段"比（`windowsOf` 的 now = [T-7d, T)，prev = [T-14d, T-7d)），
   * 只取 7 天的话"上一段/参照段"永远是空的：`C15/C28`（与上一段比）、`C18`（出现新类目，参照段 = 21 天前）一个都判不出来。
   * 窗口从"只读本次 run"改成时间窗，起因是真实数据：13 个 run、最大的一个只有 112 条曝光、0 点开，
   * 按 run 算面板永远只能说"记录还太少"。
   */
  const WINDOW_DAYS = 30;
  /** 上一次成功生成的结论，按"实质内容"（见 signatureOf）复用多久。 */
  const EXPRESS_REUSE_MS = 5 * 60 * 1000;
  let lastValue = null;
  // 清空（全局或 mine 单独重置）时递增：在途任务回来时如果这一代已经作废，
  // 不允许它把清空前的结论写回 lastValue 被随后新采的数据复用。
  let resetGen = 0;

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
    const at = now();
    // 2026-12-14（观察窗口）：从"只读本次 run"改成"**最近 N 天，跨 run**"。
    // 起因是真实数据：库里 13 个 run（每次重启服务开一个），最大的一个只有 112 条曝光、0 点开、
    // 33 分钟——按 run 算，面板永远只能说"记录还太少"。13 个 run 合起来才是一段完整的浏览。
    // 与上面 WINDOW_DAYS（30 天）保持一致；主画像的「近 7 天」是另一条线，不走这里。
    const since = at - WINDOW_DAYS * 86400000;
    const runRow = store.getRun(runId);
    const items = store.getItems().map(itemRowToInput);
    // 我们自己的浏览分析只读首页顶部 6 条曝光；视频页相关推荐不作为平台推荐曝光。
    // 采集器仍按原样写入 mine 库，主模块和组员功能不受影响。
    const rawImpressions = typeof store.getImpressionsSince === "function"
      ? store.getImpressionsSince(since)
      : store.getImpressions(runId);
    const impressions = (Array.isArray(rawImpressions) ? rawImpressions : []).filter(isPrimaryRecommendationExposure);
    const opens = typeof store.getEventsSince === "function"
      ? store.getEventsSince("open", since)
      : store.getEvents(runId, "open");
    const plays = typeof store.getPlaysSince === "function"
      ? store.getPlaysSince(since)
      : store.getPlays(runId);
    const searches = typeof store.getEventsSince === "function"
      ? store.getEventsSince("search", since)
      : store.getEvents(runId, "search");
    let goal = null;
    try {
      goal = typeof getGoal === "function" ? getGoal() : null;
    } catch (e) {
      log("[mine] goal read failed", e && e.message);
    }
    // N5：把当前目标写进版本史。此前 recordGoalHistory 没有任何调用方，goal_history 永远是空的，
    // 于是 D6_consistency 恒 off、C06 永不出现（2026-12-09 可达性审计的第 6 个阻断点）。
    // store 侧用 content_hash 去重，同一份目标重复调用不会新增版本。
    try {
      if (goal && typeof store.recordGoalHistory === "function") store.recordGoalHistory(goal);
    } catch (e) {
      log("[mine] goal history failed", e && e.message);
    }
    const goalHistory = store.getGoalHistory?.() ?? [];
    const run = {
      runId,
      startedAt: runRow?.started_at ?? at,
      now: at,
    };
    return { items, impressions, opens, plays, searches, run, goal, goalHistory };
  }

  /** 新逻辑（D1–D14）总装：把库里的行喂给纯函数模型层。失败只记日志、返回 null。 */
  function modelsFor({ items, impressions, opens, plays, searches, goal, goalHistory, at }) {
    try {
      return runModels({
        impressions,
        opens,
        plays,
        searches,
        items,
        // 目标只剩「意图」与「版本史」两个用途：意图是分析的唯一目标来源，版本史服务 C06。
        goal,
        goalHistory,
        cfg: { classes: cfg?.classes ?? [] },
        now: at,
        walkthrough: walkthrough(),
        scenario: null,
      });
    } catch (e) {
      log("[mine] 新逻辑模型失败：" + (e && e.message ? e.message : String(e)));
      return null;
    }
  }

  /**
   * 先判断“这份事实单够不够生成解读”，再决定是否启动模型。
   *
   * 这里只复用现有模型门槛（N_MIN / ACC_MIN），不新造阈值：
   *   - 曝光样本不够 → 数据不足；
   *   - 点开样本不够 → 数据不足；
   *   - 数据够但没有任何 claim → no_claims；
   *   - 有 claim 但没有可成句的主结论 → no_main。
   *
   * analysis_state 与 reason 分开：reason 保持旧客户端兼容，analysis_state 给前端明确说“哪里不够”。
   */
  function sufficiencyOf(sheet) {
    const blockers = [];
    const exposures = Number(sheet?.window?.exposures);
    const accepted = Number(sheet?.base?.opens?.accepted);
    const needExposures = th("N_MIN");
    const needOpens = th("ACC_MIN");
    if (Number.isFinite(exposures) && exposures < needExposures) {
      blockers.push({
        code: "few_samples",
        text: "这段时间的推荐记录还不到 " + needExposures + " 条，先不判断。",
        count: exposures,
        need: needExposures,
      });
    }
    if (Number.isFinite(accepted) && accepted < needOpens) {
      blockers.push({
        code: "few_opens",
        text: "这段时间点开的还不到 " + needOpens + " 条，先不判断。",
        count: accepted,
        need: needOpens,
      });
    }
    if (blockers.length) return { state: "insufficient", blockers };

    const claims = Array.isArray(sheet?.claims) ? sheet.claims : [];
    const mains = Array.isArray(sheet?.judgements?.main) ? sheet.judgements.main : [];
    if (claims.length === 0) {
      return {
        state: "no_claims",
        blockers: [{ code: "no_claims", text: "目前没有能成立的分析结论。" }],
      };
    }
    if (mains.length === 0) {
      return {
        state: "no_main",
        blockers: [{ code: "no_main", text: "目前没有形成可解读的主结论。" }],
      };
    }
    return { state: "ok", blockers: [] };
  }

  /** 数据不足/无主结论时，不启动模型，直接给一个“可解释的不可用结果”。 */
  function blockedExpression(sheet, sufficiency) {
    // 空库仍沿用 no_claims（旧客户端/旧测试兼容）；有 claim 但样本不足时用 insufficient，
    // 让新客户端能把它和“模型正在生成”明确区分开。
    const hasClaims = Array.isArray(sheet?.claims) && sheet.claims.length > 0;
    const reason = sufficiency.state === "insufficient" && hasClaims ? "insufficient" : "no_claims";
    return shapeExpression({
      available: false,
      reason,
      readout: [],
      evidence: [],
      overview: sheet?.overview ?? null,
      model: null,
      cached: false,
      dropped: [],
      coverageMissing: [],
      judgementMissing: [],
      attempts: null,
      overview_ok: !!(sheet?.overview),
    }, sufficiency);
  }

  /** 表述层输出整形：字段固定，缺失一律按不可用处理。 */
  function shapeExpression(result, sufficiency = null) {
    return {
      available: result?.available === true,
      reason: typeof result?.reason === "string" ? result.reason : "failed",
      ...(sufficiency ? { analysis_state: sufficiency.state, blockers: sufficiency.blockers } : {}),
      readout: Array.isArray(result?.readout) ? result.readout : [],
      evidence: Array.isArray(result?.evidence) ? result.evidence : [],
      // partial=true：主结论全覆盖但有一段落没通过措辞规则，被略去（不改变"有没有解读"）。
      partial: result?.partial === true,
      overview: result?.overview && typeof result.overview === "object" ? result.overview : null,
      model: result?.model ?? null,
      cached: !!result?.cached,
      attempts: result?.attempts ?? null,
      dropped: Array.isArray(result?.dropped) ? result.dropped : [],
      coverage_missing: Array.isArray(result?.coverageMissing) ? result.coverageMissing : [],
      judgement_missing: Array.isArray(result?.judgementMissing) ? result.judgementMissing : [],
      overview_ok: result?.overview_ok === true,
    };
  }

  /**
   * 建议 → 前端唯一出口的整形。
   *
   * 前端只支持一种建议动作（`action === "search"` 时渲染一条「搜一下「query」」的链接），
   * 搜索地址与查询词都由服务端给。**查询词只能来自"用户面前出现过、但他自己没点开/已经消失"的类目**
   * （stages.advice.query），绝不来自平台当前主推的方向——否则就成了替平台做推荐。
   */
  const SEARCH_BASE = "https://search.bilibili.com/all?keyword=";
  function adviceOfSheet(sheet) {
    const a = sheet?.advice ?? null;
    if (!a || !a.text) return null;
    // 这条建议仍由 stages.adviceOf 按 main_type / 未点开 / 消失类目生成；它不是模型事件结论。
    // 显式带 basis，界面必须把它标成“按情况类型”的建议，不能混进上方的事件结论。
    const out = { action: a.action ?? null, text: a.text, basis: "main_type" };
    if (a.action === "search" && typeof a.query === "string" && a.query) {
      out.search = { query: a.query, url: SEARCH_BASE + encodeURIComponent(a.query) };
    }
    return out;
  }

  function pendingExpression(sheet = null, sufficiency = null) {
    // 概览是本地组装的（不靠模型），所以解读还在生成时也先把「现在可以做什么」
    // 交给前端——否则用户会对着「建议正在生成」等一整轮模型，明明本地已经有内容。
    const overview = sheet?.overview ?? null;
    return {
      available: false,
      reason: "pending",
      ...(sufficiency ? { analysis_state: sufficiency.state, blockers: sufficiency.blockers } : {}),
      pending: true,
      readout: [],
      evidence: [],
      overview,
      model: express?.model ?? null,
      cached: false,
      attempts: null,
      dropped: [],
      coverage_missing: [],
      judgement_missing: [],
      overview_ok: !!overview,
    };
  }

  /** 事实单身份：任何结论/数字/计划变化都要重算。 */
  function sheetKey(sheet) {
    return sha1(JSON.stringify({ v: EXPRESS_JOIN_VERSION, sheet }));
  }

  /**
   * 事实单的**实质内容**：只认"哪几条结论成立、谁进主结论、主类型与对照关系"，
   * 不认数字。数字随时钟和数据落库小幅变动（可见时长累积、窗口边界推移），
   * 但写出来的话是同一句——按 key 判会把这种抖动当成"数据变了"，反复调模型。
   */
  function signatureOf(sheet) {
    const verdict = sheet?.stages?.verdict ?? {};
    return sha1(JSON.stringify({
      v: EXPRESS_JOIN_VERSION,
      claims: (sheet?.claims ?? []).map((c) => c.id + ":" + c.state + ":" + c.tier),
      main: (sheet?.judgements?.main ?? []).map((j) => j.id),
      type: sheet?.main_type ?? null,
      mech: verdict.mechanism_ok === true,
      relation: sheet?.stages?.contrast?.relation ?? null,
      unopened: (sheet?.unopened ?? []).map((x) => (x && x.cat) || x),
    }));
  }

  /**
   * 表述层：有 Key 时当成后台任务，最多等 inlineWaitMs；没算好就先回 pending。
   * 没有可用模型 / 没有结论时不做后台任务，直接拿真实原因（不涉及网络）。
   *
   * @param {boolean} fresh true = 用户主动要新的：丢掉这份数据上的旧结论并重新生成。
   */
  async function expressFor(sheet, inlineWaitMs, fresh = false) {
    if (!express || !sheet) return null;
    // 没配模型时先走既有的 no_key/no_exit/no_claims 顺序：这不是数据不足，
    // 用户需要知道的是“还没连接模型”，不能被“记录不够”盖掉。
    if (express.available !== true) {
      return shapeExpression(await express.express(sheet));
    }
    const sufficiency = sufficiencyOf(sheet);
    if (sufficiency.state !== "ok") return blockedExpression(sheet, sufficiency);

    const key = sheetKey(sheet);
    const signature = signatureOf(sheet);
    // 诊断：`MINE_DEBUG_SHEET=1` 时把每张事实单的身份打进日志。
    // 用来查"面板明明没变，为什么又调用了一次模型"——同一份数据必须只有一个 key。
    // 平时不打开，不产生日志噪音。
    if (DEBUG_SHEET) log("[mine][sheet] " + key.slice(0, 10) + " sig=" + signature.slice(0, 8) + " fresh=" + fresh + " claims=" + (sheet.claims ?? []).length);
    if (fresh) {
      // 打开面板 / 点刷新：作废这一份数据上**已经完成**的旧结论。
      // 正在生成的那一个不作废也不丢：它本来就是按当前数据算的新结论；
      // 把在途任务删掉会白烧一次调用，先取数的那个视图还永远等不到结果。
      const running = expressJobs.get(key);
      if (!running || running.status !== "running") expressJobs.delete(key);
      lastValue = null;
      try { express.invalidate?.(sheet); } catch { /* 旧版本没有这个方法也不影响 */ }
    }
    let job = expressJobs.get(key) ?? null;
    // 已有同实质内容的在跑任务：复用它，不让不同事实单/数字小抖的请求无限开任务，
    // 也不让另一个 sheet 的任务把当前 sheet 挡成 pending。
    if (!job) {
      for (const candidate of expressJobs.values()) {
        if (candidate.status === "running" && candidate.signature === signature) {
          job = candidate;
          break;
        }
      }
    }
    // 失败了不每次轮询都重打一次模型：隔一分钟再试
    if (job && job.status === "done" && (job.value?.reason === "failed" || job.value?.reason === "noncompliant")
      && now() - (job.at ?? 0) > EXPRESS_RETRY_MS) {
      job = null;
    }
    if (!job) {
      // 最近一次结论与这次实质相同（只是数字动了几条）→ 直接复用，不再调模型。
      //    复用时会带上那次算出来的依据文本；它与当前数字的差别在一条两条的量级，
      //    真正的变化（结论翻面、主类型变了）走不进这条分支。
      if (lastValue && lastValue.signature === signature && now() - lastValue.at < EXPRESS_REUSE_MS) {
        // 概览是本地的，按当前事实单重给；四段话与依据沿用上一次（差别只在一条两条数字）。
        return shapeExpression({ ...lastValue.value, overview: sheet.overview ?? lastValue.value.overview ?? null, cached: true }, sufficiency);
      }
      if (expressJobs.size >= EXPRESS_JOB_MAX) expressJobs.delete(expressJobs.keys().next().value);
      const jobGen = resetGen;
      const promise = express.express(sheet).catch((e) => {
        log("[mine] expression failed", e && e.message);
        return { available: false, reason: "failed", readout: [], evidence: [], overview: null, dropped: [], coverageMissing: [] };
      });
      job = { status: "running", promise, at: now(), value: null, signature };
      expressJobs.set(key, job);
      promise.then((value) => {
        job.value = value;
        job.status = "done";
        job.at = now();
        // 这一代已经被清空作废：结论照常交给还在等的请求，但不再写回复用缓存。
        if (jobGen === resetGen && value && value.available) lastValue = { at: now(), signature, value };
      });
    }
    if (job.status === "done") return shapeExpression(job.value, sufficiency);

    const raced = await raceWith(job.promise, inlineWaitMs);
    if (raced) return shapeExpression(raced, sufficiency);
    return pendingExpression(sheet, sufficiency);
  }

  /**
   * 面板 profile：判定层结果 + 表述层三块。
   * 不再返回 conclusion / display / discourse / overview / verdict / speech 等旧字段。
   *
   * @param {string} runId
   * @param {{fresh?:boolean}} [options] fresh=true 时表述层重新生成（打开面板 / 手动刷新）。
   */
  async function buildProfile(runId, options = {}) {
    const data = readInputs(runId);

    const profile = {
      config_hash: configHash,
      taxonomy_version: taxonomyVersion,
      // 统计范围（2026-12-18）：用户真实数据来自本机，且当前没有 B 站账号标识。
      // 只披露范围，不新增账号采集；同一数据目录下多个账号的记录不能被此接口区分。
      scope: {
        window_days: WINDOW_DAYS,
        runs: "all",
        account: "not_separated",
        account_note: "本机最近 30 天、跨全部运行记录合并分析；不采集 B 站账号标识，同一数据目录下的多个账号会合并。",
      },
      ai: {
        enabled: true,
        mode: express ? (express.available ? "live" : "degraded") : "local",
        has_key: express?.available === true,
        model: express?.model ?? null,
      },
    };

    const models = modelsFor({
      items: data.items, impressions: data.impressions, opens: data.opens, plays: data.plays,
      searches: data.searches, goal: data.goal, at: data.run.now, goalHistory: data.goalHistory,
    });

    if (!models) {
      profile.models_version = null;
      profile.event_report = null;
      profile.conclusion = null;
      profile.expression = { available: false, reason: "no_facts", readout: [], evidence: [], overview: null, dropped: [], coverage_missing: [] };
      return profile;
    }

    // 版本号仍是 v1：本次只**新增**字段（intent_form / attribution）与两个差距键，
    // 没有改既有字段的含义。升 v2 会打破 `tests/stream-analysis/server.test.js` 里写死的
    // `models_version === "newlogic/v1"` 断言，而测试由用户维护——留 v1，差异写进 CONTRACT。
    profile.models_version = "newlogic/v1";
    profile.gaps = models.gaps;
    profile.forms = models.forms;
    profile.supply = models.supply;
    profile.claims = models.claims;
    profile.platform = Array.isArray(models.platform) ? models.platform : [];
    profile.combined = Array.isArray(models.combined) ? models.combined : [];
    profile.facts = models.facts ?? null;
    // 2026-12-12（M13/M14）：意图落差与归因。只增字段，不动既有字段。
    profile.intent_form = models.intentForm ?? null;
    profile.attribution = models.attribution ?? null;
    // 目标只剩意图：进度 / 差距分项 / 规范三态都随输入减法删除（台账 19 号）。
    profile.goal = {
      present: !!data.goal,
      intent_mode: models.intent?.mode ?? null,
      versions: models.intent?.versions ?? 0,
    };
    profile.uncalibrated = Array.isArray(models.diagnostics?.uncalibrated) ? models.diagnostics.uncalibrated : [];

    const sheet = buildFactSheet(models, { conclusionContract: true });
    // 模型事件报告（2026-12-18）：区别于 stages 里的记录条件。它是本地投影，
    // 不经过模型，也不参与第④段结论契约；界面据此先列“实际判出的事件”。
    profile.event_report = sheet.event_report ?? null;
    // 结论对象只来自实际模型事件；情况类型随行但不充当结论。
    profile.conclusion = sheet.event_conclusion ?? null;
    // 2026-12-12（四步改造）：建议由**本地**拼（`stages.advice`），走前端唯一的建议出口
    // `profile.advice.action === "search"` + `profile.advice.search.{url,query}`（panel.js:344–351）。
    // 注意同名不同义：`buildBallModels` 里的 `advice` 是打断限流配置（cooldown / per_session），
    // 这里是建议内容；两者不在同一个响应对象里，但名字一样，改动前先确认是哪一个。
    profile.advice = adviceOfSheet(sheet);
    profile.expression = await expressFor(sheet, EXPRESS_INLINE_WAIT_MS, options.fresh === true);
    return profile;
  }

  /**
   * 新逻辑下的球：条目级前瞻（D8）+ 策略（D9）。
   *
   * 2026-12-12（输入减法）：D8 的判据是"这一条与用户写下的目标是否一致"，而目标侧现在只剩
   * 一个意图名（5 个值），没有任何可观测的形态判据 —— 保留一个恒为 abstain 的判据只会假装
   * 我们还在判断。因此前瞻与四个动作一起删除，本接口保留外壳（字段齐全、值为 null），
   * 前端不需要改：拿不到 ball 就不显示建议。
   * 补回计划见 counter/建模/19_输入减法台账.md（G-1 意图 → 形态预期 + G-2 归因链）。
   */
  async function buildBallModels(runId, currentBvid = null) {
    const startedAt = now();
    // 2026-12-15：条目级前瞻已删除，ball 恒为 null；不再为一条恒 null 的响应做
    // 全表 getItems() + getImpressions()（之前视频页每 1.2 秒轮询都做一次）。
    let goal = null;
    try {
      goal = typeof getGoal === "function" ? getGoal() : null;
    } catch (e) {
      log("[mine] goal read failed", e && e.message);
    }
    const advice = baseline ? {
      ball_min_visible_ms: baseline.BALL_MIN_VISIBLE_MS,
      cooldown_h: baseline.ADVICE_COOLDOWN_H,
      per_session_max: baseline.ADVICE_PER_SESSION_MAX,
      min_gap_s: baseline.ADVICE_MIN_GAP_S,
    } : null;
    return {
      ok: true,
      module: "mine",
      run_id: runId,
      at: now(),
      internal: true,
      // 前瞻已删除：ball 恒为 null（外观映射拿不到值就不显示）。
      ball: null,
      verdict: null,
      prospective: null,
      strategy: null,
      match: null,
      advice,
      ball_min_visible_ms: null,
      // 诊断字段保留形状；不再为它读库，值恒 null。
      samples: { impressions: null, gazed: null, known_rate: null },
      baseline_version: baseline?.VERSION ?? null,
      goal_present: !!goal,
      reference: currentBvid ? String(currentBvid) : null,
      took_ms: now() - startedAt,
    };
  }

  /** 清空数据后清掉内存状态（在途任务的结果不再写回复用缓存）。 */
  function resetState() {
    resetGen += 1;
    expressJobs.clear();
    lastValue = null;
  }

  return { buildProfile, buildBallModels, resetState };
}
