import AsyncStorage from '@react-native-async-storage/async-storage';

import type {
  AsrEngine,
  AsrLanguageId,
  AsrModelId,
  Playlist,
  SavedPlayback,
  Settings,
  Song,
  ThemeName,
} from '../types';
import type {LibraryDir} from '../utils/libraryFilter';
import {diag} from './diag';
import {loadSongsFromDb, saveSongsToDb} from './songDb';
import {readPlaybackMirror, writePlaybackMirror} from './playbackMirror';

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

/** 曲库落盘结构版本：2 = 分片 + {v, data} 信封；1 = 老版本单键裸数组 */
export const SCHEMA_VERSION = 2;

/** 每个分片最多多少首歌。300 首约 150–300KB JSON，远低于 AsyncStorage 单值上限 */
export const SHARD_SIZE = 300;

/**
 * 曲库分片键。老版本单键（STORAGE_KEYS.songs / rawSongs）保留，仅用于读取迁移，
 * 迁移成功后会被删除，避免同一份曲库占两份存储。
 */
export const SHARDED_KEYS = {
  songsIndex: 'ywzplayer:songs:index:v2',
  songsShard: 'ywzplayer:songs:shard:v2:',
  rawSongsIndex: 'ywzplayer:songs:raw:index:v2',
  rawSongsShard: 'ywzplayer:songs:raw:shard:v2:',
} as const;

export const DEFAULT_SETTINGS: Settings = {
  resumeLastPlayback: true,
  quickLyricsJump: true,
  lyricOffsetMs: 0,
  orientation: 'auto',
  sort: 'title',
  autoPauseOnSleep: true,
  theme: 'graphite',
  excludeRecordings: true,
  excludedDirs: [],
  includedDirs: [],
  desktopLyrics: false,
  asrModel: 'small',
  asrLanguage: 'zh',
  asrEngine: 'whisper',
};

const THEME_VALUES: readonly ThemeName[] = ['graphite', 'ink', 'aurora', 'paper'];

/** 语音识别模型 / 语言 / 引擎白名单（老配置或脏数据一律回落到默认值） */
export const ASR_MODEL_VALUES: readonly AsrModelId[] = ['small', 'medium'];
export const ASR_LANGUAGE_VALUES: readonly AsrLanguageId[] = [
  'auto',
  'zh',
  'yue',
  'en',
  'ja',
];
export const ASR_ENGINE_VALUES: readonly AsrEngine[] = ['whisper', 'sensevoice'];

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
    input.sort === 'artist' || input.sort === 'album' || input.sort === 'added'
      ? input.sort
      : 'title';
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
    quickLyricsJump:
      typeof input.quickLyricsJump === 'boolean'
        ? input.quickLyricsJump
        : DEFAULT_SETTINGS.quickLyricsJump,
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
    desktopLyrics:
      typeof input.desktopLyrics === 'boolean'
        ? input.desktopLyrics
        : DEFAULT_SETTINGS.desktopLyrics,
    asrModel: ASR_MODEL_VALUES.includes(input.asrModel as AsrModelId)
      ? (input.asrModel as AsrModelId)
      : DEFAULT_SETTINGS.asrModel,
    asrLanguage: ASR_LANGUAGE_VALUES.includes(input.asrLanguage as AsrLanguageId)
      ? (input.asrLanguage as AsrLanguageId)
      : DEFAULT_SETTINGS.asrLanguage,
    asrEngine: ASR_ENGINE_VALUES.includes(input.asrEngine as AsrEngine)
      ? (input.asrEngine as AsrEngine)
      : DEFAULT_SETTINGS.asrEngine,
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

