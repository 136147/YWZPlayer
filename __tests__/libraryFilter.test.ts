import {
  collectDirs,
  filterScannedSongs,
  isRecordingSong,
} from '../src/utils/libraryFilter';
import type {Settings, Song} from '../src/types';

function song(path: string, ext = 'mp3'): Song {
  return {
    id: path,
    title: path,
    artist: '未知艺术家',
    album: '未知专辑',
    albumId: '0',
    durationMs: 60000,
    path,
    uri: 'content://media/external/audio/media/1',
    size: 1000,
    mimeType: 'audio/mpeg',
    ext,
    addedAt: 0,
    track: 0,
    year: 0,
  };
}

const BASE_SETTINGS: Settings = {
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

const settings = (patch: Partial<Settings> = {}): Settings => ({
  ...BASE_SETTINGS,
  ...patch,
});

describe('libraryFilter', () => {
  test('录音目录默认被排除', () => {
    const songs = [
      song('/storage/emulated/0/Music/a.mp3'),
      song('/storage/emulated/0/MIUI/sound_recorder/call_rec/c1.mp3'),
      song('/storage/emulated/0/录音/r1.m4a'),
    ];
    const kept = filterScannedSongs(songs, settings());
    expect(kept.map(item => item.path)).toEqual(['/storage/emulated/0/Music/a.mp3']);
  });

  test('amr / awb 当作通话录音排除', () => {
    expect(isRecordingSong(song('/storage/emulated/0/Download/x.amr', 'amr'))).toBe(true);
    const kept = filterScannedSongs(
      [song('/storage/emulated/0/Download/x.amr', 'amr')],
      settings(),
    );
    expect(kept).toHaveLength(0);
  });

  test('关闭自动排除录音后全部收录', () => {
    const songs = [song('/storage/emulated/0/录音/r1.m4a')];
    const kept = filterScannedSongs(songs, settings({excludeRecordings: false}));
    expect(kept).toHaveLength(1);
  });

  test('手动收录可以覆盖录音启发式', () => {
    const songs = [song('/storage/emulated/0/录音/r1.m4a')];
    const kept = filterScannedSongs(
      songs,
      settings({includedDirs: ['/storage/emulated/0/录音']}),
    );
    expect(kept).toHaveLength(1);
  });

  test('手动排除目录后该目录不再收录', () => {
    const songs = [song('/storage/emulated/0/MyMusic/a.mp3')];
    const kept = filterScannedSongs(
      songs,
      settings({excludedDirs: ['/storage/emulated/0/MyMusic']}),
    );
    expect(kept).toHaveLength(0);
  });

  test('collectDirs 统计目录数量与收录状态', () => {
    const songs = [
      song('/storage/emulated/0/Music/a.mp3'),
      song('/storage/emulated/0/Music/b.mp3'),
      song('/storage/emulated/0/录音/r1.m4a'),
    ];
    const dirs = collectDirs(songs, settings());
    const music = dirs.find(dir => dir.name === 'Music');
    const rec = dirs.find(dir => dir.name === '录音');
    expect(music && music.count).toBe(2);
    expect(music && music.enabled).toBe(true);
    expect(rec && rec.suspectedRecording).toBe(true);
    expect(rec && rec.enabled).toBe(false);
  });

  test('手动排除后目录仍保留在列表，且能再打开', () => {
    const songs = [song('/storage/emulated/0/Music/a.mp3')];
    const off = collectDirs(
      songs,
      settings({excludedDirs: ['/storage/emulated/0/Music']}),
    );
    expect(off).toHaveLength(1);
    expect(off[0].enabled).toBe(false);
    const on = collectDirs(
      songs,
      settings({includedDirs: ['/storage/emulated/0/Music']}),
    );
    expect(on[0].enabled).toBe(true);
  });
});
