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
  const RETRY_GIVE_UP_BASE_MS = 180000;
  const RETRY_GIVE_UP_PER_CLAIM_MS = 35000;
  const RETRY_GIVE_UP_MAX_MS = 600000;
  const QUOTE_CLAMP_CHARS = 48;
  const OTHER_CLAIM_CHARS = 26;
  const peekDelay = (tries) => PEEK_RETRY_DELAYS[Math.min(Math.max(0, tries), PEEK_RETRY_DELAYS.length - 1)];
  const ASSESSMENT_VERSION = 1;
  const ASSESSMENTS = ["strong_contradict", "weak_contradict", "conflicting", "weak_support", "strong_support", "undetermined"];
  const SUSPICIOUS_ORDER = { strong_contradict: 0, conflicting: 1, weak_contradict: 2 };
  const OTHER_ORDER = { strong_support: 0, weak_support: 1, undetermined: 2 };
  const LEGACY_ALERTS = ["contradicted", "partially_off"];
  const TRANSIENT_REASONS = new Set(["search_unavailable", "judge_unavailable"]);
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
  const FALLBACK_REASON = {
    strong_contradict_number: "视频里的数字和官方或权威资料对不上。",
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
  const STORE_POPUPS = "aiwatcher_verify_popups";
  const STORE_MUTED = "aiwatcher_verify_muted_kinds";
  const STORE_SUBHINT = "aiwatcher_verify_subhint_off";
  const STORE_MODE = "aiwatcher_verify_mode";
  const STORE_ADAPTIVE_EVENTS = "aiwatcher_verify_adaptive_events";
  const STORE_ADAPTIVE_COOLDOWN = "aiwatcher_verify_adaptive_cooldown";
  const TAB_ID = Math.random().toString(36).slice(2);

  const STYLE = `
.vp { height: 100%; color: var(--aw-ink); overflow-wrap: anywhere; font-size: var(--aw-text); }
.vp [hidden] { display: none !important; }
.vp-card { height: 100%; display: flex; flex-direction: column; background: transparent; }
.vp-subnav {
  display: grid; grid-auto-flow: column; grid-auto-columns: 1fr; gap: 3px;
  padding: 10px 16px 8px; background: var(--aw-chassis-top);
  border-bottom: 1px solid var(--aw-line); flex-shrink: 0;
}
.vp-subtab {
  border: 0; border-radius: 7px; min-height: 32px; padding: 5px 8px;
  font: inherit; font-size: var(--aw-xs); font-weight: 500;
  color: var(--aw-secondary); background: var(--aw-tab-pill-bg); cursor: pointer;
  transition: background 120ms ease, color 120ms ease, box-shadow 140ms ease;
}
.vp-subtab:hover { color: var(--aw-ink); background: var(--aw-tab-pill-hover); }
.vp-subtab[data-active="1"] {
  background: var(--aw-surface); color: var(--aw-ink); font-weight: 650;
  box-shadow: 0 1px 3px rgba(11, 17, 32, 0.12), 0 0 0 0.5px var(--aw-line);
}
.vp-body {
  flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; overflow-anchor: none;
  padding: 12px 16px 22px; overscroll-behavior: contain;
  scrollbar-width: thin; scrollbar-color: var(--aw-control-line) transparent;
}
.vp-body::-webkit-scrollbar { width: 5px; }
.vp-body::-webkit-scrollbar-thumb { background: var(--aw-control-line); border-radius: 999px; }

/* Deep Focal Header Plate (Crimson-Obsidian when suspicious claims exist, Cobalt-Obsidian otherwise) */
.vp-top {
  position: relative; overflow: hidden; border-radius: 14px; padding: 16px; margin-bottom: 12px;
  color: #ffffff;
  background:
    radial-gradient(90% 80% at 100% 0%, rgba(59, 130, 246, 0.34) 0%, transparent 62%),
    radial-gradient(60% 60% at 0% 100%, rgba(14, 165, 233, 0.18) 0%, transparent 58%),
    linear-gradient(155deg, #0b1120 0%, #111c3a 58%, #162958 100%);
  box-shadow: 0 10px 26px rgba(15, 23, 42, 0.16), 0 2px 6px rgba(15, 23, 42, 0.08), inset 0 1px 0 rgba(255, 255, 255, 0.16);
}
.vp-top[data-has-alert="1"] {
  background:
    radial-gradient(85% 75% at 100% 0%, rgba(220, 38, 38, 0.32) 0%, transparent 62%),
    radial-gradient(60% 55% at 0% 100%, rgba(245, 158, 11, 0.16) 0%, transparent 56%),
    linear-gradient(155deg, #121217 0%, #26121a 58%, #421420 100%);
}
.vp-title { font-size: var(--aw-xs); font-weight: 650; line-height: 1.3; margin: 0; color: rgba(203, 213, 225, 0.88); }
.vp-conclusion { margin-top: 6px; font-size: var(--aw-heading); font-weight: 650; line-height: 1.44; color: #ffffff; letter-spacing: -0.015em; }
.vp-hint {
  background: rgba(255, 255, 255, 0.10); border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 8px; padding: 8px 10px; margin-top: 10px; font-size: var(--aw-xs); line-height: 1.5; color: #f1f5f9;
}
.vp-body > .vp-hint {
  background: var(--aw-surface); border: 1px solid var(--aw-line); color: var(--aw-secondary);
  box-shadow: var(--aw-slot-shadow); margin-top: 0; margin-bottom: 12px;
}
.vp-subhint { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 10px; }
.vp-subhint-dismiss { background: transparent; border: 0; color: #93c5fd; font: inherit; font-size: var(--aw-xs); padding: 2px 4px; min-height: 28px; cursor: pointer; text-decoration: underline; }
.vp-controls { margin-top: 12px; }
.vp-btns { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.vp-btn {
  min-height: 34px; font-family: inherit; font-size: var(--aw-xs); font-weight: 600;
  border: 1px solid rgba(255, 255, 255, 0.24); background: rgba(255, 255, 255, 0.08); color: #f1f5f9;
  border-radius: 8px; padding: 5px 12px; cursor: pointer; max-width: 100%;
  transition: background 120ms ease, border-color 120ms ease, transform 90ms ease;
}
.vp-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.18); color: #ffffff; }
.vp-btn:active:not(:disabled) { transform: scale(0.97); }
.vp-btn:disabled { opacity: .55; cursor: default; }
.vp-btn:focus-visible, .vp-expand-btn:focus-visible, .vp-other-claim:focus-visible, .vp-subhint-dismiss:focus-visible, .vp summary:focus-visible, .vp a:focus-visible { outline: 2px solid var(--aw-accent); outline-offset: 2px; }
.vp-btn[data-primary="1"], .vp-btn.vp-suggest-accept { color: #fff; background: var(--aw-accent-btn); border-color: var(--aw-accent-btn); box-shadow: 0 2px 8px rgba(37, 99, 235, 0.30); }
.vp-btn[data-primary="1"]:hover:not(:disabled), .vp-btn.vp-suggest-accept:hover:not(:disabled) { color: #fff; background: var(--aw-accent-btn-hover); border-color: var(--aw-accent-btn-hover); }
.vp-suggest { background: rgba(37, 99, 235, 0.20); border-color: rgba(147, 197, 253, 0.35); }
.vp-suggest-text { line-height: 1.5; }
.vp-suggest .vp-btns { margin-top: 8px; }

/* Sculpted Evidence Modules */
.vp-results { display: flex; flex-direction: column; gap: 10px; margin-bottom: 12px; }
.vp-claim {
  background: var(--aw-surface); border-radius: 13px; overflow: hidden;
  border: 1px solid var(--aw-card-border); box-shadow: var(--aw-slot-shadow);
}
.vp-claim-head {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px;
  padding: 8px 13px; border-bottom: 1px solid var(--aw-line);
  background: var(--aw-claim-head-danger);
}
.vp-claim[data-assessment="conflicting"] .vp-claim-head {
  background: var(--aw-claim-head-warn);
}
.vp-num { font-size: var(--aw-xs); font-weight: 700; color: var(--aw-muted); font-variant-numeric: tabular-nums; }
.vp-badge { flex: 0 0 auto; font-size: var(--aw-xs); font-weight: 700; border-radius: 6px; padding: 2px 8px; color: var(--aw-secondary); background: var(--aw-well); }
.vp-claim[data-assessment="strong_contradict"] .vp-badge, .vp-other-row[data-assessment="strong_contradict"] .vp-badge { color: var(--aw-badge-danger-ink); background: var(--aw-badge-danger-bg); }
.vp-claim[data-assessment="weak_contradict"] .vp-badge, .vp-other-row[data-assessment="weak_contradict"] .vp-badge { color: var(--aw-badge-danger-ink); background: var(--aw-badge-danger-soft-bg); }
.vp-claim[data-assessment="conflicting"] .vp-badge, .vp-other-row[data-assessment="conflicting"] .vp-badge { color: var(--aw-badge-warn-ink); background: var(--aw-badge-warn-bg); }
.vp-other-row[data-assessment="strong_support"] .vp-badge { color: var(--aw-badge-ok-ink); background: var(--aw-badge-ok-bg); }
.vp-other-row[data-assessment="weak_support"] .vp-badge { color: var(--aw-badge-ok-ink); background: var(--aw-badge-ok-soft-bg); }
.vp-time { margin-left: auto; color: var(--aw-secondary); background: var(--aw-well); padding: 2px 8px; border-radius: 999px; font-variant-numeric: tabular-nums; font-size: var(--aw-xs); font-weight: 600; }
.vp-diff-tag { flex: 0 0 auto; font-size: var(--aw-xs); font-weight: 600; border-radius: 6px; padding: 2px 7px; color: var(--aw-secondary); background: var(--aw-well); border: 1px solid var(--aw-line); }
.vp-claim-text { padding: 11px 13px 0; font-size: var(--aw-text); line-height: 1.58; font-weight: 650; color: var(--aw-ink); overflow-wrap: anywhere; }
.vp-mark-claim {
  background: var(--aw-mark-claim-bg, #fee2e2); color: var(--aw-mark-claim-ink, #991b1b);
  padding: 0 4px; border-radius: 4px; font-weight: 700;
  text-decoration: underline; text-decoration-style: solid; text-decoration-color: var(--aw-mark-claim-line, #ef4444); text-underline-offset: 3px;
}
.vp-mark-source {
  background: var(--aw-mark-source-bg, #dcfce7); color: var(--aw-mark-source-ink, #166534);
  padding: 0 4px; border-radius: 4px; font-weight: 650;
  text-decoration: underline; text-decoration-style: dotted; text-decoration-color: var(--aw-mark-source-line, #22c55e); text-underline-offset: 3px;
}
.vp-diff-box {
  margin: 9px 13px 0; padding: 9px 11px; border-radius: 10px;
  background: var(--aw-diff-bg, var(--aw-well)); border: 1px solid var(--aw-diff-border, var(--aw-card-border));
  box-shadow: var(--aw-well-shadow); display: flex; flex-direction: column; gap: 6px;
}
.vp-diff-pair {
  display: flex; flex-wrap: wrap; align-items: baseline; gap: 5px 7px;
  font-size: var(--aw-small); line-height: 1.5; color: var(--aw-ink); overflow-wrap: anywhere;
}
.vp-diff-side { display: inline-flex; align-items: baseline; gap: 4px; max-width: 100%; }
.vp-diff-k { font-size: var(--aw-xs); font-weight: 600; color: var(--aw-muted); flex-shrink: 0; }
.vp-diff-arrow { font-size: var(--aw-xs); font-weight: 700; color: var(--aw-muted); flex-shrink: 0; }
.vp-diff-summary { font-size: var(--aw-small); line-height: 1.52; color: var(--aw-ink); overflow-wrap: anywhere; }
.vp-diff-conflict { display: flex; flex-direction: column; gap: 5px; font-size: var(--aw-small); line-height: 1.48; }
.vp-diff-conflict-row { display: flex; align-items: baseline; gap: 6px; color: var(--aw-ink); overflow-wrap: anywhere; }
.vp-diff-pill { flex-shrink: 0; font-size: var(--aw-xs); font-weight: 700; padding: 1px 6px; border-radius: 5px; }
.vp-diff-pill[data-stance="contradict"] { color: var(--aw-badge-danger-ink); background: var(--aw-badge-danger-bg); }
.vp-diff-pill[data-stance="support"] { color: var(--aw-badge-ok-ink); background: var(--aw-badge-ok-bg); }
.vp-diff-box .vp-quote-source { margin-top: 2px; padding-top: 6px; }
.vp-evidence-fold { margin: 8px 13px 0; border-top: 1px dashed var(--aw-line); }
.vp-evidence-fold > summary {
  min-height: 34px; padding: 6px 0; background: transparent;
  font-size: var(--aw-xs); font-weight: 600; color: var(--aw-secondary);
}
.vp-evidence-fold > summary:hover { background: transparent; color: var(--aw-ink); }
.vp-evidence-fold > summary::after { width: 20px; height: 20px; font-size: var(--aw-xs); }
.vp-evidence-fold .vp-quotes { padding: 4px 0 8px; }
.vp-claim > .vp-fb-bar { margin: 8px 13px 10px; }
.vp-claim > .vp-fb-form { margin: 0 13px 10px; }
.vp-claim > .vp-btn { margin: 8px 13px 0; }
.vp-quotes { padding: 10px 13px 13px; display: flex; flex-direction: column; gap: 8px; }
.vp-quote-block { min-width: 0; }
.vp-stance-label { font-size: var(--aw-xs); font-weight: 700; margin-bottom: 4px; color: var(--aw-secondary); }
.vp-stance-label[data-stance="contradict"] { color: var(--aw-badge-danger-ink); }
.vp-stance-label[data-stance="support"] { color: var(--aw-badge-ok-ink); }
.vp-quote-box {
  background: var(--aw-well); border: 1px solid var(--aw-card-border);
  border-radius: 10px; padding: 10px 12px; box-shadow: var(--aw-well-shadow);
}
.vp-quote-body { font-size: var(--aw-small); font-weight: 400; line-height: 1.58; color: var(--aw-ink); overflow-wrap: anywhere; }
.vp-quote-body[data-clamped="1"] { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }
.vp-expand-btn { margin-top: 4px; background: transparent; border: 0; padding: 2px 0; min-height: 28px; font: inherit; font-size: var(--aw-xs); font-weight: 600; color: var(--aw-accent); cursor: pointer; }
.vp-expand-btn:hover { text-decoration: underline; }
.vp-quote-source { margin-top: 8px; padding-top: 7px; border-top: 1px solid var(--aw-line); font-size: var(--aw-xs); color: var(--aw-secondary); line-height: 1.45; overflow-wrap: anywhere; }
.vp-quote-source a, .vp-other-note a, .vp-related-item a { color: var(--aw-accent); text-decoration: none; font-weight: 600; overflow-wrap: anywhere; }
.vp-quote-source a:hover, .vp-other-note a:hover, .vp-related-item a:hover { text-decoration: underline; }
.vp-quote-source a::after, .vp-other-note a::after, .vp-related-item a::after { content: " ↗"; }
.vp-fallback-reason { padding: 8px 13px 12px; font-size: var(--aw-small); line-height: 1.55; color: var(--aw-secondary); }

/* Sculpted Accordions */
.vp-details {
  background: var(--aw-surface); border-radius: 12px; margin-bottom: 8px;
  border: 1px solid var(--aw-card-border); box-shadow: var(--aw-slot-shadow); overflow: hidden;
}
.vp summary {
  min-height: 44px; padding: 10px 12px; cursor: pointer; color: var(--aw-ink);
  font-size: var(--aw-small); font-weight: 600; list-style: none;
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  transition: background 120ms ease;
}
.vp summary:hover { background: var(--aw-hover); }
.vp summary::-webkit-details-marker { display: none; }
.vp summary::after {
  content: "+"; width: 24px; height: 24px; border-radius: 999px; background: var(--aw-well); color: var(--aw-secondary);
  display: inline-flex; align-items: center; justify-content: center; font-size: var(--aw-small); font-weight: 600; flex-shrink: 0;
  transition: background 140ms ease, color 140ms ease, transform 200ms var(--aw-spring);
}
.vp details[open] > summary::after { background: var(--aw-accent-btn); color: #ffffff; transform: rotate(45deg); }
.vp-other-list { padding: 8px 12px 12px; border-top: 1px solid var(--aw-line); display: flex; flex-direction: column; gap: 8px; background: var(--aw-surface-subtle); }
.vp-other-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; padding: 6px 0; border-bottom: 1px solid var(--aw-line); font-size: var(--aw-small); line-height: 1.5; }
.vp-other-row:last-child { border-bottom: 0; }
.vp-other-claim { background: transparent; border: 0; padding: 0; text-align: left; font: inherit; font-size: var(--aw-small); color: var(--aw-ink); cursor: pointer; overflow-wrap: anywhere; max-width: 100%; }
.vp-other-claim-static { color: var(--aw-ink); overflow-wrap: anywhere; }
.vp-parts { flex-basis: 100%; min-width: 0; color: var(--aw-secondary); font-size: var(--aw-small); line-height: 1.55; overflow-wrap: anywhere; }
.vp-claim .vp-parts { padding: 6px 13px; }
.vp-claim .vp-btn {
  color: var(--aw-accent); background: var(--aw-well); border: 1px solid var(--aw-control-line);
}
.vp-claim .vp-btn:hover:not(:disabled) {
  color: var(--aw-accent); background: var(--aw-hover);
}
.vp-parts a { color: var(--aw-accent); }
.vp-other-note { color: var(--aw-secondary); margin-left: auto; overflow-wrap: anywhere; font-size: var(--aw-xs); }
.vp-homophone { flex-basis: 100%; min-width: 0; padding: 4px 13px 0; font-size: var(--aw-xs); line-height: 1.5; color: var(--aw-secondary); overflow-wrap: anywhere; }
.vp-other-row .vp-homophone { padding: 0; }
.vp-related { flex-basis: 100%; min-width: 0; margin-top: 2px; }
.vp-related > summary { min-height: 28px; padding: 2px 0; background: transparent; font-size: var(--aw-xs); font-weight: 600; color: var(--aw-secondary); }
.vp-related > summary:hover { background: transparent; text-decoration: underline; }
.vp-related-list { display: flex; flex-direction: column; gap: 4px; padding: 2px 0 2px 12px; border-left: 2px solid var(--aw-line); }
.vp-related-item { font-size: var(--aw-xs); line-height: 1.5; color: var(--aw-secondary); overflow-wrap: anywhere; }
.vp-other-row .vp-fb-bar, .vp-other-row .vp-fb-form { flex-basis: 100%; }
.vp-scope-body { padding: 10px 12px 12px; border-top: 1px solid var(--aw-line); display: flex; flex-direction: column; gap: 5px; font-size: var(--aw-xs); line-height: 1.58; color: var(--aw-secondary); background: var(--aw-surface-subtle); }
.vp-fb-bar { margin-top: 10px; padding-top: 8px; border-top: 1px dashed var(--aw-line); display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.vp-fb-trigger { border: 1px solid var(--aw-control-line); background: var(--aw-well); color: var(--aw-secondary); border-radius: 7px; padding: 4px 10px; font: inherit; font-size: var(--aw-xs); cursor: pointer; transition: background 120ms ease, color 120ms ease; }
.vp-fb-trigger:hover { background: var(--aw-hover); color: var(--aw-ink); }
.vp-fb-status { font-size: var(--aw-xs); color: var(--aw-secondary); line-height: 1.45; }
.vp-fb-status[data-tone="ok"] { color: var(--aw-ok, var(--aw-ink)); }
.vp-fb-status[data-tone="err"] { color: var(--aw-danger, var(--aw-ink)); }
.vp-fb-form { margin-top: 8px; padding: 10px; border-radius: 9px; background: var(--aw-well); border: 1px solid var(--aw-line); display: flex; flex-direction: column; gap: 8px; }
.vp-fb-preview { font-size: var(--aw-xs); color: var(--aw-secondary); line-height: 1.5; margin: 0; }
.vp-fb-check { display: flex; align-items: flex-start; gap: 6px; font-size: var(--aw-xs); color: var(--aw-ink); line-height: 1.45; cursor: pointer; }
.vp-fb-check input { margin-top: 2px; flex-shrink: 0; }
.vp-fb-input { width: 100%; box-sizing: border-box; border: 1px solid var(--aw-control-line); border-radius: 7px; padding: 6px 8px; background: var(--aw-surface); color: var(--aw-ink); font: inherit; font-size: var(--aw-xs); line-height: 1.45; resize: vertical; min-height: 52px; }
.vp-fb-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.vp-fb-submit { border: 0; border-radius: 7px; padding: 5px 12px; background: var(--aw-accent-btn); color: #ffffff; font: inherit; font-size: var(--aw-xs); font-weight: 600; cursor: pointer; }
.vp-fb-submit:disabled { opacity: 0.6; cursor: not-allowed; }
.vp-fb-cancel { border: 1px solid var(--aw-control-line); border-radius: 7px; padding: 5px 10px; background: var(--aw-surface); color: var(--aw-secondary); font: inherit; font-size: var(--aw-xs); cursor: pointer; }
.vp-unavailable { margin: 12px 16px; color: var(--aw-secondary); font-size: var(--aw-small); }
@media (max-height: 500px) { .vp-body { padding-top: 8px; } }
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
  function flatText(value) {
    return typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  }
  function clearNode(node) {
    if (typeof node.replaceChildren === "function") node.replaceChildren();
    else node.textContent = "";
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
    return /^\/video\//.test(location.pathname);
  }
  function bvidOf(url) {
    const m = String(url || "").match(/\/video\/(BV[0-9A-Za-z]{10})/i);
    return m ? "BV" + m[1].slice(2).toUpperCase() : null;
  }
  const SEARCH_UNAVAILABLE_TEXT = "未配置检索服务";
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
  const feedbackStates = new Map();

  function feedbackStateOf(claimText) {
    let st = feedbackStates.get(claimText);
    if (!st) {
      st = {
        open: false,
        note: "",
        upload: v?.data?.feedback_upload_available === true,
        uploadTouched: false,
        submitting: false,
        result: null,
        error: "",
      };
      feedbackStates.set(claimText, st);
    } else if (!st.uploadTouched) {
      st.upload = v?.data?.feedback_upload_available === true;
    }
    return st;
  }

  async function submitWrongFeedback(item, st) {
    const claimText = item?.claim?.text || "";
    if (!claimText || st.submitting) return;
    st.submitting = true;
    st.error = "";
    renderCard();
    const canUpload = v?.data?.feedback_upload_available === true;
    const wantUpload = canUpload && st.upload === true;
    const res = await send({
      type: "verifyFeedback",
      url: v?.url || location.href,
      claim_text: claimText,
      kind: "wrong",
      upload: wantUpload,
      note: st.note || "",
    });
    st.submitting = false;
    if (!res || !res.ok || res.data?.ok !== true) {
      st.error = res?.error?.message || res?.data?.error?.message || "提交失败，请检查本地服务连接后重试。";
      renderCard();
      return;
    }
    item.user_disputed = true;
    st.open = false;
    if (wantUpload && res.data?.uploaded === true) {
      st.result = { tone: "ok", text: "已标记存疑（不再自动提醒），脱敏反馈已同步给项目组。" };
    } else if (wantUpload) {
      st.result = {
        tone: "info",
        text: "已在本机标记存疑（不再自动提醒）；" + (res.data?.upload_message || "远程提交未成功。"),
      };
    } else {
      st.result = { tone: "ok", text: "已在本机标记存疑，后续不再自动提醒这条。" };
    }
    renderCard();
  }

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

  // ---- 视图骨架：顶层初始化只用最小 DOM 原语，保证最小桩下不报错 ----
  const wrap = h("div", "vp");
  const card = h("div", "vp-card");
  const unavailable = h("p", "vp-unavailable aw-sec");
  unavailable.setAttribute("role", "status");
  card.hidden = true;
  unavailable.textContent = "打开 B 站视频后，可在这里核对视频中的具体说法。";
  wrap.append(unavailable, card);
  pane.appendChild(wrap);

  let activeVerifySub = "facts";
  const subnav = h("nav", "vp-subnav");
  subnav.setAttribute("aria-label", "内容核验视图");
  subnav.hidden = true;
  const subFactsBtn = h("button", "vp-subtab", "事实核验");
  subFactsBtn.type = "button";
  subFactsBtn.dataset.active = "1";
  const subPerspBtn = h("button", "vp-subtab", "事件与视角");
  subPerspBtn.type = "button";
  subPerspBtn.dataset.active = "0";
  subnav.append(subFactsBtn, subPerspBtn);
  const syncSubnav = () => {
    subFactsBtn.dataset.active = activeVerifySub === "facts" ? "1" : "0";
    subPerspBtn.dataset.active = activeVerifySub === "perspectives" ? "1" : "0";
  };
  const showVerifyFacts = (claimText = null) => {
    activeVerifySub = "facts";
    syncSubnav();
    if (v && typeof claimText === "string" && claimText.trim()) {
      v.highlight = claimText.trim();
    }
    drawer.openVerify();
    renderCard();
  };
  drawer.showVerifyFacts = showVerifyFacts;
  subFactsBtn.addEventListener("click", () => { activeVerifySub = "facts"; syncSubnav(); renderCard(); });
  function showPerspectives() {
    activeVerifySub = "perspectives";
    syncSubnav();
    renderCard();
  }
  subPerspBtn.addEventListener("click", showPerspectives);

  const body = h("div", "vp-body");
  const factsStatus = h("p", "vp-hint");
  factsStatus.setAttribute("role", "status");

  const facts = h("div");
  facts.dataset.role = "verify-facts";

  const top = h("div", "vp-top");
  top.appendChild(h("h2", "vp-title", "事实核验"));
  const conclusion = h("div", "vp-conclusion");
  conclusion.dataset.role = "verify-conclusion";
  const statusHint = h("div", "vp-hint");
  statusHint.dataset.role = "verify-status";
  statusHint.setAttribute("role", "status");
  statusHint.hidden = true;
  let careSpeakText = "";
  const careSpeakBtn = h("button", "aw-speak-btn", "朗读");
  careSpeakBtn.type = "button";
  careSpeakBtn.dataset.role = "care-speak-verify";
  careSpeakBtn.dataset.speaking = "0";
  careSpeakBtn.hidden = true;
  careSpeakBtn.addEventListener("click", () => {
    if (typeof globalThis.__aiWatcherSpeak === "function") {
      globalThis.__aiWatcherSpeak(careSpeakText, careSpeakBtn);
    }
  });

  const controls = h("div", "vp-controls");
  const actions = h("div", "vp-btns");
  const primary = h("button", "vp-btn");
  primary.type = "button";
  primary.dataset.primary = "1";
  primary.addEventListener("click", () => {
    const mode = primary.dataset.action === "retry" ? { retryFailed: true } : {};
    void startVerify("manual", mode);
  });
  const retryBtn = h("button", "vp-btn", "重试");
  retryBtn.type = "button";
  retryBtn.dataset.role = "verify-retry";
  retryBtn.hidden = true;
  retryBtn.addEventListener("click", () => {
    if (retryBtn.dataset.action === "cancel") {
      void cancelVerify();
      return;
    }
    void startVerify("manual", { retryFailed: true });
  });
  actions.append(primary, retryBtn);
  controls.appendChild(actions);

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
      renderedSuspicious.clear();
      renderedOthers.clear();
      v.nextPeekAt = Date.now();
    }
    renderCard();
  });
  suggestDismiss.addEventListener("click", async () => {
    currentSuggestion = null;
    await setLocal(STORE_ADAPTIVE_COOLDOWN, Date.now() + ADAPTIVE_COOLDOWN_MS);
    renderCard();
  });

  const subHint = h("div", "vp-hint vp-subhint");
  subHint.hidden = true;
  const subHintText = h("span");
  subHint.appendChild(subHintText);
  const dismiss = h("button", "vp-subhint-dismiss", "不再提示");
  dismiss.type = "button";
  dismiss.addEventListener("click", async () => {
    await setLocal(STORE_SUBHINT, true);
    subtitleHintOff = true;
    renderCard();
  });
  subHint.appendChild(dismiss);

  const asrHint = h("div", "vp-hint");
  asrHint.dataset.role = "asr-status-hint";
  asrHint.hidden = true;

  top.append(conclusion, statusHint, careSpeakBtn, controls, suggestHint, subHint, asrHint);

  const suspiciousList = h("div", "vp-results");
  suspiciousList.dataset.role = "suspicious-list";
  suspiciousList.hidden = true;

  const otherFold = h("details", "vp-details vp-other-fold");
  otherFold.dataset.key = "other";
  otherFold.dataset.role = "other-fold";
  otherFold.hidden = true;
  const otherSummary = h("summary");
  otherSummary.dataset.role = "summary-other";
  const otherList = h("div", "vp-other-list");
  otherFold.append(otherSummary, otherList);
  otherFold.addEventListener("toggle", () => {
    if (otherFold.open && otherFold.dataset.syncing !== "1") void recordAdaptiveSignal("expand_sources");
  });

  const scopeFold = h("details", "vp-details vp-scope-fold");
  scopeFold.dataset.key = "scope-info";
  scopeFold.dataset.role = "scope-fold";
  scopeFold.hidden = true;
  const scopeSummary = h("summary", null, "核验范围");
  const scopeBody = h("div", "vp-scope-body");
  scopeFold.append(scopeSummary, scopeBody);

  facts.append(top, suspiciousList, otherFold, scopeFold);
  const perspectives = h("div");
  perspectives.dataset.role = "perspectives-slot";
  body.append(factsStatus, facts, perspectives);
  card.append(subnav, body);

  let subtitleHintOff = false;
  let asrStatus = null;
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
        renderedSuspicious.clear();
        renderedOthers.clear();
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

  const renderedSuspicious = new Map();
  const renderedOthers = new Map();
  const expandedQuotes = new Set();
  const expandedEvidence = new Set();
  const expandedOtherClaims = new Set();
  const expandedRelated = new Set();
  let renderedVideo = null;
  let scopeFp = "";

  let v = null;
  function fresh(key) {
    return {
      key, url: location.href, phase: "probe", // probe | pending | idle | running | done | none | timeout | manual | hidden
      peekTries: 0, pendingTries: 0, pendingExhausted: false, searchUnavailable: false, nextPeekAt: Date.now() + 2000, startedAt: 0,
      giveUpMs: RUN_GIVE_UP_MS, data: null, sending: false, autoChecked: false, autoOpenedAt: 0, nextAutoAt: 0, autoRuns: 0,
      endAutoTriggered: false,
    };
  }

  function assessmentOf(item) {
    return item?.needs_reverification !== true && item?.assessment_version === ASSESSMENT_VERSION &&
      ASSESSMENTS.includes(item.assessment) && typeof item.assessment_label === "string" ? item.assessment : null;
  }

  function isPopupEligible(hit, policy, mutedKinds = null) {
    if (!hit || hit.user_disputed === true || hit.gate_override === true || hit.needs_reverification === true) return false;
    if (policy.mode === "standard" && standardPopupSuppressedBy(hit)) return false;
    if (mutedKinds && hit.claim?.kind && mutedKinds.has(hit.claim.kind)) return false;
    if (!Array.isArray(policy.auto_open_assessments) || !policy.auto_open_assessments.length) return false;
    const assessment = assessmentOf(hit)
      || (hit?.assessment_version === ASSESSMENT_VERSION && ASSESSMENTS.includes(hit.assessment) ? hit.assessment : null);
    if (assessment) {
      if (!policy.auto_open_assessments.includes(assessment)) return false;
      if (assessment === "strong_contradict" && Number.isFinite(policy.min_contradict_for_popup)) {
        const cObj = hit.assessment_counts?.contradict;
        const cVotes = cObj ? (cObj.tier1 ?? 0) + (cObj.tier2 ?? 0) : (Number.isFinite(hit.counts?.C) ? hit.counts.C : null);
        if (cVotes !== null) {
          if (cVotes < policy.min_contradict_for_popup) return false;
        } else if (policy.min_contradict_for_popup >= 2 && hit.auto_open_eligible !== true) {
          return false;
        }
      }
      return true;
    }
    return LEGACY_ALERTS.includes(hit.verdict);
  }

  // 标准模式下，同音纠错通道或任一侧仅由条件百科成票的结果不主动弹窗。
  function standardPopupSuppressedBy(hit) {
    if (hit?.standard_popup_suppressed === true || hit?.homophone_correction != null) return true;
    if (Array.isArray(hit?.query_corrections) && hit.query_corrections.some((entry) => entry?.kind === "homophone")) return true;
    const counts = hit?.assessment_counts;
    if (!counts) return false;
    const conditional = { support: 0, contradict: 0 };
    const answerBank = { support: 0, contradict: 0 };
    for (const source of Array.isArray(hit.assessment_sources) ? hit.assessment_sources : []) {
      if (source?.fact_vote !== true) continue;
      if (source.fact_source?.conditional_encyclopedia === true && (source.stance === "support" || source.stance === "contradict")) conditional[source.stance] += 1;
      if (source.fact_source?.answer_bank === true && (source.stance === "support" || source.stance === "contradict")) answerBank[source.stance] += 1;
    }
    return ["support", "contradict"].some((side) => {
      const total = (counts[side]?.tier1 ?? 0) + (counts[side]?.tier2 ?? 0);
      return total > 0 && (conditional[side] === total || answerBank[side] === total);
    });
  }

  function popupVerification(mutedKinds = null) {
    const d = v?.data;
    if (!d || d.popup == null) return null;
    const list = Array.isArray(d.verifications) ? d.verifications : [];
    const policy = activePolicy(d);
    const primaryHit = list[d.popup];
    if (primaryHit && isPopupEligible(primaryHit, policy, mutedKinds)) {
      return primaryHit;
    }
    // 兜底：仅当服务端选中的首选断言被本地静音缓存挡掉时，顺延查找同视频内下一条符合条件的未静音断言。
    const mutedOut = Boolean(primaryHit && mutedKinds && primaryHit.claim?.kind && mutedKinds.has(primaryHit.claim.kind));
    if (!mutedOut) return null;
    let best = null;
    let bestRank = Infinity;
    for (const item of list) {
      if (!isPopupEligible(item, policy, mutedKinds)) continue;
      const a = assessmentOf(item)
        || (item?.assessment_version === ASSESSMENT_VERSION && ASSESSMENTS.includes(item.assessment) ? item.assessment : null);
      const rank = a && Object.hasOwn(SUSPICIOUS_ORDER, a) ? SUSPICIOUS_ORDER[a] : 9;
      if (rank < bestRank) {
        best = item;
        bestRank = rank;
      }
    }
    return best;
  }

  function renderSuggestBar() {
    if (!currentSuggestion) {
      suggestHint.hidden = true;
      return;
    }
    suggestHint.hidden = false;
    if (currentSuggestion.target === "guardian") {
      suggestText.textContent = "近期多次主动核验或查看来源，是否切换为「强护航」模式（更早提醒）？";
      suggestAccept.textContent = "切换为强护航";
    } else {
      suggestText.textContent = "最近多次快速收起或静音核验提醒，是否切换为「轻度」模式（仅悬浮球计数、不自动弹出）？";
      suggestAccept.textContent = "切换为轻度";
    }
  }

  function fallbackSummaryReason(item) {
    if (item?.guardian_summary && typeof item.guardian_summary.reason === "string" && item.guardian_summary.reason) {
      return item.guardian_summary.reason;
    }
    const legacyMap = { contradicted: "strong_contradict", partially_off: "conflicting", consistent: "strong_support" };
    const key = (typeof item?.assessment === "string" && Object.hasOwn(SUSPICIOUS_ORDER, item.assessment)) ||
      item?.assessment === "strong_support" || item?.assessment === "weak_support"
      ? item.assessment
      : (legacyMap[item?.verdict] || "undetermined");
    if (key === "strong_contradict") {
      const diffs = new Set(Array.isArray(item?.diffs) ? item.diffs : []);
      if (!diffs.size) {
        const list = Array.isArray(item?.assessment_sources) ? item.assessment_sources : (Array.isArray(item?.sources) ? item.sources : []);
        for (const s of list) {
          if (s?.stance === "contradict" && s?.fact_vote !== false && typeof s?.diff === "string") diffs.add(s.diff);
        }
      }
      if (diffs.has("number")) return FALLBACK_REASON.strong_contradict_number;
      if (diffs.has("time")) return FALLBACK_REASON.strong_contradict_time;
      if (diffs.has("scope")) return FALLBACK_REASON.strong_contradict_scope;
      return FALLBACK_REASON.strong_contradict_other;
    }
    if (key === "weak_contradict") return FALLBACK_REASON.weak_contradict;
    if (key === "conflicting") return FALLBACK_REASON.conflicting;
    if (key === "strong_support") return FALLBACK_REASON.strong_support;
    if (key === "weak_support") return FALLBACK_REASON.weak_support;
    return TRANSIENT_REASONS.has(item?.assessment_reason || item?.reason) ? FALLBACK_REASON.undetermined_search : FALLBACK_REASON.undetermined_other;
  }

  function pickCoreGuardianSources(sources, assessment) {
    const list = Array.isArray(sources) ? sources : [];
    const effective = list.filter((s) => {
      if (!s || (s.stance !== "contradict" && s.stance !== "support")) return false;
      if (s.fact_vote === false) return false;
      const tier = s.fact_source?.tier;
      return tier === 1 || tier === 2 || tier == null;
    }).sort((a, b) => (a.fact_source?.tier ?? a.tier ?? 3) - (b.fact_source?.tier ?? b.tier ?? 3));
    if (assessment === "conflicting") {
      const con = effective.find((s) => s.stance === "contradict");
      const sup = effective.find((s) => s.stance === "support");
      return [con, sup].filter(Boolean);
    }
    if (assessment === "strong_contradict" || assessment === "weak_contradict") {
      return effective.filter((s) => s.stance === "contradict").slice(0, 2);
    }
    if (assessment === "strong_support" || assessment === "weak_support") {
      return effective.filter((s) => s.stance === "support").slice(0, 2);
    }
    return [];
  }

  function formatVideoTime(t) {
    if (!Number.isFinite(t)) return null;
    const total = Math.max(0, Math.floor(t));
    return "视频 " + Math.floor(total / 60) + ":" + String(total % 60).padStart(2, "0");
  }

  function renderSourceLinkLine(source) {
    const row = h("div", "vp-quote-source");
    const publisher = flatText(source.fact_source?.publisher || source.site || "");
    if (publisher) row.appendChild(document.createTextNode(publisher + "｜"));
    const original = link(source.url, source.title || publisher || source.url);
    if (original) {
      original.dataset.role = "source-" + source.url;
      original.addEventListener("click", () => { void recordAdaptiveSignal("click_source_link"); });
      row.appendChild(original);
    } else if (source.title) {
      row.appendChild(document.createTextNode(trunc(source.title, 26)));
    }
    return row.childNodes.length ? row : null;
  }

  // 可疑项与其他卡片共用「判错了」反馈入口，复用同一份提交与结果状态。
  function appendFeedback(node, item, claimText) {
    const fbWrap = h("div", "vp-fb-bar");
    const st = feedbackStateOf(claimText);
    const uploadAvailable = v?.data?.feedback_upload_available === true;
    if (item.user_disputed === true || st.result) {
      const msg = st.result?.text || "已标记存疑 · 后续不再自动提醒这条";
      const statusEl = h("span", "vp-fb-status", msg);
      statusEl.dataset.role = "feedback-status";
      statusEl.dataset.tone = st.result?.tone || "ok";
      fbWrap.appendChild(statusEl);
    } else {
      const trigger = h("button", "vp-fb-trigger", st.open ? "收起反馈" : "判错了");
      trigger.type = "button";
      trigger.dataset.role = "feedback-open";
      trigger.setAttribute("aria-expanded", String(st.open));
      trigger.addEventListener("click", () => {
        st.open = !st.open;
        st.error = "";
        renderCard();
      });
      fbWrap.appendChild(trigger);
    }
    node.appendChild(fbWrap);

    if (st.open && item.user_disputed !== true) {
      const form = h("div", "vp-fb-form");
      form.dataset.role = "feedback-form";
      const bvMatch = String(v?.url || location.href).match(/BV[0-9A-Za-z]{10}/i);
      const bvidPreview = bvMatch ? "BV" + bvMatch[0].slice(2) : "当前视频";
      form.appendChild(h(
        "p",
        "vp-fb-preview",
        "提交后将把本条标为存疑且不再自动弹窗。" +
          (uploadAvailable
            ? "如勾选上报，仅发送脱敏字段：" + bvidPreview + "、该句断言、原结论「" + (item.assessment_label || "—") + "」及你的说明，不含浏览记录。"
            : "当前未登录远程账号，仅在本机保存。"),
      ));
      const noteInput = document.createElement("textarea");
      noteInput.className = "vp-fb-input";
      noteInput.maxLength = 300;
      noteInput.placeholder = "选填：说明哪里判错了（最多 300 字）";
      noteInput.value = st.note || "";
      noteInput.dataset.role = "feedback-note";
      noteInput.addEventListener("input", () => { st.note = noteInput.value; });
      form.appendChild(noteInput);

      if (uploadAvailable) {
        const checkLabel = h("label", "vp-fb-check");
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = st.upload === true;
        checkbox.dataset.role = "feedback-upload";
        checkbox.addEventListener("change", () => {
          st.upload = checkbox.checked;
          st.uploadTouched = true;
        });
        checkLabel.append(checkbox, document.createTextNode("同时将以上脱敏信息上报给项目组，用于排查误报"));
        form.appendChild(checkLabel);
      }

      if (st.error) {
        const errEl = h("div", "vp-fb-status", st.error);
        errEl.dataset.tone = "err";
        form.appendChild(errEl);
      }

      const btnRow = h("div", "vp-fb-actions");
      const submitBtn = h("button", "vp-fb-submit", st.submitting ? "正在提交…" : "确认提交");
      submitBtn.type = "button";
      submitBtn.disabled = Boolean(st.submitting);
      submitBtn.dataset.role = "feedback-submit";
      submitBtn.addEventListener("click", () => { void submitWrongFeedback(item, st); });
      const cancelBtn = h("button", "vp-fb-cancel", "取消");
      cancelBtn.type = "button";
      cancelBtn.disabled = Boolean(st.submitting);
      cancelBtn.dataset.role = "feedback-cancel";
      cancelBtn.addEventListener("click", () => {
        st.open = false;
        st.error = "";
        renderCard();
      });
      btnRow.append(submitBtn, cancelBtn);
      form.appendChild(btnRow);
      node.appendChild(form);
    }
  }

  function resolveSpanRange(text, span) {
    if (typeof text !== "string" || !text || !span) return null;
    if (typeof span === "object") {
      const start = span.start;
      const end = span.end;
      if (Number.isInteger(start) && Number.isInteger(end) && start >= 0 && end > start && end <= text.length) {
        const piece = text.slice(start, end);
        if (!span.text || piece === span.text) return { start, end };
      }
      if (typeof span.text === "string" && span.text) {
        const at = text.indexOf(span.text);
        if (at >= 0) return { start: at, end: at + span.text.length };
      }
      return null;
    }
    if (typeof span === "string" && span) {
      const at = text.indexOf(span);
      if (at >= 0) return { start: at, end: at + span.length };
    }
    return null;
  }

  // 安全拼接高亮片段（绝不拼 HTML）：保持原句 textContent 逐字不变。
  function fillHighlighted(el, text, span, markClass, wrapQuotes = true) {
    const range = resolveSpanRange(text, span);
    if (wrapQuotes) el.appendChild(document.createTextNode("「"));
    if (!range) {
      el.appendChild(document.createTextNode(text));
    } else {
      if (range.start > 0) el.appendChild(document.createTextNode(text.slice(0, range.start)));
      const mark = h("mark", markClass, text.slice(range.start, range.end));
      el.appendChild(mark);
      if (range.end < text.length) el.appendChild(document.createTextNode(text.slice(range.end)));
    }
    if (wrapQuotes) el.appendChild(document.createTextNode("」"));
    return el;
  }

  function highlightOf(item) {
    const hl = item?.highlight;
    if (!hl || typeof hl !== "object") return null;
    const hasPair = Boolean(hl.claim_span && hl.source_span);
    const hasSummary = typeof hl.summary === "string" && Boolean(flatText(hl.summary));
    const hasConflict = Boolean(hl.conflict_pair && (hl.conflict_pair.contradict || hl.conflict_pair.support));
    return (hasPair || hasSummary || hasConflict) ? hl : null;
  }

  function renderDiffBox(hl, assessment, primarySource) {
    const box = h("div", "vp-diff-box");
    box.dataset.role = "diff-box";
    if (assessment === "conflicting" && hl.conflict_pair && (hl.conflict_pair.contradict || hl.conflict_pair.support)) {
      const wrap = h("div", "vp-diff-conflict");
      if (hl.conflict_pair.contradict) {
        const row = h("div", "vp-diff-conflict-row");
        const pill = h("span", "vp-diff-pill", "不符");
        pill.dataset.stance = "contradict";
        row.append(pill, h("span", null, hl.conflict_pair.contradict));
        wrap.appendChild(row);
      }
      if (hl.conflict_pair.support) {
        const row = h("div", "vp-diff-conflict-row");
        const pill = h("span", "vp-diff-pill", "相符");
        pill.dataset.stance = "support";
        row.append(pill, h("span", null, hl.conflict_pair.support));
        wrap.appendChild(row);
      }
      box.appendChild(wrap);
    } else if (hl.mode === "span_pair" && hl.claim_span?.text && hl.source_span?.text) {
      const pair = h("div", "vp-diff-pair");
      pair.dataset.role = "diff-pair";
      const left = h("span", "vp-diff-side");
      left.append(h("span", "vp-diff-k", "视频"), h("mark", "vp-mark-claim", hl.claim_span.text));
      const arrow = h("span", "vp-diff-arrow", "→");
      const right = h("span", "vp-diff-side");
      right.append(h("span", "vp-diff-k", "资料"), h("mark", "vp-mark-source", hl.source_span.text));
      pair.append(left, arrow, right);
      box.appendChild(pair);
      const summary = flatText(hl.summary || "");
      const redundant = summary && summary.includes(hl.claim_span.text) && summary.includes(hl.source_span.text);
      if (summary && !redundant) box.appendChild(h("div", "vp-diff-summary", summary));
    } else if (flatText(hl.summary || "")) {
      box.appendChild(h("div", "vp-diff-summary", flatText(hl.summary)));
    }
    const src = primarySource || (hl.source_url ? { url: hl.source_url, title: hl.source_title, fact_source: { publisher: hl.source_publisher } } : null);
    if (src) {
      const srcLine = renderSourceLinkLine(src);
      if (srcLine) box.appendChild(srcLine);
    }
    return box;
  }

  function renderSuspiciousClaim(item, index) {
    const assessment = assessmentOf(item);
    const claim = item.claim || {};
    const claimText = claim.text || "";
    const hl = highlightOf(item);
    const box = h("article", "vp-claim");
    box.dataset.verdict = item.verdict || "";
    if (assessment) box.dataset.assessment = assessment;
    if (hl) box.dataset.hasHighlight = "1";

    const head = h("div", "vp-claim-head");
    head.appendChild(h("span", "vp-num", String(index)));
    head.appendChild(h("span", "vp-badge", item.assessment_label));
    if (hl?.diff_label) {
      const tag = h("span", "vp-diff-tag", hl.diff_label);
      tag.dataset.role = "diff-label";
      head.appendChild(tag);
    }
    const timeText = formatVideoTime(claim.t);
    if (timeText) head.appendChild(h("span", "vp-time", timeText));
    box.appendChild(head);

    const claimEl = h("div", "vp-claim-text");
    fillHighlighted(claimEl, claimText, hl?.claim_span ?? null, "vp-mark-claim", true);
    box.appendChild(claimEl);
    appendHomophoneHint(box, item, claim);
    appendParts(box, item);

    const sources = (item.assessment_sources ?? item.sources) || [];
    const coreSources = pickCoreGuardianSources(sources, assessment);
    const hasAnyQuote = coreSources.some((s) => Boolean(flatText(s.quote)));
    const careMode = drawer.isCareMode?.() === true;

    if (hl) {
      const primarySource = (hl.source_url ? coreSources.find((s) => s.url === hl.source_url) : null) || coreSources[0] || null;
      box.appendChild(renderDiffBox(hl, assessment, primarySource));
    } else if (careMode) {
      box.appendChild(h("div", "vp-fallback-reason", fallbackSummaryReason(item)));
    }

    if (coreSources.length && hasAnyQuote) {
      const quotesWrap = h("div", "vp-quotes");
      coreSources.forEach((source, sIdx) => {
        const quote = flatText(source.quote);
        const block = h("div", "vp-quote-block");
        if (assessment === "conflicting") {
          block.dataset.stance = source.stance || "";
          const stanceText = source.stance === "contradict" ? "不符" : "相符";
          const stanceEl = h("div", "vp-stance-label", stanceText);
          stanceEl.dataset.stance = source.stance || "";
          block.appendChild(stanceEl);
        }
        const quoteBox = h("div", "vp-quote-box");
        if (quote) {
          const quoteKey = claimText + "|" + (source.url || sIdx);
          const srcSpan = source.stance === "contradict"
            ? (source.mismatch?.source_span || (hl?.source_url && source.url === hl.source_url ? hl.source_span : null))
            : null;
          const qBody = h("div", "vp-quote-body");
          fillHighlighted(qBody, quote, srcSpan, "vp-mark-source", true);
          const longQuote = [...quote].length > QUOTE_CLAMP_CHARS;
          const isOpen = expandedQuotes.has(quoteKey);
          qBody.dataset.clamped = longQuote && !isOpen ? "1" : "0";
          quoteBox.appendChild(qBody);
          if (longQuote) {
            const btn = h("button", "vp-expand-btn", isOpen ? "收起" : "展开全文");
            btn.type = "button";
            btn.dataset.role = "expand-quote";
            btn.setAttribute("aria-expanded", String(isOpen));
            btn.addEventListener("click", () => {
              const next = !expandedQuotes.has(quoteKey);
              if (next) expandedQuotes.add(quoteKey);
              else expandedQuotes.delete(quoteKey);
              qBody.dataset.clamped = next ? "0" : "1";
              btn.textContent = next ? "收起" : "展开全文";
              btn.setAttribute("aria-expanded", String(next));
            });
            quoteBox.appendChild(btn);
          }
        }
        const srcLine = renderSourceLinkLine(source);
        if (srcLine) quoteBox.appendChild(srcLine);
        block.appendChild(quoteBox);
        quotesWrap.appendChild(block);
      });
      if (hl) {
        // 已有对比槽时把冗长原文收进默认折叠栏，显著压低首屏文字密度。
        const fold = h("details", "vp-evidence-fold");
        fold.dataset.role = "evidence-fold";
        fold.open = expandedEvidence.has(claimText);
        const label = careMode ? "查看消息来源" : "查看引文原文（" + coreSources.length + " 份依据）";
        fold.appendChild(h("summary", "vp-evidence-summary", label));
        fold.addEventListener("toggle", () => {
          if (fold.open) expandedEvidence.add(claimText);
          else expandedEvidence.delete(claimText);
        });
        fold.appendChild(quotesWrap);
        box.appendChild(fold);
      } else if (careMode) {
        const fold = h("details", "vp-related");
        fold.appendChild(h("summary", "vp-related-summary", "查看消息来源"));
        fold.appendChild(quotesWrap);
        box.appendChild(fold);
      } else {
        box.appendChild(quotesWrap);
      }
    } else if (!hl) {
      if (!careMode) box.appendChild(h("div", "vp-fallback-reason", fallbackSummaryReason(item)));
      if (coreSources.length) {
        const quotesWrap = h("div", "vp-quotes");
        for (const source of coreSources) {
          const srcLine = renderSourceLinkLine(source);
          if (srcLine) quotesWrap.appendChild(srcLine);
        }
        if (quotesWrap.childNodes.length) {
          if (careMode) {
            const fold = h("details", "vp-related");
            fold.appendChild(h("summary", "vp-related-summary", "查看消息来源"));
            fold.appendChild(quotesWrap);
            box.appendChild(fold);
          } else {
            box.appendChild(quotesWrap);
          }
        }
      }
    }

    if (!careMode && perspectives.dataset.mounted && perspectives.querySelector(".ps-experts")) {
      const viewEvent = h("button", "vp-btn", "查看事件与视角");
      viewEvent.type = "button";
      viewEvent.addEventListener("click", () => {
        showPerspectives();
        body.scrollTop = 0;
        subPerspBtn.focus({ preventScroll: true });
      });
      box.appendChild(viewEvent);
    }
    appendFeedback(box, item, claimText);
    return box;
  }

  function appendParts(container, item) {
    if (!assessmentOf(item) || !Array.isArray(item.parts) || !item.parts.length) return;
    const list = h("div", "vp-parts");
    for (const part of item.parts) {
      const label = TRANSIENT_REASONS.has(part.assessment_reason) ? "查证服务不可用" : part.assessment_label;
      const head = part.year ? part.year : (part.text ? "「" + part.text + "」" : "分项");
      const line = h("div", null, head + " · " + label);
      for (const source of part.sources ?? []) {
        if (!source.fact_vote) continue;
        const a = link(source.url, source.title || source.site || source.url);
        if (a) line.append(" ", a);
        if (source.quote) line.appendChild(h("div", null, "「" + source.quote + "」"));
      }
      list.appendChild(line);
    }
    container.appendChild(list);
  }

  function renderOtherClaim(item, index) {
    const assessment = assessmentOf(item);
    const claim = item.claim || {};
    const claimText = claim.text || "";
    const row = h("div", "vp-other-row");
    if (assessment) row.dataset.assessment = assessment;
    else row.dataset.legacy = "1";

    row.appendChild(h("span", "vp-num", String(index)));
    row.appendChild(h("span", "vp-badge", assessment ? item.assessment_label : "旧结果"));

    if ([...claimText].length > OTHER_CLAIM_CHARS) {
      const isExpanded = expandedOtherClaims.has(claimText);
      const btn = h("button", "vp-other-claim", isExpanded ? "「" + claimText + "」" : "「" + trunc(claimText, OTHER_CLAIM_CHARS) + "」");
      btn.type = "button";
      btn.dataset.role = "expand-other-claim";
      btn.setAttribute("aria-expanded", String(isExpanded));
      btn.addEventListener("click", () => {
        const next = !expandedOtherClaims.has(claimText);
        if (next) expandedOtherClaims.add(claimText);
        else expandedOtherClaims.delete(claimText);
        btn.textContent = next ? "「" + claimText + "」" : "「" + trunc(claimText, OTHER_CLAIM_CHARS) + "」";
        btn.setAttribute("aria-expanded", String(next));
      });
      row.appendChild(btn);
    } else {
      row.appendChild(h("span", "vp-other-claim-static", "「" + claimText + "」"));
    }
    const note = h("span", "vp-other-note");
    if (!assessment) {
      note.textContent = "需重新核验";
    } else if (assessment === "strong_support" || assessment === "weak_support") {
      const sources = (item.assessment_sources ?? item.sources) || [];
      const core = pickCoreGuardianSources(sources, assessment)[0]
        || sources.find((s) => s && s.stance === "support" && s.fact_vote !== false)
        || null;
      const srcLink = core ? link(core.url, core.title || core.fact_source?.publisher || core.site || core.url) : null;
      if (srcLink) {
        srcLink.dataset.role = "source-" + core.url;
        srcLink.addEventListener("click", () => { void recordAdaptiveSignal("click_source_link"); });
        note.appendChild(srcLink);
      } else {
        note.textContent = "已有来源印证";
      }
    } else {
      const reason = item.assessment_reason;
      const relatedList = item.assessment_related ?? item.related ?? [];
      const sourceList = item.assessment_sources ?? item.sources ?? [];
      if (reason === "year_uncertain") note.textContent = "年份可能缺字，请核对原音";
      else if (TRANSIENT_REASONS.has(reason)) note.textContent = "查证服务不可用";
      else if (reason === "only_low_tier") {
        const n = relatedList.length || sourceList.length;
        note.textContent = n > 0 ? "已搜到 " + n + " 条参考（权威度不足）" : "资料不足";
      } else if (reason === "no_sources") note.textContent = "已联网检索，未找到相关来源";
      else if (reason === "no_relevant") {
        const n = sourceList.length;
        note.textContent = n > 0 ? "已查 " + n + " 条来源，摘要未覆盖该说法" : "已联网检索，摘要未覆盖该说法";
      } else note.textContent = "资料不足";
    }
    if (assessment === "undetermined" && item.parts?.length) {
      note.textContent = item.parts.every((p) => p?.year) ? "分年核验，整句待补证" : "分项核验，整句待补证";
    }
    row.appendChild(note);
    appendHomophoneHint(row, item, claim);
    appendParts(row, item);
    if (assessment === "undetermined") appendRelatedLinks(row, item, claimText);
    if (assessment) appendFeedback(row, item, claimText);
    return row;
  }

  // 未计入判定的参考链接：直接给用户可点开的公开页面，保留展开状态以抵御轮询重绘。
  function appendRelatedLinks(row, item, claimText) {
    const related = (item.assessment_related ?? item.related ?? []).filter((s) => s && s.url).slice(0, 3);
    if (!related.length) return;
    const details = h("details", "vp-related");
    details.open = expandedRelated.has(claimText);
    details.dataset.role = "related-links";
    const summary = h("summary", "vp-related-summary", "参考链接（未计入判定）");
    details.appendChild(summary);
    details.addEventListener("toggle", () => {
      if (details.open) expandedRelated.add(claimText);
      else expandedRelated.delete(claimText);
    });
    const list = h("div", "vp-related-list");
    for (const source of related) {
      const a = link(source.url, source.title || source.site || source.url);
      if (!a) continue;
      a.addEventListener("click", () => { void recordAdaptiveSignal("click_source_link"); });
      const item = h("div", "vp-related-item");
      item.appendChild(a);
      list.appendChild(item);
    }
    if (!list.children.length) return;
    details.appendChild(list);
    row.appendChild(details);
  }

  // 同音纠错固定提示：同时给出字幕原词与服务端校验后的近音词。
  function appendHomophoneHint(container, item, claim) {
    const correction = item?.homophone_correction ?? claim?.context?.homophone_correction;
    const original = typeof correction?.original === "string" ? correction.original.trim() : "";
    const corrected = typeof correction?.corrected === "string" ? correction.corrected.trim() : "";
    const seen = new Set();
    if (original && corrected && original !== corrected) {
      seen.add(original + "|" + corrected);
      container.appendChild(h("div", "vp-homophone", "字幕写「" + original + "」，按近音词「" + corrected + "」核对"));
    }
    const corrections = item?.query_corrections ?? claim?.context?.query_corrections ?? [];
    for (const entry of Array.isArray(corrections) ? corrections : []) {
      if (entry?.kind !== "homophone") continue;
      const from = typeof entry.original === "string" ? entry.original.trim() : "";
      const to = typeof entry.corrected === "string" ? entry.corrected.trim() : "";
      if (!from || !to || from === to || seen.has(from + "|" + to)) continue;
      seen.add(from + "|" + to);
      const text = entry.verified === true
        ? "检索按「" + to + "」核对（字幕写「" + from + "」）"
        : "检索词把「" + from + "」写作「" + to + "」，未通过同音校验";
      container.appendChild(h("div", "vp-homophone", text));
    }
  }

  function classifyItems(items) {
    const suspicious = [];
    const others = [];
    for (const item of items) {
      const assessment = assessmentOf(item);
      if (assessment && Object.hasOwn(SUSPICIOUS_ORDER, assessment)) suspicious.push(item);
      else others.push(item);
    }
    suspicious.sort((a, b) => {
      const oa = SUSPICIOUS_ORDER[assessmentOf(a)];
      const ob = SUSPICIOUS_ORDER[assessmentOf(b)];
      if (oa !== ob) return oa - ob;
      const ta = Number.isFinite(a.claim?.t) ? a.claim.t : Infinity;
      const tb = Number.isFinite(b.claim?.t) ? b.claim.t : Infinity;
      return ta - tb;
    });
    others.sort((a, b) => {
      const aa = assessmentOf(a);
      const ab = assessmentOf(b);
      const oa = aa ? (OTHER_ORDER[aa] ?? 3) : 3;
      const ob = ab ? (OTHER_ORDER[ab] ?? 3) : 3;
      if (oa !== ob) return oa - ob;
      const ta = Number.isFinite(a.claim?.t) ? a.claim.t : Infinity;
      const tb = Number.isFinite(b.claim?.t) ? b.claim.t : Infinity;
      return ta - tb;
    });
    return { suspicious, others };
  }

  function formatDateYmd(ts) {
    if (!Number.isFinite(ts) || ts <= 0) return null;
    const d = new Date(ts);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }

  function deferredScopeSentence(list) {
    if (!Array.isArray(list) || !list.length) return "";
    const n = list.length;
    if (list.every((item) => item?.reason === "common_knowledge")) return "另有 " + n + " 句属公认常识未检索。";
    if (list.every((item) => item?.reason === "pending_budget")) return "另有 " + n + " 句因本轮名额限制未核验。";
    if (list.every((item) => item?.reason === "not_assertion")) return "另有 " + n + " 句属提问或猜测未核验。";
    return "另有 " + n + " 句因指代不明确等原因未核验。";
  }

  function renderScopeSection(d, items) {
    const deferred = Array.isArray(d.deferred) ? d.deferred : [];
    const showScope = items.length > 0 || deferred.length > 0 || ["done", "none", "timeout"].includes(v.phase);
    scopeFold.hidden = !showScope;
    if (!showScope) {
      scopeFp = "";
      return;
    }
    const usedWebBody = d.last_round?.body_fetch?.changed > 0
      || items.some((it) => (it.assessment_sources || it.sources || []).some((s) => s?.evidence === "web_body" && s?.fact_vote !== false));
    const ratio = d.coverage?.ratio;
    const checkedTs = items.reduce((max, it) => (Number.isFinite(it?.checked_at) && it.checked_at > max ? it.checked_at : max), 0)
      || (Number.isFinite(d.last_round?.finished_at) ? d.last_round.finished_at : 0)
      || (Number.isFinite(d.last_round?.at) ? d.last_round.at : 0);
    const dateStr = formatDateYmd(checkedTs);
    const hasAsr = d.transcript?.has_asr === true;
    const hasCc = Number(d.transcript?.cc_segments ?? 0) > 0;
    const fp = JSON.stringify([usedWebBody, ratio != null ? Math.round(ratio * 100) : null, dateStr, deferred.length, deferred.map((x) => x?.reason), hasAsr, hasCc]);
    if (fp === scopeFp) return;
    scopeFp = fp;

    const covPart = Number.isFinite(ratio) && ratio < 0.9 ? "（当前仅观看约 " + Math.round(ratio * 100) + "%）" : "";
    const basisPart = usedWebBody ? "标题、摘要及网页正文" : "标题与摘要";
    const textSourcePart = hasAsr
      ? (hasCc ? "已显示字幕及本地语音转写内容" : "本地语音转写内容")
      : "已显示字幕";
    const lines = [
      "只核对标题、简介、热评和" + textSourcePart + "中的具体说法" + covPart + "；依据是检索到的公开来源" + basisPart + "，不代表全部信息。",
    ];
    if (dateStr) lines.push("最近核验日期：" + dateStr + "。");
    const defText = deferredScopeSentence(deferred);
    if (defText) lines.push(defText);
    clearNode(scopeBody);
    for (const line of lines) scopeBody.appendChild(h("div", null, line));
  }

  function buildResultHeadline(items, suspicious, others) {
    if (suspicious.length) return "发现 " + suspicious.length + " 处可疑说法";
    const supportCount = others.filter((it) => {
      const a = assessmentOf(it);
      return a === "strong_support" || a === "weak_support";
    }).length;
    const undeterminedItems = others.filter((it) => assessmentOf(it) === "undetermined");
    const hasServiceUnavailable = undeterminedItems.some((it) => TRANSIENT_REASONS.has(it.assessment_reason));
    const currentCount = supportCount + undeterminedItems.length;
    if (supportCount && undeterminedItems.length) return supportCount + " 处有资料支持，" + undeterminedItems.length + " 处待补证";
    if (supportCount && currentCount < items.length) return supportCount + " 处有资料支持，" + (items.length - currentCount) + " 处需重新核验";
    if (supportCount > 0) return "已核对 " + items.length + " 处说法，未发现与资料不符的内容";
    if (currentCount > 0 && hasServiceUnavailable) return "查证服务暂不可用，可稍后重试";
    if (currentCount > 0 && !suspicious.length && undeterminedItems.length === items.length) {
      const urls = new Set();
      for (const item of undeterminedItems) {
        for (const source of [...(item.assessment_sources ?? item.sources ?? []), ...(item.assessment_related ?? item.related ?? [])]) {
          if (source?.url) urls.add(source.url);
        }
      }
      const totalSources = urls.size;
      return totalSources > 0
        ? "已联网核对 " + items.length + " 处说法（共检索 " + totalSources + " 条来源），暂无足够权威依据"
        : "已联网核对 " + items.length + " 处说法，暂未检索到相关公开资料";
    }
    if (currentCount > 0) return "已核对 " + items.length + " 处说法，资料不足暂无法判断";
    return "已有 " + items.length + " 处旧结果，需重新核验";
  }

  function syncClaimList(container, map, entries, renderFn) {
    const keys = new Set();
    let cursor = container.firstChild;
    for (const { item, index } of entries) {
      const key = item.claim?.text || "";
      keys.add(key);
      const fb = feedbackStates.get(key);
      const fp = JSON.stringify([
        index,
        item,
        Boolean(fb?.open),
        Boolean(fb?.submitting),
        fb?.result?.text || "",
        fb?.error || "",
        Boolean(v?.data?.feedback_upload_available),
        drawer.isCareMode?.() === true,
      ]);
      let record = map.get(key);
      if (!record) {
        record = { node: renderFn(item, index), fingerprint: fp };
        map.set(key, record);
      } else if (record.fingerprint !== fp) {
        const focused = shadow.activeElement;
        const focusedRole = record.node.contains(focused) ? focused?.dataset.role : null;
        const replacement = renderFn(item, index);
        if (cursor === record.node) cursor = replacement;
        record.node.replaceWith(replacement);
        record.node = replacement;
        record.fingerprint = fp;
        if (focusedRole) [...replacement.querySelectorAll("[data-role]")].find((n) => n.dataset.role === focusedRole)?.focus({ preventScroll: true });
      }
      if (record.node !== cursor) container.insertBefore(record.node, cursor);
      cursor = record.node.nextSibling;
    }
    for (const [key, record] of map) {
      if (!keys.has(key)) {
        record.node.remove();
        map.delete(key);
      }
    }
  }

  function renderCard() {
    const isCare = drawer.isCareMode?.() === true;
    const hasPerspectives = location.pathname.startsWith("/video/");
    if (!hasPerspectives || isCare) activeVerifySub = "facts";
    subnav.hidden = !hasPerspectives;
    syncSubnav();
    perspectives.hidden = !hasPerspectives || isCare || activeVerifySub !== "perspectives";
    const paused = captureApi()?.getState?.()?.paused === true;
    const current = v?.key === pageKey() ? v : null;
    const message = !isVideoPage() ? "打开 B 站视频后，可在这里核对视频中的具体说法。"
      : paused ? "采集已暂停，恢复后可核验。"
      : !current || current.phase === "probe" ? "正在等待本地服务收到视频信息…"
      : current.phase === "hidden" ? current.failure : "";
    unavailable.hidden = !message || hasPerspectives;
    factsStatus.hidden = !message || !hasPerspectives || activeVerifySub !== "facts";
    card.hidden = Boolean(message) && !hasPerspectives;
    facts.hidden = Boolean(message) || activeVerifySub !== "facts";
    if (message) {
      const status = hasPerspectives ? factsStatus : unavailable;
      if (status.textContent !== message) status.textContent = message;
      return;
    }
    if (renderedVideo !== v) {
      renderedVideo = v;
      renderedSuspicious.clear();
      renderedOthers.clear();
      expandedQuotes.clear();
      expandedEvidence.clear();
      expandedOtherClaims.clear();
      expandedRelated.clear();
      feedbackStates.clear();
      clearNode(suspiciousList);
      clearNode(otherList);
      clearNode(scopeBody);
      otherFold.open = false;
      scopeFold.open = false;
      scopeFp = "";
      if (!perspectives.contains(shadow.activeElement)) body.scrollTop = 0;
    }

    const d = v.data || {};
    const mode = activePolicy(d).mode;
    card.dataset.mode = mode;
    const items = Array.isArray(d.verifications) ? d.verifications : [];
    const { suspicious, others } = classifyItems(items);
    const hasResults = items.length > 0;
    const hasSupport = others.some((it) => {
      const a = assessmentOf(it);
      return a === "strong_support" || a === "weak_support";
    });
    const hasServiceFailureItem = items.some((it) => TRANSIENT_REASONS.has(it?.assessment_reason));
    const hasUnfinishedClaims = Array.isArray(d.last_round?.failed_claim_keys) && d.last_round.failed_claim_keys.length > 0;
    const needsRetry = v.phase === "timeout"
      || hasServiceFailureItem
      || hasUnfinishedClaims
      || d.last_round?.status === "failed"
      || d.last_round?.deadline_exceeded === true;

    let mainConclusion = "";
    let extraHint = "";
    if (v.searchUnavailable) {
      mainConclusion = SEARCH_UNAVAILABLE_TEXT;
      extraHint = "在 AI Watcher 桌面端配置检索服务后，可点击右上角刷新重新核验。";
    } else if (v.phase === "pending") {
      mainConclusion = "正在识别视频内容类型，请稍候…";
    } else if (v.phase === "running") {
      if (hasResults) {
        mainConclusion = buildResultHeadline(items, suspicious, others);
        extraHint = "正在核对新内容…";
      } else {
        mainConclusion = "正在核对视频中的说法…";
      }
    } else if (v.phase === "idle") {
      mainConclusion = "继续观看后会自动核对";
    } else if (v.phase === "manual") {
      mainConclusion = hasResults ? buildResultHeadline(items, suspicious, others) : "这类视频默认不自动核验";
    } else if (v.phase === "none") {
      mainConclusion = "暂未找到可核对的内容";
      extraHint = "继续播放获取更多内容后会继续核验";
    } else if (v.phase === "timeout") {
      if (hasResults) {
        mainConclusion = buildResultHeadline(items, suspicious, others);
        extraHint = "部分内容未能完成核验";
      } else {
        mainConclusion = "本轮核验未完成";
        if (v.failure && v.failure !== "本轮核验未完成") extraHint = v.failure;
      }
    } else {
      mainConclusion = hasResults ? buildResultHeadline(items, suspicious, others) : "暂未找到可核对的内容";
    }

    if (conclusion.textContent !== mainConclusion) conclusion.textContent = mainConclusion;
    statusHint.hidden = !extraHint;
    if (statusHint.textContent !== extraHint) statusHint.textContent = extraHint;
    top.dataset.tone = suspicious.length ? "danger" : "";
    const firstSummary = suspicious[0] ? fallbackSummaryReason(suspicious[0]) : "";
    careSpeakText = [mainConclusion, firstSummary].filter(Boolean).join("。");
    careSpeakBtn.hidden = !(isCare && careSpeakText && typeof window.speechSynthesis === "object");

    const noSubtitlesYet = d.transcript?.subtitle_seen === false && !(d.transcript?.chars > 0);
    // 跨标签页的 ASR 状态不套用到当前视频：仅 bvid 一致时才显示转写/暂停提示。
    const currentBvid = bvidOf(v.url || location.href);
    const asrBvid = typeof asrStatus?.bvid === "string" ? asrStatus.bvid.trim().toUpperCase() : "";
    const asrForCurrentVideo = Boolean(currentBvid && asrBvid && asrBvid === currentBvid);
    const asrState = asrStatus?.state;
    const asrReason = typeof asrStatus?.reason === "string" ? asrStatus.reason.trim() : "";
    let asrHintText = "";
    if (asrState === "unsupported") {
      if (noSubtitlesYet) asrHintText = "当前浏览器不支持本地语音增强" + (asrReason ? "：" + asrReason : "");
    } else if (asrForCurrentVideo && asrStatus?.running === true && d.transcript?.subtitle_seen === false) {
      asrHintText = "正在本机离线转写视频语音…";
    } else if (asrForCurrentVideo && asrState === "paused_multi_audible") {
      asrHintText = "检测到其他标签页发声，已暂停本地语音转写";
    } else if (asrForCurrentVideo && asrState === "paused_high_speed") {
      asrHintText = "倍速高于 1.5x，已暂停本地语音转写";
    } else if (asrForCurrentVideo && asrState === "permission_needed") {
      asrHintText = "请在 AI Watcher 桌面端授予系统音频录制权限以启用语音转写";
    } else if (noSubtitlesYet && (asrState === "not_installed" || asrState === "disabled")) {
      asrHintText = "无字幕时可在 AI Watcher 桌面端开启本地语音增强";
    }
    asrHint.hidden = !asrHintText;
    if (asrHint.textContent !== asrHintText) asrHint.textContent = asrHintText;
    subHint.hidden = subtitleHintOff || !noSubtitlesYet || (asrForCurrentVideo && asrStatus?.running === true);

    const onlyRetry = (v.phase === "timeout" && !hasResults)
      || (!suspicious.length && !hasSupport && hasServiceFailureItem && v.phase !== "running" && v.phase !== "pending");
    const allowPendingManual = v.phase === "pending" && v.pendingExhausted;
    const showVerifyNow = allowPendingManual || (!onlyRetry &&
      (v.phase === "idle" || (v.phase === "manual" && !hasResults)));
    actions.hidden = v.phase === "pending" && !allowPendingManual;
    if (v.phase === "pending" && !allowPendingManual) {
      primary.disabled = true;
      retryBtn.hidden = true;
    } else if (v.phase === "pending" && allowPendingManual) {
      primary.hidden = false;
      primary.disabled = false;
      primary.textContent = "现在核验";
      primary.dataset.action = "start";
      retryBtn.hidden = true;
    } else if (v.phase === "running") {
      primary.hidden = false;
      primary.disabled = true;
      primary.textContent = "核验中…";
      primary.dataset.action = "start";
      retryBtn.hidden = false;
      retryBtn.disabled = Boolean(v.sending);
      retryBtn.textContent = v.sending ? "正在取消…" : "取消核验";
      retryBtn.dataset.action = "cancel";
    } else if (onlyRetry) {
      primary.hidden = false;
      primary.disabled = false;
      primary.textContent = "重试";
      primary.dataset.action = "retry";
      retryBtn.hidden = true;
    } else {
      primary.hidden = false;
      primary.disabled = false;
      primary.dataset.action = "start";
      primary.textContent = showVerifyNow ? "现在核验" : "核验新内容";
      retryBtn.disabled = false;
      retryBtn.textContent = "重试";
      retryBtn.dataset.action = "retry";
      retryBtn.hidden = !needsRetry;
    }
    if (v.searchUnavailable) {
      primary.hidden = true;
      retryBtn.hidden = true;
    }

    const hint = showVerifyNow
      ? "开启字幕后可核对更多说法。也可以点击「现在核验」，核对当前内容。"
      : "开启字幕后可核对更多说法。";
    if (subHintText.textContent !== hint) subHintText.textContent = hint;

    renderSuggestBar();

    const scroll = body.scrollTop;
    let anchor = [...suspiciousList.children].find((node) => !node.hidden && node.getBoundingClientRect().bottom > body.getBoundingClientRect().top);
    const anchorTop = anchor?.getBoundingClientRect().top;

    const suspiciousEntries = suspicious.map((item, i) => ({ item, index: i + 1 }));
    const otherEntries = others.map((item, i) => ({ item, index: suspicious.length + i + 1 }));

    suspiciousList.hidden = !suspiciousEntries.length;
    top.dataset.hasAlert = suspiciousEntries.length ? "1" : "0";
    syncClaimList(suspiciousList, renderedSuspicious, suspiciousEntries, renderSuspiciousClaim);

    otherFold.hidden = !otherEntries.length;
    if (otherEntries.length) {
      const nextSummary = "查看已核对的其他 " + otherEntries.length + " 处说法";
      if (otherSummary.textContent !== nextSummary) otherSummary.textContent = nextSummary;
      syncClaimList(otherList, renderedOthers, otherEntries, renderOtherClaim);
    } else {
      for (const record of renderedOthers.values()) record.node.remove();
      renderedOthers.clear();
    }

    renderScopeSection(d, items);

    if (anchor?.isConnected && !anchor.hidden) body.scrollTop += anchor.getBoundingClientRect().top - anchorTop;
    else body.scrollTop = scroll;

    if (v.highlight) {
      const other = renderedOthers.get(v.highlight)?.node;
      if (other) otherFold.open = true;
      const node = renderedSuspicious.get(v.highlight)?.node ?? other;
      if (node && (node.getBoundingClientRect().top < body.getBoundingClientRect().top ||
          node.getBoundingClientRect().bottom > body.getBoundingClientRect().bottom)) {
        body.scrollTop += node.getBoundingClientRect().top - body.getBoundingClientRect().top;
      }
      v.highlight = null;
    }
  }

  // 自动展开：遵循当前护航模式策略、同一视频至多一次、用户未静音该类、不设每日上限
  async function maybeAutoOpen() {
    if (v.autoChecked) return;
    const current = v;
    const rawMuted = await getLocal(STORE_MUTED, []);
    const muted = new Set(Array.isArray(rawMuted) ? rawMuted : []);
    if (v !== current || pageKey() !== current.key || current.phase !== "done") return;
    const hit = popupVerification(muted);
    if (!hit) return;
    // 用户手动越过门控得到的结论永不自动展开：服务端也不会放进 popup，这里再兜一层
    if (hit.gate_override === true || v.phase === "manual") return;
    const rec = await getLocal(STORE_POPUPS, null);
    if (v !== current || pageKey() !== current.key || current.phase !== "done" || popupVerification(muted) !== hit) return;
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
    v.highlight = hit.claim?.text;
    // 自动展开提醒必须显式切回「事实核验」子页签，避免停留在「事件与视角」导致用户看不到触发原因。
    activeVerifySub = "facts";
    syncSubnav();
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
    // 服务端近 24h 真实自动轮次数：刷新/空转后与本地计数对齐（设计 §E1）。
    if (Number.isFinite(d.auto_runs_24h)) v.autoRuns = Math.max(0, d.auto_runs_24h);
    if (d.asr !== undefined) {
      asrStatus = d.asr || null;
    }
    // 检索服务未配置：停止轮询与自动重试，等用户在桌面端配置后手动「重新核验」。
    if (d.status === "search_unavailable") {
      v.searchUnavailable = true;
      v.phase = "timeout";
      v.failure = SEARCH_UNAVAILABLE_TEXT;
      v.nextPeekAt = Number.POSITIVE_INFINITY;
      return;
    }
    v.searchUnavailable = false;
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
    if (gate === "not_applicable") {
      v.phase = d.status === "running" ? "running" : "manual";
      if (v.phase === "running") v.nextPeekAt = Date.now() + POLL_RUNNING_MS;
      return;
    }
    if (gate !== "eligible") {
      v.phase = "hidden";
      v.failure = "正在识别视频内容类型，请稍后再试。";
      return;
    }
    if (d.status === "running") v.phase = "running";
    else if (d.status === "done") v.phase = "done";
    else if (d.status === "cancelled") {
      v.phase = (d.verifications && d.verifications.length) ? "done" : "idle";
      v.failure = "";
    }
    else if (["failed", "interrupted"].includes(d.status)) {
      v.phase = "timeout";
      v.failure = "本轮核验已中断，可以重试；已有结果仍保留。";
    }
    else if (d.status === "no_claims") v.phase = "none";
    else v.phase = "idle";
    if (v.phase === "running") v.nextPeekAt = Date.now() + POLL_RUNNING_MS;
    if (v.phase === "done") await maybeAutoOpen();
  }

  async function cancelVerify() {
    if (!v || pageKey() !== v.key || v.sending || v.phase !== "running") return;
    const current = v;
    v.sending = true;
    retryBtn.disabled = true;
    retryBtn.textContent = "正在取消…";
    const res = await send({ type: "verifyCancel", url: current.url });
    if (v !== current || pageKey() !== current.key) return;
    v.sending = false;
    if (res?.ok) {
      v.startedAt = 0;
      v.failure = "";
      const hasResults = (v.data?.verifications || []).length > 0;
      v.phase = v.data?.gate?.status === "not_applicable" ? "manual" : hasResults ? "done" : "idle";
      v.nextPeekAt = Date.now();
    } else {
      v.failure = "取消核验失败，请重试。";
    }
    draw();
  }

  async function startVerify(trigger = "manual", opts = {}) {
    const force = typeof opts === "boolean" ? opts : opts?.force === true;
    const retryFailed = typeof opts === "object" && opts?.retryFailed === true && trigger === "manual";
    if (!v || pageKey() !== v.key || v.sending || ["running", "hidden", "probe"].includes(v.phase) || (v.phase === "pending" && !v.pendingExhausted)) return;
    const current = v;
    const phaseBeforeSend = current.phase;
    const overrideGate = (current.phase === "manual" || current.phase === "pending" || current.data?.gate?.status === "not_applicable") && trigger === "manual";
    if (trigger === "manual") {
      void recordAdaptiveSignal(overrideGate ? "gate_override" : "manual_trigger");
    }
    const sched = activeSchedule(current.data);
    const failedFromRound = Array.isArray(current.data?.last_round?.failed_claim_keys)
      ? current.data.last_round.failed_claim_keys.length : 0;
    const failedFromVerifications = (current.data?.verifications || [])
      .filter((it) => TRANSIENT_REASONS.has(it?.assessment_reason)).length;
    const failedCount = retryFailed
      ? Math.max(failedFromRound, failedFromVerifications) || 1
      : 0;
    v.sending = true;
    v.flushFailed = false;
    v.startedAt = Date.now();
    v.giveUpMs = retryFailed
      ? Math.min(RETRY_GIVE_UP_MAX_MS, Math.max(RUN_GIVE_UP_MS, RETRY_GIVE_UP_BASE_MS + failedCount * RETRY_GIVE_UP_PER_CLAIM_MS))
      : trigger === "manual" ? RETRY_GIVE_UP_MAX_MS + 30000 : RUN_GIVE_UP_MS;
    v.phase = "running";
    v.failure = "";
    v.searchUnavailable = false;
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
      return false;
    }
    const payload = { type: "verifyStart", url: current.url, trigger, force };
    if (overrideGate) payload.override_gate = true;
    if (retryFailed) payload.retry_failed = true;
    if (typeof opts === "object" && opts?.ended === true) payload.ended = true;
    const res = await send(payload);
    if (v !== current || pageKey() !== current.key) return;
    v.sending = false;
    if (!res?.ok) {
      v.phase = "timeout";
      v.failure = res?.status === 404 ? "这条视频尚未入库，继续播放片刻后再试。"
        : res?.status === 0 ? "未收到启动确认。若服务仍在运行，进度会自动更新。"
        : "本地服务未能启动本轮核验，请重试。";
      v.nextAutoAt = Date.now() + 5000;
    }
    // 自动触发收到 waiting 时，原本已展示 done 的视频保持 done，不回退成 idle。
    else if (res.data?.status === "waiting") {
      v.phase = phaseBeforeSend === "done" ? "done" : "idle";
      // 按 waiting 原因短退避：cooldown 3s，need_new_text / need_watch 5s；绝不自增 autoRuns，也不把冷却再推迟一整轮。
      const waitMs = res.data?.reason === "cooldown" ? 3000 : 5000;
      v.nextAutoAt = Date.now() + waitMs;
    }
    else if (res.data?.status === "done") v.phase = "done";
    else if (res.data?.status === "no_claims") v.phase = "none";
    else if (res.data?.status === "search_unavailable") {
      v.phase = "timeout";
      v.searchUnavailable = true;
      v.failure = SEARCH_UNAVAILABLE_TEXT;
    }
    // 只有服务端确认本轮真正启动（running）才记一次自动轮次并进入冷却（设计 §E1）。
    if (res?.ok && res.data?.status === "running") {
      v.nextAutoAt = Date.now() + (sched.cooldown_ms || 60000);
      if (trigger === "auto") v.autoRuns++;
    }
    v.nextPeekAt = v.searchUnavailable ? Number.POSITIVE_INFINITY : Date.now() + (v.phase === "running" ? POLL_RUNNING_MS : POLL_MS);
    draw();
    // 服务端确认收到请求（含 waiting/done 等已结算状态）才算本轮收尾尝试已被接收；
    // flush 失败或网络异常返回 false，调用方不得据此锁定 endAutoTriggered。
    return res?.ok === true;
  }

  function draw() {
    const showCount = v && !["manual", "probe", "pending", "hidden"].includes(v.phase);
    const count = showCount ? (v.data?.verifications || []).filter((item) => !item.gate_override).length : 0;
    drawer.setVerifyCount(count);
    if (drawer.isVerifyVisible()) renderCard();
  }

  drawer.mountVerify(draw);
  drawer.setVerifyRefreshHandler?.(async () => {
    const isCare = drawer.isCareMode?.() === true;
    if (!isCare && activeVerifySub === "perspectives" && typeof globalThis.__aiWatcherPerspectivesRefresh === "function") {
      await globalThis.__aiWatcherPerspectivesRefresh();
      return;
    }
    if (!isVideoPage() || !v || v.sending) return;
    await startVerify("manual", { force: true });
  });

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
        if (v.phase === "running" && v.startedAt && now - v.startedAt > (v.giveUpMs || RUN_GIVE_UP_MS)) {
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
      const d = v.data || {};
      // 视频播放结束收尾核验（设计 §E2）：每个视频生命周期至多自动触发 1 次。
      if (progress.ended === true && !v.endAutoTriggered) {
        // 正在运行中：等本轮结束后再评估是否还有未处理尾部字幕。
        if (v.phase !== "running") {
          const asr = d.transcript?.has_asr === true;
          // 本地 ASR 容忍 2 秒尾段转写落库缓冲。
          const asrBufferOk = !asr || !Number.isFinite(progress.ended_at) || now - progress.ended_at >= 2000;
          // 待办候选、尚未冲出的本地字幕段与最新本地字数都要算尾部未处理；
          // 不能只看上一拍 peek 的旧快照，否则会漏掉最后一两秒的 ASR 转写。
          const pendingSegments = Number.isFinite(progress.pending_segments) ? progress.pending_segments : 0;
          const localCharsAhead = Math.max(0, (progress.chars || 0) - (last?.received_chars || 0));
          const tailPending = (d.pending_count || 0) > 0 || (d.pending_chars || 0) >= 25 || pendingSegments > 0 || !last || localCharsAhead >= 25;
          if (["idle", "done", "none", "timeout"].includes(v.phase) && !v.searchUnavailable &&
              d.gate?.status === "eligible" && progress.visibility !== "hidden" && asrBufferOk && tailPending && v.autoRuns < autoLimit) {
            // 只在服务端确认接收后再锁定；否则下个 tick 还能在网络恢复/字幕落库后重试。
            const accepted = await startVerify("auto", { ended: true });
            if (accepted) v.endAutoTriggered = true;
            return;
          }
        }
      }
      const enoughNew = !last || (v.data?.pending_chars || 0) >= minNewChars || progress.chars - (last.received_chars || 0) >= minNewChars;
      // 普通自动轮次只在视频正在播放时启动：watched_s 是累计已播放时长，暂停后不会回落，不能单独作为触发依据。
      // 旧版采集器不上报 playing 时按原行为放行（undefined !== false）。
      const playbackActive = progress.playing !== false;
      if (["idle", "done", "none", "timeout"].includes(v.phase) && !v.searchUnavailable && v.data?.gate?.status === "eligible" &&
          progress.visibility !== "hidden" && playbackActive && progress.watched_s >= threshold && enoughNew && now >= v.nextAutoAt && v.autoRuns < autoLimit) {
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
