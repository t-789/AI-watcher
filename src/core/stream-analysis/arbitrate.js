// M7 输出裁决：把 M1–M6 焊成一个决定（唯一入口、唯一顺序、唯一返回）。
//
// 唯一决策顺序（counter/建模/纯模型/M7_输出裁决.md §2，实现即执行顺序，不许调换）：
//   S0 目标闸门 → S1 内容可用性 → S2 划走 → S3 加长观看 → S4 目标对齐 → S5 选项裁决
//
// 冲突裁决（先命中先返回）：
//   S2 强负向 vs S4 一致        → 以 S2 为准（行为证据强于自我报告的匹配）
//   S3 被接走 vs S2 强负向      → 以 S2 为准（接走是结构导致，不是用户选择）
//   S4 不一致 vs S2 未划走      → 不表态（这次会话没给出信号）
//   S5 动机 vs S2/S4            → S2/S4 优先，S5 只调权重
//
// 三态之外没有第四种；"不知道"不显示（不是显示"不知道"）。
// 永不说「值得/不值得」「浪费时间」「你应该少刷」。
//
// 纯函数：不读时钟、不联网、不写 console。

import { classifyExposure } from "./models/withdraw.js";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);

function abstain(reason, extra = {}) {
  return { state: "abstain", reason, evidence: [], decided_by: null, subject: null, conflicts: [], ...extra };
}

/** 当前这条：窗口内最后一次曝光（同 at 按 bvid 升序取最后一条）。 */
export function currentExposure(facts) {
  const list = facts.exposures ?? [];
  if (list.length === 0) return null;
  return list[list.length - 1];
}

/**
 * M7 裁决。
 * @param {object} all { facts, feats, glue, withdraw, dwell, align, mismatch, options, text }
 * @param {object} B baseline
 */
