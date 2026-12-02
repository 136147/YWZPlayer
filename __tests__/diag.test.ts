import {NativeModules} from 'react-native';

const mockDiag = {
  append: jest.fn(),
  clear: jest.fn(),
  export: jest.fn(async () => '/sdcard/Download/ywzplayer-diag.log'),
};

// 注意：源模块在 import 时就把 NativeModules.Diag 捕获成常量，所以必须先挂好
// 假模块再 require 源模块；直接 jest.mock('react-native') 会因工厂先于 const
// 初始化执行而拿到 undefined。
(NativeModules as unknown as Record<string, unknown>).Diag = mockDiag;

// 必须在挂好 NativeModules.Diag 之后再加载源模块（ES import 会被提升，赶不上这里）。
// eslint-disable-next-line @typescript-eslint/no-require-imports
const diagModule = require('../src/services/diag') as typeof import('../src/services/diag');
const {clearDiagLog, diag, exportDiagLog} = diagModule;

describe('diag 诊断日志', () => {
  beforeEach(() => {
    mockDiag.append.mockClear();
    mockDiag.clear.mockClear();
    mockDiag.export.mockClear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('写入原生诊断日志', () => {
    jest.spyOn(Date, 'now').mockReturnValue(1000);
    diag('play', '开始播放');
    expect(mockDiag.append).toHaveBeenCalledWith('play', '开始播放');
  });

  it('同一 tag 200ms 内的重复写入被丢弃，超过 200ms 重新写入', () => {
    const now = jest.spyOn(Date, 'now');
    now.mockReturnValue(5000);
    diag('dedup', 'a');
    now.mockReturnValue(5100);
    diag('dedup', 'b');
    expect(mockDiag.append).toHaveBeenCalledTimes(1);
    now.mockReturnValue(5400);
    diag('dedup', 'c');
    expect(mockDiag.append).toHaveBeenCalledTimes(2);
    expect(mockDiag.append).toHaveBeenLastCalledWith('dedup', 'c');
  });

  it('不同 tag 之间不受 200ms 去重影响', () => {
    const now = jest.spyOn(Date, 'now');
    now.mockReturnValue(6000);
    diag('tag-a', 'a');
    diag('tag-b', 'b');
    expect(mockDiag.append).toHaveBeenCalledTimes(2);
  });

  it('message 缺省为空串', () => {
    diag('empty');
    expect(mockDiag.append).toHaveBeenCalledWith('empty', '');
  });

  it('原生 append 抛错时静默，不影响调用方', () => {
    mockDiag.append.mockImplementationOnce(() => {
      throw new Error('bridge boom');
    });
    expect(() => diag('err', 'x')).not.toThrow();
  });

  it('导出诊断日志', async () => {
    await expect(exportDiagLog()).resolves.toBe(
      '/sdcard/Download/ywzplayer-diag.log',
    );
    expect(mockDiag.export).toHaveBeenCalled();
  });

  it('原生 export 抛错时返回空串', async () => {
    mockDiag.export.mockImplementationOnce(() => {
      throw new Error('bridge boom');
    });
    await expect(exportDiagLog()).resolves.toBe('');
  });

  it('清空诊断日志', () => {
    clearDiagLog();
    expect(mockDiag.clear).toHaveBeenCalled();
  });

  it('原生 clear 抛错时静默', () => {
    mockDiag.clear.mockImplementationOnce(() => {
      throw new Error('bridge boom');
    });
    expect(() => clearDiagLog()).not.toThrow();
  });
});
