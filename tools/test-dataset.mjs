import { parseArgs } from "node:util";
import { existsSync } from "node:fs";
import { createReportStore, datasetVersion, reportActor, runMetadata } from "../tests/datasets/reporting.mjs";
import { printResults, runCases, statusOf } from "../tests/datasets/run-cases.mjs";

import { datasets } from "../tests/datasets/catalog.mjs";

const help = `用法
  npm run test:dataset -- [--set 测试集] [--case ID] [--list]
  npm run test:dataset -- --set 测试集 [--case ID] --manual

默认运行全部离线开发用例。测试集包括 ${[...datasets.keys()].join("、")}。
--set 也可指定场景家族，例如 RLY-01
--mode offline|model   离线检查或显式运行真实模型
--split dev|holdout    选择语义划分，未划分的测试集沿用全部
--list                 列出用例、模式与划分
--check-catalog        校验需求、家族、资料路径与任务卡
--ci                   离线执行并打印逐例结果，不写入本地总表
--manual               打开真人任务材料，适用时启动预览
--actor ID             指定执行者的仓库账号
--report DIR           指定本地失败详情目录
--keep                 将本轮失败详情长期保留
--keep-result RUN_ID   将已有失败详情长期保留
--help, -h             显示帮助`;

function printReport({ runId, summaryPath, detailPath, cleanupWarning }) {
  console.log("运行编号 " + runId);
  console.log("运行总表 " + summaryPath);
  if (detailPath) console.log("失败详情 " + detailPath);
  if (cleanupWarning) console.error(cleanupWarning);
}

async function main(args) {
  const { values } = parseArgs({
    args,
    options: {
      set: { type: "string" },
      case: { type: "string" },
      mode: { type: "string" },
      split: { type: "string" },
      list: { type: "boolean" },
      "check-catalog": { type: "boolean" },
      ci: { type: "boolean" },
      manual: { type: "boolean" },
      actor: { type: "string" },
      report: { type: "string" },
      keep: { type: "boolean" },
      "keep-result": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help) {
    console.log(help);
    return 0;
  }
  if (values["check-catalog"]) {
    if (Object.keys(values).length !== 1) throw new Error("--check-catalog 单独使用");
    const { checkCatalog } = await import("../tests/datasets/validate-catalog.mjs");
    await checkCatalog();
    return 0;
  }

  if (values["keep-result"] !== undefined) {
    if (values.set !== undefined || values.case !== undefined || values.list || values.manual || values.keep ||
        values.mode !== undefined || values.split !== undefined || values.ci) {
      throw new Error("--keep-result 仅可与 --actor 或 --report 一起使用");
    }
    const actor = reportActor(values.actor);
    const store = createReportStore({ actor, directory: values.report });
    printReport(await store.keepResult(values["keep-result"]));
    return 0;
  }

  const set = values.set?.toUpperCase();
  const mode = values.mode ?? (values.manual ? "manual" : "offline");
  const split = values.split ?? "dev";
  const family = set !== undefined && !datasets.has(set) ? set : null;
  if (family !== null && ![...datasets.values()].some(({ families }) => families.includes(family))) {
    throw new Error("未知测试集 " + values.set);
  }
  if (values.mode !== undefined && !["offline", "model"].includes(values.mode)) throw new Error("--mode 只能是 offline 或 model");
  if (!["dev", "holdout"].includes(split)) throw new Error("--split 只能是 dev 或 holdout");
  if (values.manual && values.mode !== undefined) throw new Error("--manual 不可与 --mode 同时使用");
  if (values.ci && (mode !== "offline" || values.keep || values.actor || values.report)) {
    throw new Error("--ci 仅运行离线检查，不接受 --actor、--report 或 --keep");
  }

  const selected = [];
  const available = [];
  for (const [name, dataset] of datasets) {
    if (family ? !dataset.families.includes(family) : set && set !== name) continue;
    for (const path of dataset.modules) {
      if (family && path.split("/").at(-2) !== family) continue;
      const runner = await import("../" + path);
      const matching = runner.cases.filter(({ id }) => values.case === undefined || values.case === id)
        .map((entry) => ({ ...entry, mode: entry.mode ?? "offline", split: entry.split ?? dataset.split }));
      if (runner.preview && values.manual) {
        for (const entry of matching) {
          entry.mode = "manual";
          entry.card = "tests/datasets/user-tasks/TASK/TASK-02/README.md";
        }
      }
      available.push(...matching);
      const cases = matching.filter((entry) =>
        (values.list && values.mode === undefined && !values.manual || entry.mode === mode) &&
        (entry.split === null || (values.list && values.split === undefined) || entry.split === split));
      if (cases.length) selected.push({ name: family ?? name, path, runner, cases });
    }
  }
  if (!available.length) throw new Error("找不到用例 " + values.case);
  if (!selected.length) {
    const choices = [...new Set(available.map((entry) => [entry.mode === "manual" ? "--manual" : "--mode " + entry.mode,
      entry.split ? "--split " + entry.split : ""].filter(Boolean).join(" ")))];
    throw new Error("此筛选组合没有用例，可用 " + choices.join("；"));
  }

  if (values.list) {
    for (const { name, cases } of selected) {
      for (const entry of cases) console.log(name + " " + entry.id + " [" + entry.mode + "/" + (entry.split ?? "未划分") + "] " + entry.title);
    }
    return 0;
  }
  if (values.manual) {
    for (const { runner, cases } of selected) {
      for (const { id, title, card } of cases) console.log(id + " " + title + "  " + card);
      if (runner.preview) await runner.preview(cases);
    }
    console.log("以上为真人执行材料。按任务卡记录操作、观察和复述。");
    return 0;
  }

  const actor = values.ci ? null : reportActor(values.actor);
  const store = values.ci ? null : createReportStore({ actor, directory: values.report });
  const splits = Object.fromEntries(selected.map(({ name, cases }) => [name, cases[0].split ?? "unpartitioned"]));
  const files = selected.flatMap(({ path, cases }) => [path, ...cases.flatMap((entry) => entry.sources ?? [])]);
  const metadata = store && runMetadata({
    actor,
    mode,
    scope: { sets: Object.keys(splits), case_id: values.case ?? null },
    splits,
    dataVersion: datasetVersion([...files, "tests/datasets/pilot-fixture.mjs", "tests/core/helpers.js"]
      .filter((file) => existsSync(new URL("../" + file, import.meta.url)))),
  });

  const results = [];
  for (const { runner, cases } of selected) {
    try {
      results.push(...await (runner.run ?? runCases)(cases));
    } catch (error) {
      results.push(...cases.map((entry) => ({ ...entry, error, status: statusOf(error) })));
    }
  }
  const exitCode = printResults(results);
  if (!store) return exitCode;
  try {
    const report = await store.save(metadata, results, { keep: values.keep });
    if (report) printReport(report);
    return exitCode;
  } catch (error) {
    console.error("本轮结果留存失败：" + error.message);
    return exitCode === 1 ? 1 : 2;
  }
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  console.error("查看用法：npm run test:dataset -- --help");
  process.exitCode = 2;
}
