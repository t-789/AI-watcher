// F1d：恢复 18 道 Q2* 两阶段裁定（正文阶段）。
// 依据：labels/rework-dev-p-body.jsonl 的逐条目 web_body 立场标注 + 冻结正文逐字引文 + 来源档位（factSourceFor）。
// 判据（STAGE-B-CONTRACT §9）：①材料把该值判给别的对象/口径 → false；②材料根本不提 → abstain+gap；③无法排除其它归属 → abstain+gap。
// 用法：node tools/restore-q2-body-verdicts.mjs [--check]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { factSourceFor } from "../../../../src/core/fact-sources.js";
import { factSourceCatalog } from "../../../../src/server/fact-source-catalog.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, "..");
const CHECK = process.argv.includes("--check");
const jsonl = (p) => existsSync(p) ? readFileSync(p, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : [];

// 逐题裁决：body 值 + 依据（引用条目号与档位，说明为何能定向或只能待补证）
const RULINGS = {
  "Q2NAT242/C1": { body: "false", basis: "#1/#6 tier1 国家统计局原文“在中部地区就业的农民工月均收入4745元”，而5368元判给东部地区——值被赋予另一主体" },
  "Q2NAT242/C2": { body: "false", basis: "#6 tier1 “从事制造业的农民工占27.9%…从事建筑业占14.3%”——27.9%属于制造业，断言主体错位" },
  "Q2NAT243/C1": { body: "false", basis: "#2 tier1 华为官网“6800 mAh（典型值）”——断言称额定容量为 6800，材料把该值判给典型值口径" },
  "Q2NAT243/C2": { body: "true", basis: "#2 tier1 华为官网“约 234 g（含电池）”与断言逐字一致" },
  "Q2NAT244/C1": { body: "abstain", basis: "该题 tier<=2 候选为 0，支持标注全部位于 tier3（python docs 镜像），按来源政策不构成正文级证据" },
  "Q2NAT244/C2": { body: "abstain", basis: "同上：tier<=2 候选为 0，正文级证据缺位" },
  "Q2NAT245/C1": { body: "true", basis: "#6 tier1 中国载人航天工程办公室“评审完成后，NASA将确定‘探索任务’-1日期”" },
  "Q2HRD242/C1": { body: "false", basis: "#6 tier1 “样本覆盖1730个调查县（区）、8613个调查小区”——8613 属调查小区，断言称县区" },
  "Q2HRD242/C2": { body: "true", basis: "#6 tier1 “初中文化程度占52.1%”与断言一致" },
  "Q2HRD243/C1": { body: "false", basis: "#2 tier1 华为官网“支持 50 W 华为无线超级快充”，断言称 80 W" },
  "Q2HRD243/C2": { body: "abstain", basis: "裁决保留 abstain：摄像头段落缺前置/后置归属标签，材料不能排除其它归属（已写入 verification-overrides）" },
  "Q2HRD243/C3": { body: "false", basis: "#2 tier1 “支持 18 W 有线反向充电”，断言称 50 W" },
  "Q2HRD243/C6": { body: "false", basis: "#2 tier1 “典藏版：约 235 g（含电池）”，断言称 245 g" },
  "Q2HRD244/C1": { body: "abstain", basis: "裁决保留 abstain：tier1 的 docs.python.org 冻结正文为 too_large，可读正文均来自 tier3（已写入 verification-overrides）" },
  "Q2HRD245/C1": { body: "true", basis: "#6 tier1 “SLS火箭的设计可以接受的风险满足系统要求”" },
  "Q2HRD247/C1": { body: "true", basis: "#6 tier1 “2024年进城农民工人均居住面积24.7平方米”；摘要阶段即已定向，正文同值" },
  "Q2HRD247/C2": { body: "false", basis: "#1/#6 tier1 “从事制造业农民工月均收入4978元…从事建筑业5743元”——5743 属建筑业" },
  "Q2HRD247/C5": { body: "true", basis: "#6 tier1 “500万人以上城市人均居住面积20.4平方米”" },
};

const stage1 = jsonl(join(DIR, "labels", "stage1", "rework-dev-p-verdicts.jsonl"));
const byKey = new Map(stage1.map((r) => [r.case_id + "/" + r.claim_id + "/" + r.snapshot_id, r]));
const out = [];
const adjudication = [];
for (const [taskKey, rule] of Object.entries(RULINGS)) {
  const [caseId, claimId] = taskKey.split("/");
  const src = stage1.find((r) => r.case_id === caseId && r.claim_id === claimId);
  if (!src) { console.error("缺 stage1 摘要裁定：" + taskKey); process.exitCode = 1; continue; }
  const key = src.case_id + "/" + src.claim_id + "/" + src.snapshot_id;
  out.push({
    case_id: src.case_id, claim_id: src.claim_id, snapshot_id: src.snapshot_id,
    snippet: src.snippet, body: rule.body, gap: rule.body === "abstain" ? (src.gap ?? null) : null,
    annotator: "adjudicator-f1",
  });
  adjudication.push({ task_id: key, snippet: src.snippet, body: rule.body, basis: rule.basis, adjudicated_by: "adjudicator-f1" });
}
console.log((CHECK ? "[check] " : "") + "恢复正文裁定 " + out.length + " 题（true " + out.filter((r) => r.body === "true").length
  + " / false " + out.filter((r) => r.body === "false").length + " / abstain " + out.filter((r) => r.body === "abstain").length + "）");
console.log("stage1 中仍有摘要裁定但未纳入自定义的题：" + (stage1.length - out.length));
if (CHECK) process.exit(0);
writeFileSync(join(DIR, "verdicts", "rework-dev-p-body-verdicts.jsonl"), out.map((r) => JSON.stringify(r)).join("\n") + "\n");
writeFileSync(join(DIR, "runs", "f1-q2-body-adjudication.json"), JSON.stringify({ note: "F1d 恢复 Q2* 正文阶段裁定：逐题依据见 basis，材料引文取自冻结正文与 web_body 立场标注", rows: adjudication }, null, 2) + "\n");
console.log("已写入 verdicts/rework-dev-p-body-verdicts.jsonl 与 runs/f1-q2-body-adjudication.json");
