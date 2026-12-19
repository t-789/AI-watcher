import legacySources from "../../config/fact-verification/legacy-sources.json" with { type: "json" };

// 契约 §1：常量集中在此文件，其他模块一律 import，禁止散落魔法数。

export const PORT = 3789;
export const SCHEMA_VERSION = 1;
export const PROFILE_ID = "local-default";

// 固定主题表，K = 10；无法判断时 topics 为空数组（未知），不强行归类。
export const TOPICS = ["tech", "science", "game", "anime", "film_tv", "music", "study", "life", "sports", "news"];

export const TOPIC_LABELS = {
  tech: "科技·AI·数码",
  science: "科学·科普",
  game: "游戏",
  anime: "动画·二次元",
  film_tv: "影视·剧集",
  music: "音乐",
  study: "学习·考试·求职",
  life: "生活·美食·旅行",
  sports: "体育·健身",
  news: "时事·社会·财经",
};

export const WINDOW_DAYS = 7;

// 演示用阈值（不是学术标准；alerts[].thresholds_used 原样披露，界面必须照抄）。
export const THRESHOLDS = {
  minExposure: 20,
  minKnownTopicRatio: 0.6,
  minBehavior: 10,
  outputConcentrationEntropy: 0.45,
  gapDistance: 0.3,
  repeatRate: 0.35,
  topSourceShare: 0.4,
  narrowingEntropyDrop: 0.1,
  topDomination: 0.2,
};

export const DAY_MS = 86400000;
export const RING_CAPACITY = 64;
export const ROUND_DIGITS = 4;
export const ALERT_EVIDENCE_LIMIT = 5;

export const PAGE_CONTEXTS = ["home", "video_related", "search"];

export const INTENT_MODES = ["relax", "learn_event", "skill", "exam", "cure"];

// 无关键词命中时 parseGoalText 的兜底先验（关键词命中时只作很弱的偏置）。
export const INTENT_PRIORS = {
  relax: { game: 0.3, anime: 0.25, film_tv: 0.2, music: 0.15, life: 0.1 },
  learn_event: { news: 0.4, science: 0.3, tech: 0.3 },
  skill: { study: 0.4, tech: 0.4, science: 0.2 },
  exam: { study: 0.7, science: 0.3 },
  cure: { life: 0.4, music: 0.3, film_tv: 0.3 },
};

export const INTENT_EXPLORATION = { relax: 0.4, learn_event: 0.7, skill: 0.6, exam: 0.3, cure: 0.5 };

// 行为权重（计划书 §6.4，待校准的设计参数）：同一会话同一内容取最大值，不累加；负反馈不进归一化。
export const BEHAVIOR_WEIGHTS = { open: 1, watch: 1, like: 2, coin: 2, favorite: 3, search: 2 };
export const NEGATIVE_ACTIONS = ["scroll_past"];
export const WATCH_RATIO_FALLBACK = 0.5;

export const GOAL_KEYWORDS = {
  tech: ["ai", "人工智能", "大模型", "芯片", "数码", "显卡", "编程", "代码", "软件", "算法", "工具", "手机", "相机"],
  science: ["科学", "科普", "物理", "化学", "生物", "天文", "实验", "数学", "统计", "论文", "知识", "冷知识"],
  game: ["游戏", "手游", "端游", "攻略", "电竞", "steam", "主机", "开黑", "抽卡"],
  anime: ["动漫", "番剧", "二次元", "动画", "漫画", "cos", "声优"],
  film_tv: ["电影", "剧集", "电视剧", "综艺", "纪录片", "影视", "追剧", "影评"],
  music: ["音乐", "歌单", "专辑", "演唱会", "翻唱", "bgm", "乐器", "编曲"],
  study: ["学习", "考试", "考研", "四六级", "复习", "课程", "真题", "期末", "作业", "求职", "面试", "实习", "笔记"],
  life: ["生活", "美食", "旅行", "做饭", "vlog", "日常", "探店", "租房", "露营"],
  sports: ["体育", "健身", "篮球", "足球", "跑步", "训练", "比赛", "nba", "羽毛球"],
  news: ["新闻", "时事", "财经", "社会", "股票", "政策", "国际", "热点", "事件"],
};

