import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { loadConfig } from "../../../../../relay/src/config.js";
import { createRelayDb } from "../../../../../relay/src/db.js";
import { createRateLimiter } from "../../../../../relay/src/ratelimit.js";
import { createRelayApp } from "../../../../../relay/src/server.js";
import { cleanup, tempDir } from "../../../../server/_helpers.mjs";
import { callHandler } from "../../../offline-http.mjs";
import { caseOf } from "../../../reuse.mjs";
import { barrier, within } from "../barrier.mjs";

const OLD_DAY = "2026-12-08";
const NEW_DAY = "2026-12-09";
const accounts = ["reader-a", "reader-b", "reader-c"];
const sources = ["tests/server/relay-acceptance.test.js", "tests/datasets/offline-http.mjs",
  "tests/server/_helpers.mjs", "tests/datasets/cross-module/STB/barrier.mjs",
  "relay/.env.example", "docs/PLAN-RELAY-AND-DESKTOP-RELEASE.md"];

const usageFields = "used_units, llm_count, bocha_count, total_tokens";
function snapshot(reader) {
  return {
    ledger: reader.prepare(`SELECT l.id, l.day, u.username, l.route, l.cost_units, l.status, l.http_status, l.total_tokens
      FROM usage_ledger l JOIN users u ON u.id = l.user_id ORDER BY l.id`).all(),
    users: reader.prepare(`SELECT d.day, u.username, ${usageFields}
      FROM daily_usage d JOIN users u ON u.id = d.user_id ORDER BY d.day, u.username`).all(),
    site: reader.prepare(`SELECT day, ${usageFields} FROM global_daily_usage ORDER BY day`).all(),
  };
}

function totals(rows) {
  return rows.reduce((sum, row) => [
    sum[0] + row.cost_units, sum[1] + Number(row.route === "llm"),
    sum[2] + Number(row.route === "bocha"), sum[3] + row.total_tokens,
  ], [0, 0, 0, 0]);
}
const usage = (row) => [row.used_units, row.llm_count, row.bocha_count, row.total_tokens];

function assertBalanced(state) {
  // 从单笔账本独立复算个人和全站整数余额、次数与 token。pending 也已占用额度。
  const charged = state.ledger.filter((row) => row.status !== "refunded");
  assert.deepEqual([...new Set(state.ledger.map((row) => row.day))], state.site.map((row) => row.day));
  const userKey = ({ day, username }) => day + "/" + username;
  assert.deepEqual([...new Set(state.ledger.map(userKey))].sort(), state.users.map(userKey));
  for (const row of state.users) {
    assert.deepEqual(usage(row), totals(charged.filter((entry) => entry.day === row.day && entry.username === row.username)));
  }
  for (const row of state.site) {
    assert.deepEqual(usage(row), totals(charged.filter((entry) => entry.day === row.day)));
  }
}

function upstreamOK(route) {
  return route === "llm"
    ? Response.json({ choices: [{ message: { content: "合成回答" } }], usage: { prompt_tokens: 2, completion_tokens: 3, total_tokens: 5 } })
    : Response.json({ code: 200, data: { webPages: { value: [] } } });
}

