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
    const metrics = makeMetrics({ platform: { impCount: 40, noveltyCount: 2, ranked: [["游戏", 0.4], ["知识", 0.35], ["生活", 0.25]], ctx_counts: { home: 40, search: 0, video_related: 0 } } });
    assert.equal(triState(def, metrics, config), "on");
    const evidence = buildDisplay({ fired: [{ def }] }, metrics, config).it;
    assert.deepEqual(evidence.map(({ eventId, slot, vars }) => ({ eventId, slot, vars })),
      [{ eventId: "E9", slot: "it.switch", vars: { n: 2 } }]);
    const { state, mech } = phrasesOf(def, metrics, config);
    assert.doesNotMatch([state, mech].join(" "), /试(?:探|哪一|哪种)|在试|留住(?:你|用户)|让你多看|始终没定下来/);
  }),
  caseOf("BRW-02-03", "BND-06 E19 已触发时不推断平台给用户归类", () => {
    const def = eventById("E19");
    const metrics = makeMetrics({ platform: { impCount: 140, knownRate: 0.8, ranked: [["科技", 0.8], ["知识", 0.2]] } });
    assert.equal(triState(def, metrics, config), "on");
    const evidence = buildDisplay({ fired: [{ def }] }, metrics, config).it;
    assert.deepEqual(evidence.map(({ eventId, slot, vars }) => ({ eventId, slot, vars })),
      [{ eventId: "E19", slot: "it.bias", vars: { cat: "科技", share: 0.8 } }]);
    const { state, mech } = phrasesOf(def, metrics, config);
    assert.doesNotMatch([state, mech].join(" "), /把你归|给你贴|用户画像|给用户贴|认定你属于|猜你喜欢|像同一类人/);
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
  caseOf("BRW-02-06", "BND-06 E9 恰好达门槛时成立，曝光、新类目数、占比和一次搜索分别对照", () => {
    const def = eventById("E9");
    const ranked = Array.from({ length: 10 }, (_, index) => ["类目" + index, 0.1]);
    const platform = { impCount: 20, noveltyCount: 2, ranked, ctx_counts: { home: 20, search: 0, video_related: 0 } };
    const scenarios = [
      [{}, "on"],
      [{ impCount: 19 }, "off"],
      [{ noveltyCount: 1 }, "off"],
      [{ ranked: Array.from({ length: 11 }, (_, index) => ["类目" + index, 1 / 11]) }, "hint"],
      [{ ctx_counts: { home: 20, search: 1, video_related: 0 } }, "off"],
    ];
    for (const [patch, expected] of scenarios) {
      assert.equal(triState(def, makeMetrics({ platform: { ...platform, ...patch } }), config), expected, JSON.stringify(patch));
    }
  }),
  regression("BRW-02-07", "BND-06 E19 曝光量、已归类比例和头部类目份额分别达标才成立",
    "tests/stream-analysis/events.test.js", "E19 曝光量、已归类比例和头部类目份额分别达标才成立"),
];
