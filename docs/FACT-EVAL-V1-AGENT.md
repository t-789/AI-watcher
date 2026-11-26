# Agent 运行事实核验测评 v1

从项目根目录运行。[环境配置和四条测评命令](FACT-EVAL-V1.md)适用于开发侧与保留侧。数据入口是 [release-v1.json](../fixtures/verify-eval/authored-bocha-v1/release-v1.json)。用提交号和发布指纹标识数据版本。

1. 执行 `git rev-parse HEAD`、`git status --short`、`node --version`、`node tools/check-fact-eval-release.mjs`。记录影响产品或评分的未提交差异。冻结清单中的文件应逐个通过 SHA-256 校验。后续新标签、题目或补搜结果进入新版本。
2. 显式选择 `--stage extract` 或 `--stage judge`。调试用 `--split dev`；正式独立测量单独运行 `--split holdout`。用全新应用缓存、独立输出文件；只读真实博查快照。核验任务按 `case_id/claim_id/snapshot_id` 连接金标。62 个 pending 跳过。另有 7 条无快照的编写记录，未形成发布任务。
3. 离线复核可用新建的运行目录执行 `node tools/replay-authored-dataset.mjs --stage judge --split all --offline-check --out ignore/eval-v1/round1/offline.json`。应有 234 个核验结果、62 个跳过、0 个任务异常和 0 次模型 HTTP 尝试。对确实进入立场判断的任务逐条比对 `sent_input_hash` 与 `expected_input_hash`；无候选或选源后无需送判的题不会有送判哈希。离线桩结果仅用于检查链路。
4. 对真实模型回放显式指定 `--report` 和 `--out` 评分。按 split、阶段和期望分别给出分子、分母、反向、弃判、运行失败、待审跳过和费用。核对全量预期：开发侧 148 段、200 道可评分任务、42 道待审；保留侧 18 段、34 道可评分任务、20 道待审。出现缺题、未知任务、重复任务、错误或未记账的调用时，在汇报中标为不完整。
5. 对自动包含匹配和未标注输出复核语义，依据模型实际携带的上下文判断对象、时间、指标、量词、否定和转述。抽取关注原句可追溯与核查目标。并列的肯定与否定对照可只核查完整肯定命题；单独的否定命题保留否定词。固定核验只看该快照覆盖的命题；材料不足时即使知道客观答案也需待补证。

运行报告须标明模型名、应用缓存是否复用、运行时间、提交号、划分、阶段和离线/真实模型模式。记录 `expected_source`：部分早期任务沿用历史 gold，AI 初标和人工复核分别说明。输出样本数小时报告个数。生产服务、端口 3789、真实浏览库及浏览器账号均不参与本评测。

定点排查先用 `--list-tasks --cases <片段ID列表>` 查看发布任务，再用 `--tasks <完整任务ID列表>` 点名断言与快照。默认先加 `--offline-check` 查链路；校验立场规则可单跑具名回归。定点报告单独记账，注明所选任务数、实际执行数、待审跳过数及联网情况。[三题命令示例](FACT-EVAL-V1.md#单独测试一条或几条断言)
