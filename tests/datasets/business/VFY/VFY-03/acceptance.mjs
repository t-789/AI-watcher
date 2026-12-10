import { regression, script, manualCase } from "../../../reuse.mjs";

const schedule = "tests/server/verify-mode-acceptance.test.js";
export const cases = [
  regression("VFY-03-14", "BND-05 三档设置连接服务端门槛、冷却和新增材料", schedule,
    "设置三档后，播放门槛、冷却与新字幕按该档规则执行"),
  regression("VFY-03-15", "BND-05 三档采用相同的每视频滚动六次预算", schedule,
    "三档第七次都受每视频滚动预算限制，满二十四小时才释放最早轮次"),
  regression("VFY-03-16", "BND-05 同日第 4 个合资格视频与回访去重", schedule,
    "同一日四个不同合资格视频均展开，回访首条仍去重"),
  manualCase("VFY-03-17", "BND-05 展开记录超过 200 条后回访早期视频，记录淘汰边界", "tests/datasets/business/VFY/VFY-03/README.md"),
  regression("VFY-03-18", "BND-05 从服务端档位设置到扩展实际展开", schedule,
    "扩展轮询使用设置保存后的服务端策略按档位展开"),
  script("VFY-03-19", "BND-05 核验抽屉完整合成页回归", "tools/e2e/verify-check.mjs"),
  script("VFY-03-20", "BND-05 合成页记录展开历史达到及超过 200 条的实际行为", "tools/e2e/verify-popup-history-check.mjs"),
];
