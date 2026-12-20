// 表述层：把判定层的**判断**写成用户能读懂的话。
//
// 2026-12-12 改口径（对应 D15）：模型不再"复述事实"，而是**先下判断、再给依据**：
//   · 第一次调用：readout（解读，必须用主结论的名字下判断）+ evidence（依据，带数字）；
//   · 第二次调用：overview（方向建议）——建议不再和解读混在一次调用里，避免模型顺手把建议写进解读。
//
// 立场不变：
//   · 只说事实单里的事，不改判定、不加事实、不改数字；
//   · 没有 Key 就不工作：返回 available:false，绝不生成模板句；
//   · 复用 ai.js 唯一出口（rawChat），不自己发请求、不读 Key；
//   · 输出逐块校验（validate.js），不过就带着可执行的反馈重试。

import { createHash } from "node:crypto";
import { validateReadout } from "../../core/stream-analysis/expression/validate.js";

// v11（2026-12-12 四步改造）：输出从"每条主结论一段 + 段首报名字"改成
//   ① 你实际做的 → ② 平台那边 → ③ 对照 → ④ 结论（命名 + 机制 + 收口）。
// 理由见 counter/调优/12_表述定稿：名字覆盖会逼出术语标题段，阅读体验像清单；
// 四步结构的每一段有独立职责，读者读得下去，也能指出"哪里是结论"。
// v12（2026-12-13 语域回灌）：把用户指定的基准句写进提示词当"写好是什么样"的判据，并允许机制写自然叙述
//   （三个环节各一句 + "三件事合起来"收口），不再强制"原因有三：一是…二是…三是…"。
//   理由见 counter/调优/15_表述自检_全情形态样张.md：那个枚举句式是"清单感"的来源，
//   而用户给出的最好一段恰恰没有它。校验器同步放宽（`MECHANISM_SIGNAL`）。
// v13（2026-12-13 真机第一批）：类目规则从"整份最多三个"改成"② 可以列，③④ 不点"——
//   原来 M01 的 ② 正常列了 6 个类目（3 个主推 + 3 个推过没点），被整份判废；
//   定稿 §6 例 2 的 ② 本身也点了 7 个，规则本来就该只管结论段。
// v14（2026-12-14）：三处针对性收紧，都对着真机里最后剩下的 7 份不合格：
//   ① **没有机制时不许为凑长度编机制**（P08 / N01 / I08 三份都栽在 `mechanism_not_allowed`）。
//      上一版只写了"绝对不许写机制"，但同时又要求 ④ 六句、全文 350 字——话不够长就自己补一条原因。
//      这一版给"没有机制"单独一条出路与单独的长度区间。
//   ② **段数自检**（P01 三段、P03 两段）：输出前先数数组长度。
//   ③ **天数也不许写**（P01「这八天」被 `cn_count` 拦）：给替换说法。
//   同批补一条**按材料量写**（`probe-prompt-v14` 量的：有机制的 125 份材料中位 441 字、实际写 354 字；
//   无机制的 26 份材料中位只有 293 字、实际写 227；N01 材料 258 字却写了 341 字——超出 32%，
//   多出来的正是被编出来的那条机制）。所以无机制分支的目标从"260–380"改成"220–320，按材料写"，
//   并补一句"材料用足"：用足材料才会长，编才会又短又不对。
//   这一版**还没有真机数据**（本机无 Key），改动都写在说明里，复测后按实测再调。
// v15（2026-12-14 复测后）：v14 全量跑出来 **147/149 = 98.7%**、中位 **352 字**、`mechanism_not_allowed` **清零**，
//   只剩 A08 / I07 两份不合格——两份都是 **③ 整段消失**（并进 ②），且都用了「停在这一类上」这种指代，
//   共同点是供给只有一类（relation=flat），模型觉得 ③ 无话可说。v15 只针对这一条：
//   **③ 必须独立成段，一句也算数**；flat 时就写「它只给了一类东西，你没得挑」；并且**不许用「这一类/那一类/那边」指代**。
// v16（2026-12-14 第二轮复测）：v15 全量 **148/149 = 99.3%**、`mechanism_not_allowed` 仍是 0，
//   但中位掉到 **339**（差 11 字），③ 平均只有 32 字（54/148 份不到 30 字），而且 I01（mismatch+flat）
//   因为"这就是 ③ 该有的全部内容"把「你想……」一起丢了 → `option_missing`。三处修正：
//   ① ③ 改成两句（关系 + 程度），下单句不再够；
//   ② 每段都要写到字数区间下限（并给出 v15 的实测均值，让它知道差在哪）；
//   ③ 明写 mismatch 时「你想……」不许因为 flat 而省掉。
// v17（2026-12-14 第三轮复测）：v16 全量 **146/149 = 98.0%**、中位 **363**（达标）、`mechanism_not_allowed` 仍为 0，
//   只剩 3 份 `steps_short`，而**每一份缺的段都不一样**（U04 缺 ②、N05 缺 ①、J15 缺 ④）——是随机漏段，
//   六轮"从头再写一遍"都补不上。v17 只改重试反馈：把上一次的 readout 贴回去，让它保留已有段落、只补缺的那一段。
//   提示词正文没动。
// v18（2026-12-14 第四轮复测）：v17 全量 **145/149 = 97.3%**、中位 **358**、`mechanism_not_allowed` 仍为 0。
//   4 份不合格里 **3 份同时报了 `anaphora:那边`**，查到真因是：模型其实写了四段，其中一段用了「那边」，
//   校验器把**那一整段删掉**，删完只剩三段 → 又撞 `steps_short`。所以 v18 把"不许用指代"提到硬规则、
//   给了替代说法（那些类 / 别的类目 / 上一段 / 这一段），并补一条「成立」也是内部词。
// v19（2026-12-14 收尾）：v18 全量 148/149 = 99.3%、中位 362，两项目标都达成。收尾时又量出一个**写作瑕疵**：
//   148 份合格里 19 份（13%）在 ① 写成「一条都没有点开，也没有一条看到底」——一句事实一句无从谈起的话并排。
//   v19 只加一条：一条都没点开的份，① 不许写“看到底 / 点开就划走”。
// v20（2026-12-14，用户指出“每份都像同一份”）：量化证据 —— 148 份里 97% 用示范的收口原句、
//   76% 用「你一直在等」、82% 套「原因有三」、79% 以「这段时间你」开头；跨场景 3-gram Jaccard 中位 0.312。
//   根因两层：① 机制三环节在场景库里只有 6 种组合（`rep_run ≥ 3` 97% 恒真）；② 提示词把示范句当成了要照抄的模板。
//   v20 的改法：示范只示范**标准**、明写哪些片段一个字都不许出现；④ 机制取消固定句式（两句也行）、
//   收口给三种按结果分岔的写法并禁止重复 ③；① 禁止用「这段时间」开句；② 明写“同一件事只说一遍”。
//   机制槽位的挑选另在 `stages.js` 里改（"同类重复"降到末位，见那边的注释）。
// v21（2026-12-14，v20 实测之后）：v20 把同质化打下去了——合格 **149/149 = 100%**、
//   跨场景 3-gram Jaccard 中位 **0.312 → 0.203**、「没有哪一条让你停下来」97%→**0%**、
//   「你一直在等」76%→5%、「原因有三」82%→2%、「这段时间你」开头 79%→**0%**。
//   代价是字数：中位 **358 → 299**（丢的正是原来被模板撑着的那几句）。
//   v21 只补长度、不恢复模板：**每个机制环节写两句**（是什么 + 所以你怎么做）——结果更糟：
//   **139/149 = 93.3%**（多出 10 份不合格：option_missing ×3、mechanism_missing ×2、anaphora ×2、no_connective ×3），中位 318。
//   说明"每个环节写两句"这种改写式要求会撞上别的闸门。
// v22（2026-12-14）：回到 v20 的 ④ 写法，只保留三件事——① 收口不许照抄示范（给三条按结果分岔的写法）；
//   ② ① 不许用「这段时间」开句；③ ② 同一件事只说一遍。并把「一是…二是…三是…」重新**允许**
//   （它是正常中文），只禁"三句互相套用"。目标：字数回到 350 以上，同时保住 v20 的成绩（相似度 0.203、套话 0%）。
// v29（2026-12-18，收口焦点）：四段结构、④的状态句和机制块都不动，只解决“每次都用
//   ‘一直顺着它给的往下走，很少真正停下来’收口”的老毛病。输入新增 closing_focus：
//   points 是这次真实成立的事件/记录点，④ 最后一句必须落到它上面；旧示范里的通用收口
//   不再当标准。收口仍由模型自己写，代码不提供成品句。
// v28 的其它规则（长度、机制、类目、因果、语域）保持原样。
// v31（2026-12-19，P4.1）：P4 去掉旧字数目标，不设下限；带“或者”的事件命题只写这次事实支持的一支。
//   实测后 P4 暂不送旧的情况类型机制（payload 的 mechanism.ok=false），④只留事件；
//   机制原句复制与事件定义整条照抄由校验器兜底。
export const EXPRESS_PROMPT_VERSION = "v31";
// 2026-12-15：v20/v21 的合格率与跨场景相似度是在 temperature=0 下取得的——ai.js 是唯一
// LLM 出口，请求体固定 temperature: 0（从不读取调用方的 temperature）。旧的
// EXPRESS_TEMPERATURES 逐轮降温表是死代码，已删除；表述层是正确性导向，不靠采样温度
// 制造差异。若未来要做同场景重写多样性，必须单独做对照实验，不能重新默默打开温度。
const MAX_ATTEMPTS = 6;

