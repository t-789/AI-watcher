import { createServer } from "node:http";
import { join } from "node:path";
import { loadConfig } from "./config.js";
import { createRelayDb } from "./db.js";
import { createRateLimiter } from "./ratelimit.js";
import { checkBochaStartup, checkLlmStartup } from "./upstream.js";
import { createRelayApp } from "./server.js";
import { createDemoService } from "./demo-engine.js";

async function boot() {
  let config;
  try {
    config = loadConfig(process.env);
  } catch (error) {
    console.error("[relay] 配置校验失败：" + (error?.message ?? error));
    process.exit(1);
  }

  let db;
  try {
    db = createRelayDb({ file: join(config.dataDir, "relay.db") });
    db.ensureAdminUser({
      username: config.adminUsername,
      password: config.adminPassword,
      dailyLimitUnits: config.defaultDailyUnits,
    });
  } catch (error) {
    console.error("[relay] 数据库初始化失败：" + (error?.message ?? error));
    process.exit(1);
  }

  // 启动期强制连通性自检（Fail-Fast）：失败直接退出，不监听业务端口
  const llmCheck = await checkLlmStartup(config);
  if (!llmCheck.ok) {
    console.error(
      `[relay] LLM 上游连通性自检失败 provider=${llmCheck.provider} host=${llmCheck.host} model=${llmCheck.model} status=${llmCheck.status} reason=${llmCheck.reason}`,
    );
    db.close();
    process.exit(1);
  }

  if (config.bochaStartupCheck) {
    const bochaCheck = await checkBochaStartup(config);
    if (!bochaCheck.ok) {
      console.error(`[relay] 博查上游连通性自检失败 host=${bochaCheck.host} status=${bochaCheck.status} reason=${bochaCheck.reason}`);
      db.close();
      process.exit(1);
    }
  }

  const rateLimiter = createRateLimiter({
    loginFailLimit: config.loginFailLimit,
    inviteFailLimitPerIp: config.inviteFailLimitPerIp,
    userRpmLlm: config.userRpmLlm,
    userRpmBocha: config.userRpmBocha,
    userRpmJev: config.rateLimitJevRpm,
  });

  const demo = config.demoEnabled ? createDemoService({ config }) : null;
  const handler = createRelayApp({ config, db, rateLimiter, demo });
  const server = createServer(handler);

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(config.port, config.host, resolve);
  });

  const address = server.address();
  console.log(
    `[relay] listening=http://${config.host}:${address.port} provider=${config.llmProvider} model=${config.llmModel} llm_check_ms=${llmCheck.latencyMs}`,
  );

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    demo?.close?.();
    server.close(() => {
      db.close();
      process.exit(0);
    });
    // keep-alive 空闲连接应立即关闭，避免等待满 5s 才强杀。
    server.closeIdleConnections?.();
    // 在途请求给一个短超时，之后强制断开全部连接。
    setTimeout(() => server.closeAllConnections?.(), 1000).unref();
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

await boot();
