// 本地视频标注：主画像的 10 主题不再调用模型，而是先用浏览分析同一套 13 类
// 规则（分区号 → 标题词表 → 静态字 n-gram 模型）认出类目，再投影成 10 主题。
//
// 原因：
//   · 产品口径 D2 明确“运行时分类不得依赖大模型”；
//   · 主画像和浏览分析原来各跑一套（AI 10 主题 / 本地 13 类），同一个视频两边
//     名称和结果都可能不一样，用户会看到“两套打标”。
// 本文件只做纯计算；配置由调用方装载后传入。
//
// 证据顺序（只用页面已渲染文字）：
//   分区号/分区名 → 标题 + UP 词表 → 标题字 n-gram 模型 → 简介/标签词表回退。
// 简介回退只在前面全判不出时启用，不能直接拼进标题（长简介会把标题模型的 margin 拉低）。

import { themeWeightsOf } from "../core/taxonomy.js";

/** 本地分类规则版本：后续改词表/权重/内容类型映射时递增，启动迁移据此重标。 */
export const LOCAL_LABEL_VERSION = "local-13-v2";

/** 本地内容类型：只用于事实核验门控分流，不再让模型承担分类。 */
export function contentTypeOf(item, category) {
  const text = [item?.title, item?.desc].filter((s) => typeof s === "string").join(" ").toLowerCase();
  if (/评测|测评|实测|开箱|上手|对比|体验/.test(text)) return "评测";
  if (/教程|教学|入门|怎么|如何|方法|技巧|讲解|零基础|从零/.test(text)) return "教程";
  if (/观点|评论|看法|解读|时评|分析|简评/.test(text)) return "观点";
  if (category === "资讯") return "资讯";
  if (/vlog|日常|记录|生活|美食|探店|穿搭|时尚/.test(text) || ["生活", "美食", "时尚"].includes(category)) return "vlog";
  if (["动画", "游戏", "影视", "音乐", "舞蹈", "体育"].includes(category)) return "娱乐";
  if (["知识", "科技"].includes(category)) return "资讯";
  return "资讯";
}

/**
 * @param {object} loaded loadStreamAnalysisConfig() 的返回值
 * @returns {(item:object)=>{content_id?:string,source:"local",topics:Array,content_type:string,
 *   cat_l1:string|null,cat_source:string,cat_conf:number}}
 */
export function createLocalLabel(loaded) {
  const classifier = loaded?.classifier;
  const inferencer = loaded?.inferencer;
  const textModel = loaded?.textModel;

  return function localLabel(item) {
    const title = typeof item?.title === "string" ? item.title : "";
    const upName = typeof item?.source_name === "string"
      ? item.source_name
      : (typeof item?.up_name === "string" ? item.up_name : "");
    const desc = typeof item?.desc === "string" ? item.desc.trim() : "";
    const tags = Array.isArray(item?.tags)
      ? item.tags.filter((tag) => typeof tag === "string" && tag.trim()).join(" ")
      : "";
    let cls = null;

    // 1) 分区号 / 分区名（主画像目前通常拿不到，但保留这条更强证据的入口）
    if (classifier && (item?.tid != null || item?.tid_v2 != null || item?.tname)) {
      const hit = classifier.classify({ tid: item.tid, tid_v2: item.tid_v2, tname: item.tname });
      if (hit?.cat_l1) cls = hit;
    }
    // 2) 标题 + UP 名词表
    if (!cls?.cat_l1 && inferencer && (title || upName)) {
      const guess = inferencer.infer({ title, upName });
      if (guess?.cat_l1) cls = { cat_l1: guess.cat_l1, cat_source: "inferred", cat_conf: guess.cat_conf };
    }
    // 3) 静态字 n-gram 权重表（不训练、不联网、不调模型）
    if (!cls?.cat_l1 && textModel && title) {
      const guess = textModel.classify({ title, upName });
      if (guess?.cat_l1) cls = { cat_l1: guess.cat_l1, cat_source: "inferred", cat_conf: guess.conf };
    }
    // 4) 视频页标签/简介的高精度词表回退。只在前三层全失败时启用：
    //    标题已知时不拿页面补充信息改判；不把长简介拼进标题字 n-gram，避免压过标题信号。
    //    标签是页面直接给出的元信息，优先于简介。
    if (!cls?.cat_l1 && inferencer && tags) {
      const guess = inferencer.infer({ tags: [tags] });
      if (guess?.cat_l1) cls = { cat_l1: guess.cat_l1, cat_source: "inferred_tags", cat_conf: guess.cat_conf };
    }
    if (!cls?.cat_l1 && inferencer && desc) {
      const guess = inferencer.infer({ tags: [desc] });
      if (guess?.cat_l1) cls = { cat_l1: guess.cat_l1, cat_source: "inferred_desc", cat_conf: guess.cat_conf };
    }
    if (!cls?.cat_l1) {
      return {
        source: "local",
        topics: [],
        // 类别都认不出时，内容类型也保持未知；不要给核验门控一个假的类型。
        content_type: null,
        cat_l1: null,
        cat_source: "unknown",
        cat_conf: 0,
      };
    }

    // 13 类 → 10 主题（知识按 science / study 各 0.5 分摊）
    const topics = Object.entries(themeWeightsOf(cls.cat_l1)).map(([t, w]) => ({ t, w }));
    return {
      source: "local",
      topics,
      content_type: contentTypeOf(item, cls.cat_l1),
      cat_l1: cls.cat_l1,
      cat_source: cls.cat_source ?? "unknown",
      cat_conf: typeof cls.cat_conf === "number" ? cls.cat_conf : 0,
    };
  };
}
