const mockDb = {
  execute: jest.fn(),
  executeBatch: jest.fn(),
};

const mockOpen = jest.fn((_params: {name: string}) => mockDb);

jest.mock('@op-engineering/op-sqlite', () => ({
  open: (params: {name: string}) => mockOpen(params),
}));

import {
  __resetSongDbForTests,
  loadSongsFromDb,
  saveSongsToDb,
} from '../src/services/songDb';
import type {Song} from '../src/types';

const makeSong = (id: string): Song => ({
  id,
  title: `歌曲 ${id}`,
  artist: '歌手',
  album: '专辑',
  albumId: 'album-1',
  durationMs: 180000,
  path: `/music/${id}.mp3`,
  uri: `content://media/external/audio/media/${id}`,
  size: 1024,
  mimeType: 'audio/mpeg',
  ext: 'mp3',
  addedAt: 1,
  track: 1,
  year: 2024,
  hasLyrics: true,
});

const makeRow = (overrides: Record<string, unknown> = {}) => ({
  id: 'song-1',
  title: '标题',
  artist: '歌手',
  album: '专辑',
  album_id: 'album-1',
  album_art_uri: 'content://media/external/audio/albumart/1',
  duration_ms: '1234',
  path: '/music/song-1.mp3',
  uri: 'content://media/external/audio/media/song-1',
  size: '2048',
  mime_type: 'audio/mpeg',
  ext: 'mp3',
  added_at: 99,
  track: 3,
  year: 2020,
  has_lyrics: 1,
  lrc_path: '/music/song-1.lrc',
  ...overrides,
});

describe('songDb SQLite 曲库', () => {
  let warnSpy: jest.SpyInstance;

  beforeEach(() => {
    __resetSongDbForTests();
    jest.clearAllMocks();
    warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockOpen.mockImplementation(() => mockDb);
    mockDb.execute.mockResolvedValue({rows: []});
    mockDb.executeBatch.mockResolvedValue(undefined);
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  it('打开数据库后读取并映射整库', async () => {
    mockDb.execute.mockResolvedValue({rows: [makeRow()]});

    const songs = await loadSongsFromDb();

    expect(mockOpen).toHaveBeenCalledWith({name: 'ywzplayer.sqlite'});
    expect(mockDb.execute).toHaveBeenCalledWith('PRAGMA journal_mode = WAL');
    expect(mockDb.execute).toHaveBeenCalledWith(
      expect.stringContaining('CREATE TABLE IF NOT EXISTS songs'),
    );
    expect(mockDb.execute).toHaveBeenCalledWith(
      'SELECT * FROM songs ORDER BY sort_index ASC',
    );
    expect(songs).toEqual([
      {
        id: 'song-1',
        title: '标题',
        artist: '歌手',
        album: '专辑',
        albumId: 'album-1',
        albumArtUri: 'content://media/external/audio/albumart/1',
        durationMs: 1234,
        path: '/music/song-1.mp3',
        uri: 'content://media/external/audio/media/song-1',
        size: 2048,
        mimeType: 'audio/mpeg',
        ext: 'mp3',
        addedAt: 99,
        track: 3,
        year: 2020,
        hasLyrics: true,
        lrcPath: '/music/song-1.lrc',
      },
    ]);
  });

  it('缺列的行按空值 / 0 回落', async () => {
    mockDb.execute.mockResolvedValue({
      rows: [{id: 'r', has_lyrics: 'abc', duration_ms: 'abc'}],
    });

    const songs = await loadSongsFromDb();

    expect(songs).not.toBeNull();
    expect(songs?.[0]).toMatchObject({
      id: 'r',
      albumArtUri: undefined,
      lrcPath: undefined,
      durationMs: 0,
      size: 0,
      hasLyrics: false,
    });
  });

  it('空表返回 null，交给调用方回退 AsyncStorage', async () => {
    await expect(loadSongsFromDb()).resolves.toBeNull();
  });

  it('SELECT 失败返回 null 并打日志', async () => {
    mockDb.execute
      .mockResolvedValueOnce({rows: []})
      .mockResolvedValueOnce({rows: []})
      .mockRejectedValueOnce(new Error('select failed'));

    await expect(loadSongsFromDb()).resolves.toBeNull();
    expect(warnSpy).toHaveBeenCalledWith(
      '[YWZPlayer] 读取 SQLite 曲库失败：',
      expect.any(Error),
    );
  });

  it('整体写入：DELETE + 按序 INSERT，hasLyrics 转 0/1', async () => {
    await expect(saveSongsToDb([makeSong('s1'), makeSong('s2')])).resolves.toBe(
      true,
    );

    const [commands] = mockDb.executeBatch.mock.calls[0] as [
      Array<[string, unknown[]]>,
    ];
    expect(commands[0]).toEqual(['DELETE FROM songs', []]);
    expect(commands[1][0]).toContain('INSERT OR REPLACE INTO songs');
    expect(commands[1][1]).toEqual([
      's1',
      '歌曲 s1',
      '歌手',
      '专辑',
      'album-1',
      null,
      180000,
      '/music/s1.mp3',
      'content://media/external/audio/media/s1',
      1024,
      'audio/mpeg',
      'mp3',
      1,
      1,
      2024,
      1,
      null,
      0,
    ]);
    expect(commands[2][1][17]).toBe(1);
  });

  it('executeBatch 失败返回 false 并打日志', async () => {
    mockDb.executeBatch.mockRejectedValueOnce(new Error('disk full'));

    await expect(saveSongsToDb([makeSong('s1')])).resolves.toBe(false);
    expect(warnSpy).toHaveBeenCalledWith(
      '[YWZPlayer] 写入 SQLite 曲库失败：',
      expect.any(Error),
    );
  });

  it('原生模块无法打开时整体回退：读 null、写 false、只尝试打开一次', async () => {
    mockOpen.mockImplementation(() => {
      throw new Error('no native module');
    });

    await expect(loadSongsFromDb()).resolves.toBeNull();
    await expect(loadSongsFromDb()).resolves.toBeNull();
    await expect(saveSongsToDb([makeSong('s1')])).resolves.toBe(false);
    expect(mockOpen).toHaveBeenCalledTimes(1);
    expect(mockDb.executeBatch).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(
      '[YWZPlayer] SQLite 不可用，曲库回退 AsyncStorage：',
      expect.any(Error),
    );
  });

  it('__resetSongDbForTests 后重新尝试打开', async () => {
    await loadSongsFromDb();
    __resetSongDbForTests();
    await loadSongsFromDb();
    expect(mockOpen).toHaveBeenCalledTimes(2);
  });
});
