import {useCallback, useRef} from 'react';
import type {FlatList} from 'react-native';
import {useFocusEffect} from '@react-navigation/native';

import type {Song} from '../types';

/**
 * 进入 / 返回带播放列表的界面时，自动把「正在播放的那首歌」滚进视野。
 *
 * 用户要求：队列页、首页、收藏、歌单等所有列表界面，打开或从播放页返回时都要定位到当前歌曲。
 * 这里用 useFocusEffect：只在界面真正获得焦点（或当前歌曲变了）时滚一次，
 * 不干扰用户在列表里的手动滚动；目标排在最前面两行时直接不动（本来就在顶部）。
 *
 * 注意 data 存进 ref：列表数组常常每次渲染都是新引用，若放进 deps，
 * useFocusEffect 会在每次重渲染时重跑，把用户刚滚到的位置又拽回当前歌曲。
 */
export function useAutoScrollToCurrent<T extends {id: string}>(
  listRef: React.RefObject<FlatList<T> | null>,
  data: T[],
  currentSongId: string | undefined,
  viewPosition = 0.4,
) {
  const dataRef = useRef(data);
  dataRef.current = data;
  // 记住上一次已经定位过的歌曲：同一首歌再次获得焦点时不再重复滚动。
  // 用户反馈：在主页/搜索/队列之间来回切页时，列表每次都被拽到当前歌曲，视觉上"闪动跳转"很明显。
  const lastScrolledIdRef = useRef<string | undefined>(undefined);

  useFocusEffect(
    useCallback(() => {
      if (!currentSongId || lastScrolledIdRef.current === currentSongId) {
        return;
      }
      const list = dataRef.current;
      if (list.length === 0) {
        return;
      }
      const index = list.findIndex(song => song.id === currentSongId);
      if (index <= 1) {
        return;
      }
      // 等一帧让列表完成布局，否则首帧 scrollToIndex 可能拿到 0 高度
      const timer = setTimeout(() => {
        lastScrolledIdRef.current = currentSongId;
        listRef.current?.scrollToIndex({index, animated: false, viewPosition});
      }, 80);
      return () => clearTimeout(timer);
    }, [currentSongId, listRef, viewPosition]),
  );
}

/**
 * FlatList 没有 getItemLayout 时 scrollToIndex 可能失败，用平均行高兜底再滚一次。
 */
export function makeScrollToIndexFailed<T>(
  listRef: React.RefObject<FlatList<T> | null>,
  viewPosition = 0.4,
) {
  return (info: {index: number; averageItemLength: number}) => {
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
    }, 120);
  };
}
