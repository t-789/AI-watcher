# 测试集

用 [TEST-A](../../docs/TEST-A.md) 判定，用 [TEST-B](../../docs/TEST-B.md) 定位场景家族，按 [TEST-C](../../docs/TEST-C.md) 执行和留存，再按 [TEST-D](../../docs/TEST-D.md) 汇总。统一入口同时提供离线自动检查、显式真实模型模式和真人任务材料。

## 找用例

| 集合 | 家族 | 材料 |
| --- | --- | --- |
| REC | REC-01～06 | 推荐需求、资格、理由、候选不足、窗口和目标更新。相关性和资格分别断言 |
| VFY | VFY-01～03 | 复用 v1 冻结发布、来源计票和核验提示。跨标签及跨日用可控时钟 |
| BRW | BRW-01～02 | 原始轨迹、首页与相关推荐、搜索对照、双空态和展示容量 |
| PER | PER-01～02 | 固定事件与资料、多个专业角色、无事件与仅背景 |
| CAP | CAP-01 | DOM 与可见性的两种口径、曝光去重、切页字幕及播放归属 |
| DET | DET-01 | 固定时间、手算快照、稳定排序、提醒、环形队列及小根堆 |
| DAT | DAT-01～02 | 双库暂停／清空、恢复、错误与迟到结果 |
| OUT | OUT-01～02 | 外发白名单、凭据、只读轮询与不可信文本对照 |
| TASK | TASK-01～05 | 用户任务卡、浏览器入口和人工观察表 |
| UI | UI-01 | 合成页自动布局验证，以及键盘、状态和真实页共存的人工验收 |

目录下的 `cases.mjs` 直接放用例数据、断言或引用可复用的回归。若引用已有回归，对应脚本和标题写在用例定义内，运行时核查目标用例确实执行。`pilot-fixture.mjs` 提供首批合成视频和隔离 API 夹具。已有真实浏览库与用户账号不得用于自动验收。

## 运行

```bash
npm run test:dataset -- --list
npm run test:dataset
npm run test:dataset -- --set REC --case REC-04-03
npm run test:dataset -- --set REC --split holdout
npm run test:dataset -- --set TASK --manual
npm run test:dataset -- --set REC --case REC-01-07 --manual
```

默认离线执行 dev，未划分的集合照常执行。浏览器用例使用独立未登录 profile 和默认高位测试端口，端口已占用时改用 `E2E_PORT`。Chrome、可选 `puppeteer-core` 及实页环境见 [TESTING-QUICKSTART](../../docs/TESTING-QUICKSTART.md)。涉及真实站点和真人理解的用例应保留人工记录。

模型模式需要显式选择。VFY 复用 v1 的固定断言和检索快照，在原工具中分别记分。REC 的 18 条裁判校准题先独立人工盲评，才运行语义评分。评分方法、前置条件及原因留存见 [REC-01](business/REC/REC-01/README.md)。BRW 与 PER 的合成保留对照用于回放确定性判据，语义评审仍以任务卡和固定材料为准。

运行总表见 [runs.jsonl](runs.jsonl)。最新普通失败明细在 Git 忽略的 `tests/datasets/results/<账号>/`，CLI 打印当前文件路径。保留与轮换见 [TEST-C](../../docs/TEST-C.md#c3-留存规则)。
