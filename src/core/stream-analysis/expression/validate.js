// 表述层校验器：模型文本一律视为不可信输入。
//
// 职责：只做"能不能用"的判定，不改写、不补句、不补模板。
// 任何一条不过 → 记 dropped（只进诊断），由调用方决定重试或降级为"没生成出来"。

import {
  hasDigit, hitInternal, hitBanned, hasCausal, hasPresumptive, hasHedge,
  hasConnective, splitSentences, ACTION_WORDS,
} from "./vocab.js";
import { numberTokens } from "./format.js";

const MAX_READOUT = 4;
const MAX_EVIDENCE = 8;

/** 该结论允许出现的数字：它自己所有 stat 的数字并集。 */
function claimNumbers(entry) {
  const set = new Set();
  for (const s of entry.stats ?? []) for (const t of s.tokens ?? []) set.add(t);
  return set;
}

/** 整张事实单允许出现的数字（含概览里的覆盖/判据数字）。 */
function sheetNumbers(sheet) {
  const set = new Set();
  for (const c of sheet.claims ?? []) for (const s of c.stats ?? []) for (const t of s.tokens ?? []) set.add(t);
  for (const c of sheet.coverage ?? []) for (const t of numberTokens(c.text)) set.add(t);
  for (const t of numberTokens(sheet.normative?.text)) set.add(t);
  if (isNum(sheet.plan?.budget_min)) set.add(String(Math.round(sheet.plan.budget_min)));
  if (isNum(sheet.plan?.horizon_days)) set.add(String(Math.round(sheet.plan.horizon_days)));
  return set;
}

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const FORBID_ADVICE = /应该|必须|建议你(改|调整|修改|降低|提高)|少看|多看|别看了/;

/** 解读里允许出现的数字：只来自"名字"（类目名、关键词、判据原文、排除项）。 */
function nameDigits(sheet) {
  const set = new Set();
  const add = (s) => { for (const d of String(s ?? "").matchAll(/[0-9]+/g)) set.add(d[0]); };
  for (const c of sheet.coverage ?? []) add(c.cat);
  for (const d of sheet.plan?.dirs ?? []) add(d);
  for (const k of sheet.plan?.keywords ?? []) add(k);
  for (const e of sheet.plan?.exclude ?? []) add(e);
  add(sheet.plan?.done_text);
  return set;
}

function cleanText(value) {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
}

/**
 * 校验并归一化模型输出。
 * @param {object} bundle 模型 JSON
 * @param {object} sheet  事实单
 * @returns {{available:boolean, readout:Array<string>, evidence:Array, overview:object|null, dropped:Array, coverageMissing:Array}}
 */
