import {useEffect, useRef} from 'react';

import type {Song} from '../types';
import {decideLocate, isRegainingFocus} from '../utils/locate';

/**
 * 只需要「按 index 跳转」能力的列表接口：FlatList / FlashList 都满足。
 * 用最小接口而不是具体组件类型，迁移列表实现（FlatList → FlashList）时
 * 定位逻辑与调用方都不用改。
 */
export interface ScrollableIndexList {
  scrollToIndex(params: {
    index: number;
    animated?: boolean;
    viewPosition?: number;
  }): void | Promise<void>;
  scrollToOffset?(params: {offset: number; animated?: boolean}): void;
}

export interface AutoScrollOptions {
  /** 定位完成后通知界面淡入显示。 */
  onPositioned?: () => void;
  /** 列表内容换了（比如搜索结果刷新）时重新定位一次。 */
  resetKey?: string;
  /**
   * 列表里根本没有这首在播歌时，也立刻通知界面显示（`decideLocate` 的 `absent`）。
   *
   * 默认 `false`：列表数据可能还在加载，先藏住、等歌到了再定位，避免用户看到
   * 列表自己滚过去（首页的做法）。但搜索结果不同——在放 A 时搜索 B，
   * A 永远不在结果里，`absent` 不会自己变成 `scroll`，隐藏就变成永久空白：
   * 「找到 1 首」但下面什么都没有（用户反馈的 bug）。这种「不存在可滚动目标」
   * 的界面要把它打开。
   */
  revealWhenAbsent?: boolean;
  /**
   * 页面当前是否可见 / 聚焦（默认 true）。
   *
   * 不可见时**不做定位、也不标记已定位**：bottom-tabs 的隐藏页、
   * 被 Player 压住的 stack 页都还在挂载，但 scrollToIndex 对它们无效。
   * 以前不判断这个，就把"其实没滚成"当成"已定位"，切回来再也不滚了。
   */
  active?: boolean;
}

/**
 * 进入 / 返回带播放列表的界面时，自动把「正在播放的那首歌」滚进视野。
 *
 * 用户要求（v1.1.22 / v1.1.24）：
 * - 列表**第一次显示时就已经在正确位置**，不许看到它自己滚过去；
 * - 切换歌曲后必须能定位到新歌（1.1.22 有个 bug：列表数据还没到 / 找不到这首歌时
 *   就把这首歌标记成"已定位"，等数据到了反而再也不定位了）；
 * - 切换页面、返回页面都不许出现滚动动作。
 *
 * 实现：定位在列表隐藏（opacity 0）状态下完成——`scrollToIndex({animated: false})`
 * 是瞬间跳位，用户看不到过程；跳完再通过 `onPositioned` 通知界面淡入显示。
 * 由于列表一直参与布局，隐藏期间也能正常测量行高。
 *
 * 目标歌在很后面时，FlatList 还没测量到那一行，第一次 scrollToIndex 会走
 * `onScrollToIndexFailed` 兜底；这里再补两次重试（300ms / 600ms），确认稳住
 * 之后才叫界面显示，避免"先露出来、再自己跳过去"的观感。
 */
export function useAutoScrollToCurrent<T extends {id: string}>(
  listRef: React.RefObject<ScrollableIndexList | null>,
  data: T[],
  currentSongId: string | undefined,
  viewPosition = 0.4,
  options: AutoScrollOptions = {},
) {
  const {onPositioned, resetKey, active = true, revealWhenAbsent = false} = options;
  const dataRef = useRef(data);
  dataRef.current = data;
  const lastDoneRef = useRef<string | undefined>(undefined);
  const resetKeyRef = useRef(resetKey);
  const prevActiveRef = useRef(active);
  /** 列表是否已经成功定位过一次（行高已测量）：之后重新可见时只需瞬跳一次。 */
  const laidOutRef = useRef(false);
  const length = data.length;

  useEffect(() => {
    // 列表内容换了（比如搜索结果刷新）：重新定位一次，并让界面先隐藏再显示
    if (resetKey !== resetKeyRef.current) {
      resetKeyRef.current = resetKey;
      lastDoneRef.current = undefined;
      laidOutRef.current = false;
    }
    if (!active) {
      // 不可见：不滚、不标记。等重新可见时 effect 会因为 active 变化再跑一次。
      prevActiveRef.current = false;
      return;
    }
    if (isRegainingFocus(prevActiveRef.current, active)) {
      // 隐藏期间 currentSong 可能已经换了，之前的"已定位"不能再算数
      lastDoneRef.current = undefined;
    }
    prevActiveRef.current = true;

    const decision = decideLocate({
      data: dataRef.current,
      currentSongId,
      lastDoneId: lastDoneRef.current,
    });
    if (decision.kind !== 'scroll') {
      // 没有在播的歌 / 这首歌已经定位过：直接放行显示。
      // 列表里暂时没有这首歌时不标记，等数据到了（length 变化）再定位；
      // 但调用方声明「这个列表里不可能有这首歌」时（搜索别的关键词），
      // 没有可滚动的目标，必须放行，否则列表会永久停留在隐藏状态。
      if (decision.kind === 'skip' || revealWhenAbsent) {
        onPositioned?.();
      }
      return;
    }
    const {index} = decision;

    lastDoneRef.current = currentSongId;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const scroll = () => {
      try {
        listRef.current?.scrollToIndex({index, animated: false, viewPosition});
      } catch {
        // 兜底交给 makeScrollToIndexFailed
      }
    };
    // 列表还没量过行高时补两次重试；已经定位成功过（行高已知，比如切 tab 回来）
    // 就只瞬跳一次——同一位置连跳三次会白跑两次布局/绘制，700 首时肉眼可见地拖慢切换。
    const coldLayout = !laidOutRef.current;
    timers.push(setTimeout(scroll, 60));
    if (coldLayout) {
      timers.push(setTimeout(scroll, 300));
      timers.push(setTimeout(scroll, 600));
    }
    timers.push(
      setTimeout(
        () => {
          laidOutRef.current = true;
          onPositioned?.();
        },
        coldLayout ? 700 : 140,
      ),
    );
    return () => {
      timers.forEach(clearTimeout);
    };
  }, [
    active,
    currentSongId,
    length,
    listRef,
    viewPosition,
    onPositioned,
    resetKey,
    revealWhenAbsent,
  ]);
}

/**
 * 列表没有完整布局信息时 scrollToIndex 可能失败，用平均行高兜底再滚一次。
 *
 * 注意：失败回调里再调 scrollToIndex 如果仍失败会再次触发本回调，
 * 不设上限就会出现"连续闪动好几次"的现象（用户反馈）。这里按列表实例限制
 * 1 秒内最多兜底 2 次，之后就安静放弃，避免一串可见跳动。
 */
const failureState = new WeakMap<object, {count: number; at: number}>();

export function makeScrollToIndexFailed(
  listRef: React.RefObject<ScrollableIndexList | null>,
  viewPosition = 0.4,
) {
  return (info: {index: number; averageItemLength: number}) => {
    const key = listRef as unknown as object;
    const now = Date.now();
    const state = failureState.get(key);
    const count = state && now - state.at < 1000 ? state.count + 1 : 1;
    failureState.set(key, {count, at: now});
    if (count > 2) {
      return;
    }
    listRef.current?.scrollToOffset?.({
      offset: Math.max(0, info.averageItemLength * info.index),
      animated: false,
    });
    setTimeout(() => {
      listRef.current?.scrollToIndex({
        index: info.index,
        animated: false,
        viewPosition,
      });
    }, 150);
  };
}

// 只用于类型标注，避免未使用告警
export type {Song};
