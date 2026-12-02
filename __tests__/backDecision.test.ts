import {decideBack, EXIT_WINDOW_MS} from '../src/utils/backDecision';

describe('decideBack', () => {
  const base = {stackDepth: 1, armedAt: 0, now: 1000};

  it('根栈压着二级页时交给 native-stack 出栈', () => {
    expect(decideBack({...base, routeName: 'Player', stackDepth: 2})).toEqual({
      type: 'pop',
    });
    expect(decideBack({...base, routeName: 'Home', stackDepth: 3})).toEqual({
      type: 'pop',
    });
  });

  it('次级 Tab 先回首页，不退出', () => {
    for (const routeName of ['Search', 'Playlists', 'Settings']) {
      expect(decideBack({...base, routeName})).toEqual({type: 'home'});
    }
  });

  it('首页第一次按返回只提示，并记录时间', () => {
    for (const routeName of ['Home', 'Tabs', 'Library', undefined]) {
      expect(decideBack({...base, routeName, now: 1234})).toEqual({
        type: 'warn',
        armedAt: 1234,
      });
    }
  });

  it('2 秒内第二次按返回退出', () => {
    expect(
      decideBack({...base, routeName: 'Home', armedAt: 1000, now: 1000 + EXIT_WINDOW_MS}),
    ).toEqual({type: 'exit'});
  });

  it('超过 2 秒则重新提示', () => {
    expect(
      decideBack({
        ...base,
        routeName: 'Home',
        armedAt: 1000,
        now: 1000 + EXIT_WINDOW_MS + 1,
      }),
    ).toEqual({type: 'warn', armedAt: 1000 + EXIT_WINDOW_MS + 1});
  });

  it('未知路由当作二级页出栈', () => {
    expect(decideBack({...base, routeName: 'Folders'})).toEqual({type: 'pop'});
  });
});
