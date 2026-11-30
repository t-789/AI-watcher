import { manualCase, regression } from "../../../reuse.mjs";

export const cases = [
  regression("VFY-02-01", "BND-04 同源转载只计一票，独立实测可增加票数", "tests/core/fact-verification.test.js",
    "同稿转载与独立实测按原件计票：support", "同稿转载与独立实测按原件计票：contradict"),
  regression("VFY-02-02", "BND-04 错年份、缺年份、参考链接与同原件冲突的对照", "tests/core/fact-verification.test.js",
    "一手与二档同口径相反走矛盾，错年份、缺年份和同原件冲突都排除",
    "单一一手反驳显示错误，无提醒；检索失败、参考链接与无来源保留各自原因"),
  regression("VFY-02-03", "BND-04 错对象全链路不升级，同款反证可升级", "tests/server/verify-guards.test.js",
    "A4 全链路：两条档位 2 来源都把另一款型号的反驳说成这款 → 不产生自动提示；换成同款引文才升级为 contradicted"),
  regression("VFY-02-04", "BND-04 正向一手资料进入计票，讨论帖只作参考", "tests/core/fact-verification.test.js",
    "Python 官方原件一票足以给正确，讨论帖只作参考，兼容四档只有实际旧档投票"),
  regression("VFY-02-05", "BND-04 字幕与来源术语疑似转写差异时保留差异，缺证据不计支持",
    "tests/core/evidence-match.test.js",
    "电动自行车：政策名更具体不再直接拒绝，但条款字面差异保留为缺证据",
    "数字不同不算「疑似转写差异」：20万 vs 882万、2024年版 vs 2024年7"),
  regression("VFY-02-06", "BND-04 疑似字幕单位差异不能转成有效方向票",
    "tests/core/fact-verification.test.js", "实际引文校验不采信相邻机型，疑似字幕单位差异不给票"),
  regression("VFY-02-07", "BND-04 来源只证明事件的一个环节时不支持整条断言",
    "tests/core/evidence-match.test.js", "嫦娥六号：两种名称对应同一任务，但着陆报道只覆盖后来的结果 → 不是整句支持"),
  manualCase("VFY-02-08", "BND-04 口播、字幕与来源对照，检查单位、漏否定词和纯音频差异",
    "tests/datasets/business/VFY/VFY-02/README.md"),
];