export function validateBundle(bundle, sheet) {
  const dropped = [];
  const ids = new Set((sheet?.claims ?? []).map((c) => c.id));
  if (!bundle || typeof bundle !== "object") {
    return { available: false, readout: [], evidence: [], overview: null, dropped: [{ where: "bundle", why: "not_object" }], coverageMissing: [...ids] };
  }

  // ---------- 解读 ----------
  const readout = [];
  const nameNums = nameDigits(sheet);
  const rawReadout = Array.isArray(bundle.readout) ? bundle.readout.slice(0, MAX_READOUT) : [];
  for (const [i, para] of rawReadout.entries()) {
    const text = cleanText(para);
    if (!text) { dropped.push({ where: "readout[" + i + "]", why: "empty" }); continue; }
    const outsideDigits = numberTokens(text).filter((t) => !nameNums.has(t));
    if (outsideDigits.length) { dropped.push({ where: "readout[" + i + "]", why: "digit:" + outsideDigits[0] }); continue; }
    const internal = hitInternal(text);
    if (internal) { dropped.push({ where: "readout[" + i + "]", why: "internal:" + internal }); continue; }
    const banned = hitBanned(text);
    if (banned) { dropped.push({ where: "readout[" + i + "]", why: "banned:" + banned }); continue; }
    if (hasCausal(text)) { dropped.push({ where: "readout[" + i + "]", why: "causal" }); continue; }
    if (hasPresumptive(text)) { dropped.push({ where: "readout[" + i + "]", why: "presumptive" }); continue; }
    // ≥2 句必须有连接词，否则就是把句子并排堆着（旧版"清单感"的根因）
    if (splitSentences(text).length >= 2 && !hasConnective(text)) {
      dropped.push({ where: "readout[" + i + "]", why: "no_connective" });
      continue;
    }
    readout.push(text);
  }

  // 覆盖：模型自报提了哪些结论
  const declared = Array.isArray(bundle.readout_claims)
    ? bundle.readout_claims.filter((id) => typeof id === "string" && ids.has(id))
    : [];
  const declaredSet = new Set(declared);
  const coverageMissing = [...ids].filter((id) => !declaredSet.has(id));

  // ---------- 依据 ----------
  const evidence = [];
  const usedClaims = new Set();
  const byId = new Map((sheet?.claims ?? []).map((c) => [c.id, c]));
  const allowedAll = sheetNumbers(sheet);
  for (const [i, item] of (Array.isArray(bundle.evidence) ? bundle.evidence : []).slice(0, MAX_EVIDENCE).entries()) {
    const claimId = typeof item?.claim_id === "string" ? item.claim_id : "";
    const text = cleanText(item?.text);
    const entry = byId.get(claimId);
    if (!entry) { dropped.push({ where: "evidence[" + i + "]", why: "unknown_claim" }); continue; }
    if (!text) { dropped.push({ where: "evidence[" + i + "]", why: "empty" }); continue; }
    if (usedClaims.has(claimId)) { dropped.push({ where: "evidence[" + i + "]", why: "duplicate_claim" }); continue; }
    const banned = hitBanned(text);
    if (banned) { dropped.push({ where: "evidence[" + i + "]", why: "banned:" + banned }); continue; }
    if (hasCausal(text)) { dropped.push({ where: "evidence[" + i + "]", why: "causal" }); continue; }
    if (hasPresumptive(text)) { dropped.push({ where: "evidence[" + i + "]", why: "presumptive" }); continue; }
    const internal = hitInternal(text);
    if (internal) { dropped.push({ where: "evidence[" + i + "]", why: "internal:" + internal }); continue; }
    // 强度不许被改软
    if (entry.strength === "on" && hasHedge(text)) { dropped.push({ where: "evidence[" + i + "]", why: "strength_softened" }); continue; }
    // 数字：必须来自该结论自己的 stat，且至少完整用到一条 stat（防止"只挑一个数字说"）
    const tokens = numberTokens(text);
    const own = claimNumbers(entry);
    const outside = tokens.filter((t) => !own.has(t));
    if (outside.length) { dropped.push({ where: "evidence[" + i + "]", why: "foreign_number:" + outside[0] }); continue; }
    const statOk = (entry.stats ?? []).some((s) => (s.tokens ?? []).length
      ? (s.tokens ?? []).every((t) => tokens.includes(t))
      : text.includes(s.text));
    if (!statOk) { dropped.push({ where: "evidence[" + i + "]", why: "no_stat_used" }); continue; }
    evidence.push({ claim_id: claimId, text });
    usedClaims.add(claimId);
  }

  // 依据必须对应"解读里提过的结论"，且提过的结论必须有依据（没有依据就不许说）
  const orphan = evidence.filter((e) => !declaredSet.has(e.claim_id));
  if (orphan.length) {
    for (const o of orphan) dropped.push({ where: "evidence:" + o.claim_id, why: "not_in_readout" });
  }
  const missingEvidence = [...declaredSet].filter((id) => !usedClaims.has(id));
  for (const id of missingEvidence) dropped.push({ where: "evidence:" + id, why: "missing_evidence" });

  // ---------- 概览 ----------
  let overview = null;
  const ov = bundle.overview && typeof bundle.overview === "object" ? bundle.overview : null;
  if (ov) {
    const fields = {};
    let bad = null;
    for (const key of ["headline", "basis", "direction", "criteria"]) {
      const text = cleanText(ov[key]);
      if (!text) continue;
      const authored = key === "headline" || key === "basis";
      if (authored) {
        if (hitBanned(text)) { bad = "banned:" + hitBanned(text); break; }
        if (hasCausal(text)) { bad = "causal"; break; }
        if (FORBID_ADVICE.test(text)) { bad = "advice"; break; }
      }
      const outside = numberTokens(text).filter((t) => !allowedAll.has(t));
      if (outside.length) { bad = "foreign_number:" + outside[0]; break; }
      fields[key] = text;
    }
    const action = sheet?.advice?.action ?? null;
    if (!bad && fields.headline) {
      if (!action) bad = "no_action_but_headline";
      else if (!ACTION_WORDS.some((w) => fields.headline.includes(w))) bad = "no_action_word";
      // 与解读矛盾：解读里说了方向对不上，概览却让"继续"
      if (!bad && action === "continue" && declaredSet.has("C01")) bad = "contradicts_readout";
    }
    // 判据有明确说法时，"按你写的判据"这块不能空着（用户要能对上自己写的东西）
    if (!bad && sheet?.normative?.text && !fields.criteria) bad = "missing_criteria";
    if (bad) dropped.push({ where: "overview", why: bad });
    else overview = fields;
  }

  const overviewBad = dropped.some((d) => d.where === "overview");
  const available = readout.length > 0 && evidence.length > 0 && coverageMissing.length === 0
    && !overviewBad && missingEvidence.length === 0 && orphan.length === 0;
  return { available, readout, evidence, overview, dropped, coverageMissing };
}