async function withRelay({ personal, site, timeout }, check) {
  const dir = tempDir("stability-relay");
  const file = join(dir, "relay.db");
  let time = Date.parse(OLD_DAY + "T23:59:59+08:00");
  const now = () => time;
  const password = "synthetic-local-password";
  const invite = "synthetic-local-invite";
  const config = loadConfig({
    RELAY_INVITE_CODE: invite, RELAY_ADMIN_PASSWORD: password,
    LLM_PROVIDER: "deepseek", LLM_API_KEY: "synthetic-model-key", BOCHA_API_KEY: "synthetic-search-key",
    LLM_BASE_URL: "https://deepseek.example.invalid/v1", BOCHA_BASE_URL: "https://bocha.example.invalid/v1/web-search",
    COST_LLM_CREDITS: "0.1", COST_BOCHA_CREDITS: "0.3", QUOTA_TIMEZONE: "Asia/Shanghai",
    DEFAULT_DAILY_CREDITS: personal, GLOBAL_DAILY_CREDITS_CAP: site, LLM_TIMEOUT_MS: timeout,
  });
  const db = createRelayDb({ file, now });
  const reader = new DatabaseSync(file, { readOnly: true });
  const tokens = new Map();
  const sent = new Map();
  const forwarded = [];
  const pending = [];
  const releaseOnExit = [];
  const ledger = () => snapshot(reader);
  try {
    assert.deepEqual([config.costLlmUnits, config.costBochaUnits], [1, 3]);
    const relay = createRelayApp({ config, db, now, rateLimiter: createRateLimiter({ now }), failDelayMs: 0,
      async fetchImpl(url, { body, signal }) {
        const payload = JSON.parse(body);
        const route = new URL(url).hostname === "deepseek.example.invalid" ? "llm" : "bocha";
        const label = route === "llm" ? payload.messages[0].content : payload.query;
        const req = sent.get(label);
        // 记录进入上游的瞬间，从独立连接观察已提交的预扣。
        forwarded.push({ label, route, state: ledger() });
        return req?.reply ? req.reply(signal) : upstreamOK(route);
      },
    });
    const call = (path, body, token) => callHandler(relay, "POST", path, body,
      token ? { authorization: "Bearer " + token } : {});
    for (const username of accounts) {
      const result = await call("/v1/auth/register", { username, password, invite_code: invite });
      assert.equal(result.status, 201);
      assert.ok(result.body.token);
      tokens.set(username, result.body.token);
    }
    function submit(username, route, label, reply) {
      assert.equal(sent.has(label), false);
      sent.set(label, { username, route, reply });
      const job = route === "llm"
        ? call("/v1/chat/completions", { messages: [{ role: "user", content: label }] }, tokens.get(username))
        : call("/v1/web-search", { query: label }, tokens.get(username));
      pending.push(job);
      return job;
    }
    function verifyLedger(expectedForwarded) {
      const state = ledger();
      assert.equal(forwarded.length, expectedForwarded);
      assert.equal(state.ledger.length, expectedForwarded);
      assert.deepEqual(state.ledger.map((row) => row.status).filter((status) => status === "pending"), []);
      assertBalanced(state);
      const seen = new Set();
      for (const { label, route, state: before } of forwarded) {
        const req = sent.get(label);
        assert.equal(route, req.route);
        const reservation = before.ledger.findLast((row) => row.username === req.username && row.route === route && !seen.has(row.id));
        assert.equal(reservation?.status, "pending", label + " 发到上游前必须已预扣");
        assert.equal(reservation.cost_units, route === "llm" ? 1 : 3);
        assertBalanced(before);
        seen.add(reservation.id);
      }
      assert.deepEqual([...seen].sort((a, b) => a - b), state.ledger.map((row) => row.id));
      return state;
    }
    function gate(description) {
      const g = barrier(description);
      releaseOnExit.push(g.release);
      return g;
    }
    return await check({ db, ledger, forwarded, submit, verifyLedger, gate, advanceDay: () => { time += 1000; } });
  } finally {
    for (const release of releaseOnExit) release();
    try {
      await within(Promise.allSettled(pending), "收尾等待中转任务");
    } finally {
      reader.close();
      db.close();
      cleanup(dir);
    }
  }
}

function assertQuota(reply, scope) {
  assert.deepEqual([reply.status, reply.body.error?.code], [403, "quota_exhausted"]);
  assert.match(reply.body.error.message, scope === "user" ? /^今日积分/ : /^全站今日/);
}

function race(h, contenders, scope) {
  const held = h.gate("额度竞争的获准请求已到达上游");
  const othersFinished = Promise.withResolvers();
  let finished = 0;
  const responses = contenders.map(async ({ username, route, label }) => {
    const reply = await h.submit(username, route, label, async () => {
      await held.hold();
      return upstreamOK(route);
    });
    // 即使返回意外状态，也让整组先收尾，再用逐响应断言指出差异。
    if (++finished === contenders.length - 1) othersFinished.resolve();
    return { label, reply };
  });
  return {
    async wait() {
      await held.wait();
      await within(othersFinished.promise, "预扣未结算时其余竞争请求应已拒绝");
    },
    async finish() {
      held.release();
      const results = await within(Promise.all(responses), "额度竞争的全部客户端响应");
      const winners = results.filter(({ reply }) => reply.status === 200);
      assert.equal(winners.length, 1);
      for (const { label, reply } of results) {
        if (label !== winners[0].label) {
          assertQuota(reply, scope);
          assert.ok(!h.forwarded.some((entry) => entry.label === label), label + " 被拒后仍到达上游");
        }
      }
      return winners[0].label;
    },
  };
}

