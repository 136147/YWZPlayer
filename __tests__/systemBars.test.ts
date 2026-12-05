import {NativeModules} from 'react-native';

import {syncNavigationBar} from '../src/services/systemBars';

const nativeHolder = NativeModules as unknown as Record<string, unknown>;

afterEach(() => {
  delete nativeHolder.SystemBars;
});

describe('syncNavigationBar（底部系统导航栏外观）', () => {
  it('把图标明暗与底色同步给原生模块', () => {
    const setNavigationBarAppearance = jest.fn();
    nativeHolder.SystemBars = {setNavigationBarAppearance};

    syncNavigationBar(true, '#FFFFFF');
    expect(setNavigationBarAppearance).toHaveBeenCalledTimes(1);
    expect(setNavigationBarAppearance).toHaveBeenCalledWith(true, '#FFFFFF');

    syncNavigationBar(false, '#15171C');
    expect(setNavigationBarAppearance).toHaveBeenLastCalledWith(false, '#15171C');
  });

  it('原生模块缺失时静默跳过，不抛错', () => {
    delete nativeHolder.SystemBars;
    expect(() => syncNavigationBar(true, '#FFFFFF')).not.toThrow();
  });

  it('原生模块没有该原生方法时也静默跳过', () => {
    nativeHolder.SystemBars = {};
    expect(() => syncNavigationBar(false, '#000000')).not.toThrow();
  });
});
