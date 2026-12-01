import {
  buildPlaybackOrder,
  nextOrderPosition,
  nextRepeatMode,
  playbackFlagsOf,
  playModeOf,
  PLAY_MODE_LABELS,
  positionOf,
  prevOrderPosition,
  REPEAT_LABELS,
} from '../src/utils/queue';

function seededRng(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648;
  };
}

describe('buildPlaybackOrder', () => {
  it('顺序播放返回自然顺序', () => {
    expect(buildPlaybackOrder(5, 2, false)).toEqual([0, 1, 2, 3, 4]);
  });

  it('随机播放把当前曲放首位且不丢曲目', () => {
    const order = buildPlaybackOrder(10, 3, true, seededRng(42));
    expect(order[0]).toBe(3);
    expect([...order].sort((a, b) => a - b)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9,
    ]);
  });

  it('空列表/单曲安全', () => {
    expect(buildPlaybackOrder(0, 0, true)).toEqual([]);
    expect(buildPlaybackOrder(1, 0, true)).toEqual([0]);
  });
});

describe('nextOrderPosition', () => {
  it('顺序播放：下一首，末尾停止', () => {
    expect(nextOrderPosition(3, 0, 'off', true)).toBe(1);
    expect(nextOrderPosition(3, 2, 'off', true)).toBe(-1);
  });

  it('列表循环：末尾回到开头', () => {
    expect(nextOrderPosition(3, 2, 'all', true)).toBe(0);
  });

  it('单曲循环：自然播完停在本曲，手动下一首继续', () => {
    expect(nextOrderPosition(3, 1, 'one', true)).toBe(1);
    expect(nextOrderPosition(3, 1, 'one', false)).toBe(2);
  });
});

describe('prevOrderPosition', () => {
  it('向前切换，头部行为', () => {
    expect(prevOrderPosition(3, 1, 'off')).toBe(0);
    expect(prevOrderPosition(3, 0, 'off')).toBe(0);
    expect(prevOrderPosition(3, 0, 'all')).toBe(2);
  });
});

describe('positionOf / 循环模式', () => {
  it('定位曲目在顺序中的位置', () => {
    expect(positionOf([3, 0, 2, 1], 2)).toBe(2);
    expect(positionOf([3, 0, 2, 1], 9)).toBe(0);
  });

  it('循环模式轮转', () => {
    expect(nextRepeatMode('off')).toBe('all');
    expect(nextRepeatMode('all')).toBe('one');
    expect(nextRepeatMode('one')).toBe('off');
  });

  it('中文标签齐全', () => {
    expect(Object.values(REPEAT_LABELS)).toEqual([
      '顺序播放',
      '列表循环',
      '单曲循环',
    ]);
  });

  it('四合一播放模式与队列开关互转', () => {
    expect(playModeOf(false, 'off')).toBe('order');
    expect(playModeOf(false, 'all')).toBe('loop');
    expect(playModeOf(false, 'one')).toBe('one');
    expect(playModeOf(true, 'off')).toBe('shuffle');
    expect(playbackFlagsOf('order')).toEqual({shuffle: false, repeat: 'off'});
    expect(playbackFlagsOf('loop')).toEqual({shuffle: false, repeat: 'all'});
    expect(playbackFlagsOf('one')).toEqual({shuffle: false, repeat: 'one'});
    expect(playbackFlagsOf('shuffle')).toEqual({shuffle: true, repeat: 'all'});
  });

  it('播放模式中文标签', () => {
    expect(Object.values(PLAY_MODE_LABELS)).toEqual([
      '随机播放',
      '顺序播放',
      '列表循环',
      '单曲循环',
    ]);
  });
});