// 目标解析按"分句等权"合并：一句话里出现多个意图时，每个分句贡献一份分布，
// 不允许最后出现的那个关键词把整句吃掉（旧实现按全句命中计数，会让"放松身心+了解时事"塌陷成单一主题）。
export const GOAL_KEYWORD_WEIGHT = 1;
// 同一分句里同一主题命中多个近义词的额外加分（封顶见 GOAL_KEYWORD_HIT_CAP），避免"知识/小知识"线性放大。
export const GOAL_KEYWORD_EXTRA = 0.15;
export const GOAL_KEYWORD_HIT_CAP = 2;
// 意图先验在分句内的权重倍数：分句没有关键词命中时直接用先验，因此不再是被 1.0 关键词压掉的陪衬。
export const INTENT_PRIOR_WEIGHT = 1;
export const GOAL_MIN_TOPIC_WEIGHT = 0.05;
// 目标主题上限：避免画像里塞进一堆 5% 的碎片。
export const GOAL_TOPIC_LIMIT = 4;

// 「放松」是正当目标（用户裁决），不是噪声：命中 relax 意图或文本出现放松类词时，
// 为这组主题保留固定份额，避免模型把它整块丢掉。组内比例固定，保证可复现。
export const RELAX_GROUP = ["game", "anime", "film_tv"];
export const RELAX_GROUP_WEIGHT = 0.4;
export const RELAX_GROUP_RATIO = { game: 0.5, anime: 0.3, film_tv: 0.2 };
export const RELAX_INTENT_RE = /放松|轻松|休息|解压|消遣|休闲|娱乐|摸鱼|打发时间/;

// 环形队列表（RingWindow）的计数键前缀：同一张计数表同时维护主题权重、主题出现次数、来源次数。
export const COUNTER_PREFIX = { topicWeight: "tw:", topicCount: "tc:", source: "src:" };

// ---- 字幕 / 观看覆盖（契约 §11）与内容核验（docs/VERIFY-SPEC.md）----
// 只记录用户屏幕上真实显示过的字幕；这些上限是防御性的，不是产品口径。
export const TRANSCRIPT = {
  maxLineChars: 200, // 单句字幕上限
  maxSegmentsPerIngest: 120, // 一次上报最多带多少句
  maxSegmentsPerContent: 2000, // 一条内容最多存多少句
  maxIntervals: 200, // 观看区间最多存多少段（合并后）
  mergeGapSeconds: 1.5, // 相邻观看区间间隔不超过它就合并（对应 1 秒采样节拍）
};

