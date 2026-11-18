# 核验口径（VERIFY-SPEC）

> 状态：**已确认（2026-11-06 组内）**：5 档、分类标准无异议；聚合规则**从严**（触发弹窗就代表我们很有把握）；阈值后期按实测调整。阶段 3 → 4 按 `docs/PLAN-VERIFY.md` 实施，阶段 5（浮层）另行。  
> 已实现：门控（§3）、断言抽取（§4）、检索适配器（§5）。本文新定的是：立场判断（§6）、档位聚合（§7）、文案（§8）、打扰策略（§9）、来源分级（§10）。  
> 标"待校准"的数字是设计参数，评测集建好后再调；**调整时必须同步改本文和 `thresholds_used`**。

## 0. 一句话原则

**AI 只负责"读"，代码负责"判"。** 模型只做两件事：抽出可核验的断言、逐个来源判断它对这条断言是支持/反驳/无关；最终给哪一档、要不要打扰用户，全部由确定性代码按本文规则决定，可单测、可复现、可原样展示阈值。

## 1. 总流程

```
视频 ──门控(代码)──▶ 断言抽取(LLM) ──子串校验(代码)──▶ 检索(search.js) ──▶ 立场判断(LLM)
                                                                              │
 浮层 ◀── 固定文案模板(代码) ◀── 档位聚合(代码，aggregateVerdict) ◀── 来源去重+分级(代码)
```

每条断言各走一遍，每轮最多 3 条，按重要性、具体性和可查证性选取，不优先数字，也不强凑类型（`VERIFY.maxClaims`）。

## 2. 档位（5 档）

| 档位 id            | 用户看到的文案                        | 主动弹出？         |
| ---------------- | ------------------------------ | ------------- |
| `contradicted`   | 检索到的来源与视频中的这句说法不一致             | **是**         |
| `partially_off`  | 这句说法与来源部分一致，但有出入（数字 / 时间 / 范围） | **是**（可被用户关掉） |
| `undetermined`   | 没有检索到足够的独立来源，无法判断              | 否，点开才看到       |
| `consistent`     | 检索到的来源与视频中的这句说法一致              | 否，点开才看到，附相关链接 |
| `not_applicable` | 这类内容不做事实核验（娱乐 / vlog / 观点等）    | 否             |

硬规则：

- **不得出现"虚假""谣言""错误""造谣""不实""假的"等定性词**（`check-extension.mjs` 与单测各锁一道）。只能说"检索到的来源与……不一致"。
- **每条结论必须带具体来源链接（带标题）、检索时间、依据范围**（§8）。
- **"搜不到"只能落在 `undetermined`**，绝不推出"错"。

### 2.1 为什么没有 `incomplete`（"信息不完整"）

原设想是"这件事还有别的角度视频没讲，提示一下"。去掉的理由：

1. **没有对照物，最容易编。** 其他档位都是"这句话 vs 来源"的比对；"不完整"是"来源里有、视频里没有"，需要对整件事有完整理解，而我们只有几条检索摘要。让模型判断"漏了什么"，就是让它凭印象补。
2. **边界讲不清。** 两类"没讲全"性质不同：
   - 漏了**会改变理解的关键事实**（如视频说"裁员 1000 人"，完整报道是"同时在别处新招 800 人"）——这是真问题；
   - 只是**范围没覆盖**（视频说 App 在 Mac 上表现好，没提 Windows，而 Windows 上也好）——不构成问题，否则几乎所有视频都会触发，因为没有视频能讲完所有方面。  
     机器很难可靠地区分这两类。
3. **误报成本高。** 它最容易变成"你说得对，但我觉得你漏了"，用户会觉得被指指点点。

**替代做法（边界规则，写给立场判断用）**：

- 来源**没提到**这条断言 → `irrelevant`，**绝不**当作反驳；
- 只有来源**明确陈述了与断言不相容的内容**才算 `contradict`；
- 视频说的是笼统结论、而来源里有明确反例（如"表现良好" vs "Windows 上严重卡顿"）→ 反例是 `contradict`，差异类型记 `scope`，聚合后落 `partially_off`；
- **事件完整性**（"这件事还有这几个角度的报道"）做成**独立的推荐功能**，用户点开才看到，不挂在核验结论上、不带"视频不完整"的评价（见 `docs/IDEAS.md` §4）。

## 3. 门控（已实现，`src/core/verify.js`）

- 内容类型 ∈ {资讯, 教程, 评测} 且主题含 {news, science, tech, study} 之一 → `eligible`；
- 内容类型 ∈ {娱乐, vlog, 观点}，或主题都不在表内 / 未知 → `not_applicable`；
- 还没打标 → `pending`；旧数据没有 `content_type` → 只按主题放行，`reason` 里写明。

### 3.1 内容类型的判定定义（2026-11-16 补）

`content_type` 由打标给出，六类的判定写在 `ai.js` 的 `LABEL_SYSTEM_PROMPT`（提示词版本 `v2`）。补定义的原因：v1 只给了枚举名，"情绪激烈的时事评论"被大量判成「观点」——实测主题落在可核验范围（news/tech/science/study）的 218 条里有 **61 条（28%）** 是「观点」，其中多是围绕真实事件的转述与追问，恰恰是最该核验的那类。

v2 的判定口径：**看内容主体在做什么，不看语气、不看标题党程度**——转述/报道/评论已发生的新闻、政策、数据、事件（含时事评论与社媒评）算「资讯」；只有主体确实是作者主张、预测或价值判断，且**没有**可供外部核对的具体事实时才算「观点」。提示词版本进 `labelCacheKey`，规则一变旧标注自动失效并被重新入队（`annotation.prompt_version` 与当前版本不一致即视为待标）。

同一批数据、同一模型、只换提示词的对照（真实调用，2026-11-16）：标题「11.16全网炸锅！央M怒批…年轻人开始摆烂…」→ 改前 `观点` / `not_applicable`，改后 `资讯` / `eligible`。**这是单条对照，不是准确率评测。**

### 3.2 用户手动越过门控（2026-11-16）

门控本身不放宽，但用户可以**主动**核验一条被判为不可核验的内容：

- 只有手动触发能越过（`POST /api/verify {override_gate:true}` 且 `trigger=manual`）；自动轮次永远走门控，服务端直接忽略该参数。
- 这样得到的结论带 `gate_override: true`，轮次也带；`peek` 的 `gate.status` 仍然是 `not_applicable`（门控判定不变，只是这一轮被用户越过）。
- `gate_override` 的结论**永不进入自动弹窗**：`pickPopup` 在挑选前先过滤掉它们，自动展开的限额与去重规则不变。
- 浮层只在 `not_applicable` 的页面给一个安静的「手动核验」入口，不自动启动、不自动展开、不产生徽标数字；卡片里写明"这类内容默认不做核验，你点了才会查"。

## 4. 断言（已实现，`ai.js` 的 `extractClaims`）

