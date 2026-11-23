# 事实核验逻辑地图（数据比对 · 域名分级 · 档位判断）

> 用途：把现有**已实现**的核验判断拆成可逐条对照代码的说明，供开发、答辩与后续评测使用。
> 性质：阅读地图，不是新口径。与 `docs/VERIFY-SPEC.md` 冲突时以 SPEC 与代码为准；本文不改变任何阈值、门控或产品立场。
> 状态（2026-11-23）：门控、抽取、检索、立场判断与校验、去重分级、档位聚合、文案、浮层均已实现；**阈值、域名表、提示词规则均未完成人工评测校准**，"已实现"不等于"已验证准确"。

> 2026-11-23 更新：§3–4 的旧四档细则用于兼容投影和历史结果。当前来源分类、计票、提醒与界面以 [事实核验规范](VERIFY-SPEC.md) 为准。

## 0. 一句话原则

**AI 只负责"读"，代码负责"判"。** 模型做两件事：抽出可核验的断言、逐个来源判断支持/反驳/无关；"这一票算不算、给哪一档、要不要打扰"全部由确定性代码决定（`src/core/*` 纯函数，可单测、可复现、阈值原样落库）。

## 1. 全链路

```
视频(标题/简介/热评/已显示字幕)
   │ ①门控 gateVerification（代码：内容类型 + 主题）
   ▼
断言抽取（LLM extractClaims / planVerification）── 逐字子串校验（代码）
   │ ②候选 ≤8 → 选择 ≤3（LLM 建议，代码校验与兜底）
   ▼
检索 search.js（每条断言 1–2 次）── 相关度过滤、去重、域名清洗
   │
   ▼
来源选择 selectForJudgement（代码）── 注册域名去重 → 相似度去重 → 按档位取前 6
   │ ③档位 1–3 送判断；档位 4 只作相关链接
   ▼
立场判断 judgeStances（LLM：support / contradict / irrelevant + quote + subject + diff + missing）
   │ ④服务端逐条校验与绑定 validateStances + bindQuote（代码，可降级）
   ▼
档位聚合 aggregateVerdict（代码）── S/C 计数 + 阈值规则 + 原因码 + 时效
   │
   ▼
固定模板文案 renderVerdict（代码） → 落库 → 浮层展示 / 自动展开
```

每步的"谁能改结果"是硬边界：模型不能输出总体结论或档位；代码不接受模型给的来源 id 之外的任何来源，也不替模型补引文。

## 2. 数据比对逻辑（这句 vs 这条来源）

### 2.1 六层校验

一条来源要"记一票"，必须依次通过六层。任何一层不通过都**不计票**（`stance` 一律落 `irrelevant`），并尽量留下可解释的降级码。

| 层 | 比什么 | 判定依据 | 不通过时 |
| --- | --- | --- | --- |
| L1 可核验性 | 断言是不是可外部核对的具体陈述 | `validateClaims`：逐字出自输入、长度、kind、私人陈述、问句/猜测 | 丢弃或进 `deferred`，不检索 |
| L2 引文 | `quote` 是否逐字出自这条来源 | `hay`（标题+摘要+可选正文段落）`includes(quote)` | 降级 `irrelevant`（无码） |
| L3 对象 | `subject` 与断言核对对象是否同一 | `bindQuote`：`sameObjectStrict` / 别名 / 中文数字 / 政策限定名 / 锚点在引文 / 案件名佐证 | `subject_mismatch` / `quote_subject_mismatch` / `ambiguous_subject` |
| L4 条件 | 地域、年份、单位、条件是否出现或冲突 | `scopeReport` 三分：matched / mismatched / unknown | `condition_mismatch`（明确冲突）或 `scope_unknown`（缺） |
| L5 指标与数值 | 统计资料的指标、每个数值及单位是否逐项对上 | `bindStatistic` + `metricBefore` + `valueOccurrences` + `numericRival` + `derivedRatio` | `metric_mismatch` / `value_mismatch` / `ratio_mismatch` / `scope_unknown` |
| L6 时点与排他 | 当时状态 vs 后来结果；"首次/唯一"是否有材料 | `temporalState` / `exclusiveClaimUnbacked` | `partial_coverage` |