// 核验门控：只有"事关对错"的内容才值得核验。阈值全部是待校准的设计参数。
export const VERIFY = {
  // 来源策略/立场校验规则变了就升级：旧结论不再算 fresh()，不能参与自动提示，要重新核验。
  // 2026-11-18e：案件名叠字漏字的有限佐证匹配；旧结论进入重核候选。
  // 2026-11-25a：分句级绑定（事件日期绑动作、增速绑比较基期、分组披露须逐组数值）。
  // 2026-11-27a：预测引文护栏、同阶段修订反驳放行、邻句上下文与条件分离、口播数字与反驳单位绑定。
  // 2026-11-27c：补充长整数/千分位空格分组绑定、均值 vs 时点口径冲突与目标达成复合句证据缺口校验。
  // 2026-11-29a：v2 评测前来源名单轻量修订（补齐中央机关/国家标准库/厂商官网/国际组织，清理 tier-2 冗余子域，3dmgame/ali213 归入三档）。
  // 2026-12-08a：扩宽一级/二级来源目录（补齐部委/国际组织/学术期刊/主流媒体与同源子域，今日头条按 attribution:true 纳管），优化出处正则与截断前出处提取。
  // 规则变了就不能让旧票以新外观展示：旧结论不再算 fresh，进入重核候选，也不参与自动提示。
  // 2026-12-17c：多学科教材/科研/课程平台来源分类（textbook / science_ref / course_platform）。
  // 2026-12-17d：中英跨语言学术主体绑定（en_aliases）与中文非型号近义主体软匹配。
  // 2026-12-18a：Knowledge Track 语义 Judge、双轨分流与视频结束收尾核验；旧结论进入重核。
  // 2026-12-18b：泛化分轨（元数据不再推升 knowledge）、辟谣纠偏结论补抽、Knowledge 支持缺口护栏与 assessment 优先文案。
  // 2026-12-18c：二轮改写优先于 query_en 兜底、正文补查跨轮放行、健康/医学科普分轨补齐、Tier 2 英文相关性与权威医学/辟谣来源补充。
  // 2026-12-18d：单源反驳二轮补第二独立源（single_contradict）、双语二轮路由/首轮防稀释、官方健康来源系统扩容。
  // 2026-12-19a：Slot 轨道同主体/同非空指标/同显式时间口径的明确数值冲突可确定性判反驳（numeric_conflict），
  //              15% 近似容差、分项排除、1-to-1 繁简与受控并列国别/欧盟机构别名归一。旧结论进入重核。
  sourcePolicyVersion: "2026-12-19a",
  // 全局黑名单已移除，由各护航模式 VERIFY_PROFILES[mode].gate.eligibleTypes 分层控制。
  eligibleTypes: ["资讯", "教程", "评测"],
  eligibleTopics: ["news", "science", "tech", "study"],
  // 输入进度策略版本：进度确认规则变了就升级，旧版本确认的进度按"待重核"处理（PLAN-VERIFY-IMPROVEMENTS §5.3）
  inputPolicyVersion: "2026-11-18a",
  manualTestLimit: null, // null = 按护航档位额度；手动测试批次可设正整数上限（不再写死 20）
  maxClaims: 3, // 每轮最终核验的断言上限
  candidateClaims: 8, // 抽取阶段先宽松召回多少条候选，再由 selector 选 ≤maxClaims 条
  maxTranscriptChars: 12000, // 送去抽断言的字幕总长上限（送整条视频的已采集字幕；真实视频通常几千字）
  minTranscriptChars: 40, // 字幕少于这个长度，断言只能来自标题/简介
  // 视频播放结束收尾核验（设计 §E2）：放宽新字数门槛、覆盖率兜底与 24h 一次上限。
  endedMinNewChars: 25,
  endedMinCoverageRatio: 0.85,
  // 档位聚合阈值（docs/VERIFY-SPEC.md，取向：严）。后期按实测调整，改这里即可，同步改 SPEC。
  thresholds: {
    minIndependentSupport: 2, // consistent 需要的独立有效支持来源数
    minIndependentContradict: 2, // contradicted 需要的独立有效反驳来源数
    maxJudgedSources: 6, // 每条断言最多送去判断的来源数
    maxSupplementarySources: 3, // 字面未命中和截断候选只补空位
    maxRelatedLinks: 5, // 只作相关链接展示的来源数
    similarityJaccard: 0.6, // 标题+摘要相似度达到它视为同一篇转载
    staleDays: 365, // 所有有效来源都早于此天数 → 提示来源较旧
  },
  staleKinds: ["number", "event", "time"],
  // 我们自己写的文案里不得出现的定性词（来源原文与断言原句的引用不受限）
  bannedWords: ["虚假", "谣言", "错误", "造谣", "不实", "假的", "假新闻", "骗局", "欺骗"],
};

// 单 Agent 核验的搜索计划与有界补查（docs/PLAN-AGENT-SEARCH.md §3–§4）。
// 预算全部在代码里执行：模型只能提"改写查询"这类动作，能不能做由这里的上限和期限决定。
// 全部是待评测校准参数；改这里必须同步 docs/VERIFY-SPEC.md 与诊断里的实际值。
export const VERIFY_PLAN = {
  version: "1",
  maxQueryChars: 60, // 与旧 query 同口径：按完整词截断
  maxQuestionChars: 120,
  maxEvidenceChars: 80,
  maxAnchors: 6, // 每条断言最多几个对象/限定锚点
  maxDeferred: 10, // 每条内容最多保留多少条待解析记录（指代/缺条件）
  maxDeferredPerRound: 3, // 单轮最多接受多少条，防模型一次性倾倒
  budgets: {
    maxExternalRequestsPerRound: 6, // 所有断言合计的真实外部检索请求（兜底、改写都算）
    maxExternalRequestsPerClaim: 2, // 首次 + 合并后 1 次（复合断言的各子项共用这一份额度）
    maxRefinesPerClaim: 1, // 每条断言最多改写 1 次，改写后不再循环
    maxSubfactsPerClaim: 4, // 复合断言最多拆成多少个子项分别核验，防止一项吃空整轮预算
    maxModelCallsPerRound: 12, // 逻辑调用（含缓存命中）：规划 1 + 每断言判断 ≤2
    maxConfirmCallsPerRound: 8, // 反驳二阶段复核独立余量：常规模型预算用尽也不静默吞掉已命中的反驳票
    roundDeadlineMs: 120000, // 整轮总期限；超时终止新请求并取消在途
  },
};

