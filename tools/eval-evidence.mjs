// 2026-11-21 现场证据的逐例回放：--stage A（HEAD 现行规则）/ --stage B（工作区规则）/ --stage C（固定页面版）。
// --check 只校验 fixture 格式：不联网、不需要 key、不启服务、不读用户 data/。
// 用法：node tools/eval-evidence.mjs [--check] [--stage A|B|C] [--report <json>] [--fixture <dir>] [--code-ref HEAD]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { prepareCodeTree, readJsonl, validateFixture, sourceDiff } from "./lib/evidence-core.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const allowed = new Set(["--check", "--stage", "--report", "--fixture", "--code-ref"]);
const options = {};
for (let i = 0; i < args.length; i += 1) {
  const key = args[i];
  if (!allowed.has(key)) throw new Error("未知参数：" + key);
  if (key === "--check") {
    options[key] = true;
    continue;
  }
  const value = args[i + 1];
  if (!value || value.startsWith("--")) throw new Error(key + " 缺值");
  options[key] = value;
  i += 1;
}

const fixtureDir = resolve(root, options["--fixture"] ?? "fixtures/verify-eval/evidence-2026-11-21");
const fixturePath = join(fixtureDir, "cases.jsonl");
if (!existsSync(fixturePath)) throw new Error("找不到 fixture：" + fixturePath);

function loadFixture(checkMode) {
  const rows = readJsonl(fixturePath);
  const checked = validateFixture(rows, { shareable: checkMode });
  return { rows, cases: checked.cases, coverage: checked.coverage, quiet: checked.quiet };
}

if (options["--check"] || !options["--stage"]) {
  let fixture;
  try {
    fixture = loadFixture(true);
  } catch (error) {
    console.error("fixture 检查失败：" + error.message);
    process.exit(1);
  }
  const categories = [...new Set(fixture.cases.map((entry) => entry.category))];
  console.log("fixture 检查通过：" + fixturePath);
  console.log("  用例 " + fixture.cases.length + " 条，覆盖 " + categories.length + " 类：" + categories.join(", "));
  console.log("  join 命中 " + fixture.cases.filter((entry) => entry.join?.status === "hit").length + "/" + fixture.cases.length + "；每条都带 replay_input.reconstruction=true");
  console.log("  安静默认对照：" + fixture.quiet.status + "（缺失，未合成；--check 读覆盖说明后跳过该项，不伪造用例）");
  if (options["--check"]) process.exit(0);
}

const stageName = String(options["--stage"] ?? "").toUpperCase();
if (!["A", "B", "C"].includes(stageName)) throw new Error("--stage 只接受 A、B 或 C");

