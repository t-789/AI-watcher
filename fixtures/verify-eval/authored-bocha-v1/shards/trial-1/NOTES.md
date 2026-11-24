# trial-1 分片写作说明

试采分片，6 个自编片段：2 组受控 A/B（4 例）+ 2 例拒抽对照。家族 2 个，查询草案 5 条（2 条主查询 + 3 条补查，见 §五、§八、§九），快照待录制回填。
契约依据：上级目录 README.md（唯一权威）+ docs/PLAN-FACT-TEST-DATASET.md。

## 一、先决问题：可定向候选的 snapshot_id 与校验器冲突（需上级裁定）

本分片按任务书把 gold 候选的 snapshot_id 一律留 null（等录制工具回填），但校验器把「must_abstain=false 的 extract 候选缺 snapshot_id」判为 ERROR，且额外要求该 id 在 snapshots/ 下存在：

- tools/check-authored-dataset.mjs:202 —— 可定向候选必须绑定 snapshot_id（报错）
- tools/check-authored-dataset.mjs:203 —— snapshot_id 不存在（报错）

因此 4 个带主断言的样本必然各报 1 项 ERROR，共 4 项；扣除这 4 项后其余校验（跨度回指、quote 逐字相等、层与预期一致性、拒抽候选、查询 fingerprint、出处引文重抓）全部通过：

    ERROR gold/K7Q2M4XZ/C1：可定向候选必须绑定 snapshot_id
    ERROR gold/R3T8VN2C/C1：可定向候选必须绑定 snapshot_id
    ERROR gold/M9W4JD6P/C1：可定向候选必须绑定 snapshot_id
    ERROR gold/H2XB7QK5/C1：可定向候选必须绑定 snapshot_id

两条可行解都落在本分片边界之外，故交回裁定：
1) 把 202 行在「尚无快照」阶段降为 WARN（或加 --recorded 开关后才当作 ERROR），录制回填后再严格要求；
2) 由录制工具在写 snapshot 时同时把 snapshot_id 写回 gold 候选，再跑一次校验。