export const VERIFY_MODES = Object.freeze(["light", "standard", "guardian"]);

export const VERIFY_PROFILES = Object.freeze({
  light: Object.freeze({
    mode: "light",
    gate: Object.freeze({
      eligibleTopics: Object.freeze(["news", "science"]),
      eligibleTypes: Object.freeze([...VERIFY.eligibleTypes]),
      excludedTypes: Object.freeze(["课程"]),
      strictTypeTopics: Object.freeze([]),
    }),
    schedule: Object.freeze({
      fraction: 0.25,
      min_seconds: 60,
      max_seconds: 180,
      cooldown_ms: 90000,
      min_new_chars: 180,
      auto_daily_limit: 6,
    }),
    budget: Object.freeze({
      maxClaims: 2,
      preferredStrategy: "legacy",
      allowBodyFetch: false,
      maxExternalRequestsPerRound: 4,
    }),
    popup: Object.freeze({
      enabled: false,
      auto_open_assessments: Object.freeze([]),
      min_contradict_for_popup: null,
    }),
    ui: Object.freeze({
      card_style: "compact",
      default_expand_alerts: false,
      plain_copy: false,
      linked_text_size: "standard",
    }),
  }),
  standard: Object.freeze({
    mode: "standard",
    gate: Object.freeze({
      eligibleTopics: Object.freeze(["news", "science", "tech", "study"]),
      eligibleTypes: Object.freeze(["资讯", "教程", "评测", "观点", "vlog"]),
      excludedTypes: Object.freeze(["课程"]),
      strictTypeTopics: Object.freeze([]),
    }),
    schedule: Object.freeze({
      fraction: 0.2,
      min_seconds: 30,
      max_seconds: 180,
      cooldown_ms: 60000,
      min_new_chars: 120,
      auto_daily_limit: 6,
    }),
    budget: Object.freeze({
      maxClaims: 3,
      preferredStrategy: null,
      allowBodyFetch: null,
      maxExternalRequestsPerRound: 6,
    }),
    popup: Object.freeze({
      enabled: true,
      auto_open_assessments: Object.freeze(["strong_contradict", "conflicting"]),
      min_contradict_for_popup: 2,
    }),
    ui: Object.freeze({
      card_style: "standard",
      default_expand_alerts: false,
      plain_copy: false,
      linked_text_size: "standard",
    }),
  }),
  guardian: Object.freeze({
    mode: "guardian",
    gate: Object.freeze({
      eligibleTopics: Object.freeze(["news", "science", "tech", "study", "life"]),
      eligibleTypes: null,
      excludedTypes: Object.freeze(["课程"]),
      strictTypeTopics: Object.freeze([]),
    }),
    schedule: Object.freeze({
      fraction: 0.12,
      min_seconds: 20,
      max_seconds: 90,
      cooldown_ms: 45000,
      min_new_chars: 80,
      auto_daily_limit: 6,
    }),
    budget: Object.freeze({
      maxClaims: 4,
      preferredStrategy: "agent",
      allowBodyFetch: true,
      maxExternalRequestsPerRound: 8,
    }),
    popup: Object.freeze({
      enabled: true,
      auto_open_assessments: Object.freeze(["strong_contradict", "weak_contradict", "conflicting"]),
      min_contradict_for_popup: 1,
    }),
    ui: Object.freeze({
      card_style: "guardian",
      default_expand_alerts: true,
      plain_copy: true,
      linked_text_size: "large",
    }),
  }),
});

// 观看时长的客观描述（ARCHITECTURE §5.4）。都是演示值，未经真实数据校准（OPEN-QUESTIONS A3）。
export const DWELL = Object.freeze({
  shortSeconds: 10, // 播放不足这么多秒的视频单独计数
  gapMs: 30 * 60 * 1000, // 相邻两次访问间隔不超过它，算同一段连续浏览
  minVideos: 5, // 窗口内少于这么多个有播放记录的视频，不描述
});

// 画像文案口径（ARCHITECTURE §5.3，2026-11-09 组内决定）：只客观描述分布、不评价用户行为。
// 我们自己写的提醒文案、以及模型写的叙述 / 建议，都不得出现这些短语；模型输出命中即丢弃该字段（不改写）。
export const PROFILE_TONE = Object.freeze({
  bannedPhrases: Object.freeze([
    "沉迷", "上瘾", "成瘾", "失控", "自控", "被控制", "被操控", "操纵", "浪费时间", "信息茧房",
    "你应该", "你必须", "不要再", "别再", "别只", "刻意",
  ]),
});

