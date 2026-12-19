// 四层校园网友好防护：
// 1. 只计失败，不计成功；
// 2. 登录失败按用户名维度冷却（不封共享 NAT IP）；
// 3. 注册错邀请码按 IP 10 分钟滑窗，仅错码计数；
// 4. 业务接口按 user_id 独立 RPM 限流。
export function createRateLimiter({
  loginFailLimit = 5,
  inviteFailLimitPerIp = 30,
  userRpmLlm = 30,
  userRpmBocha = 15,
  userRpmJev = 60,
  now = () => Date.now(),
} = {}) {
  const loginFailures = new Map(); // usernameLower -> { count, lockedUntil }
  const inviteFailures = new Map(); // ip -> { stamps: number[], lockedUntil: number }
  const userWindows = new Map(); // `${userId}:${route}` -> number[]

  function pruneOld(list, cutoff) {
    let idx = 0;
    while (idx < list.length && list[idx] <= cutoff) idx += 1;
    if (idx > 0) list.splice(0, idx);
  }

  function checkLogin(usernameLower) {
    const entry = loginFailures.get(usernameLower);
    if (!entry) return { ok: true };
    const ts = now();
    if (entry.lockedUntil > ts) {
      return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((entry.lockedUntil - ts) / 1000)) };
    }
    return { ok: true };
  }

  function recordLoginFailure(usernameLower) {
    const ts = now();
    const entry = loginFailures.get(usernameLower) ?? { count: 0, lockedUntil: 0 };
    entry.count += 1;
    if (entry.count >= loginFailLimit) {
      // 达到阈值后首次锁定 60 秒，再次触发锁定 300 秒
      const overflow = entry.count - loginFailLimit;
      const cooldownMs = overflow >= loginFailLimit ? 300_000 : 60_000;
      entry.lockedUntil = ts + cooldownMs;
    }
    loginFailures.set(usernameLower, entry);
    return entry;
  }

  function clearLoginFailure(usernameLower) {
    loginFailures.delete(usernameLower);
  }

  function checkInviteIp(ip) {
    const key = String(ip || "unknown");
    const entry = inviteFailures.get(key);
    if (!entry) return { ok: true };
    const ts = now();
    if (entry.lockedUntil > ts) {
      return { ok: false, retryAfterSeconds: Math.max(1, Math.ceil((entry.lockedUntil - ts) / 1000)) };
    }
    return { ok: true };
  }

  function recordInviteFailure(ip) {
    const key = String(ip || "unknown");
    const ts = now();
    const entry = inviteFailures.get(key) ?? { stamps: [], lockedUntil: 0 };
    pruneOld(entry.stamps, ts - 10 * 60_000);
    entry.stamps.push(ts);
    if (entry.stamps.length >= inviteFailLimitPerIp) {
      entry.lockedUntil = ts + 3 * 60_000;
      entry.stamps = [];
    }
    inviteFailures.set(key, entry);
    if (inviteFailures.size > 5000) {
      const oldest = inviteFailures.keys().next().value;
      inviteFailures.delete(oldest);
    }
  }

  function checkUserRpm(userId, route) {
    const limit = route === "llm" ? userRpmLlm
      : route === "feedback" ? 10
        : route === "jev" ? userRpmJev
          : userRpmBocha;
    const key = `${userId}:${route}`;
    const ts = now();
    let stamps = userWindows.get(key);
    if (!stamps) {
      stamps = [];
      userWindows.set(key, stamps);
    }
    pruneOld(stamps, ts - 60_000);
    if (stamps.length >= limit) {
      const retryAfterSeconds = Math.max(1, Math.ceil((stamps[0] + 60_000 - ts) / 1000));
      return { ok: false, retryAfterSeconds };
    }
    stamps.push(ts);
    return { ok: true };
  }

  return {
    checkLogin,
    recordLoginFailure,
    clearLoginFailure,
    checkInviteIp,
    recordInviteFailure,
    checkUserRpm,
  };
}
