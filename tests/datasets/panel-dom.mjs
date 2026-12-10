// 测试内容脚本的消息与渲染，浏览器布局另用隔离 Chrome 检查。
export function panelNode(tag) {
  const children = [];
  let ownText = "";
  return {
    tag, children, dataset: {}, style: {},
    get firstChild() { return children[0] ?? null; },
    get textContent() { return ownText + children.map((child) => child.textContent ?? child).join(""); },
    set textContent(value) { ownText = value; children.length = 0; },
    appendChild(child) { children.push(child); return child; },
    append(...nodes) { children.push(...nodes); },
    addEventListener() {}, setAttribute() {},
  };
}
