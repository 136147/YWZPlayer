import {useEffect, useRef} from 'react';
import type {FlatList} from 'react-native';
import {useIsFocused} from '@react-navigation/native';

import type {Song} from '../types';

/**
 * 进入 / 返回带播放列表的界面时，自动把「正在播放的那首歌」滚进视野。
 *
 * 用户要求：队列页、首页、收藏、歌单等所有列表界面都要定位到当前歌曲，
 * 但**不要在切换页面时看到滚动**——所以：
 * - 界面不可见（被切走 / 在播放页后面）期间，歌曲变了就"后台"滚好，
 *   等用户切回来时列表已经在正确位置，看不到任何滚动动作；
 * - 界面可见时仍兜底滚一次（数据晚到、后台那次没滚成时生效）；
 * - 同一首歌只处理一次：来回切页不再重复滚动（用户反馈的"闪动跳转"）。
 *
 * 注意 data 存进 ref：列表数组常常每次渲染都是新引用，若放进 deps，
 * effect 会在每次重渲染时重跑，把用户刚滚到的位置又拽回当前歌曲。
 */
export function useAutoScrollToCurrent<T extends {id: string}>(
  listRef: React.RefObject<FlatList<T> | null>,
  data: T[],
  currentSongId: string | undefined,
  viewPosition = 0.4,
  options: {visibleScroll?: boolean} = {},
) {
  const {visibleScroll = true} = options;
  const dataRef = useRef(data);
  dataRef.current = data;
  const lastDoneRef = useRef<string | undefined>(undefined);
  const isFocused = useIsFocused();
  const length = data.length;

  useEffect(() => {
    if (!currentSongId || lastDoneRef.current === currentSongId) {
      return;
    }
    const list = dataRef.current;
    if (list.length === 0) {
      return;
    }
    const index = list.findIndex(song => song.id === currentSongId);
    if (index <= 1) {
      lastDoneRef.current = currentSongId;
      return;
    }

    const scroll = () => {
      listRef.current?.scrollToIndex({index, animated: false, viewPosition});
    };

    if (!isFocused) {
      // 后台定位：界面不可见时直接滚，切回来看不到滚动过程。
      // 这里不写 lastDone：万一隐藏时列表没量好没滚成，切回来还能兜底滚一次。
      const timer = setTimeout(scroll, 300);
      return () => clearTimeout(timer);
    }

    if (!visibleScroll) {
      // 对于常驻 Tab（首页/搜索），可见时绝不滚动：只允许在不可见期间后台定位，
      // 否则冷启动当前歌曲靠后时，一进首页就会看到列表自己滚下去。
      return;
    }

    // 可见时兜底：等一帧让列表完成布局
    const timer = setTimeout(() => {
      scroll();
      lastDoneRef.current = currentSongId;
    }, 80);
    return () => clearTimeout(timer);
  }, [currentSongId, isFocused, length, listRef, viewPosition, visibleScroll]);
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