- 只抽可被外部核对的具体陈述：数字 / 时间 / 事件 / 因果 / 引用（`kind`）；观点、预测、评价不抽；残句（<8 字）与开场白不抽。
- `text` 必须是来源（标题 / 简介 / 热评 / 屏幕上显示过的字幕）的**逐字子串**，否则整条丢弃；每轮最多 3 条，按重要性、具体性和可查证性选取，不优先数字，也不强凑类型。
- 来源是字幕时，时间戳 `t` 由服务端回填；只看过一部分时 `basis=partial_transcript`，如实说明"断言只基于你看过的部分"。
- **公认常识不花检索（2026-11-16）**：选择器在同一次调用里额外回答 `skipped_known`——**模型用已有知识就能确定、查了也只会查到同一套解释的常识/教科书级机理**（例：「地下水溶解岩层矿物质，所以味道苦咸」）。这类断言**不检索**，记为待解析 `reason=common_knowledge`（面板一行"有 N 句是公认常识，未做检索"），不产生档位、不计 tabs、不参与自动展开。
  代码侧三道护栏（模型的自信心不能直接当结论）：①**含数字/年份/百分比的句子一律不许以"常识"为由跳过**（`hasCheckableQuantity`，那正是最该核的一类）；②同一条既被 `picked` 又被标成常识时以 `picked` 为准；③**被拒绝的常识跳过不得静默消失**（2026-11-18）：含可错量的候选回到待核验列表，有空位就在本轮补位，满额则记 `deferred(reason=pending_budget)`（`ai.js` 的 `selectClaims`）。`hasCheckableQuantity` 覆盖阿拉伯数字、百分比与中文数量+单位（如「五千毫安时」），不把「一般」「一定」当数字。
  *取向*：这解决的是"**能查到但没意义**"——核出来一定是"一致"，白白花预算，搜不到还会变成"待补证"噪声。判据依次是：可错性（有没有可能被公开资料证伪）、信息增益（核出来会不会改变判断）、误报成本。
- **送整条视频的字幕（2026-11-16）**：送给模型的是该内容**已采集的全部字幕**（按时间相邻拼段，总长上限 12000 字），不再只给本轮新字幕 + 少量上下文——主语常落在此前几段里。本轮"新"字幕仍按 3300 字预算决定排队、进度与轮次范围（诊断里只记新字幕，不记全文），因此增量口径没有变。
- **已核验的句子不占名额**：全文重发意味着每轮都会重新看到核过的句子；候选先摘掉已存结论的，优先把 ≤3 条名额留给新内容；若这一轮确实没有新东西可核，就照旧用旧句子（阶段 1 的展示靠它们挂上已存结论）。空转保护有单测。
- **提示词的正例/反例**：抽取与规划各带一组示例——①比喻里确有事实（「你是一株普通的烟草 却在全世界拥有12亿信徒」→ query「全球吸烟人口 12亿」）、②纯修辞不抽（「你是1万多年前生活在美洲大陆上的印第安人」→ 不抽 / 进 deferred）。示例只示范取舍与中性查询，不是模板；选择器保持规则式说明，不加示例。
- **字幕拼段（2026-11-16）**：字幕按两三秒切开，单行常常只有半句。送模型前按**时间相邻**（间隔 ≤12 秒）拼成段落（`buildPassages`），段落内行间用一个空格连接、段落之间用分隔符；因此**跨 12 秒跳转仍然不能拼成一句**（§14 的硬规则没有放宽）。模型看到的是 `passages[]`（段落号、开始秒、拼好的文本、是否含新内容），`text` 必须逐字出自**某一个**段落。提示词同时要求先读懂整段再抽，并明确"修辞与比喻不是断言"（「想象你是…」「为你献上数百万条生命」不抽；确有事实时用中性表述写 query，例如把「12亿信徒」写成「全球吸烟人口 12亿」）。
  *真机对照（同一段字幕、只换拼段，真实模型）*：拼段前抽出「却在全世界拥有12亿信徒」（拿比喻词去搜，全是无关结果）与「你是1万多年前生活在美洲大陆上的印第安人」（纯修辞）；拼段后抽出「你是一株普通的烟草 却在全世界拥有12亿信徒」→ query「烟草 全球吸烟人口 12亿」，修辞那句由选择器丢掉、不再发起检索。
- **两段式选择（2026-11-16）**：抽取先**放宽召回**（≤8 条候选，`VERIFY.candidateClaims`），再由一次独立的选择调用（提示词 `v3`，2026-11-18 起）挑出真正值得核的 ≤3 条。选择优先级：①视频在更正/反驳一个流传说法 > ②具体数量、地点、时间线与判决 > ③官方通报、文件、报纸 > ④因果解释；排除气氛与环境描写（天气、光线、日落、时间流逝）、场景铺垫、「一个多月以后」这类推进叙述、个人感受与评论、私人作息与关系。选择失败/无 key → **保留原候选前 3 条**（不因筛选器挂掉就少核），轮次记 `selection.degraded`。选择输出同时区分 `pending_budget`（合法但名额已满）与 `unselected`（选择器落选，只在诊断里计数），两者都不算已完成核验。`pending_budget` 候选会连同候选快照存进待办，下一轮（包括有新字幕的轮次）并回候选集重新评估；只有真的核出结论或按常识明确处置才出待办（`verifier.js:199-270`、`164-170`）。
  *起因*：一次调用同时干四件事（抽断言 + 选 3 条 + 写查询 + 判歧义）时，模型总挑最"具体"的那几句——真机样本「那天南京的日落是下午5.17分」「17号18号下雪」「南京市公交局…悬赏通告」，而同一段里最有价值的「并不是民间传说的1000多块」（视频在更正流传说法）被漏掉。
  *附带的诚实*：选得准也不等于查得到——那期视频本身就是靠美国气象数据库与旧报纸档案做的推演，公开检索里没有对应摘要时只能是"待补证"，不能硬给结论。
- **泛指对象与语义冲突（2026-11-18 审核后补）**：`entity` 是「这款设备 / 它 / 该款」这类泛指时，即使模型自报 `object_state=resolved` 也不算解析完成——丢弃并计数 `extract_dropped.generic_object`，同时进 `deferred(ambiguous_entity)`（`GENERIC_OBJECT_RE`，`ai.js:147`、`832-836`）。agent 规划里同一依据跨度既有未解歧义、又有已确定 claim 时，**保守暂缓这条 claim**（不检索），条数记 `extract_dropped.ambiguous_conflict`；只按「依据跨度互相包含」判定，不按整段文本包含关系误伤别的句子（`ai.js:961-963`）。
- **值不值得查（2026-11-16）**：只有"公开资料能核对"的陈述才算断言。提示词明确排除当事人的作息习惯（几点起床/吃饭/睡觉）、私人关系与身份推断（谁和谁不只是老乡）、现场细节、没有公开记录的私人对话，并要求模型自检"说不出哪类公开资料能证明它对错就不要抽"。代码侧再加一道确定性门槛 `worthSearching`（2026-11-18 收窄）：只排除第一人称的私人陈述（「我/我们」开头且涉作息、习惯、家人、同事等，`PRIVATE_RE`/`PRIVATE_TOPIC_RE`，`src/server/ai.js:866-874`）。数字与「对象命中视频标题」**不再是必要条件**——它们只是「更该先查」的优先级信号，交给选择阶段排序；否则无数字的机制、事件与否定陈述会被入口全部丢掉。出自标题/简介的断言不受此限。经此门槛挡下的断言在 agent 策略下记入 `deferred`（`missing_condition`），不静默消失。真机反例：「早上六点就会起床」「其中卢小青和小唐两个人不只是老乡」——私人作息与关系推断，检索出来的是无关的学校案例与法院通报。
- 查询词不再机械拼接视频标题里的案件名/主题词，只保留核对这条事实必需的关键词。
- 上下文（2026-11-16 两处修订）：①同一句字幕在**不足 1 秒**内被重复上报时合并（「WIN RT2则是更进一步」238.1s/238.2s），否则 ±3 行的上下文窗口会被重复行占满、把真正的主语行挤出去；②`context.entity_source` 记录对象来自本句/邻近字幕（`local`）还是只在标题里（`title`）——后者正是"标题型号套到一句讲另一款的话"的入口，诊断里可见，判定侧另有 §6 的 `subject` 校验兜底。
- **已知局限**：我们只读屏幕上显示过的字幕，没看的部分没有任何文本，所以无法提示"这句话在你跳过的部分"（`in_skipped_part` 实测恒为 false）。能诚实说的只有"你只看了 X%"（见 `docs/IDEAS.md` §2）。