// 来源分级（SPEC §10，初版，待校准）。按完整主机名做「最长后缀」匹配，表外一律档位 4。
export const SOURCE_TIERS = legacySources.tiers;
export const VENDOR_SITES = legacySources.vendors;
export const SOURCE_PUBLISHERS = legacySources.publishers;

// ---- 外部检索（src/server/search.js，docs/PLAN-VERIFY.md 阶段 2）----
// 线上服务只走博查。searxng 数值保留给历史缓存回放和兼容测试，不作为运行时配置。
export const SEARCH = {
  timeoutMs: 8000,
  // 博查按累计充值分档限速（docs/IDEAS.md §3）：免费档 1 QPS / 30 QPM / 1000 次每天；累计充值 ¥10 起 5 QPS / 200 QPM / 10000 次每天
  minIntervalMs: { searxng: 3000, bocha: 500 },
  // 我们自己的成本闸门：按项目套餐估算，博查 1000 次约 ¥3.6，DeepSeek 补查按官方独立计费。可用 env SEARCH_DAILY_BUDGET 覆盖，
  // 0 = 不限（研发/评测期），负数与非数字按默认值处理。
  dailyBudget: { searxng: 500, bocha: 1000 },
  // 服务商级熔断（博查官方错误码，docs/archive/README.md 中的博查资料）：密钥无效停 1 小时；频率超限只停 1 分钟
  // quota_exhausted（403/402 余额不足）不熔断：充值/过 0 点后下一次调用即可恢复，不设 1 小时封锁
  providerBlockMs: { auth_failed: 60 * 60 * 1000, rate_limited: 60 * 1000 },
  cacheTtlMs: 3 * DAY_MS,
  maxResults: 8,
  // 博查的 snippet 只有 100 字而 summary 平均 568 字（实测 28 条）：截到 200 字会丢掉约 65% 的证据，所以放到 600
  snippetMaxChars: 600,
  minRelevance: 0.2, // 查询词与标题+摘要的重合度低于它的结果丢弃（真机：相关页在长查询下常只有 0.25，垃圾页 ≤0.12）
  minFullTerms: 1, // 且至少要有这么多个查询词在标题+摘要里整词命中（挡住只靠"部分字符重合"蒙混过关的词条）
  maxQueryChars: 80,
  breaker: { captchaMs: 60 * 60 * 1000, rateLimitMs: 3 * 60 * 1000 }, // 历史 SearXNG 兼容参数
  // SearXNG 引擎白名单。组内约定：不用 Google 系（对爬虫敏感）；搜狗(崩溃)、DuckDuckGo(一直验证码)已剔除。
  engines: ["baidu", "bing", "360search", "brave", "wikipedia"],
};

// ---- 网页正文补查（src/server/search.js 的 createPageReader，docs/PLAN-VERIFY-EVIDENCE-IMPL.md §2.4）----
// 试验预算：全部可被 createPageReader 的 limits 覆盖；跳转上限是硬上限，limits 只能往小调。
export const FETCH = {
  maxBodyBytes: 512 * 1024, // 响应体上限：超了立刻中断读取，记 too_large，不先读满再判断
  maxRedirects: 3, // 跳转次数上限，每次跳转都要重新校验地址
  timeoutMs: 8000, // 单次读取的总期限（含 DNS 解析与所有跳转）
  maxParagraphs: 40, // 交给模型的正文段落数上限
  maxParagraphChars: 600, // 单段字符上限
  minParagraphChars: 12, // 短于此的碎片（按钮文字、导航残留）丢弃
  maxPagesPerRound: 4, // 每轮最多读取 4 页（与 standard 3 条 / guardian 4 条断言匹配；失败页不占有效页预算）
  maxAttemptsPerRound: 8, // 每轮正文读取尝试总次数上限（失败页也算，防失控）
  maxAttemptsForClaim: 3, // 单条断言的正文读取尝试上限（跨两次检索共享）
  cacheTtlMs: 10 * 60 * 1000, // 同一 URL 的正文在 10 分钟内复用，不再发请求
  evidencePolicyVersion: 3, // 立场缓存键里的策略版本：正文补查预算、英文定位与学术摘要抽取规则变化后升
};
