// M3 加长观看（投入，不是"看得值"）
//
// 语义（counter/建模/纯模型/M3_加长观看.md ③）：
//   加长观看 = 本条把注意力留住了；它不证明看得值、不证明满意、不证明被平台抓住。
//   三分（任务性 / 被结构接走 / 普通）各自独立条件；"值"这一支恒 unknown（缺口 G-M3-1：回看未采集）。
//
// 与 M2 的不变式（M3 §4.7 ①）：
//   engaged ⇒ visible_ms ≥ FLOOR ∧ play_ms ≥ FLOOR ∧ M2 不会判 short_play
//   —— play_ms ≥ 3000 这一条不可省，否则"4 秒的视频看完 2 秒"会同时"划走"和"加长"。
//
// 纯函数：不读时钟、不联网、不写 console。

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const round4 = (v) => (isNum(v) ? Number(v.toFixed(4)) : null);

function isSeen(e, B) {
  if (!e || e.gazed !== true) return false;
  if (!isNum(e.visible_ms) || e.visible_ms <= 0) return false;
  if (e.visible_ratio != null && e.visible_ratio < B.VISIBLE_RATIO_MIN) return false;
  if (e.focused === false) return false;
  return true;
}

function isCompleted(e, B) {
  return isNum(e.progress_ratio) && e.progress_ratio >= 1 - B.COMPLETE_TOLERANCE;
}

/**
 * 单条分型（M3 §4.3 第 1 步）。
 * class ∈ engaged | idle_dwell | normal | no_play | no_ratio | unknown
 */
export function classifyEngagement(e, base, B) {
  if (!isSeen(e, B)) return { cls: "unknown", why: "not_seen_or_background" };

  // 「久但没播」不是观看：判"久"要 IDLE_Q 的分位，算不出就只说"没进入播放"。
  if (!e.played) {
    if (base && isNum(e.visible_ms) && isNum(base.q90) && e.visible_ms >= base.q90) {
      return { cls: "idle_dwell", why: "long_no_play" };
    }
    return { cls: "no_play", why: "no_play" };
  }

  // 主路线：相对条目时长的一半（有出处）∧ 两个绝对地板（有出处）。
  if (isNum(e.attention) && e.attention >= B.ATTENTION_MIN) {
    const halfAndSeen = e.attention >= B.ATTENTION_MIN && isNum(e.visible_ms) && e.visible_ms >= B.FLOOR_MS;
    const longEnoughPlay = isNum(e.play_ms) && e.play_ms >= B.PLAY_NEG_STRONG_MS;
    if (halfAndSeen && longEnoughPlay) return { cls: "engaged", why: "attention_ge_half_and_floor" };
    if (halfAndSeen && !longEnoughPlay) return { cls: "unknown", why: "play_shorter_than_floor" };
    return { cls: "normal", why: "below_half" };
  }

  // 备用路线：个体分位（ENGAGE_Q）。算不出 attention 时才走这里。
  // 不变式 ①（M3 §4.7）对这条路线同样成立：play_ms 也必须过地板，
  // 否则"卡片挂了 6 秒但只播了 4 秒"会被判成 engaged，与 M2 的冲突区打架。
  if (base && isNum(base.q75) && isNum(e.visible_ms)) {
    const longPlay = isNum(e.play_ms) && e.play_ms >= B.PLAY_NEG_STRONG_MS;
    if (e.visible_ms >= base.q75 && e.visible_ms >= B.FLOOR_MS && longPlay) {
      return { cls: "engaged", why: "gt_q75_and_floor" };
    }
    return { cls: "normal", why: longPlay ? "below_q75" : "play_shorter_than_floor" };
  }
  return { cls: "no_ratio", why: "no_attention_no_baseline" };
}

/** 任务性：判据最干净，优先于"被接走"（同一个人同一段时间，两件事不能同时说）。 */
function isTask(e, facts) {
  if (facts.goal?.intent_mode === "directed") return true;
  if (!e.cat_l1) return false;
  return (facts.searches ?? []).some(
    (s) => s.query && (e.cat_l1 === s.query || (e.title && e.title.includes(s.query))),
  );
}

/** 被结构接走：投入 ∧ 未完成 ∧ 紧接着 CHAIN_K 条同类也投入。 */
function chainRun(records, i, B, complete) {
  let run = 0;
  for (let j = i + 1; j < records.length; j += 1) {
    const r = records[j];
    if (r.cat_l1 && r.cat_l1 === records[i].cat_l1 && r.cls === "engaged" && !complete(r)) run += 1;
    else break;
  }
  return run;
}

