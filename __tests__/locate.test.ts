import {decideLocate, isRegainingFocus} from '../src/utils/locate';

const list = [{id: 'a'}, {id: 'b'}, {id: 'c'}, {id: 'd'}];

describe('decideLocate', () => {
  it('没有在播的歌时不滚动', () => {
    expect(
      decideLocate({data: list, currentSongId: undefined, lastDoneId: undefined}),
    ).toEqual({kind: 'skip', reason: 'no-song'});
  });

  it('已经定位过同一首歌时不再重复滚动', () => {
    expect(
      decideLocate({data: list, currentSongId: 'c', lastDoneId: 'c'}),
    ).toEqual({kind: 'skip', reason: 'already-done'});
  });

  it('列表里没有这首歌时不标记（等数据到了再定位）', () => {
    expect(
      decideLocate({data: list, currentSongId: 'zz', lastDoneId: undefined}),
    ).toEqual({kind: 'absent'});
  });

  it('第一行也要滚动（旧实现会因 index <= 1 跳过，导致永远停在顶部）', () => {
    expect(decideLocate({data: list, currentSongId: 'a', lastDoneId: undefined})).toEqual({
      kind: 'scroll',
      index: 0,
    });
  });

  it('第二行也要滚动', () => {
    expect(decideLocate({data: list, currentSongId: 'b', lastDoneId: 'a'})).toEqual({
      kind: 'scroll',
      index: 1,
    });
  });

  it('中途某首歌返回正确下标', () => {
    expect(decideLocate({data: list, currentSongId: 'd', lastDoneId: undefined})).toEqual({
      kind: 'scroll',
      index: 3,
    });
  });

  it('空列表里找歌视为 absent，不抛错', () => {
    expect(decideLocate({data: [], currentSongId: 'a', lastDoneId: undefined})).toEqual({
      kind: 'absent',
    });
  });
});

describe('isRegainingFocus', () => {
  it('从不可见变可见时为真', () => {
    expect(isRegainingFocus(false, true)).toBe(true);
  });

  it('一直可见 / 一直不可见 / 变不可见 都不算重新聚焦', () => {
    expect(isRegainingFocus(true, true)).toBe(false);
    expect(isRegainingFocus(false, false)).toBe(false);
    expect(isRegainingFocus(true, false)).toBe(false);
  });
});
