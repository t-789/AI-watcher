import { manualCase, regression } from "../../../reuse.mjs";

const target = "tests/compat/desktop-boundaries.test.js";
const card = "tests/datasets/cross-module/DSK/DSK-01/README.md";
export const cases = [
  regression("DSK-01-01", "ENG-05 扩展同步、升级与失败保留副本", target,
    "桌面扩展首次同步、升级和缺件时保留可用副本"),
  regression("DSK-01-02", "ENG-05 托管三模式、字号、清库、重启和旧 CLI 配对入口", target,
    "桌面托管三模式、扩展只读、服务重启清库保留字号与旧 CLI 配对"),
  manualCase("DSK-01-03", "ENG-05 Windows x64 实际安装与升级", card),
  manualCase("DSK-01-04", "ENG-05 macOS arm64 实际安装与升级", card),
];
