import test from "node:test";
import assert from "node:assert/strict";
import {
  ANCHOR_ROLES,
  bindQuote,
  findMentions,
  hasMention,
  identityAnchors,
  identityKey,
  normaliseAnchors,
  sameIdentity,
  scopeAnchors,
  scopeMatch,
  siblingMentions,
  clauseGaps,
} from "../../src/core/claim-context.js";

// 对象身份与引文归属（docs/PLAN-VERIFY-IMPROVEMENTS-2026-11-18.md §4）。
// 每条用例都对应一次真机误报：把"同一系列的另一款/另一代"当成同一个对象，就会拿别款的参数判视频说错。

test("sameIdentity：忽略大小写与空白，但不吞型号后缀/代次——X2 不是 X2 Pro、也不是 X20", () => {
  // 锁住的缺陷：规范化把 "X2 Pro" 压成 "X2" 之后，另一款的参数会被当成这一款的反驳证据
  assert.equal(sameIdentity("X2", "x 2"), true);
  assert.equal(sameIdentity("荣耀 WIN2", "荣耀win2"), true);
  assert.equal(sameIdentity("X2", "X2 Pro"), false);
  assert.equal(sameIdentity("X2", "X20"), false);
  assert.equal(sameIdentity("联想小新 2024", "联想小新 Air 2024"), false);
  assert.equal(sameIdentity("", "X2"), false);
  // identityKey 只去掉空白与标点，型号边界保留
  assert.equal(identityKey("荣耀 WIN2 Pro"), "荣耀win2pro");
});

test("findMentions：落在更长型号里的提及不算一次提及", () => {
  // 锁住的缺陷：子串匹配让 "X2" 命中 "X20"/"X2 Pro" 里的字符，"WIN2" 命中 "WIN RT2" 旁边的文字
  assert.deepEqual(findMentions("X2 的电池是5000mAh", "X2"), [{ index: 0, end: 2 }]);
  assert.deepEqual(findMentions("X2 Pro 的电池是6000mAh", "X2"), []);
  assert.deepEqual(findMentions("X20 的电池是5500mAh", "X2"), []);
  assert.deepEqual(findMentions("荣耀WIN RT2首发12070mAh电池", "荣耀WIN2"), []);
  assert.deepEqual(findMentions("", "X2"), []);
  assert.deepEqual(findMentions("X2 的电池", ""), []);
  assert.equal(hasMention("荣耀WIN2内置10100mAh电池", "荣耀WIN2"), true);
});

test("siblingMentions：只认与对象只差后缀的同族型号；X20 不是同族后缀", () => {
  assert.deepEqual(siblingMentions("X2 Pro 的电池是6000mAh", "X2"), [{ index: 0, text: "X2 pro" }]);
  assert.deepEqual(siblingMentions("X2 Max 与 X2 的对比", "X2"), [{ index: 0, text: "X2 max" }]);
  assert.deepEqual(siblingMentions("X20 的电池是5500mAh", "X2"), []);
  assert.deepEqual(siblingMentions("X2 的电池是5000mAh", "X2"), []);
});

test("normaliseAnchors：对象/型号是身份，年份/单位/条件是限定", () => {
  const anchors = normaliseAnchors(["2024年", "X2", { kind: "unit", quote: "mAh" }, { kind: "model", quote: "X20" }]);
  assert.deepEqual(anchors, [
    { kind: "year", quote: "2024年" },
    { kind: "entity", quote: "X2" },
    { kind: "condition", quote: "mAh" },
    { kind: "model", quote: "X20" },
  ]);
  assert.deepEqual(identityAnchors(["2024年", "X2", { kind: "model", quote: "X20" }]).map((a) => a.quote), ["X2", "X20"]);
  assert.deepEqual(scopeAnchors(["2024年", "X2"]).map((a) => a.quote), ["2024年"]);
  // 角色表：只有 entity/model 决定"是谁"
  assert.equal(ANCHOR_ROLES.year, "scope");
  assert.equal(ANCHOR_ROLES.model, "identity");
});

test("只同年份不能建立对象匹配：年份是限定，不是身份", () => {
  // 锁住的缺陷：把锚点里的年份当对象，于是"2024 款"和"2025 款"互相背书
  assert.deepEqual(identityAnchors([{ kind: "year", quote: "2024年" }]), []);
  assert.equal(sameIdentity("2024年", "2025年"), false);
  // 只有年份锚点时不做对象身份校验（结果只记 scope：出现/没出现）
  assert.deepEqual(bindQuote({ quote: "X20 2024年的电池是6000mAh", subject: "X20", anchors: [{ kind: "year", quote: "2024年" }] }), { ok: true, reason: null });
});

