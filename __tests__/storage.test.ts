const mockStore = new Map<string, string>();

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async (key: string) => mockStore.get(key) ?? null),
  setItem: jest.fn(async (key: string, value: string) => {
    mockStore.set(key, value);
    return undefined;
  }),
  removeItem: jest.fn(async (key: string) => {
    mockStore.delete(key);
    return undefined;
  }),
}));

import AsyncStorage from '@react-native-async-storage/async-storage';

import {
  addSongsToPlaylistRecord,
  buildShardKeys,
  chunkItems,
  countPlaylistAdditions,
  createPlaylistRecord,
  DEFAULT_SETTINGS,
  loadSongs,
  normalizeSongIds,
  removeSongFromPlaylistRecord,
  renamePlaylistRecord,
  sanitizePlaylists,
  sanitizeSettings,
  saveSongs,
  SCHEMA_VERSION,
  SHARDED_KEYS,
  SHARD_SIZE,
  STORAGE_KEYS,
  sortSongs,
} from '../src/services/storage';

const makePlaylist = (name = '测试') => ({
  id: 'pl-1',
  name,
  songIds: [],
  createdAt: 1,
  updatedAt: 1,
});

const makeSong = (id: string) =>
  ({
    id,
    title: `歌曲 ${id}`,
    artist: '歌手',
    album: '专辑',
    path: `/music/${id}.mp3`,
    ext: 'mp3',
    durationMs: 180000,
    size: 1024,
    addedAt: 1,
    track: 0,
  }) as never;

describe('normalizeSongIds', () => {
  it('去重、去空、过滤非字符串', () => {
    expect(normalizeSongIds(['a', 'a', '', null, 42, 'b'])).toEqual(['a', 'b']);
    expect(normalizeSongIds(null)).toEqual([]);
    expect(normalizeSongIds('x')).toEqual([]);
  });
});

describe('sanitizeSettings', () => {
  it('非法输入回落到默认值', () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(sanitizeSettings({orientation: 'xxx', sort: 'bad'})).toMatchObject({
      orientation: 'auto',
      sort: 'title',
    });
  });

  it('歌词偏移限制在 ±3000ms', () => {
    expect(sanitizeSettings({lyricOffsetMs: 99999}).lyricOffsetMs).toBe(3000);
    expect(sanitizeSettings({lyricOffsetMs: -99999}).lyricOffsetMs).toBe(-3000);
  });

  it('主题非法值回落到默认石墨灰', () => {
    expect(sanitizeSettings({theme: 'neon'}).theme).toBe('graphite');
    expect(sanitizeSettings({theme: 'paper'}).theme).toBe('paper');
  });

  it('保留合法值', () => {
    const settings = sanitizeSettings({
      orientation: 'landscape',
      sort: 'artist',
      resumeLastPlayback: false,
      lyricOffsetMs: 200,
    });
    expect(settings).toMatchObject({
      orientation: 'landscape',
      sort: 'artist',
      resumeLastPlayback: false,
      lyricOffsetMs: 200,
    });
  });
});

describe('sanitizePlaylists', () => {
  it('修复缺失字段', () => {
    const result = sanitizePlaylists([{name: '   '}, {songIds: ['x', 'x']}]);
    expect(result).toHaveLength(2);
    expect(result[0].name).toBe('歌单 1');
    expect(result[1].songIds).toEqual(['x']);
  });
});

describe('歌单记录操作', () => {
  it('重名自动加序号', () => {
    const first = createPlaylistRecord('最爱', [], 100);
    expect(first.name).toBe('最爱');
    const second = createPlaylistRecord('最爱', [first], 200);
    expect(second.name).toBe('最爱 (2)');
    expect(second.id).not.toBe(first.id);
  });

  it('添加歌曲去重并更新时间', () => {
    const playlist = makePlaylist();
    const added = addSongsToPlaylistRecord(playlist, ['a', 'b', 'a'], 500);
    expect(added.songIds).toEqual(['a', 'b']);
    expect(added.updatedAt).toBe(500);
    expect(addSongsToPlaylistRecord(added, ['a'], 900)).toBe(added);
  });

  it('统计新增数量：已存在/重复/非法 id 都算跳过', () => {
    const playlist = {...makePlaylist(), songIds: ['a']};
    expect(countPlaylistAdditions(playlist, ['b'])).toEqual({
      added: 1,
      skipped: 0,
    });
    expect(countPlaylistAdditions(playlist, ['a'])).toEqual({
      added: 0,
      skipped: 1,
    });
    expect(countPlaylistAdditions(playlist, ['a', 'b', 'b', '', 7])).toEqual({
      added: 1,
      skipped: 4,
    });
  });

  it('移除歌曲', () => {
    const playlist = {...makePlaylist(), songIds: ['a', 'b']};
    expect(removeSongFromPlaylistRecord(playlist, 'a', 7)).toEqual({
      ...playlist,
      songIds: ['b'],
      updatedAt: 7,
    });
    expect(removeSongFromPlaylistRecord(playlist, 'zzz')).toBe(playlist);
  });

  it('重命名忽略空白', () => {
    const playlist = makePlaylist('旧');
    expect(renamePlaylistRecord(playlist, '  ')).toBe(playlist);
    expect(renamePlaylistRecord(playlist, ' 新 ').name).toBe('新');
  });
});

