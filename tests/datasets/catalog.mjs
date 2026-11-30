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
  TASK: ["user-tasks", 5],
  UI: ["user-tasks", 1],
};
const partitioned = new Set(["REC", "VFY", "BRW", "PER"]);

export const datasets = new Map(Object.entries(sets).map(([name, [group, count]]) => {
  const families = Array.from({ length: count }, (_, index) => name + "-" + String(index + 1).padStart(2, "0"));
  const modules = families.map((family) => "tests/datasets/" + group + "/" + name + "/" + family + "/cases.mjs");
  if (name === "REC") modules.push("tests/datasets/business/REC/REC-01/fit.mjs", "tests/datasets/business/REC/REC-04/display.mjs");
  if (name === "TASK") modules.push("tests/datasets/user-tasks/TASK/TASK-02/preview.mjs");
  return [name, { split: partitioned.has(name) ? "dev" : null, families, modules }];
}));
