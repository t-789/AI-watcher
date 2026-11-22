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
import { loadStreamAnalysisConfig, checkStreamAnalysisConfig } from "./config.js";
import { normalizeIngest, IngestError } from "./ingest.js";
import { createProfileService } from "./profile.js";
import { createLlmJoin } from "./llm-join.js";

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
    loaded = loadStreamAnalysisConfig(opts.configDir);
  } catch (e) {
    log("[mine] 配置装载失败，mine 模块不启用：" + (e && e.message));
    return null;
  }
  const problems = checkStreamAnalysisConfig(loaded);
  if (problems.length) {
    log("[mine] 配置有问题，mine 模块不启用：" + problems.join("；"));
    return null;
  }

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
  const llm = createLlmJoin({
    enabled: aiEnabled,
    ai,
    timeoutMs: cfg.ai?.timeout_ms ?? 8000,
    cachePath: join(dataDir, "mine-ai-cache.jsonl"),
    log,
  });

  const buildProfile = createProfileService({
    store,
    cfg,
    configHash: loaded.configHash,
    taxonomyVersion: loaded.taxonomyVersion,
    llm,
    now,
    log,
    getGoal,
  });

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

  async function handleProfile(_req, res) {
    const profile = await buildProfile(runId);
    json(res, 200, profile);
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
      ai: { enabled: llm.enabled, mode: llm.mode, model: llm.model },
      classes: loaded.cfg.classes,
      calibration_tier: "T0",
    });
  }

  async function handleReset(req, res) {
    const body = await readJSON(req).catch(() => ({}));
    if (body?.confirm !== true) {
      json(res, 400, { ok: false, error: { code: "CONFIRM_REQUIRED", message: "需要 {\"confirm\":true}" } });
      return;
    }
    const cleared = store.resetRun(runId);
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
    const next = createLlmJoin({
      enabled: aiEnabled,
      ai,
      timeoutMs: cfg.ai?.timeout_ms ?? 8000,
      cachePath: join(dataDir, "mine-ai-cache.jsonl"),
      log,
    });
    Object.assign(llm, next);
    json(res, 200, { ok: true, ai: { enabled: llm.enabled, mode: llm.mode, has_key: !!process.env.DEEPSEEK_API_KEY } });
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
