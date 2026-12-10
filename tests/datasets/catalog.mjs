// 每个场景家族在 TEST-B 有对应条目。语义样本单独声明保留划分。
const sets = {
  REC: ["business", 6],
  VFY: ["business", 3],
  BRW: ["business", 2],
  PER: ["business", 2],
  CAP: ["cross-module", 1],
  DET: ["cross-module", 1],
  DAT: ["cross-module", 2],
  OUT: ["cross-module", 2],
  DSK: ["cross-module", 1],
  RLY: ["cross-module", 1],
  STB: ["cross-module", 3],
  TASK: ["user-tasks", 5],
  UI: ["user-tasks", 1],
};
const partitioned = new Set(["REC", "VFY", "PER"]);

export const datasets = new Map(Object.entries(sets).map(([name, [group, count]]) => {
  const families = Array.from({ length: count }, (_, index) => name + "-" + String(index + 1).padStart(2, "0"));
  const modules = families.map((family) => "tests/datasets/" + group + "/" + name + "/" + family + "/cases.mjs");
  if (name === "REC") modules.push("tests/datasets/business/REC/REC-01/fit.mjs", "tests/datasets/business/REC/REC-04/display.mjs");
  if (name === "VFY") modules.push("tests/datasets/business/VFY/VFY-01/acceptance.mjs", "tests/datasets/business/VFY/VFY-03/acceptance.mjs");
  if (name === "DAT") modules.push("tests/datasets/cross-module/DAT/DAT-02/concurrency.mjs");
  if (name === "TASK") modules.push("tests/datasets/user-tasks/TASK/TASK-02/preview.mjs", "tests/datasets/user-tasks/TASK/TASK-03/acceptance.mjs");
  return [name, { split: partitioned.has(name) ? "dev" : null, families, modules }];
}));
