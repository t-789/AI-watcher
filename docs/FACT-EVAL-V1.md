# 事实核验 v1 测评使用指南

要看助手能否从字幕挑对事实，运行抽取测评。要看它拿到一条断言和一批博查材料后能否判断对错，运行固定核验。两项可以分别运行。每轮核验复用同一批搜索结果，模型版本变化时仍可用相同材料做比较。

## 1. 准备环境

在项目根目录打开终端，安装 Node.js 22.13 或更高版本（推荐 Node 24 LTS）。以下命令直接使用 Node 内置模块；无需安装 npm 包、Chrome 扩展或启动本地服务。先验证运行环境和数据版本。

```sh
node --version
node -e "require('node:sqlite')"
node tools/check-fact-eval-release.mjs
```

末条命令应显示文件校验通过。遇到文件哈希错误，请在冻结版本的干净检出中重试。使用结果目录保存报告和模型缓存；下例用 `ignore/eval-v1/round1`，重复测量时换一个轮次名。以下 Node 命令也可在 PowerShell 中使用。

```sh
node -e "require('node:fs').mkdirSync('ignore/eval-v1/round1',{recursive:true})"
node tools/replay-authored-dataset.mjs --stage judge --offline-check --case AEVY4VVH --out ignore/eval-v1/round1/smoke.json
```

这一步使用离线桩走正式回放入口。报告应有三个完成的任务，模型 HTTP 尝试为 0。它用来排查路径、SQLite 和数据装配问题；模型质量请看下一步。

## 2. 配置模型并运行

真实测评需要当前终端进程的 `DEEPSEEK_API_KEY`，按 DeepSeek 实际用量计费。这里的测评脚本自己从环境变量读 Key 再传参：产品服务（`npm start`）不读环境变量，界面使用的 Key 在「用户设置 → 服务连接」配对后保存到 `<数据目录>/credentials.sqlite`。博查快照在本机，无需配置博查密钥。若已通过系统环境变量配置密钥，重新打开终端即可。也可以在 macOS 的 zsh 中隐藏输入，只供本轮终端使用：

```sh
read -rs 'DEEPSEEK_API_KEY?输入 DeepSeek API key 后回车：'
export DEEPSEEK_API_KEY
```

PowerShell 7 可使用 `$env:DEEPSEEK_API_KEY = Read-Host -MaskInput 'DeepSeek API key'`。密钥不用写入项目文件。可以先给下面的回放命令加 `--limit 2` 做小批试跑，正式测量时另开结果目录。

```sh
node tools/replay-authored-dataset.mjs --split dev --stage extract --cache ignore/eval-v1/round1/extract-cache.jsonl --out ignore/eval-v1/round1/extract.json
node tools/score-authored-dataset.mjs --report ignore/eval-v1/round1/extract.json --out ignore/eval-v1/round1/extract-score.json
node tools/replay-authored-dataset.mjs --split dev --stage judge --cache ignore/eval-v1/round1/judge-cache.jsonl --out ignore/eval-v1/round1/judge.json
node tools/score-authored-dataset.mjs --report ignore/eval-v1/round1/judge.json --out ignore/eval-v1/round1/judge-score.json
```

开发侧有 148 段视频、200 道可计分核验题（77 对、51 错、72 待补证）。定稿后要做独立验收，将 `--split dev` 改为 `--split holdout`，换新的输出和缓存路径。保留侧有 18 段、34 题（18 对、6 错、10 待补证）。运行途中失败时，检查报错与网络，再在新目录复测；复用旧缓存需要在结果中注明。

回放默认最多同时处理 10 段，每完成一段打印一次进度，例如 `[5/148]`。同一段内的核验题依次运行，报告按数据集顺序保存。遇到接口限流时可在回放命令末尾加 `--concurrency 3`，串行使用 `--concurrency 1`。

分别运行两阶段后，也可以离线配对评分。两份原始报告应来自同一轮、同一模型和同一批片段。

```sh
node tools/score-authored-dataset.mjs --report ignore/eval-v1/round1/judge.json --extract-report ignore/eval-v1/round1/extract.json --out ignore/eval-v1/round1/paired-score.json
```

