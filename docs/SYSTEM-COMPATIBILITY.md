# 系统兼容性测试

## 自动化矩阵

GitHub Actions 在推送和拉取请求时运行这组测试。浏览器范围沿用项目的桌面 Chrome MV3 扩展。

| 运行环境 | Node.js | 测试范围 |
| --- | --- | --- |
| Ubuntu、Windows、macOS | 22.x、24.x | 打包及替换扩展、SQLite 写入及重启读回 |
| Ubuntu | 22.13.0 | 使用最早无需 SQLite 实验开关的 Node.js 22 版本运行同一组测试 |
| Ubuntu、Windows、macOS | 24.x | Chrome for Testing 稳定版，验证 MV3 加载、抽屉和采集入库 |

矩阵使用 GitHub 托管运行器。自动化覆盖无凭据的服务流程和合成首页。系统钥匙串写入和真实 B 站页面按人工测试指南验收。 [CI 配置](../.github/workflows/ci.yml) · [人工测试指南](TESTING-QUICKSTART.md)

## 本地运行

```bash
npm run test:compat
npm install --prefix ignore/temp/e2e-deps --no-save --package-lock=false --no-audit --no-fund puppeteer-core@25.17.0
npm run test:compat:chrome
```

第一条命令只需要 Node.js。它检查带中文和空格的路径，核对生成的 `extract.js` 与唯一源码一致，确认扩展替换会移除旧文件。服务用系统分配的回环端口，接收合成曝光后重启，再核对状态、画像计数和 JSONL 导出。

后两条命令需要 Node.js 22.13 或以上版本及桌面 Chrome。浏览器位置可用 `CHROME_PATH` 指定。测试使用独立的未登录 Chrome 个人资料、扩展副本及数据库，默认端口为 `3792`，可用 `E2E_PORT` 更换。页面由测试脚本直接提供，模型与检索保持离线。通过后，测试目录中的 `isolation-report.json` 记录实际浏览器、Node.js、系统、架构及采集计数。 [测试脚本](../tools/e2e/isolation-check.mjs) · [服务和打包用例](../tests/compat/system.test.js)

## 已知差异

Node.js 22.5.0 的 SQLite 需要 `--experimental-sqlite`。本机加上该参数后，空查询仍返回字段全为 `null` 的对象，导致服务首次写入视频时返回 HTTP 500。相同兼容性测试在 22.13.0 通过，日常安装使用 22.13 或以上版本。 [Node.js 22.5.0 SQLite 文档](https://nodejs.org/download/release/v22.5.0/docs/api/sqlite.html) · [Node.js 22.13.0 SQLite 文档](https://nodejs.org/download/release/v22.13.0/docs/api/sqlite.html)