支持票另有一道"比反驳更严"的门槛（`blockingConditionMissing`）：地域没对上、或出现只差一个字的邻近写法时，**不给支持票**，改记 `scope_unknown`。若断言既没有身份锚点、模型也没给出合法的 `subject`，对象与统计绑定（`bindQuote`）整段跳过，只剩引文与条件校验——这也是抽取阶段要尽量给出 `entity` 的原因。

### 2.2 对象身份：只接受有界归一

比对键 `identityKey`：NFKC + 去空白 + 小写 + 去标点，但**保留**影响身份的后缀、代次、尺寸与型号边界。

**接受的"同一对象"：**

| 情形 | 例子 | 代码 |
| --- | --- | --- |
| 逐字相同（忽略空白/大小写/标点） | `小米电视 S Pro` = `小米电视S Pro` | `sameIdentity` |
| 品牌前缀省略（唯一别名） | `荣耀WIN2` = `WIN2`（短名是长名后缀 + 多出的是纯中文品牌 + 短名含字母/数字） | `omittedBrandAlias` |
| 中文数字写法 | `嫦娥六号` = `嫦娥6号`（只转紧跟「号/代/届/期/版」的数字串） | `normaliseNumerals` |
| 政策限定名更具体 | `电动自行车新规` ⊂ `电动自行车CCC认证新规`（去掉限定词后等于原名） | `specifierSubject` |
| 锚点就在引文里 | 断言讲 Python 的 f-string，引文含 Python 且 subject 没引入新身份 | `anchor_in_quote` |
| 案件名叠字漏/多一字 | 同一金额 + ≥2 个共有事件词佐证 | `corroboratedCaseName` |
| 数量修饰不算身份 | `42余万条设备记录` = `设备记录` | `sameClaimSubject` / `countedNoun` |

**拒绝的（一律当另一个对象）：** `AX2`（拉丁前缀）、`X20`（非后缀）、`X2 Pro/Max/青春版`（型号/中文版本后缀）、多一个数字或年份的型号（`小米电视6` ≠ `小米电视`）。`findMentions` 在匹配时检查前后边界，`X2` 不会命中 `X20`、`AX2`、`X2 Pro`。

**引文里出现"别的对象"** → `ambiguous_subject`，多对象整段不因为"里面提到 subject"就被采信（`competingMentions`：同族另一款 + 身份锚点里的另一个对象）。

**两类特殊的身份处理：**

- **区域是条件，不是对象**：`splitRegion` 把 `中国嫦娥6号` 拆成 `{region: 中国, rest: 嫦娥6号}`；只拆「区域 + ≥3 字专名」，`中国联通` 不拆。区域表只认中国/韩国/日本/美国/英国/德国/法国/俄罗斯/印度/欧盟/台湾/香港/澳门及语言同指写法。
- **发布/预测方不是核对对象**：`联合国发布了…` 里的联合国是"谁在说"，名字后紧跟 发布/公布/表示/预计/预测/宣称/报道/通报/指出/称 时，不进对象锚点（`isPublisherEntity`）。

### 2.3 条件三分：出现 / 明确冲突 / 没写

`scopeReport` 只做三分，**不自动把"没写"当一致**：

| 状态 | 含义 | 后果 |
| --- | --- | --- |
| `matched` | 条件在引文（或来源标题/正文段落）里出现 | 正常参与 |
| `mismatched` | 来源写了**另一个**年份或**另一个**地域 | `condition_mismatch`，整票作废 |
| `unknown` | 条件没写 | 不给支持票（`scope_unknown`），但不判"有出入" |

细节：

- **年份两层识别**：来源文本里的年份必须带「年」或区间分隔（`2019-2024年`），所以 `2000mAh`、`1999元`、`X2000` 不会被当成"另一个时点"；锚点自身可以是裸四位年份（它来自断言限定）。
- **地域分句优先**：数值/对象所在分句点名了国家就以该句为准（引文写韩国、标题写中国 → 按韩国判）；「全国」是**弱别名**，材料里只有一个具体国家时继承它，否则按断言自身国家；港澳台不与中国互判"另一个国家"。
- **单位/口径没有可靠的冲突判据**，只记 `matched` 或 `unknown`，不反向清票（真机：来源参数页不写型号年份，仍算支持）。

### 2.4 数值与统计资料：逐项绑定

只有断言里出现**带单位的数值**（`954万`、`6.77‰`、`3.1%`）**且能抽出指标名词**时才走统计路径；`mAh`、`Hz` 这类硬件参数、或抽不出指标的句子走原来的普通路径（`claimValues` / `metricKeysOf`）。

