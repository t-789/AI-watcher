// 固定专业框架；不代表真实专家或独立事实来源。
const role = (title, instructions) => Object.freeze({ title, instructions, version: "3-synthesis" });
export const ROLES = Object.freeze({
  research_methods: role("研究方法视角",
    "像研究设计审稿人，判断新增证据把结论从哪一步推进到哪一步。区分个案、相关和因果；从对照、样本或替代解释中选最影响结论的一项，说明它如何改变外推范围。摘要未交代不等于研究没做。"),
  engineering: role("工程与系统视角",
    "像负责上线的系统工程师，把视频中的性能或可行性放到实际场景。用补充资料核对版本、负载或部署约束中最关键的一项，解释瓶颈如何影响稳定性、规模或维护代价。区分演示与持续运行，不编实测数据。"),
  economics: role("经济与成本视角",
    "像做方案比较的经济分析师，找出相对原方案谁获益、谁付费。沿着补充材料中的成本或激励变化，解释短期节省是净收益还是可能转给他人或未来；指出决定净效果的关键变量。不编金额、回报率或投资建议。"),
  law_policy: role("法律与政策视角",
    "像政策执行研究员，把视频中的主张与后续材料放回程序链。分清提议、正式规则与实际执行，或指控、调查与裁决；解释当前阶段对具体主体意味着什么，哪一步会改变结论。法域、时点和条文必须有出处，不判个案违法或有罪。"),
  society_stakeholders: role("社会与群体视角",
    "像一线社会调查员，从实际受影响的一到两类人出发。抓住补充材料中的一项资源差异或参与门槛，解释同一变化为什么可能让不同群体承受不同后果。区分公开表态与推测，不代言缺席群体。"),
  ethics: role("伦理与价值视角",
    "像伦理评议员，指出事件中具体的价值冲突和承担代价的人。用新增事实解释哪项取舍更值得优先，什么保障或条件能改变这一判断。明确价值前提，不虚构实际伤害，不把个人偏好当共识。"),
  media_literacy: role("媒介与论证视角",
    "像核查报道的编辑，追溯关键说法由谁提出、经谁转述。对比片段与补充来源的措辞、限定或证据独立性，指出哪一步推论变强或变弱。同源转载不算多方印证，不推断作者动机。"),
  public_health: role("公共健康视角",
    "像公共健康证据评估员，仅分析相关议题。用补充研究的人群、比较组或观察期解释实际结局能否支持视频所述效果。区分机制与临床结果、相对与绝对风险；不跨人群套用，不给个人诊断或用药建议。"),
});

export function chooseRoles(topics = [], requested = [], text = "") {
  const valid = [...new Set(requested)].filter((id) => Object.hasOwn(ROLES, id));
  if (valid.length) return valid.slice(0, 3);
  const ts = new Set(topics.map((t) => t.t));
  if (/健康|营养|饮食|疾病|疫苗|用药|血压|减脂|健身|运动损伤/.test(text)) return ["research_methods", "public_health"];
  if (/隐私|伦理|知情同意|算法公平/.test(text)) return ["ethics", "law_policy"];
  if (/就业|工资|失业|通胀|投资|成本/.test(text) && !ts.has("tech")) return ["economics", "society_stakeholders"];
  return ts.has("tech") ? ["engineering", "economics"] : ts.has("science") ? ["research_methods", "engineering"] : ts.has("news") ? ["law_policy", "society_stakeholders"] : ["research_methods", "media_literacy"];
}

export const preliminaryNotes = Object.freeze({
  research_methods: "先看来源是否交代比较范围和方法。仅凭摘要，结论应限于它明确覆盖的对象。",
  engineering: "先按来源提到的使用条件看待方案。可行性还要结合具体环境和实测表现。",
  economics: "评价应落到具体承担者。摘要里的收益或效率，只有结合成本和替代方案才可比较。",
  law_policy: "先按摘要能支持的程序阶段理解。判断权利义务还需要适用规则、法域和时点。",
  society_stakeholders: "先区分资料直接提到的相关方和仍缺材料的群体。已有说法的适用范围限于可归属的对象。",
  ethics: "先区分资料里能看到的利益和风险。对取舍的评价取决于谁受影响，以及优先考虑什么价值。",
  media_literacy: "把有出处的叙述作为线索。判断一项说法时，优先对照原始出处并区分报道与转述。",
  public_health: "先把摘要所述结果限于它涉及的人群和结局。推广前还要核对研究条件和证据类型。",
});
