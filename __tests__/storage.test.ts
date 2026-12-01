jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(async () => null),
  setItem: jest.fn(async () => undefined),
}));

import {
  addSongsToPlaylistRecord,
  createPlaylistRecord,
  DEFAULT_SETTINGS,
  normalizeSongIds,
  removeSongFromPlaylistRecord,
  renamePlaylistRecord,
  sanitizePlaylists,
  sanitizeSettings,
  sortSongs,
} from '../src/services/storage';

const makePlaylist = (name = '测试') => ({
  id: 'pl-1',
  name,
  songIds: [],
  createdAt: 1,
  updatedAt: 1,
});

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
