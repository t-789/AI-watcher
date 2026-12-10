import { regression } from "../../../reuse.mjs";

export const cases = [
  regression("BRW-02-01", "BND-06 无计划、未配置与无结论分别保留原因，弃判时球保持沉默", "tests/stream-analysis/newlogic-acceptance.test.js",
    "新版无计划保持未知，悬浮球前瞻弃判；有数据无结论独立于未配置"),
  regression("BRW-02-02", "BND-06 错绑依据不能组成可用的表述", "tests/stream-analysis/newlogic-acceptance.test.js",
    "新版拒绝错绑依据和推断平台意图，合格表述保留事实绑定"),
  regression("BRW-02-03", "BND-06 样本门槛、有数据无结论及页面事实依据", "tests/stream-analysis/newlogic-acceptance.test.js",
    "新版分别核对样本门槛、有数据无结论与页面依据"),
  regression("BRW-02-04", "BND-06 正式接口弃判时球环保持空", "tests/stream-analysis/newlogic-acceptance.test.js",
    "浏览分析正式接口保留打开和播放，前瞻弃判时不返回球环"),
];