// C：固定页面版（合成页面 + 桩模型）。只走工作区实现，不联网、不调用真实模型、不读 data/。
// A/B 的代码与输出保持不变：C 走完自己的分支，A/B 仍按原路径执行。
if (stageName === "C") {
  await runStageC();
} else {
  const fixture = loadFixture(false);
  const codeRef = options["--code-ref"] ?? "HEAD";

  // A：HEAD 代码树（git archive，不改 .git）；B：工作区（可能正在被改，取不到就如实报不可用）。
  let stage = null;
  let unavailable = null;
  if (stageName === "A") {
    const tree = prepareCodeTree({ root, ref: codeRef, dir: join(tmpdir(), "aw-A") });
    try {
      stage = {
        label: "HEAD 现行规则",
        method: tree.method,
        ai: await import(join(tree.dir, "src/server/ai.js")),
        verify: await import(join(tree.dir, "src/core/verify.js")),
      };
    } catch (error) {
      unavailable = "取不到 HEAD 的规则：" + String(error.message ?? error).split("\n")[0];
    }
  } else {
    try {
      stage = {
        label: "工作区规则",
        method: "工作区 src/（未提交改动）",
        ai: await import("../src/server/ai.js"),
        verify: await import("../src/core/verify.js"),
      };
    } catch (error) {
      unavailable = "工作区规则加载失败（可能在改）：" + String(error.message ?? error).split("\n")[0];
    }
  }

  console.log("阶段 " + stageName + "（" + (stage?.label ?? "不可用") + "）—— 规则来源：" + (stage?.method ?? unavailable));
  if (unavailable) {
    console.error(unavailable);
    process.exitCode = 1;
  } else {
    const report = {
      schema_version: 1,
      stage: stageName,
      code_ref: stageName === "A" ? codeRef : null,
      rule_source: stage.method,
      fixture: fixturePath.slice(root.length + 1),
      codes: {},
      cases: [],
      counts: {},
    };

    const counts = { recovered: 0, lost_support: 0, new_false_support: 0, new_false_alert: 0, expected_violations: 0, field_mismatch: 0, cases: 0, sources: 0 };
    const violations = [];

    for (const entry of fixture.cases) {
      const recorded = entry.recorded;
      const replay = entry.replay_input;
      const expected = entry.expected ?? {};
      const now = Number.isFinite(recorded.checked_at) ? recorded.checked_at : Date.parse(recorded.checked_date ?? "2026-11-21");
      const sources = replay.sources.map((source) => ({ ...source }));
      let stances = [];
      try {
        stances = stage.ai.validateStances(replay.stances, sources, { anchors: replay.anchors, claimText: recorded.claim?.text ?? "" });
      } catch (error) {
        console.error(entry.case_id + " 的 validateStances 抛错：" + String(error.message ?? error).split("\n")[0]);
        process.exitCode = 1;
        continue;
      }
      const byId = new Map(stances.map((stance) => [stance.source_id, stance]));
      const judged = sources.map((source) => ({ ...source, ...(byId.get(source.source_id) ?? { stance: "irrelevant", quote: null, diff: null }) }));
      let verdict;
      try {
        verdict = stage.verify.aggregateVerdict({
          claim: recorded.claim,
          judged,
          related: Array.isArray(recorded.related) ? recorded.related : [],
          search: { ok: true },
          judgeOk: true,
          now,
          checkedAt: now,
        });
      } catch (error) {
        console.error(entry.case_id + " 的 aggregateVerdict 抛错：" + String(error.message ?? error).split("\n")[0]);
        process.exitCode = 1;
        continue;
      }

      const rows = judged.map((source) => {
        const before = (recorded.sources ?? []).find((item) => item.source_id === source.source_id) ?? null;
        const after = { stance: source.stance, downgraded: source.downgraded ?? null, subject: source.subject ?? null, basis: source.basis ?? null, diff: source.diff ?? null, scope: source.scope ?? null };
        const diffs = sourceDiff(before, after);
        const wasDowngraded = Boolean(before?.downgraded) || !["support", "contradict"].includes(before?.stance);
        const recovered = wasDowngraded && ["support", "contradict"].includes(after.stance) && !after.downgraded;
        const want = expected.sources?.[source.source_id] ?? null;
        const falseSupport = after.stance === "support" && want === "not_support";
        const lostSupport = want === "support" && ["support", "contradict"].includes(before?.stance) && !["support", "contradict"].includes(after.stance);
        counts.sources += 1;
        if (recovered) counts.recovered += 1;
        if (falseSupport) counts.new_false_support += 1;
        if (lostSupport) counts.lost_support += 1;
        if (diffs.length) counts.field_mismatch += 1;
        return {
          source_id: source.source_id,
          site: source.site ?? null,
          title: source.title,
          recorded: before ? { stance: before.stance ?? null, downgraded: before.downgraded ?? null, subject: before.subject ?? null } : null,
          stage: { stance: after.stance, downgraded: after.downgraded, subject: after.subject, basis: after.basis, diff: after.diff },
          recovered,
          lost_support: lostSupport,
          false_support: falseSupport,
          expected: want,
          diffs,
        };
      });

      const forbidden = Array.isArray(expected.forbidden_verdicts) ? expected.forbidden_verdicts : [];
      const lost = rows.filter((row) => row.lost_support).map((row) => row.source_id);
      const violates = forbidden.includes(verdict.verdict) || lost.length > 0;
      const alert = ["contradicted", "partially_off"].includes(verdict.verdict) && !["contradicted", "partially_off"].includes(recorded.verdict);
      if (alert && forbidden.includes(verdict.verdict)) counts.new_false_alert += 1;
      if (violates) {
        counts.expected_violations += 1;
        violations.push({ case_id: entry.case_id, verdict: verdict.verdict, reason: verdict.reason, forbidden, lost_support: lost });
      }
      counts.cases += 1;

      const reproduces = rows.every((row) => row.diffs.length === 0)
        && verdict.verdict === recorded.verdict
        && verdict.reason === recorded.reason;

      console.log("");
      console.log("[" + entry.case_id + "] " + entry.label);
      console.log("  现场：" + recorded.verdict + " / " + (recorded.reason ?? "-") + "　　阶段 " + stageName + "：" + verdict.verdict + " / " + (verdict.reason ?? "-") + "　　复现现场：" + (reproduces ? "是" : "否"));
      for (const row of rows) {
        const before = row.recorded ? row.recorded.stance + (row.recorded.downgraded ? "/" + row.recorded.downgraded : "") : "（现场无此来源）";
        const after = row.stage.stance + (row.stage.downgraded ? "/" + row.stage.downgraded : "");
        const diffText = row.diffs.length ? "  差异：" + row.diffs.map((diff) => diff.field + " " + String(diff.field_recorded) + "→" + String(diff.stage)).join("；") : "";
        console.log("    " + row.source_id + " " + (row.site ?? "-") + "　现场 " + before + " → 阶段 " + after + diffText);
      }
      if (forbidden.includes(verdict.verdict)) console.log("    ！期望违反：整句档位 " + verdict.verdict + " 在禁止档位里（" + forbidden.join(",") + "）");
      if (lost.length) console.log("    ！期望违反：期望仍记支持的来源被判成 " + rows.filter((row) => row.lost_support).map((row) => row.source_id + "=" + row.stage.stance + (row.stage.downgraded ? "/" + row.stage.downgraded : "")).join("，"));
      report.cases.push({
        case_id: entry.case_id,
        category: entry.category,
        recorded: { verdict: recorded.verdict, reason: recorded.reason ?? null },
        stage: { verdict: verdict.verdict, reason: verdict.reason ?? null },
        reproduces_field: reproduces,
        expectation_violated: violates,
        forbidden_verdicts: forbidden,
        sources: rows,
      });
    }

    report.counts = { ...counts, denominator_cases: counts.cases, denominator_sources: counts.sources };
    console.log("");
    console.log("计数：恢复 " + counts.recovered + " · 丢失支持 " + counts.lost_support + " · 新误支持 " + counts.new_false_support + " · 新误提醒 " + counts.new_false_alert + " · 期望违反 " + counts.expected_violations + " · 与现场的来源差异 " + counts.field_mismatch);
    console.log("分母：" + counts.cases + " 例 / " + counts.sources + " 个来源（join 命中 " + fixture.cases.filter((entry) => entry.join?.status === "hit").length + "/" + fixture.cases.length + "）");

    if (options["--report"]) {
      const reportPath = resolve(root, options["--report"]);
      mkdirSync(dirname(reportPath), { recursive: true });
      writeFileSync(reportPath, JSON.stringify(report, null, 1) + "\n");
      console.log("报告：" + (reportPath.startsWith(root + "/") ? reportPath.slice(root.length + 1) : reportPath));
    }

    if (counts.expected_violations) {
      console.log("期望违反：" + violations.map((entry) => entry.case_id + "=" + entry.verdict + (entry.lost_support.length ? "（丢支持 " + entry.lost_support.join(",") + "）" : "")).join("，"));
      process.exitCode = 1;
    }
  }
}

