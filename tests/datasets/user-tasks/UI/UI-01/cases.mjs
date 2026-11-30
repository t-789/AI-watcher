import assert from "node:assert/strict";
import { caseOf, manualCase } from "../../../reuse.mjs";
import { cases as previews, run } from "../../TASK/TASK-02/preview.mjs";

export { run };
const card = "tests/datasets/user-tasks/UI/UI-01/README.md";
const pane = "#ai-watcher-host >>> ";
const setting = pane + '[data-role="tabs"] [data-tab="settings"]';

async function dimensions(page) {
  return page.evaluate(() => {
    const root = document.getElementById("ai-watcher-host").shadowRoot;
    const drawer = root.querySelector('[data-role="drawer"]');
    const profile = root.querySelector('[data-role="profilePane"]');
    return {
      width: drawer.getBoundingClientRect().width,
      font: parseFloat(getComputedStyle(drawer).fontSize),
      overflow: profile.scrollWidth > profile.clientWidth + 1,
    };
  });
}

const base = previews[0];
const automated = caseOf("UI-01-01", "UX-06 合成页验证 396 默认宽、三档字号、窄视口与键盘关闭", null, {
  path: "/ui-check",
  items: base.items,
  recommendations: base.recommendations.map((item) => ({
    ...item,
    title: "Linux 内核入门与系统调用代码逐步演示".repeat(4),
    why: "根据可用标题与简介解释为什么适合这次学习目标".repeat(3),
  })),
  sources: ["tests/datasets/user-tasks/TASK/TASK-02/preview.mjs"],
  async checkPage(page) {
    assert.equal((await dimensions(page)).width, 396);
    for (const [size, font] of [["standard", 15], ["large", 17.25], ["largest", 19.5]]) {
      await page.locator(setting).click();
      await page.locator(pane + 'input[name="aw-text-size"][value="' + size + '"]').click();
      assert.equal((await dimensions(page)).font, font);
      await page.locator(pane + '[data-role="tabs"] [data-tab="profile"]').click();
      for (const width of [390, 320]) {
        await page.setViewport({ width, height: 770 });
        assert.deepEqual(await dimensions(page), { width, font, overflow: false });
      }
      await page.setViewport({ width: 1365, height: 900 });
    }
    await page.keyboard.press("Escape");
    assert.equal(await page.evaluate(() => {
      const root = document.getElementById("ai-watcher-host").shadowRoot;
      return root.querySelector('[data-role="drawer"]').hidden && root.activeElement?.dataset?.role === "ball";
    }), true, "关闭抽屉后焦点应回到悬浮球");
  },
});

export const cases = [
  automated,
  manualCase("UI-01-02", "UX-06 三档字号、默认宽度和三种视口的排版矩阵", card),
  manualCase("UI-01-03", "UX-06 纯键盘任务和焦点恢复", card),
  manualCase("UI-01-04", "UX-06 真实页播放器、弹幕、全屏和非核心页共存", card),
  manualCase("UI-01-05", "UX-06 正常、加载、降级、待补证文案和参数位置", card),
];
