import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Pressable, StyleSheet, TextInput, View} from 'react-native';
import {FlashList, type FlashListRef} from '@shopify/flash-list';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import type {Song} from '../types';
import {usePlayer} from '../state/PlayerContext';
import {useTheme} from '../theme/theme';
import queueMusicIcon from '../assets/icons/queue_music.png';
import searchIcon from '../assets/icons/search.png';
import closeIcon from '../assets/icons/close.png';
import {EmptyState, IconImage} from './Common';
import {SongRow} from './SongRow';
import {useScrollIndicator} from './ScrollIndicator';
import {ActionSheetModal} from './Modals';
import {useAutoScrollToCurrent} from './useAutoScrollToCurrent';

interface QueueRow {
  /** 歌曲 id（与 song.id 相同，供自动定位使用） */
  id: string;
  song: Song;
  /** 在原始队列里的下标，播放时必须用它 */
  index: number;
}

/**
 * 播放队列列表主体：页面（QueueScreen）和播放页抽屉（PlayerDrawer）共用。
 * 清空队列按钮由父级头部提供；这里只负责列表 / 搜索 / 定位 / 单曲移除。
 */
export function QueuePanel({
  active,
  searchOpen,
  onRequestCloseSearch,
  onPlay,
}: {
  /** 容器可见（页面聚焦或抽屉打开）时才自动定位 */
  active: boolean;
  searchOpen: boolean;
  onRequestCloseSearch: () => void;
  /** 参数是歌曲在原始队列里的下标 */
  onPlay: (index: number) => void;
}) {
  const {queue, currentSong, removeFromQueue} = usePlayer();
  const {colors, fs} = useTheme();
  const insets = useSafeAreaInsets();
  const [selected, setSelected] = useState<Song | null>(null);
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
  const rows = useMemo<QueueRow[]>(() => {
    const all = queue.map((song, index) => ({id: song.id, song, index}));
    if (!keyword) {
      return all;
    }
    return all.filter(({song}) =>
      [song.title, song.artist, song.album].some(value =>
        (value ?? '').toLowerCase().includes(keyword),
      ),
    );
  }, [queue, keyword]);

  const {onScroll, indicator} = useScrollIndicator(colors.textDim);
  const listRef = useRef<FlashListRef<QueueRow>>(null);
  useAutoScrollToCurrent(listRef, rows, currentSong?.id, 0.4, {active});

  if (queue.length === 0) {
    return (
      <EmptyState
        icon={queueMusicIcon}
        title="队列是空的"
        description="从首页、搜索或歌单里点一首歌就开始播放，之后这里会显示播放顺序。"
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
            placeholder="搜索队列里的歌曲 / 歌手 / 专辑"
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
        keyExtractor={row => `${row.song.id}-${row.index}`}
        renderItem={({item: row}) => (
          <SongRow
            song={row.song}
            showIndex
            index={row.index}
            active={currentSong?.id === row.song.id}
            playing={currentSong?.id === row.song.id}
            onPress={() => onPlay(row.index)}
            onMore={() => setSelected(row.song)}
          />
        )}
        contentContainerStyle={{paddingBottom: 24 + insets.bottom}}
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={32}
        ListEmptyComponent={
          <EmptyState
            icon={searchIcon}
            title="没有匹配的歌曲"
            description="换个关键词试试，或清空搜索框查看全部队列。"
          />
        }
        keyboardShouldPersistTaps="handled"
      />
      {indicator}

      <ActionSheetModal
        visible={!!selected}
        title={selected?.title}
        onClose={() => setSelected(null)}
        items={[
          {
            label: '从队列移除',
            tone: 'danger',
            onPress: () => {
              if (!selected) {
                return;
              }
              const queueIndex = queue.findIndex(song => song.id === selected.id);
              if (queueIndex >= 0) {
                removeFromQueue(queueIndex);
              }
            },
          },
        ]}
      />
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