/** 统计这次「添加到歌单」实际新增/被跳过的歌曲数（去重、已存在、非法 id 都算跳过） */
export function countPlaylistAdditions(
  playlist: Playlist,
  songIds: ReadonlyArray<string>,
): {added: number; skipped: number} {
  const incoming = normalizeSongIds(songIds);
  const owned = new Set(playlist.songIds);
  const added = incoming.filter(id => !owned.has(id)).length;
  return {added, skipped: Math.max(songIds.length, 0) - added};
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
  if (sort === 'artist' || sort === 'album') {
    return songs
      .map(song => ({
        song,
        artist: song.artist,
        album: song.album,
        track: song.track,
        title: song.title,
      }))
      .sort((a, b) => {
        const first =
          sort === 'album'
            ? compareText(collator, a.album, b.album) ||
              compareText(collator, a.artist, b.artist)
            : compareText(collator, a.artist, b.artist) ||
              compareText(collator, a.album, b.album);
        return (
          first ||
          a.track - b.track ||
          compareText(collator, a.title, b.title)
        );
      })
      .map(item => item.song);
  }
  return songs
    .map(song => ({song, title: song.title}))
    .sort((a, b) => compareText(collator, a.title, b.title))
    .map(item => item.song);
}

export interface SaveResult {
  ok: boolean;
  /** 失败原因；直接展示给用户，所以保留原始错误文本 */
  error?: string;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) {
      return fallback;
    }
    return JSON.parse(raw) as T;
  } catch (error) {
    // 读失败不再完全静默：留日志才能定位「曲库突然空了」这类问题
    console.warn(`[YWZPlayer] 读取 ${key} 失败，按空数据处理`, error);
    return fallback;
  }
}

/** 写单个 key；返回成功与否，让调用方能把失败暴露到界面上 */
async function writeJson(key: string, value: unknown): Promise<SaveResult> {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
    return {ok: true};
  } catch (error) {
    const message = errorMessage(error);
    console.warn(`[YWZPlayer] 写入 ${key} 失败：${message}`);
    return {ok: false, error: message};
  }
}

/** 按固定大小切片（纯函数，便于单测） */
export function chunkItems<T>(
  items: ReadonlyArray<T>,
  size: number = SHARD_SIZE,
): T[][] {
  if (!Number.isFinite(size) || size <= 0) {
    throw new Error(`chunkItems 的 size 必须为正数，收到 ${String(size)}`);
  }
  const chunks: T[][] = [];
  for (let start = 0; start < items.length; start += size) {
    chunks.push(items.slice(start, start + size));
  }
  return chunks;
}

/** 分片键：prefix + 4 位序号（songs:shard:v2:0000） */
export function buildShardKeys(prefix: string, count: number): string[] {
  const keys: string[] = [];
  const safeCount = Math.max(0, Math.floor(count));
  for (let index = 0; index < safeCount; index += 1) {
    keys.push(`${prefix}${String(index).padStart(4, '0')}`);
  }
  return keys;
}

interface ShardedIndex {
  v: number;
  count: number;
  updatedAt: number;
}

/** 兼容两种落盘形态：新版 {v, data} 信封，或老版本的裸数组 */
function unwrapShard<T>(raw: unknown): T[] | null {
  if (Array.isArray(raw)) {
    return raw as T[];
  }
  if (raw && typeof raw === 'object' && Array.isArray((raw as {data?: unknown}).data)) {
    return (raw as {data: T[]}).data;
  }
  return null;
}

async function readSharded<T>(
  indexKey: string,
  prefix: string,
): Promise<T[] | null> {
  const index = await readJson<ShardedIndex | null>(indexKey, null);
  if (!index || typeof index.count !== 'number') {
    return null;
  }
  const count = Math.max(0, Math.floor(index.count));
  if (count === 0) {
    return [];
  }
  const parts = await Promise.all(
    buildShardKeys(prefix, count).map(key => readJson<unknown>(key, null)),
  );
  const merged: T[] = [];
  let missing = 0;
  for (const part of parts) {
    const data = unwrapShard<T>(part);
    if (data) {
      merged.push(...data);
    } else {
      missing += 1;
    }
  }
  if (missing > 0) {
    // 个别分片读失败时尽量恢复其余数据，而不是整库丢弃
    console.warn(`[YWZPlayer] 曲库分片缺失 ${missing}/${count}，已按可读部分恢复`);
  }
  return merged;
}

