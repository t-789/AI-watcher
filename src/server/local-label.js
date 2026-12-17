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
export const LOCAL_LABEL_VERSION = "local-13-v3";

/** 本地内容类型：只用于事实核验门控分流，不再让模型承担分类。 */
export function contentTypeOf(item, category) {
  const tags = Array.isArray(item?.tags)
    ? item.tags.filter((tag) => typeof tag === "string")
    : (Array.isArray(item?.value_notes?.tags) ? item.value_notes.tags.filter((tag) => typeof tag === "string") : []);
  const title = typeof item?.title === "string" ? item.title.toLowerCase() : "";
  const text = [item?.title, item?.desc, tags.join(" ")].filter((s) => typeof s === "string").join(" ").toLowerCase();
  if (/评测|测评|实测|开箱|上手|对比|体验/.test(text)) return "评测";
  // 系统课程/应试同步课：只有明确的教材、学段或分讲标识才算课程；泛知识科普不在此列。
  if (looksLikeCourse(text, category, title)) return "课程";
  if (/教程|教学|入门|怎么|如何|方法|技巧|讲解|零基础|从零/.test(text)) return "教程";
  if (/观点|评论|看法|解读|时评|分析|简评/.test(text)) return "观点";
  if (category === "资讯") return "资讯";
  if (/vlog|日常|记录|生活|美食|探店|穿搭|时尚/.test(text) || ["生活", "美食", "时尚"].includes(category)) return "vlog";
  if (["动画", "游戏", "影视", "音乐", "舞蹈", "体育"].includes(category)) return "娱乐";
  if (["知识", "科技"].includes(category)) return "资讯";
  return "资讯";
}

const COURSE_STRONG = /系统课|同步课|网课|精讲课|基础课|冲刺课|刷题课|习题课|真题讲解|例题讲解|一轮复习|二轮复习|三轮复习|总复习|必修[1-9一二三四五六]|选修[1-9一二三四五六]|选必[1-9一二三]|人教版|鲁科版|苏教版|北师大版|沪科版/;
const COURSE_STAGE = /(?:高[一二三]|初[一二三]|高中|初中|考研|四六级|专升本|期末|期中|高考|中考).{0,10}(?:课|讲义|精讲|复习|考点|知识点|必修|选修|题型|刷题|详解)/;
const COURSE_NUMBERED_TITLE = /【[^】]{0,12}(?:系统课|同步课|基础课|公开课|慕课|课程|网课)[^】]{0,8}】/;
const COURSE_LECTURE = /第\s*[0-9一二三四五六七八九十百]+\s*[讲课时节]/;
// 以下两条只在「标题」上匹配（不拼简介/标签），避免跨字段远距离凑出课程特征。
const COURSE_SUBJECT_FORM = /(?:高等数学|高数|线性代数|概率论|大学物理|有机化学|无机化学|分析化学|物理化学|电路分析|模拟电子|数字电子|数据结构|操作系统|计算机网络|微积分).{0,8}(?:课|精讲|教学|全集|合集|复习|速成|期末|考研|习题|知识点)/;
// 分章编号（章/单元）需同时命中学科、教材或复习词；「第N讲/课时节」仍由 COURSE_LECTURE 处理。
const COURSE_CHAPTER_MARK = /第\s*[0-9一二三四五六七八九十百]+\s*[章单元]/;
const COURSE_CHAPTER_CONTEXT = /高等数学|高数|线性代数|概率论|大学物理|有机化学|无机化学|分析化学|物理化学|电路分析|模拟电子|数字电子|数据结构|操作系统|计算机网络|微积分|教材|课本|讲义|必修|选修|复习|考研|期末|期中|习题|知识点|系统课|同步课|网课|慕课|课程/;
// 泛知识科普标题（如「微积分科普合集」「为什么…」）不走新增两条课程规则。
const COURSE_POPULAR_TITLE = /科普|揭秘|为什么|演化|博弈/;

function looksLikeCourse(text, category, title = text) {
  if (COURSE_STRONG.test(text) || COURSE_STAGE.test(text)) return true;
  if (category !== "知识" && category !== "科技") return false;
  if (COURSE_NUMBERED_TITLE.test(text) || COURSE_LECTURE.test(text)) return true;
  const titleText = typeof title === "string" ? title : text;
  if (COURSE_POPULAR_TITLE.test(titleText)) return false;
  return COURSE_SUBJECT_FORM.test(titleText)
    || (COURSE_CHAPTER_MARK.test(titleText) && COURSE_CHAPTER_CONTEXT.test(titleText));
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