## 5. 检索（已实现，`src/server/search.js`）

- 每条断言 1 次检索，查询词用断言的 `query` 字段（**不带账号、URL、视频标题以外的任何标识**）。一次核验最多 3 次检索。
- 串行 + 最小间隔、缓存、每日额度、引擎熔断、相关度过滤、**不用 Google 系**（细节见 PLAN-VERIFY 与 IDEAS §3.1）。默认**博查为主、本机 SearXNG 兜底**（主服务商失败或过滤后 0 条时转兜底）；某条断言结论是"证据不够"的 `undetermined` 时，再**补问另一家**并合并去重后重新判断（两家覆盖互补）。
- 额度用完 / 引擎全被熔断 / 服务不可达 → 该断言直接落 `undetermined`，原因写进 `reason`（`budget_exhausted` / `all_engines_suspended` / `unreachable`），**不假装核验过**。

## 6. 立场判断（阶段 3，`ai.js` 新增 `judgeStances`）

2026-11-18 数量修饰修复：对象身份比较接受「42余万条设备记录」与「设备记录」这类句首数量 + 明确量词 + 纯中文名词的写法；只剥离身份比较中的数量修饰，不改变原文、引文或模型立场，不自动证明数量一致。型号、尺寸、年份、版本与地域限定不剥离。立场提示词升到 `v10`，结论策略升到 `2026-11-18d`，此前缓存与结论需要重核。聚合结果保留 `subject/downgraded/basis/scope`，避免降级原因只留在 AI 缓存里。

追加反馈修复升到 `v11/e`：案件名允许人名叠字漏/多一个字，但必须有同一金额及至少两项共有事件词佐证；拒绝任意模糊姓名匹配，原始字幕与引文保留，UI 披露此种匹配依据。规则和边界见 CONTRACT §18.13。旧策略结论下次获准轮次优先重核（仍每轮三条，其余待办），不再只让缓存失效却遗漏调度；轮询仅显示旧结果标记，不发起外部调用。

**输入**（每条断言 1 次请求）：断言原文 + ≤ 6 个来源，每个来源只给 `source_id`、`title`、`snippet`（≤200 字）、`site`、`published_at`。  
选哪 6 个由代码决定：先按注册域名与相似度去重（§7.1），再按来源档位（§10）高→低、同档按检索排名，取前 6。

