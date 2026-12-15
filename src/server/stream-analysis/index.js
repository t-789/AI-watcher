// mine 模块入口：把存储、补全、profile、可选 AI 组装成一个可挂载的 HTTP 处理器。
//
// 与主模块的关系（counter/04 §4）：
//   · 同一个 Node 进程（组员只需 npm start 一条命令）
//   · 独立 SQLite 文件（<dataDir>/mine.db），不碰主模块的表
//   · 独立路由前缀 /api/mine/*，在 main.js 里用一层包装分派；app.js 一行不改
//   · 任何异常都被挡在 /api/mine/* 内部，绝不影响主模块的路由

import { join } from "node:path";
import { createHash } from "node:crypto";
import { createStreamAnalysisStore } from "./store.js";
import { loadStreamAnalysisConfig, checkStreamAnalysisConfig, loadBaselineConfig } from "./config.js";
import { loadBaseline } from "../../core/stream-analysis/baseline.js";
import { normalizeIngest, IngestError } from "./ingest.js";
import { createProfileService } from "./profile.js";
import { createExpress } from "./express.js";

const BODY_LIMIT = 1024 * 1024;
const PREFIX = "/api/mine/";

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "content-type",
    "access-control-allow-methods": "GET,POST,OPTIONS",
  });
  res.end(body);
}

async function readJSON(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > BODY_LIMIT) {
      const err = new Error("请求体过大");
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    const err = new Error("请求体不是合法 JSON");
    err.status = 400;
    throw err;
  }
}

/**
 * 创建 mine 模块。
 * @param {object} opts
 *   dataDir   数据目录（mine.db 落在这里，与主库同目录但不同文件）
 *   log       日志函数（默认不输出）
 *   fetchImpl 注入的 fetch（测试用）
 *   now       时间函数（测试用）
 *   configDir 覆盖配置目录（测试用）
 */
