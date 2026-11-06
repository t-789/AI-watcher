# 想法与待议事项

> 记录讨论中出现、但还没排期的想法，供后续开发参考。每条写清：想法、为什么、已知约束。做了就搬进正式文档并在这里划掉。

## 1. 悬浮窗提示"开启字幕后我能帮你核对视频里的说法"（2026-11-05，用户提出）

- **想法**：用户在视频页、但播放器没有显示字幕时，悬浮窗给一个轻提示："开启字幕后，我能帮你核对视频里的说法"。没有字幕可选的视频则如实写"这个视频没有字幕，只能根据标题和简介判断"。
- **为什么**：B 站默认不开字幕，而我们只读屏幕上显示的字幕。字幕覆盖率直接取决于用户会不会主动开。这个提示是用最低成本提升覆盖率的办法，也不需要越过"只读屏幕上已显示文字"的口径。
- **触发条件（建议）**：门控判定为 `eligible`（资讯/科普/评测类）、已播放 ≥ 一定秒数、且 `subtitle_seen=false`；每个视频最多提示一次，用户点"不再提示"后永久静默。
- **约束**：
  - 只能提示，**不能**替用户去点字幕按钮（不做账号/界面操作，见规则 9 与 COMPLIANCE）。
  - 判断"这个视频有没有字幕可选"要读播放器字幕菜单（DOM 里有 `bpx-player-ctrl-subtitle-nolan` = "暂无字幕"之类的节点），但**该节点在 DOM 里似乎一直存在**，需真机确认怎么区分"有"和"没有"。
  - 提示文案不能暗示"没开字幕就核验不了"的压力，保持可忽略。
  - 属于视频页浮层（PLAN-VERIFY 阶段 5）的一部分，不放进抽屉。

## 2. 跳过的部分说了什么？（开放问题）

- 原目标："避免用户因为跳着看而错过真相"。真机数据证明现有口径做不到：我们只拿得到**显示过**的字幕，没看的部分没有文本（见 `docs/VERIFY-SPEC.md` §3）。
- 现在能诚实说的：覆盖率与 `basis=partial_transcript`，即"你只看了 X%，没看的部分没有分析"。
- 想真正做到，只有两条路，都越过当前口径，需要组内决定：读完整字幕文件（接近 5.6(3) 与 8.2，见 COMPLIANCE）；或本地语音转写（已决定暂不做）。

## 3. 检索服务（待定）

见 PLAN-VERIFY 阶段 2。候选：博查（有免费包，见下）、自部署 SearXNG（免费，但稳定性自担）。检索层按适配器写，输出统一为 `{title,url,snippet,site,published_at}`，两者可替换。

博查价格（用户 2026-11-05 查看官方文档截图）：Web Search API 目录价 ¥0.036/次（= ¥36/千次）；免费试用 1000 次（3 个月）、体验包 1000 次 ¥3.6（3 个月）、标准包 1000 次 ¥36（1 年）、1 万次 ¥320、10 万次 ¥3000；AI Search API ¥0.06/次。限速按累计充值分档：Tier 0（¥0）为 1 QPS / 30 QPM / 1000 次每天。价格以官方页面为准。

### 3.1 SearXNG 本机试用结果（2026-11-05）

**组内约定：不用 Google 系引擎**（对爬虫敏感）。SearXNG 默认开着 `google cse`，必须显式排除——下面的配置用**白名单**，并且要给百度/必应/搜狗/360 显式写 `disabled: false`（它们在默认配置里是关的，`keep_only` 只保留、不启用）。

部署（Docker，只监听本机；配置放 `ignore/temp/searxng/`，不进 git）：

```zsh
mkdir -p ignore/temp/searxng
cat > ignore/temp/searxng/settings.yml <<EOF
use_default_settings:
  engines:
    keep_only: [baidu, bing, 360search, brave, wikipedia]   # 搜狗(崩溃)、DuckDuckGo(一直验证码)已剔除
engines:
  - {name: baidu, disabled: false}
  - {name: bing, disabled: false}
  - {name: 360search, disabled: false}
server:
  secret_key: "$(openssl rand -hex 24)"
  limiter: false
search:
  formats: [html, json]
  default_lang: "zh-CN"
EOF
docker run -d --name ai-watcher-searxng --restart unless-stopped -p 127.0.0.1:8888:8080 \
  -v "$PWD/ignore/temp/searxng/settings.yml:/etc/searxng/settings.yml" searxng/searxng:latest
# 验证没有 google：
curl -s http://127.0.0.1:8888/config | python3 -c "import json,sys; print([e['name'] for e in json.load(sys.stdin)['engines'] if e['enabled']])"
docker stop ai-watcher-searxng      # 暂停；彻底删除：docker rm -f ai-watcher-searxng
```

用真实抽出的 5 条断言查询试（**不含 Google**）：

- **能用，但比含 Google 时差**。5 条里 3 条拿到了直接印证的页面（小米电视 180Hz：凤凰网/新浪/搜狐/17173；Cortex-X1 乱序窗口：搜狐、维基百科、网易），1 条一般（3744 控色分区：只有 B 站测评页能印证，其余是小米官网首页和无关的小米汽车），1 条被噪声污染（骁龙865：前几条是百度百科的「骁」字词条、汉典）。
- **引擎很不稳**：连续试了十来次后，百度 `Suspended: CAPTCHA`（被暂时封了）、DuckDuckGo 一直 CAPTCHA、搜狗 `unexpected crash`、Brave 偶尔 `too many requests`。实际只剩**必应 + 360 搜索 + Brave** 在出结果。
- **响应 2.8–4.6 秒**（含 Google 时 0.7–2.8 秒）。
- 结论：**适配器必须**①把"某个引擎无响应"当作正常情况并记录 `unresponsive_engines`；②对结果做确定性的相关度过滤（查询词与标题/摘要的词重合度太低的丢弃，可挡掉「骁」字词条这类噪声）；③摘要里的样式代码要清洗；④B 站、知乎等按 VERIFY-SPEC §5 属第 4 档。
- 查询词会发给必应/360/Brave 等（与任何搜索 API 一样会离开本机），所以查询只用断言的 `query` 字段，不带账号、不带 URL。
- 倾向：开发阶段可用 SearXNG（免费），但答辩演示要稳的话，博查（免费 1000 次 + 体验包 ¥3.6）更可靠。适配器做成可切换，最终看实测。
- **适配器已实现**（`src/server/search.js`，2026-11-06），上面几条"必须做"都已落地，验收结果见 `docs/PLAN-VERIFY.md`。
