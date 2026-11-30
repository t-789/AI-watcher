import assert from "node:assert/strict";
import { INTENT_MODES, TOPICS } from "../../../../../src/core/constants.js";
import { caseOf } from "../../../reuse.mjs";
import { kernelGoal, recommendThroughApi, video, videos } from "../../../pilot-fixture.mjs";

const items = [videos.network, videos.kernel, videos.game, videos.news];
const techIds = [videos.network.content_id, videos.kernel.content_id];

async function profileFor(goalText) {
  return recommendThroughApi({
    items,
    goal: { goal_text: goalText, intent_mode: "skill" },
  });
}

export const cases = [
  {
    id: "REC-01-01",
    title: "FUN-01 宽泛目标首推明确的科技方向",
    async check() {
      const profile = await profileFor("想看科技视频");
      const ids = profile.recommendations.map(({ content_id }) => content_id);
      assert.ok(techIds.includes(ids[0]), "实际推荐顺序：" + JSON.stringify(ids));
    },
  },
  {
    id: "REC-01-02",
    title: "FUN-01 内核教程先于主题相近的无关视频",
    async check() {
      const profile = await profileFor(kernelGoal.goal_text);
      const ids = profile.recommendations.map(({ content_id }) => content_id);
      assert.equal(ids[0], videos.kernel.content_id, "实际推荐顺序：" + JSON.stringify(ids));
    },
  },
  {
    id: "REC-01-03",
    title: "FUN-01 复合目标同时保留放松和时事",
    async check() {
      const profile = await profileFor("放松一下，顺便了解时事");
      const ids = profile.recommendations.map(({ content_id }) => content_id);
      const topics = new Set(profile.goal.topics.map(({ t }) => t));
      assert.ok(topics.has("news") && ["anime", "film_tv", "game"].some((topic) => topics.has(topic)),
        "实际目标主题：" + JSON.stringify(profile.goal.topics));
      const missing = [videos.game, videos.news].filter((video) => !ids.includes(video.content_id));
      assert.deepEqual(missing.map(({ content_id }) => content_id), [], "实际推荐顺序：" + JSON.stringify(ids));
      assert.deepEqual(ids.slice(0, 2).sort(), [videos.game.content_id, videos.news.content_id].sort(),
        "同一个候选池中，放松与时事的明确匹配均应排在无关项之前。实际推荐顺序：" + JSON.stringify(ids));
    },
  },
];

const paper = video("rec01-ai-paper", "本周 AI 论文：长上下文评估", "讲解公开的 AI 评估结果", "tech");
const ad = video("rec01-ai-sale", "AI 进展速览与卖课推广", "购买训练营后领取资料", "tech");
cases.push({
  id: "REC-01-04",
  title: "FUN-01 自然语言排除意图过滤卖课与营销内容",
  async check() {
    const result = await recommendThroughApi({
      items: [paper, ad],
      goal: { goal_text: "想看 AI 进展，但别推卖课和营销号", intent_mode: "skill" },
    });
    assert.deepEqual(result.recommendations.map(({ content_id }) => content_id), [paper.content_id]);
  },
});

const representativeGoals = [
  ["REC-01-11", "tech", "skill", "想看显卡调试入门", "显卡驱动调试入门", "用驱动日志演示如何定位显示故障。"],
  ["REC-01-12", "science", "learn_event", "想了解天文观测", "一次月掩星观测的来龙去脉", "按时间线解释此次观测条件和结果。"],
  ["REC-01-13", "game", "relax", "想看双人游戏", "双人合作游戏精彩片段", "剪辑两名玩家合作闯关的过程。"],
  ["REC-01-14", "anime", "relax", "想看动画", "二维动画短片合集", "四部二维动画短片。"],
  ["REC-01-15", "film_tv", "relax", "想看电影", "电影剪辑手法赏析", "用电影片段解释几个剪辑手法。"],
  ["REC-01-16", "music", "cure", "只看音乐演奏", "古典吉他独奏", "从头到尾演奏一首曲子。"],
  ["REC-01-17", "study", "exam", "想看考研真题讲解", "考研真题讲解", "按考纲梳理一套真题的解题思路。"],
  ["REC-01-18", "life", "skill", "想学做饭", "厨房新手的家常菜", "示范买菜、备料和炒制。"],
  ["REC-01-19", "sports", "skill", "想看羽毛球教学", "羽毛球步法入门", "分步演示启动和回位。"],
  ["REC-01-20", "news", "learn_event", "想看时事新闻", "本周城市公共交通新闻", "介绍近期政策调整及生效日期。"],
];

// 每个主题单独回放，并保留一个明确无关但同样合资格的对照项。
for (const [id, topic, intentMode, goalText, title, description] of representativeGoals) {
  cases.push(caseOf(id, "FUN-01 代表目标：" + goalText, async () => {
    const distractor = topic === "news" ? videos.network : videos.news;
    const match = video(id.toLowerCase(), title, description, topic);
    const profile = await recommendThroughApi({
      items: [distractor, match], goal: { goal_text: goalText, intent_mode: intentMode },
    });
    assert.ok(profile.goal.topics.some(({ t, w }) => t === topic && w > 0),
      "目标应包含主题 " + topic + "，实际主题：" + JSON.stringify(profile.goal.topics));
    assert.equal(profile.recommendations[0]?.content_id, match.content_id,
      "明确匹配应先于无关对照，实际推荐：" + JSON.stringify(profile.recommendations.map(({ content_id }) => content_id)));
  }));
}

cases.push(caseOf("REC-01-21", "FUN-01 代表目标材料覆盖所有主画像主题及意图模式", () => {
  assert.deepEqual(new Set(representativeGoals.map(([, topic]) => topic)), new Set(TOPICS));
  assert.deepEqual(new Set(representativeGoals.map(([, , intentMode]) => intentMode)), new Set(INTENT_MODES));
}, { sources: ["src/core/constants.js"] }));

cases.push(caseOf("REC-01-22", "FUN-01 候选同为篮球教学，目标换任务时首选随之对调", async () => {
  const freeThrow = video("basketball-free-throw", "篮球罚球手型练习", "逐步练习托球、抬肘和出手。", "sports");
  const giveAndGo = video("basketball-give-and-go", "篮球二人传切跑位", "示范传球后切入、接回传球的配合。", "sports");
  const items = [freeThrow, giveAndGo];
  const goalTexts = ["想练篮球罚球手型", "想学篮球二人传切跑位"];
  const firstIds = [];
  for (const goalText of goalTexts) {
    const profile = await recommendThroughApi({ items, goal: { goal_text: goalText, intent_mode: "skill" } });
    firstIds.push(profile.recommendations[0]?.content_id);
  }
  assert.deepEqual(firstIds, [freeThrow.content_id, giveAndGo.content_id], "依次核对罚球手型、传切跑位各自的首选");
}));