export const cases = [
  caseOf("STB-03-01", "ENG-06 个人末笔额度竞争，其他合成账号仍可消费", () => withRelay({ personal: "0.4", site: "1" }, async (h) => {
    const [a, b] = accounts;
    assert.equal((await h.submit(a, "bocha", "个人竞争前已经检索")).status, 200);
    const contenders = [
      ...[1, 2, 3].map((n) => ({ username: a, route: "llm", label: "个人模型竞争 " + n })),
      { username: a, route: "bocha", label: "个人检索额度不足" },
    ];
    const batch = race(h, contenders, "user");
    await batch.wait();
    assert.equal((await h.submit(b, "bocha", "另一账号仍能检索")).status, 200);
    assert.deepEqual(h.ledger().site.map(usage), [[7, 1, 2, 0]]);
    await batch.finish();
    const state = h.verifyLedger(3);
    assert.deepEqual(state.ledger.map((row) => row.status), ["settled", "settled", "settled"]);
    assert.deepEqual(state.users.map((row) => [row.username, ...usage(row)]), [[a, 4, 1, 1, 5], [b, 3, 0, 1, 0]]);
    assert.deepEqual(state.site.map(usage), [[7, 1, 2, 5]]);
    return "代理请求 6，转发 3（模型 1／博查 2），个人入账 4／3，全站入账 7 个整数单位";
  }), { sources }),
  caseOf("STB-03-02", "ENG-06 不同账号竞争全站末笔额度，拒绝请求不上游", () => withRelay({ personal: "1", site: "0.4" }, async (h) => {
    assert.equal((await h.submit(accounts[0], "llm", "全站竞争前已经调用模型")).status, 200);
    const contenders = accounts.map((username) => ({ username, route: "bocha", label: "全站检索竞争 " + username }));
    const batch = race(h, contenders, "global");
    await batch.wait();
    assertQuota(await h.submit(accounts[2], "llm", "全站预扣期间模型也没有余额"), "global");
    assert.deepEqual(h.ledger().site.map(usage), [[4, 1, 1, 5]]);
    const winner = await batch.finish();
    assert.deepEqual(h.forwarded.map(({ label }) => label), ["全站竞争前已经调用模型", winner]);
    const state = h.verifyLedger(2);
    assert.deepEqual(state.ledger.map((row) => row.status), ["settled", "settled"]);
    assert.deepEqual(state.site.map(usage), [[4, 1, 1, 5]]);
    const winnerAccount = contenders.find(({ label }) => label === winner).username;
    return "代理请求 5，转发 2（模型 1／博查 1），" + winnerAccount + " 获得末笔 3 单位，全站入账 4 单位";
  }), { sources }),
  caseOf("STB-03-03", "ENG-06 两个上游的 5xx 与真实超时跨日退款，结算和退款仅生效一次", () =>
    withRelay({ personal: "1", site: "1", timeout: "2000" }, async (h) => {
      const [a, b] = accounts;
      assert.equal((await h.submit(a, "llm", "前一日成功扣款")).status, 200);
      const waitingForTimeout = Promise.withResolvers();
      const before5xx = h.gate("博查请求等待跨日后返回 503");
      let observedAbort;
      const timeout = h.submit(a, "llm", "前一日模型超时请求", async (signal) => {
        // 不合成超时响应，由产品设置的 AbortSignal 实际终止上游等待。
        const aborted = new Promise((_, reject) => {
          signal.addEventListener("abort", () => {
            observedAbort = signal.reason.name;
            reject(signal.reason);
          }, { once: true });
        });
        waitingForTimeout.resolve();
        return aborted;
      });
      const serverError = h.submit(b, "bocha", "前一日博查故障请求", async () => {
        await before5xx.hold();
        return Response.json({}, { status: 503 });
      });
      await Promise.all([within(waitingForTimeout.promise, "模型请求开始等待上游超时"), before5xx.wait()]);
      assert.deepEqual(h.ledger().site.map(usage), [[5, 2, 1, 5]]);
      h.advanceDay();
      const current = await Promise.all([
        h.submit(a, "llm", "新一天模型成功扣款"), h.submit(b, "bocha", "新一天检索成功扣款"),
      ]);
      assert.deepEqual(current.map((response) => response.status), [200, 200]);
      assert.deepEqual(h.ledger().site.map(usage), [[5, 2, 1, 5], [4, 1, 1, 5]]);

      before5xx.release();
      const [failed, timedOut] = await within(Promise.all([serverError, timeout]), "故障后的实际 502 和 504");
      assert.deepEqual([failed.status, failed.body.error.code, timedOut.status, timedOut.body.error.code, observedAbort],
        [502, "upstream_error", 504, "upstream_error", "TimeoutError"]);
      const state = h.verifyLedger(5);
      assert.deepEqual(state.ledger.filter((row) => row.status === "refunded")
        .map((row) => [row.day, row.route, row.cost_units, row.http_status])
        .sort((a, b) => a[1].localeCompare(b[1])),
      [[OLD_DAY, "bocha", 3, 503], [OLD_DAY, "llm", 1, 504]]);
      assert.deepEqual(state.site.map((row) => [row.day, ...usage(row)]),
        [[OLD_DAY, 1, 1, 0, 5], [NEW_DAY, 4, 1, 1, 5]]);
      assert.deepEqual(state.users.map((row) => [row.day, row.username, ...usage(row)]),
        [[OLD_DAY, a, 1, 1, 0, 5], [OLD_DAY, b, 0, 0, 0, 0],
          [NEW_DAY, a, 1, 1, 0, 5], [NEW_DAY, b, 3, 0, 1, 0]]);
      assert.equal(state.ledger.filter((row) => row.status === "settled").length, 3);
      for (const { id: ledgerId } of state.ledger) {
        assert.equal(h.db.settleQuota({ ledgerId, totalTokens: 5 }), false, "终态不得再次结算");
        assert.equal(h.db.refundQuota({ ledgerId }), false, "终态不得再次退款");
      }
      assert.deepEqual(h.ledger(), state);
      return "代理请求及转发均为 5（模型 3／博查 2），结算 3 笔、退款 2 笔；原日 5→1，新日维持 4 单位";
    }), { sources }),
];
