import type {Song} from '../types';
import {
  isYwzLyricsPath,
  lrcToYwzDocument,
  parseYwzLyricsDocument,
  serializeYwzLyricsDocument,
  ywzDocumentToLrc,
  type YwzLyricsDocument,
} from '../utils/ywzlrc';
import {
  findSiblingLyrics,
  findStoredLyrics,
  getLyricsDir,
  readLyricsFile,
  syncLyricsToPublic,
  writeLyricsTextFile,
} from './scanner';

/**
 * 歌词文件读写。
 *
 * 保存优先级（需求 13：歌曲目录常常没有写权限，保存会 EPERM）：
 * 1) App 内部歌词目录 `Android/data/<pkg>/files/lyrics/`（一定有权限）；
 * 2) 回退到歌曲同目录（有「所有文件访问」权限时仍然可用）。
 * 读取顺序：内部目录 -> 歌曲目录 -> 扫描时缓存的 lrcPath。
 */

let lyricsDirPromise: Promise<string> | null = null;

/** App 内部歌词目录的绝对路径（原生自动创建） */
export function appLyricsDir(): Promise<string> {
  if (!lyricsDirPromise) {
    lyricsDirPromise = getLyricsDir().catch(error => {
      lyricsDirPromise = null;
      throw error;
    });
  }
  return lyricsDirPromise;
}

/** 歌曲文件主名（不含目录与后缀），用作内部歌词文件名 */
export function lyricsBaseName(song: Song): string {
  const name = song.path.split(/[\\/]/).pop() ?? 'lyrics';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name || 'lyrics';
}

/** App 内部歌词路径 */
export async function lyricsPathForSong(
  song: Song,
  extension: '.ywzlrc' | '.lrc',
): Promise<string> {
  const dir = await appLyricsDir();
  return `${dir}/${lyricsBaseName(song)}${extension}`;
}

/** 与歌曲同目录同名的歌词路径（旧逻辑，作为回退） */
export function siblingLyricsPath(
  song: Song,
  extension: '.ywzlrc' | '.lrc',
): string {
  const dot = song.path.lastIndexOf('.');
  const base = dot > 0 ? song.path.slice(0, dot) : song.path;
  return `${base}${extension}`;
}

/** 按优先级找已有歌词：内部目录 -> 扫描缓存 -> 歌曲目录 */
export async function resolveLyricsPath(song: Song): Promise<string | null> {
  const stored = await findStoredLyrics(song.path);
  if (stored) {
    return stored;
  }
  if (song.hasLyrics && song.lrcPath) {
    return song.lrcPath;
  }
  return findSiblingLyrics(song.path);
}

export interface LoadedLyricsDocument {
  document: YwzLyricsDocument;
  /** 已有的歌词文件路径；新建时为 null */
  path: string | null;
  /** 来源：ywzlrc（原生格式）/ lrc（旧格式转换而来）/ new（还没有歌词） */
  source: 'ywzlrc' | 'lrc' | 'new';
}

/**
 * 读取歌曲的歌词文档：
 * - 已有 `.ywzlrc` 直接用；
 * - 只有 `.lrc` 时转换成文档（每句结束时间取下一句起点），保存后会生成 `.ywzlrc`；
 * - 都没有时返回空文档。
 */
export async function loadLyricsDocument(song: Song): Promise<LoadedLyricsDocument> {
  const meta = {title: song.title, artist: song.artist};
  const path = await resolveLyricsPath(song);
  if (!path) {
    return {document: lrcToYwzDocument('', meta), path: null, source: 'new'};
  }
  const {content} = await readLyricsFile(path);
  if (isYwzLyricsPath(path)) {
    const document = parseYwzLyricsDocument(content);
    return document
      ? {document, path, source: 'ywzlrc'}
      : {document: lrcToYwzDocument('', meta), path, source: 'new'};
  }
  return {document: lrcToYwzDocument(content, meta), path, source: 'lrc'};
}

/** 保存 `.ywzlrc`：优先 App 内部目录，失败回退歌曲同目录；返回实际路径 */
export async function saveYwzLyrics(
  song: Song,
  document: YwzLyricsDocument,
): Promise<string> {
  const content = serializeYwzLyricsDocument({
    ...document,
    title: document.title || song.title,
    artist: document.artist || song.artist,
    updatedAt: Date.now(),
  });
  try {
    const path = await lyricsPathForSong(song, '.ywzlrc');
    await writeLyricsTextFile(path, content);
    return path;
  } catch (error) {
    console.warn('[YWZPlayer] App 内部歌词目录保存失败，回退歌曲目录', error);
    const fallback = siblingLyricsPath(song, '.ywzlrc');
    await writeLyricsTextFile(fallback, content);
    return fallback;
  }
}

/** 导出标准 `.lrc`（给别的播放器用）：同样优先 App 内部目录；返回实际路径 */
export async function exportLyricsLrc(
  song: Song,
  document: YwzLyricsDocument,
): Promise<string> {
  const content = ywzDocumentToLrc(document);
  try {
    const path = await lyricsPathForSong(song, '.lrc');
    await writeLyricsTextFile(path, content);
    return path;
  } catch (error) {
    console.warn('[YWZPlayer] App 内部歌词目录导出失败，回退歌曲目录', error);
    const fallback = siblingLyricsPath(song, '.lrc');
    await writeLyricsTextFile(fallback, content);
    return fallback;
  }
}

/**
 * 把内部歌词库同步导出到公共目录 `Download/YWZPlayer/lyrics`。
 * 系统「文件管理」可以直接浏览公共目录（Android/data 在 Android 11+ 通常进不去），
 * 返回公共目录绝对路径；未授予「所有文件访问」时会被原生拒绝并抛错。
 */
export async function syncLyricsToPublicDir(): Promise<string> {
  const result = await syncLyricsToPublic();
  return result.dir;
}