export function createStreamAnalysis(opts = {}) {
  const dataDir = opts.dataDir;
  if (!dataDir) throw new TypeError("createStreamAnalysis requires dataDir");
  const log = opts.log ?? (() => {});
  const now = opts.now ?? (() => Date.now());
  // P1-1：主模块的暂停状态（store.config.paused）。暂停期间 mine 一律不写库。
  const isPaused = typeof opts.isPaused === "function" ? opts.isPaused : () => false;
  // 目标来自主模块 store；读失败按未设目标处理
  const getGoal = typeof opts.getGoal === "function" ? opts.getGoal : () => null;
  const ai = opts.ai ?? null;

  let loaded;
  try {
    // 主进程已经把同一份配置用于本地分类时直接复用，避免重复读 2.8MB 的权重表。
    loaded = opts.loadedConfig ?? loadStreamAnalysisConfig(opts.configDir);
  } catch (e) {
    log("[mine] 配置装载失败，mine 模块不启用：" + (e && e.message));
    return null;
  }
  const problems = checkStreamAnalysisConfig(loaded);
  if (problems.length) {
    log("[mine] 配置有问题，mine 模块不启用：" + problems.join("；"));
    return null;
  }

  // 静态基准（M0）：与 thresholds.json 同一 configDir。缺文件 / 缺键 / 取值非法 → 启动即失败，
  // 绝不带着半套阈值跑（counter/18 §3）。装载失败时 mine 模块不启用，主模块不受影响。
  let baseline = null;
  try {
    baseline = loaded.baseline ?? loadBaseline(loadBaselineConfig(opts.configDir));
  } catch (e) {
    log("[mine] 静态基准装载失败，mine 模块不启用：" + (e && e.message));
    return null;
  }
  // 内部判定层开关（counter/18 §9）：STREAM_ANALYSIS_INTERNAL=0 → 跳过新模块，响应与现在完全一致。
  // opts.internal 既接受布尔（测试用）也接受字符串。
  const rawSwitch = opts.internal ?? process.env.STREAM_ANALYSIS_INTERNAL ?? "1";
  const internalEnabled = rawSwitch !== false && String(rawSwitch) !== "0";

  let store;
  try {
    store = createStreamAnalysisStore(join(dataDir, "mine.db"));
  } catch (e) {
    log("[mine] 存储打开失败，mine 模块不启用：" + (e && e.message));
    return null;
  }

  const cfg = {
    ...loaded.cfg,
    taxonomyVersion: loaded.taxonomyVersion,
  };

  // 一次运行 = 一次服务进程生命周期；重启即新 run（不续接半截数据）。
  const existing = store.metaGet("current_run");
  const runId = "run-" + now() + "-" + createHash("sha1").update(String(Math.random())).digest("hex").slice(0, 6);
  const startedAt = now();
  store.metaSet("current_run", runId);
  store.saveRun({
    run_id: runId,
    started_at: startedAt,
    ended_at: null,
    summary: null,
    config_hash: loaded.configHash,
    code_ver: "mine/v1",
    taxonomy_version: loaded.taxonomyVersion,
  });
  if (existing) log("[mine] 新的运行开始，上一个 run: " + existing);

  // AI 开关：默认关闭（counter/08 §1）
  let aiEnabled = store.metaGet("ai_enabled");
  aiEnabled = aiEnabled == null ? !!cfg.ai?.enabled_default : aiEnabled === "1";

  // 表述层（表达层）：事实单 → 解读 / 依据 / 概览。没有 Key 就不工作：
  // 不可用时如实返回 available:false，不生成任何模板句。Key 由 ai.js 那条链路读取，本模块不碰。
  const express = createExpress({
    ai,
    timeoutMs: cfg.ai?.timeout_ms ?? 12000,
    log,
  });
  // 2026-12-12（输入减法）：目标文本的模型解析（M10 / text-llm）整条删除。
  // 用户裁定分析的数据来源是"刷视频的大致目标"（指意图下拉），不是文本框里的字面内容；
  // 文本框只服务概览与推荐，因此分析侧不再有、也不需要任何文本解析器。
  // 台账：counter/建模/19_输入减法台账.md。

  const { buildProfile, buildBallModels, resetState: resetProfileState } = createProfileService({
    store,
    cfg,
    configHash: loaded.configHash,
    taxonomyVersion: loaded.taxonomyVersion,
    express,
    now,
    log,
    getGoal,
    baseline,
  });

  /** 清空数据时同步作废内存里的表述缓存、在途任务和复用值（数据库清理由调用方做）。 */
  function clearExpressionState() {
    try { resetProfileState?.(); } catch { /* 旧版本没有这个函数也不影响 */ }
    try { express._clearCache?.(); } catch { /* 同上 */ }
  }

  async function handleIngest(req, res) {
    const body = await readJSON(req);
    // P1-1 第二道闸：暂停时拒绝写入（采集器那边也会停，这里防重放/防漏网）
    if (isPaused()) {
      json(res, 200, {
        ok: true,
        paused: true,
        accepted: { events: 0, plays: 0 },
        deduped: { events: 0 },
        new_items: 0,
        skipped: "paused",
      });
      return;
    }
    const normalized = normalizeIngest(body, {
      runId,
      now: now(),
      classifier: loaded.classifier,
      inferencer: loaded.inferencer,
      textModel: loaded.textModel,
      taxonomyVersion: loaded.taxonomyVersion,
    });
    const created = store.upsertItems(normalized.items, now());
    const events = store.addEvents(normalized.events);
    const plays = store.upsertPlays(normalized.plays);
    json(res, 200, {
      ok: true,
      run_id: runId,
      accepted: { events: events.accepted, plays },
      deduped: { events: events.deduped },
      new_items: created,
      classify: {
        known: normalized.items.filter((i) => i.cat_l1).length,
        total: normalized.items.length,
      },
    });
  }

  async function handleProfile(req, res) {
    // `?fresh=1`：用户主动要一次新结论（打开「浏览分析」/ 点刷新）。
    // 不带就允许复用上一次的结果——同一份数据被反复请求时，不重复调模型。
    let fresh = false;
    try {
      fresh = new URL(String(req.url ?? "/"), "http://127.0.0.1").searchParams.get("fresh") === "1";
    } catch {
      fresh = false;
    }
    const profile = await buildProfile(runId, { fresh });
    json(res, 200, profile);
  }

  // 悬浮球专用：条目级前瞻（D8）+ 策略（D9），不等说话层。球要按秒级轮询，这条路径必须快。
  async function handleBall(req, res) {
    let bvid = null;
    try {
      bvid = new URL(String(req.url ?? "/"), "http://127.0.0.1").searchParams.get("bvid");
    } catch {
      bvid = null;
    }
    const ball = await buildBallModels(runId, bvid ? String(bvid).trim() : null);
    json(res, 200, ball);
  }

  function handleStatus(_req, res) {
    const stats = store.stats();
    json(res, 200, {
      ok: true,
      module: "mine",
      version: 1,
      run_id: runId,
      started_at: startedAt,
      config_hash: loaded.configHash,
      taxonomy_version: loaded.taxonomyVersion,
      counts: stats,
      // 分区补全已移除（组员审查 P1-2）：不再调用平台接口，分类只靠页面信息 + 标题推断
      enrich: { enabled: false },
      ai: {
        // 表述层始终启用；能不能出字由凭据决定（无 Key 时 available:false，界面只提示连接）。
        enabled: true,
        mode: express.available ? "live" : "degraded",
        model: express.model,
        has_key: express.available,
        // 兼容字段：界面据 profile.expression 渲染，这里只给诊断。
        // text_llm 随 M10 文本框解析一并删除（输入减法）。
        speech: { available: express.available, reason: express.reason },
        expression: { available: express.available, reason: express.reason },
      },
      classes: loaded.cfg.classes,
      calibration_tier: "T0",
      // 静态基准版本（兼容增补）：判定层用哪一版冻结阈值，可从这里回查。
      baseline_version: baseline?.VERSION ?? null,
      internal_layer: true,
      // 建议外观（看/不看）的界面侧约束：数值来自冻结基准，扩展只读不算。
      advice: baseline ? {
        ball_min_visible_ms: baseline.BALL_MIN_VISIBLE_MS,
        cooldown_h: baseline.ADVICE_COOLDOWN_H,
        per_session_max: baseline.ADVICE_PER_SESSION_MAX,
        min_gap_s: baseline.ADVICE_MIN_GAP_S,
      } : null,
    });
  }

  async function handleReset(req, res) {
    const body = await readJSON(req).catch(() => ({}));
    if (body?.confirm !== true) {
      json(res, 400, { ok: false, error: { code: "CONFIRM_REQUIRED", message: "需要 {\"confirm\":true}" } });
      return;
    }
    // 2026-12-14：观察窗口改成"最近 N 天跨 run"，所以"清空"要清掉所有 run 的观测，
    // 否则清完面板还能看到别的 run 的曝光（等于没清）。内容元数据与目标版本史保留。
    const cleared = store.resetAllObservations();
    // 清空也要清内存：否则在途任务完成、或 5 分钟内 signature 撞上，会复用清空前的结论。
    clearExpressionState();
    json(res, 200, { ok: true, cleared });
  }

  async function handleWalkthrough(req, res) {
    const body = await readJSON(req);
    const clean = {};
    for (const key of ["closeSteps", "entryCount", "autoPlay", "infiniteFeed", "defaultPersonalized", "feedbackDepth", "note"]) {
      if (body?.[key] !== undefined) clean[key] = body[key];
    }
    store.metaSet("walkthrough", JSON.stringify(clean));
    json(res, 200, { ok: true, walkthrough: clean });
  }

  async function handleAi(req, res) {
    const body = await readJSON(req);
    aiEnabled = body?.enabled === true;
    store.metaSet("ai_enabled", aiEnabled ? "1" : "0");
    // 旧的「结论改写」开关已不再驱动任何东西：表述层只看有没有 Key。
    // 保留这个接口与字段，是为了不破坏旧客户端的调用。
    json(res, 200, {
      ok: true,
      ai: {
        enabled: true,
        mode: express.available ? "live" : "degraded",
        has_key: express.available,
        rewrite_toggle: aiEnabled,
      },
    });
  }

  function handleExport(_req, res) {
    const rows = store.exportRows(runId);
    const lines = [];
    for (const [kind, list] of Object.entries(rows)) {
      for (const row of list) lines.push(JSON.stringify({ kind, ...row }));
    }
    res.writeHead(200, {
      "content-type": "text/plain; charset=utf-8",
      "access-control-allow-origin": "*",
    });
    res.end(lines.join("\n") + (lines.length ? "\n" : ""));
  }

  const ROUTES = new Map([
    ["POST /api/mine/ingest", handleIngest],
    ["GET /api/mine/profile", handleProfile],
    ["GET /api/mine/ball", handleBall],
    ["GET /api/mine/status", handleStatus],
    ["POST /api/mine/reset", handleReset],
    ["POST /api/mine/walkthrough", handleWalkthrough],
    ["POST /api/mine/ai", handleAi],
    ["GET /api/mine/export", handleExport],
  ]);

  /** 这个 URL 归不归 mine 管？main.js 用它分派。 */
  function matches(url) {
    return String(url ?? "").split("?")[0].startsWith(PREFIX);
  }

  /** 统一入口：任何异常都在这里被兜住，绝不冒泡到主模块。 */
  async function handle(req, res) {
    try {
      const path = String(req.url ?? "").split("?")[0];
      const method = String(req.method ?? "GET").toUpperCase();
      if (method === "OPTIONS") {
        res.writeHead(204, {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "content-type",
          "access-control-allow-methods": "GET,POST,OPTIONS",
        });
        res.end();
        return;
      }
      const fn = ROUTES.get(method + " " + path);
      if (!fn) {
        json(res, 404, { ok: false, error: { code: "NOT_FOUND", message: "未知的 mine 路径 " + path } });
        return;
      }
      await fn(req, res);
    } catch (e) {
      const status = e instanceof IngestError ? e.status : e?.status ?? 500;
      const code = e instanceof IngestError ? e.code : e?.code ?? "MINE_ERROR";
      try {
        json(res, status, { ok: false, error: { code, message: String(e?.message ?? e) } });
      } catch {
        try {
          res.writeHead(500);
          res.end();
        } catch {
          /* 连接已断 */
        }
      }
    }
  }

  /** P1-1：清空数据时一并清掉 mine 的库（由 main.js 在主模块 /api/reset 成功后调用） */
  function resetAll() {
    try {
      const before = store.stats();
      store.resetAll();
      clearExpressionState();
      return before;
    } catch (e) {
      log("[mine] reset 失败：" + (e && e.message));
      return null;
    }
  }

  function close() {

    try {
      store.saveRun({
        run_id: runId,
        started_at: startedAt,
        ended_at: now(),
        summary: null,
        config_hash: loaded.configHash,
        code_ver: "mine/v1",
        taxonomy_version: loaded.taxonomyVersion,
      });
    } catch {
      /* 关库前写一次结束时间，失败也不影响退出 */
    }
    store.close();
  }

  return { handle, matches, close, resetAll, runId, status: () => store.stats(), store, cfg: loaded.cfg };
}

export const STREAM_ANALYSIS_PREFIX = PREFIX;
