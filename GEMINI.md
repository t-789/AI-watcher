# GEMINI.md — Antigravity 运行备忘

通用项目规范、代码约束与验收口径均以根目录 [AGENTS.md](AGENTS.md) 为准。本文件仅补充 Antigravity 环境特有的运行注意事项：

## 终端沙箱注意事项

- **全量 `npm test` 禁止在默认沙箱中长期挂等**：在 Antigravity 默认终端沙箱中直接运行 `npm test`（以及涉及 `node:http` 本地端口监听的服务端单测）会因沙箱端口/进程限制而卡死挂起。
- **正确做法**：运行全量 `npm test`（先在沙箱确认或遇到此类监听阻塞后）应直接使用 `BypassSandbox: true` 执行（保持一致的 `toolSummary`），并设置合理的 `NotificationTimeoutSeconds`（如 `60`），不要在沙箱中无输出挂等。
