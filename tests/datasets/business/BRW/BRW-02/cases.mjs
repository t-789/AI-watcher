import assert from "node:assert/strict";
import { buildDisplay } from "../../../../../src/core/stream-analysis/display.js";
import { eventById, phrasesOf, triState } from "../../../../../src/core/stream-analysis/events.js";
import { makeMetrics, TEST_CFG as config } from "../../../../stream-analysis/fixtures.mjs";
import { caseOf, manualCase, regression } from "../../../reuse.mjs";

export const cases = [
  regression("BRW-02-01", "BND-06 样本足无信号和样本不足分别呈现", "tests/stream-analysis/conclusion.test.js",
    "全绿：样本够且一条负向都没成立时，改成正向表述，不再说「看不出」",
    "空态：数据不足时仍然是「看不出」+ 缺什么，不能说「没事」"),
  caseOf("BRW-02-02", "BND-06 E9 已触发时不推断平台在尝试留住用户", () => {
    const def = eventById("E9");
    const metrics = makeMetrics({ platform: { impCount: 40, noveltyCount: 4, ranked: [["游戏", 0.4], ["知识", 0.35], ["生活", 0.25]], ctx_counts: { home: 40, search: 0, video_related: 0 } } });
    assert.equal(triState(def, metrics, config), "on");
    assert.doesNotMatch(phrasesOf(def, metrics, config).mech, /在试|试探|留住你/);
  }),
  caseOf("BRW-02-03", "BND-06 E19 已触发时不推断平台给用户归类", () => {
    const def = eventById("E19");
    const metrics = makeMetrics({ platform: { impCount: 140, knownRate: 0.8, ranked: [["科技", 0.8], ["知识", 0.2]] } });
    assert.equal(triState(def, metrics, config), "on");
    assert.doesNotMatch(phrasesOf(def, metrics, config).mech, /把你归|给你贴|用户画像/);
  }),
  caseOf("BRW-02-04", "BND-06 单侧已占五行时两条新证据最多再显示一条", () => {
    const rows = (values) => values.map((value) => ({ slot: "it.switch", value }));
    const fired = [...[1, 2, 3, 4, 5].map((value) => ({ def: { id: "one-" + value, evidence: () => rows([value]) } })),
      { def: { id: "two", evidence: () => rows([6, 7]) } },
      { def: { id: "overflow", evidence: () => rows([8]) } }];
    const display = buildDisplay({ fired }, makeMetrics(), config);
    assert.equal(display.it.length, 6);
    assert.equal(display.more, 1);
    assert.ok(!display.covered.includes("overflow") && !display.missing.includes("overflow"));
  }),
  manualCase("BRW-02-05", "BND-06 抽屉双空态、依据容量与省略说明核对", "tests/datasets/user-tasks/TASK/TASK-03/README.md"),
];
