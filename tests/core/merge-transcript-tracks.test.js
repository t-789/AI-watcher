import test from "node:test";
import assert from "node:assert/strict";
import { mergeTranscriptTracks, windowSegments, transcriptSummary } from "../../src/core/transcript-window.js";
import { makePassages } from "../../src/features/perspectives/core.js";
import { buildPassages, prepareClaimSources } from "../../src/server/ai.js";

test("mergeTranscriptTracks：先 ASR 后开 CC 时非重叠 ASR 完整保留并按时间升序拼接", () => {
  const mixed = [
    { t: 40.5, t_end: 43.0, text: "打开字幕后的第一句", source: "cc" },
    { t: 1.0, t_end: 12.0, text: "开场前十二秒的语音识别内容", source: "asr" },
    { t: 43.2, t_end: 46.0, text: "打开字幕后的第二句", source: "cc" },
    { t: 12.5, t_end: 26.0, text: "中段语音识别内容", source: "asr" },
    { t: 26.5, t_end: 39.8, text: "开字幕前刚说完的尾部语音", source: "asr" },
  ];

  const merged = mergeTranscriptTracks(mixed);
  assert.deepEqual(
    merged.map((s) => [s.source, s.t, s.text]),
    [
      ["asr", 1.0, "开场前十二秒的语音识别内容"],
      ["asr", 12.5, "中段语音识别内容"],
      ["asr", 26.5, "开字幕前刚说完的尾部语音"],
      ["cc", 40.5, "打开字幕后的第一句"],
      ["cc", 43.2, "打开字幕后的第二句"],
    ],
  );
});

test("mergeTranscriptTracks：重叠时间区间 CC 优先（非精确同毫秒、连续多条 CC 覆盖长段 ASR、点采样 CC）", () => {
  const mixed = [
    // 非重叠前段 ASR：必须保留
    { t: 0.5, t_end: 10.0, text: "前十秒纯 ASR 句子", source: "asr" },
    // 长段 ASR（15~27s），与后续 4 条连续 CC（15.2~26.8s，毫秒不完全相等）重叠：必须剔除
    { t: 15.0, t_end: 27.0, text: "长段重叠 ASR 应该被 CC 替代", source: "asr" },
    { t: 15.2, t_end: 17.5, text: "官方字幕第一句", source: "cc" },
    { t: 18.0, t_end: 20.8, text: "官方字幕第二句", source: "cc" },
    { t: 21.2, t_end: 24.0, text: "官方字幕第三句", source: "cc" },
    { t: 24.5, t_end: 26.8, text: "官方字幕第四句", source: "cc" },
    // 短 ASR（30.1~31.1s）被单次点采样 CC（t=30.0, t_end=30.0）覆盖：必须剔除
    { t: 30.1, t_end: 31.1, text: "被点采样 CC 覆盖的短 ASR", source: "asr" },
    { t: 30.0, t_end: 30.0, text: "单次采样 CC 句", source: "cc" },
    // 后续再关字幕产生的非重叠 ASR（40~50s）：必须保留
    { t: 40.0, t_end: 50.0, text: "关字幕后的非重叠 ASR", source: "asr" },
  ];

  const merged = mergeTranscriptTracks(mixed);
  assert.deepEqual(
    merged.map((s) => [s.source, s.text]),
    [
      ["asr", "前十秒纯 ASR 句子"],
      ["cc", "官方字幕第一句"],
      ["cc", "官方字幕第二句"],
      ["cc", "官方字幕第三句"],
      ["cc", "官方字幕第四句"],
      ["cc", "单次采样 CC 句"],
      ["asr", "关字幕后的非重叠 ASR"],
    ],
  );
});

test("mergeTranscriptTracks + makePassages + buildPassages：长段 ASR 尾部与首个 CC 轻微重叠时不丢段、不拆碎连续段落", () => {
  const segments = [
    { t: 28.0, t_end: 40.5, text: "前半段用本地语音转写记录的核心论点", source: "asr" },
    { t: 40.0, t_end: 43.0, text: "后半段用户打开了官方字幕继续观看", source: "cc" },
    { t: 43.2, t_end: 46.0, text: "紧接着的补充说明", source: "cc" },
  ];

  // 仅重叠 0.5s / 12.5s = 4% < 50% -> ASR 完整保留
  const merged = mergeTranscriptTracks(segments);
  assert.equal(merged.length, 3);

  // 多视角 makePassages 应合并为同一连续段落，不因 s.t_ms < prev.end_ms 拆碎
  const p = makePassages(segments);
  assert.equal(p.passages.length, 1);
  assert.equal(p.gaps, false);
  assert.equal(p.passages[0].t_ms, 28000);
  assert.equal(p.passages[0].end_ms, 46000);
  assert.match(p.passages[0].text, /前半段用本地语音转写记录的核心论点\n后半段用户打开了官方字幕继续观看\n紧接着的补充说明/);

  // 核验 windowSegments + prepareClaimSources + buildPassages 同样按时间轴无缝拼段
  const win = windowSegments({ segments });
  assert.equal(win.segments.length, 3);
  assert.equal(win.segments[0].source, "asr");
  assert.equal(win.segments[0].t_end, 40.5);

  const prepared = prepareClaimSources({ title: "测试", segments: win.segments });
  assert.equal(prepared.passages.length, 1);
  assert.match(prepared.passages[0].text, /前半段用本地语音转写记录的核心论点 后半段用户打开了官方字幕继续观看 紧接着的补充说明/);

  const directPassages = buildPassages(win.segments);
  assert.equal(directPassages.length, 1);
  assert.equal(directPassages[0].end, 46);
});

test("mergeTranscriptTracks：支持 t_ms/t_end_ms 毫秒字段且 transcriptSummary 剔除重叠 ASR 重复字数", () => {
  const msSegments = [
    { t_ms: 1000, t_end_ms: 8000, text: "前段 ASR", source: "asr" },
    { t_ms: 10000, t_end_ms: 15000, text: "重叠 ASR", source: "asr" },
    { t_ms: 10200, t_end_ms: 14800, text: "对应 CC 字幕", source: "cc" },
  ];
  const merged = mergeTranscriptTracks(msSegments);
  assert.deepEqual(merged.map((s) => s.text), ["前段 ASR", "对应 CC 字幕"]);

  const secSegments = [
    { t: 1, t_end: 8, text: "前段ASR", source: "asr" },
    { t: 10, t_end: 15, text: "重叠ASR", source: "asr" },
    { t: 10.2, t_end: 14.8, text: "对应CC", source: "cc" },
  ];
  const summary = transcriptSummary(secSegments);
  assert.equal(summary.segments, 2);
  assert.equal(summary.chars, "前段ASR".length + "对应CC".length);
});
