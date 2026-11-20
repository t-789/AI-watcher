// 发布时间归一化：B 站卡片显示的是相对时间（"· 2天前" / "· 昨天 10:30" / "· 11月14日"）。
// 属 src/core/stream-analysis：纯函数（now 由参数传入，不读系统时钟）。
//
// 精度只到"天/小时"，所以下游只做分桶（counter/02 §4.4），不报精确时刻。

const CN_NUM = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };

/** 把 "十二" "二十" 这类简单中文数字转成阿拉伯数字；认不出返回 null。 */
function parseCnNumber(text) {
  const s = String(text ?? "").trim();
  if (/^\d+$/.test(s)) return Number(s);
  if (!s) return null;
  if (s.length === 1) return CN_NUM[s] ?? null;
  if (s.length === 2) {
    if (s[0] === "十") return 10 + (CN_NUM[s[1]] ?? 0);
    if (s[1] === "十") return (CN_NUM[s[0]] ?? 0) * 10;
  }
  if (s.length === 3 && s[1] === "十") {
    return (CN_NUM[s[0]] ?? 0) * 10 + (CN_NUM[s[2]] ?? 0);
  }
  return null;
}

const DAY = 86400000;
const HOUR = 3600000;
const MINUTE = 60000;

/**
 * 解析卡片/页面上的发布时间文本。
 * @param {string} raw 形如 "· 2天前"、"· 昨天 10:30"、"· 11月14日"、"· 16小时前"、"· 刚刚"
 * @param {number} now 当前时间（ms）
 * @returns {number|null} 估计的时间戳；认不出返回 null（绝不猜）
 */
export function parsePublishTime(raw, now) {
  if (!raw || typeof raw !== "string") return null;
  if (typeof now !== "number" || !Number.isFinite(now)) return null;
  const text = raw.replace(/^[·\s]+/, "").trim();
  if (!text) return null;

  if (/^(刚刚|刚才|just now)$/.test(text)) return now;

  // N 秒/分钟/小时/天 前
  let m = text.match(/^(\d+|[一二两三四五六七八九十]+)\s*(秒|分钟|小时|天|周|个月|月|年)\s*前$/);
  if (m) {
    const n = parseCnNumber(m[1]);
    if (n == null) return null;
    const unit = m[2];
    if (unit === "秒") return now - n * 1000;
    if (unit === "分钟") return now - n * MINUTE;
    if (unit === "小时") return now - n * HOUR;
    if (unit === "天") return now - n * DAY;
    if (unit === "周") return now - n * 7 * DAY;
    if (unit === "个月" || unit === "月") return now - n * 30 * DAY;
    if (unit === "年") return now - n * 365 * DAY;
  }

  // 昨天 / 前天 / 今天 [HH:MM]
  m = text.match(/^(今天|昨天|前天)\s*(?:(\d{1,2}):(\d{2}))?$/);
  if (m) {
    const dayShift = m[1] === "今天" ? 0 : m[1] === "昨天" ? 1 : 2;
    const d = new Date(now - dayShift * DAY);
    const hh = m[2] != null ? Number(m[2]) : 12;
    const mm = m[3] != null ? Number(m[3]) : 0;
    d.setHours(hh, mm, 0, 0);
    return d.getTime();
  }

  // M月D日 [HH:MM]（当年；若晚于今天则算去年）
  m = text.match(/^(\d{1,2})月(\d{1,2})日(?:\s*(\d{1,2}):(\d{2}))?$/);
  if (m) {
    const nowDate = new Date(now);
    const d = new Date(nowDate.getFullYear(), Number(m[1]) - 1, Number(m[2]), m[3] != null ? Number(m[3]) : 12, m[4] != null ? Number(m[4]) : 0, 0, 0);
    if (d.getTime() > now + DAY) d.setFullYear(d.getFullYear() - 1);
    return d.getTime();
  }

  // YYYY-MM-DD [HH:MM]
  m = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?$/);
  if (m) {
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), m[4] != null ? Number(m[4]) : 12, m[5] != null ? Number(m[5]) : 0, 0, 0);
    return d.getTime();
  }

  return null;
}