describe('sortSongs', () => {
  const songs = [
    {id: '1', title: 'B 歌曲', artist: '张三', album: '专辑一', track: 2, addedAt: 10},
    {id: '2', title: 'A 歌曲', artist: '李四', album: '专辑二', track: 1, addedAt: 30},
    {id: '3', title: 'C 歌曲', artist: '张三', album: '专辑一', track: 1, addedAt: 20},
  ] as never[];

  it('按标题', () => {
    expect(sortSongs(songs, 'title').map(song => song.id)).toEqual(['2', '1', '3']);
  });

  it('按艺术家（按拼音排序，同艺术家按曲目号）', () => {
    expect(sortSongs(songs, 'artist').map(song => song.id)).toEqual(['2', '3', '1']);
  });

  it('按添加时间倒序', () => {
    expect(sortSongs(songs, 'added').map(song => song.id)).toEqual(['2', '3', '1']);
  });
});

describe('chunkItems / buildShardKeys', () => {
  it('按大小切片', () => {
    expect(chunkItems([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunkItems([], 10)).toEqual([]);
  });

  it('非法 size 直接抛错，避免写出空分片', () => {
    expect(() => chunkItems([1], 0)).toThrow();
    expect(() => chunkItems([1], -1)).toThrow();
    expect(() => chunkItems([1], Number.NaN)).toThrow();
  });

  it('分片键补零到 4 位', () => {
    expect(buildShardKeys('ywzplayer:songs:shard:v2:', 2)).toEqual([
      'ywzplayer:songs:shard:v2:0000',
      'ywzplayer:songs:shard:v2:0001',
    ]);
    expect(buildShardKeys('p:', 0)).toEqual([]);
  });
});

describe('曲库分片落盘', () => {
  beforeEach(() => {
    mockStore.clear();
    jest.clearAllMocks();
  });

  it('写入后能原样读回（跨分片边界）', async () => {
    const songs = Array.from({length: SHARD_SIZE + 5}, (_, i) => makeSong(`s${i}`));
    const result = await saveSongs(songs);
    expect(result.ok).toBe(true);
    const index = JSON.parse(mockStore.get(SHARDED_KEYS.songsIndex) ?? '{}');
    expect(index.v).toBe(SCHEMA_VERSION);
    expect(index.count).toBe(2);
    const loaded = await loadSongs();
    expect(loaded).toHaveLength(SHARD_SIZE + 5);
    expect(loaded[SHARD_SIZE + 4]).toMatchObject({id: `s${SHARD_SIZE + 4}`});
  });

  it('老版本单键自动迁移成分片，并删除老键', async () => {
    mockStore.set(
      STORAGE_KEYS.songs,
      JSON.stringify([makeSong('a'), makeSong('b')]),
    );
    const loaded = await loadSongs();
    expect(loaded.map(song => song.id)).toEqual(['a', 'b']);
    expect(mockStore.has(STORAGE_KEYS.songs)).toBe(false);
    expect(mockStore.has(SHARDED_KEYS.songsShard + '0000')).toBe(true);
    expect(JSON.parse(mockStore.get(SHARDED_KEYS.songsIndex) ?? '{}').count).toBe(1);
  });

  it('分片数变少时清理多余分片', async () => {
    await saveSongs(Array.from({length: SHARD_SIZE + 1}, (_, i) => makeSong(`s${i}`)));
    expect(mockStore.has(SHARDED_KEYS.songsShard + '0001')).toBe(true);
    await saveSongs([makeSong('only')]);
    expect(mockStore.has(SHARDED_KEYS.songsShard + '0001')).toBe(false);
  });

  it('写入失败返回 ok:false 并带错误文本', async () => {
    (AsyncStorage.setItem as unknown as jest.Mock).mockRejectedValueOnce(
      new Error('quota exceeded'),
    );
    const result = await saveSongs([makeSong('x')]);
    expect(result.ok).toBe(false);
    expect(result.error).toContain('quota exceeded');
  });
});
