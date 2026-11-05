// 核验门控：纯函数。判断一条内容"该不该被核验"，不做核验本身。
// 输入只用已有的打标结果（topics + content_type），不引入新模型。
import { VERIFY } from "./constants.js";

// 返回 { status, reason }
//   eligible        可以核验
//   not_applicable  这类内容不做事实核验（娱乐/vlog/观点，或主题与事实无关）
//   pending         还没打标，暂时无法判断
export function gateVerification(item) {
  const annotation = item?.annotation?.status;
  const topics = Array.isArray(item?.topics) ? item.topics : [];
  const contentType = typeof item?.value_notes?.content_type === "string" ? item.value_notes.content_type : null;

  if (annotation === "pending") {
    return { status: "pending", reason: "内容还没有完成打标" };
  }
  if (contentType && VERIFY.ineligibleTypes.includes(contentType)) {
    return { status: "not_applicable", reason: "「" + contentType + "」类内容不做事实核验" };
  }
  const topicIds = topics.map((entry) => entry?.t).filter(Boolean);
  const topicHit = topicIds.some((t) => VERIFY.eligibleTopics.includes(t));
  if (!topicHit) {
    return { status: "not_applicable", reason: topicIds.length ? "主题不属于资讯/科普/科技/学习" : "主题未知" };
  }
  // content_type 缺失（旧数据未存）时只按主题放行，并在 reason 里说明。
  if (!contentType) return { status: "eligible", reason: "按主题放行（内容类型未记录）" };
  if (VERIFY.eligibleTypes.includes(contentType)) return { status: "eligible", reason: "「" + contentType + "」类且主题相关" };
  return { status: "not_applicable", reason: "「" + contentType + "」类内容不做事实核验" };
}