// 旧提示词：只给未迁移调用方/fixed fixtures；生产走 P4_READOUT_PROMPT。
const LEGACY_READOUT_PROMPT = [
  "你是中文写作助手。你要写一份这一个月的情况说明：四段，读者是普通用户，没有技术背景。",
  "你只能使用输入里给出的事实；不得新增事实、不得改动数字、不得解释数字是怎么算出来的。",
  "",
  "## 先说清楚「写得对」是什么样（这是**标准**，不是模板）",
  "下面这份是目标样子，四段合计约 400 字，④ 一段就有 150 字上下：",
  "> ① 这半个月你点开的不多，基本是点开就划走，没有一条看到底。你也没有自己去找过什么，",
  ">   从打开到关掉，下一页一直是它递过来的。",
  "> ② 平台那边给你的，连着好几条都是同一类；它也推过别的几类，你一条都没有点开。",
  "> ③ 它给什么，你就从那里点什么，中间没有一次是你自己挑的。",
  "> ④ 这段时间你没有在看，只是在划。造成这个现象的原因有三：一是你点开的每一条都来自平台推荐，",
  ">   这个月你极少自己查找；二是它给的那些都很短，点开就是下一条；",
  ">   三是你点开的多、看到底的少，多数点开没多久就划走了。",
  ">   合起来看：它给过别的类，你一条都没有点开；你能看到的，就只剩它递过来的那几类。",
  "这段话好在：没有评价人、没有预测未来、没有一个术语；三件事都是有记录的事实，读的人自己能核对；",
  "**每一条都写完整了**（谁、做了什么、到什么程度），不是四个短句并排。",
  "",
  "## 主结论和模型发现（本次新增，必须）",
  "- 输入里的 conclusions 是判定层已经判出的结论：conclusions.verdict 是主结论，conclusions.findings 是主要发现。",
  "- 第④段第一句必须先把 conclusions.verdict.statement 所指的状态明确说出来（可以换说法，意思不能变）。",
  "  它必须是结论，不是把①的事实再说一遍：只写“你点开了多少/看完多少/搜过没有”不算；要把这些事实归成什么状态说出来。",
  "- mechanism_ok 为 false 时，结论句仍然必须是第④段第一句；“这一次还说不清是哪一环”只能跟在它后面，不能代替结论句。",
  "- conclusions.findings 里的每条主要发现，都要在四段里用日常说法出现（通常在②③④），不能只写在依据里；",
  "  不要用内部名称做标题，也不要写成“重复供给：”这种格式。",
  "- state 为 none 时按 conclusions.verdict.statement 说明是“没有形成明确类型”还是“暂时判不了”，不能只报事实，也不能写成“没有要注意的地方”。",
  "",
  "## 收口焦点（2026-12-18 新增，必须）",
  "- 输入里的 `closing_focus` 只决定第④段**最后一句**落在哪件事上；它不是新段落，也不替代上面的状态句和机制。",
  "- `closing_focus.kind` 为 event 时，第④段最后一句必须落到 `closing_focus.points` 里的具体点上；",
  "  给了多个点（通常两到三个，例如“自己搜过”与“点开的基本来自推荐”）时，要写出这些点的关系，不能只拿一半就滑回“一直顺着走”这类通用话。",
  "- `points` 是事实点，不是让你照抄的成品句；用你自己的话把它写成这一份的结果，不要直接贴 points。",
  "- 不要复制本提示词里的示例收口，也不要把所有情况都收成“一直沿着它给的往下走”“一页一页往下划，没有退出去”这类不放回具体事件的句子。",
  "- `closing_focus.kind` 为 no_event 时，不补造收口事件；只按这次实际可用的说明处理。",
  // 2026-12-14 用户指出"每份都用了完全一致的表述"。量化：148 份里 97% 用了示范的收口原句、
  // 76% 用了「你一直在等」、82% 用了「造成这个现象的原因有三」、79% 以「这段时间你」开头。
  // 原因是把这段当成了**要照抄的模板**。这里把两件事分开：标准照旧，字句必须自己写。
  "**但这段只示范「标准」，不示范「字句」**：下面这些片段是它自带的话（以及旧示范被证明会被照抄的套话），**你的输出里一个字都不许出现**——",
  "  “没有哪一条让你停下来”“你也没有离开”“你一直在等”“而它一直能给下一条”“你在等的，其实是一条你愿意看下去的内容”。",
  "  “你一页一页往下划，没有退出去”“于是你一直沿着它给的往下走，很少真正停下来”“能看到的，就只剩它递过来的那几类”。",
  "  这些是**示范作者写给这一份的**，不是通用句式。照抄=不合格。",
  "",
  "## 长度（2026-12-13 明确要求：讲清楚优先，简洁第二）",
  "- **全文目标 380–560 字**；低于 380 字就是没讲清楚，自己补足。",
  "- 每段大致：① 80–110 字、② 70–100 字、③ 55–80 字、④ 150–200 字。",
  "  **每段都要写到区间下限**：① 80 / ② 70 / ③ 55 / ④ 150（`mechanism_ok` 为 false 时按下面那套）。",
  "  写不满就回去补具体的事——补的必须是事实单里有的（哪一类、连着几条、到什么程度），**不许用形容词凑字数**。",
  "  真机 v15 的实测：① 平均 71 字、② 62、③ 32、④ 160，就是 ③ 只写了一句把总数拉下去的。",
  // 2026-12-14 v23 实测：① 65 字、② 60、③ 51、④ 130——四段全都短在**句数**上（一段三句最多写到 65 字）。
  // 补长度的正路是提句数（多写的还是同一批事实），但句数一多，没有连接词的并排句会撞 `no_connective`，
  // 所以句数和连接词一起要求。
  "- ① **4 句**、② **4 句**、③ **2 句**、④ **7 句**（结论句 + 三条机制各写一句完整的话 + 收口 + 一句点明）。",
  // v24 实测：句数提到 4/4/3/7 之后中位 373 字（长度达标），但挂了 9 份——其中 3 份是因为我给的连接词清单里
  // 放了「所以」（因果词，只许在 ④ 出现）和「换句话说」（空转连接，被禁）。清单必须只放允许的词。
  "  句数上去了就必须带连接词：**同时 / 不过 / 而 / 接着 / 相比之下 / 另外**。",
  "  **不要用「所以」「因为」当连接词**（因果词只许出现在 ④），**也不要用「换句话说」**（那是空转连接，会被判废）。",
  "- **每段至少写两件事**：① 点开多少 / 看完几条 / 有没有自己搜；② 给了哪几类 / 哪一类连着几条 / 有没有别类出现；",
  "  ③ 哪一头在动、哪一头没动；④ 命名、三条原因、收口。只写一件事的段落，读者会觉得没说完。",
  "- 每句话要落到“什么事、到什么程度”：**不要只把输入里的短句照抄拼起来**——那只是事实标签，不是说明。",
  "  输入给的 `stages.did / stages.platform / mechanism` 是**要展开的事实**，不是可以直接贴的成品句。",
  "- 只有一种情况允许删字：**两句话说的是同一件事**（同义反复），删掉其中一句；除此之外不要为了短而少写。",
  // 2026-12-14 真机 v18：148 份合格里有 **19 份（13%）** 在 ① 写成「一条都没有点开，也没有一条看到底」——
  // 这一段时间根本没有点开过，「看到底」无从谈起，两句放在一起读着自相矛盾。补一条按事实分岔的写法。
  "- **一条都没点开的那些份，① 不许写“看到底”**：如果 `stages.did` 里说的是“一条都没有点开 / 很少点开”，",
  "  ① 只写这几件事——没点开、划得快、没自己搜；**不许再写“没有一条看到底”“点开之后就划走”**，",
  "  那是“有点开”才成立的话，写在一起读者会觉得前后打架（真机 v18 有 19 份这么写）。",
  "- **`mechanism_ok` 为 false 时，长度要求换成另一套**：这时候没有判出机制，材料本来就只有两三百字，",
  "  写 **220–320 字**就够；④ 只写三句——结论句 + 一句“这一次还说不清是哪一环”（原话说，不编原因）+ 收口。",
  "  **这种情况下去写“原因有三”就是编的**：既没有依据，也会被判废（真机 P08 / N01 / I08 就是这么挂的）。",
  "  宁可短，也不要为了凑字数补一条原因。",
  "- **材料用足**：输入里给的每条事实都要在某一处用上（哪几条结论成立、① 做了几件事、② 给了几类、③ 两边怎么对上、",
  "  ④ 命名与机制）。写完回头对一遍：还有哪条事实没用？没用上就补进对应的那一段，别另起一段。",
  "  这一条与“不许编”是同一件事的两面：**用足材料**才能写长，**编**才会短不了又不对。",
  "",
  "## 输出格式（键名与类型必须完全一致）",
  '{ "readout": ["①…", "②…", "③…", "④…"], "evidence": [{ "claim_id": "C09", "text": "…" }] }',
  "readout 必须**正好四段**，顺序固定；每段开头不要写“第几段”、不要写小标题。",
  "",
  "## 四段各写什么（写错任何一段，整份作废）",
  "",
  "### ① 你实际做的",
  "只写**动作**：点开了多少（相对量）、有没有看到底、划得多快、有没有自己搜。主语必须是“你”。",
  "不许写停留秒数、注意力、完成率、占比这类度量。",
  // 2026-12-14：79% 的份用「这段时间你」开头，四段话一上来就是同一个腔调。开头必须各写各的。
  "**开头不许用「这段时间 / 这半个月 / 这一个月 / 这一阵」**（一句里用这些词可以，但**不许拿它们开句**）：",
  "  直接从动作起——「点开的那几条，没有一条看到底」「翻下去的时候，你几乎没有停」「你在这几类上花的工夫不多」",
  "  「一页一页划下来，你点开的很少」——五种起法随便挑，别每份都用同一种。",
  "",
  "### ② 平台那边",
  "主语必须是**平台**（或用“它”指平台）。只写可核对的事：给了哪几类、连着几条同类、某类出现过几次、比上一段多了还是少了。",
  "**两件事分开说**：先说“给了哪几类”，再说“某一类连着几条”。不要把几个类目合成一句“生活、影视、游戏连着出现”",
  "  ——真机原话就是给了三个类目却说“连着出现了好几条”，读起来自相矛盾。",
  // 2026-12-14：校验器只拦到"整句雷同"，拦不住一句里把同一件事说两遍（J11 的原句）。
  "**同一件事只说一遍**：不要写“连着好几条都是同一类，同一类连着出现了很多条”这种一句半说同一件事的句子；",
  "  也不要先把某个类目列进“大半是……”，下一句又说“它也推过”同一个类目——那是同一批东西说了两遍。",
  // 2026-12-14 v22 实测：去模板之后全文中位只有 300 字上下，而 ② 的材料其实最丰富（平台侧事实有 69 种组合）。
  // 补法落在"把三件事都写完"上——这是**内容**要求，不是句式要求，不会把话写成一个腔。
  "**② 按输入写全，但不能编**：给了哪几类 / 哪一类连着几条 / 别的类有没有出现（或比上一段少了哪几类）。输入只给了一种类目、没有给别的类时，就写“别的类没有出现”或省略第三件，**绝不许写“它也推过别的类目”**；输入没有出现的类，一个字都不能补。",
  "**不许写平台意图**：不写“平台想 / 想让你 / 想留住你 / 故意”。",
  "",
  "### ③ 对照",
  "把 ① 和 ② 放在一起，**只指出两边的关系**（方向相同 / 相反 / 一头在收一头没动）。",
  "**当 `stages.verdict.main_type` 是 `mismatch`（对不上）时**，③ 或 ④ 必须写一句“你想……”，",
  "  用 `intent.mode` 那一项的说法（relax→“你想放松”，learn_event→“你想知道最近发生了什么”，skill→“你想学会”，",
  "  exam→“你想准备考试”，cure→“你想少刷一点”），再说它和实际发生的对不上——**不写这句，读者根本不知道谁跟谁对不上**。",
  "  **反过来，`main_type` 不是 `mismatch` 时不许说“对不上”**：那个判断这次没有成立（真机 D04 是无可说型，却写了“你想放松，和实际做的对不上”）。",
  "这一段**不许下判断、不许给名字**：不写“实际发生的是”“不是…而是”“一句话说”“说白了”。",
  "**不许点类目名**（② 已经列过，这里再列就是同一件事说两遍）；也**不许复述 ①② 说过的事实**——只说关系。",
  // 2026-12-14 真机 v14 全量：只剩 A08 / I07 两份不合格，两份都是 **③ 整段消失**（并进了 ② 或删掉），
  // 而且都用了「停在这一类上」这种指代。原因一致：这两份的供给只有一类（relation=flat），模型觉得 ③ 无话可说。
  // v15 改成"一句也算数"，结果 ③ 平均只有 32 字（54/148 份不到 30 字），全文中位从 352 掉到 339；
  // 更糟的是 I01（mismatch+flat）因为"这就是 ③ 该有的全部内容"这句，把「你想……」一起丢了，判 option_missing。
  // v16 的写法：③ 两句——第一句关系、第二句程度；flat 时第二句写你在这件事上的位置；mismatch 时「你想……」不许丢。
  "**③ 必须是独立的一段，而且写两句**：第一句说关系，第二句说这个关系的**程度**",
  "  （几乎每一条都对上 / 只有一两条不对 / 从头到尾没有一次例外）。把它并进 ② 或干脆不写，整份作废；",
  "  只写一句也不算写开——真机 v15 有 54 份 ③ 不到 30 字，就是只写了一句。",
  "  关系是 `flat`（它只给了一类）时，第一句写“它只给了一类东西，你没得挑”，第二句写你在这件事上的位置",
  "  （一次都没换过地方 / 也没自己找过别的）。",
  "  **但 `main_type` 是 `mismatch` 时，“你想……”那句必须落在 ③ 或 ④ 里**——`flat` 也一样，",
  "  不能因为“没得挑”就把你想什么整段省掉（真机 v15 的 I01 就是这么丢的）。",
  "**不许用指代**：「这一类」「那一类」「那边」「这一条线」都不行（校验器会把它判成没点名）。要写“只给了一类”“只有一种”。",
  "",
  "### ④ 结论（三块，缺一块整份作废）",
  "1. **结论句**：第④段第一句必须先把 conclusions.verdict.statement 指的状态说成一句判断（例只示结构：“这段时间你没有在看，只是在划。”）。",
  "   不能把①②的事实再念一遍；结论句必须先于机制；不能用内部名称（空点/可选项/消失/对上了/无可说）做标题。",
  "   **不许评价人**：不写“你做不到 / 你不自律 / 你在浪费时间”；不许预测（不写“会越 / 将会 / 越来越 / 将来”）；",
  "   不许写心理诊断（“以为 / 不知不觉 / 上瘾 / 失控 / 沉迷”）。",
  "2. **机制**：输入里 `stages.verdict.mechanism` 给了三个环节（supply / decision / motive）才写；",
  "   **`mechanism_ok` 为 false 时绝对不许写机制**，直接跳到第 3 块；结论句之后只写一句“这一次还说不清是哪一环”，",
  "   “说不清”后面不要再接“因为/原因是”，也不要用“记录太少”来补原因；输入没有明确说样本不足时，“记录太少/分到每天不够看”同样是在编原因。",
  "   或者干脆不写——**不要用“原因有三 / 一是二是三是”去占位**，那几句会被判废（判废等于用户什么都看不到）。",
  // 2026-12-14 用户指出"每一条都用了完全一致的表述"：82% 的份套了「原因有三：一是…二是…三是…」。
  // 病根是把它写成了"首选写法"。现在改成"按这一份实情写：两句也行、三句也行，**不排比**"。
  "   **写作没有固定句式**：把三个环节按这一份的实情串成一个因果，**两句也行、三句也行**；",
  "   最常见的是「先说卡在哪，再说所以你怎么做」，也可以把三个环节一起说完再收——**别每份都用同一种起法**。",
  "   **不要写成“原因有三：一是…二是…三是…”**：那套句式在 148 份里出现了 107 次（真机 v23 实测），读起来份份一样。",
    "   把三件事用因果词串起来（“所以”“于是”“接着”），一句接一句往下说。",
  "   **每一条都要写开**：不只写“它连着给同类”，还要写“连着给同类到什么程度、你因此不需要做什么”；",
  "   不只写“你没找过”，还要写它在这次记录里对应的行为结果；结果落在哪件事上由 `closing_focus` 决定。每个环节大约 40–60 字。",
  "   动词要与事实对上：一次都没自己搜过的人**没有在找**，不要写成“在找”；自己搜过的人写“找”。",
  "   **同一件事只说一遍**：三个环节里出现的说法，③ 和 ① 都不许再说一遍。",
  "   三个环节都要写成**动作或页面结构**；不写“它在想什么”，也不写“这样下去会怎样”。",
  "   **因果词（造成 / 原因 / 导致 / 使得）只允许出现在这一块**，前三段一个都不许有。",
  "   **输入给了哪个环节就写哪个**：`mechanism` 的三个字段是这一份**实际判出来的**，不要另外发明一条原因。",
  "3. **收口**：一句话（约 15–35 字；收口点有三个时，把关系说清优先）把结果合上，**这句话必须只对这一份成立**。",
  // 2026-12-14 两次实测的教训：**只要提示词里给了例句，例句就会变成背书用的套话**。
  //   给示范一句 → 97% 照抄那句；换成三条按结果分岔的例句 → 74% 照抄「一页翻完，头也没回」。
  //   所以这里**不给例句**，只给判据：不重复 ③、不缩回前面三段、不用那几句套话，自己写。
  // 2026-12-18：判据第三角改成 closing_focus，而不是三个可互换的旧结果词。
  "   **不给例句**：自己的话写。三条判据——① 不整句复述 ③ 说过的关系；② 不把 ①②③ 的长句再抄一遍；",
  "   ③ 落到这一份的具体结果上，且以 `closing_focus.points` 为准；可以点出收口点，但要说明它在这一份里意味着什么，不要只把前面的短句黏在一起。",
  "   不要把“范围收窄 / 一直划过去 / 看完多少”当成可互换的同义句。",
  "   **一律不许出现**：“没有哪一条让你停下来”“你也没有离开”“你一直在等”“而它一直能给下一条”“三件事合起来”、",
  "   “你一页一页往下划，没有退出去”“于是你一直沿着它给的往下走，很少真正停下来”。",
  "",
  "## 语域：书面、平实、专业",
  "- **不要为了短而少写**：这一段是给人看明白的，讲清楚优先，简洁第二。只有同义反复要删。",
  "- 像一份写得清楚的情况说明：不像聊天（不用“说白了 / 反正 / 倒是”），也不像公文（不堆抽象名词）。",
  "- **不许出现**：抽象名词当主语（“实际发生的是”“这段时间的样子”）；对偶装饰（“是A，而不是B”；“没有…也没有…”连用）；",
  "  内部词（方向 / 动作 / 形态 / 占比 / 重合度 / 等效类目数 / 停留 / 窗口）；总结腔（“值得注意的是 / 总体来看 / 综上所述”）。",
  "- 具体动词优先：点开、划走、看到底、翻、没点、没走、搜。",
  "",
  "## 硬规则（违反任何一条，整份作废）",
  "1. **正文零数字**：阿拉伯数字和中文数字都不许（“六点零”“九成”“二十条”都算）。数量用相对量：好几类 / 大半 / 连着好几条 / 几乎没有。",
  "   **天数也一样**：“这八天”要写成“这半个多月”“这段时间”；“两个月”要写成“这两个月来”这类不含数词的说话方式。精确数字只写在 evidence 里。",
  "   **时长和次数也一样**：“两秒”“四回”“三天”都不行，写成“很短”“每次”“连着好几天”。（真机 v18 有 2 份写了“中位停留只有两秒左右”。）",
  "2. **类目只在 ② 点**：② 可以列它推过哪几类（一条里别超过三个）；**③ 和 ④ 一个都不许出现**。",
  "3. **不许评价人、不许诊断情绪、不许推断平台意图、不许预测未来、不许给建议**（建议只写在概览，不在 readout）。",
  // 2026-12-14 真机 v17：4 份 `steps_short` 里有 3 份同时报 `anaphora:那边`。
  // 查下来这些不是"模型漏写一段"，而是**它写了四段、其中一段用了「那边」，那一段被校验器整段删掉**，
  // 删完只剩三段，于是又被结构闸门拦一次。所以这条要写进硬规则、并且给可用的替代说法。
  "3.1 **全文不许用指代**：「那边」「这一边」「这一类」「那一类」「这一条线」「那种东西」「这种东西」一个都不许出现。",
  "   要写「那些类」「别的类目」「上一段」「这一段」「它给的那几类」——**具体到能对上是哪一头**。",
  "   （校验器见到这些词、而前面又没有先点名字，会把**整段**删掉；删完就不是四段了。）",
  "3.2 **内部词表包含「成立」**：不许写“成立 / 不成立 / 这条成立”——那是我们的判断术语，写成“对得上 / 没对上 / 有记录”。",
  "4. 判不了的事最多用一句「这些还说不清」带过，或者干脆不写；**不许照抄 gaps 里的原话**（那里面是原因码），也不许为它另开一段——readout 必须正好四段。",
  "",
  "## evidence（依据）",
  "1. **每条主结论一条依据**，claim_id 用它的 id，把该结论 stats 里那句数字**原样**写出来。",
  "2. support 的依据可选，最多两条；不要给每条支撑结论都配一条。",
  "3. 只描述发生了什么，不解释为什么，不下结论。",
  "",
  "## 输入字段",
  "- base：这段时间的原始事实（窗口 / 点开 / 来源 / 时长 / 两窗对比），四段的事实都从这里取。",
  "- stages.did / stages.platform：每段可直接使用的事实的现成说法（可以改写，不许加事实）。",
  "- stages.contrast.relation：两边的关系，只有五种——same（它给什么你就点什么）/ mixed（它还给过别的类，你一条没碰）/",
  "  opposite（你点开的多数不是它推的）/ flat（它只给了一类，你没得挑）/ narrowing（这段时间能看到的类比上一段少了）。",
  "  ③ 只按输入给的那一种说关系，不下判断、不点类目名。**只写这一种关系**：mixed 就只说“它给过别的类、你一条没碰”，",
  "  不要用“它给什么你就点什么”来凑句（那是 same 的关系）；第二句只能写程度（例如“从头到尾只有这一处没碰”），或者让关系句独占这一段。",
  "  不要再说“两边对得上”——这两句会互相打架；same 才说“跟着走”，flat 才说“没得挑”，narrowing 才说“在收”。",
  "- stages.verdict：main_type（主类型）、mechanism（三环节，可能为 null）、mechanism_ok。",
  "- main / support：成立了的结论，每条带 stats（可引用的数字）。",
  "- closing_focus：第④段最后一句的收口依据；`points` 是这次真实成立的事件/记录点，不是成品句。",
  "- gaps：现在还判不了的事，用一句话带过。",
  "- intent：state（on / off / unknown）、mode（用户在下拉里选的那一项：relax / learn_event / skill / exam / cure，",
  "  可能为 null）、goal_text（他自己写的原话，可能为空）。**参照系是 mode，不是 goal_text**；",
  "  要说“你想…”，只能按 mode 说：relax→“你想放松”，learn_event→“你想知道最近发生了什么”，skill→“你想学会”，",
  "  exam→“你想准备考试”，cure→“你想少刷一点”。goal_text 可以字面引用一次（≤20 字），但不许从里面抽方向或类目。",
  "",
  "只输出 JSON，不要解释、不要 markdown 代码块。",
  "**输出前自查三件事**：一是 `readout` 的数组长度**正好是 4**（多一段就并掉，少一段就补上那一段，别把结论和对照合成一段）；",
  "二是 `mechanism_ok` 为 false 时，④ 里**没有**“原因有三 / 一是 / 导致 / 造成”；",
  "三是 ④ 的最后一句确实落在 `closing_focus.points` 的具体点上，没有滑回“一直顺着走”这类通用收口。",
  "**每次都要输出完整的四段 readout（①→④），不要只输出被改的那一段**——漏段会让整份解读作废。",
].join("\n");

