import type {LyricLine} from '../types';
import {parseLrc} from './lrc';

/**
 * `.ywzlrc` 自研歌词格式（纯函数，单测覆盖）
 *
 * 设计目标：比 LRC 多两类信息——
 *  1. 每句有明确的开始 / 结束时间（LRC 只有开始，结束靠下一句推断）；
 *  2. 句内可以按空格分成若干「中段」，每段有独立起止时间（逐字/逐词高亮用）。
 *
 * 文件内容是 JSON（中文原样写入，不转义），后缀 `.ywzlrc`：
 * {
 *   "format": "ywzlrc",
 *   "version": 1,
 *   "title": "歌名",
 *   "artist": "歌手",
 *   "offsetMs": 0,
 *   "lines": [
 *     {"startMs": 12000, "endMs": 15400, "text": "第一句",
 *      "segments": [{"startMs": 12000, "endMs": 13600, "text": "第一"}]}
 *   ]
 * }
 */

export const YWZ_LYRICS_EXTENSION = '.ywzlrc';
export const YWZ_LYRICS_FORMAT = 'ywzlrc';
export const YWZ_LYRICS_VERSION = 1;
/** 一句的最短时长，防止打轴误操作得到零长度 */
export const MIN_LINE_MS = 200;
/** LRC 没有结束时间时的默认句长 */
export const DEFAULT_LRC_LINE_MS = 5000;
const SPACE_RE = /[\s\u3000]+/u;

export interface YwzLyricSegment {
  startMs: number;
  endMs: number;
  text: string;
}

export interface YwzLyricLine {
  startMs: number;
  endMs: number;
  text: string;
  segments?: YwzLyricSegment[];
}

export interface YwzLyricsDocument {
  format: string;
  version: number;
  title?: string;
  artist?: string;
  offsetMs: number;
  createdAt?: number;
  updatedAt?: number;
  lines: YwzLyricLine[];
}

export interface YwzLyricsMeta {
  title?: string;
  artist?: string;
  offsetMs?: number;
}

export function isYwzLyricsPath(path?: string | null): boolean {
  if (!path) {
    return false;
  }
  return path.toLowerCase().endsWith(YWZ_LYRICS_EXTENSION);
}

/** 按空格（含全角空格）把一句歌词拆成中段 */
export function splitLyricLineText(text: string): string[] {
  return text
    .split(SPACE_RE)
    .map(part => part.trim())
    .filter(part => part.length > 0);
}

/**
 * 把一句歌词按空格拆成若干中段，并在 [startMs, endMs] 内按字数比例分配时间。
 * pauseMs：相邻两段之间预留的停顿（毫秒），从总时长里扣掉后再分配。
 * 用于「空格分句」按钮：ASR 出稿或旧 LRC 转过来时先给出一个近似时间轴。
 */
export function splitLineIntoSegments(
  text: string,
  startMs: number,
  endMs: number,
  pauseMs = 0,
): YwzLyricSegment[] {
  const parts = splitLyricLineText(text);
  if (parts.length <= 1) {
    return [];
  }
  const lineStart = Math.max(0, Math.round(startMs));
  const span = Math.max(MIN_LINE_MS, Math.round(endMs) - lineStart);
  const pause = Math.max(0, Math.round(pauseMs));
  const pauseTotal = Math.max(0, parts.length - 1) * pause;
  const total = Math.max(MIN_LINE_MS, span - pauseTotal);
  const weights = parts.map(part => Array.from(part).length);
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);

  const segments: YwzLyricSegment[] = [];
  let cursor = lineStart;
  parts.forEach((part, index) => {
    const isLast = index === parts.length - 1;
    const share =
      weightSum > 0 ? Math.round((weights[index] / weightSum) * total) : Math.round(total / parts.length);
    const segmentStart = cursor;
    const segmentEnd = isLast
      ? lineStart + span
      : Math.min(lineStart + span, segmentStart + Math.max(60, share));
    segments.push({
      startMs: segmentStart,
      endMs: Math.max(segmentStart + 60, segmentEnd),
      text: part,
    });
    cursor = segmentEnd + pause;
  });
  return segments;
}

function sanitizeNumber(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : fallback;
}

function sanitizeLineStart(value: unknown): number {
  return Math.max(0, sanitizeNumber(value, 0));
}

