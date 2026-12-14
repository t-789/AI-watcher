export const ASR_MAX_PLAYBACK_RATE = 1.5;
export const PLAYBACK_STALE_MS = 6000;

/**
 * 纯函数门控：判断当前是否满足本地语音转写启动条件。
 * 只要任一条件不满足即返回 shouldRun=false 与清晰状态/原因，调度器据此立刻暂停采集。
 */
export function evaluateAsrGate({
  installed = false,
  enabled = false,
  globalPaused = false,
  playbackState = null,
  now = Date.now(),
  supported = true,
} = {}) {
  if (!supported) {
    return { shouldRun: false, state: "unsupported", reason: "当前系统暂不支持进程音频回环采集" };
  }
  if (!installed) {
    return { shouldRun: false, state: "not_installed", reason: "尚未下载本地语音增强包" };
  }
  if (!enabled) {
    return { shouldRun: false, state: "disabled", reason: "本地语音转写未开启" };
  }
  if (globalPaused) {
    return { shouldRun: false, state: "paused_global", reason: "全局采集已暂停" };
  }
  if (
    !playbackState ||
    typeof playbackState !== "object" ||
    !Number.isFinite(playbackState.received_at) ||
    now - playbackState.received_at > PLAYBACK_STALE_MS ||
    !playbackState.bvid ||
    playbackState.visible === false ||
    playbackState.paused === true ||
    playbackState.muted === true
  ) {
    return { shouldRun: false, state: "idle", reason: "等待无字幕 B 站视频播放" };
  }
  if (playbackState.has_cc_subtitle === true) {
    return { shouldRun: false, state: "skipped_has_cc", reason: "当前视频已有官方字幕，自动跳过转写" };
  }
  if (Number(playbackState.audible_tabs ?? 1) > 1) {
    return { shouldRun: false, state: "paused_multi_audible", reason: "检测到多个发声标签页，已暂停转写避免串音" };
  }
  if (Number(playbackState.playback_rate ?? 1) > ASR_MAX_PLAYBACK_RATE) {
    return { shouldRun: false, state: "paused_high_speed", reason: "当前倍速超过 1.5x，已暂停转写" };
  }
  return { shouldRun: true, state: "running", reason: null };
}
