import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { createServerHost } from "../../desktop/src/server-host.mjs";
import { cleanup, tempDir } from "./_helpers.mjs";

test("server-host：正常启动后调用 stop() 干净退出且不抛未捕获异常", async (t) => {
  const dir = tempDir("desktop-server-host-stop");
  t.after(() => cleanup(dir));

  const fakeEntry = join(dir, "fake-server.mjs");
  writeFileSync(
    fakeEntry,
    [
      'const portIdx = process.argv.indexOf("--port");',
      'const port = portIdx >= 0 ? process.argv[portIdx + 1] : "39789";',
      'console.log("port: " + port);',
      'const keepAlive = setInterval(() => {}, 60_000);',
      'process.on("SIGTERM", () => { clearInterval(keepAlive); process.exit(0); });',
    ].join("\n"),
    "utf8",
  );

  const states = [];
  const host = createServerHost({
    serverEntry: fakeEntry,
    dataDir: join(dir, "data"),
    logFile: join(dir, "server.log"),
    port: 39789,
    autoRestart: false,
    onStateChange: ({ state }) => states.push(state),
  });
  t.after(() => host.stop());

  const started = await host.start();
  assert.equal(started.ok, true);
  assert.equal(host.getInfo().state, "running");
  assert.ok(host.getInfo().startedAt !== null);

  await host.stop();
  assert.equal(host.getInfo().state, "stopped");
  assert.equal(host.getInfo().startedAt, null);
  assert.equal(states.at(-1), "stopped");
});

test("server-host：运行中子进程意外退出时状态转为 crashed 且不抛未捕获异常", async (t) => {
  const dir = tempDir("desktop-server-host-crash");
  t.after(() => cleanup(dir));

  const fakeEntry = join(dir, "crash-server.mjs");
  writeFileSync(
    fakeEntry,
    [
      'console.log("port: 39790");',
      'setTimeout(() => process.exit(1), 60);',
    ].join("\n"),
    "utf8",
  );

  let resolveCrashed;
  const crashedPromise = new Promise((resolve) => {
    resolveCrashed = resolve;
  });

  const host = createServerHost({
    serverEntry: fakeEntry,
    dataDir: join(dir, "data"),
    logFile: join(dir, "server.log"),
    port: 39790,
    autoRestart: false,
    onStateChange: ({ state, error }) => {
      if (state === "crashed") resolveCrashed({ state, error });
    },
  });
  t.after(() => host.stop());

  const started = await host.start();
  assert.equal(started.ok, true);

  const crashed = await crashedPromise;
  assert.equal(crashed.state, "crashed");
  assert.match(String(crashed.error), /意外停止/);
  assert.equal(host.getInfo().state, "crashed");
  assert.equal(host.getInfo().startedAt, null);
});
