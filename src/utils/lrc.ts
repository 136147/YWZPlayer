import type {LyricLine} from '../types';
import {MIN_LINE_MS} from './ywzlrc';

/** LRC 原文没有结束时间：按下一句起点补 endMs，最后一句补 fallbackMs */
export function finalizeLrcLines(
  lines: ReadonlyArray<LyricLine>,
  fallbackMs = 5000,
): LyricLine[] {
  return lines.map((line, index) => {
    const next = lines[index + 1];
    const startMs = Math.max(0, Math.round(line.timeMs));
    const endMs = next
      ? Math.max(startMs + MIN_LINE_MS, Math.round(next.timeMs))
      : Math.max(startMs + MIN_LINE_MS, startMs + fallbackMs);
    return {...line, timeMs: startMs, endMs};
  });
}

/** 句内命中的中段下标；没有 segments 时返回 -1 */
export function findActiveSegmentIndex(line: LyricLine, positionMs: number): number {
  if (!line.segments || line.segments.length === 0) {
    return -1;
  }
  let ans = -1;
  for (let i = 0; i < line.segments.length; i += 1) {
    if (line.segments[i].startMs <= positionMs) {
      ans = i;
    } else {
      break;
    }
  }
  return ans;
}

/**
 * LRC 歌词解析（纯函数，单测覆盖）
 * 支持：
 *  - [mm:ss]，[mm:ss.xx]，[mm:ss.xxx]，[mm:ss:xx] 多种时间戳
 *  - 一行多时间戳（[00:12.00][00:45.00]同一句）
 *  - 元信息（[ti:] [ar:] [al:] [by:] [offset:]）忽略/取 offset
 *  - 空行/纯音乐间奏保留（text 为空串）
 */
const TIME_TAG = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const OFFSET_TAG = /\[offset:\s*([+-]?\d+)\s*\]/i;

export function parseLrc(text: string, initialOffsetMs = 0): LyricLine[] {
  if (!text) {
    return [];
  }
  const lines: LyricLine[] = [];
  let offsetMs = initialOffsetMs;

  const offsetMatch = text.match(OFFSET_TAG);
  if (offsetMatch) {
    const raw = Number(offsetMatch[1]);
    if (Number.isFinite(raw)) {
      // LRC 常见语义：正数表示歌词延后出现
      offsetMs += raw;
    }
  }

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) {
      continue;
    }
    const times: number[] = [];
    TIME_TAG.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = TIME_TAG.exec(line)) !== null) {
      const min = Number(match[1]);
      const sec = Number(match[2]);
      const fracRaw = match[3] ?? '0';
      const frac = Number(fracRaw.padEnd(3, '0').slice(0, 3));
      times.push(min * 60_000 + sec * 1000 + frac);
    }
    if (times.length === 0) {
      continue;
    }
    const content = line.replace(TIME_TAG, '').trim();
    for (const t of times) {
      lines.push({timeMs: Math.max(0, t + offsetMs), text: content});
    }
  }

  lines.sort((a, b) => a.timeMs - b.timeMs);
  return lines;
}

/** 当前播放位置命中的歌词行下标；早于第一句返回 -1 */
export function findActiveLyricIndex(
  lines: ReadonlyArray<LyricLine>,
  positionMs: number,
): number {
  if (lines.length === 0) {
    return -1;
  }
  if (positionMs < lines[0].timeMs) {
    return -1;
  }
  let low = 0;
  let high = lines.length - 1;
  let ans = 0;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lines[mid].timeMs <= positionMs) {
      ans = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return ans;
}

/** 空歌词占位 */
export function emptyLyricsHint(hasLyricsFile: boolean): string {
  return hasLyricsFile
    ? '歌词文件（LRC）为空或编码无法识别'
    : '未找到同目录同名 .lrc 歌词文件';
}
