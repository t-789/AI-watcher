import { manualCase, regression } from "../../../reuse.mjs";

export const cases = [
  regression("CAP-01-01", "ENG-01 主库同页去重、新访问保留，page 仅补元信息", "tests/server/ingest.test.js",
    "同一 session+page 内同一内容重复上报只计一次曝光，新的 url/会话再增加",
    "page 只补全内容元信息、不计曝光；actions 落库并去重"),
  regression("CAP-01-02", "ENG-01 浏览分析按上下文去重、同批保留较完整可见记录", "tests/stream-analysis/server.test.js",
    "同批结算保留最长可见时长和注视记录",
    "P1-3 曝光去重键带页面上下文：同会话同视频在首页与相关推荐各算一次"),
  regression("CAP-01-03", "ENG-01 可见 50% 与连续时间的正反对照", "tests/stream-analysis/visibility.test.js",
    "≤50% 可见只有 100ms 然后降到 10% 挂 4 秒：不应算成 4 秒（组员复现的那条）",
    "稳定 50% 可见 4 秒：算 4 秒，够格曝光也够格注视",
    "两段各 200ms 的可见时间不能凑成连续 300ms 曝光"),
  regression("CAP-01-04", "ENG-01 切视频前后字幕与播放区间、字幕关闭及失败重试", "tests/ext/capture-transcript.test.js"),
  regression("CAP-01-05", "ENG-01 服务端字幕定位、区间并集与导出回查", "tests/server/transcript.test.js"),
  manualCase("CAP-01-06", "ENG-01 合成页双采集器并行读回与真实页切换", "tests/datasets/cross-module/CAP/CAP-01/README.md"),
];
