import {useEffect, useRef} from 'react';
import type {FlatList} from 'react-native';

import type {Song} from '../types';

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
  listRef: React.RefObject<FlatList<T> | null>,
  data: T[],
  currentSongId: string | undefined,
  viewPosition = 0.4,
  options: {onPositioned?: () => void; resetKey?: string} = {},
) {
  const {onPositioned, resetKey} = options;
  const dataRef = useRef(data);
  dataRef.current = data;
  const lastDoneRef = useRef<string | undefined>(undefined);
  const resetKeyRef = useRef(resetKey);
  const length = data.length;

  useEffect(() => {
    // 列表内容换了（比如搜索结果刷新）：重新定位一次，并让界面先隐藏再显示
    if (resetKey !== resetKeyRef.current) {
      resetKeyRef.current = resetKey;
      lastDoneRef.current = undefined;
    }
    if (!currentSongId || lastDoneRef.current === currentSongId) {
      onPositioned?.();
      return;
    }
    const list = dataRef.current;
    const index = list.findIndex(song => song.id === currentSongId);
    if (index < 0) {
      // 曲库/搜索结果里还没有这首歌（数据可能稍后才到）：
      // 先放行显示，但**不要**标记已定位，否则数据到了也不会再滚。
      onPositioned?.();
      return;
    }
    if (index <= 1) {
      // 前两行本来就在视野里，不需要滚，直接放行显示。
      lastDoneRef.current = currentSongId;
      onPositioned?.();
      return;
    }

    lastDoneRef.current = currentSongId;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const scroll = () => {
      try {
        listRef.current?.scrollToIndex({index, animated: false, viewPosition});
      } catch {
        // 兜底交给 makeScrollToIndexFailed
      }
    };
    // 三次尝试：等布局 → 等兜底跳位后行被测量 → 再确认一次
    timers.push(setTimeout(scroll, 60));
    timers.push(setTimeout(scroll, 300));
    timers.push(setTimeout(scroll, 600));
    timers.push(setTimeout(() => onPositioned?.(), 700));
    return () => {
      timers.forEach(clearTimeout);
    };
  }, [currentSongId, length, listRef, viewPosition, onPositioned, resetKey]);
}

/**
 * FlatList 没有 getItemLayout 时 scrollToIndex 可能失败，用平均行高兜底再滚一次。
 *
 * 注意：失败回调里再调 scrollToIndex 如果仍失败会再次触发本回调，
 * 不设上限就会出现"连续闪动好几次"的现象（用户反馈）。这里按列表实例限制
 * 1 秒内最多兜底 2 次，之后就安静放弃，避免一串可见跳动。
 */
const failureState = new WeakMap<object, {count: number; at: number}>();

export function makeScrollToIndexFailed<T>(
  listRef: React.RefObject<FlatList<T> | null>,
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
    listRef.current?.scrollToOffset({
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
