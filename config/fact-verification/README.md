# 事实核验来源名单

每条规则在 JSON 中独占一行。服务启动时读取，编辑后重启本地服务。调整会影响证据票数时，同步更新 `src/core/constants.js` 的 `VERIFY.sourcePolicyVersion`，旧结果会提示重新核验。

| 文件 | 用途 |
| --- | --- |
| [tier-1.json](tier-1.json) | 发布机关、官方文档、厂商规格等一手资料的限定规则 |
| [tier-2.json](tier-2.json) | 可追溯的编辑部报道、测试和明确标注来源的平台栏目 |
| [tier-3.json](tier-3.json) | 社区、聚合、参考资料与待复核主机 |
| [legacy-sources.json](legacy-sources.json) | 四档兼容投影与专业视角共用的原有规则 |
| [pinyin-index.json](pinyin-index.json) | 同音纠错校验用的无声调拼音反排表（由 Unihan_Readings.txt 离线生成，GB2312 常用字，含多音字） |
| [t2s-chars.json](t2s-chars.json) | 事实核验匹配副本用的 1-to-1 等长繁→简单字表（由 OpenCC `data/dictionary/TSCharacters.txt` 离线导出，Apache-2.0；仅取单字首候选并保证 UTF-16 等长，共 3002 项；只用于匹配/比较，不改写展示文本与逐字引文） |

每行至少填写 `host`、`publisher`、`scope`、`reason`。主机填小写，省略开头的 `www.`。默认仅匹配该主机，显式设置 `suffix: true` 时允许以点号为边界匹配子域。待复核项目用 `publisher: null` 和 `pending: true` 标记。

`path`、`exclude`、`title`、`claim` 是大小写不敏感的正则，分别限制栏目路径、排除栏目、来源标题与断言范围。JSON 字符串中的反斜杠要转义。具体主机优先于父域，有栏目限制的规则优先于同主机的通用规则。厂商规则用 `category: "vendor"` 标识，适用于规格及自家产品文档。表外机构回退规则用 `category: "agency_fallback"`，只有标题中的机构能与断言范围对应时可用；不含地方本级限定且明确转发中央机构通知或国家标准的表外政务页面归入二档并按原发布机构归组。多发布者栏目用 `attribution: true`，正文摘要或标题中要有可追溯到名单发布者的出处（显式转载标注、规范新闻电头或一档机构标题前缀）。已确认的改名、译名和别名可填入 `aliases`。同一出版方的镜像应使用相同的 `publisher`。

`encyclopedia: true` 标记有书面编审的百科条目，聚合层据此把二档票表述为「百科参考条目」。维基百科保持三档，仅在非时效学科/科普断言下由代码按其正文路径条件升档，不在名单里单独列二档规则。

`answer_bank: true` 标记题库/问答解析来源（作业帮 `zybang.com`、`zuoyebang.com` 等）。同一发布方的题库页按原件归组；某一方向的票全部来自 `answer_bank` 时结论封顶 `weak_*`，标准模式不自动弹窗。`textbook: true` 标记官方教材/课程来源（人民教育出版社、国家中小学智慧教育平台），评估依据显示为「官方教材/课程资料」。这两类标记只影响聚合与展示，不改变栏目、路径与断言范围校验。

`science_ref: true` 标记官方科研机构、学会、博物馆、科普平台或官方卫生健康机构，评估依据显示为「官方科研/科普机构」；`course_platform: true` 标记高校在线课程平台（中国大学MOOC、学堂在线、中国高校外语慕课平台等），按平台归组，显示为「在线课程平台」。二者均按二档正常计票，不触发题库解析的弱封顶；单条仍为弱结论。`textbook`、`science_ref`、`course_platform` 互斥，按页面的主要性质选择一种。

历史博查缓存按不同 URL 和不同查询统计。名单覆盖其中的 382 个主机、955 个不同 URL。

| 归档结果 | 主机 | URL |
| --- | ---: | ---: |
| 有一档栏目规则 | 9 | 10 |
| 有二档栏目规则 | 159 | 462 |
| 已归为三档参考 | 86 | 315 |
| 三档待复核 | 128 | 168 |

前三行共 254 个主机、787 个 URL。这张表按主机归档，具体文章仍按栏目、署名与适用范围判级。配置只保存站点规则和归档理由。

检查入口为 `node --test tests/core/fact-verification.test.js tests/core/sources.test.js`。审核时请保留栏目例外，特别是官方域名上的社区、署名转载与产品宣传。
