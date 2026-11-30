import assert from "node:assert/strict";
import { biliCard } from "../../../../server/_helpers.mjs";
import { caseOf, manualCase, regression } from "../../../reuse.mjs";
import { NOW, exposure, kernelGoal, recommendThroughApi, video, videos, withScenario, setGoal, getProfile } from "../../../pilot-fixture.mjs";

const { kernel, secondKernel } = videos;

export const cases = [
  caseOf("REC-02-01", "FUN-02 正式入库后搜索可入候选，搜索曝光不进入 P，已点开和已播放均排除", async () => {
    await withScenario({}, async ({ request, store }) => {
      const cards = [0, 1, 2, 3].map((index) => ({ ...biliCard(index), title: "Linux 内核实验第 " + index + " 讲" }));
      async function ingest(pageContext, selected, actions = []) {
        const response = await request("POST", "/api/ingest", {
          session_id: "rec02-candidate", observed_at: NOW - 60_000, origin: "synthetic",
          page_context: pageContext, url: "https://www.bilibili.com/", cards: selected, actions,
        });
        assert.equal(response.status, 200, response.text);
      }
      await ingest("home", cards.slice(0, 3), [
        { action_type: "open", url: cards[1].url, at: NOW - 50_000 },
        { action_type: "watch", url: cards[2].url, at: NOW - 49_000, watch_seconds: 90 },
      ]);
      await ingest("search", [cards[3]]);
      for (const item of store.getItems()) store.patchItem(item.content_id, { topics: [{ t: "tech", w: 1 }] });
      await setGoal(request, kernelGoal);
      const profile = await getProfile(request);
      assert.equal(profile.window.exposure_count, 3);
      assert.equal(profile.window.search_pull_count, 1);
      assert.deepEqual(profile.recommendations.map(({ title }) => title).sort(), [cards[0].title, cards[3].title].sort());
      for (const item of profile.recommendations) {
        const expected = store.getItem(item.content_id);
        assert.equal(item.url, expected.url);
      }
    });
  }),
  caseOf("REC-02-02", "FUN-02 窗外曝光、仅有视频页元信息和标题命中排除词的内容都不入选", async () => {
    const excluded = video("rec02-ads-title", "卖课推广：Linux 内核", "付费课程广告", "tech");
    const pageOnly = video("rec02-page-only", "内核页元信息", "仅有页面记录", "tech");
    const outside = video("rec02-outside", "过期内核讲座", "超过观察窗口", "tech");
    const profile = await recommendThroughApi({
      items: [kernel, excluded, pageOnly, outside],
      exposures: [exposure(kernel, 0), exposure(excluded, 1),
        { ...exposure(outside, 2), exposed_at: NOW - 7 * 86_400_000 - 1 }],
      goal: { ...kernelGoal, exclusions: ["卖课"] },
    });
    assert.deepEqual(profile.recommendations.map(({ content_id }) => content_id), [kernel.content_id]);
  }),
  ...["简介", "作者"].map((field, index) => caseOf("REC-02-0" + (index + 3),
    "FUN-02 目标判据：排除词命中" + field + "时不推荐", async () => {
      const other = video("rec02-ad-" + index, "Linux 内核进阶", "进程实验", "tech");
      if (field === "简介") other.desc = "卖课广告";
      else other.source_name = "卖课推广号";
      const result = await recommendThroughApi({
        items: [secondKernel, other], goal: { ...kernelGoal, exclusions: ["卖课"] },
      });
      assert.deepEqual(result.recommendations.map(({ content_id }) => content_id), [secondKernel.content_id]);
    })),
  regression("REC-02-05", "FUN-02 视频页只补元信息且行为正式落库", "tests/server/ingest.test.js",
    "page 只补全内容元信息、不计曝光；actions 落库并去重"),
  caseOf("REC-02-06", "FUN-02 显式排除词裁除首尾空白，忽略标题大小写并保留未命中项", async () => {
    const excluded = video("rec02-discord-promo", "Linux 内核进阶：加入 DiScOrD 群", "付费社群推广。", "tech");
    const control = video("rec02-discovery", "Linux 内核入门：设备 discovery", "讲解设备发现机制。", "tech");
    const result = await recommendThroughApi({
      items: [excluded, control], goal: { ...kernelGoal, exclusions: ["  discord  "] },
    });
    assert.deepEqual(result.recommendations.map(({ content_id }) => content_id), [control.content_id]);
  }),
  manualCase("REC-02-07", "FUN-02 排除词字符变体及自然语言近义表达的漏排与误杀对照",
    "tests/datasets/business/REC/REC-02/README.md"),
];