test("scopeMatch：出现=matched、来源写了另一个年份=mismatched、没写=unknown（审核 F05）", () => {
  assert.deepEqual(scopeMatch("2024年发布，电池 5000mAh", [{ kind: "year", quote: "2024年" }, { kind: "unit", quote: "mAh" }, { kind: "unit", quote: "克" }]), {
    matched: ["2024年"],
    mismatched: [],
    unknown: ["mAh", "克"],
  });
  // 来源明确写了另一个年份：是"讲的是另一个时点"，不是"缺条件"
  assert.deepEqual(scopeMatch("云港市2023年人口为280万人", [{ kind: "year", quote: "2024" }]), { matched: [], mismatched: ["2024"], unknown: [] });
  // 年份没写：保留 unknown，不自动认定一致
  assert.deepEqual(scopeMatch("云港市人口为280万人", [{ kind: "year", quote: "2024" }]), { matched: [], mismatched: [], unknown: ["2024"] });
});

test("bindQuote：subject 必须真在引文里；有对象锚点时还与锚点是同一个对象", () => {
  const entity = [{ kind: "entity", quote: "X2" }];
  assert.deepEqual(bindQuote({ quote: "X2 的电池是5000mAh", subject: "X2", anchors: entity }), { ok: true, reason: null });
  // 引文里根本没有这个对象
  assert.deepEqual(bindQuote({ quote: "电池是5000mAh", subject: "X2", anchors: entity }), { ok: false, reason: "quote_subject_mismatch" });
  // 引文里是另一款：X20 讲的是它自己的数据
  assert.deepEqual(bindQuote({ quote: "X20 的电池是6000mAh", subject: "X20", anchors: entity }), { ok: false, reason: "subject_mismatch" });
  // 大小写差异是同一个对象（比对键忽略大小写）
  assert.deepEqual(bindQuote({ quote: "荣耀WIN2内置10100mAh电池", subject: "荣耀win2", anchors: [{ kind: "entity", quote: "荣耀WIN2" }] }), { ok: true, reason: null });
  // 没有对象锚点时不做这一层（对象只由 subject 逐字出处决定）
  assert.deepEqual(bindQuote({ quote: "电池是5000mAh", subject: "电池", anchors: [] }), { ok: true, reason: null });
});

test("bindQuote：引文里出现同族另一款型号 → 整段不采信（顺序无关），多对象整段不因含 subject 就通过", () => {
  // 锁住的缺陷：一句里同时写了 X2 与 X2 Pro，指标归属不明时仍按 X2 采信
  const entity = [{ kind: "entity", quote: "X2" }];
  assert.deepEqual(
    bindQuote({ quote: "X2 的电池是5000mAh，X2 Pro 是6000mAh", subject: "X2", anchors: entity }),
    { ok: false, reason: "ambiguous_subject" },
  );
  // 审核 F01：竞争对象写在**前面**、跨分号/句号都不能因为"里面提到了 subject"就通过
  assert.deepEqual(
    bindQuote({ quote: "X2 Pro容量6000mAh，X2容量5000mAh", subject: "X2", anchors: entity, claimText: "X2的电池容量是5000mAh" }),
    { ok: false, reason: "ambiguous_subject" },
  );
  assert.deepEqual(
    bindQuote({ quote: "X2 Pro 的电池是6000mAh。X2 的电池是5000mAh", subject: "X2", anchors: entity, claimText: "X2的电池容量是5000mAh" }),
    { ok: false, reason: "ambiguous_subject" },
  );
});

