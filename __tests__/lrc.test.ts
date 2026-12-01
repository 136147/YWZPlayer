import {
  emptyLyricsHint,
  findActiveLyricIndex,
  parseLrc,
} from '../src/utils/lrc';

const SAMPLE = `[ti:测试歌曲]
[ar:YWZ]
[offset:0]
[00:01.50]第一句
[00:05.00]第二句
[00:10.00]第三句`;

describe('parseLrc', () => {
  it('解析时间戳与文本', () => {
    const lines = parseLrc(SAMPLE);
    expect(lines).toHaveLength(3);
    expect(lines[0]).toEqual({timeMs: 1500, text: '第一句'});
    expect(lines[1]).toEqual({timeMs: 5000, text: '第二句'});
    expect(lines[2]).toEqual({timeMs: 10000, text: '第三句'});
  });

  it('一行多时间戳展开并按时间排序', () => {
    const lines = parseLrc('[00:10.00][00:02.00]重复句');
    expect(lines).toEqual([
      {timeMs: 2000, text: '重复句'},
      {timeMs: 10000, text: '重复句'},
    ]);
  });

  it('[offset:] 标签整体平移（正数延后播放）', () => {
    const lines = parseLrc('[offset:500]\n[00:02.00]歌词');
    expect(lines[0].timeMs).toBe(2500);
  });

  it('传入 offset 与文件 offset 叠加', () => {
    const lines = parseLrc('[offset:500]\n[00:02.00]歌词', -200);
    expect(lines[0].timeMs).toBe(2300);
  });

  it('00:00 起始句保留，负时间被夹到 0', () => {
    const lines = parseLrc('[00:00.00]开头\n[00:01.00]正常');
    expect(lines.map(line => line.timeMs)).toEqual([0, 1000]);
    const shifted = parseLrc('[00:01.00]晚一句', -5000);
    expect(shifted[0].timeMs).toBe(0);
  });

  it('忽略没有时间戳的行', () => {
    expect(parseLrc('这是一行普通文本')).toEqual([]);
  });

  it('兼容 [mm:ss] / [mm:ss.x] / [mm:ss.xx] / [mm:ss.xxx]', () => {
    const lines = parseLrc(
      '[00:01]a\n[00:02.5]b\n[00:03.25]c\n[00:04.125]d',
    );
    expect(lines.map(line => line.timeMs)).toEqual([1000, 2500, 3250, 4125]);
  });
});

describe('findActiveLyricIndex', () => {
  const lines = [
    {timeMs: 1500, text: 'a'},
    {timeMs: 5000, text: 'b'},
    {timeMs: 10000, text: 'c'},
  ];

  it('定位当前行', () => {
    expect(findActiveLyricIndex(lines, 1500)).toBe(0);
    expect(findActiveLyricIndex(lines, 4999)).toBe(0);
    expect(findActiveLyricIndex(lines, 5000)).toBe(1);
    expect(findActiveLyricIndex(lines, 12000)).toBe(2);
  });

  it('第一句之前返回 -1', () => {
    expect(findActiveLyricIndex(lines, 0)).toBe(-1);
  });

  it('空歌词返回 -1', () => {
    expect(findActiveLyricIndex([], 1000)).toBe(-1);
  });
});

describe('emptyLyricsHint', () => {
  it('给出提示文案', () => {
    expect(emptyLyricsHint(true)).toContain('LRC');
    expect(emptyLyricsHint(false)).toContain('.lrc');
  });
});
