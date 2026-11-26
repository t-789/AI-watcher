// 凭据状态（非秘密）：抽屉顶部提示与悬浮球灰态的依据。
// 只读配置行与最近一次读取的可用状态，**不解密**——/api/status 会被扩展频繁轮询，
// 每次去读系统钥匙串在 Windows 上是一次 PowerShell 子进程，代价不可接受。

// model：没配 → missing；配了但解不开 → locked；可用 → configured。
// search：先看检索开关。SEARCH_PROVIDER=none 是主动关闭，不是"缺 Key"，
//         这时提示用户去配 Key 是没有出口的（配了也不会用），所以单独报 disabled；
//         再区分没配（missing）、配了但解不开（locked）、可用（configured）。
export function describeCredentialState({ configured, live, enabled = true }) {
  if (!enabled) return "disabled";
  if (!configured) return "missing";
  return live === true ? "configured" : "locked";
}
