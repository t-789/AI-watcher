import { regression } from "../../../reuse.mjs";

export const cases = [
  regression("BRW-01-01", "FUN-05 固定轨迹回查供给、无曝光账本、判定与事实单", "tests/stream-analysis/newlogic-acceptance.test.js",
    "新版供给、直接打开条目、重复判定与事实单按固定轨迹一致"),
  regression("BRW-01-02", "FUN-05 正式入口区分仅打开、仅播放、主动搜索与供给", "tests/stream-analysis/newlogic-acceptance.test.js",
    "正式入口下仅打开、仅播放和仅搜索均进对应账本，视频页相关推荐不进首页供给"),
];