/**
 * 分片写入。顺序是「先写分片、最后写索引」：
 * 写分片中途失败时索引仍指向旧分片，用户不会读到半新半旧的曲库。
 */
async function writeSharded<T>(
  indexKey: string,
  prefix: string,
  items: ReadonlyArray<T>,
): Promise<SaveResult> {
  const chunks = chunkItems(items);
  const previous = await readJson<ShardedIndex | null>(indexKey, null);
  const previousCount =
    previous && typeof previous.count === 'number'
      ? Math.max(0, Math.floor(previous.count))
      : 0;
  try {
    if (chunks.length === 0) {
      await AsyncStorage.setItem(
        buildShardKeys(prefix, 1)[0],
        JSON.stringify({v: SCHEMA_VERSION, data: []}),
      );
    } else {
      const keys = buildShardKeys(prefix, chunks.length);
      for (let index = 0; index < chunks.length; index += 1) {
        await AsyncStorage.setItem(
          keys[index],
          JSON.stringify({v: SCHEMA_VERSION, data: chunks[index]}),
        );
      }
    }
    const nextIndex: ShardedIndex = {
      v: SCHEMA_VERSION,
      count: chunks.length,
      updatedAt: Date.now(),
    };
    await AsyncStorage.setItem(indexKey, JSON.stringify(nextIndex));
  } catch (error) {
    const message = errorMessage(error);
    console.warn(`[YWZPlayer] 写入曲库分片失败（${indexKey}）：${message}`);
    return {ok: false, error: message};
  }
  if (previousCount > chunks.length) {
    // 曲库变小：清掉多余分片，避免删掉的歌长期占空间（清理失败不影响读取正确性）
    const stale = buildShardKeys(prefix, previousCount).slice(chunks.length);
    void Promise.all(
      stale.map(key => AsyncStorage.removeItem(key).catch(() => undefined)),
    );
  }
  return {ok: true};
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

/**
 * 读取曲库：优先 SQLite；其次分片（读到后顺手迁移进 SQLite）；
 * 最后读老版本单键，并顺带迁移成分片。
 */
export async function loadSongs(): Promise<Song[]> {
  const fromDb = await loadSongsFromDb();
  if (fromDb) {
    return fromDb;
  }
  const sharded = await readSharded<Song>(
    SHARDED_KEYS.songsIndex,
    SHARDED_KEYS.songsShard,
  );
  if (sharded) {
    if (sharded.length > 0) {
      // 旧分片存储：迁移进 SQLite，之后直接读库（失败也无妨，下次再试）
      void saveSongsToDb(sharded);
    }
    return sharded;
  }
  const legacy = await readJson<Song[]>(STORAGE_KEYS.songs, []);
  if (!Array.isArray(legacy) || legacy.length === 0) {
    return [];
  }
  const migrated = await saveSongs(legacy);
  if (migrated.ok) {
    // 迁移成功才删老键，失败下次启动会重试
    await AsyncStorage.removeItem(STORAGE_KEYS.songs).catch(() => undefined);
  }
  return legacy;
}

/** 保存曲库：优先写 SQLite；失败或不可用时回退 AsyncStorage 分片。 */
export async function saveSongs(
  songs: ReadonlyArray<Song>,
): Promise<SaveResult> {
  if (await saveSongsToDb(songs)) {
    return {ok: true};
  }
  return writeSharded(SHARDED_KEYS.songsIndex, SHARDED_KEYS.songsShard, songs);
}

export async function loadLibrary(): Promise<PersistedLibrary> {
  const [songs, playlists, favorites, settings, lastScan, dirs] = await Promise.all([
    loadSongs(),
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

/** 上次扫描的完整结果（未按文件夹/录音过滤），供「文件夹管理」随时重算收录范围 */
export async function loadRawSongs(): Promise<Song[]> {
  const sharded = await readSharded<Song>(
    SHARDED_KEYS.rawSongsIndex,
    SHARDED_KEYS.rawSongsShard,
  );
  if (sharded) {
    return sharded;
  }
  const legacy = await readJson<Song[]>(STORAGE_KEYS.rawSongs, []);
  if (!Array.isArray(legacy) || legacy.length === 0) {
    return [];
  }
  const migrated = await saveRawSongs(legacy);
  if (migrated.ok) {
    await AsyncStorage.removeItem(STORAGE_KEYS.rawSongs).catch(() => undefined);
  }
  return legacy;
}

export function saveRawSongs(songs: ReadonlyArray<Song>): Promise<SaveResult> {
  return writeSharded(
    SHARDED_KEYS.rawSongsIndex,
    SHARDED_KEYS.rawSongsShard,
    songs,
  );
}
export async function savePlaylists(playlists: Playlist[]): Promise<SaveResult> {
  return writeJson(STORAGE_KEYS.playlists, playlists);
}
export async function saveFavorites(ids: string[]): Promise<SaveResult> {
  return writeJson(STORAGE_KEYS.favorites, ids);
}
export async function saveSettings(settings: Settings): Promise<SaveResult> {
  return writeJson(STORAGE_KEYS.settings, settings);
}
export async function saveLastScan(ts: number): Promise<SaveResult> {
  return writeJson(STORAGE_KEYS.lastScan, ts);
}
export async function saveDirs(dirs: LibraryDir[]): Promise<SaveResult> {
  return writeJson(STORAGE_KEYS.dirs, dirs);
}

function normalizePlayback(raw: SavedPlayback | null): SavedPlayback | null {
  if (!raw || !Array.isArray(raw.songIds) || raw.songIds.length === 0) {
    return null;
  }
  return {
    songIds: normalizeSongIds(raw.songIds),
    index: Number.isFinite(raw.index) ? Math.max(0, raw.index) : 0,
    songId: typeof raw.songId === 'string' && raw.songId.length > 0 ? raw.songId : undefined,
    positionMs: Number.isFinite(raw.positionMs) ? Math.max(0, raw.positionMs) : 0,
    shuffle: !!raw.shuffle,
    repeat: raw.repeat === 'all' || raw.repeat === 'one' ? raw.repeat : 'off',
    playing: raw.playing === true,
    contextLabel: typeof raw.contextLabel === 'string' ? raw.contextLabel : '',
    updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
  };
}

export async function loadPlayback(): Promise<SavedPlayback | null> {
  diag('store', 'load start');
  const [raw, mirrored] = await Promise.all([
    readJson<SavedPlayback | null>(STORAGE_KEYS.playback, null),
    readPlaybackMirror<SavedPlayback>(),
  ]);
  const fromDisk = normalizePlayback(raw);
  const fromMirror = normalizePlayback(mirrored);
  diag(
    'store',
    `load disk=${fromDisk ? fromDisk.songIds.length : 0} mirror=${fromMirror ? fromMirror.songIds.length : 0}`,
  );
  // 镜像比磁盘新，说明上次退出时 AsyncStorage 没写完：以镜像为准，并补写一次磁盘
  if (fromMirror && (!fromDisk || fromMirror.updatedAt > fromDisk.updatedAt)) {
    void writeJson(STORAGE_KEYS.playback, fromMirror);
    return fromMirror;
  }
  return fromDisk;
}

export const savePlayback = (state: SavedPlayback) => {
  diag(
    'store',
    `save ids=${state.songIds.length} idx=${state.index} songId=${state.songId ?? '-'} pos=${Math.round(state.positionMs)} playing=${state.playing}`,
  );
  // 先同步写原生镜像（进程被杀也留得住），再走异步 AsyncStorage
  writePlaybackMirror(state);
  return writeJson(STORAGE_KEYS.playback, state);
};