| 步骤 | 规则 |
| --- | --- |
| 指标 | 从 subject 与断言原句抽指标名词并收核心形式（`全年新出生人口`→`出生人口`）；指标在材料里缺席 → `metric_mismatch` |
| 数值归属 | 每个数值只认**最近的、位于其前面的**指标名词（`metricBefore`，窗口 30 字）；挂在别的指标名下 → `metric_mismatch` |
| 出现判定 | 必须按**完整数字 + 单位**比对：`54万` 不能从 `954万` 里截出，`6.77‰` ≠ `6.77%`（`valueOccurrences` 检查前后字符边界） |
| 支持路径 | 断言里每个数值都要在材料里按指标归属找到；主数值核得上、只差"比去年少 N"的比较差时，记 `uncovered`，不推翻支持 |
| 反驳路径（`diff=number`） | 断言的值本来就不该出现，但必须有**同对象、同一年、同一指标、同一单位**的另一个数值（`numericRival`）；同值、上一年的值都不算 |
| 比例断言 | 来源同一统计短语给出本期数 + 同比增减量时，按方向还原上期数（下降：本期+差值；上升：本期−差值），再以差值除以上期数；容差取字幕精度的 ±2 个末位单位；方向不同或超容差 → `ratio_mismatch`；算出的算式写进 `derived.note` |
| 单位提示 | 完整数字一致、量词不同（`万对` vs `万人`）时不推翻支持，只记 `unit_note` 提示对照原音 |

### 2.5 时点、排他性与转写差异

- **时点**（`temporalState`）：`future`（将会/预计/有望）、`ongoing`（正在/尚未/还未）、`done`（已/成功/完成/落地）。断言是前两者、来源是 `done` → 来源只覆盖后来的结果，记 `partial_coverage`，不给支持票。
- **排他性**（`EXCLUSIVE_MARK`）：`未被 / 从未 / 尚无 / 首次 / 第一个 / 唯一 / 首个 / 前所未有 / 世界首`。这些限定必须在**引文**里、且落在**提到该对象的同一分句**；只有标题写了"首次展示国旗"不能给"这个区域未被触及"作保 → `partial_coverage`。
- **转写差异**（`transcriptionNear`）：长度相同、只差**一个汉字**的数量短语（`一车一电` / `一车一池`）记 `suspected_transcription`，只做展示提示，不给支持票；`多/余` 是同义修饰，先剥掉再比；数字/单位不同不算转写差异。

### 2.6 降级码与"是否计票"

所有降级都是 `stance = "irrelevant"`，**不计票**；区别只在能否解释、以及是否值得补查正文。

| 降级码 | 含义 | 附带的语义 |
| --- | --- | --- |
| `quote_subject_mismatch` | 引文里找不到 subject，标题辅助也不成立 | — |
| `subject_mismatch` | 锚点对象与 subject 不是同一个 | — |
| `ambiguous_subject` | 引文里同时出现别的对象，归属不明 | — |
| `condition_mismatch` | 来源写的是另一个年份/地域 | 软降级：`relevant` + `prior_stance` |
| `value_mismatch` | 被采信的指标不在对象所在分句 | 软降级 |
| `metric_mismatch` | 数值挂在同一材料的另一个指标上 | 软降级 |
| `ratio_mismatch` | 由材料算出的比例与断言不同 | — |
| `scope_unknown` | 对象对得上，但条件/数值在材料里没出现 | 软降级 |
| `partial_coverage` | 来源讲的是后来的结果，未覆盖当时状态 | `relevant` + `prior_stance` |
| `evidence_conflict` | 摘要与正文说法不一致 | 不据此给整句结论 |

"软降级"（`SOFT_DOWNGRADES`：`condition_mismatch` / `value_mismatch` / `metric_mismatch` / `scope_unknown`）会保留 `relevant: true` 与 `prior_stance`，用于界面区分「题目相关、缺证据」和「当前材料不足」，也是正文补查的候选条件。

### 2.7 正文补查（试验功能，默认关闭）

`VERIFY_FETCH_BODY=1` 才装配读取器，默认不抓正文。

