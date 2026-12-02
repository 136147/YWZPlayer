import {
  BG_SWITCH_COALESCE_MS,
  NATIVE_ADOPT_GUARD_MS,
  NATIVE_POSITION_TOLERANCE_MS,
  NATIVE_SWITCH_FRESH_MS,
  decideNativeAdopt,
  resolveRestoreIndex,
  shouldCoalesceBgSwitch,
} from '../src/state/bgSwitch';

describe('shouldCoalesceBgSwitch', () => {
  it('距上次换源不到阈值算连点', () => {
    expect(shouldCoalesceBgSwitch(1000, 1000)).toBe(true);
    expect(shouldCoalesceBgSwitch(1000 + BG_SWITCH_COALESCE_MS - 1, 1000)).toBe(
      true,
    );
  });

  it('距上次换源达到阈值就直接换源', () => {
    expect(shouldCoalesceBgSwitch(1000 + BG_SWITCH_COALESCE_MS, 1000)).toBe(
      false,
    );
    expect(shouldCoalesceBgSwitch(60000, 1000)).toBe(false);
  });
});

describe('decideNativeAdopt', () => {
  const songUris = [
    'file:///a1.mp3',
    'file:///a2.mp3',
    'file:///a3.mp3',
  ];
  const base = {
    songUris,
    orderPos: 1,
    localPositionMs: 30000,
    manualNavAgoMs: 60000,
    sourceSwitchAgoMs: 60000,
  };

  it('快照和本地是同一首、进度也对得上 → 什么都不改', () => {
    const decision = decideNativeAdopt({
      ...base,
      snapshot: {
        uri: 'file:///a2.mp3',
        isPlaying: true,
        positionMs: 30500,
        durationMs: 200000,
      },
    });
    expect(decision.reason).toBe('in-sync');
    expect(decision.orderPos).toBeNull();
    expect(decision.playing).toBeNull();
    expect(decision.seekTo).toBeNull();
  });

  it('原生在播另一首 → 采纳原生那首（通知栏/音频/播放页统一）', () => {
    const decision = decideNativeAdopt({
      ...base,
      snapshot: {
        uri: 'file:///a3.mp3',
        isPlaying: true,
        positionMs: 12000,
        durationMs: 180000,
      },
    });
    expect(decision.reason).toBe('adopt-song');
    expect(decision.orderPos).toBe(2);
    expect(decision.seekTo).toBe(12000);
  });

  it('采纳另一首时也不动播放态（在播状态只归 JS）', () => {
    const decision = decideNativeAdopt({
      ...base,
      snapshot: {
        uri: 'file:///a3.mp3',
        isPlaying: false,
        positionMs: 0,
        durationMs: 180000,
      },
    });
    expect(decision.playing).toBeNull();
    expect(decision.seekTo).toBeNull();
  });

  it('快照是暂停态也不许把本地播放停掉（静默暂停回归）', () => {
    const decision = decideNativeAdopt({
      ...base,
      snapshot: {
        uri: 'file:///a2.mp3',
        isPlaying: false,
        positionMs: 30500,
        durationMs: 200000,
      },
    });
    expect(decision.reason).toBe('in-sync');
    expect(decision.playing).toBeNull();
  });

  it('用户刚手动切过歌 → 原生快照不许把人拉回去', () => {
    const decision = decideNativeAdopt({
      ...base,
      manualNavAgoMs: NATIVE_ADOPT_GUARD_MS - 1,
      snapshot: {
        uri: 'file:///a3.mp3',
        isPlaying: true,
        positionMs: 0,
        durationMs: 180000,
      },
    });
    expect(decision.reason).toBe('local-nav-newer');
    expect(decision.orderPos).toBeNull();
  });

  it('同一首但快照曲目刚起播、本地进度靠后 → 认为是重置，用本地进度 seek 回去', () => {
    const decision = decideNativeAdopt({
      ...base,
      snapshot: {
        uri: 'file:///a2.mp3',
        isPlaying: true,
        positionMs: 300,
        durationMs: 200000,
      },
    });
    expect(decision.reason).toBe('player-reset');
    expect(decision.seekTo).toBe(30000);
  });

  it('同一首但进度偏差过大 → 以原生进度为准', () => {
    const decision = decideNativeAdopt({
      ...base,
      snapshot: {
        uri: 'file:///a2.mp3',
        isPlaying: true,
        positionMs: 30000 + NATIVE_POSITION_TOLERANCE_MS + 1,
        durationMs: 200000,
      },
    });
    expect(decision.reason).toBe('position-drift');
    expect(decision.seekTo).toBe(30000 + NATIVE_POSITION_TOLERANCE_MS + 1);
  });

  it('刚换歌时快照进度还挂在上一首 → 不 seek，新曲从 0 开始（日志 23:54:25 回归）', () => {
    const decision = decideNativeAdopt({
      ...base,
      localPositionMs: 0,
      sourceSwitchAgoMs: NATIVE_SWITCH_FRESH_MS - 1,
      snapshot: {
        uri: 'file:///a2.mp3',
        isPlaying: true,
        // 上一首的结束位置：换源瞬间原生仍报这个值
        positionMs: 196895,
        durationMs: 234004,
      },
    });
    expect(decision.reason).toBe('fresh-source');
    expect(decision.seekTo).toBeNull();
    expect(decision.orderPos).toBeNull();
  });

  it('刚换歌时快照 uri 还是旧曲 → 也不采纳，避免界面被拉回上一首', () => {
    const decision = decideNativeAdopt({
      ...base,
      sourceSwitchAgoMs: 0,
      snapshot: {
        uri: 'file:///a3.mp3',
        isPlaying: true,
        positionMs: 5000,
        durationMs: 180000,
      },
    });
    expect(decision.reason).toBe('fresh-source');
    expect(decision.orderPos).toBeNull();
    expect(decision.seekTo).toBeNull();
  });

  it('换源落定之后再按原规则对表（fresh 窗口外不受影响）', () => {
    const decision = decideNativeAdopt({
      ...base,
      sourceSwitchAgoMs: NATIVE_SWITCH_FRESH_MS,
      snapshot: {
        uri: 'file:///a2.mp3',
        isPlaying: true,
        positionMs: 31000,
        durationMs: 200000,
      },
    });
    expect(decision.reason).toBe('in-sync');
  });

  it('快照里的歌不在队列里 → 保持本地不动', () => {
    const decision = decideNativeAdopt({
      ...base,
      snapshot: {
        uri: 'file:///unknown.mp3',
        isPlaying: true,
        positionMs: 0,
        durationMs: 0,
      },
    });
    expect(decision.reason).toBe('uri-not-in-queue');
    expect(decision.orderPos).toBeNull();
  });

  it('没有 uri 时不做任何推断', () => {
    const decision = decideNativeAdopt({
      ...base,
      snapshot: {uri: '', isPlaying: false, positionMs: 0, durationMs: 0},
    });
    expect(decision.reason).toBe('no-native-uri');
  });

  it('手动切歌窗口内同一首不做任何改动', () => {
    const decision = decideNativeAdopt({
      ...base,
      manualNavAgoMs: NATIVE_ADOPT_GUARD_MS - 1,
      snapshot: {
        uri: 'file:///a2.mp3',
        isPlaying: false,
        positionMs: 5000,
        durationMs: 200000,
      },
    });
    expect(decision.reason).toBe('same-song-fresh-nav');
    expect(decision.playing).toBeNull();
    expect(decision.seekTo).toBeNull();
  });
});

describe('resolveRestoreIndex', () => {
  const restored = [{id: 'a'}, {id: 'b'}, {id: 'c'}, {id: 'd'}];

  it('按 songId 定位，不受曲库少歌导致的错位影响', () => {
    // 保存时 index=2 是 'c'；恢复前 'a' 从曲库消失，列表前移一位
    const shifted = [{id: 'b'}, {id: 'c'}, {id: 'd'}];
    expect(resolveRestoreIndex(shifted, 2, 'c')).toEqual({index: 1, reason: 'by-id'});
  });

  it('没有 songId（旧版本记录）时退回 index', () => {
    expect(resolveRestoreIndex(restored, 2)).toEqual({index: 2, reason: 'by-index'});
  });

  it('songId 已不在曲库里时退回 index，并夹在合法范围', () => {
    expect(resolveRestoreIndex(restored, 99, 'zzz')).toEqual({index: 3, reason: 'by-index'});
    expect(resolveRestoreIndex(restored, -5, 'zzz')).toEqual({index: 0, reason: 'by-index'});
  });
});
