// 模型事件报告：把“判定层真正判出来的事件”和“用来判断的记录事实”分开。
//
// 2026-12-18（同质化修复）：用户看到的“没有看完 / 没有自己搜索 / 别的类一条没点开”
// 是 base / stages 里的记录事实或条件，不是 claims/forms 里的事件。此前它们会被
// stages.main_type 选中，再被当成“核心结论”写进四步解读，导致每份都像同一份。
//
// 本模块只做投影，不新增判定、不改阈值：
//   · events：claims / forms 中实际成立的事件（重复供给、顺流、划得快……）；
//   · conditions：记录事实与条件（看完几条、搜过没有、哪些类没点开……），
//     明确标成 is_event: false，不能冒充事件；
//   · core_event_id：最早进入 judgements.main 的模型事件；没有事件时为 null。
//
// 纯函数，不读 I/O。

const isText = (v) => typeof v === "string" && v.trim().length > 0;

function cleanCondition(item) {
  if (!item || !isText(item.text)) return null;
  return {
    text: item.text.trim(),
    from: isText(item.from) ? item.from : null,
    is_event: false,
  };
}

/**
 * @param {object} input
 * @param {Array} input.judged 事实单里实际成立的事件（claims + forms）
 * @param {object} input.judgements 已分层的主/支撑事件
 * @param {object} [input.stages] 四步事实组（含 did / platform / contrast）
 */
export function buildEventReport({ judged = [], judgements = {}, stages = null } = {}) {
  const mainIds = new Set(
    (Array.isArray(judgements?.main) ? judgements.main : [])
      .map((j) => j?.id)
      .filter(isText),
  );
  const mainOrder = new Map(
    (Array.isArray(judgements?.main) ? judgements.main : []).map((j, i) => [j?.id, i]),
  );

  const events = (Array.isArray(judged) ? judged : [])
    .filter((e) => e && isText(e.id) && isText(e.proposition))
    .map((e) => ({
      id: e.id,
      name: isText(e.name) ? e.name : null,
      statement: e.proposition.trim(),
      fact: isText(e.fact) ? e.fact : null,
      kind: isText(e.kind) ? e.kind : "pattern",
      strength: e.strength === "on" ? "on" : "hint",
      tier: mainIds.has(e.id) ? "main" : "support",
      is_core: false,
    }))
    // 主要事件在前；同一层内保持事实单原来的优先级，支撑事件仍全部保留。
    .sort((a, b) => {
      const ai = mainOrder.has(a.id) ? mainOrder.get(a.id) : Number.MAX_SAFE_INTEGER;
      const bi = mainOrder.has(b.id) ? mainOrder.get(b.id) : Number.MAX_SAFE_INTEGER;
      return ai - bi;
    });

  const core = events.find((e) => mainIds.has(e.id)) ?? null;
  if (core) core.is_core = true;

  const conditionItems = [
    ...(Array.isArray(stages?.did) ? stages.did : []),
    ...(Array.isArray(stages?.platform) ? stages.platform : []),
  ];
  const seen = new Set();
  const conditions = [];
  for (const item of conditionItems) {
    const clean = cleanCondition(item);
    if (!clean || seen.has(clean.text)) continue;
    seen.add(clean.text);
    conditions.push(clean);
  }

  const base = stages?.base ?? {};
  const unopened = Array.isArray(stages?.contrast?.unopened) ? stages.contrast.unopened : [];
  const conditionFlags = {
    // 三个高基础率条件单列出来，方便界面说明“它们是记录，不是模型事件”。
    // 这里只读已有值，不重新判断：accepted / completed / searches / directed_opens / unopened 均来自 base。
    no_completion: base?.opens?.accepted > 0 && base?.opens?.completed === 0,
    no_search: base?.sources?.searches === 0 && !(base?.sources?.directed_opens > 0),
    unopened_categories: unopened.length > 0,
  };

  return {
    events,
    conditions,
    condition_flags: conditionFlags,
    core_event_id: core?.id ?? null,
  };
}

/**
 * 事件结论：用户所说的“结论”只指实际成立的模型事件。
 *
 * `state` 只作为情况类型/诊断随行，绝不替代 `core_event`。没有事件就是 no_event，
 * 不能用 optional / skim 这类条件类型补成结论。
 *
 * @param {object} input
 * @param {object} [input.report] buildEventReport() 的输出
 * @param {{main_type?:string|null, type_label?:string|null}} [input.state] 情况类型（诊断）
 */
export function buildEventConclusion({ report = null, state = null } = {}) {
  const events = Array.isArray(report?.events) ? report.events : [];
  // 主要事件不是“事件表第一行”。对不上时先取真正解释目标落差的 C29；消失时取
  // 收窄类事件。其余情况下才沿用 judgements.main 选出的核心；如果报告本来就没有
  // 明确核心（例如没有一条事件带 stats 进 main），不要强行把第一条抬成主要事件。
  const find = (id) => events.find((e) => e?.id === id) ?? null;
  let found = null;
  if (state?.main_type === "mismatch") found = find("C29");
  if (!found && state?.main_type === "vanish") found = find("C15") ?? find("C28");
  if (!found) {
    const current = events.find((e) => e?.is_core === true) ?? null;
    // P4.2：C09 是平台供给模式，已写在②；把它当核心会让④复述②。
    // 当前数据里 F5 是唯一既不重复②、也不重复③的 main 事件；F6 会复述③，F7 是 support。
    // 因此只在当前核心是 C09 且 F5 是 main 事件时改选 F5；其余情况保持原核心。
    const f5 = current?.id === "C09"
      ? events.find((e) => e?.id === "F5" && e?.tier === "main")
      : null;
    found = f5 ?? current;
  }

  const core = found ? { ...found, is_core: true } : null;
  const other = events
    .filter((e) => e !== found)
    .map((e) => ({ ...e, is_core: false }));

  const diagnostic = state && (state.main_type || state.type_label)
    ? {
        main_type: state.main_type ?? null,
        type_label: state.type_label ?? null,
        // 这个字段是情况类型，不是结论；给后续机制/建议保留可读的边界。
        role: "diagnostic",
      }
    : null;

  return {
    // 有事件就是 event；核心可以缺席（此时全部并列在 other_events），不能反过来
    // 把“没有强制核心”误报成 no_event。
    kind: events.length > 0 ? "event" : "no_event",
    event_count: events.length,
    core_event: core,
    other_events: other,
    state: diagnostic,
  };
}