- **触发**：摘要判 `irrelevant` + `relevant: true` + 模型明确点名缺哪类证据（`missing ∈ number/date/condition/metric`）+ 没有对象类降级（只允许 `scope_unknown`）。摘要已给出立场的不补查。
- **预算**：每条断言最多 1 页、每轮最多 2 页；偏好档位高、排名前的来源。
- **判定**：只有模型标成 `evidence=web_body`、且引文能在**选中的正文段落**里逐字找到，才替换摘要判定；引文其实出自标题/摘要 → `quote_not_in_body`，保留原判定。
- **不新增票**：正文判定**替换**同源的摘要判定；摘要与正文矛盾 → `evidence_conflict`，该源不计票。
- **缓存**：立场缓存键包含正文文本摘要值，正文改了就重算。

### 2.8 结论身份与版本

- 结论身份 `claimIdentity = sha1(text, context.entity, context.qualifiers, semantic.expression/attitude/object_state)`。只按文本认领旧结论会把"句子抽对、对象换了"当成已核过。
- 立场规则变更必须升 `STANCE_PROMPT_VERSION`（当前 `v20`），旧缓存自动不命中；来源策略变更升 `VERIFY.sourcePolicyVersion`（当前 `2026-11-23d`），旧结论标 `needs_reverification`、不参与自动弹窗、优先重核。

## 3. 旧来源四档（兼容投影）

### 3.1 四档

落在 `src/core/constants.js` 的 `SOURCE_TIERS`；按**完整主机名最长后缀**匹配，**表外一律档位 4**。

| 档 | 定位 | 域名（初版全表） | 在判定中的作用 |
| --- | --- | --- | --- |
| 1 | 官方 / 政府 / 学术 / 统计机构 / 厂商自家产品页 | `gov.cn`、`edu.cn`、`ac.cn`、`who.int`、`un.org`、`arxiv.org`、`nature.com`、`science.org`；厂商官网见 §3.3 | 可单独作为反驳依据之一 |
| 2 | 主流媒体 / 百科 / 官方媒体 | `xinhuanet.com`、`news.cn`、`people.com.cn`、`cctv.com`、`chinanews.com.cn`、`thepaper.cn`、`caixin.com`、`yicai.com`、`wikipedia.org`、`baike.baidu.com` | 需 ≥2 个独立来源 |
| 3 | 门户 / 行业媒体 | `ifeng.com`、`sina.com.cn`、`sina.cn`、`sohu.com`、`163.com`、`qq.com`、`ithome.com`、`smzdm.com`、`17173.com`、`notebookcheck.net`、`notebookcheck-cn.com`、`macworld.com`、`cnet.com` | 只能辅助；反驳全是此档时最高只能到 `partially_off` |
| 4 | 自媒体 / 论坛 / 视频站 / 未知域名 | `zhihu.com`、`bilibili.com`、`weibo.com`、`douban.com`、`tieba.baidu.com`、`csdn.net`、`baijiahao.baidu.com`、`toutiao.com`、`xiaohongshu.com`、`mp.weixin.qq.com`、`mp.sohu.com`、`dy.163.com`、`blog.sina.com.cn`、`k.sina.com.cn`、`forum.notebookcheck.net`、`forums.macworld.com` | **不参与判定**，只作"相关链接" |

### 3.2 匹配算法

1. `hostOf(url)`：只接受 http/https，取 `hostname` 小写并去掉开头的 `www.`；非法 URL 返回空串。
2. 规则按域名长度**降序**排列，逐个 `host === domain || host.endsWith("." + domain)`，**最长后缀先命中**。
3. 例：`mp.weixin.qq.com` → 档 4（压过 `qq.com` 的档 3）；`tieba.baidu.com` → 4 而 `baike.baidu.com` → 2；`finance.sina.com.cn` → 3；`notsina.com.cn` → 4（后缀必须按域名边界匹配，不是字符串后缀）。
4. 空 host 或解析失败 → 档 4。

### 3.3 厂商官网例外（`VENDOR_SITES`）

`mi.com`、`huawei.com`、`honor.com`、`apple.com`、`nvidia.com`、`amd.com`、`intel.com`、`qualcomm.com`、`arm.com`、`samsung.com`、`asus.com`、`lenovo.com`。

- 断言原文或查询词里出现该厂商关键词（中英文，如 小米/xiaomi/redmi）→ 档 1（自家产品参数的第一手来源）。
- 没出现 → 档 3，而不是档 4（"厂商网站说别家的事"仍是有编辑责任的行业来源）。
- 纯 ASCII 关键词要求单词边界，避免 `arm` 命中 `warm`。