test("bindQuote：标题提供对象、摘要提供参数（引文里没有对象名）时，指标在引文里才算同一对象", () => {
  const entity = [{ kind: "entity", quote: "荣耀WIN2" }];
  // 审核 §4.3：真正验证"标题辅助归属"的形态——quote 本身不写对象
  assert.deepEqual(
    bindQuote({ quote: "内置10100mAh电池 支持66W快充", subject: "荣耀WIN2", anchors: entity, claimText: "荣耀WIN2的电池容量是10100mAh", title: "荣耀WIN2上手评测" }),
    { ok: true, reason: null, basis: "title" },
  );
  // 指标不在引文里：归属不成立
  assert.deepEqual(
    bindQuote({ quote: "支持66W快充", subject: "荣耀WIN2", anchors: entity, claimText: "荣耀WIN2的电池容量是10100mAh", title: "荣耀WIN2上手评测" }),
    { ok: false, reason: "quote_subject_mismatch" },
  );
  // 标题里也没有这个对象：不成立
  assert.deepEqual(
    bindQuote({ quote: "内置10100mAh电池", subject: "荣耀WIN2", anchors: entity, claimText: "荣耀WIN2的电池容量是10100mAh", title: "两款手机对比" }),
    { ok: false, reason: "quote_subject_mismatch" },
  );
});

// ---- 分句绑定（PLAN-EVAL-V1-2026-11-25 §18/§19）：事件日期、增长比较、分组披露 ----
// 三条规则都来自冻结回放里的真实缺陷：把限定挪到了另一分句、另一事件或另一组。
// 每个缺陷都配一组相邻正例（同样形状、这次应该放行）和一组真正的反证。

const landingClaim = "登月的时间是 1969 年 7 月 16 日";
const launchQuote = "1969年7月16日,搭载着阿波罗11号飞船的土星5号火箭全速升空。";
const landingQuote = "1969年7月16日,阿波罗11号的登月舱在静海着陆。";

test("事件日期：同一天绑给升空就不是「登月」的证据，同一个日期上的着陆才放行", () => {
  // 锁住的缺陷：Y6SXNZ8D/C1 用「7月16日升空」给「登月时间是7月16日」投了支持票。
  for (const stance of ["support", "contradict"]) {
    assert.deepEqual(clauseGaps({ claimText: landingClaim, quote: launchQuote, stance }), { reason: "event_date_mismatch", gap: null, uncovered: [] }, stance);
  }
  // 相邻正例：同一水平上的动作族（着陆）绑到同一天 → 这条规则不干预
  assert.deepEqual(clauseGaps({ claimText: landingClaim, quote: landingQuote, stance: "support" }), { reason: null, gap: null, uncovered: [] });
  // 中文数字写法同样是同一个日期（「一九六九年七月十六日」）
  assert.equal(clauseGaps({ claimText: "登月的时间是一九六九年七月十六日", quote: launchQuote, stance: "support" }).reason, "event_date_mismatch");
});

test("事件日期：真正的反证是同一动作族绑到另一个可比日期，时区依据下的 ±1 天不算", () => {
  // 同一件事（登月舱着陆）写的是另一天：可以反驳，但不能拿来支持原句的日期。
  const otherDay = "1969年7月20日,阿波罗11号的登月舱在静海着陆。";
  assert.deepEqual(clauseGaps({ claimText: landingClaim, quote: otherDay, stance: "contradict" }), { reason: null, gap: null, uncovered: [] });
  assert.equal(clauseGaps({ claimText: landingClaim, quote: otherDay, stance: "support" }).reason, "event_date_mismatch");
  // 并列多事件：另一个分句里的着陆不能转给这一句的 7 月 16 日（支持不成立），但可以作为反证。
  const parallel = "1969年7月16日,土星5号升空;7月20日,阿波罗11号登月舱着陆。";
  assert.equal(clauseGaps({ claimText: landingClaim, quote: parallel, stance: "support" }).reason, "event_date_mismatch");
  assert.deepEqual(clauseGaps({ claimText: landingClaim, quote: parallel, stance: "contradict" }), { reason: null, gap: null, uncovered: [] });
  // 材料给了时区依据：差一天是同一次着陆的不同时区写法，不能据此反驳。
  const claim20th = "登月时间是1969年7月20日";
  assert.equal(clauseGaps({ claimText: claim20th, quote: "1969年7月21日(北京时间),登月舱在静海着陆。", stance: "contradict" }).reason, "event_date_mismatch");
  assert.equal(clauseGaps({ claimText: claim20th, quote: "1969年7月21日,登月舱在静海着陆。", stance: "contradict" }).reason, null);
});

