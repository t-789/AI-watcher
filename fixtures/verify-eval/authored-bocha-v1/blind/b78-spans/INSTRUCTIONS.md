# 第一阶段：只读标题与字幕，交抽取标注

本目录**只有**标题、简介与字幕，没有任何检索材料。你的任务：圈出全部可独立核查的事实断言。

对每个片段写一行到上级目录 labels/<你的标注者名>-spans.jsonl：
{"case_id":"CASEID","input_version":"从 inputs.jsonl 抄","claims":[{"claim_id":"C1","kind":"extract","claim_text":"逐字原句","claim_span":[{"line_id":"L04","start":0,"end":11}],"reason":null}]}

要求：
1. 应抽的标 kind=extract；易误抽但该拒的标 kind=reject 并写一句具体理由（评价/问句/假设/被后文否定的转述/未获背书传闻/无对象残句）。
2. 跨度按行 + Unicode 码点左闭右开，可跨相邻行，不能跳段拼接；多个独立事实分别列，不要合并成一句，也不要因为「模型可能多抽」而删掉合理事实。
3. 该段没有任何可核查事实时写 claims: []。
4. 不联网、不看任何检索材料、不看别人的标注稿。
