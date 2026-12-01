/**
 * 格式 / 时间 / 体积 工具（纯函数，单测覆盖）
 */

/** 可解码的主流音频扩展名（与 Android 端 MusicScannerModule 白名单保持一致） */
export const SUPPORTED_AUDIO_EXTS = [
  'mp3',
  'flac',
  'aac',
  'm4a',
  'ogg',
  'oga',
  'opus',
  'wav',
  'wave',
  'aiff',
  'aif',
  'mka',
  'mp2',
  'amr',
  'mid',
  'midi',
] as const;

/** 明确排除的视频容器 */
export const VIDEO_EXTS = [
  'mp4',
  'm4v',
  'mkv',
  'avi',
  'mov',
  'wmv',
  'flv',
  'webm',
  '3gp',
  '3g2',
  'ts',
  'mts',
  'm2ts',
  'mpg',
  'mpeg',
  'rmvb',
  'vob',
  'ogv',
  'rm',
  'asf',
  'f4v',
] as const;

/** 默认只收录 >30s 的音频 */
export const MIN_DURATION_MS = 30_000;

export function extOf(path: string): string {
  const clean = path.split('?')[0].split('#')[0];
  const name = clean.substring(clean.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.substring(dot + 1).toLowerCase() : '';
}

export function isSupportedAudioPath(path: string): boolean {
  const ext = extOf(path);
  return (SUPPORTED_AUDIO_EXTS as readonly string[]).includes(ext);
}

export function isVideoPath(path: string): boolean {
  const ext = extOf(path);
  return (VIDEO_EXTS as readonly string[]).includes(ext);
}

/** 123456 → 02:03，超过 1 小时 → 1:02:03 */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) {
    return '00:00';
  }
  const totalSec = Math.floor(ms / 1000);
  const sec = totalSec % 60;
  const min = Math.floor(totalSec / 60) % 60;
  const hour = Math.floor(totalSec / 3600);
  const mm = String(min).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return hour > 0 ? `${hour}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** 仅供列表展示的紧凑时长：3:05 / 1:02:03 */
export function formatDurationCompact(ms: number): string {
  return formatDuration(ms).replace(/^0(\d:)/, '$1');
}

/**
 * 列表行用的定宽时长：分钟（2~3 位）: 秒（2 位），例如 03:45 / 62:10 / 123:45。
 *
 * 不用「时:分:秒」是为了整列长度恒定：所有行都是 5~6 个字符宽，
 * 配合 tabular-nums 与固定列宽后，各行时长左右都不会漂。
 * 999 分钟（16 小时 39 分）已覆盖绝大多数音频，超过则自然变成 4 位。
 */
export function formatDurationFixed(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) {
    return '00:00';
  }
  const totalSec = Math.floor(ms / 1000);
  const sec = totalSec % 60;
  const min = Math.floor(totalSec / 60);
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 B';
  }
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 100 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

export function formatCount(n: number): string {
  return n.toLocaleString('en-US');
}

export function totalDurationMs(songs: ReadonlyArray<{durationMs: number}>): number {
  return songs.reduce((sum, song) => sum + (song.durationMs || 0), 0);
}

/** 毫秒 → 「1 小时 23 分」/「23 分」/「45 秒」 */
export function formatDurationHuman(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  if (totalSec < 60) {
    return `${totalSec} 秒`;
  }
  const totalMin = Math.floor(totalSec / 60);
  if (totalMin < 60) {
    return `${totalMin} 分`;
  }
  const hour = Math.floor(totalMin / 60);
  const min = totalMin % 60;
  return min > 0 ? `${hour} 小时 ${min} 分` : `${hour} 小时`;
}

/** 2026-12-01 20:00 */
export function formatDateTime(timestamp: number): string {
  if (!timestamp) {
    return '尚未扫描';
  }
  const d = new Date(timestamp);
  const pad = (v: number) => String(v).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(
    d.getHours(),
  )}:${pad(d.getMinutes())}`;
}

/** 秒数 → 倒计时文本：05:00 / 1:05:00 */
export function formatCountdown(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const sec = safe % 60;
  const min = Math.floor(safe / 60) % 60;
  const hour = Math.floor(safe / 3600);
  const mm = String(min).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return hour > 0 ? `${hour}:${mm}:${ss}` : `${mm}:${ss}`;
}
