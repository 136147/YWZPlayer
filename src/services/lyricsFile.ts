import {PermissionsAndroid, Platform} from 'react-native';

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
  writeLyricsTextFile,
} from './scanner';

/**
 * 歌词文件读写。
 *
 * 保存位置（统一放公共目录，避免 Android/data 没权限、文件管理器进不去）：
 * 1) 固定 `Download/YWZPlayer/lyrics/`；没有「所有文件访问」时原生用 MediaStore 写入，文件照样落在这个路径，不需要任何权限；
 * 2) 不再回退到 Android/data 或歌曲目录（那两个位置系统文件管理器进不去，用户找不到导出的文件）。
 * 读取顺序：公共歌词目录 -> 扫描时缓存的 lrcPath -> 歌曲目录。
 *
 * 保存/导出都只写当前这首歌的歌词文件；旧版 `Android/data/.../lyrics` 里的歌词不在这里批量搬运，
 * 由原生在真正用到某一首（查找/打开/写入）时单首迁移，避免「保存一首却把全部歌词导出去」。
 */

let lyricsDirPromise: Promise<string> | null = null;

/** 歌词存放目录（固定公共 Download/YWZPlayer/lyrics；无需「所有文件访问」） */
export function appLyricsDir(): Promise<string> {
  if (!lyricsDirPromise) {
    lyricsDirPromise = getLyricsDir().catch(error => {
      lyricsDirPromise = null;
      throw error;
    });
  }
  return lyricsDirPromise;
}

/** 歌曲文件主名（不含目录与后缀），用作歌词文件名 */
export function lyricsBaseName(song: Song): string {
  const name = song.path.split(/[\\/]/).pop() ?? 'lyrics';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name || 'lyrics';
}

/** 歌曲的歌词路径（.ywzlrc 打轴文件与 .lrc 导出副本同目录） */
export async function lyricsPathForSong(
  song: Song,
  extension: '.ywzlrc' | '.lrc',
): Promise<string> {
  const dir = await appLyricsDir();
  return `${dir}/${lyricsBaseName(song)}${extension}`;
}

/**
 * Android 9 及以下写公共 Download 目录需要 WRITE_EXTERNAL_STORAGE；
 * Android 10+ 原生走 MediaStore，不需要任何权限。
 */
async function ensureLegacyWritePermission(): Promise<void> {
  if (Platform.OS !== 'android' || Number(Platform.Version) >= 29) {
    return;
  }
  const permission = PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE;
  if (await PermissionsAndroid.check(permission)) {
    return;
  }
  const granted = await PermissionsAndroid.request(permission, {
    title: '保存歌词',
    message: 'YWZPlayer 需要写入存储权限，才能把歌词保存到 Download/YWZPlayer/lyrics。',
    buttonPositive: '允许',
    buttonNegative: '取消',
  });
  if (granted !== PermissionsAndroid.RESULTS.GRANTED) {
    throw new Error('没有存储写入权限，无法保存到 Download/YWZPlayer/lyrics');
  }
}

/** 与歌曲同目录同名的歌词路径（旧版回退路径，仅用于读取历史文件，不再用于保存） */
export function siblingLyricsPath(
  song: Song,
  extension: '.ywzlrc' | '.lrc',
): string {
  const dot = song.path.lastIndexOf('.');
  const base = dot > 0 ? song.path.slice(0, dot) : song.path;
  return `${base}${extension}`;
}

/** 按优先级找已有歌词：歌词目录 -> 扫描缓存 -> 歌曲目录 */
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

/** 保存 `.ywzlrc`：写公共歌词目录（无需「所有文件访问」）；失败直接把错误抛给页面提示 */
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
  const path = await lyricsPathForSong(song, '.ywzlrc');
  await ensureLegacyWritePermission();
  const saved = await writeLyricsTextFile(path, content);
  return saved || path;
}

/** 导出标准 `.lrc`（给别的播放器用）：同样写公共歌词目录；失败把错误抛给页面提示 */
export async function exportLyricsLrc(
  song: Song,
  document: YwzLyricsDocument,
): Promise<string> {
  const content = ywzDocumentToLrc(document);
  const path = await lyricsPathForSong(song, '.lrc');
  await ensureLegacyWritePermission();
  const saved = await writeLyricsTextFile(path, content);
  return saved || path;
}
