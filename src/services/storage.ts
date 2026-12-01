import AsyncStorage from '@react-native-async-storage/async-storage';

import type {
  Playlist,
  SavedPlayback,
  Settings,
  Song,
  ThemeName,
} from '../types';
import type {LibraryDir} from '../utils/libraryFilter';

export const STORAGE_KEYS = {
  songs: 'ywzplayer:songs:v1',
  playlists: 'ywzplayer:playlists:v1',
  favorites: 'ywzplayer:favorites:v1',
  settings: 'ywzplayer:settings:v1',
  playback: 'ywzplayer:playback:v1',
  lastScan: 'ywzplayer:lastScan:v1',
  dirs: 'ywzplayer:dirs:v1',
  rawSongs: 'ywzplayer:rawsongs:v1',
} as const;

export const DEFAULT_SETTINGS: Settings = {
  resumeLastPlayback: true,
  lyricOffsetMs: 0,
  orientation: 'auto',
  sort: 'title',
  autoPauseOnSleep: true,
  theme: 'graphite',
  excludeRecordings: true,
  excludedDirs: [],
  includedDirs: [],
};

const THEME_VALUES: readonly ThemeName[] = ['graphite', 'ink', 'aurora', 'paper'];

/** 合法的歌曲 ID 数组（去重、去空） */
export function normalizeSongIds(input: unknown): string[] {
  if (!Array.isArray(input)) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of input) {
    if (typeof item === 'string' && item.length > 0 && !seen.has(item)) {
      seen.add(item);
      result.push(item);
    }
  }
  return result;
}

export function sanitizePlaylists(input: unknown): Playlist[] {
  if (!Array.isArray(input)) {
    return [];
  }
  return input
    .filter((raw): raw is Record<string, unknown> => !!raw && typeof raw === 'object')
    .map((raw, index) => ({
      id: typeof raw.id === 'string' && raw.id ? raw.id : `pl-${index}`,
      name:
        typeof raw.name === 'string' && raw.name.trim()
          ? raw.name.trim()
          : `歌单 ${index + 1}`,
      songIds: normalizeSongIds(raw.songIds),
      createdAt: typeof raw.createdAt === 'number' ? raw.createdAt : Date.now(),
      updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
    }));
}

export function sanitizeSettings(raw: unknown): Settings {
  if (!raw || typeof raw !== 'object') {
    return {...DEFAULT_SETTINGS};
  }
  const input = raw as Record<string, unknown>;
  const orientation =
    input.orientation === 'portrait' || input.orientation === 'landscape'
      ? input.orientation
      : 'auto';
  const sort =
    input.sort === 'artist' || input.sort === 'added' ? input.sort : 'title';
  const offset =
    typeof input.lyricOffsetMs === 'number' && Number.isFinite(input.lyricOffsetMs)
      ? Math.round(input.lyricOffsetMs)
      : 0;
  const theme: ThemeName = THEME_VALUES.includes(input.theme as ThemeName)
    ? (input.theme as ThemeName)
    : DEFAULT_SETTINGS.theme;
  return {
    resumeLastPlayback:
      typeof input.resumeLastPlayback === 'boolean'
        ? input.resumeLastPlayback
        : DEFAULT_SETTINGS.resumeLastPlayback,
    lyricOffsetMs: Math.min(3000, Math.max(-3000, offset)),
    orientation,
    sort,
    autoPauseOnSleep:
      typeof input.autoPauseOnSleep === 'boolean'
        ? input.autoPauseOnSleep
        : DEFAULT_SETTINGS.autoPauseOnSleep,
    theme,
    excludeRecordings:
      typeof input.excludeRecordings === 'boolean'
        ? input.excludeRecordings
        : DEFAULT_SETTINGS.excludeRecordings,
    excludedDirs: normalizeDirs(input.excludedDirs),
    includedDirs: normalizeDirs(input.includedDirs),
  };
}

