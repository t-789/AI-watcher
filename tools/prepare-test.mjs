// 生成人工测试专用扩展和空数据库目录；输出可复制的启动命令。
import { setupE2E, ROOT } from "./e2e/harness.mjs";
import { join } from "node:path";

const env = await setupE2E({ name: "manual", keepOnPass: true });
const windows = process.platform === "win32";
const quote = (value) => "'" + value.replaceAll("'", windows ? "''" : "'\\''") + "'";
console.log("\n1. 在已配置 API 环境变量的 " + (windows ? "PowerShell" : "终端") + " 启动服务：");
console.log("node " + quote(join(ROOT, "src/server/main.js")) + " --port " + env.port + " --data-dir " + quote(env.dataDir));
console.log("\n2. 新建 Chrome 测试个人资料，在 chrome://extensions 手动加载：\n" + env.extensionDir);
console.log("\n3. 测试状态：" + env.base + "/api/status");
console.log("测试记录请保存到：" + env.runDir);
