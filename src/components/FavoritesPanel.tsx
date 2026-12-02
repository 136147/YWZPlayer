import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Pressable, StyleSheet, TextInput, View} from 'react-native';
import {FlashList, type FlashListRef} from '@shopify/flash-list';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import type {Song} from '../types';
import {useLibrary} from '../state/LibraryContext';
import {usePlayer} from '../state/PlayerContext';
import {useTheme} from '../theme/theme';
import heartOutlineIcon from '../assets/icons/heart_outline.png';
import searchIcon from '../assets/icons/search.png';
import closeIcon from '../assets/icons/close.png';
import {EmptyState, IconImage} from './Common';
import {SongRow} from './SongRow';
import {useScrollIndicator} from './ScrollIndicator';
import {useAutoScrollToCurrent} from './useAutoScrollToCurrent';

/**
 * 收藏列表主体：页面（FavoritesScreen）和播放页抽屉（PlayerDrawer）共用。
 * 只负责列表 / 搜索 / 定位 / 收藏切换；点歌后的行为（播放、跳播放页或关抽屉）由父级 onPlay 决定。
 */
export function FavoritesPanel({
  active,
  searchOpen,
  onRequestCloseSearch,
  onPlay,
}: {
  /** 容器可见（页面聚焦或抽屉打开）时才自动定位 */
  active: boolean;
  searchOpen: boolean;
  onRequestCloseSearch: () => void;
  /** 参数是歌曲在完整收藏列表里的下标（搜索过滤后列表下标会变） */
  onPlay: (index: number) => void;
}) {
  const {favoriteSongs, favoriteSet, toggleFavorite} = useLibrary();
  const {currentSong} = usePlayer();
  const {colors, fs} = useTheme();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!searchOpen) {
      setQuery('');
    }
  }, [searchOpen]);

  const closeSearch = () => {
    setQuery('');
    onRequestCloseSearch();
  };

  const keyword = query.trim().toLowerCase();
  const rows = useMemo(() => {
    if (!keyword) {
      return favoriteSongs;
    }
    return favoriteSongs.filter(song =>
      [song.title, song.artist, song.album].some(value =>
        (value ?? '').toLowerCase().includes(keyword),
      ),
    );
  }, [favoriteSongs, keyword]);

  const {onScroll, indicator} = useScrollIndicator(colors.textDim);
  const listRef = useRef<FlashListRef<Song>>(null);
  useAutoScrollToCurrent(listRef, favoriteSongs, currentSong?.id, 0.4, {active});

  if (favoriteSongs.length === 0) {
    return (
      <EmptyState
        icon={heartOutlineIcon}
        title="还没有收藏的歌曲"
        description="在歌曲列表或播放页点击 ♡ 即可收藏，收藏的歌曲会集中显示在这里。"
      />
    );
  }

  return (
    <View style={{flex: 1}}>
      {searchOpen ? (
        <View
          style={[
            styles.searchRow,
            {backgroundColor: colors.surface, borderColor: colors.border},
          ]}>
          <TextInput
            value={query}
            onChangeText={setQuery}
            autoFocus
            placeholder="搜索收藏的歌曲 / 歌手 / 专辑"
            placeholderTextColor={colors.textFaint}
            returnKeyType="search"
            selectionColor={colors.accent}
            style={[styles.searchInput, {color: colors.text, fontSize: fs(14)}]}
          />
          <Pressable onPress={closeSearch} hitSlop={8}>
            <IconImage source={closeIcon} size={20} color={colors.textDim} />
          </Pressable>
        </View>
      ) : null}

      <FlashList
        ref={listRef}
        data={rows}
        keyExtractor={item => item.id}
        renderItem={({item, index}) => {
          // 搜索过滤后列表下标会变，播放必须用原收藏列表里的下标
          const songIndex = favoriteSongs.findIndex(song => song.id === item.id);
          return (
            <SongRow
              song={item}
              showIndex
              index={index}
              favorite={favoriteSet.has(item.id)}
              active={currentSong?.id === item.id}
              onPress={() => onPlay(Math.max(0, songIndex))}
              onToggleFavorite={() => toggleFavorite(item.id)}
            />
          );
        }}
        contentContainerStyle={{paddingBottom: 24 + insets.bottom}}
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={32}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <EmptyState
            icon={searchIcon}
            title="没有匹配的歌曲"
            description="换个关键词试试，或清空搜索框查看全部收藏。"
          />
        }
      />
      {indicator}
    </View>
  );
}

const styles = StyleSheet.create({
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 14,
    marginBottom: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 9,
  },
});
