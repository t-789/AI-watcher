import { manualCase, regression } from "../../../reuse.mjs";

export const cases = [
  regression("REC-03-01", "FUN-03 有据理由只附加文字，候选 ID、次序及链接保持一致", "tests/server/recommend.test.js",
    "AI 只写 why：不增删条目、不改顺序、不改 url"),
  regression("REC-03-02", "FUN-03 非法候选引用和模型失败触发回退", "tests/server/recommend.test.js",
    "AI 失败 / 返回垃圾：why 全为 null，接口仍 200，顺序不变",
    "AI 编造不存在的 id 被丢弃，超长 why 被裁剪到 40 字"),
  regression("REC-03-03", "FUN-03 本地说明回退及缓存隔离", "tests/server/narrative-cache.test.js",
    "降级态（无 key）走模板句，且不写缓存",
    "目标版本变化会让叙述失效（目标主题变了，结论也会变）"),
  regression("REC-03-04", "FUN-03 不相干证据移除，合适搜索入口替代", "tests/server/suggestions.test.js",
    "建议说'补充时事'但证据全是游戏 → 证据被清空并补搜索链接",
    "同主题内容存在时保留证据、不加搜索链接",
    "模型不可用时，兜底建议沿目标主题生成搜索链接（不拿不相干证据凑数）"),
  manualCase("REC-03-05", "FUN-03 人工核对推荐理由与观察叙述的依据", "tests/datasets/business/REC/REC-03/README.md"),
];
