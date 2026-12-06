// M8 话语层：把「算出来的状态」翻译成**语义单元**，不是句子。
//
// counter/17 §3：SemUnit = { id, claim:{subject,relation,object}, strength, evidence, limits, banned }
//   · claim 结构化，是为了让下一阶段的模型"照着说"而不是"顺着改"；
//   · 每个单元必须能指回至少一个字段或事件，指不回去的不许出现；
//   · limits 至少一条（写不出边界说明我们不知道这句话的边界）；
//   · 禁语命中 → **整单元丢弃，不改写、不补一句**。
//
// 选句顺序（M8 §0.4 合并后，唯一）：
//   N0 → S2 → S1 → P1 → P2 → S3 → S5 → P3 → S4 → P4 → P5 → N1′/N2′/N3′ → N7′
//
// 纯函数：不读时钟、不联网、不写 console；同一状态永远同一套单元（无随机变体）。

import { BANNED_WORDS } from "./models/glue.js";

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const round4 = (v) => (isNum(v) ? Number(v.toFixed(4)) : null);

/** 事件状态 → 强度：全部 on 才"肯定"，有 hint 就是"倾向"。 */
function strengthOf(states) {
  const list = states.filter(Boolean);
  if (list.length === 0) return null;
  if (list.every((s) => s === "on")) return "on";
  return "hint";
}

/** 单元素检查：claim 的任何字符串值命中禁语 → 整单元丢弃。 */
function hitsBanned(unit) {
  const fields = [unit.claim?.subject, unit.claim?.relation, unit.claim?.object, ...(unit.evidence ?? []), ...(unit.limits ?? [])];
  for (const f of fields) {
    if (typeof f !== "string") continue;
    for (const w of BANNED_WORDS) if (f.includes(w)) return w;
  }
  return null;
}

function unit(id, claim, strength, evidence, limits) {
  return {
    id,
    claim,
    strength,
    evidence: [...evidence],
    limits: [...limits],
    banned: [...BANNED_WORDS],
  };
}

/**
 * 生成话语单元。
 * @param {object} facts
 * @param {object} feats
 * @param {object} verdicts { verdict, withdraw, dwell, align, mismatch, options, text, glue, events }
 * @param {object} B baseline
 * @returns {Array<object>} SemUnit[]（按固定优先级排好；调用方按 NARRATIVE_MAX 取正文）
 */