/** 目录路径数组：去空、去重、最多 200 条 */
export function normalizeDirs(input: unknown): string[] {
  if (!Array.isArray(input)) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of input) {
    if (typeof item !== 'string') {
      continue;
    }
    const trimmed = item.trim().replace(/\/+$/, '');
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    result.push(trimmed);
    if (result.length >= 200) {
      break;
    }
  }
  return result;
}

export function createPlaylistRecord(
  name: string,
  existing: ReadonlyArray<Playlist> = [],
  now: number = Date.now(),
): Playlist {
  const trimmed = name.trim() || '新建歌单';
  let finalName = trimmed;
  let n = 2;
  while (existing.some(p => p.name === finalName)) {
    finalName = `${trimmed} (${n})`;
    n += 1;
  }
  return {
    id: `pl-${now.toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
    name: finalName,
    songIds: [],
    createdAt: now,
    updatedAt: now,
  };
}

export function addSongsToPlaylistRecord(
  playlist: Playlist,
  songIds: ReadonlyArray<string>,
  now: number = Date.now(),
): Playlist {
  const merged = normalizeSongIds([...playlist.songIds, ...songIds]);
  if (merged.length === playlist.songIds.length) {
    return playlist;
  }
  return {...playlist, songIds: merged, updatedAt: now};
}

export function removeSongFromPlaylistRecord(
  playlist: Playlist,
  songId: string,
  now: number = Date.now(),
): Playlist {
  if (!playlist.songIds.includes(songId)) {
    return playlist;
  }
  return {
    ...playlist,
    songIds: playlist.songIds.filter(id => id !== songId),
    updatedAt: now,
  };
}

export function renamePlaylistRecord(
  playlist: Playlist,
  name: string,
  now: number = Date.now(),
): Playlist {
  const trimmed = name.trim();
  if (!trimmed) {
    return playlist;
  }
  return {...playlist, name: trimmed, updatedAt: now};
}

/**
 * 排序用中文 Collator：复用同一个实例，比每次调 string.localeCompare 快一个量级。
 * Hermes 在部分机型上不带完整 Intl，构造失败时回退到 localeCompare。
 */
let sortCollator: Intl.Collator | null | undefined;

function getSortCollator(): Intl.Collator | null {
  if (sortCollator === undefined) {
    try {
      sortCollator = new Intl.Collator('zh-Hans-CN', {
        usage: 'sort',
        sensitivity: 'variant',
      });
    } catch {
      sortCollator = null;
    }
  }
  return sortCollator;
}

function compareText(collator: Intl.Collator | null, a: string, b: string): number {
  if (collator) {
    return collator.compare(a, b);
  }
  return a.localeCompare(b, 'zh-Hans-CN');
}

/**
 * 曲库排序。先把参与比较的字段取出来（decorate-sort-undecorate），
 * 避免排序过程中反复读对象属性 + 反复创建临时字符串。
 */
export function sortSongs(songs: ReadonlyArray<Song>, sort: Settings['sort']): Song[] {
  if (sort === 'added') {
    return [...songs].sort((a, b) => b.addedAt - a.addedAt);
  }
  const collator = getSortCollator();
  if (sort === 'artist') {
    return songs
      .map(song => ({
        song,
        artist: song.artist,
        album: song.album,
        track: song.track,
        title: song.title,
      }))
      .sort(
        (a, b) =>
          compareText(collator, a.artist, b.artist) ||
          compareText(collator, a.album, b.album) ||
          a.track - b.track ||
          compareText(collator, a.title, b.title),
      )
      .map(item => item.song);
  }
  return songs
    .map(song => ({song, title: song.title}))
    .sort((a, b) => compareText(collator, a.title, b.title))
    .map(item => item.song);
}

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) {
      return fallback;
    }
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeJson(key: string, value: unknown): Promise<void> {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    console.warn(`[YWZPlayer] 写入 ${key} 失败`, error);
  }
}

export interface PersistedLibrary {
  songs: Song[];
  playlists: Playlist[];
  favorites: string[];
  settings: Settings;
  lastScan: number | null;
  dirs: LibraryDir[];
}

export function sanitizeDirs(input: unknown): LibraryDir[] {
  if (!Array.isArray(input)) {
    return [];
  }
  const result: LibraryDir[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') {
      continue;
    }
    const item = raw as Record<string, unknown>;
    const path = typeof item.path === 'string' ? item.path.trim() : '';
    if (!path || seen.has(path)) {
      continue;
    }
    seen.add(path);
    result.push({
      path,
      name:
        typeof item.name === 'string' && item.name
          ? item.name
          : path.slice(path.lastIndexOf('/') + 1),
      count:
        typeof item.count === 'number' && Number.isFinite(item.count)
          ? Math.max(0, Math.round(item.count))
          : 0,
      suspectedRecording: item.suspectedRecording === true,
      enabled: item.enabled !== false,
    });
    if (result.length >= 400) {
      break;
    }
  }
  return result;
}

export async function loadLibrary(): Promise<PersistedLibrary> {
  const [songs, playlists, favorites, settings, lastScan, dirs] = await Promise.all([
    readJson<Song[]>(STORAGE_KEYS.songs, []),
    readJson<Playlist[]>(STORAGE_KEYS.playlists, []),
    readJson<string[]>(STORAGE_KEYS.favorites, []),
    readJson<Settings>(STORAGE_KEYS.settings, DEFAULT_SETTINGS),
    readJson<number | null>(STORAGE_KEYS.lastScan, null),
    readJson<LibraryDir[]>(STORAGE_KEYS.dirs, []),
  ]);
  return {
    songs: Array.isArray(songs) ? songs : [],
    playlists: sanitizePlaylists(playlists),
    favorites: normalizeSongIds(favorites),
    settings: sanitizeSettings(settings),
    lastScan: typeof lastScan === 'number' ? lastScan : null,
    dirs: sanitizeDirs(dirs),
  };
}

export const saveSongs = (songs: Song[]) => writeJson(STORAGE_KEYS.songs, songs);

/** 上次扫描的完整结果（未按文件夹/录音过滤），供「文件夹管理」随时重算收录范围 */
export async function loadRawSongs(): Promise<Song[]> {
  const songs = await readJson<Song[]>(STORAGE_KEYS.rawSongs, []);
  return Array.isArray(songs) ? songs : [];
}

export const saveRawSongs = (songs: Song[]) =>
  writeJson(STORAGE_KEYS.rawSongs, songs);
export const savePlaylists = (playlists: Playlist[]) =>
  writeJson(STORAGE_KEYS.playlists, playlists);
export const saveFavorites = (ids: string[]) =>
  writeJson(STORAGE_KEYS.favorites, ids);
export const saveSettings = (settings: Settings) =>
  writeJson(STORAGE_KEYS.settings, settings);
export const saveLastScan = (ts: number) => writeJson(STORAGE_KEYS.lastScan, ts);
export const saveDirs = (dirs: LibraryDir[]) => writeJson(STORAGE_KEYS.dirs, dirs);

export async function loadPlayback(): Promise<SavedPlayback | null> {
  const raw = await readJson<SavedPlayback | null>(STORAGE_KEYS.playback, null);
  if (!raw || !Array.isArray(raw.songIds) || raw.songIds.length === 0) {
    return null;
  }
  return {
    songIds: normalizeSongIds(raw.songIds),
    index: Number.isFinite(raw.index) ? Math.max(0, raw.index) : 0,
    positionMs: Number.isFinite(raw.positionMs) ? Math.max(0, raw.positionMs) : 0,
    shuffle: !!raw.shuffle,
    repeat: raw.repeat === 'all' || raw.repeat === 'one' ? raw.repeat : 'off',
    playing: raw.playing === true,
    contextLabel: typeof raw.contextLabel === 'string' ? raw.contextLabel : '',
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
  };
}

export const savePlayback = (state: SavedPlayback) =>
  writeJson(STORAGE_KEYS.playback, state);
