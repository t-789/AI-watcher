// mine 摄入层：把扩展上报的原始 JSON 归一化成库表行。
// 只做校验与整形，不做判断（判断在 core）。

import { createHash } from "node:crypto";
import { parsePublishTime } from "../../core/stream-analysis/pubdate.js";

const BVID = /^BV[0-9A-Za-z]{10,}$/;
const MAX_ITEMS = 200;
const MAX_EVENTS = 400;
const MAX_TEXT = 300;

export class IngestError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
    this.code = "BAD_INGEST";
  }
}

const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const num = (v) => {
  const n = typeof v === "string" ? Number(v.replace(/[^\d.]/g, "")) : v;
  return isNum(n) ? n : null;
};
const str = (v, max = MAX_TEXT) => {
  if (v == null) return null;
  const s = String(v).replace(/\s+/g, " ").trim();
  return s ? s.slice(0, max) : null;
};
const sha1 = (s) => createHash("sha1").update(s).digest("hex");

/** 从 bvid 或 URL 里取 bvid；取不到返回 null。 */
export function bvidOf(input) {
  const raw = String(input ?? "");
  if (BVID.test(raw)) return raw;
  const m = raw.match(/(BV[0-9A-Za-z]{10,})/);
  return m ? m[1] : null;
}

/**
 * 归一化一次上报。
 * @param {object} body 扩展发来的原始体
 * @param {{runId:string, now:number, classifier:object, taxonomyVersion:number}} ctx
 */
export function normalizeIngest(body, ctx) {
  if (!body || typeof body !== "object") throw new IngestError("请求体必须是对象");
  const sessionId = str(body.session_id, 80);
  if (!sessionId) throw new IngestError("缺少 session_id");
  const pageContext = str(body.page_context, 20) ?? "home";
  const visitSeq = Number.isSafeInteger(body.visit_seq) && body.visit_seq > 0 ? body.visit_seq : null;
  const at = isNum(body.observed_at) ? body.observed_at : ctx.now;

  const items = [];
  const seenItem = new Set();
  for (const raw of (Array.isArray(body.items) ? body.items : []).slice(0, MAX_ITEMS)) {
    const bvid = bvidOf(raw?.bvid) ?? bvidOf(raw?.url);
    if (!bvid || seenItem.has(bvid)) continue;
    seenItem.add(bvid);
    const pubdateRaw = str(raw?.pubdate_raw, 40);
    const tid = num(raw?.tid);
    const tidV2 = num(raw?.tid_v2);
    const title = str(raw?.title, 200);
    const upName = str(raw?.up_name, 80);
    let cls = ctx.classifier.classify({ tid, tid_v2: tidV2, tname: str(raw?.tname, 40) });
    // 第三层兜底：标题推断（来源标 inferred、置信度低、后续会被分区号补全覆盖）
    if (!cls.cat_l1 && ctx.inferencer && (title || upName)) {
      const guess = ctx.inferencer.infer({ title, upName });
      if (guess.cat_l1) cls = { cat_l1: guess.cat_l1, cat_source: "inferred", cat_conf: guess.cat_conf };
    }
    // 第四层：静态权重表（字 n-gram 线性打分）。只在前面都没结论时用，低于门槛仍算未知。
    if (!cls.cat_l1 && ctx.textModel && title) {
      const guess = ctx.textModel.classify({ title, upName });
      if (guess.cat_l1) cls = { cat_l1: guess.cat_l1, cat_source: "inferred", cat_conf: guess.conf };
    }
    items.push({
      bvid,
      url: str(raw?.url, 200),
      title,
      up_mid: raw?.up_mid != null ? String(raw.up_mid).slice(0, 40) : null,
      up_name: upName,
      duration_s: num(raw?.duration_s),
      view_count: num(raw?.view_count),
      danmaku_count: num(raw?.danmaku_count),
      pubdate_raw: pubdateRaw,
      pubdate_ts: parsePublishTime(pubdateRaw, ctx.now),
      is_ad: raw?.is_ad ? 1 : 0,
      cat_tid: tid,
      cat_tid_v2: tidV2,
      cat_l1: cls.cat_l1,
      cat_source: cls.cat_source,
      cat_conf: cls.cat_conf,
      taxonomy_version: ctx.taxonomyVersion,
      status: "ok",
    });
  }

  const events = [];
  const plays = [];
  const byEventId = new Map();

  const pushEvent = (row) => {
    const prev = byEventId.get(row.event_id);
    if (!prev) {
      byEventId.set(row.event_id, row);
      events.push(row);
    } else if (row.kind === "impression") {
      // 同一批次里的多次结算和跨批次 upsert 一样，保留最大的有效观测值。
      for (const key of ["visible_ms", "visible_ratio", "gazed", "focused"]) {
        if (row[key] != null && (prev[key] == null || row[key] > prev[key])) prev[key] = row[key];
      }
    }
  };

  for (const raw of (Array.isArray(body.events) ? body.events : []).slice(0, MAX_EVENTS)) {
    const kind = str(raw?.kind, 20);
    const when = isNum(raw?.at) ? raw.at : at;
    if (kind === "impression") {
      const bvid = bvidOf(raw?.bvid) ?? bvidOf(raw?.url);
      if (!bvid) continue;
      const entry = Number.isInteger(raw?.entry_index) ? raw.entry_index : 0;
      const eventKey = ["imp", ctx.runId, sessionId, pageContext, bvid, entry];
      if (visitSeq != null) eventKey.push(visitSeq);
      pushEvent({
        // 同一会话里同一条视频在「首页」和「视频页相关推荐」各出现一次 = 两次不同来源的曝光，
        // 去重键必须带 page_context，否则第二次会被当成重复丢掉（组员审查 P1-3）。
        event_id: sha1(eventKey.join("|")),
        run_id: ctx.runId,
        kind: "impression",
        bvid,
        session_id: sessionId,
        page_context: pageContext,
        at: when,
        visible_ms: num(raw?.visible_ms),
        visible_ratio: num(raw?.visible_ratio),
        gazed: raw?.gazed ? 1 : 0,
        focused: raw?.focused === false ? 0 : 1,
        rank: Number.isInteger(raw?.rank) ? raw.rank : null,
        entry_index: entry,
      });
    } else if (kind === "open") {
      const bvid = bvidOf(raw?.bvid) ?? bvidOf(raw?.url);
      if (!bvid) continue;
      pushEvent({
        event_id: sha1(["open", ctx.runId, sessionId, bvid, Math.floor(when / 1000)].join("|")),
        run_id: ctx.runId,
        kind: "open",
        bvid,
        session_id: sessionId,
        page_context: pageContext,
        at: when,
      });
    } else if (kind === "search") {
      const keyword = str(raw?.keyword, 60);
      if (!keyword) continue;
      pushEvent({
        event_id: sha1(["search", ctx.runId, sessionId, keyword, Math.floor(when / 1000)].join("|")),
        run_id: ctx.runId,
        kind: "search",
        session_id: sessionId,
        page_context: "search",
        at: when,
        keyword,
      });
    } else if (kind === "play") {
      const bvid = bvidOf(raw?.bvid) ?? bvidOf(raw?.url);
      if (!bvid) continue;
      plays.push({
        run_id: ctx.runId,
        session_id: sessionId,
        bvid,
        at: when,
        play_seconds: num(raw?.play_seconds),
        progress_ratio: num(raw?.progress_ratio),
      });
    }
  }

  return { items, events, plays, sessionId, pageContext, at };
}