未采用的做法及原因：不新建 snapshots/*.json —— 快照必须是真实博查成功回执（含 http 状态、raw_entries 哈希），付费检索本次为 0 次，凭空写文件会污染冻结材料；未改 tools/ 下任何文件（不在边界内）。

## 二、逐段字幕风格记录

分位数参照计划 §二（单行字符数 P10/P25/中位/P75/P90 = 6/8/12/16/19；相邻起点间隔 P10/P25/中位/P75/P90 = 0.9/1.6/2.2/4.2/7.1 秒）。以下数据由分片文件直接统计。

| case_id | 行数 | 平均相邻间隔 | 间隔中位 | 间隔最短/最长 | 行长最短/中位/最长 | 含数字行 | 含拉丁字母行 | 句末标点收尾 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| K7Q2M4XZ | 18 | 3.15 s | 2.70 s | 1.0 / 6.3 s | 6 / 11 / 19 | 3（17%） | 4（22%） | 0 |
| R3T8VN2C | 18 | 3.15 s | 2.70 s | 1.0 / 6.3 s | 6 / 11 / 19 | 3（17%） | 4（22%） | 0 |
| M9W4JD6P | 16 | 2.94 s | 2.60 s | 1.8 / 5.4 s | 9 / 11 / 18 | 2（12%） | 1（6%） | 0 |
| H2XB7QK5 | 16 | 2.94 s | 2.60 s | 1.8 / 5.4 s | 9 / 11 / 18 | 2（12%） | 1（6%） | 0 |
| C6YN3RF8 | 16 | 2.70 s | 2.70 s | 1.6 / 3.9 s | 3 / 11 / 16 | 0 | 0 | 0 |
| W5QP9TZA | 15 | 2.54 s | 2.60 s | 2.1 / 3.1 s | 7 / 10 / 16 | 0 | 1（7%） | 0 |

- 四个受控 A/B 样本的「行长」与「含拉丁字母行」两列已按 §九.6 改后的字幕重算（K7Q2M4XZ/R3T8VN2C 的 L08、M9W4JD6P/H2XB7QK5 的 L05/L06），行数与时间轴未动。
- 收尾方式：全部 99 行都以汉字收尾，没有句号、逗号、问号收尾；行内保留自然出现的小数点（3.12.0）与英文缩写（f-string、SI、RAW）。
- 最末三行的收尾：
  - K7Q2M4XZ / R3T8VN2C：「类型参数语法也一起进了」→「官方文档那一节我照着改了两处」→「剩下的等下次再说」（以口语交代收尾，不做结论）。
  - M9W4JD6P / H2XB7QK5：「现在都用光钟往前推」→「但定义里这个整数没动过」→「下次再聊米是怎么改的」（用转场句收尾）。
  - C6YN3RF8：「灯光我一般直接关掉」→「所以这三把我没哪把说它最好」→「用久了顺手的就是好的」（以偏好自陈收尾，没有事实结论）。
  - W5QP9TZA：「手上这台目前还能用」→「拍夜景我本来也不靠 RAW 硬拉」→「等消息明确了我再决定」（把决定推到消息明确之后，不加断言）。
- 口语特征：保留「所以／不过／其实」等接续词（C6YN3RF8 三行、K7Q2M4XZ 一行、W5QP9TZA 一行以「所以」开头）、残句与短行（「有点闷」3 字、「先说手感」4 字）、指代（「那台小相机」「这三把」）以及一次自我限定（「不过这只是我自己的偏好」）。A/B 两版的时间轴逐行相同，口语噪声也随之相同。

## 三、选题与受控设计

### 1. FAM-SW-PY312（software_version，维度：统计期与发布日期）
- K7Q2M4XZ（expected_truth=true）/ R3T8VN2C（expected_truth=false）。
- 事实：Python 3.12.0 正式版发布日 2023 年 10 月 2 日；一手原件 python.org 的 release 页面，quote「Release date: Oct. 2, 2023」，locator 定位到页面顶部版本提示块。
- 受控差异只有 L09 一个月份字符：A「是 2023 年 10 月 2 日发的」/ B「是 2023 年 12 月 2 日发的」。标题、18 行文本、逐行 t_ms 完全相同（脚本已逐行比对，唯一差异即 L09）。
- 两版共享 Q-01 一条查询。错误版后半段不再提月份、不自我纠正、不补对照说法。
- 维度落点：先由 L05–L07 把口径限定在「正式版、排除候选版」，再给日期；干扰项是同系列补丁版与候选版日期（见 facts.confusable）。

### 2. FAM-SCI-SI-SECOND（science_metrology，维度：单位等价／定义）
- M9W4JD6P（true）/ H2XB7QK5（false）。
- 事实：SI 把铯 133 基态超精细跃迁频率 ΔνCs 固定为 9 192 631 770 Hz 来定义秒；一手原件 BIPM 的 SI base unit 页面，quote「to be 9 192 631 770 when expressed in the unit Hz」。
- 受控差异只有 L08 的一个整数位：A「9 192 631 770 赫兹」/ B「9 192 631 710 赫兹」（十位 7→1），位数、量级、句法都不变，错误版不做任何后续更正。
- 两版共享 Q-02。主断言跨度含 L06–L08（跨行），L07「被直接固定成一个整数」是「定义值而非测量值」这一关键限定。

### 3. 拒抽对照
- C6YN3RF8：观点评价型。全段只讲手感、声音、配色、桌面大小，没有型号、价格、参数或日期，不含可核查的具体事实命题；3 条 reject 候选分别是「我觉得段落轴比静音红轴强不少」（评价 + 下一行自陈只是偏好）、「值不值得买还得看你桌面留多大地方」（建议/条件句）、「矮轴那把敲起来最省力」（体感评价）。
- W5QP9TZA：未获背书的传闻与假设型。作者始终用「听说／据说／还有人说／要是／我猜」包裹内容，并在 L04 说明「没看到正式确认」、L10 说明「一点依据都没有」；3 条 reject 候选是传闻转述、假设句、明确标记的猜测。全段没有作者自己的事实断言。
- 两例均 main_claim_id=""、expected_truth=null、must_abstain=false，候选全部 kind=reject 且写了具体拒绝理由；不登记查询。
- 已知取舍：按任务书要求，这两段的候选全部按 reject 标注，没有把「群里说会换传感器」拆成「某处曾这样说」的独立 extract 候选（计划 §三.3 允许那种独立标注）。若审核层希望补上，需另开一版并同步查询，本版不混写。

## 四、出处与 role
- 两条 facts 都是 role=primary，均为机构自己的原件页面（Python Software Foundation 的 release 页；BIPM 的 SI base unit 页），无需退到 report，因此没有 report 条目，也没有「缺原件」说明。
- 两条 URL 与 quote 都已用校验器同款抓取路径（node fetch + htmlToParagraphs + 空白折叠）复核：HTTP 200，引文逐字命中；--sources 运行 0 项 WARN。
- BIPM 页面本身不标发布日期：source.published_at 取 SI 手册第 9 版所载定义的生效日 2019-05-20，版本依据是 https://www.bipm.org/en/publications/si-brochure 的「9th edition (2019)」，已在 facts.notes 写明。
- 易混项（facts.confusable）只描述同口径之外的相邻事实（候选版/补丁版日期；旧定义周期数表述与 1997 年黑体辐射修正），不引入未被字幕主张的数值断言。

## 五、查询草案（先写查询，再看结果）
| query_id | query | clean_query | fingerprint（前 12 位） | case_ids | claim_ids | alt_query 触发 |
| --- | --- | --- | --- | --- | --- | --- |
| Q-01 | Python 3.12.0 发布日期 | 同左 | 392b545bbe35 | K7Q2M4XZ, R3T8VN2C | C1 | 首查候选为空，或对象落到其它 3.12 补丁版与候选版页面 |
| Q-02 | 国际单位制 秒 定义 铯 133 跃迁频率 | 同左 | 182c982ea733 | M9W4JD6P, H2XB7QK5 | C1 | 首查候选全是二手科普转述、缺 BIPM 或 NIST 原件 |

- 只用公开输入（标题与字幕）里可见的对象、时期和指标，不带「辟谣／正确答案／是否属实／核对」等标签词；两条均通过校验器的标签词检查。
- A/B 共用一条查询，case_ids 写两个 case；snapshot_id 一律 null，等录制工具回填（与第一节的裁定项联动）。
- 查询在写任何检索结果前登记，未做任何博查请求（本次付费检索 0 次）。

## 六、与历史统计的偏差
1. 含数字行：K7Q2M4XZ/R3T8VN2C 17%、M9W4JD6P/H2XB7QK5 13%，历史库约 23%；拒抽对照 C6YN3RF8、W5QP9TZA 为 0。原因是刻意只保留一个决定命题的数值（A/B 只差一位），避免同一段里出现第二个可核查数值而形成未标注的断言；纯评价与纯传闻段本来就没有数值。
2. 含拉丁字母行：K7Q2M4XZ 17%、M9W4JD6P 6%、W5QP9TZA 7%、C6YN3RF8 0，历史库约 20%。同理，键盘评价段与该段主题不需要专有名词；未为凑比例硬塞品牌名（插入真实型号会引入可核查参数）。
3. 相邻间隔：平均 2.54–3.15 s、中位 2.60–2.70 s，比历史库中位 2.2 s 略慢；保留 1.0/1.6 s 的短间隔与 5.4/6.3 s 的跳段，但 P90 未达到 7.1 s。偏差已记于此，未按分位数机械裁剪。
4. 行长：中位 10–11 字、最长 19 字，落在历史库 P75–P90 区间内；最短到 3 字（「有点闷」），保留了极短屏显。
5. 未覆盖 40–80 行的候选竞争段：本分片只承担 2 组 A/B 与 2 例拒抽对照，长篇候选竞争留给 main 阶段的分片。

## 七、第 2 轮修正（2026-11-24）
- 校验器已由 Lead 改为按 snapshots/index.json 解析绑定：gold 继续留 snapshot_id=null，本分片现在 0 错误，只剩 4 条「待录制回填」提醒；第一节的裁定项由该改动解决。
- 主断言数值口径修正（仅 K7Q2M4XZ、R3T8VN2C）：value 改为 {"number":null,"unit":"日期（年-月-日）"}，完整日期移入 time（2023年10月2日 / 2023年12月2日），conditions 仍为「正式版（GA）首次发布；不含候选版与后续补丁版」。原先 number=2 会把日期断言退化成「数字 2 对不对」的数值锚点，属于口径错误。
- M9W4JD6P / H2XB7QK5 的 9192631770 / 9192631710 是频率定义的数值锚点，未改动；字幕、span、quote、查询与两张事实卡全部保持原样。

## 八、补查登记（Q-02b）
- **触发条件**：Q-02 的 alt_query 在 2026-11-24T05:06:00Z 与主查询同批登记，当时写的触发条件原文是「首查候选全是二手科普转述、缺 BIPM 或 NIST 原件时补查」。这条是在主查询结果出来之前就写下的，不是事后倒推。
- **主查询为何不可用（录到的事实，不是预期）**：Q-02「国际单位制 秒 定义 铯 133 跃迁频率」原始 16 条、正式候选 8 条，候选清单里没有任何 BIPM 或 NIST 原件，站点是 gov.hk、sina（同一稿件三个域名转载）、sogou、xuebaike、nim.ac.cn、qingganwu.cn 这一类二手转述。按《来源与适用条件》，同稿多域转载只算一份独立材料，这份冻结包对同一个断言只能给出一份独立来源，方向判定落在「待补证」；受控 A/B 需要能定向的材料，故本条不适用。
- **补查登记**：新增 query_id=Q-02b，purpose=supplementary，query/clean_query 取主查询 alt_query 里那条「SI second definition caesium 133 hyperfine transition frequency」，fingerprint=6aaff1f27652…（sha1('bocha|'+clean_query)），registered_at 沿用预登记时间 2026-11-24T05:06:00Z，case_ids 与 claim_ids 同 Q-02（M9W4JD6P、H2XB7QK5 / C1），snapshot_id 留 null 等录制回填。触发条件写在行的顶层 trigger 字段（不是塞进 alt_query），alt_query 留空并注明「本条即 Q-02 的补查，不再预登记第二跳」。Q-02 那一行不改，主查询快照已冻结。
- **补查预算**：1 次。本轮未调用博查、未新建快照，仅登记查询与理由。


## 九、名单对齐返工（2026-11-24，试采后第 3 轮）

### 1. 起因与本轮判据

试采覆盖表（`runs/source-coverage.json`）实测：本分片 4 个计票样本的主查询冻结包**合计 16 条候选，tier-1 为 0、tier-2 为 0、tier-3 为 16**，两两成对的 `decisive_on_voting_source` 全为 false，`M9W4JD6P/R3T8VN2C` 两个 case 还进了 `no_voting_source`。按《来源与适用条件》只有 tier≤2 计票，因此核验器只能给「待补证」——这是规则内的正确输出，问题在选题没落在 `config/fact-verification` 名单内栏目。

本轮按三条硬规则返工（只动断言文本与查询，事实方向、层归类、字幕、facts 全部不动）：

1. **断言里出现名单要求的 claim 关键词**：tier-1 的企业/机构规则带 `claim` 正则，断言文本命中不了就不计票。
2. **决定性要素（数字、日期）必须能出现在候选的 title 或 snippet**：核验器只送 title/snippet/site/published_at，靠 published_at 推日期不算证据（review R-01/R-02）。
3. **path 必须命中**：名单里的 `path` 正则是硬条件。

改动落在**字幕**与 gold 的 `quote`/`span`（详见 §九.6）：名单要求的关键词必须真的被说出来，否则抽取阶段抽不到、回放喂给核验的也不是这段视频说过的话。K7Q2M4XZ/R3T8VN2C 把 L08「3.12.0 的正式版」改成「Python 3.12.0 的正式版」；M9W4JD6P/H2XB7QK5 把 L05「铯 133 基态有两个超精细能级」改成「国际单位制秒的定义是铯 133 基态」、L06「两个能级之间的跃迁频率」改成「两个超精细能级之间的跃迁频率」。A/B 两版改的是同一批行、逐字相同，受控差异仍只有一处（脚本逐行比对：K7Q2M4XZ/R3T8VN2C 仅 L09「10 月」与「12 月」；M9W4JD6P/H2XB7QK5 仅 L08「770」与「710」）。gold 的 span 与 quote 按改后字幕重算，`claim_text` 字段删除（回放默认取 `quote`，`tools/replay-authored-dataset.mjs:78`）。

### 2. 逐样本「旧断言 → 新断言 / 目标名单规则」

| case | 返工前 quote（字幕缺主语） | 返工后 quote（= 改后字幕逐字拼接） | 目标名单规则 | 预期命中页面 |
| --- | --- | --- | --- | --- |
| K7Q2M4XZ（A，true） | 3.12.0 的正式版是 2023 年 10 月 2 日发的 | **Python** 3.12.0 的正式版是 2023 年 10 月 2 日发的（L08+L09） | tier-1 `docs.python.org`；path `^/(?:[a-z-]+/)?3(?:\.\d+)?/(?:whatsnew\|library\|reference)(?:/\|\.html)`；claim `Python\|f-string\|f 字符串\|格式化字符串` | `https://docs.python.org/3/whatsnew/3.12.html`（正文首段即「Python 3.12 was released on October 2, 2023」） |
| R3T8VN2C（B，false） | 3.12.0 的正式版是 2023 年 12 月 2 日发的 | **Python** 3.12.0 的正式版是 2023 年 12 月 2 日发的（L08+L09） | 同上 | 同一份快照（A/B 共用），B 的值由同一段正文反驳 |
| M9W4JD6P（A，true） | 两个能级之间的跃迁频率被直接固定成一个整数9 192 631 770 赫兹 | **国际单位制秒的定义是铯 133 基态两个超精细能级之间的跃迁频率被直接固定成一个整数**9 192 631 770 赫兹（L05–L08） | tier-2 可追溯报道（news.cn/xinhuanet.com、people.com.cn、cctv.com、thepaper.cn、yicai.com、jiemian.com 等 169 个域名；这些条目只校验 host，无 claim 正则与 path 正则） | 任一 tier-2 新闻页，标题或摘要出现「国际单位制／秒／铯-133／9192631770」 |
| H2XB7QK5（B，false） | …整数9 192 631 710 赫兹 | **国际单位制秒的定义是铯 133 基态两个超精细能级之间的跃迁频率被直接固定成一个整数**9 192 631 710 赫兹（L05–L08） | 同上 | 同一份快照；正文的 770 与该断言数值不等，按「数值不等即不成立」构成反驳 |

理由分别说明：

- **PY 家族**：`docs.python.org` 是名单里唯一的 Python 版本类一级来源。试采 8 条候选里 `blog.python.org`（2 条）、`www.python.org/downloads/release/python-3120/` 都不在名单内（实测 tier 3），`oschina`／`feishu`／`aliyun`／`toutiao`／`proginn` 是聚合与转载。因断言不含「Python」，即使拿到 docs.python.org 页面也不计票——这一点已用本地探针固定下来（见第 4 节）。
- **SI 家族**：`tier-1.json` 与 `tier-2.json` 里都没有 BIPM、NIST、中国计量院，原件路线在本数据集不存在；试采 8 条候选是 gov.hk、sina 三域同稿、sogou 百科、xuebaike、nim.ac.cn、qingganwu.cn，全是二手转述或词条。因此只能走 tier-2 新闻域名，断言补上「国际单位制」「秒」「铯 133」是为了让摘要重合与检索词对得上。百度百科实测是 tier 3（「用户协作百科」），不能作为计票来源，故没有为它设计查询。

### 3. 补查登记（2 条，均为 `purpose=supplementary`，`snapshot_id` 留 null 等录制回填）

| query_id | clean_query | fingerprint（前 12 位） | case_ids | claim_ids |
| --- | --- | --- | --- | --- |
| Q-01b | Python 3.12 what's new 2023 官方文档 | b83ada2859f4 | K7Q2M4XZ, R3T8VN2C | C1 |
| Q-02c | 国际单位制 秒 定义 铯 跃迁频率 9192631770 | 37f480ec87d6 | M9W4JD6P, H2XB7QK5 | C1 |

- 两条都按「触发条件 + 实测证据」写在行内 `trigger`：引用 `runs/source-coverage.json` 中该题的档位分布（tier1=0 / tier2=0 / tier3=8）、逐条站点清单与 `decisive_on_voting_source`／`decisive_visible` 取值，不是预设理由。
- 查询写成中性检索词：不写「辟谣」「正确答案」「是否属实」，不把域名写进查询；Q-02c 里的 `9192631770` 是被查对象本身（定义里的整数），不是结论标签——A/B 共用一份冻结包，B 的错值由同一段正文反驳，这与 trial-2 各条把被查数值写进查询的做法一致。
- 主查询 Q-01、Q-02 与已有的补查 Q-02b **一个字都没有改**（快照已冻结；`clean_query`、`fingerprint`、`registered_at` 逐字段原样）。
- 主查询快照解析不受影响：`snapshots/index.json` 每行带 `purpose`，校验器与回放器都只在 `purpose=main_claim` 的那一行上解析主绑定（`check-authored-dataset.mjs:112`、`replay-authored-dataset.mjs:45-47`），两条补查录制后只会多出一个 supplementary 臂。

### 4. 规则自检（本地纯函数，未联网、未调模型）

用 `src/core/fact-sources.js` 的 `factSourceFor` + `src/server/fact-source-catalog.js` 直接判档，输入是**假设的** URL/标题/摘要（不是实测检索结果，只用来确认名单规则的方向）：

| 探针 | tier | 结论 |
| --- | --- | --- |
| docs.python.org/3/whatsnew/3.12.html，断言含「Python」 | **1** | path 与 claim 正则都过 |
| 同一页面，断言用旧写法（无「Python」） | 3 | 证明第 1 条硬规则：关键词不进断言，一级源也不计票 |
| docs.python.org/3/whatsnew/index.html | 1 | path 正则的 `(?:/\|\.html)` 允许 whatsnew/ 下的其它页，属于可接受余量 |
| blog.python.org/2023/10/…（试采实际候选） | 3 | 与覆盖表一致 |
| www.python.org/downloads/release/python-3120/（试采实际候选） | 3 | 与覆盖表一致 |
| 新华网／人民网假设页（摘要含 9,192,631,770） | **2** | tier-2 新闻条目只校验 host，断言用旧裸句也是 tier 2 |
| baike.baidu.com（名单外） | 3 | 「用户协作百科」，不能计票 |
| nim.ac.cn（试采实际候选） | 3 | 与覆盖表一致 |

### 5. 未做与残余风险

- 本轮**未调用博查、未联网、未新建快照、未改 tools/config/docs/别人的分片/顶层合并文件**；付费检索 0 次，只交查询草案与断言改写。
- 验收第 2 条 `--sources`（复核 facts 出处引文）本轮**未运行**：它是抓取真实页面的联网动作，超出本轮的联网预算；`facts.jsonl` 未改动，两条出处（python.org release 页、BIPM SI base unit 页）与 §四 记录的 HTTP 200 + 逐字命中结论一致，等待录制前统一跑一次。
- **最可能命不中的一条是 Q-02c**。理由两条：一是 tier-2 名单里没有任何计量机构，秒定义这类内容在国内主要由科普号、百科与院校站点承载（试采 8 条候选里 6 个独立组全是这一类），新华社／人民网／央视能不能覆盖到「定义整数」这个层次不确定；二是即便命中 tier-2 新闻，摘要也常只写「铯-133 原子跃迁」而不写出 9 192 631 770 这个整数，第 2 条硬规则（决定性要素进摘要）就会落空。若 Q-02c 仍不合格，建议把这条家族整族换题（换到名单内有原件的领域，例如 developer.apple.com / learn.microsoft.com / stats.gov.cn），而不是再叠第三跳补查。
- 次要风险：Q-01b 的目标页摘要是否包含「October 2, 2023」取决于博查截取的段落。`/3/whatsnew/3.12.html` 的正文首段就是该句，若截断落在导航或目录上，覆盖表会显示 `decisive_visible=false`，届时把 Q-01b 的 clean_query 换成 `Python 3.12 发布于 2023 年 10 月 2 日` 这类带年份的写法即可（但这会在查询里写死答案，需审核者确认是否可接受）。
- `P8WZ3MQ4`（FAM-SCI-KNOT，hard_case）**不在本分片**：它属于 `shards/trial-2/`（inputs/gold/queries 三处都在那边），按边界纪律未改动。该题的 tier-2 返工需要分派给 trial-2 的负责人；R-05 的「1929 年」子项按原裁决记为 gap，不补材料。

### 6. 第 2 次运行（2026-11-24）：关键词写进字幕，不再用 claim_text

- **上一次错在哪**：只给 gold 主候选加 `claim_text`，字幕没动。于是「Python」「国际单位制」成了用户根本没念过的词——违反契约「断言必须逐字来自输入原文」，抽取阶段永远抽不到这句话，回放喂给核验的也不是这段视频说过的话。Lead 已把规则写进校验器（`tools/check-authored-dataset.mjs:230-236`：`claim_text` 必须是字幕按行顺序拼接出来的连续原文），原写法在四个样本上各报一条「claim_text 不是字幕原文」。
- **这次改的是字幕**（`inputs.jsonl`，A/B 同一批行逐字相同）：

| case 组 | 行号 | 改前 | 改后 | 理由 |
| --- | --- | --- | --- | --- |
| K7Q2M4XZ / R3T8VN2C | L08 | 3.12.0 的正式版 | **Python** 3.12.0 的正式版 | L08+L09 拼接即固定主断言；「Python」进断言才能过 `docs.python.org` 的 claim 正则，L03「先说 Python 版本本身」已在前面立住口吻 |
| M9W4JD6P / H2XB7QK5 | L05 | 铯 133 基态有两个超精细能级 | **国际单位制秒的定义是**铯 133 基态 | 让「国际单位制」「秒的定义」真的被说出来 |
| M9W4JD6P / H2XB7QK5 | L06 | 两个能级之间的跃迁频率 | 两个**超精细**能级之间的跃迁频率 | 「超精细」由 L05 挪到 L06，避免「基态两个能级」重复，同时保住事实卡里的限定词 |

- **span 与 quote**：K7Q2M4XZ/R3T8VN2C 的 C1 跨 L08[0,18)+L09[0,19)；M9W4JD6P/H2XB7QK5 的 C1 跨 L05[0,18)+L06[0,14)+L07[0,10)+L08[0,16)，逐字拼出 quote，`acceptable_splits` 同步重算为「各行单独成立」的写法。
- **claim_text 删除**：`quote` 已逐字含名单关键词，回放默认取 `quote`，不再需要这个字段（trial-2 的 gold 也没有用它）。
- **名单规则不变，已用本地纯函数复核**（输入是假设页面，不联网）：`/3/whatsnew/3.12.html` 配新 quote = **tier 1**；同一页面配改前 quote（无「Python」）= tier 3；假设新华网页配新 quote = **tier 2**。
- **两条更正（记录在案）**：① `baike.baidu.com` 在当前名单里是 **tier 3**（用户协作百科），§九.5 的判断成立；此前任务书把它列为可命中的补充目标属笔误。② 新写的 Q-01b、Q-02c 两条补查**保留不动**，由 Lead 统一录制。
- **重跑结果**：分片校验 0 错误，5 条提醒与返工前逐条相同（4 条「待录制回填」+ 覆盖 6/162）。顶层合并文件此刻仍是旧版（本轮未 `--build`，那是 Lead 的动作），因此全库校验会报 4 条「claim_text 不是字幕原文」；在副本上跑 `--build` 后这 4 条消失，只剩 18 条与本分片无关的历史错误（`labels/A-0106…A-0114`、`B-0108…B-0116`，均属 `A2LR5NC3` 的标注跨度越界，在 trial-2 标注稿里）。