function sanitizeSegment(raw: unknown, startMs: number, endMs: number): YwzLyricSegment | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const text = typeof record.text === 'string' ? record.text.trim() : '';
  const segStart = Math.max(startMs, sanitizeNumber(record.startMs, startMs));
  const segEnd = Math.min(endMs, sanitizeNumber(record.endMs, endMs));
  if (!text) {
    return null;
  }
  return {startMs: segStart, endMs: Math.max(segStart + 60, segEnd), text};
}

/** 校验并修正一组行级时间：按开始时间排序、保证 endMs > startMs */
export function normalizeYwzLines(lines: ReadonlyArray<YwzLyricLine>): YwzLyricLine[] {
  return lines
    .map(line => {
      const startMs = sanitizeLineStart(line.startMs);
      const endMs = Math.max(startMs + MIN_LINE_MS, sanitizeNumber(line.endMs, startMs + DEFAULT_LRC_LINE_MS));
      const segments = Array.isArray(line.segments)
        ? line.segments
            .map(segment => sanitizeSegment(segment, startMs, endMs))
            .filter((segment): segment is YwzLyricSegment => segment !== null)
            .sort((a, b) => a.startMs - b.startMs)
        : [];
      const normalized: YwzLyricLine = {
        startMs,
        endMs,
        text: line.text ?? '',
      };
      if (segments.length > 1) {
        normalized.segments = segments;
      }
      return normalized;
    })
    .sort((a, b) => a.startMs - b.startMs);
}

export function createYwzLyricsDocument(
  meta: YwzLyricsMeta = {},
  lines: YwzLyricLine[] = [],
): YwzLyricsDocument {
  return {
    format: YWZ_LYRICS_FORMAT,
    version: YWZ_LYRICS_VERSION,
    title: meta.title,
    artist: meta.artist,
    offsetMs: meta.offsetMs ?? 0,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    lines: normalizeYwzLines(lines),
  };
}

function linesFromRaw(rawLines: unknown): YwzLyricLine[] {
  if (!Array.isArray(rawLines)) {
    return [];
  }
  const lines: YwzLyricLine[] = [];
  for (const raw of rawLines) {
    if (!raw || typeof raw !== 'object') {
      continue;
    }
    const record = raw as Record<string, unknown>;
    lines.push({
      startMs: sanitizeNumber(record.startMs, 0),
      endMs: sanitizeNumber(record.endMs, 0),
      text: typeof record.text === 'string' ? record.text : '',
      segments: Array.isArray(record.segments)
        ? (record.segments as YwzLyricSegment[])
        : undefined,
    });
  }
  return lines;
}

