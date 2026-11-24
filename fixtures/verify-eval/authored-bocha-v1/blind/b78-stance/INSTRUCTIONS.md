# 盲标指令（只在本目录工作）

本目录只有产品实际接收的输入字段（标题、简介、字幕）与冻结检索材料。不要打开上级目录的 gold.jsonl、facts.jsonl、queries.jsonl、review.jsonl、manifest.json，也不要看别人的标注稿。

## 第一阶段：只看字幕，定应抽跨度
1. 读 inputs.jsonl 的每个片段（只有 case_id、标题、简介、字幕）。
2. 摘出你判为「可独立核查的事实断言」的句子：每条给 claim_text（原句，逐字取自字幕）、claim_span（line_id + 行内 Unicode 码点左闭右开，可跨相邻行；跳段不能拼出新主张），以及你自己的编号 C1、C2…按出现顺序。
3. 判为不该抽的句子也要列出来：kind=reject 加一句具体理由（评价、问句、假设、被后文否定的转述、未获背书的传闻、无对象残句等）。
4. 若整段没有可核查事实，就写 claims: []，并说明理由。

## 第二阶段：再看冻结材料，标立场
1. 对每一条你摘出的 claim，读快照的 raw_entries、candidates、dropped。
2. 逐条目给 stance：support / contradict / irrelevant / unverifiable；给逐字短引 quote（必须能在该条目的 title/snippet/summary 里找到）。
3. 标 applicability（对象、时间、口径、单位是否对应）、source_role（primary / report / reference）、independent_group（同稿转载、镜像、明确引用的共同原件算同一组）。
4. 若材料不足，明确写出：原句要求什么、当前材料具体少什么、为何也不能反驳。

## 输出（两种文件，都写到上级目录的 labels/ 下）
1. 抽取稿：<标注者名>-spans.jsonl，一行一个片段：

   {"case_id":"CASEID","claims":[{"claim_id":"C1","kind":"extract","claim_text":"原句","claim_span":[{"line_id":"L04","start":0,"end":11}],"reason":null}]}

2. 立场稿：<标注者名>.jsonl，一行一条：

   {"label_id":"A-0001","annotator":"blind-a","case_id":"CASEID","claim_text":"你摘出的原句","claim_span":[{"line_id":"L04","start":0,"end":11}],"snapshot_id":"S-XXXX","entry_index":3,"quote":"逐字短引","stance":"support","coverage":["value"],"applicability":"对象、时间、口径对应","source_role":"primary","original_url":"https://example.org/x","independent_group":"g1","gap":null,"note":""}

gold_claim_id 不要填（那是审核阶段的对齐动作）。若结论是「材料不足」，snapshot_id 填该 claim 对应的冻结包，entry_index 填 0，gap 写 {decisive_gap, why_not_refutable}。

## 纪律
- 不看作者答案、不看待测系统输出、不看另一名标注者。
- 不联网检索（唯一允许的材料就是快照）；不调用博查。
- 引文必须逐字出自快照文本，不改写、不补单位。