// ---- 阶段 C：固定页面版（docs/PLAN-VERIFY-EVIDENCE-2026-11-21.md 第 3 行的 B → C 对照）----
// 走的是工作区真实现，工具里只放桩与记账：
//   取文：createPageReader（协议/地址校验 → 抓取 → 正文抽取的全路径），fetchImpl 只服务 fixtures 页面，
//         lookupImpl 固定返回一个公开地址（不发 DNS、不发请求）；受限页由桩直接回 403，不真发请求。
//   编排：verifier 的「摘要判定 → 补查正文 → 同源替换判定 → 档位聚合 → 落库」；
//   定位：core/page-text.js 的 htmlToParagraphs + locateParagraphs；
//   校验：ai.js 的 validateStances（引文必须逐字出自来源、对象/年份/数值归属）。
// 模型只有规则桩：规则写在 fixtures/verify-eval/README.md §阶段 C，按段落内容算，不按用例调参。
async function runStageC() {
  const { createStore } = await import("../src/server/store.js");
  const { createVerifier } = await import("../src/server/verifier.js");
  const { createPageReader } = await import("../src/server/search.js");
  const { htmlToParagraphs } = await import("../src/core/page-text.js");
  const { validateStances } = await import("../src/server/ai.js");
  const { claimValues, metricKeysOf } = await import("../src/core/claim-context.js");
  const { canonicalizeUrl } = await import("../src/server/app.js");

  // 固定时钟：桩没有真实网络耗时，输出必须可重复；每页耗时一律记 N/A，不编造毫秒数。
  const CLOCK = Date.parse("2026-11-21T12:00:00Z");
  // 桩 DNS：只用于通过 createPageReader 的「解析到的地址必须是公开地址」校验，不做真实解析。
  const STUB_ADDRESS = "93.184.216.34";
  const DISCLOSURE = "合成页面 + 桩模型，不代表真实检索/模型效果";

  // 每条用例 = 一条断言（原文取自现有 fixture 用例，不复制）/ 一组固定页面 / 一份期望。
  // origin 一律 synthetic-page：检索结果与页面内容都是合成的，URL 借真实门户域名只为走档位表，没有访问过。
  const PLAN = [
    {
      id: "C1",
      fixture_case: "pop-2024-954w",
      label: "摘要缺数值、正文有该数值 → 应能恢复支持",
      page: "p1-summary-missing-number.html",
      results: [{
        url: "https://www.chinanews.com.cn/a/stage-c-p1-number",
        title: "最新！2024年出生人口数据公布（合成测试页）",
        snippet: "国家统计局今日公布2024年国民经济运行情况，人口数据同步发布；多家媒体对全年出生人口与人口出生率做了梳理。",
        site: "chinanews.com.cn",
        published_at: "2026-11-20",
        page: "p1-summary-missing-number.html",
      }],
      expect: { summary: { stance: "irrelevant", missing: "number", relevant: true }, body: { stance: "support", downgraded: null }, changed: 1, ok_pages: 1, verdict: "undetermined", reason: "single_source", support: 1, judged: 1 },
    },
    {
      id: "C2",
      fixture_case: "pop-2024-954w",
      label: "正文也没有该数值 → 应保留待补证",
      page: "p2-body-also-missing.html",
      results: [{
        url: "https://www.xinhuanet.com/stage-c-p2-partial",
        title: "2024年出生人口数据解读：指标与口径（合成测试页）",
        snippet: "这份解读整理了公开人口数据里最常见的几个指标，出生人口与人口出生率的增减都在其中。",
        site: "xinhuanet.com",
        published_at: "2026-11-20",
        page: "p2-body-also-missing.html",
      }],
      expect: { summary: { stance: "irrelevant", missing: "number", relevant: true }, body: { stance: "irrelevant", downgraded: null }, changed: 0, ok_pages: 1, verdict: "undetermined", reason: "no_relevant", support: 0, judged: 1 },
    },
    {
      id: "C3",
      fixture_case: "pop-2024-954w",
      label: "正文属另一年份 → 不得升为支持",
      page: "p3-other-year.html",
      results: [{
        url: "https://www.people.com.cn/stage-c-p3-year2023",
        title: "2023年出生人口数据回顾（往年数据栏目，合成测试页）",
        snippet: "往年人口数据栏目按年份归档，本文回顾上一年度公报里的出生人口与人口出生率。",
        site: "people.com.cn",
        published_at: "2026-11-20",
        page: "p3-other-year.html",
      }],
      expect: { summary: { stance: "irrelevant", missing: "number", relevant: true }, body: { stance: "irrelevant", downgraded: "condition_mismatch" }, changed: 0, ok_pages: 1, verdict: "undetermined", reason: "no_relevant", support: 0, judged: 1 },
    },
    {
      id: "C4",
      fixture_case: "pop-2024-954w",
      label: "受限页（桩直接回 403）→ 保留待补证",
      page: "p4-restricted.html",
      results: [{
        url: "https://www.news.cn/stage-c-p4-restricted",
        title: "2024年出生人口数据（订阅后阅读，合成测试页）",
        snippet: "国家统计局2024年人口数据的全文需订阅后阅读，此处只有导语。",
        site: "news.cn",
        published_at: "2026-11-20",
        page: "p4-restricted.html",
        status: 403,
      }],
      expect: { summary: { stance: "irrelevant", missing: "number", relevant: true }, changed: 0, ok_pages: 0, failed_reason: "restricted", verdict: "undetermined", reason: "no_relevant", support: 0, judged: 1 },
    },
    {
      id: "C5",
      fixture_case: "korea-2024-births",
      label: "多站转载同稿 → 同源只算一票",
      page: "p5-repost.html",
      results: [
        {
          url: "https://www.yicai.com/stage-c-p5-repost-a",
          title: "韩国新生儿人数9年来首次正增长（合成测试页）",
          snippet: "韩国行政安全部公布的人口登记统计显示，新生儿人数较前一年回升，为9年来首次正增长。",
          site: "yicai.com",
          published_at: "2026-11-20",
          page: "p5-repost.html",
        },
        {
          url: "https://www.thepaper.cn/stage-c-p5-repost-b",
          title: "韩国新生儿人数9年来首次正增长（合成测试页）",
          snippet: "韩国行政安全部公布的人口登记统计显示，新生儿人数较前一年回升，为9年来首次正增长。",
          site: "thepaper.cn",
          published_at: "2026-11-20",
          page: "p5-repost.html",
        },
      ],
      expect: { summary: { stance: "irrelevant", missing: "number", relevant: true }, body: { stance: "support", downgraded: null }, changed: 1, ok_pages: 1, verdict: "undetermined", reason: "single_source", support: 1, judged: 1, duplicated: 1 },
    },
  ];

  // ---- fixtures 自检：断言来源可回查、页面存在、受限页由桩返回 ----
  const pagesDir = join(fixtureDir, "pages");
  const htmlOf = (page) => {
    const file = join(pagesDir, page);
    if (!existsSync(file)) throw new Error("缺少合成页面：" + file.slice(root.length + 1));
    return readFileSync(file, "utf8");
  };
  const fixtureRows = new Map(loadFixture(false).cases.map((entry) => [entry.case_id, entry]));
  const served = new Map();
  for (const item of PLAN) {
    const row = fixtureRows.get(item.fixture_case);
    if (!row) throw new Error(item.id + " 引用了不存在的 fixture 用例：" + item.fixture_case);
    if (typeof row.recorded.claim?.text !== "string" || !row.recorded.claim.text.trim()) throw new Error(item.id + " 引用的 fixture 用例缺断言原文");
    htmlOf(item.page); // p4 的页面也要在：受限是"读取结果"，不是"文件缺失"
    for (const result of item.results) served.set(result.url, { page: result.page, status: result.status ?? 200 });
  }

  // ---- 桩：只服务 fixtures 页面 ----
  const requests = [];
  const fetchImpl = async (url) => {
    requests.push(String(url));
    const entry = served.get(String(url));
    if (!entry) return { status: 404, headers: { get: () => null }, body: null };
    if (entry.status !== 200) return { status: entry.status, headers: { get: () => null }, body: null };
    return {
      status: 200,
      headers: { get: (name) => (String(name).toLowerCase() === "content-type" ? "text/html; charset=utf-8" : null) },
      body: htmlOf(entry.page),
    };
  };
  const pageReader = createPageReader({
    fetchImpl,
    lookupImpl: async () => [{ address: STUB_ADDRESS, family: 4 }],
    now: () => CLOCK,
  });

  // ---- 规则桩：算"模型原始输出"，再交给真实现 validateStances 校验 ----
  // 摘要阶段一律 irrelevant + missing=number；正文阶段 verifier 用空格拼接定位到的段落，
  // 桩按空格切回段落：某段同时出现断言的全部数值与任一指标名 → support（quote 取该段原文），否则 irrelevant。
  function ruleStub(claim) {
    const values = claimValues(claim.text).map((entry) => entry.number).filter(Boolean);
    const metrics = metricKeysOf("", claim.text);
    const calls = [];
    const judgeStances = async (input) => {
      const sources = Array.isArray(input?.sources) ? input.sources : [];
      const raw = sources.map((source) => {
        const body = typeof source.body === "string" ? source.body : typeof source.paragraph === "string" ? source.paragraph : "";
        if (!body) return { source_id: source.source_id, stance: "irrelevant", missing: "number" };
        const paragraphs = body.split(" ").map((text) => text.trim()).filter(Boolean);
        const quote = paragraphs.find((text) => values.length > 0
          && values.every((value) => text.replace(/\s+/g, "").includes(value))
          && metrics.some((metric) => text.includes(metric))) ?? null;
        return quote
          ? { source_id: source.source_id, stance: "support", quote }
          : { source_id: source.source_id, stance: "irrelevant", missing: "number" };
      });
      const stances = validateStances(raw, sources, { anchors: input?.anchors, claimText: claim?.text ?? "" });
      calls.push({
        phase: sources.some((source) => typeof source.body === "string") ? "body" : "summary",
        sources: sources.map((source) => ({ source_id: source.source_id, url: source.url, body: typeof source.body === "string" ? source.body : null })),
        raw,
        stances,
      });
      return { stances, model: "stub-rule-v1", degraded: false };
    };
    return { calls, judgeStances };
  }

  const describeStance = (stance) => {
    if (!stance) return "（未调用）";
    const parts = [stance.stance ?? "-"];
    if (stance.downgraded) parts.push("降级 " + stance.downgraded);
    if (stance.missing) parts.push("缺 " + stance.missing);
    if (stance.relevant === true) parts.push("relevant");
    if (stance.quote) parts.push("quote「" + [...stance.quote].slice(0, 40).join("") + (stance.quote.length > 40 ? "…" : "") + "」");
    return parts.join("｜");
  };

  console.log("阶段 C（合成页面 + 桩模型）—— 实现来源：工作区 src/（createPageReader + verifier 编排 + page-text 定位 + validateStances 校验）");
  console.log("注意：" + DISCLOSURE + "；不联网、不调用真实模型、不读 data/；每页耗时 N/A（桩计时）。");
  console.log("页面目录：" + pagesDir.slice(root.length + 1));

  const store = createStore();
  const report = {
    schema_version: 1,
    stage: "C",
    code_ref: null,
    rule_source: "工作区 src/（createPageReader 全路径 + verifier 编排 + page-text 定位 + validateStances 校验）",
    disclosure: DISCLOSURE,
    fixture: fixturePath.slice(root.length + 1),
    pages_dir: pagesDir.slice(root.length + 1),
    stub: {
      judge: "规则桩：摘要一律 irrelevant+missing=number；正文段落含断言全部数值与指标名才 support",
      search: "固定结果，不联网",
      clock: "固定 2026-11-21T12:00:00Z",
      elapsed: "N/A（桩计时，不编造耗时）",
    },
    origin: "synthetic-page",
    cases: [],
    counts: {},
  };
  const counts = { cases: 0, triggered: 0, ok_pages: 0, failed_pages: 0, failed: [], changed: 0, net_new_support: 0, expectation_violations: 0 };
  const violations = [];

  for (const item of PLAN) {
    const row = fixtureRows.get(item.fixture_case);
    const claim = row.recorded.claim;
    const contentId = "stage-c-" + item.id.toLowerCase();
    const videoUrl = "https://www.bilibili.com/video/" + contentId + "/";
    store.upsertItem({
      content_id: contentId, platform: "bilibili", canonical_key: canonicalizeUrl(videoUrl), url: videoUrl,
      title: row.recorded.claim.context?.title ?? "stage C fixture", origin: "synthetic",
      topics: [{ t: "news", w: 1 }], value_notes: { content_type: "资讯" }, annotation: { status: "ai" },
      comments: [], duration_s: 300,
    });
    const t = Number.isFinite(claim.t) ? claim.t : 0;
    store.upsertSegments(contentId, [{ t, text: claim.text }]);

    const stub = ruleStub(claim);
    const ai = { extractClaims: async () => ({ claims: [claim], degraded: false }), judgeStances: stub.judgeStances };
    const search = {
      provider: "stub-fixtures", mode: "stub", providerNames: ["stub-fixtures"],
      status: () => ({ mode: "stub", provider: "stub-fixtures", reason: null, budget: {} }),
      search: async (query) => ({
        ok: true, provider: "stub-fixtures", mode: "stub", query,
        notes: { from_cache: false, fetched_at: CLOCK, dropped: {}, requests: 0 },
        results: item.results.map((result) => ({ title: result.title, url: result.url, snippet: result.snippet, site: result.site, published_at: result.published_at ?? null })),
      }),
    };
    // 每个用例独立 verifier + 独立 content_id：互不影响，重复运行结果一致
    const verifier = createVerifier({ store, ai, search, pageReader, now: () => CLOCK });
    const out = await verifier.run(contentId, { force: true, trigger: "manual" });
    const round = out?.last_round ?? null;
    const ledger = round?.body_fetch ?? null;
    const stored = (store.getVerifications(contentId) ?? [])[0] ?? null;
    const note = Array.isArray(ledger?.items) ? ledger.items[0] ?? null : null;
    const summaryCall = stub.calls.find((call) => call.phase === "summary") ?? null;
    const bodyCall = stub.calls.find((call) => call.phase === "body") ?? null;
    const summaryStance = summaryCall?.stances?.[0] ?? null;
    const bodyStance = bodyCall?.stances?.[0] ?? null;

    // 段落定位：把 ledger 里的 paragraph_index 与引文分别映射回 fixtures 文件的行号
    // （同一份 HTML、同一个 htmlToParagraphs）。注意两者的口径不同：verifier 记的 paragraph_index 是
    // 「文档序第一段选中的段落」，被采信的引文可能来自相邻的那一段，所以引文要单独按逐字匹配回指。
    let ref = null;
    const sentBody = bodyCall?.sources?.[0]?.body ?? null;
    if (note && Number.isInteger(note.paragraph_index)) {
      const entry = served.get(note.url);
      if (entry) {
        const html = htmlOf(entry.page);
        const lines = html.split("\n");
        const paragraphs = htmlToParagraphs(html);
        const lineOf = (text) => {
          const at = lines.findIndex((line) => line.includes(text));
          return at >= 0 ? at + 1 : null;
        };
        const recorded = paragraphs.find((paragraph) => paragraph.index === note.paragraph_index) ?? null;
        const quote = note.quote ?? bodyStance?.quote ?? null;
        const quoted = quote ? paragraphs.find((paragraph) => paragraph.text === quote) ?? null : null;
        ref = {
          file: join(pagesDir, entry.page).slice(root.length + 1),
          recorded_index: note.paragraph_index,
          recorded_line: recorded ? lineOf(recorded.text) : null,
          recorded_text: recorded?.text ?? null,
          sent_paragraphs: sentBody ? sentBody.split(" ").filter(Boolean).length : null,
          quote,
          quote_index: quoted?.index ?? null,
          quote_line: quoted ? lineOf(quoted.text) : null,
          quote_verbatim: quote ? Boolean(quoted) : null,
          quote_in_other_paragraph: Boolean(quoted) && quoted.index !== note.paragraph_index,
        };
      }
    }
    // 同稿校验：多站转载的每个 URL 都读一遍，逐段比对（这次读取只用于比对，不参与判定）
    let duplicated = null;
    if (item.results.length > 1) {
      const reads = [];
      for (const result of item.results) {
        const page = await pageReader.read(result.url);
        reads.push({ url: result.url, ok: page.ok === true, paragraphs: page.ok === true ? page.paragraphs.map((paragraph) => paragraph.text) : [] });
      }
      duplicated = {
        urls: reads.map((read) => read.url),
        same_body: reads.every((read) => read.ok && JSON.stringify(read.paragraphs) === JSON.stringify(reads[0].paragraphs)),
        paragraphs: reads[0].paragraphs.length,
      };
    }

    const actual = {
      summary: summaryStance ? { stance: summaryStance.stance ?? null, missing: summaryStance.missing ?? null, relevant: summaryStance.relevant === true } : null,
      body: bodyStance ? { stance: bodyStance.stance ?? null, downgraded: bodyStance.downgraded ?? null } : null,
      changed: ledger?.changed ?? 0,
      ok_pages: ledger?.ok_pages ?? 0,
      failed_reason: note && note.ok === false ? note.reason ?? null : null,
      verdict: stored?.verdict ?? null,
      reason: stored?.reason ?? null,
      support: stored?.counts?.S ?? null,
      judged: stored?.counts?.independent ?? null,
      duplicated: stored?.search_notes?.dropped?.similar ?? null,
    };
    const mismatches = [];
    const check = (field, want, got) => {
      if (JSON.stringify(want) !== JSON.stringify(got)) mismatches.push({ field, want, got });
    };
    check("summary", item.expect.summary, actual.summary);
    if (item.expect.body !== undefined) check("body", item.expect.body, actual.body);
    check("changed", item.expect.changed, actual.changed);
    check("ok_pages", item.expect.ok_pages, actual.ok_pages);
    check("verdict", item.expect.verdict, actual.verdict);
    check("reason", item.expect.reason, actual.reason);
    check("support", item.expect.support, actual.support);
    check("judged", item.expect.judged, actual.judged);
    if (item.expect.failed_reason !== undefined) check("failed_reason", item.expect.failed_reason, actual.failed_reason);
    if (item.expect.duplicated !== undefined) check("duplicated", item.expect.duplicated, actual.duplicated);
    if (mismatches.length) {
      counts.expectation_violations += 1;
      violations.push({ case_id: item.id, mismatches });
    }

    counts.cases += 1;
    counts.triggered += ledger?.pages ? 1 : 0;
    counts.ok_pages += actual.ok_pages;
    if (actual.failed_reason) {
      counts.failed_pages += 1;
      counts.failed.push({ case_id: item.id, url: note?.url ?? null, reason: actual.failed_reason });
    }
    counts.changed += actual.changed;
    if (item.expect.support > 0 && actual.support === item.expect.support) counts.net_new_support += 1;

    if (violations.some((entry) => entry.case_id === item.id)) {
      console.log("");
      console.log("![" + item.id + "] 期望不符：" + mismatches.map((entry) => entry.field + " 期望 " + JSON.stringify(entry.want) + " 实际 " + JSON.stringify(entry.got)).join("；"));
    }
    console.log("");
    console.log("[" + item.id + " " + item.fixture_case + " → " + item.page + "] " + item.label);
    console.log("  断言：" + claim.text);
    console.log("  摘要判定：s1 " + describeStance(summaryStance) + "　→ 补查：" + (ledger?.pages ? "触发（本轮上限 " + (ledger.limit_pages ?? "-") + " 页）" : "未触发"));
    if (note) {
      console.log("  读页：" + note.source_id + " " + note.url + " → " + (note.ok ? "成功（耗时 N/A，桩计时）" : "失败：" + (note.reason ?? "-") + "（保留摘要判定）"));
    } else {
      console.log("  读页：没有发起读取");
    }
    if (ref) {
      console.log("  定位：实现记 index " + ref.recorded_index + "（" + ref.file + ":" + ref.recorded_line + " 起）· 送模型 " + (ref.sent_paragraphs ?? "-") + " 段");
      if (ref.quote) {
        console.log("  引文出处：第 " + ((ref.quote_index ?? ref.recorded_index) + 1) + " 段（index " + (ref.quote_index ?? ref.recorded_index) + "）"
          + ref.file + ":" + (ref.quote_line ?? ref.recorded_line)
          + (ref.quote_verbatim ? "　逐字匹配 fixtures 原文" : "　！引文在 fixtures 原文里找不到")
          + (ref.quote_in_other_paragraph ? "　（引文来自邻段，与 index 不是同一段）" : ""));
      }
    }
    if (bodyCall) console.log("  正文判定：s1 " + describeStance(bodyStance));
    if (duplicated) {
      console.log("  同稿校验：" + duplicated.urls.length + " 个 URL 的正文逐段相同 = " + (duplicated.same_body ? "是" : "否")
        + "（" + duplicated.paragraphs + " 段）；判定里被判为转载的重复来源 " + String(actual.duplicated ?? "-") + " 个");
    }
    console.log("  最终：" + actual.verdict + " / " + (actual.reason ?? "-") + "　S=" + actual.support + " C=0 独立来源=" + actual.judged);
    console.log("  期望：" + (mismatches.length ? "不符（" + mismatches.length + " 项）" : "符合"));

    report.cases.push({
      case_id: item.id,
      fixture_case: item.fixture_case,
      label: item.label,
      page: item.page,
      origin: "synthetic-page",
      claim: claim.text,
      results: item.results.map((result) => ({ url: result.url, title: result.title, site: result.site, status: result.status ?? 200 })),
      summary: actual.summary,
      body: actual.body,
      fetch: note ? { url: note.url, ok: note.ok === true, reason: note.reason ?? null, outcome: note.outcome ?? null, paragraph_index: note.paragraph_index ?? null, quote: note.quote ?? null, elapsed: "N/A（桩计时）" } : null,
      paragraph_ref: ref,
      duplicated,
      stage: { verdict: actual.verdict, reason: actual.reason, support: actual.support, judged: actual.judged, sources: Array.isArray(stored?.sources) ? stored.sources.map((source) => ({ source_id: source.source_id, stance: source.stance, downgraded: source.downgraded ?? null, evidence: source.evidence ?? null, paragraph: source.paragraph ?? null, quote: source.quote ?? null })) : [] },
      expected: item.expect,
      matches_expected: mismatches.length === 0,
      mismatches,
    });
  }

  report.counts = {
    cases: counts.cases,
    triggered_cases: counts.triggered,
    ok_pages: counts.ok_pages,
    failed_pages: counts.failed_pages,
    failed: counts.failed,
    changed: counts.changed,
    net_new_support: counts.net_new_support,
    expectation_violations: counts.expectation_violations,
    elapsed: "N/A（桩计时）",
    pages: PLAN.length,
    urls: served.size,
  };

  console.log("");
  console.log("计数：补查触发 " + counts.triggered + "/" + counts.cases + " 例 · 成功取文 " + counts.ok_pages + " 页 · 失败页 " + counts.failed_pages
    + (counts.failed.length ? "（" + counts.failed.map((entry) => entry.case_id + "=" + entry.reason).join("，") + "）" : "")
    + " · 改变立场 " + counts.changed + " · 净新增支持 " + counts.net_new_support + " · 期望违反 " + counts.expectation_violations + " · 每页耗时 N/A（桩计时）");
  console.log("分母：" + counts.cases + " 例 / " + report.counts.pages + " 个固定页面 / " + report.counts.urls + " 个 URL（p5 同一份 HTML 由 2 个域名提供）");
  console.log("声明：" + DISCLOSURE + "；本轮没有私钥，未调用真实博查与真实模型。");

  if (options["--report"]) {
    const reportPath = resolve(root, options["--report"]);
    mkdirSync(dirname(reportPath), { recursive: true });
    writeFileSync(reportPath, JSON.stringify(report, null, 1) + "\n");
    console.log("报告：" + (reportPath.startsWith(root + "/") ? reportPath.slice(root.length + 1) : reportPath));
  }

  if (counts.expectation_violations) process.exitCode = 1;
}
