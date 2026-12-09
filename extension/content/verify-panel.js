// 抽屉内的内容核验页（口径 docs/VERIFY-SPEC.md）。
// 仅核对当前视频，按服务端结论、护航模式与阶段更新界面。
// 仅按服务端提醒资格与护航模式自动展开，同一视频至多一次。
(() => {
  const shadow = document.getElementById("ai-watcher-host")?.shadowRoot;
  const pane = shadow?.querySelector('[data-role="verifyPane"]');
  const drawer = globalThis.__aiWatcherDrawer;
  if (!pane || !drawer || pane.firstChild) return;

  const TICK_MS = 1000;
  const PEEK_RETRY_DELAYS = [2000, 3000, 4000, 6000, 8000, 10000];
  const PROBE_RETRY_MAX = PEEK_RETRY_DELAYS.length;
  const PENDING_RETRY_MAX = 15;
  const POLL_MS = 5000;
  const POLL_RUNNING_MS = 2000;
  const RUN_GIVE_UP_MS = 180000;
  const peekDelay = (tries) => PEEK_RETRY_DELAYS[Math.min(Math.max(0, tries), PEEK_RETRY_DELAYS.length - 1)];
  const ASSESSMENT_VERSION = 1;
  const ASSESSMENTS = ["strong_contradict", "weak_contradict", "conflicting", "weak_support", "strong_support", "undetermined"];
  const ALERTS = ["strong_contradict", "weak_contradict", "conflicting"];
  const LEGACY_ALERTS = ["contradicted", "partially_off"];
  const DEFAULT_POLICIES = {
    light: {
      schedule: { fraction: 0.25, min_seconds: 60, max_seconds: 180, cooldown_ms: 90000, min_new_chars: 180, auto_daily_limit: 6 },
      policy: { mode: "light", auto_open_assessments: [], min_contradict_for_popup: null, ui: { card_style: "compact", default_expand_alerts: false, plain_copy: false, linked_text_size: "standard" } },
    },
    standard: {
      schedule: { fraction: 0.2, min_seconds: 30, max_seconds: 180, cooldown_ms: 60000, min_new_chars: 120, auto_daily_limit: 6 },
      policy: { mode: "standard", auto_open_assessments: ["strong_contradict", "conflicting"], min_contradict_for_popup: 2, ui: { card_style: "standard", default_expand_alerts: false, plain_copy: false, linked_text_size: "standard" } },
    },
    guardian: {
      schedule: { fraction: 0.12, min_seconds: 20, max_seconds: 90, cooldown_ms: 45000, min_new_chars: 80, auto_daily_limit: 6 },
      policy: { mode: "guardian", auto_open_assessments: ["strong_contradict", "weak_contradict", "conflicting"], min_contradict_for_popup: 1, ui: { card_style: "guardian", default_expand_alerts: true, plain_copy: true, linked_text_size: "large" } },
    },
  };
  const GUARDIAN_BADGE = {
    strong_contradict: "与资料不符",
    weak_contradict: "有不同说法",
    conflicting: "各方说法不一",
    strong_support: "有资料印证",
    weak_support: "有报道印证",
    undetermined: "暂未查到依据",
  };
  const GUARDIAN_BANNER = {
    strong_contradict: "注意：权威资料与视频说法不符",
    weak_contradict: "留意：有公开报道说法不同",
    conflicting: "留意：各方资料说法不一致",
  };
  const GUARDIAN_REASON = {
    strong_contradict_number: "视频里的数字和官方/权威资料对不上。",
    strong_contradict_time: "视频里说的时间和公开记录对不上。",
    strong_contradict_scope: "视频说的适用范围和原文条件对不上。",
    strong_contradict_other: "权威资料里写的内容和视频这句不一致。",
    weak_contradict: "已有公开报道给出了不同内容，建议先核对再相信。",
    conflicting: "不同公开资料的说法有分歧，建议多看看，别只听一面之词。",
    strong_support: "已有权威资料印证了这句说法。",
    weak_support: "有公开报道提到了相同说法。",
    undetermined_search: "暂时连不上查证服务，稍后再试。",
    undetermined_other: "暂时没查到足够资料，先保留判断。",
  };
  const ADAPTIVE_CAPACITY = 20;
  const ADAPTIVE_MIN_EVENTS = 5;
  const ADAPTIVE_COOLDOWN_MS = 7 * 86400000;
  const ADAPTIVE_HIGH_SET = new Set(["manual_trigger", "expand_sources", "click_source_link", "gate_override"]);
  const ADAPTIVE_VALID_SET = new Set(["manual_trigger", "expand_sources", "click_source_link", "gate_override", "quick_dismiss_popup", "mute_kind"]);
  const ASSESSMENT_EXCLUSIONS = {
    missing_quote: "缺少可定位的引文",
    condition_mismatch: "证据与断言的对象或条件不同",
    condition_missing: "证据缺少对应的年份、版本或适用条件",
    partial_coverage: "引文只覆盖原句的一部分",
    base_period_mismatch: "引文的比较基期与这句不同",
    transcription_uncertain: "字幕与来源存在字面差异，需要核对原音",
    same_origin: "与已采用的材料共用原件",
    origin_conflict: "同一出处的材料说法不一致，未计入",
    release_mismatch: "统计数值仅存在小幅差异，可能属不同发布口径或修订批次，未直接计入",
    reference_only: "仅作参考链接，不参与结论计票",
    instance_unverified: "画面中的实物身份无法仅凭规格资料确认，未计入",
  };
  const STORE_POPUPS = "aiwatcher_verify_popups";
  const STORE_MUTED = "aiwatcher_verify_muted_kinds";
  const STORE_SUBHINT = "aiwatcher_verify_subhint_off";
  const STORE_MODE = "aiwatcher_verify_mode";
  const STORE_ADAPTIVE_EVENTS = "aiwatcher_verify_adaptive_events";
  const STORE_ADAPTIVE_COOLDOWN = "aiwatcher_verify_adaptive_cooldown";
  const TAB_ID = Math.random().toString(36).slice(2);
  // 来源卡的四类判据（真源 src/core/verify-text.js §2.2；措辞与判定由 tests/ext/verify-panel-criteria.test.js 对照锁定）
  const SOURCE_CLASS = {
    support: "支持这句",
    contradict: "与这句有出入",
    mismatch: "对象或条件对不上",
    scope_unknown: "题目相关，缺少对应证据",
    insufficient: "当前材料不足",
  };
  // 分组顺序：先看有出入，再看对不上，最后才是支持与材料不足
  const SOURCE_CLASS_ORDER = ["contradict", "mismatch", "scope_unknown", "support", "insufficient"];
  const MISMATCH_CODES = ["subject_mismatch", "quote_subject_mismatch", "ambiguous_subject", "condition_mismatch", "value_mismatch", "metric_mismatch", "ratio_mismatch"];
  // 分句绑定的四个降级码与四类归属（真源 src/core/verify-text.js 的 CLAUSE_CODES）
  const CLAUSE_CODES = { event_date_mismatch: "mismatch", base_period_mismatch: "mismatch", cross_group_aggregate: "scope_unknown", clause_uncovered: "scope_unknown" };
  const WHY = {
    support: "引文在对象与条件上对得上这句",
    support_title: "对象取自这条来源的标题，引文带对应数值",
    support_case_name: "字幕案件名疑似漏字，按金额与案情对上来源人名",
    support_anchor: "对象锚点在引文里逐字对上",
    support_cjk_number: "数字写法不同但数值相同",
    support_policy: "来源用的是更完整的政策名称",
    support_derived: "同比比例由来源的两个数值算得一致",
    support_event: "同篇来源锚定同一事件，引文印证对应行为与结果",
    compare_base: "尚缺比较基数",
    contradict_number: "来源写的数字与这句不同",
    contradict_time: "来源写的是另一个时间",
    contradict_scope: "来源的范围与这句不同",
    contradict_other: "来源明确写了与这句不相容的内容",
    subject_mismatch: "引文讲的对象与这句的核对对象不同",
    quote_subject_mismatch: "引文里找不到这句说的对象",
    ambiguous_subject: "引文里同时出现别的对象，无法确定归属",
    condition_mismatch: "来源写的是另一个年份",
    value_mismatch: "来源里这个数值不在讲该对象的那句里",
    metric_mismatch: "来源的数字属于同一材料里的另一个指标",
    ratio_mismatch: "来源的两个数值算出来的比例与这句不同",
    release_mismatch: "材料与这句数值仅存在小幅差异，可能属不同发布批次",
    unknown_code: "来源与这句在对象或条件上对不上",
    scope_unknown: "材料缺少这项条件/数值",
    partial_coverage: "来源讲的是后来的结果，未覆盖这句里的当时状态",
    event_date_mismatch: "材料讲的是同一事件的另一个动作或另一天，不是这句说的事",
    base_period_mismatch: "材料给的是另一个比较基期的增速",
    cross_group_aggregate: "材料把几组合并成一个合计，看不出各组各自的数值",
    clause_uncovered: "材料缺少能对上这句的证据",
    evidence_conflict: "摘要与正文说法不一致，未据此判断",
    transcription: "，疑似转写差异",
    material_missing: "这条来源没有保存摘要或引文",
    web_body: "网页正文",
    material_used: "参与判断的材料",
  };
  // 「缺：数值/日期/条件/指标」——模型只指出缺哪一类，不替来源补内容
  const MISSING_LABEL = { number: "数值", date: "日期", condition: "条件", metric: "指标" };
  // evidence_conflict 说明里回述两条证据各自的结论（不做判定）
  const SHORT_STANCE = { support: "支持", contradict: "有出入", irrelevant: "不相关" };
  const SCOPE_CODES = ["scope_unknown", "partial_coverage", "evidence_conflict"];
  const TEXT_MAX = 40;
  // agent 策略的固定中文（docs/PLAN-AGENT-SEARCH.md §4）：停止原因、缺口、待解析原因都由服务端给码，这里只翻译
  const STOP_REASON = {
    model_stop: "按现有证据停止补充查证",
    model_unavailable: "补充查证没跑完，保留已找到的来源",
    not_refinable: "证据不足不是换查询能解决的，未再补查",
    over_budget: "本次核验的检索额度已用完",
    deadline: "本次核验的时间已用完",
    duplicate_query: "建议的新查询与已用查询重复，未执行",
    lost_anchor: "建议的新查询不合格，未执行",
    url_in_query: "建议的新查询不合格，未执行",
    empty_query: "建议的新查询不合格，未执行",
    banned_word: "建议的新查询不合格，未执行",
    rewrite_used: "本轮已经补充查证过一次",
    no_added_evidence: "补充查证没有找到新来源",
    refine_failed: "补充查证失败，保留首次结果",
  };
  const GAP = {
    no_sources: "没有相关结果", no_relevant: "摘要与这句说法无关", low_tier_only: "只有可信度较低的来源",
    single_source: "只有 1 个独立来源", conflict_condition: "来源条件不一致", thin_support: "支持来源不足",
    service_failure: "检索服务暂时不可用", judge_failure: "未能完成来源比对",
  };
  const DEFERRED_REASON = {
    ambiguous_entity: "指代对象不明确",
    missing_condition: "条件信息不完整",
    common_knowledge: "公认常识，未检索",
    // 这两种不是"没核"，是"没排上/不当主张"：必须与"已核验"和"缺依据"分开说（PLAN-VERIFY-IMPROVEMENTS §8）
    pending_budget: "本轮名额已满，未安排检索",
    not_assertion: "提问或猜测，不作为主张",
  };

  const STYLE = `
.vp { height: 100%; color: var(--aw-ink); overflow-wrap: anywhere; }
.vp [hidden] { display: none !important; }
.vp-card { height: 100%; display: flex; flex-direction: column; background: var(--aw-bg); }
.vp-head { flex-shrink: 0; display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; padding: 14px 16px 10px; }
.vp-title { font-size: var(--aw-heading); font-weight: 650; }
.vp-subtitle { font-size: var(--aw-small); color: var(--aw-secondary); margin-top: 3px; }
.vp-tabs { flex-shrink: 0; display: flex; flex-wrap: wrap; gap: 6px; padding: 0 16px 10px; border-bottom: 1px solid var(--aw-line); }
.vp-tab { min-height: 36px; font: inherit; cursor: pointer; border: 0; border-radius: 5px; padding: 3px 8px; background: #f3f5f8; color: #657084; }
.vp-tab[aria-pressed="true"] { background: #eaf0ff; color: #3157a5; }
.vp-body { flex: 1; overflow-y: auto; overflow-anchor: none; padding: 12px 16px; min-height: 0; overscroll-behavior: contain; }
.vp-muted, .vp-scope { color: var(--aw-secondary); }
.vp-scope { font-size: var(--aw-small); margin-top: 6px; }
.vp-hint { background: #f3f6fb; border-radius: 7px; padding: 9px 10px; margin-bottom: 10px; color: #52617a; }
.vp-claim { border-bottom: 1px solid var(--aw-line); padding: 12px 0 16px; margin-bottom: 12px; }
.vp-claim:last-child { margin-bottom: 0; }
.vp-claim-head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; }
.vp-badge { flex: 0 0 auto; font-size: var(--aw-small); font-weight: 600; border-radius: 4px; padding: 1px 6px; color: #596477; background: #f0f3f7; }
.vp-claim[data-assessment="strong_contradict"] .vp-badge { color: #fff; background: #8b242c; }
.vp-claim[data-assessment="weak_contradict"] .vp-badge { color: #81252d; background: #fce6e8; }
.vp-claim[data-assessment="conflicting"] .vp-badge { color: #654300; background: #ffedbd; }
.vp-claim[data-assessment="strong_support"] .vp-badge { color: #fff; background: #215b42; }
.vp-claim[data-assessment="weak_support"] .vp-badge { color: #215b42; background: #e5f4eb; }
.vp-time { color: var(--aw-secondary); font-variant-numeric: tabular-nums; font-size: var(--aw-small); }
.vp-quote { flex: 1 1 10em; min-width: 0; font-size: var(--aw-text); line-height: 1.65; font-weight: 550; overflow-wrap: anywhere; }
.vp-verdict { margin-top: 7px; color: #5d6878; }
.vp-details { border-top: 1px solid var(--aw-line); margin-top: 9px; padding-top: 7px; }
.vp summary:focus-visible { outline: 2px solid var(--aw-accent); outline-offset: 2px; }
.vp summary { min-height: 36px; padding: 4px 0; cursor: pointer; color: #53637d; font-size: var(--aw-small); }
.vp-src-row { padding: 8px 0; border-bottom: 1px solid var(--aw-line); overflow-wrap: anywhere; }
.vp-src-row:last-child { border-bottom: 0; }
.vp-src-meta { color: var(--aw-secondary); font-size: var(--aw-small); margin-bottom: 3px; }
.vp-src a { color: #365fa8; text-decoration: none; font-size: var(--aw-text); }
.vp-src a:hover { text-decoration: underline; }
.vp-src .vp-fallback { font-size: var(--aw-small); color: var(--aw-secondary); }
.vp-tag { display: inline-block; margin-right: 6px; color: var(--aw-secondary); }
.vp-tag[data-stance="contradict"] { color: #a24925; }
.vp-tag[data-stance="support"] { color: #327254; }
.vp-tag[data-class="mismatch"] { color: #8a5a12; }
.vp-tag[data-class="scope_unknown"] { color: #6f6435; }
.vp-tag[data-class="insufficient"] { color: var(--aw-secondary); }
.vp-evid, .vp-para { display: inline-block; margin-left: 6px; font-size: var(--aw-small); color: #4a6584; background: #eef3fb; border-radius: 3px; padding: 0 4px; }
.vp-src-note { color: #6b5a3d; }
.vp-src-why { font-size: var(--aw-small); color: #5d6878; }
.vp-src-group { font-size: var(--aw-small); font-weight: 600; color: #596477; margin: 8px 0 2px; }
.vp-src-group:first-child { margin-top: 0; }
.vp-btns { display: flex; flex-wrap: wrap; align-items: center; gap: 7px; margin-top: 7px; }
.vp-btn { min-height: 36px; font-family: inherit; font-size: var(--aw-small); border: 1px solid var(--aw-control-line); background: #fff; color: #52617a; border-radius: 6px; padding: 4px 8px; cursor: pointer; }
.vp-btn:hover { background: #f3f6fb; }
.vp-btn:disabled { opacity: .6; cursor: default; }
.vp-btn[data-primary="1"] { color: #fff; background: var(--aw-accent); border-color: var(--aw-accent); }
.vp-controls { margin-bottom: 12px; }
.vp-controls .vp-btns { margin-top: 0; }
.vp-defer { border-top: 0; padding-top: 0; margin: 0 0 10px; }
.vp-unavailable { margin: 10px 14px; }
.vp-empty { padding: 12px 0; color: var(--aw-secondary); }
.vp-suggest { background: #eaf1ff; border: 1px solid #a9bedc; color: var(--aw-ink); }
.vp-suggest-text { line-height: 1.5; }
.vp-suggest-accept { color: #fff; background: var(--aw-accent); border-color: var(--aw-accent); }
.vp-card[data-mode="light"] .vp-claim { padding: 8px 0 10px; margin-bottom: 8px; }
.vp-card[data-mode="guardian"] .vp-btn,
.vp-card[data-mode="guardian"] .vp-tab,
.vp-card[data-mode="guardian"] summary { min-height: 40px; display: inline-flex; align-items: center; }
.vp-card[data-mode="guardian"] summary { display: list-item; padding-block: 8px; }
.vp-guardian-banner { margin-top: 8px; padding: 6px 10px; border-radius: 6px; font-weight: 650; font-size: var(--aw-text); line-height: 1.45; }
.vp-claim[data-assessment="strong_contradict"] .vp-guardian-banner { background: #8b242c; color: #fff; }
.vp-claim[data-assessment="weak_contradict"] .vp-guardian-banner { background: #fce6e8; color: #81252d; }
.vp-claim[data-assessment="conflicting"] .vp-guardian-banner { background: #ffedbd; color: #654300; }
.vp-guardian-field { margin-top: 8px; font-size: var(--aw-text); line-height: 1.6; color: var(--aw-ink); overflow-wrap: anywhere; }
.vp-guardian-sources { margin-top: 10px; padding: 8px 10px; background: #f3f6fb; border-radius: 7px; }
.vp-guardian-sources-title { font-size: var(--aw-small); font-weight: 650; color: var(--aw-secondary); margin-bottom: 4px; }
.vp-guardian-src { padding: 6px 0; border-top: 1px solid var(--aw-line); overflow-wrap: anywhere; }
.vp-guardian-src:first-of-type { border-top: 0; padding-top: 2px; }
.vp-guardian-src-meta { font-size: var(--aw-small); color: var(--aw-secondary); }
.vp-guardian-src-quote { margin-top: 3px; font-size: var(--aw-text); color: var(--aw-ink); line-height: 1.55; }
.vp-guardian-src a { display: inline-flex; align-items: center; min-height: 40px; color: #2550aa; font-size: var(--aw-text); font-weight: 600; text-decoration: underline; overflow-wrap: anywhere; }
.vp-guardian-src a::after { content: " ↗"; }
.vp-guardian-fold { border-top: 0; margin-top: 0; padding-top: 0; }
.vp-guardian-fold > summary { list-style: none; display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; }
.vp-guardian-fold > summary::-webkit-details-marker { display: none; }
.vp-guardian-fold > summary::before { content: "▸"; color: var(--aw-secondary); margin-right: 2px; }
.vp-guardian-fold[open] > summary::before { content: "▾"; }
@media (max-height: 500px) { .vp-head { padding-top: 9px; } .vp-body { padding-top: 8px; } }
`;

  const style = document.createElement("style");
  style.textContent = STYLE;
  shadow.appendChild(style);

  function h(tag, cls, textValue) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (textValue != null) el.textContent = String(textValue);
    return el;
  }
  function trunc(value, n) {
    const chars = [...String(value == null ? "" : value)];
    return chars.length > n ? chars.slice(0, n).join("") + "…" : chars.join("");
  }
  // 判据短句与材料摘要都要单行有界（≤40 字）；clip 与 src/core/verify-text.js 的 clipChars 同口径
  function clip(value, max = TEXT_MAX) {
    const chars = [...String(value == null ? "" : value)];
    return chars.length > max ? chars.slice(0, max - 1).join("") + "…" : chars.join("");
  }
  function flatText(value) {
    return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  }
  function quoteList(list, max = 2) {
    const items = (Array.isArray(list) ? list : []).map(flatText).filter(Boolean).slice(0, max);
    return items.length ? items.map((item) => "「" + item + "」").join("") : "";
  }
  // 实际参与判断的材料：摘要（送去比对的那段）优先，旧记录没有摘要就用引文，再退到标题
  function materialOf(source) {
    for (const value of [source && source.snippet, source && source.quote, source && source.title]) {
      const text = flatText(value);
      if (text) return clip(text);
    }
    return "";
  }
  function missingOf(value) {
    return MISSING_LABEL[flatText(value)] || "";
  }
  // 字幕与来源的字面差异（「一车一电」/「一车一池」）：并排显示两边的原文，不自己下判断
  function transcriptionNotes(source) {
    const components = source && source.scope && source.scope.components;
    if (!components || typeof components !== "object") return [];
    const out = [];
    for (const key of ["region", "year", "unit", "value", "condition"]) {
      for (const item of Array.isArray(components[key]) ? components[key] : []) {
        if (!item || item.state !== "suspected_transcription") continue;
        const quote = flatText(item.quote);
        const near = flatText(item.near);
        if (!near) continue;
        out.push(clip((quote ? "字幕写「" + quote + "」，" : "") + "来源写「" + near + "」" + WHY.transcription));
      }
    }
    return out.slice(0, 2);
  }
  function paragraphOf(source) {
    const index = source && source.paragraph && source.paragraph.index;
    return Number.isInteger(index) && index >= 0 ? "第 " + (index + 1) + " 段" : null;
  }
  // 缺证据的三种情形文案分开写：材料缺条件/数值、只覆盖后来的结果、摘要与正文互相矛盾
  function compareBaseNote(claimText) {
    const text = clip(String(claimText == null ? "" : claimText), 400);
    const match = text.match(/比(?:上年|去年|前一年|(\d{4})年)/);
    if (!match) return "";
    return match[1] ? WHY.compare_base + "（" + match[1] + " 年）" : WHY.compare_base;
  }

  // 来源算出来的比例与统计单位：只回述原文，不做推断
  function derivedNotes(source) {
    const out = [];
    const note = String(source && source.derived && source.derived.note ? source.derived.note : "").replace(/\s+/g, " ").trim();
    if (note) out.push(clip(note));
    const unit = String(source && source.unit_note ? source.unit_note : "").replace(/\s+/g, " ").trim();
    if (unit) out.push(clip(unit));
    // 主句支持、比较基数未核到的那半句
    for (const raw of Array.isArray(source && source.uncovered) ? source.uncovered : []) {
      const text = String(raw == null ? "" : raw).replace(/\s+/g, " ").trim();
      if (text) out.push(clip(WHY.compare_base + "（「" + text + "」）"));
    }
    return out.slice(0, 3);
  }

  function scopeWhy(code, source, missing, notes, claimText) {
    if (code === "partial_coverage") return WHY.partial_coverage;
    if (code === "evidence_conflict") {
      const stance = SHORT_STANCE[flatText(source && source.summary_stance) || flatText(source && source.prior_stance)] || "";
      return WHY.evidence_conflict + (stance ? "（摘要原判" + stance + "）" : "");
    }
    const unknown = notes.length ? "" : quoteList(source && source.scope && source.scope.unknown);
    const base = compareBaseNote(claimText);
    return WHY.scope_unknown + (unknown ? "（" + unknown + "）" : "") + (base ? "；" + base : "") + (missing ? "（缺：" + missing + "）" : "");
  }
  // 逐条来源的判定：只用服务端已存的字段，不推测、不发请求（口径见 docs/PLAN-VERIFY-EVIDENCE-IMPL.md §2.2）
  function classifySource(source, entity, claimText) {
    const code = flatText(source && source.downgraded);
    const scope = source && source.scope && typeof source.scope === "object" ? source.scope : null;
    const mismatched = scope && Array.isArray(scope.mismatched) ? scope.mismatched.filter((item) => flatText(item)) : [];
    const unknown = scope && Array.isArray(scope.unknown) ? scope.unknown.filter((item) => flatText(item)) : [];
    const evidence = source && source.evidence === "web_body" ? "web_body" : "search_snippet";
    const missing = missingOf(source && source.missing);
    const base = {
      code: code || null, evidence, evidenceLabel: evidence === "web_body" ? WHY.web_body : null,
      paragraph: paragraphOf(source), missing: missing || null, notes: [...transcriptionNotes(source), ...derivedNotes(source)], why: null, material: materialOf(source),
    };
    const subject = flatText(source && source.subject);
    const anchor = flatText(entity);
    const releaseMismatch = !code && source && source.fact_exclusion === "release_mismatch";
    const voteExcluded = Boolean(source && source.fact_vote === false);
    if (source && source.stance === "support" && !code && !(voteExcluded && releaseMismatch)) {
      const basis = flatText(source.basis);
      let why = WHY.support;
      if (basis === "title") why = WHY.support_title;
      else if (basis === "corroborated_case_name") why = subject ? WHY.support_case_name + "「" + subject + "」" : WHY.support_case_name;
      else if (basis === "anchor_in_quote") why = WHY.support_anchor;
      else if (basis === "cjk_number") why = WHY.support_cjk_number;
      else if (basis === "policy_specifier") why = WHY.support_policy;
      else if (basis === "derived_ratio") why = WHY.support_derived;
      else if (basis === "event_anchored") why = WHY.support_event;
      return { ...base, kind: "support", label: SOURCE_CLASS.support, why: clip(why) };
    }
    if (source && source.stance === "contradict" && !code && !(voteExcluded && releaseMismatch)) {
      const diff = flatText(source.diff);
      const why = diff === "number" ? WHY.contradict_number : diff === "time" ? WHY.contradict_time : diff === "scope" ? WHY.contradict_scope : WHY.contradict_other;
      return { ...base, kind: "contradict", label: SOURCE_CLASS.contradict, why: clip(why) };
    }
    // 分句绑定：材料与这句不是同一件事/同一比较基期/同一组，或没覆盖到这句
    if (CLAUSE_CODES[code]) return { ...base, kind: CLAUSE_CODES[code], label: SOURCE_CLASS[CLAUSE_CODES[code]], why: clip(WHY[code]) };
    if (MISMATCH_CODES.includes(code)) {
      let why = WHY.unknown_code;
      if (code === "subject_mismatch") why = subject && anchor ? "对象是「" + subject + "」，这句锚定「" + anchor + "」" : WHY.subject_mismatch;
      else if (code === "quote_subject_mismatch") why = anchor ? WHY.quote_subject_mismatch + "「" + anchor + "」" : WHY.quote_subject_mismatch;
      else if (code === "ambiguous_subject") why = subject ? WHY.ambiguous_subject + "（「" + subject + "」）" : WHY.ambiguous_subject;
      else if (code === "condition_mismatch") why = quoteList(mismatched) ? WHY.condition_mismatch + "（这句写的是" + quoteList(mismatched) + "）" : WHY.condition_mismatch;
      else if (code === "value_mismatch") why = WHY.value_mismatch;
      else if (code === "metric_mismatch") why = WHY.metric_mismatch;
      else if (code === "ratio_mismatch") why = WHY.ratio_mismatch;
      return { ...base, kind: "mismatch", label: SOURCE_CLASS.mismatch, why: clip(why) };
    }
    // 跨阶段/修订批次的小幅统计差异：单独说明，不落入「材料缺少这项条件/数值」
    if (releaseMismatch) return { ...base, kind: "mismatch", label: SOURCE_CLASS.mismatch, why: clip(WHY.release_mismatch) };
    // 没有降级码、但 scope 明确记了另一年份：同样是「条件对不上」，不塞进「材料不足」
    if (!code && mismatched.length) return { ...base, kind: "mismatch", label: SOURCE_CLASS.mismatch, why: clip(WHY.condition_mismatch + (quoteList(mismatched) ? "（这句写的是" + quoteList(mismatched) + "）" : "")) };
    if (SCOPE_CODES.includes(code)) return { ...base, kind: "scope_unknown", label: SOURCE_CLASS.scope_unknown, why: clip(scopeWhy(code, source, base.missing, base.notes, claimText)) };
    if (!mismatched.length && unknown.length) return { ...base, kind: "scope_unknown", label: SOURCE_CLASS.scope_unknown, why: clip(scopeWhy("scope_unknown", source, base.missing, base.notes, claimText)) };
    // 代码自己核过这条来源在讲本题（relevant），只是模型没给降级码：仍是缺对应证据，不是材料不足
    if (source && source.relevant === true) return { ...base, kind: "scope_unknown", label: SOURCE_CLASS.scope_unknown, why: clip(scopeWhy("scope_unknown", source, base.missing, base.notes, claimText)) };
    // 以上都不成立：模型只给了笼统的「无关」，或旧记录没有判据字段——只显示材料，不猜原因
    return { ...base, kind: "insufficient", label: SOURCE_CLASS.insufficient };
  }
  function groupSources(sources, entity, claimText) {
    const all = (Array.isArray(sources) ? sources : []).map((source) => ({ source, criteria: classifySource(source, entity, claimText) }));
    return SOURCE_CLASS_ORDER.map((kind) => ({ kind, label: SOURCE_CLASS[kind], entries: all.filter((entry) => entry.criteria.kind === kind) }))
      .filter((group) => group.entries.length);
  }
  // 外链一律显示标题，标题缺失才回退 URL（与 overlay.js 同一规则）
  function link(url, title) {
    try { if (!/^https?:$/.test(new URL(url).protocol)) return null; } catch { return null; }
    const a = h("a", null, trunc(title || url, 26));
    a.href = url;
    a.target = "_blank";
    a.rel = "noreferrer noopener";
    a.title = title ? String(title) : String(url);
    return a;
  }
  function send(msg) {
    try {
      return Promise.resolve(chrome.runtime.sendMessage(msg)).catch(() => ({ ok: false, status: 0 }));
    } catch {
      return Promise.resolve({ ok: false, status: 0 });
    }
  }
  async function getLocal(key, fallback) {
    try {
      const got = await chrome.storage.local.get(key);
      return got && key in got ? got[key] : fallback;
    } catch {
      return fallback;
    }
  }
  async function setLocal(key, value) {
    try {
      await chrome.storage.local.set({ [key]: value });
    } catch {
      /* 存不下就当这次没记，不影响展示 */
    }
  }
  function isVideoPage() {
    return /^\/video\/|^\/bangumi\/play\//.test(location.pathname);
  }
  function pageKey() {
    const p = new URLSearchParams(location.search).get("p");
    return location.pathname.replace(/\/+$/, "") + (p ? "?p=" + p : "");
  }
  function captureApi() {
    return globalThis.__aiWatcher || null;
  }

  let currentMode = "standard";
  let currentSuggestion = null;
  let knownMutedKinds = new Set();
  let adaptiveQueue = Promise.resolve();

  function activePolicy(d) {
    const mode = d?.policy?.mode;
    if (mode && Object.hasOwn(DEFAULT_POLICIES, mode)) {
      const base = DEFAULT_POLICIES[mode].policy;
      return {
        ...base,
        ...d.policy,
        auto_open_assessments: Array.isArray(d.policy.auto_open_assessments) ? d.policy.auto_open_assessments : base.auto_open_assessments,
        ui: { ...base.ui, ...(d.policy.ui || {}) },
      };
    }
    return DEFAULT_POLICIES[currentMode].policy;
  }
  function activeSchedule(d) {
    const mode = activePolicy(d).mode;
    const base = DEFAULT_POLICIES[mode].schedule;
    return { ...base, ...(d?.schedule || {}) };
  }
  function watchThreshold(d, durationSeconds) {
    const s = activeSchedule(d);
    const minS = Number.isFinite(s.min_seconds) ? s.min_seconds : 30;
    const maxS = Number.isFinite(s.max_seconds) ? s.max_seconds : 180;
    const frac = Number.isFinite(s.fraction) ? s.fraction : 0.2;
    return Math.max(minS, Math.min(maxS, (durationSeconds || 150) * frac));
  }

  function normaliseAdaptiveEvents(list) {
    const valid = [];
    for (const entry of Array.isArray(list) ? list : []) {
      if (!entry || typeof entry !== "object") continue;
      if (ADAPTIVE_VALID_SET.has(entry.kind) && Number.isFinite(Number(entry.at))) {
        valid.push({ kind: entry.kind, at: Number(entry.at) });
      }
    }
    return valid.length > ADAPTIVE_CAPACITY ? valid.slice(valid.length - ADAPTIVE_CAPACITY) : valid;
  }
  function suggestMode(events, mode, now, cooldownUntil) {
    const valid = normaliseAdaptiveEvents(events);
    if (valid.length < ADAPTIVE_MIN_EVENTS) return null;
    if (Number.isFinite(cooldownUntil) && now < cooldownUntil) return null;
    if (mode === "guardian" || mode === "standard") {
      const consecutiveDismiss = valid.length >= 2
        && valid[valid.length - 1].kind === "quick_dismiss_popup"
        && valid[valid.length - 2].kind === "quick_dismiss_popup";
      const recentMutes = valid.filter((e) => e.kind === "mute_kind" && now - e.at >= 0 && now - e.at <= ADAPTIVE_COOLDOWN_MS).length;
      if (consecutiveDismiss || recentMutes >= 2) return { target: "light", reason: "low_disturbance" };
    }
    if (mode === "light" || mode === "standard") {
      const highCount = valid.filter((e) => ADAPTIVE_HIGH_SET.has(e.kind)).length;
      if (highCount >= 4 && highCount / valid.length >= 0.6) return { target: "guardian", reason: "high_engagement" };
    }
    return null;
  }
  async function refreshAdaptiveSuggestion() {
    const [rawEvents, rawCooldown] = await Promise.all([
      getLocal(STORE_ADAPTIVE_EVENTS, []),
      getLocal(STORE_ADAPTIVE_COOLDOWN, 0),
    ]);
    const mode = activePolicy(v?.data).mode;
    currentSuggestion = suggestMode(rawEvents, mode, Date.now(), Number(rawCooldown) || 0);
    if (drawer.isVerifyVisible()) renderCard();
  }
  function recordAdaptiveSignal(kind) {
    if (!ADAPTIVE_VALID_SET.has(kind)) return Promise.resolve();
    adaptiveQueue = adaptiveQueue.catch(() => {}).then(async () => {
      const [rawEvents, rawCooldown] = await Promise.all([
        getLocal(STORE_ADAPTIVE_EVENTS, []),
        getLocal(STORE_ADAPTIVE_COOLDOWN, 0),
      ]);
      const next = [...normaliseAdaptiveEvents(rawEvents), { kind, at: Date.now() }].slice(-ADAPTIVE_CAPACITY);
      await setLocal(STORE_ADAPTIVE_EVENTS, next);
      const mode = activePolicy(v?.data).mode;
      currentSuggestion = suggestMode(next, mode, Date.now(), Number(rawCooldown) || 0);
      if (drawer.isVerifyVisible()) renderCard();
    });
    return adaptiveQueue;
  }

  const wrap = h("div", "vp");
  const card = h("div", "vp-card");
  const unavailable = h("p", "vp-unavailable aw-sec");
  unavailable.setAttribute("role", "status");
  card.hidden = true;
  unavailable.textContent = "当前页面可打开视频后使用内容核验。";
  wrap.append(unavailable, card);
  pane.appendChild(wrap);

  const head = h("div", "vp-head");
  const heading = h("div");
  heading.appendChild(h("h2", "vp-title", "当前视频"));
  const summary = h("div", "vp-subtitle");
  heading.appendChild(summary);
  head.appendChild(heading);
  const tabs = h("div", "vp-tabs");
  const filters = new Map();
  for (const [key, label] of [["all", "全部"], ["alerts", "有出入"], ["pending", "待补证"]]) {
    const button = h("button", "vp-tab", label);
    button.type = "button";
    button.addEventListener("click", () => { if (v) { v.filter = key; renderCard(); } });
    tabs.appendChild(button);
    filters.set(key, { button, label });
  }
  const body = h("div", "vp-body");
  const suggestHint = h("div", "vp-hint vp-suggest");
  suggestHint.hidden = true;
  const suggestText = h("div", "vp-suggest-text");
  const suggestActions = h("div", "vp-btns");
  const suggestAccept = h("button", "vp-btn vp-suggest-accept");
  suggestAccept.type = "button";
  const suggestDismiss = h("button", "vp-btn", "暂不需要");
  suggestDismiss.type = "button";
  suggestActions.append(suggestAccept, suggestDismiss);
  suggestHint.append(suggestText, suggestActions);
  suggestAccept.addEventListener("click", async () => {
    const target = currentSuggestion?.target;
    if (!target) return;
    currentSuggestion = null;
    currentMode = target;
    if (typeof drawer.setVerifyMode === "function") {
      await drawer.setVerifyMode(target);
    } else {
      await setLocal(STORE_MODE, target);
      await send({ type: "verifySettingsSet", mode: target });
    }
    if (v) {
      renderedClaims.clear();
      v.nextPeekAt = Date.now();
    }
    renderCard();
  });
  suggestDismiss.addEventListener("click", async () => {
    currentSuggestion = null;
    await setLocal(STORE_ADAPTIVE_COOLDOWN, Date.now() + ADAPTIVE_COOLDOWN_MS);
    renderCard();
  });

  const statusHint = h("div", "vp-hint");
  statusHint.dataset.role = "verify-status";
  statusHint.setAttribute("role", "status");
  const subHint = h("div", "vp-hint");
  subHint.appendChild(document.createTextNode("开启字幕后可以核对视频里的说法；目前只使用标题、简介和热评。"));
  const dismiss = h("button", "vp-btn", "不再提示");
  dismiss.addEventListener("click", async () => { await setLocal(STORE_SUBHINT, true); subtitleHintOff = true; renderCard(); });
  subHint.appendChild(dismiss);
  const resultList = h("div", "vp-results");
  const empty = h("div", "vp-empty");
  // 待解析（指代/条件不明确）：只在结果区占一行，不是结论，也没有标签
  const deferBox = h("details", "vp-details vp-defer");
  deferBox.dataset.key = "deferred";
  deferBox.hidden = true;
  const deferSummary = h("summary");
  const deferList = h("div");
  deferBox.append(deferSummary, deferList);
  const controls = h("div", "vp-controls");
  const actions = h("div", "vp-btns");
  const primary = h("button", "vp-btn");
  primary.dataset.primary = "1";
  primary.addEventListener("click", () => startVerify("manual", v?.phase === "timeout"));
  const retry = h("button", "vp-btn", "重新核验");
  retry.addEventListener("click", () => startVerify("manual", true));
  actions.append(primary, retry);
  const progressDetails = h("details", "vp-details");
  progressDetails.dataset.key = "progress";
  progressDetails.appendChild(h("summary", null, "采集与核验进度"));
  const progressText = h("div", "vp-scope");
  const budgetText = h("div", "vp-scope");
  progressDetails.append(progressText, budgetText);
  controls.append(actions, progressDetails);
  const facts = h("div");
  facts.dataset.role = "verify-facts";
  facts.append(suggestHint, statusHint, subHint, controls, deferBox, resultList, empty);
  const factsStatus = h("p", "vp-hint");
  factsStatus.setAttribute("role", "status");
  const perspectives = h("div");
  perspectives.dataset.role = "perspectives-slot";
  body.append(factsStatus, facts, perspectives);
  card.append(head, tabs, body);
  let subtitleHintOff = false;
  getLocal(STORE_SUBHINT, false).then((value) => { subtitleHintOff = value === true; draw(); });
  getLocal(STORE_MODE, "standard").then((mode) => {
    if (Object.hasOwn(DEFAULT_POLICIES, mode)) currentMode = mode;
    void refreshAdaptiveSuggestion();
    draw();
  });
  getLocal(STORE_MUTED, []).then((muted) => {
    knownMutedKinds = new Set(Array.isArray(muted) ? muted : []);
  });
  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes[STORE_MODE]) {
      const next = changes[STORE_MODE].newValue;
      currentMode = Object.hasOwn(DEFAULT_POLICIES, next) ? next : "standard";
      if (v) {
        renderedClaims.clear();
        v.nextPeekAt = Date.now();
      }
      void refreshAdaptiveSuggestion();
      draw();
    }
    if (changes[STORE_MUTED]) {
      const nextList = Array.isArray(changes[STORE_MUTED].newValue) ? changes[STORE_MUTED].newValue : [];
      const added = nextList.filter((kind) => !knownMutedKinds.has(kind));
      knownMutedKinds = new Set(nextList);
      for (let i = 0; i < added.length; i += 1) void recordAdaptiveSignal("mute_kind");
    }
  });
  drawer.onCloseVerify?.(() => {
    if (v?.autoOpenedAt && Date.now() - v.autoOpenedAt <= 3000) {
      v.autoOpenedAt = 0;
      void recordAdaptiveSignal("quick_dismiss_popup");
    }
  });
  const renderedClaims = new Map();
  let renderedVideo = null;
  let deferFp = "";

  // 每个视频一份状态；换视频（SPA 路由）就重来
  let v = null;
  function fresh(key) {
    return {
      key, url: location.href, phase: "probe", // probe | pending | idle | running | done | none | timeout | manual | hidden
      peekTries: 0, pendingTries: 0, pendingExhausted: false, nextPeekAt: Date.now() + 2000, startedAt: 0,
      data: null, sending: false, autoChecked: false, autoOpenedAt: 0, nextAutoAt: 0, autoRuns: 0, filter: "all",
    };
  }

  function assessmentOf(item) {
    return item?.needs_reverification !== true && item?.assessment_version === ASSESSMENT_VERSION &&
      ASSESSMENTS.includes(item.assessment) && typeof item.assessment_label === "string" ? item.assessment : null;
  }

  function matchesFilter(item, filter) {
    const assessment = assessmentOf(item);
    if (filter === "alerts") return assessment ? ALERTS.includes(assessment) : LEGACY_ALERTS.includes(item.verdict);
    if (filter === "pending") return (assessment ?? item.verdict) === "undetermined";
    return true;
  }

  function popupVerification() {
    const d = v?.data;
    if (!d || d.popup == null) return null;
    const hit = d.verifications?.[d.popup];
    if (!hit || hit.user_disputed === true || hit.gate_override === true || hit.needs_reverification === true) return null;
    const policy = activePolicy(d);
    if (!Array.isArray(policy.auto_open_assessments) || !policy.auto_open_assessments.length) return null;
    const assessment = assessmentOf(hit);
    if (assessment) {
      if (!policy.auto_open_assessments.includes(assessment)) return null;
      if (assessment === "strong_contradict" && Number.isFinite(policy.min_contradict_for_popup)) {
        const cObj = hit.assessment_counts?.contradict;
        const cVotes = cObj ? (cObj.tier1 ?? 0) + (cObj.tier2 ?? 0) : (Number.isFinite(hit.counts?.C) ? hit.counts.C : null);
        if (cVotes !== null) {
          if (cVotes < policy.min_contradict_for_popup) return null;
        } else if (policy.min_contradict_for_popup >= 2 && hit.auto_open_eligible !== true) {
          return null;
        }
      }
      return hit;
    }
    return LEGACY_ALERTS.includes(hit.verdict) ? hit : null;
  }

  function renderSuggestBar() {
    if (!currentSuggestion) {
      suggestHint.hidden = true;
      return;
    }
    suggestHint.hidden = false;
    if (currentSuggestion.target === "guardian") {
      suggestText.textContent = "你经常主动核验或查看来源，是否切换为「强护航」模式（更早提醒、大字号与白话提示）？";
      suggestAccept.textContent = "切换为强护航";
    } else {
      suggestText.textContent = "最近多次快速收起或静音核验提醒，是否切换为「轻度」模式（仅悬浮球计数、不自动弹出）？";
      suggestAccept.textContent = "切换为轻度";
    }
  }

  function renderCard() {
    const hasPerspectives = location.pathname.startsWith("/video/");
    perspectives.hidden = !hasPerspectives;
    const paused = captureApi()?.getState?.()?.paused === true;
    const current = v?.key === pageKey() ? v : null;
    const message = !isVideoPage() ? "打开 B 站视频后，可在这里核对视频中的具体说法。"
      : paused ? "采集已暂停，恢复后可核验。"
      : !current || current.phase === "probe" ? "正在等待本地服务收到视频信息…"
      : current.phase === "hidden" ? current.failure : "";
    unavailable.hidden = !message || hasPerspectives;
    factsStatus.hidden = !message || !hasPerspectives;
    card.hidden = Boolean(message) && !hasPerspectives;
    facts.hidden = Boolean(message);
    if (message) {
      const status = hasPerspectives ? factsStatus : unavailable;
      if (status.textContent !== message) status.textContent = message;
      summary.textContent = "";
      tabs.hidden = true;
      return;
    }
    if (renderedVideo !== v) {
      renderedVideo = v;
      renderedClaims.clear();
      resultList.replaceChildren();
      deferFp = "";
      if (!perspectives.contains(shadow.activeElement)) body.scrollTop = 0;
      progressDetails.open = false;
    }
    const d = v.data || {};
    const policy = activePolicy(d);
    const mode = policy.mode;
    card.dataset.mode = mode;
    const items = d.verifications || [];
    const counts = Object.fromEntries([...filters.keys()].map((key) => [key, items.filter((item) => matchesFilter(item, key)).length]));
    if (mode === "guardian") {
      summary.textContent = items.length ? "已核对 " + items.length + " 句 · " + counts.alerts + " 句有出入 · " + counts.pending + " 句暂未查到" : "只核对视频里明确说出的内容";
    } else {
      summary.textContent = items.length ? "已对照 " + items.length + " 条说法 · " + counts.pending + " 条待补证" : "只核对已接收内容中的具体说法";
    }
    for (const [key, entry] of filters) {
      const label = key === "pending" && mode === "guardian" ? "暂未查到" : entry.label;
      entry.button.textContent = label + " " + counts[key];
      entry.button.setAttribute("aria-pressed", String(v.filter === key));
    }
    tabs.hidden = !items.length;
    renderSuggestBar();
    // 门控不通过时的说明：有手动结论就说清"不会再自动提示"，没有就说清"点了才查"
    const manualDone = items.some((item) => item.gate_override === true);
    const hint = {
      pending: v.pendingExhausted ? "视频分类等待时间较长，仍在后台处理，可稍后查看。" : "已收到视频信息，正在完成内容分类，稍后自动判断是否核验。",
      running: runningHint(d),
      none: "本轮没有找到可查证的具体说法。出现新字幕后会继续核验。",
      timeout: v.failure || "本轮核验未完成，可以重试；已有结果仍保留。",
      idle: "达到观看门槛后自动核验，也可点“现在核验”。",
      manual: manualDone ? "这是你手动核验过的内容；默认不会自动提示这类视频。" : "这类内容默认不做核验；你点了才会查。",
    }[v.phase];
    statusHint.hidden = !hint;
    if (statusHint.textContent !== (hint || "")) statusHint.textContent = hint || "";
    subHint.hidden = subtitleHintOff || d.transcript?.subtitle_seen !== false;
    actions.hidden = v.phase === "pending";
    primary.textContent = v.phase === "running" ? "核验中…" : v.phase === "timeout" ? "重试" : ["idle", "manual"].includes(v.phase) ? "现在核验" : "核验新内容";
    primary.disabled = v.phase === "running" || v.phase === "pending";
    retry.hidden = !["done", "none"].includes(v.phase) && !(v.phase === "manual" && items.some((item) => !assessmentOf(item)));
    const progress = captureApi()?.progress?.() || {};
    const threshold = watchThreshold(d, progress.duration_s);
    // pending_chars 是"下一批多大"，pending_total_chars 是"还剩多少没处理"：两者不能混说
    const pendingBatch = d.pending_chars || 0;
    const pendingTotal = Number(d.pending_total_chars) || pendingBatch;
    const pendingText = pendingTotal > pendingBatch ? "待核验 " + pendingBatch + " 字（共 " + pendingTotal + " 字待处理）" : "待核验 " + pendingBatch + " 字";
    const subtitleCount = d.transcript?.deduplicated_chars == null ? String(d.transcript?.chars || 0)
      : d.transcript.deduplicated_chars + "（原始 " + (d.transcript.chars || 0) + "，相邻重复 " + (d.transcript.duplicate_chars || 0) + "）";
    progressText.textContent = "前台已播放 " + Math.floor(progress.watched_s ?? 0) + " 秒，首轮门槛 " + Math.ceil(threshold) + " 秒。倍速按媒体秒、重复区间去重。字幕 " + subtitleCount + " 字，" + pendingText + "。";
    budgetText.replaceChildren(...budgetLines(d).map((line) => h("div", null, line)));
    renderDeferred(d.deferred);

    // 轮询只更新变化的说法，保持 DOM 身份、展开状态、焦点和滚动锚点。
    const scroll = body.scrollTop;
    const focused = shadow.activeElement;
    let anchor = [...resultList.children].find((node) => !node.hidden && node.getBoundingClientRect().bottom > body.getBoundingClientRect().top);
    const anchorTop = anchor?.getBoundingClientRect().top;
    const keys = new Set();
    let cursor = resultList.firstChild;
    for (const item of items) {
      const key = item.claim?.text || "";
      keys.add(key);
      const fingerprint = JSON.stringify([mode, item]);
      let record = renderedClaims.get(key);
      if (!record) {
        record = { node: renderClaim(item, mode), fingerprint };
        renderedClaims.set(key, record);
      } else if (record.fingerprint !== fingerprint) {
        const opened = new Set([...record.node.querySelectorAll("details[open]")].map((n) => n.dataset.key));
        const replacement = renderClaim(item, mode);
        for (const details of replacement.querySelectorAll("details")) {
          details.dataset.syncing = "1";
          details.open = opened.has(details.dataset.key);
          queueMicrotask(() => { delete details.dataset.syncing; });
        }
        const focusedRole = record.node.contains(focused) ? focused?.dataset.role : null;
        if (cursor === record.node) cursor = replacement;
        if (anchor === record.node) anchor = replacement;
        record.node.replaceWith(replacement);
        record.node = replacement;
        record.fingerprint = fingerprint;
        if (focusedRole) [...replacement.querySelectorAll("[data-role]")].find((n) => n.dataset.role === focusedRole)?.focus({ preventScroll: true });
      }
      const node = record.node;
      node.hidden = !matchesFilter(item, v.filter);
      if (node !== cursor) resultList.insertBefore(node, cursor);
      cursor = node.nextSibling;
    }
    for (const [key, record] of renderedClaims) if (!keys.has(key)) { record.node.remove(); renderedClaims.delete(key); }
    empty.hidden = counts[v.filter] > 0 || v.phase === "pending";
    empty.textContent = items.length ? "这一组暂无说法。" : "核验结果会显示在这里。";
    if (anchor?.isConnected && !anchor.hidden) body.scrollTop += anchor.getBoundingClientRect().top - anchorTop;
    else body.scrollTop = scroll;
    if (v.highlight) {
      const node = renderedClaims.get(v.highlight)?.node;
      if (node && (node.getBoundingClientRect().top < body.getBoundingClientRect().top ||
          node.getBoundingClientRect().bottom > body.getBoundingClientRect().bottom)) {
        body.scrollTop += node.getBoundingClientRect().top - body.getBoundingClientRect().top;
      }
      v.highlight = null;
    }
  }

  // 只看服务端已记录的字段说进度：不推断、不展示提示词与内部措辞
  function runningHint(d) {
    const round = d.last_round || null;
    if (!(d.strategy === "agent" || round?.strategy === "agent")) return "正在检索并比对来源，可以继续阅读已有结果。";
    const steps = Array.isArray(round?.steps) ? round.steps : [];
    if (steps.some((step) => step?.step === "refine_search")) return "正在补充查证…";
    if (steps.some((step) => step?.step === "search")) return "正在查找资料…";
    return "正在分析待核验内容…";
  }

  // 预算、期限与逐条缺口：只写在折叠的「采集与核验进度」里，不占首屏
  function budgetLines(d) {
    const round = d.last_round || null;
    if (!round || !(d.strategy === "agent" || round.strategy === "agent")) return [];
    const lines = [];
    const requests = round.requests;
    if (requests) lines.push("本轮查找资料 " + (requests.external ?? 0) + " 次。");
    const limits = round.plan_limits;
    if (limits) lines.push("本轮上限：外部检索 " + (limits.maxExternalRequestsPerRound ?? "-") + " 次，时间 " + Math.round((limits.roundDeadlineMs ?? 0) / 1000) + " 秒。");
    if (round.deadline_exceeded) lines.push("本轮已到时间上限，未再发起新请求。");
    for (const gap of Array.isArray(round.gaps) ? round.gaps : []) {
      const parts = [];
      if (gap && GAP[gap.gap]) parts.push("缺口 " + GAP[gap.gap]);
      if (gap && STOP_REASON[gap.stop_reason]) parts.push("停止原因 " + STOP_REASON[gap.stop_reason]);
      if (parts.length) lines.push("第 " + (Number(gap.claim) + 1) + " 条：" + parts.join("；"));
    }
    return lines;
  }

  // 待解析提示的汇总文案：全是公认常识、混着两类原因、纯指代/条件问题，三种说法分开
  function deferSummaryText(items) {
    const countOf = (reason) => items.filter((item) => item?.reason === reason).length;
    const common = countOf("common_knowledge");
    const pending = countOf("pending_budget");
    const notAssertion = countOf("not_assertion");
    const rest = items.length - common - pending - notAssertion;
    // 新增的两种去向要单独点名，否则用户会把"名额已满"和"常识跳过"都当成核验过
    if (pending || notAssertion) {
      const parts = [];
      if (rest) parts.push(rest + " 句指代或条件不明确");
      if (common) parts.push(common + " 句公认常识，未检索");
      if (pending) parts.push(pending + " 句本轮名额已满，未安排检索");
      if (notAssertion) parts.push(notAssertion + " 句是提问或猜测");
      return "有 " + items.length + " 句没有核验：" + parts.join("；");
    }
    if (!common) return "有 " + items.length + " 句指代或条件不明确，暂不判断（等后续字幕给出依据）";
    if (common === items.length) return "有 " + items.length + " 句是公认常识，未做检索";
    return "有 " + items.length + " 句没有核验（指代/条件不明确，或属公认常识）";
  }

  // 待解析记录：一行安静提示，可展开看原句与原因。不是结论，不带标签，也不占自动展开名额。
  function renderDeferred(list) {
    const items = Array.isArray(list) ? list : [];
    deferBox.hidden = !items.length;
    if (!items.length) {
      deferSummary.textContent = "";
      deferFp = "";
      deferList.replaceChildren();
      return;
    }
    deferSummary.textContent = deferSummaryText(items);
    const fingerprint = JSON.stringify(items);
    if (fingerprint === deferFp) return;
    deferFp = fingerprint;
    deferList.replaceChildren(...items.map((item) => {
      const reason = DEFERRED_REASON[item?.reason] || "依据不明确";
      // 公认常识、名额已满、提问/猜测的 missing 是一句理由；指代与条件两类才是"缺什么"，只有它们加「缺」
      const reasonLike = item?.reason === "common_knowledge" || item?.reason === "pending_budget" || item?.reason === "not_assertion";
      const extra = item?.missing ? (reasonLike ? "（" + item.missing + "）" : "（缺 " + item.missing + "）") : "";
      return h("div", "vp-scope", "「" + trunc(item?.quote || "", 60) + "」· " + reason + extra);
    }));
  }

  function detailsSection(label, key) {
    const details = h("details", "vp-details");
    details.dataset.key = key;
    const summary = h("summary", null, label);
    summary.dataset.role = "summary-" + key;
    details.appendChild(summary);
    if (key === "sources" || key === "more") {
      details.addEventListener("toggle", () => {
        if (details.open && details.dataset.syncing !== "1") void recordAdaptiveSignal("expand_sources");
      });
    }
    return details;
  }

  function renderSource(source, related, criteria) {
    const row = h("div", "vp-src-row");
    const meta = h("div", "vp-src-meta");
    if (!related) {
      // 标签写这一条来源属于哪一类，标题行为它为什么（都由服务端字段推出）
      const tag = h("span", "vp-tag", criteria.label);
      tag.dataset.stance = source.stance || "";
      tag.dataset.class = criteria.kind;
      meta.appendChild(tag);
    }
    meta.appendChild(document.createTextNode((source.fact_source?.publisher || source.site || "") + (source.published_at ? " · " + source.published_at : "")));
    if (!related && criteria.evidenceLabel) meta.appendChild(h("span", "vp-evid", criteria.evidenceLabel));
    if (!related && criteria.paragraph) meta.appendChild(h("span", "vp-para", criteria.paragraph));
    row.appendChild(meta);
    const original = link(source.url, source.title);
    if (original) {
      original.dataset.role = "source-" + source.url;
      original.addEventListener("click", () => { void recordAdaptiveSignal("click_source_link"); });
      row.appendChild(original);
    }
    if (!related) {
      // 材料不足时不写原因，只给实际参与判断的那段材料
      const why = criteria.why || (criteria.material ? WHY.material_used + "：「" + criteria.material + "」" : WHY.material_missing);
      row.appendChild(h("div", "vp-src-why", why));
      // 字面差异（疑似转写）另外一行：并排原文，不合并进上面那句
      for (const note of criteria.notes) row.appendChild(h("div", "vp-src-why vp-src-note", note));
    }
    if (source.fact_source?.origin) row.appendChild(h("div", "vp-scope", "原出处 " + source.fact_source.origin));
    const exclusionText = ASSESSMENT_EXCLUSIONS[source.fact_exclusion];
    if (exclusionText && !(source.fact_exclusion === "release_mismatch" && !related && criteria && criteria.why === WHY.release_mismatch)) {
      row.appendChild(h("div", "vp-scope", exclusionText));
    }
    if (source.quote) row.appendChild(h("div", "vp-scope", "「" + source.quote + "」"));
    const tools = h("div", "vp-btns");
    // 使用来源原始标题定位；不伪造替代文章地址，不把搜索页作为证据。
    const fallback = link("https://www.bing.com/search?q=" + encodeURIComponent((source.site || "") + " " + (source.title || "")), source.title || "按标题查找");
    if (fallback) { fallback.textContent = "按标题查找 ↗"; fallback.dataset.role = "fallback-" + source.url; fallback.className = "vp-fallback"; tools.appendChild(fallback); }
    if (tools.childNodes.length) row.appendChild(tools);
    return row;
  }

  function renderGuardianSummaryLocal(item) {
    if (item?.guardian_summary && typeof item.guardian_summary.badge === "string") return item.guardian_summary;
    const legacyMap = { contradicted: "strong_contradict", partially_off: "conflicting", consistent: "strong_support" };
    const key = typeof item?.assessment === "string" && Object.hasOwn(GUARDIAN_BADGE, item.assessment)
      ? item.assessment
      : (legacyMap[item?.verdict] || "undetermined");
    let reason = GUARDIAN_REASON.undetermined_other;
    if (key === "strong_contradict") {
      const diffs = new Set(Array.isArray(item?.diffs) ? item.diffs : []);
      if (!diffs.size) {
        const list = Array.isArray(item?.assessment_sources) ? item.assessment_sources : (Array.isArray(item?.sources) ? item.sources : []);
        for (const s of list) {
          if (s?.stance === "contradict" && s?.fact_vote !== false && typeof s?.diff === "string") diffs.add(s.diff);
        }
      }
      if (diffs.has("number")) reason = GUARDIAN_REASON.strong_contradict_number;
      else if (diffs.has("time")) reason = GUARDIAN_REASON.strong_contradict_time;
      else if (diffs.has("scope")) reason = GUARDIAN_REASON.strong_contradict_scope;
      else reason = GUARDIAN_REASON.strong_contradict_other;
    } else if (key === "weak_contradict") reason = GUARDIAN_REASON.weak_contradict;
    else if (key === "conflicting") reason = GUARDIAN_REASON.conflicting;
    else if (key === "strong_support") reason = GUARDIAN_REASON.strong_support;
    else if (key === "weak_support") reason = GUARDIAN_REASON.weak_support;
    else reason = (item?.assessment_reason || item?.reason) === "search_unavailable" ? GUARDIAN_REASON.undetermined_search : GUARDIAN_REASON.undetermined_other;
    return {
      assessment: key,
      badge: GUARDIAN_BADGE[key],
      banner: GUARDIAN_BANNER[key] || null,
      reason,
      alert: key === "strong_contradict" || key === "weak_contradict" || key === "conflicting",
    };
  }

  function pickCoreGuardianSources(sources, summaryInfo) {
    const list = Array.isArray(sources) ? sources : [];
    const effective = list.filter((s) => {
      if (!s || (s.stance !== "contradict" && s.stance !== "support")) return false;
      if (s.fact_vote === false) return false;
      const tier = s.fact_source?.tier;
      return tier === 1 || tier === 2 || tier == null;
    }).sort((a, b) => (a.fact_source?.tier ?? a.tier ?? 3) - (b.fact_source?.tier ?? b.tier ?? 3));
    if (summaryInfo.assessment === "conflicting") {
      const con = effective.find((s) => s.stance === "contradict");
      const sup = effective.find((s) => s.stance === "support");
      return [con, sup].filter(Boolean);
    }
    if (summaryInfo.assessment === "strong_contradict" || summaryInfo.assessment === "weak_contradict") {
      return effective.filter((s) => s.stance === "contradict").slice(0, 2);
    }
    if (summaryInfo.assessment === "strong_support" || summaryInfo.assessment === "weak_support") {
      return effective.filter((s) => s.stance === "support").slice(0, 2);
    }
    return [];
  }

  function renderGuardianCoreSource(source) {
    const row = h("div", "vp-guardian-src");
    const publisher = source.fact_source?.publisher || source.site || "";
    const meta = "· " + publisher + (source.published_at ? " · " + source.published_at : "");
    row.appendChild(h("div", "vp-guardian-src-meta", meta));
    if (source.quote) row.appendChild(h("div", "vp-guardian-src-quote", "「" + source.quote + "」"));
    const original = link(source.url, source.title || "查看原文");
    if (original) {
      original.dataset.role = "source-" + source.url;
      original.addEventListener("click", () => { void recordAdaptiveSignal("click_source_link"); });
      row.appendChild(original);
    }
    return row;
  }

  function buildMoreDetailsSection(item, assessment, sources, related, lines) {
    const claim = item.claim || {};
    const more = detailsSection("更多详情（其余来源、依据范围与核验说明）", "more");
    const list = h("div", "vp-src");
    const groups = groupSources(sources.map((source) => assessment && source.fact_vote === false && source.stance !== "irrelevant"
      ? { ...source, stance: "irrelevant" } : source), claim.context?.entity, claim.text);
    for (const group of groups) {
      const label = assessment && group.kind === "contradict" ? "与这句不符" : group.label;
      if (groups.length > 1) list.appendChild(h("div", "vp-src-group", label));
      for (const entry of group.entries) list.appendChild(renderSource(entry.source, false, entry.criteria));
    }
    if (related.length) {
      const relBox = detailsSection("参考链接 " + related.length + " 条", "related");
      for (const source of related) relBox.appendChild(renderSource(source, true, null));
      list.appendChild(relBox);
    }
    if (list.childNodes.length) more.appendChild(list);
    if (claim.context?.entity) more.appendChild(h("div", "vp-scope", "对象与限定：" + [claim.context.entity, ...(claim.context.qualifiers || [])].join(" · ")));
    const scopeLines = (assessment && item.assessment_scope) || lines.filter((line) => /^(来源较旧|依据范围|检索时间)/.test(line));
    for (const line of scopeLines) more.appendChild(h("div", "vp-scope", line));
    const notes = item.search_notes || null;
    if (notes) {
      if (notes.plan && notes.plan.question) more.appendChild(h("div", "vp-scope", "待核验的问题：" + notes.plan.question));
      const added = Number(notes.refine?.added) || 0;
      if (added > 0) more.appendChild(h("div", "vp-scope", "补充查证找到 " + added + " 条来源"));
      if (GAP[notes.gap]) more.appendChild(h("div", "vp-scope", "证据缺口：" + GAP[notes.gap]));
      if (STOP_REASON[notes.stop_reason]) more.appendChild(h("div", "vp-scope", "停止原因：" + STOP_REASON[notes.stop_reason]));
    }
    return more;
  }

  function renderGuardianClaim(item, assessment) {
    const box = h("article", "vp-claim");
    box.dataset.verdict = item.verdict || "";
    if (assessment) box.dataset.assessment = assessment;
    const claim = item.claim || {};
    const lines = String(item.text || "").split("\n");
    const sources = (assessment ? item.assessment_sources ?? item.sources : item.sources) || [];
    const related = (assessment ? item.assessment_related ?? item.related : item.related) || [];
    const summaryInfo = renderGuardianSummaryLocal(item);
    const timeText = Number.isFinite(claim.t) ? "视频 " + Math.floor(claim.t / 60) + ":" + String(Math.floor(claim.t % 60)).padStart(2, "0") : null;
    const coreSources = pickCoreGuardianSources(sources, summaryInfo);
    const more = buildMoreDetailsSection(item, assessment, sources, related, lines);

    if (summaryInfo.alert && assessment) {
      const header = h("div", "vp-claim-head");
      header.appendChild(h("span", "vp-badge", summaryInfo.badge));
      if (timeText) header.appendChild(h("span", "vp-time", timeText));
      box.appendChild(header);
      if (summaryInfo.banner) box.appendChild(h("div", "vp-guardian-banner", summaryInfo.banner));
      box.appendChild(h("div", "vp-guardian-field", "视频原话：「" + (claim.text || "") + "」"));
      box.appendChild(h("div", "vp-guardian-field", "问题在哪：" + summaryInfo.reason));
      if (coreSources.length) {
        const coreBox = h("div", "vp-guardian-sources");
        const boxTitle = summaryInfo.assessment === "strong_contradict" ? "权威资料怎么说：" : "公开资料怎么说：";
        coreBox.appendChild(h("div", "vp-guardian-sources-title", boxTitle));
        for (const s of coreSources) coreBox.appendChild(renderGuardianCoreSource(s));
        box.appendChild(coreBox);
      }
      box.appendChild(more);
      return box;
    }

    const fold = h("details", "vp-details vp-guardian-fold");
    fold.dataset.key = "sources";
    const foldSummary = h("summary");
    foldSummary.dataset.role = "summary-sources";
    foldSummary.appendChild(h("span", "vp-badge", assessment ? summaryInfo.badge : "旧结果 · 待重新核验"));
    foldSummary.appendChild(h("span", "vp-quote", "「" + (claim.text || "") + "」"));
    if (timeText) foldSummary.appendChild(h("span", "vp-time", timeText));
    fold.appendChild(foldSummary);
    fold.addEventListener("toggle", () => {
      if (fold.open && fold.dataset.syncing !== "1") void recordAdaptiveSignal("expand_sources");
    });
    fold.appendChild(h("div", "vp-guardian-field", "说明：" + summaryInfo.reason));
    if (coreSources.length) {
      const coreBox = h("div", "vp-guardian-sources");
      coreBox.appendChild(h("div", "vp-guardian-sources-title", "参考资料怎么说："));
      for (const s of coreSources) coreBox.appendChild(renderGuardianCoreSource(s));
      fold.appendChild(coreBox);
    }
    fold.appendChild(more);
    box.appendChild(fold);
    return box;
  }

  function renderClaim(item, mode = "standard") {
    const assessment = assessmentOf(item);
    if (mode === "guardian") return renderGuardianClaim(item, assessment);
    const box = h("article", "vp-claim");
    box.dataset.verdict = item.verdict || "";
    const claim = item.claim || {};
    const header = h("div", "vp-claim-head");
    if (assessment) box.dataset.assessment = assessment;
    header.append(h("div", "vp-quote", "「" + (claim.text || "") + "」"),
      h("span", "vp-badge", assessment ? item.assessment_label : "旧结果 · 待重新核验"));
    box.appendChild(header);
    const lines = String(item.text || "").split("\n");
    const sources = (assessment ? item.assessment_sources ?? item.sources : item.sources) || [];
    const related = (assessment ? item.assessment_related ?? item.related : item.related) || [];
    const evidence = detailsSection(sources.length || related.length ? "查看来源" : "查看原因", "sources");
    evidence.appendChild(h("p", "vp-verdict", (assessment ? item.assessment_basis : lines[1]) || "已有资料不足以核对这句说法。"));
    if (Number.isFinite(claim.t)) evidence.appendChild(h("div", "vp-time", "视频 " + Math.floor(claim.t / 60) + ":" + String(Math.floor(claim.t % 60)).padStart(2, "0")));

    const list = h("div", "vp-src");
    const groups = groupSources(sources.map((source) => assessment && source.fact_vote === false && source.stance !== "irrelevant"
      ? { ...source, stance: "irrelevant" } : source), claim.context?.entity, claim.text);
    for (const group of groups) {
      const label = assessment && group.kind === "contradict" ? "与这句不符" : group.label;
      if (groups.length > 1) list.appendChild(h("div", "vp-src-group", label));
      for (const entry of group.entries) list.appendChild(renderSource(entry.source, false, entry.criteria));
    }
    if (related.length) {
      const more = detailsSection("参考链接 " + related.length + " 条", "related");
      for (const source of related) more.appendChild(renderSource(source, true, null));
      list.appendChild(more);
    }
    evidence.appendChild(list);
    const scope = detailsSection("依据与上下文", "scope");
    if (claim.context?.entity) scope.appendChild(h("div", "vp-scope", "对象与限定：" + [claim.context.entity, ...(claim.context.qualifiers || [])].join(" · ")));
    const scopeLines = (assessment && item.assessment_scope) || lines.filter((line) => /^(来源较旧|依据范围|检索时间)/.test(line));
    for (const line of scopeLines) scope.appendChild(h("div", "vp-scope", line));
    // agent 策略的附加行也只写在这个折叠区里：问题、补查结果、缺口、停止原因
    const notes = item.search_notes || null;
    if (notes) {
      if (notes.plan && notes.plan.question) scope.appendChild(h("div", "vp-scope", "待核验的问题：" + notes.plan.question));
      const added = Number(notes.refine?.added) || 0;
      if (added > 0) scope.appendChild(h("div", "vp-scope", "补充查证找到 " + added + " 条来源"));
      if (GAP[notes.gap]) scope.appendChild(h("div", "vp-scope", "证据缺口：" + GAP[notes.gap]));
      if (STOP_REASON[notes.stop_reason]) scope.appendChild(h("div", "vp-scope", "停止原因：" + STOP_REASON[notes.stop_reason]));
    }
    if (scope.children.length > 1) evidence.appendChild(scope);
    box.appendChild(evidence);
    return box;
  }

  // 自动展开：遵循当前护航模式策略、同一视频至多一次、用户未静音该类、不设每日上限
  async function maybeAutoOpen() {
    if (v.autoChecked) return;
    const current = v;
    const hit = popupVerification();
    if (!hit) return;
    // 用户手动越过门控得到的结论永不自动展开：服务端也不会放进 popup，这里再兜一层
    if (hit.gate_override === true || v.phase === "manual") return;
    const muted = await getLocal(STORE_MUTED, []);
    if (Array.isArray(muted) && muted.includes(hit.claim?.kind)) return;
    const rec = await getLocal(STORE_POPUPS, null);
    if (v !== current || pageKey() !== current.key || current.phase !== "done" || popupVerification() !== hit) return;
    const shown = Array.isArray(rec?.shown) ? rec.shown : [];
    if (shown.includes(v.key)) return;
    const owners = rec?.owners && typeof rec.owners === "object" ? rec.owners : {};
    const nextOwners = Object.fromEntries([...Object.entries(owners), [v.key, TAB_ID]].slice(-20));
    const book = { shown: [...shown, v.key].slice(-200), owners: nextOwners };
    await setLocal(STORE_POPUPS, book);
    const confirm = await getLocal(STORE_POPUPS, null);
    if (confirm?.owners?.[v.key] !== TAB_ID) return;
    if (v !== current || pageKey() !== current.key) return;
    v.autoChecked = true;
    v.autoOpenedAt = Date.now();
    v.filter = activePolicy(v.data).mode === "guardian" ? "alerts" : "all";
    v.highlight = hit.claim?.text;
    drawer.openVerify();
  }

  async function peek() {
    const current = v;
    const startedAt = current.startedAt;
    const res = await send({ type: "verify", url: current.url });
    if (v !== current || pageKey() !== current.key || current.sending || startedAt !== current.startedAt) return;
    v.nextPeekAt = Date.now() + POLL_MS;
    if (!res || !res.ok) {
      // 404：内容还没入库（采集稍后才上报），按阶梯退避重试；其余（离线等）转超时提示
      if (res && res.status === 404 && v.peekTries < PROBE_RETRY_MAX) {
        const delay = peekDelay(v.peekTries);
        v.peekTries += 1;
        v.nextPeekAt = Date.now() + delay;
        return;
      }
      v.phase = "timeout";
      v.failure = res?.status === 404 ? "还没收到这条视频的信息，稍后再试。"
        : res?.status === 0 ? "暂时连不上本地服务，检查连接后可以重试。" : "暂时无法读取核验进度，请重试。";
      return;
    }
    const d = res.data || {};
    if (d.enabled === false) {
      v.phase = "hidden";
      v.failure = "本地服务未启用内容核验。";
      return;
    }
    v.data = d;
    const gate = d.gate && d.gate.status;
    if (v.flushFailed && ["eligible", "not_applicable"].includes(gate)) return;
    if (gate === "pending") {
      v.phase = "pending";
      if (v.pendingTries < PENDING_RETRY_MAX) {
        const delay = peekDelay(v.pendingTries);
        v.pendingTries += 1;
        v.pendingExhausted = false;
        v.nextPeekAt = Date.now() + delay;
      } else {
        v.pendingExhausted = true;
        v.nextPeekAt = Date.now() + PEEK_RETRY_DELAYS[PEEK_RETRY_DELAYS.length - 1];
      }
      return;
    }
    v.pendingTries = 0;
    v.pendingExhausted = false;
    // 门控判定不变：只有"这类内容不做核验"（not_applicable）才留一个「手动核验」入口，
    // 不自作主张开跑、不自动展开；用户点了才带 override_gate 越过一次。
    // pending 期间保留字幕提示与进度，手动核验只在门控有结论后开放。
    if (gate === "not_applicable") {
      v.phase = d.status === "running" ? "running" : "manual";
      if (v.phase === "running") v.nextPeekAt = Date.now() + POLL_RUNNING_MS;
      return;
    }
    if (gate !== "eligible") {
      v.phase = "hidden";
      v.failure = "视频分类尚未完成，请稍后再试。";
      return;
    }
    if (d.status === "running") v.phase = "running";
    else if (d.status === "done") v.phase = "done";
    else if (["failed", "interrupted"].includes(d.status)) {
      v.phase = "timeout";
      v.failure = "本轮核验已中断，可以重试；已有结果仍保留。";
    }
    else if (d.status === "no_claims") v.phase = "none";
    else v.phase = "idle";
    if (v.phase === "running") v.nextPeekAt = Date.now() + POLL_RUNNING_MS;
    if (v.phase === "done") await maybeAutoOpen();
  }

  async function startVerify(trigger = "manual", force = false) {
    if (!v || pageKey() !== v.key || v.sending || ["running", "hidden", "probe", "pending"].includes(v.phase)) return;
    const current = v;
    // 门控不通过时，只有用户在这次点击里主动开跑才越过门控；自动触发永远不带这个字段
    const overrideGate = (current.phase === "manual" || current.data?.gate?.status === "not_applicable") && trigger === "manual";
    if (trigger === "manual") {
      void recordAdaptiveSignal(overrideGate ? "gate_override" : "manual_trigger");
    }
    const sched = activeSchedule(current.data);
    v.sending = true;
    v.flushFailed = false;
    v.startedAt = Date.now();
    v.nextAutoAt = Date.now() + (sched.cooldown_ms || 60000);
    v.phase = "running";
    v.failure = "";
    draw();
    const api = captureApi();
    const flushed = api?.flushForVerify ? await api.flushForVerify().catch(() => false) : true;
    if (v !== current || pageKey() !== current.key) return;
    if (!flushed) {
      v.sending = false;
      v.flushFailed = true;
      v.nextPeekAt = Date.now() + POLL_MS;
      v.phase = "timeout";
      v.failure = api?.getState?.()?.paused ? "采集已暂停，恢复后可核验。"
        : "视频信息或字幕暂未送到本地服务，请检查连接后重试。";
      draw();
      return;
    }
    const payload = { type: "verifyStart", url: current.url, trigger, force };
    if (overrideGate) payload.override_gate = true;
    const res = await send(payload);
    if (v !== current || pageKey() !== current.key) return;
    v.sending = false;
    if (!res?.ok) {
      v.phase = "timeout";
      v.failure = res?.status === 404 ? "这条视频尚未入库，继续播放片刻后再试。"
        : res?.status === 0 ? "未收到启动确认。若服务仍在运行，进度会自动更新。"
        : "本地服务未能启动本轮核验，请重试。";
    }
    else if (res.data?.status === "waiting") v.phase = "idle";
    else if (res.data?.status === "done") v.phase = "done";
    else if (res.data?.status === "no_claims") v.phase = "none";
    if (trigger === "auto") v.autoRuns++;
    v.nextPeekAt = Date.now() + (v.phase === "running" ? POLL_RUNNING_MS : POLL_MS);
    draw();
  }

  function draw() {
    const showCount = v && !["manual", "probe", "pending", "hidden"].includes(v.phase);
    const count = showCount ? (v.data?.verifications || []).filter((item) => !item.gate_override).length : 0;
    drawer.setVerifyCount(count);
    if (drawer.isVerifyVisible()) renderCard();
  }

  drawer.mountVerify(draw);

  let busy = false;
  async function tick() {
    if (busy) return;
    busy = true;
    try {
      const api = captureApi();
      const st = api && typeof api.getState === "function" ? api.getState() : null;
      if (!isVideoPage() || (st && st.paused)) {
        v = null;
        draw();
        return;
      }
      const key = pageKey();
      if (!v || v.key !== key) {
        v = fresh(key);
        draw();
      }
      v.url = location.href;
      const now = Date.now();
      if (v.sending) return;
      if (now >= v.nextPeekAt) {
        if (v.phase === "running" && v.startedAt && now - v.startedAt > RUN_GIVE_UP_MS) {
          v.phase = "timeout";
          v.failure = "本轮等待时间较长，仍会检查进度。已有结果可继续查看。";
          v.startedAt = 0;
        }
        else await peek();
        draw();
      }
      const progress = api?.progress?.() || { watched_s: api?.watchSeconds?.() || 0, duration_s: null, chars: 0 };
      const sched = activeSchedule(v.data);
      const threshold = watchThreshold(v.data, progress.duration_s);
      const minNewChars = Number.isFinite(sched.min_new_chars) ? sched.min_new_chars : 120;
      const autoLimit = Number.isFinite(sched.auto_daily_limit) ? sched.auto_daily_limit : 6;
      const last = v.data?.last_round;
      const enoughNew = !last || (v.data?.pending_chars || 0) >= minNewChars || progress.chars - (last.received_chars || 0) >= minNewChars;
      if (["idle", "done", "none", "timeout"].includes(v.phase) && v.data?.gate?.status === "eligible" &&
          progress.visibility !== "hidden" && progress.watched_s >= threshold && enoughNew && now >= v.nextAutoAt && v.autoRuns < autoLimit) {
        await startVerify("auto");
      }
    } finally {
      busy = false;
    }
  }

  draw();
  setInterval(() => {
    tick().catch(() => {});
  }, TICK_MS);
})();