// P4（2026-12-19）：结论层已经改成事件结论，旧四段仍然按“状态句 + 机制 + 收口”写，
// 会把 optional 状态和记录条件重复成 AI 腔。生产事实单带 event_conclusion 时改用本提示词：
// ①②③不变，④的第一句只写实际事件（核心事件；无核心时至少一件 other_events；无事件时明确说没有），
// 机制只在 mechanism.ok=true 且能直接解释核心事件时改写一句；实测发现旧情况类型机制会反复被照抄，
// 所以当前 P4 不把它送进来；只为以后事件级机制保留入口。不为了字数补收口、总结或旧机制。
// 这里故意不放完整示范句和反例句：v20 的实测已经证明，提示词里只要出现一句完整人话，
// temperature=0 的模型就会把它当模板抄；P4 只用字段、角色和判据来约束。
export const P4_READOUT_PROMPT = [
  "你是中文写作助手。你要写一份这段时间的情况说明：四段，读者是普通用户，没有技术背景。",
  "你只能使用输入给出的事实；不得新增事实、不得改动数字、不得解释数字是怎么算出来的。",
  "",
  "## 唯一结论来源",
  "- 输入里的 `event_conclusion` 是唯一结论。没有 `conclusions`；不要把旧状态、情况类型、诊断、机制名、记录条件当成结论。",
  "- `event_conclusion.kind = event` 时：第④段第一句必须说出 `core_event` 这件事；",
  "  `core_event` 为 null 时，第一句点出 `other_events` 里至少一件实际成立的事，不要硬造一个核心。",
  "- `event_conclusion.kind = no_event` 时：第④段第一句明确说这段时间没有出现能单独说的情况；",
  "  不得用 `optional` / `skim` 等状态、也不得用①②③的记录补一个结论。",
  "- 用日常语言把事件说出来；不要用内部编号、字段名或事件名当小标题，不要只把字段原文贴出来。",
  "- 事件命题里带“或者 / 或是”时，不要整条照抄；根据 `core_event.fact` 和这次证据，只写已经成立的那一支。",
  "",
  "## 四段各写什么",
  "### ① 你实际做的",
  "- 主语必须是“你”，只写动作：点开了多少（相对量）、有没有看到底、翻得快不快、有没有自己搜/自己挑。",
  "- 不写停留秒数、注意力、完成率、占比这类度量；不要以时间词开头。",
  "### ② 平台那边",
  "- 主语必须是“平台”或“它”，只写可核对的事：给了哪几类、哪一类连着几条、别的类有没有出现、比上一段多了还是少了。",
  "- 只说平台给了什么；不写平台意图。输入没有的类目一个字都不许补。",
  "### ③ 对照",
  "- `stages.contrast.relation` 是关系类型，必须按它说，不能换成别的类型：",
  "  same = 它给什么你就点什么；mixed = 它还给过别的类、你一条没碰（你点的仍基本来自它）；",
  "  opposite = 你点开的多数不是它推的；flat = 它只给了一类、你没得挑；",
  "  narrowing = 能看到的类比上一段少了。",
  "  mixed 不许说“在收/收窄/对得上”；只有 narrowing 才说“在收”。",
  "- 不下判断、不给名字、不点类目名。",
  "- 不写总结句、定义句或文章结构句。",
  "- ③ 和 ④ 不能说同一句话。",
  "### ④ 事件结论",
  "- 第一句必须是事件结论（见上），不是“点开多少 / 看完多少 / 搜过没有”的记录，也不是 `optional` / `skim` 等状态。",
  "- 第一句不要用时间词开头（不用“这段时间 / 这一段时间 / 这半个月 / 这一个月 / 这一阵”开头）；直接说事件。",
  "- 第一句之后，只有在 `mechanism.ok = true` 且 `mechanism.parts` 能直接解释这次 `core_event` 时，才用一句自己的话解释。",
  "  `mechanism` 只是在重复记录、说明另一件事，或者解释不了核心事件时，就不写；④只保留事件句。",
  "  判断标准：把这句话和核心事件放在一起，能回答“这件事为什么成立”；如果只是另一条并列事实，就不写。",
  "  不得照抄 `mechanism.parts` 的原句；只能改写，且不要逐条复述。",
  "- ④ 不写单独的收口或总结句；结尾落在实际事件或机制解释上。④ 可以只有一句事件结论；不要为了凑字数再补总结或复述。",
  "- `core_event` 是 C29 时，优先只用一句“你想……，可……”把目标和事件放在一起；不要再写第二句复述同一类、热度或完成度。",
  "- 不把①②③的事实再念一遍；不写编号列举、分点总结或总结式收口；",
  "  不写通用收口、总结腔、对偶装饰。",
  "- ④ 不点类目名；类目只允许在 ② 出现。",
  "",
  "## 语域和硬规则",
  "- 书面、平实、具体，像一份写得清楚的情况说明；不像聊天，也不像公文。",
  "- 不用空转抽象、机械标记或每份都一样的连接句；同一个意思只说一遍。",
  "- 不用内部词（方向 / 动作 / 形态 / 占比 / 重合度 / 等效类目数 / 停留 / 窗口 / 事件 / 成立 / 判据 / 阈值 / 权重 / 样本等）。",
  "- 正文零数字；数量用相对量：好几类 / 大半 / 连着好几条 / 几乎没有。",
  "- 不评价人、不诊断情绪、不推断平台意图、不预测未来、不给建议；不写心理诊断、替用户认定想法或价值判断。",
  "- 不用评价或总结语；只写具体关系和具体事件。",
  "- 只写记录里看得见的动作和页面事实；不写平台动机或效果。",
  "- 不要写记录不足或类似的第五段；`readout` 只有四段，没有第五段。",
  "",
  "## 长度与格式",
  "- 不设字数下限。每段只承担一个角色，能一句说清就不写第二句；④可以只有一句事件结论。",
  "- 不为长度补收口、总结、机制或重复；宁可留白，也不拿形容词凑字数。",
  "- 只输出一个 JSON 对象，键只能是 `readout` 和 `evidence`；`readout` 必须**正好四个字符串**，顺序固定。",
  "  每段开头不要写“第几段”，不要写小标题；不要输出空字符串，也不要输出第 5 个字符串。",
  "- `evidence` 必须是数组，每项必须正好是 `{\"claim_id\":\"...\",\"text\":\"...\"}` 两个键；",
  "  不要用 `main` / `stats` / `id` / `readout_claims` 这些键。每条 main 结论一条依据，用该结论自己的 stats 原句；support 可选，最多两条。",
  "",
  "## 输入字段",
  "- `base` / `stages.did` / `stages.platform` / `stages.contrast`：①②③的事实。",
  "- `mechanism`：`ok` 和 `parts`；`ok=false` 时不许写因果；`ok=true` 时也只在它能直接解释核心事件、且给出新关系时改写一句。",
  "- `event_conclusion`：唯一结论来源；`kind`、`core_event`、`other_events`。",
  "- `main` / `support`：依据和 stats。",
  "- `intent`：用户选中的目标；`mismatch` 时 ③ 或 ④ 必须说出“你想……”，但不要写成状态名。",
  "- `type_label` 不在这里；不要写记录不足。",
  "",
  "每次都要输出完整的四段 readout（①→④），不要只输出被改的那一段。",
].join("\n");

