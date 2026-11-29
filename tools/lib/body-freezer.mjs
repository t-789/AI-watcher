// 冻结一/二档候选（及显式登记的三档对照页）公开网页正文到 bodies/<url_sha1>.json 与 bodies/index.json。
// 复用 src/server/search.js 的 createPageReader 唯一读取出口（SSRF 校验、有界读取、htmlToParagraphs 清洗）。
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { factSourceFor } from "../../src/core/fact-sources.js";
import { factSourceCatalog } from "../../src/server/fact-source-catalog.js";
import { createPageReader } from "../../src/server/search.js";
import { bodyUrlSha1, normaliseBodyUrl } from "./locked-input-v2.mjs";

const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const utc = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

export function parseTier3UrlList(input) {
  const out = new Set();
  if (!input) return out;
  const items = Array.isArray(input)
    ? input
    : existsSync(String(input))
      ? readFileSync(String(input), "utf8").split(/[\r\n,]+/)
      : String(input).split(",");
  for (const raw of items) {
    const trimmed = String(raw ?? "").trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    out.add(trimmed);
    out.add(normaliseBodyUrl(trimmed));
  }
  return out;
}

export function selectBodyUrlsForSnapshot(snapshot, options = {}) {
  const catalog = options.catalog ?? factSourceCatalog;
  const claimText = String(options.claimText ?? snapshot?.clean_query ?? snapshot?.query ?? "");
  const extraTier3 = options.extraTier3Urls instanceof Set ? options.extraTier3Urls : parseTier3UrlList(options.extraTier3Urls);
  const claim = { text: claimText };
  const selected = [];
  const seen = new Set();
  for (const cand of Array.isArray(snapshot?.candidates) ? snapshot.candidates : []) {
    const rawUrl = typeof cand?.url === "string" ? cand.url.trim() : "";
    if (!rawUrl) continue;
    const normUrl = normaliseBodyUrl(rawUrl);
    const urlSha1 = bodyUrlSha1(rawUrl);
    if (seen.has(urlSha1)) continue;
    const info = factSourceFor(cand, claim, catalog);
    const explicitTier3 = extraTier3.has(rawUrl) || extraTier3.has(normUrl);
    if (info.tier <= 2 || explicitTier3) {
      seen.add(urlSha1);
      selected.push({
        url: rawUrl,
        norm_url: normUrl,
        url_sha1: urlSha1,
        tier: info.tier,
        explicit_tier3: explicitTier3 && info.tier > 2,
        snapshot_id: snapshot?.snapshot_id ?? null,
      });
    }
  }
  return selected;
}

export function createStubBodyPageReader(options = {}) {
  const statusByUrl = options.statusByUrl ?? new Map();
  const customHtml = options.htmlByUrl ?? null;
  const fetchImpl = async (url) => {
    const html = customHtml?.get?.(url) ?? (
      "<!doctype html><html><head><meta property=\"article:published_time\" content=\"2024-02-29T00:00:00+08:00\"></head>"
      + "<body><article><h1>国家统计局 2023 年国民经济和社会发展统计公报</h1>"
      + "<p>初步核算，全年国内生产总值1260582亿元，按不变价格计算，比上年增长5.2%。</p>"
      + "<p>全年研究与试验发展（R&amp;D）经费支出33278亿元，比上年增长8.1%，与国内生产总值之比为2.64%。</p>"
      + "</article></body></html>"
    );
    statusByUrl.set(url, 200);
    return {
      status: 200,
      headers: { get: (k) => (String(k).toLowerCase() === "content-type" ? "text/html; charset=utf-8" : null) },
      body: html,
    };
  };
  return createPageReader({
    lookupImpl: async () => [{ address: "93.184.216.34", family: 4 }],
    fetchImpl,
    ...options,
  });
}

export async function freezeBodyUrl(rawUrl, options = {}) {
  const bodiesDir = options.bodiesDir;
  const url = String(rawUrl ?? "").trim();
  const urlSha1 = bodyUrlSha1(url);
  const outPath = bodiesDir ? join(bodiesDir, urlSha1 + ".json") : null;
  const force = options.force === true;
  if (!force && outPath && existsSync(outPath)) {
    const existing = JSON.parse(readFileSync(outPath, "utf8"));
    return { record: existing, fetched: false, reused: true };
  }
  if (options.dry) {
    return {
      record: {
        url,
        final_url: null,
        url_sha1: urlSha1,
        captured_at: (options.now ?? utc)(),
        http_status: null,
        ok: false,
        reason: "dry_run",
        published_at: null,
        bytes: 0,
        paragraphs: [],
        sha256: sha256("[]"),
      },
      fetched: false,
      reused: false,
    };
  }
  const reader = options.pageReader ?? createPageReader();
  const page = await reader.read(url);
  const statusMap = options.statusByUrl;
  const capturedStatus = statusMap?.get?.(page.final_url ?? url) ?? statusMap?.get?.(url) ?? null;
  const httpStatus = Number.isInteger(capturedStatus)
    ? capturedStatus
    : page.ok
      ? 200
      : page.reason === "restricted"
        ? 403
        : null;
  const paragraphs = Array.isArray(page.paragraphs)
    ? page.paragraphs.map((p) => (typeof p === "string" ? p : String(p?.text ?? ""))).filter(Boolean)
    : [];
  const record = {
    url,
    final_url: page.final_url ?? null,
    url_sha1: urlSha1,
    captured_at: (options.now ?? utc)(),
    http_status: httpStatus,
    ok: page.ok === true,
    reason: page.ok === true ? null : (page.reason ?? "fetch_failed"),
    published_at: page.published_at ?? null,
    bytes: Number.isFinite(page.bytes) ? page.bytes : 0,
    paragraphs,
    sha256: sha256(JSON.stringify(paragraphs)),
  };
  if (outPath) {
    mkdirSync(bodiesDir, { recursive: true });
    writeFileSync(outPath, JSON.stringify(record, null, 2) + "\n");
  }
  return { record, fetched: true, reused: false };
}

