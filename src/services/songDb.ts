/**
 * 曲库 SQLite 持久化（op-sqlite）。
 *
 * 为什么迁到 SQLite：几千首歌的 JSON 有几 MB，AsyncStorage 每次保存都要整库
 * `JSON.stringify` 再分片写，主线程压力大；SQLite 用事务批量写、读的时候只
 * 取需要的行，不再整库往返。
 *
 * 本模块是「尽力而为」的实现：原生模块不可用（Jest、未重新编译的宿主）时
 * 返回 null / false，调用方自动回退 AsyncStorage 分片实现，功能不受影响。
 */
import type {Song} from '../types';

interface SqlQueryResult {
  rows: Array<Record<string, unknown>>;
}

interface SongSqliteDb {
  execute(query: string, params?: unknown[]): Promise<SqlQueryResult>;
  executeBatch(commands: Array<[string, unknown[]]>): Promise<unknown>;
}

const DB_NAME = 'ywzplayer.sqlite';

const CREATE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS songs (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  artist TEXT NOT NULL,
  album TEXT NOT NULL,
  album_id TEXT NOT NULL,
  album_art_uri TEXT,
  duration_ms INTEGER NOT NULL,
  path TEXT NOT NULL,
  uri TEXT NOT NULL,
  size INTEGER NOT NULL,
  mime_type TEXT NOT NULL,
  ext TEXT NOT NULL,
  added_at INTEGER NOT NULL,
  track INTEGER NOT NULL,
  year INTEGER NOT NULL,
  has_lyrics INTEGER NOT NULL,
  lrc_path TEXT,
  sort_index INTEGER NOT NULL
)`;

const INSERT_SQL = `INSERT OR REPLACE INTO songs (
  id, title, artist, album, album_id, album_art_uri, duration_ms, path, uri,
  size, mime_type, ext, added_at, track, year, has_lyrics, lrc_path, sort_index
) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

let dbPromise: Promise<SongSqliteDb | null> | null = null;

async function openDb(): Promise<SongSqliteDb | null> {
  try {
    // 延迟 require：Jest / 无原生模块的环境里直接回退，不影响其余存储逻辑
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const sqlite = require('@op-engineering/op-sqlite') as {
      open(params: {name: string}): SongSqliteDb;
    };
    const db = sqlite.open({name: DB_NAME});
    await db.execute('PRAGMA journal_mode = WAL');
    await db.execute(CREATE_TABLE_SQL);
    return db;
  } catch (error) {
    console.warn('[YWZPlayer] SQLite 不可用，曲库回退 AsyncStorage：', error);
    return null;
  }
}

async function getDb(): Promise<SongSqliteDb | null> {
  if (!dbPromise) {
    dbPromise = openDb();
  }
  return dbPromise;
}

function toNumber(value: unknown): number {
  return typeof value === 'number' ? value : Number(value) || 0;
}

function rowToSong(row: Record<string, unknown>): Song {
  return {
    id: String(row.id ?? ''),
    title: String(row.title ?? ''),
    artist: String(row.artist ?? ''),
    album: String(row.album ?? ''),
    albumId: String(row.album_id ?? ''),
    albumArtUri:
      typeof row.album_art_uri === 'string' ? row.album_art_uri : undefined,
    durationMs: toNumber(row.duration_ms),
    path: String(row.path ?? ''),
    uri: String(row.uri ?? ''),
    size: toNumber(row.size),
    mimeType: String(row.mime_type ?? ''),
    ext: String(row.ext ?? ''),
    addedAt: toNumber(row.added_at),
    track: toNumber(row.track),
    year: toNumber(row.year),
    hasLyrics: toNumber(row.has_lyrics) === 1,
    lrcPath: typeof row.lrc_path === 'string' ? row.lrc_path : undefined,
  };
}

/** 从 SQLite 读整个曲库；模块不可用或表为空时返回 null（调用方回退）。 */
export async function loadSongsFromDb(): Promise<Song[] | null> {
  const db = await getDb();
  if (!db) {
    return null;
  }
  try {
    const result = await db.execute(
      'SELECT * FROM songs ORDER BY sort_index ASC',
    );
    if (!result.rows || result.rows.length === 0) {
      return null;
    }
    return result.rows.map(rowToSong);
  } catch (error) {
    console.warn('[YWZPlayer] 读取 SQLite 曲库失败：', error);
    return null;
  }
}

/** 用给定曲库整体替换 SQLite 里的曲库；写入失败返回 false（调用方回退）。 */
export async function saveSongsToDb(
  songs: ReadonlyArray<Song>,
): Promise<boolean> {
  const db = await getDb();
  if (!db) {
    return false;
  }
  try {
    const commands: Array<[string, unknown[]]> = [['DELETE FROM songs', []]];
    songs.forEach((song, index) => {
      commands.push([
        INSERT_SQL,
        [
          song.id,
          song.title,
          song.artist,
          song.album,
          song.albumId,
          song.albumArtUri ?? null,
          song.durationMs,
          song.path,
          song.uri,
          song.size,
          song.mimeType,
          song.ext,
          song.addedAt,
          song.track,
          song.year,
          song.hasLyrics ? 1 : 0,
          song.lrcPath ?? null,
          index,
        ],
      ]);
    });
    await db.executeBatch(commands);
    return true;
  } catch (error) {
    console.warn('[YWZPlayer] 写入 SQLite 曲库失败：', error);
    return false;
  }
}

/** 仅供测试：重置连接缓存，让下次调用重新尝试打开数据库。 */
export function __resetSongDbForTests(): void {
  dbPromise = null;
}