交叉统计的分母是期望判对或判错的主断言主查题，分子是同一断言在抽取中命中且固定核验方向正确的题数。补查、次要断言和保护题单独计分。单阶段评分跳过交叉统计；评分 JSON 中未测阶段的指标为 `null`。

### 单独测试一条或几条断言

在项目根目录按片段查任务 ID。清单会列出断言原文、快照及待审状态，查询无需 Key。

```sh
node tools/replay-authored-dataset.mjs --split dev --list-tasks --cases Y6SXNZ8D,NYST8ZRA,XRAAK9M8
```

用 `--tasks` 传完整的 `片段/断言/快照` ID，多个用英文逗号分隔。下例只走这三道题的固定核验链路，使用离线桩，模型和检索请求均为零。要验证三条规则本身，可运行第二条命令，用保存的引文和模拟立场断言预期结果。

```sh
node tools/replay-authored-dataset.mjs --split dev --tasks Y6SXNZ8D/C1/S-8AE8A876,NYST8ZRA/C1/S-900F6476,XRAAK9M8/C2/S-037F7606 --offline-check
node --test --test-name-pattern="Y6SXNZ8D/C1|NYST8ZRA/C1|XRAAK9M8/C2" tests/core/fact-verification.test.js
```

需要测模型时，先按上节配置评测终端，再从第一条回放命令移除 `--offline-check`。每次定点运行默认在 `ignore/eval-v1/targeted/` 使用新报告和新缓存。报告保留任务 ID、预期、实际判定、计票引文和模型用量，可用原评分命令指定这份报告。分母仅为所选任务。重复 ID 只执行一次；任一 ID 无效或不属当前划分时整次提前报错；选中的待审任务仍记为跳过。

## 3. 解读结果

| 看哪里 | 回答什么问题 |
| --- | --- |
| 抽取报告的「召回」「主断言落在前 3 条」和「拒抽对照」 | 应抽候选找回了多少、重点事实排得多靠前、纯观点等片段有没有误抽。自动一对一匹配先比原文，再比包含关系。检查非逐字命中是否掉了主体、时间或否定，再检查中性输出是否是漏标事实。 |
| 核验报告的「应判对」「应判错」 | 在本组总数里，分别有多少同向、反向、弃判、来源矛盾、运行失败。例：某次应判错 51 题，其中同向 10 题，错误主张识别率按 10/51 计；弃判与失败保留在分母。 |
| 「保护集」及逐题记录 | 材料不足时应该待补证。单列误升级、自动展开资格和失败；可打开原始回放按任务、来源和原因复核。 |
| 原始 JSON 的 `usage`、`fee_cny`、`cases[].skipped_pending` | 查询本轮模型调用、估算费用和主动跳过的待审题。摘要、票数和最终判定须结合具体快照理解。 |

冻结版共有 1,383 条应抽原句、697 条应拒候选。296 个核验任务中 234 个计分，62 个待审。样本为自编字幕加真实博查快照，保留侧应判错仅 6 道，报告请保留实际计数。抽取和固定核验的分母不同，两个百分比不能直接相乘。真实查询召回及整条产品流程的成功率需要另测。

抽取的人工作答口径与实际复核记录见[抽取复核记录](../fixtures/verify-eval/authored-bocha-v1/抽取人工复核记录.md)。


## 复现和报告

在同一提交与发布版本下比较。记录 Node 版本、模型、数据指纹、dev 或 holdout、阶段、缓存状态及是否联网。抽取分开检查原句严格匹配和语义复核，注意指代、否定、时间与限定条件。固定立场只评价实际快照，独立记录运行失败和待审跳过。

发布版全量离线 judge 应形成 234 个可计分结果、62 个待审跳过，模型 HTTP 尝试为零。实际送判的题目可逐条校验 `sent_input_hash` 与 `expected_input_hash`。工作中遇到缺题、未知或重复 ID、未记账调用时标为不完整。部分早期任务沿用历史 gold，报告用 `expected_source` 区分 AI 初标和人工复核。

定点命令只在所选任务上计分。对线上真实检索覆盖和自然场景错误提示率另做独立验收。