export async function freezeBodiesForSnapshots(options = {}) {
  const dir = options.dir;
  const bodiesDir = options.bodiesDir ?? join(dir, "bodies");
  const snapsDir = join(dir, "snapshots");
  const catalog = options.catalog ?? factSourceCatalog;
  const extraTier3Urls = options.extraTier3Urls instanceof Set
    ? options.extraTier3Urls
    : parseTier3UrlList(options.extraTier3Urls);
  const snapshots = Array.isArray(options.snapshots)
    ? options.snapshots
    : existsSync(snapsDir)
      ? readdirSync(snapsDir)
          .filter((name) => name.endsWith(".json") && name !== "index.json")
          .sort()
          .map((name) => JSON.parse(readFileSync(join(snapsDir, name), "utf8")))
      : [];
  const queries = Array.isArray(options.queries)
    ? options.queries
    : existsSync(join(dir, "queries.jsonl"))
      ? readFileSync(join(dir, "queries.jsonl"), "utf8").split("\n").filter((l) => l.trim()).map(JSON.parse)
      : [];
  const queryById = new Map(queries.map((q) => [q.query_id, q]));

  const targets = new Map(); // url_sha1 -> { url, tier, explicit_tier3, snapshot_ids: Set }
  for (const snap of snapshots) {
    const query = queryById.get(snap.query_id);
    const claimText = [snap.clean_query, snap.query, query?.clean_query].filter(Boolean).join(" ");
    for (const item of selectBodyUrlsForSnapshot(snap, { catalog, claimText, extraTier3Urls })) {
      const prev = targets.get(item.url_sha1);
      if (!prev) {
        targets.set(item.url_sha1, {
          url: item.url,
          url_sha1: item.url_sha1,
          tier: item.tier,
          explicit_tier3: item.explicit_tier3,
          snapshot_ids: new Set(item.snapshot_id ? [item.snapshot_id] : []),
        });
      } else {
        prev.tier = Math.min(prev.tier, item.tier);
        prev.explicit_tier3 = prev.explicit_tier3 && prev.tier > 2;
        if (item.snapshot_id) prev.snapshot_ids.add(item.snapshot_id);
      }
    }
  }

  const statusByUrl = new Map();
  let pageReader = options.pageReader ?? null;
  if (!pageReader) {
    pageReader = options.stubBodies
      ? createStubBodyPageReader({ statusByUrl })
      : createPageReader(
          options.fetchImpl
            ? {
                lookupImpl: options.lookupImpl,
                fetchImpl: async (url, init) => {
                  const res = await options.fetchImpl(url, init);
                  if (Number.isInteger(res?.status)) statusByUrl.set(url, res.status);
                  return res;
                },
              }
            : {},
        );
  }

  const indexPath = join(bodiesDir, "index.json");
  const existingIndex = existsSync(indexPath)
    ? new Map(JSON.parse(readFileSync(indexPath, "utf8")).map((row) => [row.url_sha1, row]))
    : new Map();

  let fetched = 0;
  let reused = 0;
  let okCount = 0;
  let failedCount = 0;
  const records = [];

  for (const target of [...targets.values()].sort((a, b) => a.url_sha1.localeCompare(b.url_sha1))) {
    const out = await freezeBodyUrl(target.url, {
      bodiesDir,
      pageReader,
      statusByUrl,
      force: options.force === true,
      dry: options.dry === true,
      now: options.now,
    });
    if (out.fetched) fetched += 1;
    if (out.reused) reused += 1;
    if (out.record.ok) okCount += 1;
    else failedCount += 1;
    records.push(out.record);
    const prevIdx = existingIndex.get(target.url_sha1);
    const mergedSnaps = [...new Set([...(prevIdx?.snapshot_ids ?? []), ...target.snapshot_ids])].sort();
    existingIndex.set(target.url_sha1, {
      url_sha1: target.url_sha1,
      url: out.record.url,
      final_url: out.record.final_url ?? null,
      ok: out.record.ok === true,
      http_status: out.record.http_status ?? null,
      reason: out.record.reason ?? null,
      paragraph_count: (out.record.paragraphs ?? []).length,
      sha256: out.record.sha256,
      captured_at: out.record.captured_at,
      tier: target.tier,
      explicit_tier3: target.explicit_tier3 === true,
      snapshot_ids: mergedSnaps,
    });
  }

  const sortedIndex = [...existingIndex.values()].sort((a, b) => a.url_sha1.localeCompare(b.url_sha1));
  if (!options.dry && targets.size > 0) {
    mkdirSync(bodiesDir, { recursive: true });
    writeFileSync(indexPath, JSON.stringify(sortedIndex, null, 2) + "\n");
  }

  return {
    total_urls: targets.size,
    fetched,
    reused,
    ok_count: okCount,
    failed_count: failedCount,
    index_count: sortedIndex.length,
    records,
    index: sortedIndex,
  };
}
