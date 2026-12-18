// 回归：卡片曝光时长不是点开后的观看时长；看过半的人不能因为卡片翻得快被判成空点。
import assert from "node:assert/strict";
import test from "node:test";

import { mainTypeOf, didFacts, baseOf } from "../../src/core/stream-analysis/expression/stages.js";

test("卡片曝光很短、但播放看完：不判空点", () => {
  const facts = {
    behavior: {
      accepted: 5,
      completed: 5,
      complete_ratio: 1,
      med_play_s: 900,
      med_dwell_s: 2.2,
      med_dwell_second_half_s: 900,
    },
    supply: { cats: [], cat_count: 1 },
    trend: {},
  };
  const state = mainTypeOf({ facts, d9: null, claims: [], unopened: [], lost: [] });
  assert.notEqual(state, "skim", "有完成记录时，不能拿卡片可见时长判空点");
});

test("① 的事实也不把卡片曝光时长写成“点开就划走”", () => {
  const facts = {
    behavior: {
      accepted: 5,
      completed: 5,
      complete_ratio: 1,
      med_play_s: 900,
      med_dwell_s: 2.2,
    },
    window: {},
    supply: {},
    trend: {},
  };
  const did = didFacts({ facts, base: baseOf(facts) }).map((x) => x.text).join(" ");
  assert.doesNotMatch(did, /点开就划走/);
});

test("点开后播放确实很短：仍可判空点", () => {
  const facts = {
    behavior: {
      accepted: 5,
      completed: 0,
      complete_ratio: 0,
      med_play_s: 2.2,
      med_dwell_s: 2.2,
    },
    supply: { cats: [], cat_count: 1 },
    trend: {},
  };
  const state = mainTypeOf({ facts, d9: null, claims: [], unopened: [], lost: [] });
  assert.equal(state, "skim");
});