### 3.4 去重与独立性（先于分级计数）

`selectForJudgement` 的顺序是**先清洗 → 按站点去重 → 按相似度去重 → 再按档位取前 6**：

1. 丢弃无 host 或无标题的条目（`dropped.invalid`）。
2. 同一**注册域名**（`site`，来自 `search.js` 的 `registrableDomain`，如 `sina.com.cn`）只留 1 个：按"档位升序、原检索排名升序"取第一个，其余记 `dropped.same_site`。Notebookcheck 中英文站按同一出版方合并（`notebookcheck.net`）。
3. 标题+摘要的**字符二元组 Jaccard ≥ 0.6** 视为同一篇转载，只留第一个（`dropped.similar`）。真实例子：小米电视 180Hz 的发布稿在凤凰/17173/新浪摘要一字不差，只算 1 个来源。
4. 档位 1–3 送模型判断，最多 `maxJudgedSources = 6`，编号 `s1..s6`；档位 4 最多 `maxRelatedLinks = 5`，只进 `related`。

### 3.5 分级如何影响结论

- 档位 4 **完全不参与** S/C 计数，只在结论下方以"相关链接（不作为判断依据）"展示。
- `contradicted` 要求反驳来源里**至少 1 个档位 ≤ 2**；反驳全是档位 3 时最高 `partially_off`。
- 档位数字**不直接展示给用户**（浮层不显示"档位 2"），用户看到的是来源四类判据与"相关链接"分组。

### 3.6 状态与局限

表是 2026-11-06 的初版、**未在评测集上校准**。已知风险：表偏窄时大量来源落到档 4，结论会系统性偏向 `undetermined`（设计上宁严勿错）。另有一个实现细节：站点去重按**注册域名**做，所以同一注册域下的门户页与自媒体子站只留一条、取档位更高者（如 `news.qq.com` 与 `mp.weixin.qq.com` 只算一个来源），不会因为"公众号文章"单独多出一票。SPEC 要求补"表外域名占比"统计。

## 4. 旧四档判定（兼容投影）

### 4.1 五档与两个门控状态

| 档位 | 用户文案 | 主动弹出 | 产生位置 |
| --- | --- | --- | --- |
| `contradicted` | 检索到的来源与这句说法不一致 | 是 | 聚合 |
| `partially_off` | 与来源部分一致，但有出入（数字/时间/范围） | 是（可被用户关掉） | 聚合 |
| `consistent` | 检索到的来源与这句说法一致 | 否 | 聚合 |
| `undetermined` | 没有检索到足够的独立来源，无法判断 | 否 | 聚合（带原因码） |
| `not_applicable` | 这类内容不做事实核验 | 否 | 门控 |
| `pending` | 还没打标，暂时无法判断 | 否 | 门控 |

`not_applicable` / `pending` 是**门控状态，不是核验结论**，不参与 S/C 计数。用户可手动越过门控（`gate_override`），该结论永不自动弹出。

### 4.2 计数口径

输入是 `aggregateVerdict({ claim, judged, related, search, judgeOk })` 中已去重、档位 1–3、已标立场的 `judged`：

- `S` = `stance === "support"` 的条数；`C` = `stance === "contradict"` 的条数。
- `counts.independent` = **judged 总条数**（含 `irrelevant`），不是"相关来源数"
- 去重与档位过滤已在 `selectForJudgement` 完成，聚合层不再去重

### 4.3 判定顺序（先命中先返回）

| 顺序 | 结果 | 条件 | 阈值（`VERIFY.thresholds`） |
| --- | --- | --- | --- |
| 0 | `undetermined` + `search_unavailable` | 检索不可用（额度/熔断/不可达/超时） | — |
| 0 | `undetermined` + `judge_unavailable` | 有来源但立场判断降级/失败 | — |
| 0 | `undetermined` + `no_sources` / `only_low_tier` | judged 为空（有档位 4 时用后者） | — |
| 1 | `contradicted` | `C ≥ 2` 且 `S = 0`，且反驳里至少 1 个档位 ≤ 2 | `minIndependentContradict = 2` |
| 2 | `partially_off` | `C ≥ 1` 且 `S ≥ 1`（来源分歧）；或 `C ≥ 2`、`S = 0`（反驳全是档位 3） | — |
| 3 | `consistent` | `S ≥ 2` 且 `C = 0` | `minIndependentSupport = 2` |
| 4 | `undetermined` | 其余：`conflict_unclear`（只有 1 个反驳）/ `single_source`（只有 1 个支持）/ `insufficient_support`（阈值被调高时）/ `no_relevant`（S=C=0） | 兜底 |