|                                                     |            |                                    |      |       |       |            |
| --------------------------------------------------- | ---------- | ---------------------------------- | ---- | ----- | ----- | ---------- |
| **输出**：\`{"stances":[{"source_id","stance":"support | contradict | irrelevant","quote","subject","diff":"number | time | scope | other | null"}]}\` |

**服务端逐条校验**（不合法的丢弃或降级，绝不补编）：

- `source_id` 必须在输入里，否则丢弃；
- `stance` 只能取三值；
- `support` / `contradict` 必须带 `quote`，且 `quote` 是该来源 `title` 或 `snippet` 的**逐字子串**，否则**降级为 `irrelevant`**；
- `support` / `contradict` 还必须带 `subject`（这段引文讲的对象，逐字出自来源）。**断言有核对对象时**（`context.entity` 或硬锚点），`subject` 必须与它对得上，否则**降级为 `irrelevant`** 并记 `subject_mismatch`；给不出 `subject` 同样降级（与 `quote` 同一条规则：宁可少报）。提示词版本 `v8`（2026-11-18，审核后升版；比对规则在 `src/core/claim-context.js` 的 `bindQuote`）。降级原因（写进 `sources[].downgraded`，`stance` 一律为 `irrelevant`、不计票）：
  - `quote_subject_mismatch`：引文里找不到 `subject`，且标题辅助归属也不成立；
  - `subject_mismatch`：锚点与 `subject` 不是同一个对象；
  - `ambiguous_subject`：引文里出现**别的对象**（同族另一款型号，或身份锚点里的另一个对象）——多对象整段不因为「里面提到 subject」就被采信；
  - `value_mismatch`：被采信的指标不在对象所在的分句里；
  - `condition_mismatch`：条件明确冲突（来源写了另一个年份）。
- 条件是**三分**：`scope.matched`（出现）/ `scope.mismatched`（明确冲突）/ `scope.unknown`（没写，不自动算一致）。年份分两层识别（N03）：**来源文本**里的年份必须带「年」或区间分隔（`/(?:19|20)\d{2}(?=\s*(?:年|[-–~至]))/`，`claim-context.js:154`），所以 `2000mAh`、`1999元`、`X2000` 不会被当成另一个时点；**锚点**自身可以是裸四位年份（它来自断言的限定）。
- 标题辅助归属（N01）：只能用**这条来源自己的标题**补对象——`validateStances` 把 `source.title` 传给 `bindQuote` 的 `title` 参数，待核视频的标题不参与。成立条件是「来源标题含对象 + 引文含该指标 + 引文无竞争对象」，此时立场带 `basis:"title"` 且不回传 `subject`；对象身份（identity 锚点）先于参数归属校验（`ai.js:1048-1065`、`claim-context.js:208-232`）。
- 编排层把 legacy 的 `claim.context.qualifiers` 也纳入锚点（四位年份 → `year`，其余 → `condition`），否则「来源写了另一个年份」完全看不见（`verifier.js:68-87`）。`condition_mismatch` 只由「来源文本有年份 + 锚点年份全不匹配」触发，缺年份仍记 `unknown`。
- `diff` 只允许出现在 `contradict` 上；
- **不允许**模型输出总体结论或档位，输出里多出的字段一律忽略。

**为什么有 `subject`（2026-11-16，真机误报）**：一条摘要同时写了「荣耀 WIN RT2 首发 12070mAh…WIN2 则内置 10100mAh」，而断言（无主语）被判成"WIN2 用 12070mAh"，模型把 12070 归给了 WIN2 → 误报"有出入"。摘要里两个数字都写全了，**不是缺正文**，缺的是"这句话在说哪个型号"的绑定。所以要求模型把对象逐字说出来，再由代码比对：纯确定性校验，不多花一次请求。

**提示词硬规则**：`support` 必须印证断言里的**全部**关键事实（只印证一部分——如断言是"从 165Hz 提高到 180Hz"而来源只确认了 165Hz——判 `irrelevant`）；只有来源明确陈述了与断言不相容的内容才算 `contradict`；来源没提到、或只是话题相关 → `irrelevant`；数字写法不同但数值相同（"一千万"与"1000 万"）算 `support`。

**已知局限**：只用标题 + 摘要判断，**不抓网页正文**（额外请求 + 成本 + 风险）。摘要里没有关键信息时，多数来源会是 `irrelevant`，最终落 `undetermined`——这是设计内的保守，不是缺陷。准确率待评测集验证。

## 7. 档位聚合（阶段 3，`src/core/verify.js` 的 `aggregateVerdict`，纯函数）

### 7.1 先去重、再分级、再计数

1. **独立来源**：同一注册域名只算 1 个；再按"标题 + 摘要高度相似（字符二元组 Jaccard ≥ 0.6，待校准）"归并——同一篇通稿被多家转载只算 1 个。  
   *真实例子*：小米电视发布稿的 180Hz 查询里，凤凰网 / 17173 / 新浪的摘要一字不差，只能算 **1 个**独立来源。
2. **有效来源**：档位 1–3（§10）的独立来源。**档位 4（自媒体 / 论坛 / 视频站）不参与判定**，只作为"相关链接"展示。
3. 分别统计有效来源里 `support` 数 `S`、`contradict` 数 `C`。

### 7.2 规则（按顺序匹配，先命中先返回）

**设计取向：严。** 弹窗意味着我们对"这里有问题"很有把握，所以宁可多给 `undetermined`。所有数字放 `constants.js` 的 `VERIFY.thresholds`，后期按实测调整，调整时同步改本文与 `thresholds_used`。

| 顺序 | 档位              | 条件                                                           |
| -- | --------------- | ------------------------------------------------------------ |
| 1  | `contradicted`  | `C ≥ 2` 且 `S = 0`，且反驳来源里**至少 1 个档位 ≤ 2**                     |
| 2  | `partially_off` | `C ≥ 1` 且 `S ≥ 1`（来源之间有分歧）；或 `C ≥ 2`、`S = 0` 但反驳来源**全是档位 3** |
| 3  | `consistent`    | `S ≥ 2` 且 `C = 0`                                            |
| 4  | `undetermined`  | 其余一切                                                         |

`undetermined` 带原因码，文案据此区分：`no_sources`（没搜到）/ `single_source`（只有 1 个有效独立来源）/ `only_low_tier`（只有档位 4）/ `no_relevant`（来源都与断言无关）/ `conflict_unclear`（`C ≥ 1` 且 `S = 0` 但没到 `contradicted` 的条件，如只有 1 个来源反驳——不足以下结论）/ `insufficient_support`（`S ≥ 2` 但未到阈值，仅在阈值被调高时出现）/ `search_unavailable`（§5 的运行时原因，另有 `engines_unresponsive`：原始结果 0 条且有引擎无响应——那是"没搜成"而不是"没搜到"）。

**单一来源的反驳不构成 `contradicted`**，因为误报比漏报伤用户更重（见 §9）。

### 7.3 时效

每个来源保留 `published_at`，聚合输出带 `checked_at`。当 `kind ∈ {number, event, time}` 且**所有**有效来源都早于检索时间 365 天以上，结论后追加"来源较旧，数据可能已变化"（待校准）。

### 7.4 输出（原样展示，不改写）

`{ verdict, reason, claim, sources:[{title,url,site,tier,stance,quote,published_at}], counts:{S,C,independent}, thresholds_used, checked_at, basis, search_provider }`

## 8. 文案（固定模板，不让模型自由发挥）

每条结论由代码按模板拼：**原句 → 档位文案 → 来源列表 → 依据范围 → 检索时间**。

- 来源列表：每条 `站点 · 标题（链接）· 发布日期 ·「quote 原文」`，档位 4 的放在"相关链接"，不放在"依据"里。
- 依据范围（必须出现）：**"仅基于检索到的 N 个来源的标题与摘要，不代表全部信息"**；`basis=partial_transcript` 时再加"（视频你只看了 X%，只核验了你看过的部分）"。
- `partially_off` 若有 `diff`，文案写明差异类型："数字不同 / 时间不同 / 范围不同"，**只引用来源原文，不自己写差异内容**。
- 禁用词表放 `constants.js`（`VERIFY.bannedWords`），单测遍历所有模板断言不含这些词。

## 9. 打扰策略（待校准）

> 2026-11-09 组内决定（`docs/DECISIONS.md`）："不点开不提示，除非信息极端错误"、假阳性最不可接受。本节的方向与之一致；`partially_off` **维持主动弹出**（2026-11-09 第二轮确认，见 `docs/DECISIONS.md` §2.1）。

- **触发**：只对用户**正在看的视频**核验；前台实际播放区间去重长度 ≥ 主播放器时长 × 20%（夹在 30–180 秒，未知时长 30 秒），或用户点核验按钮。倍速按媒体秒；后台/跳转不计。
- **主动弹出**只限 `contradicted` / `partially_off`；**同一视频只弹一次**；**每天最多 3 次**；一个视频有多条断言时只弹最严重的一条（`contradicted` 优先，同档取 `t` 最早）。
- 其余档位（`undetermined` / `consistent`）**不主动弹**，只在悬浮球上放一个安静角标，用户点开才看到。
- **反馈**：每次弹出带"判错了"和"不再提示这类"；记为 verify feedback，用来统计误报率。**误报率 > 10% 就收紧阈值**（先把 §7.2 规则 1 的 `C ≥ 2` 提到 3、或要求档位 ≤ 2 的反驳 ≥ 2）。
- **点「判错了」要真的生效**（2026-11-16）：那条结论标成 `user_disputed`，**之后不再自动弹**（与 `gate_override` 一起被排除在 `pickPopup` 之外）；结论本身不改写，用户仍能点开看到依据与自己标记过。诊断报告单列「用户标记『判错了』」一节，作为误报统计入口。
- **取向**：宁可多给 `undetermined`，少给 `contradicted`——被冤枉两次的用户会直接关掉弹窗，功能就废了。
- **没有字幕时**：断言只能来自标题 / 简介 / 热评，数量会很少；核验浮层点开后提示"开启字幕后我能帮你核对视频里的说法"（见 `docs/IDEAS.md` §1；已实现，按"默认安静"不单独主动弹出）。

## 10. 来源分级（初版，待校准；落在 `constants.js` 的 `SOURCE_TIERS`）

| 档 | 判定                               | 初版域名 / 规则（按注册域名后缀匹配）                                                                                                                               | 用途                              |
| - | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| 1 | 官方 / 政府 / 学术 / 统计机构 / 厂商自家产品的官方页 | `gov.cn`、`edu.cn`、`ac.cn`、`who.int`、`un.org`、`arxiv.org`、`nature.com`、`science.org`；**厂商官网仅对该厂商自家产品的参数类断言算档位 1**（如 `mi.com` 之于小米电视）                | 可单独作为反驳依据之一                     |
| 2 | 主流媒体 / 百科 / 官方媒体                 | `xinhuanet.com`、`news.cn`、`people.com.cn`、`cctv.com`、`chinanews.com.cn`、`thepaper.cn`、`caixin.com`、`yicai.com`、`wikipedia.org`、`baike.baidu.com`   | 需 ≥ 2 个独立来源                     |
| 3 | 门户 / 行业媒体                        | `ifeng.com`、`sina.com.cn`、`sina.cn`、`sohu.com`、`163.com`、`qq.com`、`ithome.com`、`smzdm.com`、`17173.com`                                             | 只能辅助；反驳全是此档时只能到 `partially_off` |
| 4 | 自媒体 / 论坛 / 视频站 / 未知域名            | `zhihu.com`、`bilibili.com`、`weibo.com`、`douban.com`、`tieba.baidu.com`、`csdn.net`、`baijiahao.baidu.com`、`toutiao.com`、`xiaohongshu.com`；**表外一律归此档** | **不参与判定**，只作"相关链接"              |

说明：门户（新浪 / 搜狐 / 网易 / 腾讯）大量转载自媒体与通稿，所以放档位 3，且靠 §7.1 的相似度归并防止"转 5 家算 5 个来源"。这张表必须在评测集上校准，并且要有"表外域名占比"的统计，占比太高说明表太窄。

## 11. 评测与验收（阶段 6）

- 评测集：`fixtures/verify-eval/`（格式见该目录 README；断言抽取已有 `tools/eval-claims.mjs`）。立场判断与聚合需要另加"断言 + 来源摘要 + 应有档位"的标注样本，30–50 条。
- 验收线：`contradicted` / `partially_off` 的误报 ≤ 1/20；断言抽取"观点被当事实" ≤ 10%；所有模板文案不含禁用词；`aggregateVerdict` 对输入顺序打乱结果不变；单一来源转载不算一致；`C = 1` 不触发 `contradicted`。
- 真实使用一周后统计"判错了"反馈率，> 10% 回头调 §7.2。

## 12. 已决定

- 字幕**只读屏幕上显示的那一句**（不取字幕文件）；不做语音转写。
- **去掉 `incomplete` 档位**（2026-11-06）；事件完整性做独立推荐，不挂在核验结论上。
- 检索**不用 Google 系**；开发用本机 SearXNG，演示用博查备选（`docs/IDEAS.md` §3）。
- 立场判断只用标题 + 摘要，不抓网页正文。
- `undetermined` 默认不主动展示。

## 13. 组内确认记录（2026-11-06）

- [x] §2 五档与文案；
- [x] §7.2 聚合规则（严）：`contradicted` 需 ≥ 2 个独立有效来源且至少 1 个档位 ≤ 2；单一来源反驳一律 `undetermined`；
- [x] §10 来源分级表（门户放档位 3、厂商官网仅对自家产品算档位 1）——初版，后期按实测调；
- [x] §9 打扰参数——初版，后期按实测调；
- [x] §6 只用标题 + 摘要判断（不抓正文）——先这样，看实测效果再决定是否放宽；
- [ ] 需求 / 验收同学补一批评测样本（阶段 6 前即可，越早越好，因为它决定阈值怎么调）。


## 14. 增量轮次与日常诊断（2026-11-16）

2026-11-18 字幕补采：保留每秒的观看/字幕采样，增加 DOM `childList/characterData` 变化时读取当前字幕，缩小短句或倍速播放的漏采窗口。补采遵守前台、暂停采集与当前视频路由限制，且不累计观看时长。仍只读当前已显示的字幕，无法恢复历史漏句，也不能保证所有页面/播放速度均不漏采。

重看去重：原始采集逐条保留；抽取/规划输入按同文且起点相差 ≤3 媒体秒合并（允许隔有另一行），远处真实重复保留。代表段包含任何新帧就视作新内容，进度确认同时包含合并帧原始键，避免重复帧永久待处理。抽取/规划缓存升至 v9/v6。界面区分原始接收、相邻重复与去重字数；字数去重不等于事实断言已核验。

- 初轮与手动轮次先等待客户端字幕上传完成。后续自动轮次需新增至少 120 字，间隔至少 60 秒，每内容滚动 24 小时至多 6 次；参数见人工指南。UI 与服务端共同约束，手动提前核验不受自动门槛约束。
- 服务端一次抽取固定输入快照（`src/core/transcript-window.js` 的 `windowSegments`）：**新字幕先占 3300 字预算，字幕总长上限 12000 字**（`VERIFY.maxTranscriptChars`）；剩余预算从紧贴新字幕的已采集句向两侧扩散补齐，不再从全文开头截取，也不再是「3300 + 700」。送模型的整份清单记在轮次的 `sent_input_keys`，本轮真正送出去的新字幕记在 `fresh_input_keys`，进度只确认后者（`verifier.js` 的 `inputSnapshot` 与轮次落库）。相隔超过 12 秒的字幕不允许作为一个连续原句拼接。每轮限 3 条是抽样上限，不宣称覆盖全部陈述。
- `context` 与逐字 `text` 分开：对象/年份/型号/指标/条件必须能在标题、原句或附近字幕找到；记录原文与时间。无依据指代丢弃；画面实物身份不做外部文本核验。上下文同时进入查询和立场判断缓存键，禁止拿其它年份/型号的事实当支持。
- 状态区分 `running / done / no_claims / failed / interrupted`。失败不消耗成功输入进度；中断可重试；轮询只读。不追加一次收尾抽取。未过期且上下文相同的结论可复用，过期重跑；手动 force 忽略结论有效期（有新字幕时优先处理新字幕，否则重跑最近一轮），不绕过 AI/检索自身缓存。
- 持久 `verify_round` 保存触发、输入版本/范围/原文、覆盖、接收字数、耗时、抽取缓存/截断、复用数、逐条结果与检索记录。当前结论沿用原主键，历史版本保存在轮次中。
- 所有档位可反馈“判错了”；任何页面均可记录问题，不要求已有断言。诊断仅本地存储，不自动提交给模型或第三方。来源信任分级和相关性阈值保持原口径，陌生医疗站点没有被批量升级。
- 曝光卡片仍未增加视口比例与停留时长门槛；广告识别依靠有效视频路径与可见 DOM 标记，需随 B 站结构变化继续验证。模型上下文理解与来源匹配仍需真实数据校准。


## 15. 阅读稳定性与来源可用性（2026-11-16）

- 轮询继续每 5 秒只读；界面保持每条原句的 DOM 身份，只有内容变化才替换对应条目，并保留展开状态、焦点和滚动锚点。打开面板只查看，手动启动使用“现在核验”按钮。
- 首屏为结论标签、原句、具体原因；按“全部 / 有出入 / 待补证”筛选。来源、上下文与采集进度按需展开。“来源一致”不代表事实绝对正确；单一来源仍是 `undetermined`，标签“单一来源支持 · 待补证”。
- 确认/反驳阈值维持原值。补充 `notebookcheck.net / notebookcheck-cn.com / macworld.com / cnet.com` 为档位 3 的行业编辑媒体；Notebookcheck 中英文同属一个出版方只计一份，论坛仍档位 4。未知医疗网站未升级。策略版本 `2026-11-16b` 写入结论的 `source_policy_version`，主动重核不复用旧策略结论。
- 查询先去重再按完整词控制 60 字，避免重复对象/指标耗尽查询预算。抽取优先单一核心事实，避免把多个测试结果打包后无法逐项印证。抽取缓存版本升为 v4；真实质量提升待校准。
- 不能从链接格式或搜索摘要推断页面一定可打开；检索结果仍可能过期、受限或信息不符。每个来源保留原始文章 URL 和参数，附“按标题查找”（Bing 公开搜索页，不是替代证据）与“打不开”反馈，不拼造文章地址。
- “检查链接”为用户主动触发的 HEAD 检查，不读正文、不带账号信息；所有对外访问仍在 search.js。200–299 是服务器可访问；401/403/429 是受限；404/410 是站点返回不存在；405、超时、网络故障等是未确认。HEAD 结果与用户浏览器访问可不同，检查状态不改写核验档位。
- 检查仅允许当前视频已存来源；公开地址/DNS 验证、固定解析地址、重定向逐跳验证，超时 6 秒、最多 3 次重定向、每天最多 100 次，带缓存与并发去重。不自动批量请求全部来源，也不使用代理绕过站点限制。

## 16. 搜索计划与有界补查（agent 策略，2026-11-16 已实现，未评测）

状态：**已实现为可选策略，默认不启用**（`VERIFY_SEARCH_STRATEGY=agent`）。**未做人工评测、未做 A/B 对照**；本节所有上限都是待校准的设计参数，改这里要同步 `src/core/constants.js` 的 `VERIFY_PLAN` 与诊断里的实际值。原始计划见 [PLAN-AGENT-SEARCH.md](PLAN-AGENT-SEARCH.md)。

### 16.1 两种策略

- **legacy（默认）**：§4–§7 的现有流程，一字未改——抽断言 → 每条断言一次 query 检索 → 结论不确定时补问另一家服务商。
- **agent**：一次模型调用同时给出「断言 + 事实问题 + 锚点 + 首个查询」；首次证据不足时，按缺口决定是否**改写一次查询**再查。
- 两条链的结论都落同一张表，但结论里带 `strategy`，**复用身份包含策略**：切到 agent 不会复用 legacy 结论，切回 legacy 也不会复用 agent 结论；不删历史结论、不清真实库。

### 16.2 计划（`src/core/verify-plan.js` + `ai.planVerification`）

| 字段 | 校验（服务端做，不信模型） |
| --- | --- |
| `claims[].text / kind / source / t` | 沿用 §4：逐字原文、kind 白名单、去重、≤3 条；`t` 由字幕位置回填 |
| `claims[].plan.question` | ≤120 字；含禁用定性词则整字段丢弃（不替换） |
| `claims[].plan.anchors` | 每个 `quote` 必须是标题/简介/原句/邻近字幕的**逐字子串**，回不到原文的锚点丢弃；`from/i/t` 由服务端回填；≤6 个 |
| `claims[].plan.query` | ≤60 字；空查询、含网址、含定性词、**丢掉硬锚点**（`entity/model/year`）一律判为不可用 |
| `claims[].plan.evidence_needed` | ≤80 字，可选 |
| `claims[].plan.query_source` | `model` = 用模型查询；`fallback` = 模型查询不可用，退回确定性去重查询并记录 `problem` |
| `deferred[]` | `quote` 回不到原文就丢；`reason ∈ ambiguous_entity / missing_condition / common_knowledge / pending_budget / not_assertion`（`DEFERRED_REASONS`，`src/core/verify-plan.js:13`）；单轮 ≤3 条，每条内容累计 ≤10 条 |
| `plan_version` | 参与缓存与诊断，规则改了旧结果自动作废 |

- 指代不明（这代/那个/它/该款）且给不出对象：**进 `deferred`，不检索、不判定**（legacy 是直接丢弃，这里明确记录）。
- 计划模式下对象取自硬锚点：模型没给 `entity` 时用锚点补，避免「有锚点却因为缺 entity 被丢」。

### 16.3 缺口 → 可以做什么

| 判定的缺口码 | 含义 | 允许补查？ |
| --- | --- | --- |
| `no_sources` | 没有相关结果 | 是（去无关词，保留对象与限定） |
| `no_relevant` | 摘要与断言无关 | 是 |
| `low_tier_only` | 只有低档来源 | 是 |
| `single_source` | 只有 1 个独立来源 | 是 |
| `conflict_condition` | 来源互相冲突、条件不明 | 是（核对时间与统计条件，不只为某一方找证据） |
| `thin_support` | 支持来源不到阈值 | 否（阈值问题，不是查询问题） |
| `service_failure` | 检索服务不可用 | 否（换查询解决不了故障） |
| `judge_failure` | 立场比对没跑成 | 否 |

模型只输出 `{action:"search"|"stop", query, reason}`。**任何越界动作（任意 URL、未知动作）落 `model_stop`，不执行**；`search` 的查询必须再过一遍 §16.2 的查询校验，不合格降级为 stop 并记录原因码。

### 16.4 预算与期限（`VERIFY_PLAN.budgets`，全部待校准）

| 项目 | 初值 | 说明 |
| --- | --- | --- |
| 有效断言 | 3 条/轮 | 沿用 `VERIFY.maxClaims` |
| 每断言外部检索 | 2 次 | 首次 + 合并后 1 次 |
| 每轮外部检索 | 6 次 | 兜底换备用服务、改写都计入 |
| 模型逻辑调用 | 12 次/轮 | 含缓存命中（缓存不减逻辑步数，只减外部请求） |
| 查询改写 | 每条断言 1 次 | 改写后不再循环 |
| 立场判断 | 首次 + 合并后各 1 次 | 补查没有新结果就不多花一次判断 |
| 轮次总期限 | 120 秒 | 到点取消在途请求，不再发起新请求 |

- 额度/期限到了：未跑完的断言记为未完成（轮次 `failed`、错误码 `deadline`），**不当作核验成功**，也不消耗这块输入进度。
- 全局每日额度与服务商熔断优先于以上上限。

### 16.5 降级必须诚实

- 规划失败（无 key/超时/非法输出）→ 轮次 `failed` + `plan_unavailable`，**绝不冒充 `no_claims`**。
- 补查失败或没有新结果 → **保留首次证据与结论**，`stop_reason` 记 `refine_failed` / `no_added_evidence`。
- 检索故障 → `undetermined` + `search_unavailable`，缺口 `service_failure`，不补查。
- 补查绝不删除首次候选：两份结果合并去重后再走 §7.1 的来源选择与 §7.2 的聚合，阈值一个都没放宽。

### 16.6 不做什么

- 不抓网页正文、不新增外部出口（LLM 仍只在 `ai.js`，检索仍只在 `search.js`）。
- 不做跨轮次的指代注入：`deferred` 只做有界保存与展示，后续字幕给出依据时靠新一轮重新规划。
- 不因为"能补查"就降低档位门槛；不把"能下结论的比例提高"当作质量提升。

### 16.7 诊断与展示

- `verify_round` 增补 `strategy, steps, gaps, deferred, requests, plan_limits, deadline_exceeded`；结论的 `search_notes` 增补 `strategy, plan_version, plan, gap, steps, stop_reason, refine, requests`（`escalation` 在 agent 下恒为 null）。
- `GET /api/diagnostics` 新增「检索计划与缺口（agent 策略）」表与待解析记录列表；`/api/export` 的 `debug`/`verification` 行照旧带走全部字段。
- 浮层展示「分析待核验内容 / 查找资料 / 补充查证」的进度、待核验的问题、停止原因与待解析提示；提示词、锚点原文与内部缺口码不外露为自由文本。

### 16.8 已知局限（未验证的部分）

- 查询与锚点的**语义**漂移（模型换了个说法但仍指向别的型号）确定性校验拦不住，只能靠评测；本轮没有评测数字。
- 指代解析准确率、有效证据覆盖、错误提醒比例、请求数与费用：**全部未测**。§11 的验收线仍然只对 legacy 有历史记录。
- 每断言 2 次外部请求是硬上限：预算耗尽的断言仍是 `undetermined`，不能因为换策略就宣称核验率提高。

## 17. 对象归属、输入窗口与候选去向（2026-11-18 已实现，未评测）

状态：**已实现，有离线探针与单测；没有人工评测，也没有真实检索质量结论**。任务口径见 [PLAN-VERIFY-IMPROVEMENTS-2026-11-18.md](PLAN-VERIFY-IMPROVEMENTS-2026-11-18.md) 的 T1–T5，评审来源见 [VERIFY-REVIEW-2026-11-18.md](VERIFY-REVIEW-2026-11-18.md)。本节只写代码里已有的东西；标「待校准」的是参数与策略，标「待决定」的是还没有产品结论的部分。

### 17.1 输入窗口：新字幕优先，进度以实际送出为准

- 纯函数模块 `src/core/transcript-window.js`，`windowSegments()` 一轮只回答两件事：送给模型的清单（按时间升序），以及本轮真正送出去的新字幕。
- 预算：新字幕 3300 字（`WINDOW_LIMITS.newChars`），字幕总长 12000 字（编排层用 `VERIFY.maxTranscriptChars` 覆盖 `WINDOW_LIMITS.maxChars`）。新字幕先占预算；剩余预算从紧贴新字幕的已采集句开始向两侧扩散补齐，**不从全文开头截取**。单条字幕自身超预算时仍送出一条，避免永久卡住，并如实记 `truncation_reason`。
- 返回 `sent_keys`、`fresh_keys`、`batch_new_chars`、`pending_total_chars`（全部剩余量，含本批）、`omitted_context_chars`、`truncation_reason ∈ new_over_budget / transcript_budget / null`、`retry`、`pending_count`。
- 进度只确认 `fresh_keys` 中被接受的新字幕，落库为轮次与进度记录的 `processed_input_keys`；上下文旧字幕不重复确认（`verifier.js:698-706`）。该记录带 `input_policy_version`，版本不一致的进度不继承。`processed_input_keys` 恒为数组：失败或降级的轮次写 `[]`，字段不缺失（`verifier.js:632`）。模型失败、降级、未送出的片段不推进进度。
- `pending_total_chars` 只统计**真正未确认**的字幕：重试或强制重核回放的是已确认内容，不算待处理（`transcript-window.js:33-34`）。
- 被去重掉的重复帧不会永久挂着（F07）：`prepareClaimSources` 记录「原始键 → 代表帧键」，代表帧被接受时重复帧的原始键也计入 `accepted_keys`；被去重的新帧把 `is_new` 让给代表帧（`ai.js:681-690`、`710`）。
- 编排层（`verifier.inputSnapshot`，`verifier.js:139`）与 `ai.prepareClaimSources`（`ai.js:670`）共用同一套窗口规则；AI 层把实际接受的键放在 `accepted_keys` 里（`ai.js:725`），`extractClaims` / `planVerification` 的每个返回分支都带回它（含抽取与规划缓存命中、空输入与降级，`ai.js:430-462`、`516`、`535-538`），`verify()` 再把它与 `dropped`、`raw_count` 一起交给编排层（`verifier.js:322-324`）。
- 进度确认用的是 `accepted_keys` 与 `fresh_keys` 的交集（`verifier.js:700-702`）：AI 层再裁一次后，只有真正送出去的新字幕才算处理完。回归在 `tests/server/verify-round-fields.test.js`、`tests/server/verify-progress.test.js`、`tests/server/verify-review-fixes.test.js`。
- 进度容量与版本（F09/F10）：`verify_progress.processed_keys` 上限 **4000**，必须大于每条内容 2000 段的字幕存量（`store.js:8-11`、`285`）；`policy_version` 变化时**不**把旧版本确认键并入新版本，从空集合重新开始，同版本内仍取并集（`store.js:402-404`）。

### 17.2 对象身份与引文归属

- 纯函数模块 `src/core/claim-context.js`。锚点分角色：`entity` / `model` 决定「是谁」，`year` / `unit` / `condition` 决定「什么条件下」（`ANCHOR_ROLES`，`claim-context.js:6`）。
- `verifier.anchorsOf`（`verifier.js:68-87`）传类型化锚点 `[{kind, quote, from, t}]`，并把 legacy 的 `claim.context.qualifiers` 一并纳入：四位年份 → `year`，其余 → `condition`（F05）。
- 比较统一 NFKC、空白、大小写与标点，但保留影响身份的后缀与型号边界：`X2` 与 `X2 Pro/Max` 不等价，`X2` 也不匹配 `X20`（`findMentions` 与 `SUFFIX_RE`）。别名不做推测，证明不了的同指按「不是同一个对象」处理。
- 身份判定是**严格**的（N02）：`sameObjectStrict` = 逐字相同 或 唯一允许的「品牌前缀省略」`omittedBrandAlias`（`claim-context.js:114-127`）。该别名只在「短名是长名的**后缀** + 多出的前缀是**纯中文**品牌名 + 短名自身含字母或数字」时成立（「荣耀WIN2」=「WIN2」）。其它形态一律算另一款：`AX2`（拉丁前缀）、`青岚X2青春版`（中文后缀）、`X2 Pro`（型号后缀）、`X20`（非后缀）。不做「任意包含」匹配——字号相近不等于同一个东西。**已知限制**：同名不同产品（不同厂商的同型号名）会按同一对象处理，这一层没有实体消歧。
- `bindQuote()`（`claim-context.js:208-236`）的判定顺序：①条件明确冲突 → `condition_mismatch`；②引文里没有 subject → 只有「标题含 subject + 引文含该指标 + 摘要无竞争对象」才采信，并返回 `basis:"title"`，否则 `quote_subject_mismatch`；③锚点与 subject 不是同一个对象 → `subject_mismatch`；④引文里出现**别的对象**（`competingMentions`：同族另一款，或身份锚点里的另一个对象）→ `ambiguous_subject`，多对象整段不因为「里面提到 subject」就被采信；⑤被采信的指标不在对象所在的分句里 → `value_mismatch`。
- 分句范围用 `clauseBounds`/`clauseOf`（`claim-context.js:127-140`）覆盖对象**之前**的部分：竞争对象写在前面的那句同样参与校验（F01）。
- 条件是三分（`scopeMatch()`，`claim-context.js:156-172`）：`matched`（出现）、`mismatched`（来源明确写了另一个年份）、`unknown`（没写，不自动认定一致）。只有年份有可靠的「明确冲突」判据，地区/单位/口径目前只落 `matched` 或 `unknown`。`mismatched` 的立场降级为 `condition_mismatch`、不计票。
- 立场校验的降级原因写进 `sources[].downgraded`：`quote_subject_mismatch` / `subject_mismatch` / `ambiguous_subject` / `value_mismatch` / `condition_mismatch`（`ai.js` 的 `validateStances`，`1023-1077`）；标题辅助成立时另带 `basis:"title"`。

### 17.3 语用语义：作者主张、问句与转述分开

- `claim.semantic = {expression, attitude, object_state}`；枚举 `assertion|question|speculation|reported`、`endorsed|rejected|unknown`、`resolved|ambiguous|missing`。字段非法或缺失置 `null`，不默认成「作者认可」（`ai.js:806-812`）。
- 抽取校验的处置（`ai.js:820-845`）：问句 / 猜测 → 进 `deferred(reason=not_assertion)`，同时计入 `extract_dropped.not_assertion`，不检索；`attitude=rejected` 的引用丢弃（`author_rejected`）；泛指对象（`GENERIC_OBJECT_RE`）即使自称 `resolved` 也丢弃（`generic_object`）并进 `deferred(ambiguous_entity)`；对象 `ambiguous` / `missing` 与未解析指代同样进 `deferred(ambiguous_entity)`。
- 规划侧冲突消解（F02）：同一依据跨度既有未解歧义、又有一条已确定 claim 时，暂缓这条 claim（`dropped.ambiguous_conflict`），不检索；按「依据跨度互相包含」判定，不按整段文本包含（`ai.js:961-963`）。
- `semantic` 随结论一起落库（`src/core/verify.js` 的 `aggregateVerdict`），并进入结论身份与选择缓存键。
- `not_assertion` 已是 `DEFERRED_REASONS` 的成员（`src/core/verify-plan.js:13`），问句/猜测会出现在 `deferred[]` 里，理由形如 `reason=not_assertion`、`missing="原句是提问，不是作者主张"`，面板可解释为「待解析」而不是「已核验」。

### 17.4 候选去向：每条候选都能说明为什么没核

- 抽取宽召回 `VERIFY.candidateClaims = 8`，最终核验仍 `VERIFY.maxClaims = 3`（`constants.js:117-118`）。
- `worthSearching`（`ai.js:846-854`）只排除第一人称私人陈述，其余直接 `return true`；数字与标题命中不再是入口条件。**待校准**：这条「私人陈述」名单本身（`PRIVATE_TOPIC_RE` 的作息/家人/同事词表）没有评测支撑，扩大或缩小都要真实样本。
- `hasCheckableQuantity`（`ai.js:965`）覆盖阿拉伯数字、百分比、中文数量+单位。
- 选择输出 `picked` / `skipped_known` / `pending_budget` / `unselected` / `reasons`（`ai.js:585-646`）：`picked` 优先；被拒绝的常识跳过若含可错量，按候选序号回填进 `picked`，满额则进 `pending_budget`；`unselected` 只记诊断，不进 `deferred`。
- `pending_budget` 候选进 `deferred(reason=pending_budget)`，并按 `(text, entity)` 哈希登记到 `verify_progress.pending`（上限 20 条，7 天后不再追溯，`verifier.js:92`、`113-120`）；下一轮同条件优先重新评估，不为待办额外突破自动轮次限额。
- 待办随轮次真实同步（`syncPending`，`verifier.js:172-181`）：单候选、选择器降级、正常选择三条路径都以 `pending_replace: true` 写入「这份清单就是全部待办」，不必等 7 天过期。
- 待办存的是**候选快照**（`verifier.js:103-112`：text/kind/query/t/source/context，可选 semantic/plan）加 `policy_version`；`narrowClaim` 会把待办候选并回本轮候选集（`verifier.js:211-215`），所以新字幕轮次也能补核上一轮没排上的候选。
- 释放条件更严（F06 + N04）：**进入选择结果不算完成**——只有真的核出结论（`releasePending(contentId, round.results)`，`verifier.js:164-172`）或按常识明确处置（`common_knowledge`）才从待办移除；`search_unavailable` / `judge_unavailable` 这类临时故障（`TRANSIENT`，`verifier.js:624`）**不释放**，下一轮还能补。同一份 `TRANSIENT` 名单也用于「已核过」集合（`verifier.js:207-211`），避免一次检索失败把断言永久排除在候选之外。
- 合并溢出的去向（N05）：送选择器的候选上限是 `VERIFY.candidateClaims`（8）。抽出候选 + 待办恢复合并后超出上限的尾部不会静默消失——进入 `selection.overflow`，同时作为 `deferred(reason=pending_budget, missing="本轮候选上限已满，未送选择器")` 留痕并继续留在待办里（`verifier.js:228-230`、`263`、`265`）。
- `selection` 还记计数 `extracted / restored / sent_to_selector / overflow / skipped_verified`（`skipped_verified = 抽出数 - 未核过数`，恒非负；`verifier.js:230`）。
- 待办快照的容量与三态（N07）：单条候选快照上限 `PENDING_CLAIM_MAX_CHARS = 4000`（`store.js:761`，实测合法 agent 候选约 1KB）。装不下时先退到最小集（`text/kind/query/t/context`）并记 `claim_state:"minimal"`；仍装不下记 `claim_state:"unsaved"`，条目本身保留——不无声丢字段。`verifier` 只恢复带 `claim` 的条目（`verifier.js:219`），所以 `unsaved` 的待办在诊断里可见但无法自动补核。
- 待办键统一为 `claimKey(claim)` = 文本 + 对象 + 限定 + 语用语义（`verifier.js:94-102`），登记与恢复用同一套键。

### 17.5 结论身份与版本

- `claimIdentity = sha1(text, context.entity, context.qualifiers, semantic.*)`（`verifier.js:54`）：认领已存结论、判重都不再只按 `claim.text`。升级后「句子相同、对象不同」的旧结论不会被当成已核过，会重新走核验。
- 版本：`STANCE_PROMPT_VERSION = v9`、`CLAIM_PROMPT_VERSION = v8`、`PLAN_PROMPT_VERSION = v5`、`SELECT_PROMPT_VERSION = v3`、`VERIFY.sourcePolicyVersion = 2026-11-18c`（第三轮审核 C01/C02：旧 b 结论及旧 v8 立场缓存失效，重新核验后恢复资格）、`VERIFY.inputPolicyVersion = 2026-11-18a`；`DEFERRED_REASONS` 增加 `pending_budget` 与 `not_assertion`（`src/core/verify-plan.js:13`）。抽取/规划版本必须升级，否则旧缓存会绕过新的语义与候选校验（F03）；`claimCacheKey(sources, version)` 与 `planCacheKey(sources, version)` 的 version 参数可测（`ai.js:754`、`999`）。
- 自动提示资格（F04）：`popup` 只为 `source_policy_version === VERIFY.sourcePolicyVersion` 且未被 `gate_override` / 判错了的结论挑选；旧版本结论仍可查看但不自动展开；`popup` 下标在完整数组上计算，与返回的 `claims[]` 一一对应（`verifier.js:52-53`、`327`）。
- 输入进度按 `inputPolicyVersion` 隔离（`verifier.js:123-132`）：旧版本确认过的字幕不继承，旧轮次记录保留可查，但那份字幕重新变成待处理。这是「进度待重核」的实现方式，数据里没有单独的「待重核」标记字段。

### 17.6 本轮没做（不要读成已完成）

- T6.1 整轮统一期限与全链路取消（agent 的 120 秒期限仍不覆盖规划/选择/等待的重试）、T6.2 独立的 `verification_policy_version`、T6.3 与模型所见一致的来源快照式诊断。
- T7 人工独立复核、冻结保留集、真实博查与真实 B 站评测；来源独立性、厂商升档、`partially_off` 文案、健康/运动门控仍停在「先评测再决定」。
- 审核报告 [VERIFY-IMPLEMENTATION-REVIEW-2026-11-18.md](VERIFY-IMPLEMENTATION-REVIEW-2026-11-18.md) 的 F01–F10 已按本节口径修复（归属、条件三分、语义冲突、缓存版本、popup 资格、待办恢复与释放、去重帧、进度容量与版本切换），回归在 `tests/server/verify-review-fixes.test.js`；这仍属工程修复，不是质量结论。
- 所以本轮**不能**声称误报率下降或核验准确率提高。`node tools/audit-verify.mjs` 的 A01–A07 全通过只说明七个已识别缺陷的场景不再复现；评测集仍是模拟开发数据，标签待人工复核。



### 第三轮护栏补充（C01–C03）

立场校验版本与结论来源策略同步升级为 v9/c，避免最终结论重算时复用旧规则立场。中文对象名后的短版本修饰（1–4 汉字 +「版」，允许分隔符）属于不同版本；引文、来源标题辅助和竞争对象识别使用相同边界，不能由模型省略后缀绕过。此规则不扩展品牌前缀省略以外的别名支持。

选择器不可用时仍按顺序核前 3 条，第 4–8 条及候选合并溢出均作为 `pending_budget` 暂缓并存待办；字幕进度确认不能使这些候选丢失。后续从待办恢复，实际完成非临时故障结论后才释放；容量 20 条、7 天追溯期不变。
