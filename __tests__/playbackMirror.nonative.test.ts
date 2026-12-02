jest.mock('react-native', () => ({
  NativeModules: {},
}));

import {
  readPlaybackMirror,
  writePlaybackMirror,
} from '../src/services/playbackMirror';

describe('playbackMirror 在无原生模块的宿主', () => {
  it('write 是空操作', () => {
    expect(() => writePlaybackMirror({songId: 'x'})).not.toThrow();
  });

  it('read 直接返回 null', async () => {
    await expect(readPlaybackMirror()).resolves.toBeNull();
  });
});
