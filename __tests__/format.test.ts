import {
  formatBytes,
  formatCount,
  formatCountdown,
  formatDuration,
  formatDurationCompact,
  formatDurationFixed,
  formatDurationHuman,
  isSupportedAudioPath,
  isVideoPath,
  MIN_DURATION_MS,
  totalDurationMs,
} from '../src/utils/format';

describe('formatDuration', () => {
  it('格式化分:秒', () => {
    expect(formatDuration(0)).toBe('00:00');
    expect(formatDuration(999)).toBe('00:00');
    expect(formatDuration(62_000)).toBe('01:02');
    expect(formatDuration(59 * 60_000 + 59_000)).toBe('59:59');
  });

  it('超过 1 小时带小时位', () => {
    expect(formatDuration(3_723_000)).toBe('1:02:03');
    expect(formatDuration(7_200_000)).toBe('2:00:00');
  });

  it('负数按 0 处理', () => {
    expect(formatDuration(-5)).toBe('00:00');
  });

  it('列表定宽时长：分钟 2~3 位、秒 2 位', () => {
    expect(formatDurationFixed(0)).toBe('00:00');
    expect(formatDurationFixed(62_000)).toBe('01:02');
    expect(formatDurationFixed(59 * 60_000 + 59_000)).toBe('59:59');
    // 满 1 小时不换「时:分:秒」，而是把分钟累加到 3 位
    expect(formatDurationFixed(3_723_000)).toBe('62:03');
    expect(formatDurationFixed(7_200_000)).toBe('120:00');
    expect(formatDurationFixed(100 * 60_000 + 45_000)).toBe('100:45');
    expect(formatDurationFixed(999 * 60_000)).toBe('999:00');
    expect(formatDurationFixed(-5)).toBe('00:00');
  });

  it('compact 与 human 形式', () => {
    expect(formatDurationCompact(3_723_000)).toBe('1:02:03');
    expect(formatDurationCompact(130_000)).toBe('2:10');
    expect(formatDurationHuman(3_723_000)).toBe('1 小时 2 分');
    expect(formatDurationHuman(130_000)).toBe('2 分');
    expect(formatDurationHuman(0)).toBe('0 秒');
  });

  it('累计时长', () => {
    expect(totalDurationMs([])).toBe(0);
    expect(
      totalDurationMs([
        {durationMs: 60_000},
        {durationMs: 30_000},
      ] as never),
    ).toBe(90_000);
  });

  it('睡眠定时倒计时格式', () => {
    expect(formatCountdown(0)).toBe('00:00');
    expect(formatCountdown(65)).toBe('01:05');
    expect(formatCountdown(3599)).toBe('59:59');
    expect(formatCountdown(3600)).toBe('1:00:00');
    expect(formatCountdown(3905)).toBe('1:05:05');
  });
});

describe('其他格式化', () => {
  it('字节数', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
  });

  it('数量', () => {
    expect(formatCount(0)).toBe('0');
    expect(formatCount(1234)).toBe('1,234');
    expect(formatCount(1_234_567)).toBe('1,234,567');
  });
});

describe('格式判定', () => {
  it('支持 MP3/FLAC 等音频', () => {
    expect(isSupportedAudioPath('/sdcard/Music/a.mp3')).toBe(true);
    expect(isSupportedAudioPath('/sdcard/Music/a.FLAC')).toBe(true);
    expect(isSupportedAudioPath('/sdcard/Music/a.m4a')).toBe(true);
    expect(isSupportedAudioPath('/sdcard/Music/a.ogg')).toBe(true);
  });

  it('视频格式不入库', () => {
    expect(isSupportedAudioPath('/sdcard/Movies/a.mp4')).toBe(false);
    expect(isVideoPath('/sdcard/Movies/a.mkv')).toBe(true);
    expect(isSupportedAudioPath('/sdcard/Music/readme.txt')).toBe(false);
  });

  it('最短时长阈值为 30 秒', () => {
    expect(MIN_DURATION_MS).toBe(30_000);
  });
});