export function arbitrate(all, B) {
  const { facts, feats, glue, withdraw, dwell, align, mismatch, options, text } = all ?? {};
  const verdictEvidence = [];
  const conflicts = [];
  const base = { baseline_version: B.VERSION };

  const goal = facts?.goal ?? null;
  const cur = currentExposure(facts);
  const subject = cur ? { bvid: cur.bvid, cat_l1: cur.cat_l1 } : null;
  const alignState = align?.state ?? "UNKNOWN";

  // 当前这条的分型：直接用 M2 的单条分型函数，保证与 M2 同一口径（不另判一次）。
  const curWithdrawKind = cur ? classifyExposure(cur, B).kind : null;

  // ---------------- S0 目标闸门 ----------------
  if (!goal || !goal.present) {
    return { ...base, ...abstain("no_goal", { evidence: ["facts.goal=null"], decided_by: "S0", subject, conflicts }) };
  }
  verdictEvidence.push("glue.goal.version=" + String(glue?.goal?.version ?? "null"));

  if (!(feats?.quality?.known_rate >= B.CAT_KNOWN_MIN)) {
    return {
      ...base,
      ...abstain("low_known_rate", {
        evidence: ["feats.quality.known_rate=" + String(feats?.quality?.known_rate), "baseline.CAT_KNOWN_MIN=" + B.CAT_KNOWN_MIN],
        decided_by: "S0",
        subject,
        conflicts,
      }),
    };
  }
  verdictEvidence.push("feats.quality.known_rate=" + String(feats?.quality?.known_rate));

  if (glue?.window?.fresh === true) {
    return {
      ...base,
      ...abstain("fresh_goal", {
        evidence: [
          "glue.window.days_effective=" + String(glue?.window?.days_effective),
          "glue.window.fresh_reason=" + String(glue?.window?.fresh_reason),
          "baseline.W_MIN_DAYS=" + B.W_MIN_DAYS,
        ],
        decided_by: "S0",
        subject,
        conflicts,
      }),
    };
  }
  verdictEvidence.push("glue.window.days=" + String(glue?.window?.days));

  // override 分支（C6）：解析不出任何 category 且无 keyword → 退回 abstain(no_goal)，不许猜。
  if (goal.override === true) {
    const conf = text?.conf ?? 0;
    if (conf < B.override_min_conf) {
      return {
        ...base,
        ...abstain("no_goal", {
          evidence: ["text.conf=" + String(conf), "baseline.override_min_conf=" + B.override_min_conf],
          decided_by: "S0",
          subject,
          conflicts,
          override: { state: "insufficient", reason: "no_text" },
        }),
      };
    }
    verdictEvidence.push("text.operator=text_only");
    const excludeHit = cur && cur.cat_l1 && (text?.exclude ?? []).includes(cur.cat_l1);
    if (excludeHit) {
      return {
        ...base,
        ...abstain("excluded", {
          evidence: ["text.exclude包含" + cur.cat_l1],
          decided_by: "S0",
          subject,
          conflicts,
          override: { state: "applicable", operator: "text_only" },
        }),
      };
    }
  }

  // ---------------- S1 内容可用性 ----------------
  const anyCat = (facts.exposures ?? []).some((e) => e.cat_l1);
  const hasKeyword = (text?.keywords ?? []).length > 0;
  if (!anyCat && !hasKeyword) {
    return {
      ...base,
      ...abstain("no_content_signal", {
        evidence: ["facts.exposures[].cat_l1=null", "text.keywords=[]"],
        decided_by: "S1",
        subject,
        conflicts,
      }),
    };
  }
  // 没有链接不是 abstain：只给结论、不给链接。
  const hasUrl = !!(cur && cur.url);
  if (!hasUrl) verdictEvidence.push("facts.current.url=null（只给结论，不给链接）");

  // 命中目标排除项 → 不看（M7 §3「不看」的第二个触发条件）。
  const exclusions = new Set([...(goal.exclusions ?? []), ...(text?.exclude ?? [])]);
  const excluded = cur && (cur.cat_l1 || cur.title)
    ? [...exclusions].some((x) => x && (cur.cat_l1 === x || (cur.title && cur.title.includes(x))))
    : false;

  // ---------------- S2 划走（M2） ----------------
  const strongNegative = curWithdrawKind === "short_play";
  if (strongNegative) verdictEvidence.push("withdraw.current=short_play");
  if (curWithdrawKind === "conflict") {
    // 3–5 秒冲突区：只记事实，不判含义（永不改口）。
    verdictEvidence.push("withdraw.current=conflict（3–5 秒冲突区，只记事实）");
  }
  if (withdraw?.verdict === "negative_weak") {
    verdictEvidence.push("withdraw.post=contact_rate_down,p_after=" + String(withdraw?.rates?.p_after));
  }

  // ---------------- S3 加长观看（M3） ----------------
  const engaged = dwell?.verdict === "engaged" && cur && dwell?.top && dwell.top.bvid === cur.bvid;
  const chained = engaged && dwell?.subclass === "chained";
  if (engaged) verdictEvidence.push("dwell.current=engaged");
  if (chained) verdictEvidence.push("dwell.subclass=chained（内部标记，不对外说）");

  // ---------------- S4 目标对齐（M1） ----------------
  if (isNum(feats?.align)) verdictEvidence.push("feats.align=" + String(feats.align));

  // ---------------- 冲突裁决 ----------------
  if (excluded) {
    if (alignState === "CONSISTENT") conflicts.push({ kept: "exclude", dropped: "S4:consistent", reason: "explicit_exclusion" });
    return {
      ...base,
      state: "skip",
      reason: "ok",
      evidence: [...verdictEvidence, "facts.goal.exclusions命中" + String(cur?.cat_l1 ?? "")],
      decided_by: "S0",
      subject,
      conflicts,
      signals: { withdraw: withdraw?.verdict ?? null, dwell: dwell?.verdict ?? null, align: alignState },
    };
  }

  if (strongNegative) {
    if (alignState === "CONSISTENT") conflicts.push({ kept: "S2:skip", dropped: "S4:consistent", reason: "behaviour_over_match" });
    if (chained) conflicts.push({ kept: "S2:skip", dropped: "S3:chained", reason: "chained_is_structural" });
    return {
      ...base,
      state: "skip",
      reason: "ok",
      evidence: [...verdictEvidence, "baseline.PLAY_NEG_STRONG_MS=" + B.PLAY_NEG_STRONG_MS],
      decided_by: "S2",
      subject,
      conflicts,
      signals: { withdraw: withdraw?.verdict ?? null, dwell: dwell?.verdict ?? null, align: alignState },
    };
  }

  if (alignState === "CONSISTENT") {
    return {
      ...base,
      state: "watch",
      reason: "ok",
      evidence: [...verdictEvidence, "baseline.THETA_ALIGN_HI=" + B.THETA_ALIGN_HI],
      decided_by: "S4",
      subject,
      conflicts,
      signals: { withdraw: withdraw?.verdict ?? null, dwell: dwell?.verdict ?? null, align: alignState },
    };
  }

  if (alignState === "DEVIANT" && !strongNegative) {
    // 不一致但没划走 → 不表态（这次会话没给出信号）。
    conflicts.push({ kept: "abstain", dropped: "S4:deviant", reason: "no_behavioural_signal" });
  }

  // ---------------- S5 选项裁决（只调权重，不改方向） ----------------
  const optionSelected = options?.selected ?? [];
  return {
    ...base,
    ...abstain("no_signals", {
      evidence: [...verdictEvidence, "options.selected=" + optionSelected.join(","), "align.state=" + alignState],
      decided_by: "S5",
      subject,
      conflicts,
      signals: { withdraw: withdraw?.verdict ?? null, dwell: dwell?.verdict ?? null, align: alignState },
      options: { selected: optionSelected, motive: options?.motive ?? null, mode: options?.mode ?? null },
    }),
  };
}

/**
 * 球的取值（M9）：只给外观，不给文字。
 * 本层能算的只有"判定三态 → 外观"与可见时长门槛；抽屉开合、外显开关、冷却次数
 * 属于会话/界面状态，不在内部判定层（见工作日志 §5 A16）。
 */
export function ballOf(verdict, facts, B) {
  if (!verdict || verdict.state === "abstain") return null;
  const cur = currentExposure(facts);
  if (!cur || !isNum(cur.visible_ms) || cur.visible_ms < B.BALL_MIN_VISIBLE_MS) return null;
  if (verdict.state === "watch") return "good";
  if (verdict.state === "skip") return "bad";
  return null;
}
