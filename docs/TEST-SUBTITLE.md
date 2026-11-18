# 字幕采集与核验：人工测试说明

> 给在真实 B 站上测试的人看。字幕在 B 站默认**不开**，且选择器只能在真页面确认，所以这部分只能人工测。
> 单元测试（`npm test`，含用假页面把 `capture.js` 真跑一遍的 `tests/ext/capture-transcript.test.js`）已经覆盖逻辑，这里测的是**真实页面上的东西**。

## 纪律（先读）

- 用你们自己的账号**只人工浏览**。**不要**在登录了真实账号的浏览器里跑 `tools/e2e/*` 或 `npm run chrome`（自动化点击最容易被风控盯上）。详见 `docs/COMPLIANCE.md` §4。
- 本测试**不碰** 3789 端口（那是你们真实使用的数据）。全部用 **3790 + 独立数据目录**。

## 0. 准备（一次性）

在仓库根目录：

```bash
# 1) 起一个测试服务：3790 端口，数据放在 ignore/temp/data-subtitle（不会进 git）
zsh -c 'source ~/.zshrc; node src/server/main.js --port 3790 --data-dir ignore/temp/data-subtitle'
# 看到 "port: 3790" 和 "ai.mode: live" 就对了（没有 key 也能测采集，只是第 7 步的断言抽取会显示降级）

# 2) 另开一个终端：复制一份扩展并把端口改成 3790（仓库里的扩展不动）
rm -rf ignore/temp/ext-3790 && cp -RL extension ignore/temp/ext-3790 \
  && sed -i '' 's/3789/3790/g' ignore/temp/ext-3790/background.js ignore/temp/ext-3790/manifest.json
```

3) Chrome → `chrome://extensions` → 开发者模式 → **先停用**平时装的 AI Watcher（两个同时开会各画一个悬浮球）→ 加载已解压的扩展 → 选 `ignore/temp/ext-3790`。
4) 测完：把 3790 那份删掉/停用，重新启用平时那份。

**常用查询**（把 `<BV号>` 换成视频地址里的 BV 开头那串）：

```bash
DB=ignore/temp/data-subtitle/aiwatcher.db
# 找 content_id
sqlite3 $DB "select content_id,title from items where url like '%<BV号>%'"
# 看记下来的字幕句（秒）
sqlite3 $DB "select t_ms/1000.0, t_end_ms/1000.0, text from transcript_segments where content_id='<ID>' order by t_ms"
# 看观看区间
sqlite3 $DB "select intervals, duration_s, subtitle_seen from watch_coverage where content_id='<ID>'"
# 看核验结果
curl -s "127.0.0.1:3790/api/verify?content_id=<ID>" | python3 -m json.tool
```

注意：扩展**每 15 秒**才上报一次，切到下一个视频时会把没报的尾巴补报。看完后**等 20 秒**或切一下视频再查库。

2026-11-18 起，字幕除每秒采样外，还在 DOM 文本/子节点更新时即时读取，补采不增加观看时长。可运行 `node tools/e2e/capture-subtitle-check.mjs` 验证独立 Chrome 的本地合成字幕更新；默认 3792、新建未登录 profile，端口占用直接失败。它不代表真实 B 站通过。人工复测时从头打开字幕连续看含统计数据的片段，抽查主语后的数字句是否入库；也观察倍速、暂停、后台和拖动后是否仍遵守采集边界。历史漏采不会自动补齐。

重看同一视频会在原始库留下同句的不同采样时间，面板现在同时显示去重字数、原始字数和相邻重复量。核验输入只合并同文且起点相差 ≤3 媒体秒的记录，远处重复保留；不清库即可生效。旧版结论出现「旧结果 · 待重新核验」时点“现在核验”，每轮最多三条，剩余旧句进入待办，可能需要后续轮次；无需为清除旧结果反复重看。

## 1. 先确认字幕选择器（最重要，约 2 分钟）

1. 打开一个**带字幕**的视频（科普/资讯类容易有，搜索栏里加"字幕"没用，直接看播放器右下角有没有「字幕」按钮）。
2. 点播放器的「字幕」按钮，选一种字幕（CC 或 AI 字幕），播放，让画面上出现字幕。
3. 在页面按 `F12` → Console，粘贴：

```js
[...document.querySelectorAll('.bili-subtitle-x-subtitle-panel-text')].map(e => e.textContent)
```

- **能看到当前那句话** → 选择器正确，继续后面的用例。
- **返回 `[]`** → 选择器失效。粘贴这一行，把输出发给我（要改 `src/adapters/bilibili/extract.js` 里的 `SUBTITLE_SELECTORS`）：

