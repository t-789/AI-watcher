import { regression } from "../../../reuse.mjs";

const target = "tests/server/relay-acceptance.test.js";
export const cases = [
  regression("RLY-01-01", "ENG-06 邀请、登录退出、停用与管理员授权", target,
    "中转邀请码、登录退出、账号停用及管理员授权"),
  regression("RLY-01-02", "ENG-06 个人与全站预扣、跨日及失败退款", target,
    "中转个人与全站额度原子预扣，跨日失败退回原记账日"),
];