取向是**严**：弹窗代表"我们很有把握"，所以单一来源的反驳一律不构成 `contradicted`。

### 4.4 `undetermined` 原因码

| reason | 含义 | 文案要点 |
| --- | --- | --- |
| `no_sources` | 没检索到相关来源 | "没有检索到相关来源" |
| `only_low_tier` | 只有档位 4 | "来源尚不足以作为判断依据，可展开相关链接" |
| `no_relevant` | 来源都与断言无关 | "摘要没有提供足够的对应信息" |
| `single_source` | 只有 1 个独立来源支持 | "仍需交叉验证" |
| `insufficient_support` | 支持数没到阈值（阈值调高才出现） | "支持来源数量不足" |
| `conflict_unclear` | 有来源提出不同说法但不足以下结论 | "不足以下结论" |
| `judge_unavailable` | 立场判断没跑成 | "未能完成来源比对" |
| `search_unavailable` | 检索运行时不可用，`detail` 带具体原因（`budget_exhausted` / `all_engines_suspended` / `unreachable` / `timeout` / `disabled` / `auth_failed` / `quota_exhausted` / `rate_limited` / `upstream_error` / `bad_query`） | 按 detail 选固定句 |
| （引擎问题） | 顶层仍是 `search_unavailable`，`detail = engines_unresponsive`：原始结果 0 条、被过滤 0 条、又有引擎无响应 | "部分检索引擎暂时无响应"——是"没搜成"，不是"没搜到" |

### 4.5 时效与差异类型

- **时效**：`kind ∈ {number, event, time}` 且**所有计票来源**（support/contradict）都带合法日期、且都早于检索时间 365 天以上 → `stale: true`，结论后追加"来源较旧，数据可能已变化"。任何一条计票来源缺日期或较新，都不标 stale。
- **diffs**：只取反驳来源的 `diff`，去重后保留 `number / time / scope`；只在 `contradicted` / `partially_off` 时输出，文案写成"（数字不同、时间不同…）"。

### 4.6 自动提示资格与打扰

- `pickPopup` 只在 `contradicted` / `partially_off` 里挑一条：`contradicted` 优先，同档取 `t` 最早，再按数组顺序。
- 参与挑选前先过滤：`gate_override`、用户标记"判错了"（`user_disputed`）、`source_policy_version` 过期的结论都不自动弹（可查看）。
- 扩展端再兜一层：同一视频只弹一次、**每天最多 3 次**（`DAILY_POPUPS`）、用户按 `kind` 关掉"这类"后不再弹；跳过自动展开的轮次仍会展示结论。
- 自动核验轮次与弹窗是两套限额：服务端每内容 24 小时最多 6 次自动轮次、同轮冷却 60 秒、新字幕 ≥120 字才触发；弹窗是上面那 3 次。

### 4.7 文案与来源四类

结论文案由 `renderVerdict` 按固定模板拼：原句 → 档位句 → 来源列表 → 相关链接 → 时效 → **依据范围** → 检索时间。依据范围必须出现"仅基于检索到的 N 个来源的标题与摘要（有正文时为标题、摘要与网页正文），不代表全部信息"，`basis=partial_transcript` 时追加"你只看了 X%"。

来源卡的四类判据（`classifySource`，纯展示、不调模型）：

| 类 | 标签 | 触发 |
| --- | --- | --- |
| `contradict` | 与这句有出入 | `contradict` 且无降级码（按 `diff` 说数字/时间/范围） |
| `mismatch` | 对象或条件对不上 | `MISMATCH_CODES` 之一，或 scope 里有另一年份 |
| `scope_unknown` | 题目相关，缺少对应证据 | `scope_unknown` / `partial_coverage` / `evidence_conflict`，或有 `relevant` 但没判据 |
| `support` | 支持这句 | `support` 且无降级码（按 `basis` 说依据） |
| `insufficient` | 当前材料不足 | 以上都不成立（旧记录缺判据字段时也落这里） |

我们自己的措辞禁止出现 `VERIFY.bannedWords`（虚假/谣言/错误/造谣/不实/假的/假新闻/骗局/欺骗），单测遍历所有模板锁住。

## 5. 参数速查