/** 解析 `.ywzlrc` 文本；不是合法 JSON / 没有 lines 时返回 null */
export function parseYwzLyricsDocument(text: string): YwzLyricsDocument | null {
  if (!text || !text.trim()) {
    return null;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const record = raw as Record<string, unknown>;
  if (record.format !== undefined && record.format !== YWZ_LYRICS_FORMAT) {
    return null;
  }
  const rawLines = record.lines;
  if (!Array.isArray(rawLines)) {
    return null;
  }
  return {
    format: YWZ_LYRICS_FORMAT,
    version: sanitizeNumber(record.version, YWZ_LYRICS_VERSION),
    title: typeof record.title === 'string' ? record.title : undefined,
    artist: typeof record.artist === 'string' ? record.artist : undefined,
    offsetMs: sanitizeNumber(record.offsetMs, 0),
    createdAt: typeof record.createdAt === 'number' ? record.createdAt : undefined,
    updatedAt: typeof record.updatedAt === 'number' ? record.updatedAt : undefined,
    lines: normalizeYwzLines(linesFromRaw(rawLines)),
  };
}

export function serializeYwzLyricsDocument(document: YwzLyricsDocument): string {
  const payload: YwzLyricsDocument = {
    format: YWZ_LYRICS_FORMAT,
    version: YWZ_LYRICS_VERSION,
    title: document.title,
    artist: document.artist,
    offsetMs: document.offsetMs ?? 0,
    createdAt: document.createdAt,
    updatedAt: document.updatedAt ?? Date.now(),
    lines: normalizeYwzLines(document.lines),
  };
  return `${JSON.stringify(payload, null, 2)}\n`;
}

/** 文档 -> 渲染用 LyricLine（应用整体偏移，offset 正数=歌词延后） */
export function ywzDocumentToLyricLines(document: YwzLyricsDocument, offsetMs = 0): LyricLine[] {
  return normalizeYwzLines(document.lines).map(line => {
    const rendered: LyricLine = {
      timeMs: line.startMs + offsetMs,
      endMs: line.endMs + offsetMs,
      text: line.text,
    };
    if (line.segments && line.segments.length > 1) {
      rendered.segments = line.segments.map(segment => ({
        startMs: segment.startMs + offsetMs,
        endMs: segment.endMs + offsetMs,
        text: segment.text,
      }));
    }
    return rendered;
  });
}

/** 渲染用 LyricLine -> 文档（编辑页保存） */
export function lyricLinesToYwzDocument(
  lines: ReadonlyArray<LyricLine>,
  meta: YwzLyricsMeta = {},
): YwzLyricsDocument {
  const ywzLines: YwzLyricLine[] = lines.map(line => {
    const startMs = Math.max(0, Math.round(line.timeMs));
    const endMs = Math.max(
      startMs + MIN_LINE_MS,
      Math.round(line.endMs ?? startMs + DEFAULT_LRC_LINE_MS),
    );
    const segments = line.segments && line.segments.length > 1
      ? line.segments.map(segment => ({
          startMs: Math.max(startMs, Math.round(segment.startMs)),
          endMs: Math.max(startMs + 60, Math.round(segment.endMs)),
          text: segment.text,
        }))
      : undefined;
    return {startMs, endMs, text: line.text, segments};
  });
  return createYwzLyricsDocument(meta, ywzLines);
}

/** 旧 `.lrc` -> 文档：结束时间用下一句起点，最后一句补默认句长 */
export function lrcToYwzDocument(
  lrcText: string,
  meta: YwzLyricsMeta = {},
  durationMs?: number,
): YwzLyricsDocument {
  const parsed = parseLrc(lrcText, 0);
  const lines: YwzLyricLine[] = parsed.map((line, index) => {
    const next = parsed[index + 1];
    const startMs = Math.max(0, Math.round(line.timeMs));
    const endMs = next
      ? Math.max(startMs + MIN_LINE_MS, Math.round(next.timeMs))
      : Math.max(startMs + MIN_LINE_MS, durationMs ?? startMs + DEFAULT_LRC_LINE_MS);
    return {startMs, endMs, text: line.text};
  });
  return createYwzLyricsDocument(meta, lines);
}

export function formatLrcTimeTag(timeMs: number): string {
  const total = Math.max(0, Math.round(timeMs));
  const minutes = Math.floor(total / 60000);
  const seconds = Math.floor((total % 60000) / 1000);
  const centis = Math.floor((total % 1000) / 10);
  return `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(
    centis,
  ).padStart(2, '0')}]`;
}

/** 文档 -> 标准 LRC（导出给别的播放器用；中段信息会丢失） */
export function ywzDocumentToLrc(document: YwzLyricsDocument): string {
  const offset = document.offsetMs ?? 0;
  const header: string[] = [];
  if (document.title) {
    header.push(`[ti:${document.title}]`);
  }
  if (document.artist) {
    header.push(`[ar:${document.artist}]`);
  }
  if (offset !== 0) {
    header.push(`[offset:${offset}]`);
  }
  const body = normalizeYwzLines(document.lines).map(
    line => `${formatLrcTimeTag(line.startMs)}${line.text}`,
  );
  return `${[...header, ...body].join('\n')}\n`;
}

/** 文档渲染所需总时长（最后一句结束） */
export function ywzDocumentDurationMs(document: YwzLyricsDocument): number {
  const lines = normalizeYwzLines(document.lines);
  if (lines.length === 0) {
    return 0;
  }
  return lines[lines.length - 1].endMs;
}

/** 句内命中的中段下标；没有 segments 时返回 -1 */
export function findActiveSegmentIndex(
  line: LyricLine,
  positionMs: number,
): number {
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

/** 编辑页用：把（可能有 segments 的）行转成纯文本行，便于文本框编辑 */
export function segmentTextSeparator(line: LyricLine): string {
  if (!line.segments || line.segments.length <= 1) {
    return line.text;
  }
  return line.segments.map(segment => segment.text).join(' ');
}