```js
[...document.querySelectorAll('[class*=subtitle]')].map(e => e.className + ' => ' + e.textContent.slice(0, 30))
```

另外确认 `use_dynamic_url` 没把扩展弄坏：刷新 B 站任意页面，右下角悬浮球能出现、点开有内容 → 正常。**若悬浮球不出现**，Console 里会有 `抽取模块加载失败`，把 `ignore/temp/ext-3790/manifest.json` 里的 `"use_dynamic_url": true` 删掉重新加载扩展，并告诉我。

## 2. 用例

每条记结果到第 3 节的表里。"预期"不符就截图/复制查询输出发给我。

| # | 操作 | 预期 | 怎么查 |
| --- | --- | --- | --- |
| A | 开字幕，从头**连续看 1 分钟**，等 20 秒 | 字幕句按时间顺序出现；`subtitle_seen=1`；`intervals` 约 `[[0,60]]`；`duration_s` 是视频总时长 | 三条查询 |
| B | 接着 A：**拖进度条**到 3 分钟处，再看 30 秒，切到别的视频 | `intervals` 变成**两段**（0–60、180–210 左右），中间 60–180 不被算作已看；但 180 处如果有字幕句也会被记下 | `watch_coverage` |
| C | 另一个视频：**不开字幕**看 1 分钟 | `transcript_segments` 为空；`watch_coverage` 有区间，`subtitle_seen=0` | 两条查询 |
| D | 抽屉里点「暂停采集」，开字幕看 30 秒，再恢复 | 暂停期间的字幕和区间**不**入库 | `transcript_segments` 里没有这段时间的句子 |
| E | 一个视频看到一半**暂停**（字幕还挂在屏幕上），等 20 秒 | 区间不再增长；那一句字幕被记一次（不重复） | 两条查询 |
| F | 在**首页**/搜索页停留 1 分钟 | 不产生任何字幕/区间记录 | `select count(*) from transcript_segments` 不增加 |
| G | 看一个**娱乐/搞笑/vlog** 类视频 1 分钟，然后调 `/api/verify` | `gate.status = "not_applicable"`，`claims` 为空，**不调用模型** | `curl` |
| H | 看一个**资讯/科普/评测**类视频（开字幕，口播里最好有具体数字或事件），看 2 分钟，然后调 `/api/verify` | `gate.status="eligible"`；`claims` 里是**视频里真说过的**具体陈述，带 `t`（秒）；`basis` 在没看完时是 `partial_transcript`；`coverage.gaps` 列出没看的区间 | `curl` |
| I（观察项） | H 的视频：把进度条拖到后面一段（注意：B 站拖动后会**自动播放**，不用刻意停） | 字幕句几乎都落在观看区间内，`in_skipped_part` 基本为 false——这是**预期**，不是 bug：我们只能拿到屏幕上显示过的字幕，没看的部分根本没有文本（见 `docs/VERIFY-SPEC.md` §3） | `curl` |
| J | 同一个视频**再调一次** `/api/verify` | 很快返回，终端里服务日志没有新的模型请求（缓存命中）；`/api/status` 里 `ai.requests` 不增加 | `curl` + `curl 127.0.0.1:3790/api/status` |
| K | 抽屉里点「清空」后再查库 | 字幕和区间表都清空 | 查询 |

## 3. 记录表（用来统计字幕覆盖率）

多看几个不同类型的视频，每个填一行。**最重要的数据是「有没有字幕、什么字幕」**——这决定还需不需要做语音转写。

| 视频 BV 号 | 类型 (资讯/科普/教程/娱乐/…) | 字幕种类 (CC / AI / 无 / 要手动开) | 抓到的句数 | 句子对不对（抽查 3 句） | gate | 断言是否合理 (✓/✗/空) | 备注 |
| --- | --- | --- | --- | --- | --- | --- | --- |
|  |  |  |  |  |  |  |  |

建议样本：10–20 个，至少 5 个资讯/科普类，其中包含：有 CC 字幕的、只有 AI 字幕的、完全没字幕的各几个。

## 4. 测完发给我什么

1. 第 1 节选择器检查的结果（能读到 / 读不到 + 输出）；
2. 用例 A–K 哪些不符合预期（附查询输出）；
3. 第 3 节的记录表；
4. 悬浮球在动态地址下是否正常。

我会据此修选择器、把覆盖率结论写进 `docs/HANDOVER.md`，并决定要不要做下一步。
