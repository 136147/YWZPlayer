import {NativeModules} from 'react-native';

const mockStore = {
  write: jest.fn(),
  read: jest.fn(),
};

// 源模块在 import 时捕获 NativeModules.PlaybackStore，必须先挂假模块再 require。
(NativeModules as unknown as Record<string, unknown>).PlaybackStore = mockStore;

// 必须在挂好 NativeModules.PlaybackStore 之后再加载源模块（ES import 会被提升）。
// eslint-disable-next-line @typescript-eslint/no-require-imports
const mirrorModule = require('../src/services/playbackMirror') as typeof import('../src/services/playbackMirror');
const {readPlaybackMirror, writePlaybackMirror} = mirrorModule;

describe('playbackMirror 原生播放记录镜像', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useRealTimers();
    mockStore.read.mockResolvedValue(null);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('write 序列化后写原生镜像', () => {
    writePlaybackMirror({songId: 's1', positionMs: 12});
    expect(mockStore.write).toHaveBeenCalledWith(
      JSON.stringify({songId: 's1', positionMs: 12}),
    );
  });

  it('序列化失败（循环引用）时静默跳过', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => writePlaybackMirror(cyclic)).not.toThrow();
    expect(mockStore.write).not.toHaveBeenCalled();
  });

  it('read 解析原生返回的 JSON', async () => {
    mockStore.read.mockResolvedValueOnce(JSON.stringify({songId: 's2'}));
    await expect(readPlaybackMirror<{songId: string}>()).resolves.toEqual({
      songId: 's2',
    });
  });

  it('read 返回空串时当作没有', async () => {
    mockStore.read.mockResolvedValueOnce('');
    await expect(readPlaybackMirror()).resolves.toBeNull();
  });

  it('read 解析失败时当作没有', async () => {
    mockStore.read.mockResolvedValueOnce('{bad json');
    await expect(readPlaybackMirror()).resolves.toBeNull();
  });

  it('read 原生抛错时当作没有', async () => {
    mockStore.read.mockRejectedValueOnce(new Error('bridge down'));
    await expect(readPlaybackMirror()).resolves.toBeNull();
  });

  it('read 超过 1.2s 原生不返回时当作没有', async () => {
    jest.useFakeTimers();
    mockStore.read.mockReturnValueOnce(new Promise<string | null>(() => {}));
    const pending = readPlaybackMirror();
    jest.advanceTimersByTime(1200);
    await expect(pending).resolves.toBeNull();
  });
});
