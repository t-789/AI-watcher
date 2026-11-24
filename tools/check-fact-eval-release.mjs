// 校验冻结版本。只读发布数据，任一文件缺失或内容变化都会退出失败。
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const root = new URL("../fixtures/verify-eval/authored-bocha-v1/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("release-v1.json", root), "utf8"));
for (const [name, expected] of Object.entries(manifest.sha256)) {
  const actual = createHash("sha256").update(readFileSync(new URL(name, root))).digest("hex");
  if (actual !== expected) throw new Error("冻结文件校验失败：" + name);
}
console.log(manifest.version + " 文件校验通过，共 " + Object.keys(manifest.sha256).length + " 份");
console.log(JSON.stringify(manifest.counts));
