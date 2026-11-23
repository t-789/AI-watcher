// 来源分级与去重：纯函数，无 I/O、不读时钟。规则见 docs/VERIFY-SPEC.md §7.1 与 §10。
import { SOURCE_TIERS, SOURCE_PUBLISHERS, VENDOR_SITES, VERIFY } from "./constants.js";

// 扁平化成 [{domain, tier}]，匹配时取「最长后缀」，所以 mp.weixin.qq.com(4) 能压过 qq.com(3)
const TIER_RULES = Object.entries(SOURCE_TIERS)
  .flatMap(([tier, domains]) => domains.map((domain) => ({ domain, tier: Number(tier) })))
  .sort((a, b) => b.domain.length - a.domain.length);

export function hostOf(url) {
  try {
    const u = new URL(String(url ?? ""));
    return u.protocol === "http:" || u.protocol === "https:" ? u.hostname.toLowerCase().replace(/^www\./, "") : "";
  } catch {
    return "";
  }
}

export const hostMatches = (host, domain) => host === domain || host.endsWith("." + domain);

const SECOND_LEVEL = new Set(["com.cn", "net.cn", "org.cn", "gov.cn", "edu.cn", "ac.cn", "com.hk", "com.tw", "co.uk", "co.jp"]);

export function registrableDomain(host) {
  const labels = String(host ?? "").toLowerCase().replace(/^www\./, "").split(".").filter(Boolean);
  return labels.slice(SECOND_LEVEL.has(labels.slice(-2).join(".")) ? -3 : -2).join(".");
}

export function tierOfHost(host) {
  const h = String(host ?? "").toLowerCase();
  if (!h) return 4;
  for (const rule of TIER_RULES) if (hostMatches(h, rule.domain)) return rule.tier;
  return 4; // 表外域名一律最低档
}

// 关键词命中：含中日韩字的按子串；纯 ASCII 的要求单词边界（避免 "arm" 命中 "warm"）
function keywordHit(text, keyword) {
  const k = keyword.toLowerCase();
  if (/[^\u0000-\u007f]/.test(k)) return text.includes(k);
  return new RegExp("(^|[^a-z0-9])" + k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "([^a-z0-9]|$)").test(text);
}

// 厂商官网：断言/查询提到该厂商 → 档位 1（它就是自家产品参数的第一手来源）；否则按普通来源看，且最高只给档位 3。
export function tierFor(source, claim) {
  const host = hostOf(source?.url);
  const text = String((claim?.text ?? "") + " " + (claim?.query ?? "")).toLowerCase();
  for (const [domain, keywords] of Object.entries(VENDOR_SITES)) {
    if (!hostMatches(host, domain)) continue;
    return keywords.some((k) => keywordHit(text, k)) ? 1 : 3;
  }
  return tierOfHost(host);
}

function bigrams(text) {
  const chars = [...String(text ?? "").toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "")];
  const set = new Set();
  for (let i = 0; i < chars.length - 1; i += 1) set.add(chars[i] + chars[i + 1]);
  return set;
}

// 字符二元组 Jaccard ∈ [0,1]。两段文字都太短（<2 字）时返回 0（不据此合并）。
export function similarity(a, b) {
  const x = bigrams(a);
  const y = bigrams(b);
  if (!x.size || !y.size) return 0;
  let inter = 0;
  for (const g of x) if (y.has(g)) inter += 1;
  return inter / (x.size + y.size - inter);
}

// 选出要送去判断的独立来源 + 只作相关链接的来源。
// 1) 同一注册域名只算 1 个（取档位更高、检索排名更靠前者）；2) 标题+摘要高度相似视为同一篇转载；
// 3) 只有档位 1–3 参与判定（送模型判断）；档位 4 只作相关链接，不花 token。输出顺序确定：档位升序、原排名升序。
export function selectForJudgement(results, claim, options = {}) {
  const T = { ...VERIFY.thresholds, ...(options.thresholds ?? {}) };
  const dropped = { same_site: 0, similar: 0, invalid: 0 };
  const candidates = [];
  (Array.isArray(results) ? results : []).forEach((r, rank) => {
    const host = hostOf(r?.url);
    if (!host || !r?.title) {
      dropped.invalid += 1;
      return;
    }
    candidates.push({
      title: String(r.title),
      url: String(r.url),
      snippet: String(r.snippet ?? ""),
      site: String(r.site ?? host),
      published_at: r.published_at ?? null,
      tier: tierFor(r, claim),
      rank,
    });
  });
  const byOrder = (a, b) => a.tier - b.tier || a.rank - b.rank;
  const bySite = new Map();
  for (const c of [...candidates].sort(byOrder)) {
    // Notebookcheck 中文/英文属于同一出版方，不能翻译一篇就算两个独立来源。
    const alias = Object.keys(SOURCE_PUBLISHERS).find((domain) => hostMatches(hostOf(c.url), domain));
    const publisher = SOURCE_PUBLISHERS[alias] ?? c.site;
    if (bySite.has(publisher)) dropped.same_site += 1;
    else bySite.set(publisher, c);
  }
  const kept = [];
  for (const c of [...bySite.values()].sort(byOrder)) {
    if (kept.some((k) => similarity(k.title + " " + k.snippet, c.title + " " + c.snippet) >= T.similarityJaccard)) dropped.similar += 1;
    else kept.push(c);
  }
  const judged = kept.filter((c) => c.tier <= 3).slice(0, T.maxJudgedSources).map((c, i) => ({ ...c, source_id: "s" + (i + 1) }));
  const related = kept.filter((c) => c.tier === 4).slice(0, T.maxRelatedLinks);
  return { judged, related, dropped };
}