test("增长比较：断言说「比某一年增长」，材料必须落在同一比较基期上", () => {
  // 锁住的缺陷：NYST8ZRA/C1 用「2024年全年……比上年增长5.0%」（基期 2023）给「比2019年增长5.0%」投了支持票。
  const claim = "国内生产总值是一百三十四万九千零八十四亿元比二零一九年增长百分之五点零";
  const quote = "初步核算,2024年全年,国内生产总值1349084亿元,按不变价格计算,比上年增长5.0%。";
  assert.deepEqual(clauseGaps({ claimText: claim, quote, stance: "support" }), { reason: null, gap: "base_period", uncovered: ["比二零一九年增长百分之五点零"] });
  assert.equal(clauseGaps({ claimText: claim, quote, stance: "contradict" }).reason, "base_period_mismatch");
  // 相邻正例：同一基期（2024 报告期的「比上年」就是 2023）→ 不干预
  assert.deepEqual(clauseGaps({ claimText: "国内生产总值是1349084亿元比二零二三年增长百分之五点零", quote, stance: "support" }), { reason: null, gap: null, uncovered: [] });
  assert.deepEqual(clauseGaps({ claimText: "国内生产总值是1349084亿元比2019年增长5.0%", quote: "2024年全年国内生产总值1349084亿元,比2019年增长5.0%。", stance: "support" }), { reason: null, gap: null, uncovered: [] });
  // 基期不明（只写增速、报告期也没写）：既不能支持这句基期，也不能反驳
  assert.deepEqual(clauseGaps({ claimText: claim, quote: "国内生产总值1349084亿元,增长5.0%。", stance: "support" }), { reason: null, gap: "clause", uncovered: ["比二零一九年增长百分之五点零"] });
  assert.equal(clauseGaps({ claimText: claim, quote: "国内生产总值1349084亿元,增长5.0%。", stance: "contradict" }).reason, "clause_uncovered");
});

test("分组披露：罗列组名只给一个合计值时两个方向都不计票，逐组各有数值才可反驳", () => {
  // 锁住的缺陷：XRAAK9M8/C2 用「七大流域…断面比例为92.4%」反驳「只给了全国合计数、没有按流域拆开」。
  const claim = "公报只给了全国合计数没有按流域拆开";
  const shared = "从主要江河水质状况来看,1—12月,长江、黄河、珠江、松花江、淮河、海河、辽河等七大流域及西北诸河、西南诸河和浙闽片河流水质优良(Ⅰ—Ⅲ类)断面比例为92.4%";
  for (const stance of ["support", "contradict"]) {
    assert.equal(clauseGaps({ claimText: claim, quote: shared, stance }).reason, "cross_group_aggregate", stance);
  }
  // 真正的反证：同一指标逐流域各有数值
  assert.deepEqual(clauseGaps({ claimText: claim, quote: "分流域看,长江流域为93.1%、黄河流域为90.2%、珠江流域为91.5%。", stance: "contradict" }), { reason: null, gap: null, uncovered: [] });
  // 相邻正例：材料自己说只给了合计、没有分列
  assert.deepEqual(clauseGaps({ claimText: claim, quote: "公报仅公布了全国合计，未分流域列出。", stance: "support" }), { reason: null, gap: null, uncovered: [] });
  // 对照：摘要只提全国合计（缺项不能推出「从未分列」）
  assert.equal(clauseGaps({ claimText: claim, quote: "2024年全国地表水优良断面比例为90.4%。", stance: "support" }).reason, "clause_uncovered");
  // 这条规则只对分组披露类断言生效：普通指标断言照旧
  assert.deepEqual(clauseGaps({ claimText: "长江流域的断面比例超过九成", quote: shared, stance: "support" }), { reason: null, gap: null, uncovered: [] });
});

test("bindQuote：分句绑定不采信标题里的动作与年份，也不把别的分句的动作转给这一句", () => {
  const anchors = [{ kind: "entity", quote: "阿波罗11号" }];
  // 标题写了「登月始末」，引文仍只讲升空：标题只能消解对象
  assert.deepEqual(
    bindQuote({ quote: launchQuote, subject: "阿波罗11号", anchors, claimText: landingClaim, title: "阿波罗11号登月始末", stance: "support" }),
    { ok: false, reason: "event_date_mismatch" },
  );
  // 同一个标题 + 同一天的着陆：放行
  assert.deepEqual(
    bindQuote({ quote: landingQuote, subject: "阿波罗11号", anchors, claimText: landingClaim, title: "阿波罗11号登月始末", stance: "support" }),
    { ok: true, reason: null },
  );
});