/**
 * M3 总装。
 * @param {object} facts
 * @param {object} feats
 * @param {object} B baseline（冻结）
 */
export function judgeDwell(facts, feats, B) {
  const exposures = facts.exposures ?? [];
  if (exposures.length === 0) {
    return {
      module: "M3",
      verdict: "unknown",
      why: "empty",
      subclass: null,
      worth: { verdict: "unknown", why: "no_active_signal" },
      counts: { n_engaged: 0, n_completed: 0, n_idle: 0, n_no_play: 0, n_total: 0 },
      rates: { complete_ratio: null, chain_run_max: 0 },
      evidence_keys: ["facts.exposures"],
    };
  }

  // 个体基线：取本次窗口自身的可见时长分布（跨 run 历史未进入内部层，见工作日志 §5 A15）。
  const base = { q75: feats.dwell?.q75 ?? null, q90: feats.dwell?.q90 ?? null, n: feats.dwell?.n ?? 0 };
  const records = exposures.map((e) => ({ ...e, ...classifyEngagement(e, base, B) }));

  // 自动连播疑似：相邻两条播放起始间隔 < AUTOPLAY_GAP_MS 连续出现 → 该条归属不可信。
  const gap = B.AUTOPLAY_GAP_MS;
  let autoplay = 0;
  for (let i = 2; i < records.length; i += 1) {
    const a = records[i].at;
    const b = records[i - 1].at;
    const c = records[i - 2].at;
    if (isNum(a) && isNum(b) && isNum(c) && a - b < gap && b - c < gap) {
      if (records[i].cls === "engaged") autoplay += 1;
      records[i] = { ...records[i], cls: "unknown", why: "autoplay_suspect" };
    }
  }

  const engaged = records.filter((r) => r.cls === "engaged");
  const completed = records.filter((r) => isCompleted(r, B));
  const complete = (r) => isCompleted(r, B);

  const counts = {
    n_engaged: engaged.length,
    n_completed: completed.length,
    n_idle: records.filter((r) => r.cls === "idle_dwell").length,
    n_no_play: records.filter((r) => r.cls === "no_play").length,
    n_total: records.length,
  };
  const rates = {
    complete_ratio: engaged.length ? round4(engaged.filter(complete).length / engaged.length) : null,
    chain_run_max: 0,
  };

  if (engaged.length === 0) {
    return {
      module: "M3",
      verdict: "unknown",
      why: "no_engaged_item",
      subclass: null,
      worth: { verdict: "unknown", why: "no_active_signal" },
      counts,
      rates,
      autoplay_suspect: autoplay,
      evidence_keys: ["facts.exposures[].attention", "facts.exposures[].visible_ms"],
    };
  }

  // 单条输出：最久的那一条（同值按 bvid 升序，保证稳定）。
  let bestIdx = 0;
  for (let i = 1; i < engaged.length; i += 1) {
    const a = engaged[i];
    const b = engaged[bestIdx];
    if ((a.visible_ms ?? 0) > (b.visible_ms ?? 0) || ((a.visible_ms ?? 0) === (b.visible_ms ?? 0) && a.bvid < b.bvid)) {
      bestIdx = i;
    }
  }
  const top = engaged[bestIdx];
  const run = chainRun(engaged, bestIdx, B, complete);
  rates.chain_run_max = run;

  const task = isTask(top, facts);
  const chained = !complete(top) && run >= B.CHAIN_K;
  const subclass = task ? "task" : chained ? "chained" : "plain";

  return {
    module: "M3",
    verdict: "engaged",
    // 最想说的那一档（"看得值"）**恒为 unknown**：缺"再次主动进入"的采集。
    worth: { verdict: "unknown", why: "no_active_signal" },
    subclass,
    top: { bvid: top.bvid, cat_l1: top.cat_l1, visible_ms: top.visible_ms, attention: round4(top.attention) },
    counts,
    rates,
    autoplay_suspect: autoplay,
    why: "route=attention_half",
    evidence_keys: [
      "facts.exposures[].attention",
      "facts.exposures[].play_ms",
      "facts.exposures[].progress_ratio",
      "baseline.CHAIN_K=" + B.CHAIN_K,
    ],
  };
}
