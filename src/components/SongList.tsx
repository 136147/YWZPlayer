import React, {memo, useCallback, useMemo} from 'react';
import {type NativeScrollEvent, type NativeSyntheticEvent} from 'react-native';
import {FlashList, type FlashListRef} from '@shopify/flash-list';

import type {Song} from '../types';
import {SongRow} from './SongRow';

export interface SongListProps {
  /** 数据源（外层要保证引用稳定，通常来自 state/memo）。 */
  data: Song[];
  listRef: React.RefObject<FlashListRef<Song> | null>;
  /** 正在播放的歌曲 id：只有它变化时才需要重算行。 */
  activeSongId?: string;
  favoriteSet: ReadonlySet<string>;
  onPress: (song: Song, index: number) => void;
  onToggleFavorite: (songId: string) => void;
  onMore: (song: Song) => void;
  bottomInset: number;
  onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  keyboardShouldPersistTaps?: 'always' | 'never' | 'handled';
}

const keyExtractor = (item: Song) => item.id;
const SCROLL_EVENT_THROTTLE = 32;

/**
 * 歌曲列表（首页「全部歌曲」/ 搜索结果共用）。
 *
 * 为什么要单独抽成 memo 组件：底栏 4 个 tab 是常驻挂载的（`lazy:false`），
 * 切换 tab 时首页/搜索页会因焦点变化各重渲染一次；如果列表直接写在页面里，
 * 每次切 tab 都会连带把 FlashList 内部和可见行重算一遍——700 首时这是切换
 * 卡顿的主要来源。这里把 renderItem / keyExtractor / contentContainerStyle
 * 全部稳定下来，再用 `memo` 顶住父组件的重渲染，切 tab 时列表子树一次都不重渲染。
 */
export const SongList = memo(function SongList({
  data,
  listRef,
  activeSongId,
  favoriteSet,
  onPress,
  onToggleFavorite,
  onMore,
  bottomInset,
  onScroll,
  keyboardShouldPersistTaps,
}: SongListProps) {
  const renderItem = useCallback(
    ({item, index}: {item: Song; index: number}) => (
      <SongRow
        song={item}
        active={activeSongId === item.id}
        favorite={favoriteSet.has(item.id)}
        onPress={() => onPress(item, index)}
        onToggleFavorite={() => onToggleFavorite(item.id)}
        onMore={() => onMore(item)}
      />
    ),
    [activeSongId, favoriteSet, onMore, onPress, onToggleFavorite],
  );

  const contentContainerStyle = useMemo(
    () => ({paddingBottom: 24 + bottomInset}),
    [bottomInset],
  );

  return (
    <FlashList
      ref={listRef}
      data={data}
      keyExtractor={keyExtractor}
      renderItem={renderItem}
      contentContainerStyle={contentContainerStyle}
      keyboardShouldPersistTaps={keyboardShouldPersistTaps}
      showsVerticalScrollIndicator={false}
      onScroll={onScroll}
      scrollEventThrottle={SCROLL_EVENT_THROTTLE}
    />
  );
});