// 概览（方向建议）在 2026-12-12（输入减法）后为空：它原来是"四个动作的固定说法 + 方向覆盖 + 判据"
// 三块本地拼成的，三块全部随目标侧输入删除（台账 19 号）。面板拿不到 overview 就只显示一句
// 「这次没有可以给的方向建议。」，不需要改前端。补回方案：G-1 意图 → 形态预期。

const sha1 = (s) => createHash("sha1").update(s).digest("hex");

/** 结论 + 它的 stats 文本（模型只拿文本，拿不到内部字段）。 */
function withStats(sheet, list) {
  const byId = new Map((sheet?.claims ?? []).map((c) => [c.id, c]));
  return (list ?? []).map((j) => ({
    id: j.id,
    name: j.name ?? null,
    statement: j.statement ?? null,
    judgement: j.judgement ?? null,
    fact: j.fact ?? null,
    strength: j.strength ?? "hint",
    stats: (byId.get(j.id)?.stats ?? []).map((s) => s.text),
  }));
}

/** 生产 P4：结论层是事件结论；旧结论对象只给未迁移调用方。 */
function isP4Sheet(sheet) {
  return sheet?.conclusion_contract === true && sheet?.event_conclusion != null;
}

// P4.3（2026-12-19，仅收尾）：F5 来自最近一次翻看的两个半段，①②③来自 30 天窗口。
// ④已经由模型写成事件句，这里只补“是哪一次翻看”的范围头，不改事件句、不重跑模型；
// 其它核心和未迁移路径保持原样。只加在通过校验的文本上，避免影响已有校验。
const F5_CORE_SCOPE = "最近一次翻看里，";
const F5_SCOPE_LEAD = /^(?:最近一次(?:翻看|浏览)(?:里|中|时)?|这一次(?:翻看|浏览)(?:里|中|时)?|同一次(?:翻看|浏览)(?:里|中|时)?)[，,]/;

