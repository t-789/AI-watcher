import test from "node:test";
import assert from "node:assert/strict";
import { describeCredentialState } from "../../src/server/credential-status.js";

// 抽屉提示与悬浮球灰态的依据：先判断服务是否启用，再区分缺行/锁定/可用。
test("模型：没配 → missing，配了但解不开 → locked，可用 → configured", () => {
  assert.equal(describeCredentialState({ configured: false, live: false }), "missing");
  assert.equal(describeCredentialState({ configured: true, live: false }), "locked");
  assert.equal(describeCredentialState({ configured: true, live: true }), "configured");
});

test("检索：SEARCH_PROVIDER=none 是主动关闭，不报 missing（提示用户配 Key 也没有出口）", () => {
  assert.equal(describeCredentialState({ configured: false, live: false, enabled: false }), "disabled");
  assert.equal(describeCredentialState({ configured: true, live: false, enabled: false }), "disabled");
});

test("检索：启用时区分没配、解不开、可用", () => {
  assert.equal(describeCredentialState({ configured: false, live: false, enabled: true }), "missing");
  assert.equal(describeCredentialState({ configured: true, live: false, enabled: true }), "locked");
  assert.equal(describeCredentialState({ configured: true, live: true, enabled: true }), "configured");
});

