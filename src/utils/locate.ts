/**
 * 「列表定位到当前播放歌曲」的纯决策逻辑。
 *
 * 从 `useAutoScrollToCurrent` 里抽出来的原因：定位时机（首次进入、切歌、
 * 从别的页面返回）本质是个状态机，抽成纯函数才能被单元测试覆盖——
 * 这里出过的 bug 全是"该定位时没定位 / 不该标记已定位时标记了"，
 * 靠手工点 App 很难每次回归（v1.1.22、v1.1.26 各栽了一次）。
 */

export interface LocateInput {
  /** 当前列表（曲库 / 搜索结果 / 歌单 / 队列）。 */
  data: readonly {id: string}[];
  /** 正在播放的歌曲 id；没有在播的歌时是 undefined。 */
  currentSongId: string | undefined;
  /** 上一次已经定位过的歌曲 id（没定位过为 undefined）。 */
  lastDoneId: string | undefined;
}

export type LocateDecision =
  /** 不需要滚动：没有在播的歌，或者这首歌已经定位过了。 */
  | {kind: 'skip'; reason: 'no-song' | 'already-done'}
  /** 列表里暂时没有这首歌（数据还没到），这次不滚、也不标记，等下次。 */
  | {kind: 'absent'}
  /** 滚动到 data[index]。 */
  | {kind: 'scroll'; index: number};

export function decideLocate({
  data,
  currentSongId,
  lastDoneId,
}: LocateInput): LocateDecision {
  if (!currentSongId) {
    return {kind: 'skip', reason: 'no-song'};
  }
  if (lastDoneId === currentSongId) {
    return {kind: 'skip', reason: 'already-done'};
  }
  const index = data.findIndex(song => song.id === currentSongId);
  if (index < 0) {
    return {kind: 'absent'};
  }
  return {kind: 'scroll', index};
}

/**
 * 页面重新可见（false → true）时要把"已定位"记录清掉，重新定位一次。
 *
 * 背景（v1.1.26 bug）：在主页播放歌曲时，搜索页虽然常驻但不可见，
 * 此时调 `scrollToIndex` 不生效，却把这首歌标记成"已定位"；
 * 切到搜索页后 effect 不再重跑，于是永远停在原来的位置。
 */
export function isRegainingFocus(prevFocused: boolean, focused: boolean): boolean {
  return !prevFocused && focused;
}
