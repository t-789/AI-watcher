// mine profile 装配：从库里取出本次运行的数据，交给 core 生成可渲染的 profile。
// 这一层只做 I/O 与可选 AI 改写；所有判断都在 core。

import { buildStreamAnalysisProfile } from "../../core/stream-analysis/index.js";
import { buildHistory } from "../../core/stream-analysis/history.js";

/** 把 DB 行整形回 core 认识的形状（is_ad 是 0/1，core 用真值判断）。 */
function itemRowToInput(row) {
  return {
    bvid: row.bvid,
    title: row.title,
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

export function createProfileService({ store, cfg, configHash, taxonomyVersion, llm, now, log = () => {}, getGoal = null }) {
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
    profile.ai = { enabled: !!llm?.enabled, mode: llm?.mode ?? "local", has_key: !!llm?.available };

    // AI 只改措辞，不改判定：conclusion.kind / used / events 一律不动
    if (llm?.enabled) {
      try {
        const joined = await llm.join(profile);
        if (joined && Array.isArray(joined.lines) && joined.lines.length > 0) {
          profile.conclusion = {
            ...profile.conclusion,
            lines: joined.lines,
            source: joined.source ?? "llm",
          };
          profile.ai = { ...profile.ai, mode: joined.degraded ? "degraded" : "live", cached: !!joined.cached, rewritten: joined.rewritten ?? null, total: joined.total ?? null };
        } else {
          profile.ai = { ...profile.ai, mode: "degraded" };
        }
      } catch (e) {
        log("[mine] llm join failed", e && e.message);
        profile.ai = { ...profile.ai, mode: "degraded" };
      }
    }

    return profile;
  };
}
