import type {PlayMode, RepeatMode} from '../types';

/**
 * 播放顺序（纯函数，单测覆盖）：
 * order 是「曲目下标」的排列，orderPos 是当前在 order 中的位置。
 * 顺序播放 order = [0,1,2...]；随机播放把当前曲放首位，其余 Fisher-Yates 洗牌。
 */
export function buildPlaybackOrder(
  length: number,
  startIndex: number,
  shuffle: boolean,
  rng: () => number = Math.random,
): number[] {
  const indices = Array.from({length}, (_, i) => i);
  if (!shuffle || length <= 1) {
    return indices;
  }
  const clampedStart = Math.min(Math.max(0, startIndex), length - 1);
  const rest = indices.filter(i => i !== clampedStart);
  for (let i = rest.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = rest[i];
    rest[i] = rest[j];
    rest[j] = tmp;
  }
  return [clampedStart, ...rest];
}

/**
 * 下一首的位置；-1 表示播放到末尾且非循环，应停止。
 * auto=true 是自然播完（单曲循环生效），auto=false 是用户点「下一首」（单曲循环不拦）。
 */
export function nextOrderPosition(
  orderLength: number,
  orderPos: number,
  repeat: RepeatMode,
  auto: boolean,
): number {
  if (orderLength <= 0) {
    return -1;
  }
  if (auto && repeat === 'one') {
    return orderPos;
  }
  if (orderPos + 1 < orderLength) {
    return orderPos + 1;
  }
  if (repeat === 'all') {
    return 0;
  }
  return -1;
}

/** 上一首的位置：到头部后循环到尾部（repeat=all），否则停在 0 */
export function prevOrderPosition(
  orderLength: number,
  orderPos: number,
  repeat: RepeatMode,
): number {
  if (orderLength <= 0) {
    return -1;
  }
  if (orderPos - 1 >= 0) {
    return orderPos - 1;
  }
  return repeat === 'all' ? orderLength - 1 : 0;
}

/** 在同一条 order 里定位某个曲目下标的位置 */
export function positionOf(order: ReadonlyArray<number>, index: number): number {
  const pos = order.indexOf(index);
  return pos >= 0 ? pos : 0;
}

export const REPEAT_LABELS: Record<RepeatMode, string> = {
  off: '顺序播放',
  all: '列表循环',
  one: '单曲循环',
};

export function nextRepeatMode(mode: RepeatMode): RepeatMode {
  if (mode === 'off') {
    return 'all';
  }
  if (mode === 'all') {
    return 'one';
  }
  return 'off';
}

/** 由「随机开关 + 循环模式」推导出四合一播放模式 */
export function playModeOf(shuffle: boolean, repeat: RepeatMode): PlayMode {
  if (shuffle) {
    return 'shuffle';
  }
  if (repeat === 'one') {
    return 'one';
  }
  if (repeat === 'all') {
    return 'loop';
  }
  return 'order';
}

/** 四合一播放模式 → 队列内部状态（随机开关 / 循环模式） */
export function playbackFlagsOf(mode: PlayMode): {
  shuffle: boolean;
  repeat: RepeatMode;
} {
  switch (mode) {
    case 'shuffle':
      return {shuffle: true, repeat: 'all'};
    case 'one':
      return {shuffle: false, repeat: 'one'};
    case 'loop':
      return {shuffle: false, repeat: 'all'};
    case 'order':
    default:
      return {shuffle: false, repeat: 'off'};
  }
}

export const PLAY_MODE_LABELS: Record<PlayMode, string> = {
  shuffle: '随机播放',
  order: '顺序播放',
  loop: '列表循环',
  one: '单曲循环',
};

export const PLAY_MODE_ICONS: Record<PlayMode, string> = {
  shuffle: '⇄',
  order: '→',
  loop: '↻',
  one: '↻1',
};
