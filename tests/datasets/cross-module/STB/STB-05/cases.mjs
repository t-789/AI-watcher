import { manualCase } from "../../../reuse.mjs";

const card = "tests/datasets/cross-module/STB/STB-05/README.md";
export const cases = [
  manualCase("STB-05-01", "ENG-07 预发布常态与峰值混合负载", card),
  manualCase("STB-05-02", "ENG-06 持续负载中的上游故障、恢复与账本核对", card),
];