export function buildDiscourse(facts, feats, verdicts, B) {
  const verdict = verdicts?.verdict ?? null;
  const align = verdicts?.align ?? null;
  const options = verdicts?.options ?? null;
  const text = verdicts?.text ?? null;
  const glue = verdicts?.glue ?? null;
  const events = new Map((verdicts?.events ?? []).map((e) => [e.id, e.state]));

  const sample = feats?.quality?.samples ?? 0;
  const windowDays = glue?.window?.days ?? null;
  const limitsBase = [
    "只覆盖本次窗口的 " + String(sample) + " 条曝光" + (isNum(windowDays) ? "（约 " + String(Math.max(0, Math.round(windowDays))) + " 天）" : ""),
    "平台侧只统计" + (facts?.platform?.main_context === "video_related" ? "视频页相关推荐" : "首页推荐") + "，搜索单独计数",
    "样本与归类率不足时不出结论",
  ];
  const optLimits = [
    "只说选项口径（C1–C6），不解释文本框内容",
    ...limitsBase,
  ];

  // ---------- N0：任一闸门不过 ----------
  if (verdict && verdict.state === "abstain") {
    const reasons = new Set(["no_goal", "low_known_rate", "fresh_goal", "insufficient_samples", "no_content_signal", "no_signals", "excluded"]);
    const reason = String(verdict.reason ?? "no_signals");
    const isGate = [...reasons].some((r) => reason.startsWith(r));
    return [
      unit(
        "N0",
        { subject: "记录", relation: isGate ? "还看不出方向" : "这一项判不了", object: null },
        "hint",
        ["verdict.state=abstain", "verdict.reason=" + reason, ...((verdict.evidence ?? []).slice(0, 3))],
        ["缺口未补齐前不解释原因以外的内容", "判不了 ≠ 没问题（没有具体目标恰恰最需要被指出判不了）"],
      ),
    ];
  }

  const out = [];
  const push = (u) => {
    if (!u) return;
    if (!u.evidence || u.evidence.length === 0) return; // 硬断言：没有依据不许说
    if (!u.limits || u.limits.length === 0) return; // 硬断言：没有边界不许说
    if (hitsBanned(u)) return; // 禁语命中 → 整单元丢弃
    out.push(u);
  };

  // ---------- S2 快速划过（E3 / E4） ----------
  const s2 = strengthOf([events.get("E3"), events.get("E4")]);
  if (s2) {
    push(
      unit("S2", { subject: "你", relation: "划得很快", object: "多数没有真的看进去" }, s2, [
        "events.E3=" + String(events.get("E3")),
        "events.E4=" + String(events.get("E4")),
        "feats.open.ratio=" + String(feats?.open?.ratio),
        "feats.skip.rate=" + String(feats?.skip?.rate),
      ], limitsBase),
    );
  }

  // ---------- S1 一直往下翻（E1） ----------
  const s1 = strengthOf([events.get("E1")]);
  if (s1) {
    push(
      unit("S1", { subject: "你", relation: "一直在往下翻", object: "停下来的地方不多" }, s1, [
        "events.E1=" + String(events.get("E1")),
        "feats.window.span_min=" + String(feats?.window?.span_min),
        "feats.play.complete_ratio=" + String(feats?.play?.complete_ratio),
      ], limitsBase),
    );
  }

  // ---------- P1 类目集中（E6 / E19） ----------
  const p1 = strengthOf([events.get("E6"), events.get("E19")]);
  if (p1) {
    push(
      unit("P1", { subject: "平台给你的内容", relation: "集中在很少几类上", object: null }, p1, [
        "events.E6=" + String(events.get("E6")),
        "events.E19=" + String(events.get("E19")),
        "feats.dims.P.main_context=" + String(feats?.dims?.P?.main_context),
        "facts.platform.entropy=" + String(round4(facts.platform?.entropy)),
      ], limitsBase),
    );
  }

  // ---------- P2 重复端上来（E7） ----------
  const p2 = strengthOf([events.get("E7")]);
  if (p2) {
    push(
      unit("P2", { subject: "平台给你的内容", relation: "反复出现", object: "同一条或同一类" }, p2, [
        "events.E7=" + String(events.get("E7")),
        "facts.platform.repeatRate=" + String(round4(facts.platform?.repeatRate)),
        "facts.platform.authorRunMax=" + String(facts.platform?.authorRunMax ?? null),
      ], limitsBase),
    );
  }

  // ---------- S3 越刷越急（E14） ----------
  const s3 = strengthOf([events.get("E14")]);
  if (s3) {
    push(
      unit("S3", { subject: "你", relation: "越到后面切得越快", object: null }, s3, [
        "events.E14=" + String(events.get("E14")),
        "feats.skip.median_pace_s=" + String(feats?.skip?.median_pace_s),
      ], limitsBase),
    );
  }

  // ---------- S5 注意力换向（E13） ----------
  const s5 = strengthOf([events.get("E13")]);
  if (s5) {
    push(
      unit("S5", { subject: "你", relation: "前半段和后半段换了方向", object: null }, s5, [
        "events.E13=" + String(events.get("E13")),
        "feats.attention.entropy=" + String(feats?.attention?.entropy),
      ], limitsBase),
    );
  }

  // ---------- P3 来源集中（E8） ----------
  const p3 = strengthOf([events.get("E8")]);
  if (p3) {
    push(
      unit("P3", { subject: "平台给你的内容", relation: "来自很少的几个作者", object: null }, p3, [
        "events.E8=" + String(events.get("E8")),
        "facts.platform.authorHhi=" + String(round4(facts.platform?.authorHhi)),
      ], limitsBase),
    );
  }

  // ---------- S4 一次比一次久（E18） ----------
  const s4 = strengthOf([events.get("E18")]);
  if (s4) {
    push(
      unit("S4", { subject: "你", relation: "待的时间一次比一次长", object: null }, s4, [
        "events.E18=" + String(events.get("E18")),
        "feats.window.span_min=" + String(feats?.window?.span_min),
      ], limitsBase),
    );
  }

  // ---------- P4 只给大爆款（E10） ----------
  const p4 = strengthOf([events.get("E10")]);
  if (p4) {
    push(
      unit("P4", { subject: "平台给你的内容", relation: "基本是已经很大的爆款", object: null }, p4, [
        "events.E10=" + String(events.get("E10")),
      ], limitsBase),
    );
  }

  // ---------- P5 供给快过观看（E5） ----------
  const p5 = strengthOf([events.get("E5")]);
  if (p5) {
    push(
      unit("P5", { subject: "平台给你的内容", relation: "上新的速度快过你消化的速度", object: null }, p5, [
        "events.E5=" + String(events.get("E5")),
        "feats.skip.median_pace_s=" + String(feats?.skip?.median_pace_s),
      ], limitsBase),
    );
  }

  // ---------- N1′ / N2′ / N3′：只说选项口径，不引用文本类目 ----------
  const motive = options?.motive ?? null;
  if (motive === "skill") {
    push(
      unit("N1", { subject: "你选的是学技能", relation: "能跟着做的内容很少", object: null }, "hint", [
        "options.cards.C3.state=" + String(options?.cards?.C3?.state),
        "options.cards.C3.reason=" + String(options?.cards?.C3?.reason ?? null),
        "feats.dims.P.main_context=" + String(feats?.dims?.P?.main_context),
      ], optLimits),
    );
  }
  if (motive === "relax") {
    push(
      unit("N2", { subject: "你选的是放松", relation: "这段时间你确实看得比较松", object: null }, "hint", [
        "options.cards.C1.state=" + String(options?.cards?.C1?.state),
        "feats.skip.rate=" + String(feats?.skip?.rate),
      ], optLimits),
    );
  }
  if (options?.cards?.C5?.state === "applicable") {
    push(
      unit("N3", { subject: "你选的是少看", relation: "无关且没看进去的内容占了一部分", object: null }, "hint", [
        "options.cards.C5.state=applicable",
        "options.changes.advice_scope=reduce_unrelated",
      ], optLimits),
    );
  }

  // ---------- N7′ 一致（不引用类目） ----------
  if (align?.state === "CONSISTENT") {
    push(
      unit("N7", { subject: "你选的", relation: "和你实际停留的", object: "大致一致" }, "on", [
        "align.state=CONSISTENT",
        "feats.align=" + String(feats.align),
        "baseline.THETA_ALIGN_HI=" + B.THETA_ALIGN_HI,
      ], optLimits),
    );
  }

  // 兜底：一句都没有时给 N0（但不得因此伪造结论）。
  if (out.length === 0) {
    return [
      unit("N0", { subject: "记录", relation: "暂时没有可说的方向", object: null }, "hint", [
        "verdict.state=" + String(verdict?.state ?? "unknown"),
        "events=[]",
      ], ["没有可指回字段的判断，一律不说", ...limitsBase]),
    ];
  }

  // 文本影响力度只作为附注写进第一单元的 limits（让下一阶段知道该说多硬），不做文案。
  if (text && isNum(text.influence) && out[0]) {
    out[0].limits.push("文本影响力度=" + String(text.influence));
  }
  return out;
}
