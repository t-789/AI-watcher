import test from "node:test";
import assert from "node:assert/strict";
import { isPrimaryRecommendationExposure } from "../../src/server/primary-exposure.js";

test("严格读取只保留首页前 6 条，搜索单列，视频页相关推荐不进入推荐供给", () => {
  assert.equal(isPrimaryRecommendationExposure({ page_context: "home", observable_rank: 1 }), true);
  assert.equal(isPrimaryRecommendationExposure({ page_context: "home", observable_rank: 6 }), true);
  assert.equal(isPrimaryRecommendationExposure({ page_context: "home", observable_rank: 7 }), false);
  assert.equal(isPrimaryRecommendationExposure({ page_context: "home", observable_rank: null }), true);
  assert.equal(isPrimaryRecommendationExposure({ page_context: "home", observable_rank: 0 }), true);
  assert.equal(isPrimaryRecommendationExposure({ page_context: "video_related", rank: 1 }), false);
  assert.equal(isPrimaryRecommendationExposure({ page_context: "search", rank: 9 }), true);
});