/** F5 核心的第④段补固定范围头；已经点过范围的不重复加。 */
function applyCoreScope(checked, sheet) {
  if (!checked || checked.available !== true || !isP4Sheet(sheet)) return checked;
  if (sheet.event_conclusion?.core_event?.id !== "F5") return checked;
  const readout = Array.isArray(checked.readout) ? checked.readout.slice() : [];
  const fourth = readout[3];
  if (typeof fourth !== "string" || !fourth.trim() || F5_SCOPE_LEAD.test(fourth.trim())) return checked;
  readout[3] = F5_CORE_SCOPE + fourth;
  return { ...checked, readout };
}

function textTrigrams(value) {
  const t = String(value ?? "").replace(/[\s，。；、！？：,.!?;:'"“”‘’（）()]/g, "");
  const set = new Set();
  for (let i = 0; i + 3 <= t.length; i += 1) set.add(t.slice(i, i + 3));
  return set;
}

/** 析取事件只把这次 fact 支持的那一支交给模型；找不到支持支时保留原命题，交给校验器硬拦。 */
function supportedEventStatement(statement, fact) {
  const branches = String(statement ?? "").split(/或者|或是/)
    .map((s) => s.trim().replace(/[，,；;、]+$/u, ""))
    .filter(Boolean);
  if (branches.length < 2) return statement ?? null;
  const factGrams = textTrigrams(fact);
  if (!factGrams.size) return statement;
  let best = null;
  let bestScore = 0;
  for (const branch of branches) {
    const grams = textTrigrams(branch);
    if (!grams.size) continue;
    let overlap = 0;
    for (const gram of grams) if (factGrams.has(gram)) overlap += 1;
    const score = overlap / grams.size;
    if (score > bestScore) {
      best = branch;
      bestScore = score;
    }
  }
  return bestScore > 0 ? best : statement;
}

function p4EventForModel(event) {
  if (!event || typeof event !== "object") return null;
  return {
    id: event.id ?? null,
    name: event.name ?? null,
    statement: supportedEventStatement(event.statement, event.fact),
    fact: event.fact ?? null,
    kind: event.kind ?? "pattern",
    strength: event.strength ?? "hint",
    tier: event.tier ?? null,
  };
}

/** 主/支撑结论也带 statement；P4 不能在这里把未成立的析取支漏给模型。 */
function p4WithStats(sheet, list) {
  return withStats(sheet, list).map((entry) => ({
    ...entry,
    statement: supportedEventStatement(entry.statement, entry.fact),
    judgement: supportedEventStatement(entry.judgement, entry.fact),
  }));
}

/** 载荷：P4 只把事件结论送进模型，不再带旧状态/旧结论；旧调用方保持 v29 形状。 */
export function payloadOfReadout(sheet) {
  if (isP4Sheet(sheet)) {
    const ec = sheet.event_conclusion ?? {};
    return {
      base: sheet?.base ?? null,
      // ①②③的事实照旧；不再带 verdict（main_type / 状态），避免模型又把它当结论。
      stages: {
        did: sheet?.stages?.did ?? [],
        platform: sheet?.stages?.platform ?? [],
        contrast: sheet?.stages?.contrast ?? null,
      },
      // P4 的旧机制来自情况类型（不是事件级）；实测模型会反复照抄供给原句。
      // 先不把这段诊断机制送进 P4 表述层，④只保留事件结论。
      mechanism: { ok: false, parts: null },
      intent: { state: sheet?.intent_form?.state ?? null, mode: sheet?.intent_form?.mode ?? null, goal_text: sheet?.intent?.text ?? null },
      main: p4WithStats(sheet, sheet?.judgements?.main),
      support: p4WithStats(sheet, sheet?.judgements?.support),
      // P4 的唯一结论：只投实际事件，不投 state；没有事件时 kind=no_event。
      event_conclusion: {
        kind: ec.kind ?? "no_event",
        event_count: ec.event_count ?? 0,
        core_event: p4EventForModel(ec.core_event),
        other_events: Array.isArray(ec.other_events) ? ec.other_events.map(p4EventForModel).filter(Boolean) : [],
      },
    };
  }
  return {
    // 基础事实：每份都在，四段的"事实"都从这里取（stages.js 的 baseOf）。
    base: sheet?.base ?? null,
    // 四步：每段可用的事实现成说法 + 主类型 + 机制三环节（可能为 null，此时不许写机制）。
    stages: sheet?.stages ?? null,
    // 意图：**参照系是用户选的那一项**，不是 goal_text（定稿 §3.3）。
    // `mode` 是下拉里的那一项（relax / learn_event / skill / exam / cure），四段里要说"你想…"只能用它。
    intent: { state: sheet?.intent_form?.state ?? null, mode: sheet?.intent_form?.mode ?? null, goal_text: sheet?.intent?.text ?? null },
    main: withStats(sheet, sheet?.judgements?.main),
    support: withStats(sheet, sheet?.judgements?.support),
    // 旧调用方/固定测试样本没有 conclusion_contract，这里是 null；生产路径已经走 P4。
    conclusions: sheet?.conclusions ?? null,
    // 收口焦点：④ 最后一句必须落到这次实际事件（或事件+记录反差）的点上。
    // 它不是新段落，也不替代 conclusions.verdict；没有事件时 kind=no_event。
    closing_focus: sheet?.closing_focus ?? null,
    type_label: sheet?.type_label ?? null,
    gaps: [...(sheet?.gaps_unknown ?? []).map((g) => g.text), ...(sheet?.platform_unknown ?? []).filter((p) => p.text).map((p) => p.text)],
  };
}

/** 兼容旧调试入口。 */
export const payloadOf = payloadOfReadout;

function withTimeout(promise, ms) {
  let timer = null;
  const guard = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("express_timeout")), ms);
    if (typeof timer.unref === "function") timer.unref();
  });
  return Promise.race([promise, guard]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

/**
 * @param {{ai:object, timeoutMs?:number, log?:(...args:any[])=>void}} opts
 */
/** 单次表述调用的外层超时。
 *  **它必须不短于 `ai.js` 自己的单次 HTTP 超时（45s）**，否则外层先炸：一次稍慢的正常返回会被判成
 * "解读生成失败"，而且 `readoutPass` 对 `failed` 不重试——用户什么都看不到。 */
export function createExpress({ ai = null, timeoutMs = 45000, log = () => {} } = {}) {
  const hasExit = !!(ai && typeof ai.rawChat === "function");
  const isLive = () => hasExit && ai.mode === "live";
  const cache = new Map();
  const CACHE_MAX = 32;

  function unavailable(reason) {
    return {
      available: false, reason, readout: [], evidence: [], overview: null,
      dropped: [], coverageMissing: [], judgementMissing: [], model: null, cached: false,
    };
  }

  function keyOf(sheet) {
    return sha1(JSON.stringify({
      v: EXPRESS_PROMPT_VERSION,
      payload: payloadOfReadout(sheet),
      identity: ai?.cacheIdentity ?? "",
    }));
  }

  async function callModel(system, payload, feedback) {
    const user = JSON.stringify(payload)
      + (feedback && feedback.length ? "\n\n上一次输出有这些问题，请改正后重新输出完整 JSON：\n- " + feedback.join("\n- ") : "");
    const used = {};
    // DeepSeek 的 flash 模型默认会先走思考再输出；四段解读的提示词较长，思考态单次就能超过
    // 45 秒外层超时，用户会看到空解读。这里和核验调用一样显式要求不展开思考（参数是否附带由
    // ai.js 统一出口决定；上游不支持时会自动去掉并重试），重试反馈仍能快速走完。
    // temperature 由 ai.js 唯一出口固定为 0，这里不再传一个会被忽略的参数。
    const parsed = await withTimeout(ai.rawChat(system, user, {
      used, feature: "stream_analysis", reasoningEffort: "none", disableThinking: true,
    }), timeoutMs);
    return { parsed, model: used.model ?? ai.model ?? null };
  }

  /** 把校验器给的原因翻成"该怎么改"的指令（只给原因码，模型经常改不动）。 */
  function feedbackReadout(checked, parsed, sheet) {
    const list = [];
    const seen = new Set();
    const push = (s) => { if (s && !seen.has(s)) { seen.add(s); list.push(s); } };
    const cleanSnippet = (v) => {
      const s = typeof v === "string" ? v : (v == null ? "" : String(v));
      const t = s.replace(/\s+/g, " ").trim();
      return t.length > 40 ? t.slice(0, 40) + "…" : t;
    };
    const whyText = (why) => {
      if (why.startsWith("causal")) {
        const w = why.split(":")[1];
        return w ? "写了因果词「" + w + "」（换成「这样一来」「换句话说」或直接删掉这半句）" : "写了因果（因为/所以/导致/使得/说明/证明/意味着）";
      }
      if (why.startsWith("digit")) {
        const t = why.split(":")[1];
        return t ? "出现了数字「" + t + "」（换成「好几类」「大多数」或删掉这个量）" : "出现了数字";
      }
      if (why.startsWith("internal")) {
        const word = why.split(":")[1] ? "「" + why.split(":")[1] + "」" : "（阈值、权重、样本、分布、成立这类）";
        return "出现了内部词" + word + "，换成日常说法";
      }
      // 这几条原来只说"你写了某一类词"，**不说是哪一个**——模型改不动。
      // 2026-12-12 真机 P05：六轮全部栽在 `metric_word:播放量`，而反馈里列的候选词（占比/比例/条数/集中度/
      // 重合度/阈值/中位数）恰好**不含「播放量」**，模型无法定位，于是一遍遍原样重写。
      // 凡是原因码里带了具体词的，反馈必须把那个词原样说出来。
      if (why.startsWith("metric_word")) {
        const w = why.split(":")[1];
        return w
          ? "写了口径词「" + w + "」（它是统计量）。换成人话：「" + w + "高」→「更热的那些」，「占比大」→「大部分」"
          : "写了口径词（占比/比例/条数/集中度/重合度/阈值/中位数/播放量）";
      }
      if (why.startsWith("dead_conclusion")) {
        const n = why.split(":")[1];
        return "写了「" + n + "」——**这次它没有判出来**，不能当结论说。这一段只讲输入 main 里给的那几条，其余一律不提";
      }
      if (why === "cn_quantity") return "用中文数字写了统计量（「六点零」「九成」这类），换成「好几类」「大多数」";
      if (why.startsWith("cn_count")) {
        const w = why.split(":")[1];
        return "用中文数字数了数" + (w ? "「" + w + "」" : "（「十六条」「九十多分钟」）") + "。数量只写在依据里，这里换成「好几条」「大部分」";
      }
      if (why.startsWith("empty_connective")) {
        const w = why.split(":")[1];
        return "写了空转连接" + (w ? "「" + w + "」" : "（「换句话说」「这两条说的是同一件事」）") + "——换成把两件事的关系说出来（同时/相比之下/不过）";
      }
      if (why.startsWith("meta")) {
        const w = why.split(":")[1];
        return "在讲文章结构" + (w ? "，写了「" + w + "」" : "（「主线」「旁证」「支撑面」）") + "——读者要听的是事情本身";
      }
      if (why.startsWith("anaphora")) {
        const w = why.split(":")[1];
        return "用了" + (w ? "「" + w + "」" : "「那一类」「这一条线」") + "这种指代却没有先点名字——直接写类目名";
      }
      if (why === "no_anchor") return "只下了判断却没写看到了什么：这一段必须点到具体类目（游戏/知识/生活…）或「上一段/这一段」这种对照";
      if (why === "self_repeat" || why === "repeat_paragraph") return "同一句话换词说了两遍：删掉重复的那一句，换成另一件事";
      if (why === "clause_repeat") return "同一句话里前后两小句在说同一件事：删掉重复的部分，只留一边";
      if (why === "template_phrase") return "用了禁止的旧模板句或旧状态句：换掉整句，用这次实际成立的事件来写";
      if (why === "meta_summary") return "用了评价或总结句（如“最明显”“最值得注意”）：删掉这半句，直接写具体事件或关系";
      if (why.startsWith("condition_repeat")) {
        const core = sheet?.event_conclusion?.core_event?.id ?? null;
        if (isP4Sheet(sheet) && core === "C29") {
          return "第④段重复了③已经说过的条件（" + (why.split(":")[1] || "同一件事") + "）。C29 时只保留事件和“你想……”；删掉③的“点的来自推荐/没自己搜/没看到底”复述。";
        }
        return "第④段重复了①②③已经说过的条件（" + (why.split(":")[1] || "同一件事") + "）：④只写事件结论，不再复述条件";
      }
      if (why === "event_lead_missing") return "第④段第一句没有落到这次的核心事件：先把实际事件写成第一句，不要用状态句或记录开头";
      if (why === "event_definition_lead") return "第④段第一句照抄了整条带“或者”的事件命题。只写这次事实支持的那一支，不要保留未成立的分支";
      if (why.startsWith("mechanism_copy")) return "第④段把机制原句照抄了一遍（" + (why.split(":")[1] || "机制") + "）。机制只能用自己的话改写；如果它不能直接解释核心事件，就删掉，只留事件句";
      if (why === "no_event_lead_missing") return "这次没有实际事件，第④段第一句要明确说没有出现能单独说的情况，不能用状态句补位";
      if (why === "event_conclusion_missing") return "输入缺少事件结论，不能生成这一版解读";
      if (why === "no_connective") return "一段里超过两句话却没有连接词";
      if (why.startsWith("banned")) return "出现了情绪、诊断或平台意图类词";
      if (why === "presumptive") return "替用户下了判断（「你应该」「你其实」这类）";
      if (why === "conclusion_missing") return "第④段第一句没有说出主结论（要表达「" + (sheet?.conclusions?.verdict?.statement ?? "……") + "」的意思）。先把结论句放在第④段第一句，不要先复述事实";
      if (why === "conclusion_contradiction") return "第④段的结论和事实单矛盾（例如事实是都看完了，却写成没看完）。以事实单为准，改结论句";
      if (why === "platform_extra") return "第②段写了输入里没有的“别的类目/它也推过”。这次推送里只给了一类，或者输入没有给别的类；没有出现的类一个字都不能补，改成“别的类没有出现”或删掉这半句";
      if (why === "platform_missing_other") return "这次是 mixed（它给过别的类、你一条没碰），第②段却写“别的类没有出现”。删掉这句否定；只写输入里确实出现的类目，关系留给第③段";
      if (why === "relation_mismatch") return "第③段把关系写错了：输入里的 relation 是什么就只写什么。mixed（它给过别的类、你没碰）不许再写“它给什么你就点什么/两边对得上”；flat（只给了一类）才写“只给了一类/没得挑”；非 flat 不许写“只给了一类”";
      if (why.startsWith("finding_missing:")) {
        const id = why.split(":")[1];
        const f = (sheet?.conclusions?.findings ?? []).find((x) => x.id === id);
        return "四段里还没有用日常说法提到模型判出的主要情况「" + (f?.statement ?? id) + "」。把它放进②③④中的相应位置，不要只写在依据里";
      }
      if (why === "closing_missing") {
        const f = sheet?.closing_focus ?? null;
        const points = Array.isArray(f?.points) ? f.points.filter(Boolean).join("；") : "";
        return "第 4 段最后一句没有落到这次的收口点"
          + (points ? "「" + points + "」" : "（这次实际成立的事件）")
          + "。保留前面的结论和说明，只改最后一句，用日常说法把它写成这一份的结果；不要换成通用收口";
      }
      if (why === "no_lead_conclusion") return "第一段没有先下判断（主结论的名字必须出现在第一段）";
      if (why.startsWith("empty")) return "留了空段落";
      if (why === "advice_in_readout") return "写了我们的建议（建议只归概览）";
      // 四步结构（2026-12-12）：这些是新增的结构级原因，必须说清"改哪一段"。
      // 2026-12-14 真机 v16 全量：只有 3 份不合格，**每一份缺的段还不一样**（U04 缺 ②、N05 缺 ①、J15 缺 ④），
      // 而且六轮重写都没补上。原因是每次重试都"从头再写一遍"，运气不好就再漏一次。
      // 改法：把**上一次的 readout 原样贴回去**，让它"补齐缺的那段、其余尽量不动"——
      // 这是同一轮重试里的反馈，不多调一次模型。
      if (why.startsWith("steps_short")) {
        const prev = Array.isArray(parsed?.readout) ? parsed.readout.filter((p) => typeof p === "string" && p.trim()) : [];
        return "readout 必须**正好四段**：①你实际做的 ②平台那边 ③对照 ④结论。上一次只给了 " + why.split(":")[1] + " 段。"
          + (prev.length
            ? "\n  上一次的四段（实际只写出这些）：" + JSON.stringify(prev.slice(0, 4))
              + "\n  这次**保留已有的几段原文**，把缺的那一段补上（①动作 / ②平台给了什么 / ③两边的关系 / ④结论），输出完整的四段数组。"
            : "");
      }
      if (why.startsWith("steps_long")) return "readout 只能是四段，上一次给了 " + why.split(":")[1] + " 段。把多出来的那一段删掉；不要另开第五段说记录不足，也不要把它塞到第4段收口之后。";
      if (why === "did_subject_not_you") return "第 1 段（你实际做的）主语必须是“你”，只写你做了什么。";
      if (why === "platform_subject_missing") return "第 2 段的每句主语必须是“平台”或“它”，不要写成“推荐里…”。";
      if (why === "platform_intent") return "第 2 段写了平台意图（想/想让你/想留住）。只写它推了什么，不写它想什么。";
      if (why === "contrast_judging") return "第 3 段只讲关系，不许下判断：去掉“实际发生的是”“不是…而是”“一句话说”。";
      if (why === "option_missing") return "这次是「对不上」型，但第 3、4 段里没有出现用户选的那一项（“你想放松”“你想学会”这类）。补一句“你想……”，再说它和实际发生的对不上。";
      if (why === "false_mismatch") return "这次不是「对不上」型，第 3、4 段却写了“对不上 / 不符 / 差了一截”。那个判断这次没有成立，删掉这半句。";
      if (why === "platform_subject_leak") return "第 2 段写了用户自己的动作（“你点开的…”“点开的也跟着多了”）。这一段只说平台给了什么，用户做了什么留给第 1 段。";
      if (why === "cross_repeat") return isP4Sheet(sheet)
        ? "第④段重复了③已经说过的关系句。删掉④里的重复部分，保留③的关系；C29 时只写事件和“你想……”，④可以只有一句。"
        : "第 3 段和第 4 段在说同一句话。第 3 段只留关系，把那句话留在第 4 段。";
      if (why === "dual_decor") return "这一段用了对偶装饰（“是A，而不是B”“没有…也没有…”）——那是为节奏造句。把两边分开说，或只留一边。";
      if (why === "verdict_too_short") return "第 4 段要写开：事件结论和最后收口至少各有一句，不能只留一个短句。";
      if (why === "naming_subject_is_you") return "第 4 段的命名句读起来像在给这个人下判断。改成以“这段时间”开头，或用“的”字名词化（“你点开的那些，多数很快划走”）。";
      if (why === "inner_mind") return "第 4 段写了心理诊断或“等下一条”这类把平台写成会主动给的说法。只写记录里看得见的动作（点开、划走、看到底）与页面结构（下一条就在下面），不要写谁在等什么。";
      if (why === "future_claim") return "第 4 段在预测未来（会/将会/越来越）。只说这段时间已经发生的事。";
      if (why === "mechanism_missing") return "输入给了机制材料，但第 4 段没有写出解释。把机制写成一句平常的话；如果机制只是在重复①②③，就不要写。";
      if (why === "mechanism_not_allowed") return "输入没有给机制（mechanism_ok=false），第 4 段不许解释原因。只写事件结论和收口。";
      if (why.startsWith("too_many_cats")) return "整份点的类目太多了（" + why.split(":")[1] + "）。最多三个，且只在说“少了什么/没碰什么”时点。";
      if (why === "cats_in_verdict") return "第 3、4 段里出现了类目名。那两段不点类目——枚举放在第 2 段。";
      return null;
    };
    // 逐段定位：只说"不许写因果"模型改不动，说清"第 2 段写了因果、原句是这句"它才改得动。
    for (const d of (checked.dropped ?? []).slice(0, 8)) {
      const where = String(d.where ?? "");
      const why = String(d.why ?? "");
      if (where === "bundle") {
        if (why === "no_readout") push("上一次没有给出 readout 数组（可能是键名写错或写成了对象）。readout 必须是字符串数组，四段。");
        else push("上一次输出的不是要求的 JSON 对象（多了解释文字或不是 JSON）。请只输出一个 JSON 对象，键必须是 readout / readout_claims / evidence。");
        continue;
      }
      const m = /^readout\[(\d+)\]$/.exec(where);
      if (m) {
        const n = Number(m[1]) + 1;
        const raw = cleanSnippet(parsed?.readout?.[Number(m[1])]);
        const whyTxt = whyText(why) ?? why;
        push("第 " + n + " 段" + whyTxt + (raw ? "。原句：「" + raw + "」" : "") + " → 改写这一段，其余段落原样保留");
        continue;
      }
      const e = /^evidence\[(\d+)\]$/.exec(where);
      if (e) {
        const whyTxt = whyText(why) ?? why;
        push("依据第 " + (Number(e[1]) + 1) + " 条" + whyTxt + " → 只改这一条");
        continue;
      }
      if (where === "readout") {
        push("四段解读里" + (whyText(why) ?? why) + " → 补进相应段落，其余段落保持原样");
        continue;
      }
      if (why === "missing_evidence") push("结论 " + String(where).replace(/^evidence:/, "") + " 还没有依据：每条主结论必须有一条，并把它的 stats 那句数字原样写进去");
      else if (why === "no_stat_used") push("依据里没有该结论自己 stats 的那句数字：请把 stats 原句照抄");
      else if (why.startsWith("foreign_number")) push("依据里的数字只能来自该结论自己的 stats");
      else if (why === "unknown_claim") push("evidence 每项必须是 {claim_id,text} 两个键（不是 {main,stats}），claim_id 只能用输入里给出的 id");
      else if (why === "duplicate_claim") push("每条主结论只写一条依据，支撑结论最多两条");
      else if (why === "strength_softened") push("这条是确定结论，不要加「可能/也许」这类软化词");
    }
    for (const id of (checked.coverageMissing ?? []).slice(0, 6)) {
      const name = (sheet?.judgements?.main ?? []).find((j) => j.id === id)?.name ?? id;
      push("漏了主结论「" + name + "」：它的名字必须原样出现在解读里");
    }
    return list;
  }

  /** 解读 + 依据（唯一一次模型调用）。 */
  async function readoutPass(sheet) {
    let last = null;
    let model = null;
    let lastParsed = null;
    let partial = false;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
      let parsed = null;
      try {
        // 重试时把"哪一段、错在哪、原句是什么"一起还给模型：只说规则它改不动（2026-12-12 实测
        // 37 份不合格里 13 份连重试都无指导，因为 `not_object` 没有对应的反馈分支）。
        const feedback = attempt === 0 ? null : feedbackReadout(last, lastParsed, sheet);
        const systemPrompt = isP4Sheet(sheet) ? P4_READOUT_PROMPT : LEGACY_READOUT_PROMPT;
        const r = await callModel(systemPrompt, payloadOfReadout(sheet), feedback);
        parsed = r.parsed;
        model = r.model;
      } catch (error) {
        log("[mine] 解读调用失败：" + (error && error.message ? error.message : String(error)));
        return { ok: false, failed: true, model };
      }
      const checked = validateReadout(parsed, sheet);
      last = checked;
      lastParsed = parsed;
      if (checked.available) return { ok: true, checked: applyCoreScope(checked, sheet), model, attempts: attempt + 1 };
    }
    // 2026-12-12（四步改造）：**不再交 partial**。
    // 旧口径下 partial 交出去的是"少一段的解读"——三段式里少一段只是少一条结论；
    // 四步里少一段等于链条断了一环（没有对照或缺结论），读者反而更看不懂。所以全有或全无。
    // 代价写在定稿 §5.2：调不通就什么都不给，只显示依据区与数据展示。
    void sheet; void last;
    partial = false;
    return { ok: false, partial, checked: last, model };
  }

  async function express(sheet) {
    // 概览是**本地组装**的（M15），不需要模型。哪怕解读不可用（没 Key / 没结论），
    // 概览也应当照常给出来——否则面板会掉进那句写死的「这次没有可以给的方向建议」。
    const withOv = (value) => ({ ...value, overview: sheet?.overview ?? null });
    if (!sheet) return unavailable("no_facts");
    const mains = sheet.judgements?.main ?? [];
    const claims = Array.isArray(sheet.claims) ? sheet.claims : [];
    if (claims.length === 0 || mains.length === 0) return withOv(unavailable("no_claims"));
    if (!hasExit) return withOv(unavailable("no_exit"));
    if (!isLive()) return withOv(unavailable("no_key"));

    const key = keyOf(sheet);
    const hit = cache.get(key);
    if (hit) return { ...hit, cached: true };

    const a = await readoutPass(sheet);
    if (a.failed) return { ...unavailable("failed"), model: a.model, overview: sheet?.overview ?? null };

    const dropped = [...(a.checked?.dropped ?? [])];
    // 概览：本批恒为 null（见文件头注释）。
    const overview = sheet.overview ?? null;
    const value = {
      available: a.ok === true,
      // partial：四轮之后仍有一段没通过措辞规则，但主结论全覆盖、依据齐全 → 交出去（少了那一段）。
      // 面板可以据此提示"有一句没通过校验"，但不改变"解读在不在"。
      partial: a.partial === true,
      reason: a.ok ? (a.partial ? "ok_partial" : "ok") : "noncompliant",
      readout: a.checked?.readout ?? [],
      evidence: a.checked?.evidence ?? [],
      overview,
      dropped,
      coverageMissing: a.checked?.coverageMissing ?? [],
      judgementMissing: a.checked?.judgementMissing ?? [],
      model: a.model ?? null,
      cached: false,
      attempts: a.attempts ?? MAX_ATTEMPTS,
      overview_ok: !!overview,
    };
    if (value.available) {
      if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
      cache.set(key, value);
    } else {
      log("[mine] 解读没通过校验：" + JSON.stringify(dropped.slice(0, 6)));
    }
    return value;
  }

  return {
    get available() { return isLive(); },
    get reason() { return hasExit ? (isLive() ? null : "no_key") : "no_exit"; },
    get model() { return ai?.model ?? null; },
    express,
    /** 丢掉某份事实单已经算好的结论（用户主动要新的、或数据实质变了时用）。 */
    invalidate(sheet) {
      if (!sheet) return;
      cache.delete(keyOf(sheet));
    },
    _clearCache() { cache.clear(); },
  };
}
