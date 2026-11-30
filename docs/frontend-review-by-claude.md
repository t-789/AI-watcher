# AI Watcher 扩展前端审核

> [!NOTE]
> 审核范围：`extension/content/` 下的 overlay、verify-panel、stream-analysis-panel、perspectives-panel，对照 [FRONTEND_DESIGN_SYSTEM.md](file:///Users/liuzy/Desktop/AI-watcher/docs/FRONTEND_DESIGN_SYSTEM.md) 与 AGENTS.md 的产品方向。本次只读了代码，**没有在浏览器里实际走查**，视觉层面的判断需要截图确认。

## 一、P0：信息架构偏离了"按需求推荐"这个核心方向

### 1. 核心功能入口被藏起来了
- **目标输入在「用户设置」里**（[overlay.js#L274](file:///Users/liuzy/Desktop/AI-watcher/extension/content/overlay.js#L274)、[#L672-L778](file:///Users/liuzy/Desktop/AI-watcher/extension/content/overlay.js#L672-L778)）。用户写下"想看什么"是产品主入口，现在却和字号、导出、清空数据放在一页。
- **「延伸浏览」排在概览最后**（[#L1468-L1493](file:///Users/liuzy/Desktop/AI-watcher/extension/content/overlay.js#L1468-L1493)）。顺序是：观察结论 → 最近点开 → B 站最近推荐 → 建议 → 延伸浏览。用户最想看的结果要滚过两段原始列表才能看到。
- **候选为空时整块消失**（[#L1256-L1258](file:///Users/liuzy/Desktop/AI-watcher/extension/content/overlay.js#L1256-L1258)），违反"候选不足时如实说明"的要求。
- 没设目标时，概览里也没有任何"设置目标"的引导。

**建议**：概览改成「我的需求（内联编辑）→ 为你挑选（含空状态与不足说明）→ 观察结论 → 近期记录（折叠）」。设置页只保留真正的配置项。

### 2. 「建议」和「延伸浏览」功能重叠
两块都是"给你几条可以看的内容"，链接样式、理由写法各不相同（[#L1212-L1273](file:///Users/liuzy/Desktop/AI-watcher/extension/content/overlay.js#L1212-L1273)）。建议合并成一个区块：代码确定的候选在前，搜索链接（去 B 站搜）作为"候选不足时的补充"放在区块末尾，并保留现有的视觉区分。

### 3. 「B 站最近推荐」列表价值偏低
它基本是 B 站首页的复刻，在概览里占的篇幅却很大。建议默认折叠或只显示前 3 条，加上"查看全部"。

## 二、P1：三套视觉语言并存，违反已审核的设计规范

| 面板 | 问题 | 位置 |
| --- | --- | --- |
| 浏览分析 | 整套米黄配色（`#fbf7f0` `#ece6da`），与冷灰/蓝体系冲突；字号写死 11–15px，**不响应三档字号**（违反规范 §2） | [stream-analysis-panel.js#L20-L47](file:///Users/liuzy/Desktop/AI-watcher/extension/content/stream-analysis-panel.js#L20-L47) |
| 专业视角 | 按钮无边框、圆角 8、最小高 40，跟 `.aw-btn`（有描边、圆角 6、最小高 36）不一致；颜色写死 | [perspectives-panel.js#L14-L18](file:///Users/liuzy/Desktop/AI-watcher/extension/content/perspectives-panel.js#L14-L18) |
| 内容核验 | 灰色系写死（`#657084` `#f3f5f8` `#52617a`），没有走 `--aw-*` token | [verify-panel.js#L116-L173](file:///Users/liuzy/Desktop/AI-watcher/extension/content/verify-panel.js#L116-L173) |

另外，抽屉里现在有**四种"标签/切换"样式**：主导航用下划线 tab，核验筛选用浅底药丸 `vp-tab`，统计依据目录用描边按钮，专业视角用下拉框。建议统一成两种：导航用 tab，筛选用 segmented control。

**建议**：把 token 提取成共享样式，所有面板只引用变量。这一步的视觉收益最大，风险也最低。

## 三、P1：文案踩了规范 §8 明令禁止的写法

- 浏览分析两栏的标题是「这次我看了什么 / 平台正在推荐什么」（[#L209-L210](file:///Users/liuzy/Desktop/AI-watcher/extension/content/stream-analysis-panel.js#L209-L210)），规范 §8 把它列为反例。
- 「AI 降级」（[#L333](file:///Users/liuzy/Desktop/AI-watcher/extension/content/stream-analysis-panel.js#L333)），规范同样点名禁止。
- 「校准 T0」「归类率」「命中的事件 · 成立/有迹象」都是内部术语（[#L253](file:///Users/liuzy/Desktop/AI-watcher/extension/content/stream-analysis-panel.js#L253)、[#L274](file:///Users/liuzy/Desktop/AI-watcher/extension/content/stream-analysis-panel.js#L274)、[#L289-L308](file:///Users/liuzy/Desktop/AI-watcher/extension/content/stream-analysis-panel.js#L289-L308)）。
- AI 改写按钮的 tooltip 写着「需要自己配置 DEEPSEEK_API_KEY」（[#L317](file:///Users/liuzy/Desktop/AI-watcher/extension/content/stream-analysis-panel.js#L317)），与现在的抽屉内服务配置不符。
- 推荐理由有口语化表达：「这个主题你刷得少」「你的推荐流里出现过，但你没点开」（[overlay.js#L1245-L1254](file:///Users/liuzy/Desktop/AI-watcher/extension/content/overlay.js#L1245-L1254)）。
- 「导出测试报告」「导出 JSONL」是开发者用语，面向用户可以改成「导出浏览记录」「导出诊断信息」。

## 四、P1：交互与状态反馈

### 刷新会破坏阅读状态（违反规范 §6）
- **浏览分析每 2 秒整块重建**（`container.textContent = ""`，[#L17](file:///Users/liuzy/Desktop/AI-watcher/extension/content/stream-analysis-panel.js#L17)、[#L108](file:///Users/liuzy/Desktop/AI-watcher/extension/content/stream-analysis-panel.js#L108)）。滚动位置、按钮焦点都会丢失，只保留了一个 details 的展开状态。
- **专业视角每 500ms 可能整段 `replaceChildren`**（[#L352](file:///Users/liuzy/Desktop/AI-watcher/extension/content/perspectives-panel.js#L352)、[#L385](file:///Users/liuzy/Desktop/AI-watcher/extension/content/perspectives-panel.js#L385)）。每次 `role=status` 节点都是新建的，读屏器可能反复播报。
- 对比之下，核验列表已经做了按说法增量更新（[verify-panel.js#L534-L570](file:///Users/liuzy/Desktop/AI-watcher/extension/content/verify-panel.js#L534-L570)），可以照这个做法改。

### 按钮设计
- 核验的主按钮会在「现在核验 / 核验新内容 / 重试 / 核验中…」之间切换，旁边还有一个「重新核验」（[#L412-L416](file:///Users/liuzy/Desktop/AI-watcher/extension/content/verify-panel.js#L412-L416)、[#L519-L521](file:///Users/liuzy/Desktop/AI-watcher/extension/content/verify-panel.js#L519-L521)）。「核验新内容」和「重新核验」同时出现时，用户分不清区别。建议把后者降级成次要文字按钮，并写明「全部重新核验」。
- 「自动分析」开关的按钮文字不随状态变化，状态只写在旁边的小字里（[perspectives-panel.js#L291-L298](file:///Users/liuzy/Desktop/AI-watcher/extension/content/perspectives-panel.js#L291-L298)）。建议做成真正的视觉开关（拨钮），或者让文字直接显示状态。
- 浏览分析的「AI 改写：开/关」也是同样的问题，而且没有 switch 语义。
- 「记录当前页面问题」把结果写进按钮文字本身，之后不会恢复（[overlay.js#L1046](file:///Users/liuzy/Desktop/AI-watcher/extension/content/overlay.js#L1046)）。「导出测试报告」没有 `type`、忙碌态和成功提示（[#L1012-L1021](file:///Users/liuzy/Desktop/AI-watcher/extension/content/overlay.js#L1012-L1021)）。
- 专业视角的反馈按钮点完后，提示出现在区块顶部的 error 位置，离按钮很远（[#L340-L351](file:///Users/liuzy/Desktop/AI-watcher/extension/content/perspectives-panel.js#L340-L351)）。

### 数据管理区
- 「暂停 / 刷新 / 导出 / **清空** / 导出报告」五个按钮权重相同，排在同一行（[overlay.js#L1008-L1022](file:///Users/liuzy/Desktop/AI-watcher/extension/content/overlay.js#L1008-L1022)）。危险操作紧挨着「刷新」，容易误点。建议把「清空数据」单独放到底部的危险区，用内联二次确认代替 `window.confirm`。
- 「刷新」和「暂停采集」是高频操作，却放在设置页；空状态还在提示用户「可在『用户设置』中刷新」（[#L1440](file:///Users/liuzy/Desktop/AI-watcher/extension/content/overlay.js#L1440)）。建议把刷新放到观察页页首，暂停放到抽屉头部或悬浮球的右键/长按菜单。

## 五、P2：内容核验页的阅读体验

- **结论徽标排在原句后面**（[verify-panel.js#L704-L705](file:///Users/liuzy/Desktop/AI-watcher/extension/content/verify-panel.js#L704-L705)），长句时徽标会被挤到行尾或下一行，扫读困难。建议「徽标 + 时间戳」放在第一行，原句放第二行。
- **一句话的判断依据被折叠在「查看来源」里**（[#L710-L711](file:///Users/liuzy/Desktop/AI-watcher/extension/content/verify-panel.js#L710-L711)），首层只能看到原句和标签。按规范 §7"先结论、再解释"，`assessment_basis` 应该放在首层，来源列表再折叠。
- 每条来源都带一个「按标题查找 ↗」（Bing），有原链接时显得多余（[#L691-L692](file:///Users/liuzy/Desktop/AI-watcher/extension/content/verify-panel.js#L691-L692)）。建议改成更弱的样式，或者收进次要菜单。
- 「采集与核验进度」里的文字很像诊断输出：「倍速按媒体秒、重复区间去重。字幕 N（原始 M，相邻重复 K）」（[#L530](file:///Users/liuzy/Desktop/AI-watcher/extension/content/verify-panel.js#L530)）。普通用户只需要知道「已观看 X 秒，再看 Y 秒开始核验」，细节可以放进诊断里。
- 页内可能同时出现 `statusHint`、`subHint`、`factsStatus` 三个同样式的提示框，层级不清。
- 命名不统一：Tab 叫「内容核验」，页内标题是「当前视频」，下面又有「多视角 · 事件补充」和「专业视角」两个同级 h2。专业视角本身就是一大段长内容，建议在核验页内再分成「事实核验 / 事件与视角」两个分段。

## 六、P2：悬浮球、抽屉框架

- **「未配置 Key」的灰色球看起来和离线几乎一样**（[overlay.js#L76](file:///Users/liuzy/Desktop/AI-watcher/extension/content/overlay.js#L76)），但采集其实在正常工作，容易让人以为插件坏了。同一件事还会以顶部提示、chip「当前使用基础分类」、灰球三种形式重复出现（[#L562-L584](file:///Users/liuzy/Desktop/AI-watcher/extension/content/overlay.js#L562-L584)、[#L632-L636](file:///Users/liuzy/Desktop/AI-watcher/extension/content/overlay.js#L632-L636)）。建议保持蓝球，只加一个小角标。
- 球上最醒目的数字是采集卡片数，对用户的意义不明确，也无法据此行动。可以考虑改成显示「有 N 条推荐 / 有核验结果」这类可行动信息。
- 页脚始终显示推荐曝光样本（[#L1399-L1411](file:///Users/liuzy/Desktop/AI-watcher/extension/content/overlay.js#L1399-L1411)），在核验页和设置页没有关系。建议按当前 tab 切换内容，或只在推荐观察页显示。
- 「统计依据」既是二级 tab，又是带「‹ 返回概览」的子页（[#L438](file:///Users/liuzy/Desktop/AI-watcher/extension/content/overlay.js#L438)、[#L1350](file:///Users/liuzy/Desktop/AI-watcher/extension/content/overlay.js#L1350)），两种导航心智叠在一起。建议去掉二级 tab，只保留从结论进入的子页。这样二级导航只剩「概览 / 浏览分析」，或者干脆把浏览分析提为一级。
- 观察结论只取第一条触发的提醒（[#L1184](file:///Users/liuzy/Desktop/AI-watcher/extension/content/overlay.js#L1184)）。有多条时，应提示「另有 N 项」。
- 百分比保留两位小数，如「12.35%」（[#L486](file:///Users/liuzy/Desktop/AI-watcher/extension/content/overlay.js#L486)）；首层建议取整，依据页再保留精度。对照图每个主题都有两行，10 个主题就是 20 行（[#L817-L836](file:///Users/liuzy/Desktop/AI-watcher/extension/content/overlay.js#L817-L836)），可以把明细数字并进同一行，或改成 tooltip。
- 标题用 JS 截到 26 字（[#L497](file:///Users/liuzy/Desktop/AI-watcher/extension/content/overlay.js#L497)），宽抽屉下也会被截断。建议改用 CSS `line-clamp: 2`。
- 抽屉标题栏可以水平拖动（[#L1752](file:///Users/liuzy/Desktop/AI-watcher/extension/content/overlay.js#L1752)），对一个全高侧栏来说用途不大，还会和"拖动选择文字"的习惯冲突。已经有宽度调节，这个功能可以考虑去掉。
- 导航用 `button + aria-pressed`，没有 `role=tablist` 和方向键切换，可访问性可以再补一步。

## 七、建议的推进顺序

1. **统一 token 和组件样式**（浏览分析、专业视角、核验三处），并让浏览分析响应字号。属于小范围修改，风险低。
2. **文案清理**：规范 §8 的违规项和开发者用语。
3. **修复刷新导致的状态丢失**：浏览分析和专业视角改成增量更新。
4. **概览信息架构重排**：需求输入前置，合并建议与延伸浏览，补空状态。属于复杂改造，需要先出方案并经审核。
5. **核验卡片重排**：徽标前置，判断依据放到首层。
6. 悬浮球状态语义、页脚、二级导航的收敛。
