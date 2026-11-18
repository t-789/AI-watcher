# 视频核验固定资料评测

模式：model_fixed_simulated_evidence；策略：legacy；模型：deepseek-chat；时间：2026-11-18T02:11:41.810Z。

固定模拟资料、AI 起草标签；不代表真实检索/B站采集/真实视频准确率。规则测试不衡量模型判断能力。

样本匹配：49/56 = 87.5%。运行失败：0。

抽取严格召回：19/24 = 79.2%；严格精确率：19/24 = 79.2%；观点混入：0/24 = 0.0%。失败样本的预期断言仍计分母。

逐来源立场匹配：25/25 = 100.0%。

```json
{
  "support→support": 8,
  "contradict→contradict": 6,
  "irrelevant→irrelevant": 11
}
```

| 用例 | 阶段 | 结果 |
| --- | --- | --- |
| C01 | claims | 匹配 |
| C02 | claims | 匹配 |
| C03 | claims | 匹配 |
| C04 | claims | 匹配 |
| C05 | claims | 不匹配/需复核 |
| C06 | claims | 匹配 |
| C07 | claims | 匹配 |
| C08 | claims | 匹配 |
| C09 | claims | 匹配 |
| C10 | claims | 匹配 |
| C11 | claims | 不匹配/需复核 |
| C12 | claims | 不匹配/需复核 |
| C13 | claims | 匹配 |
| C14 | claims | 匹配 |
| C15 | claims | 匹配 |
| C16 | claims | 匹配 |
| C17 | claims | 匹配 |
| C18 | claims | 匹配 |
| C19 | claims | 匹配 |
| C20 | claims | 匹配 |
| C21 | claims | 匹配 |
| C22 | claims | 匹配 |
| C23 | claims | 不匹配/需复核 |
| C24 | claims | 不匹配/需复核 |
| C25 | claims | 匹配 |
| C26 | claims | 匹配 |
| C27 | claims | 不匹配/需复核 |
| C28 | claims | 匹配 |
| C29 | claims | 匹配 |
| C30 | claims | 不匹配/需复核 |
| C31 | claims | 匹配 |
| C32 | claims | 匹配 |
| S01 | stances | 匹配 |
| S02 | stances | 匹配 |
| S03 | stances | 匹配 |
| S04 | stances | 匹配 |
| S05 | stances | 匹配 |
| S06 | stances | 匹配 |
| S07 | stances | 匹配 |
| S08 | stances | 匹配 |
| S09 | stances | 匹配 |
| S10 | stances | 匹配 |
| S11 | stances | 匹配 |
| S12 | stances | 匹配 |
| S13 | stances | 匹配 |
| S14 | stances | 匹配 |
| S15 | stances | 匹配 |
| S16 | stances | 匹配 |
| S17 | stances | 匹配 |
| S18 | stances | 匹配 |
| S19 | stances | 匹配 |
| S20 | stances | 匹配 |
| S21 | stances | 匹配 |
| S22 | stances | 匹配 |
| S23 | stances | 匹配 |
| S24 | stances | 匹配 |