| 参数 | 值 | 位置 |
| --- | --- | --- |
| `maxClaims` / `candidateClaims` | 3 / 8 | `VERIFY` |
| `maxJudgedSources` / `maxRelatedLinks` | 6 / 5 | `VERIFY.thresholds` |
| `minIndependentSupport` / `minIndependentContradict` | 2 / 2 | 同上 |
| `similarityJaccard` | 0.6 | 同上 |
| `staleDays` | 365 | 同上 |
| `maxTranscriptChars` | 12000 | `VERIFY` |
| 检索：`maxResults` / `minRelevance` / `minFullTerms` / `snippetMaxChars` | 8 / 0.2 / 1 / 600 | `SEARCH` |
| 正文补查：每轮页数 / 每断言页数 / 正文段落 | 2 / 1 / 40 段 × 600 字 | `FETCH` |
| 自动轮次 | 20%（30–180 秒）、冷却 60 秒、新字幕 120 字、24h ≤6 次 | `verifier.js` |
| 自动展开 | 同视频 1 次、每天 ≤3 次 | `verify-panel.js` |
| 版本 | 立场 `v17`、来源策略 `2026-11-21d`、输入策略 `2026-11-18a` | `ai.js` / `constants.js` |

## 6. 容易误解的点

1. **"没搜到"不是"错"**：`no_sources` 只能落 `undetermined`；引擎无响应是 `engines_unresponsive`，连"没搜到"都不算。
2. **单一反驳不构成"不一致"**：`C = 1` 一律 `undetermined(conflict_unclear)`；误报比漏报伤人更重。
3. **"一致"要 2 个独立来源**：1 个支持只能 `single_source`；同一篇通稿转 5 家仍算 1 个。
4. **档位 4 不投票**：`bilibili`、`zhihu`、公众号文章只作相关链接，不影响结论。
5. **支持 ≠ 没看到**：支持票要求对象、指标、数值、地域、年份都对上；材料"没写"只记 `unknown`，不给票也不判"有出入"。
6. **模型说反驳不算数**：`diff=number` 的反驳必须有同指标、同单位、同年份的另一个数值；否则降为缺证据。
7. **档位不等于准确率**：所有阈值、域名表、提示词规则都是待校准设计参数，`contradicted` 的误报率尚未用评测集验证。
8. **`counts.independent` 不是"有效来源数"**，它包含被判 `irrelevant` 的来源。

## 7. 已知局限（不要读成已完成）

- 默认只用标题 + 摘要判断（正文补查是试验功能、默认关闭），摘要没有关键事实时多数来源只能 `irrelevant`。
- 同名不同产品（不同厂商同型号名）没有实体消歧；别名只接受"品牌前缀省略"，其余同指一律按不同对象处理。
- 单位/统计口径（含税/不含税、平均/峰值）没有可靠的冲突判据，只记 `unknown`。
- 域名表偏窄，且未统计"表外域名占比"。
- 阈值、门控、弹窗限额均未在真实数据上校准；`docs/VERIFY-SPEC.md` §11 的验收线（误报 ≤1/20 等）尚未跑。
- 历史评测是模拟/回放数据，标签待人工复核；不能据此宣称误报率下降。

## 8. 代码与测试索引

| 关注点 | 代码 | 回归测试 |
| --- | --- | --- |
| 门控 | `src/core/verify.js#gateVerification` | `tests/core/verify-gate.test.js` |
| 档位聚合 / 弹窗选择 | `src/core/verify.js#aggregateVerdict`、`#pickPopup` | `tests/core/verdict.test.js` |
| 域名分档 / 去重 / 相似度 | `src/core/sources.js` | `tests/core/sources.test.js` |
| 对象/条件/数值绑定 | `src/core/claim-context.js` | `tests/core/claim-context.test.js`、`evidence-match.test.js` |
| 立场校验 | `src/server/ai.js#validateStances` | `tests/server/stances.test.js`、`stance-subject.test.js`、`verify-statistics.test.js` |
| 编排 / 复用 / 轮次 | `src/server/verifier.js` | `tests/server/verify-*.test.js` |
| 文案与来源四类 | `src/core/verify-text.js` | `tests/core/verify-text-criteria.test.js` |
| 浮层展示与打扰 | `extension/content/verify-panel.js` | `tests/ext/verify-panel-criteria.test.js`、`node tools/e2e/verify-check.mjs` |
