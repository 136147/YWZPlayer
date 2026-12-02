import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {SectionList, StyleSheet, Text, View} from 'react-native';
import type {SectionListData} from 'react-native';

import type {Song} from '../types';
import {useTheme} from '../theme/theme';
import {useScrollIndicator} from './ScrollIndicator';
import {isRegainingFocus} from '../utils/locate';

interface Section {
  title: string;
  data: Song[];
}

export function SongSectionList({
  songs,
  renderItem,
  ListHeaderComponent,
  emptyText,
  contentContainerStyle,
  sections,
  onEndReached,
  activeSongId,
  active = true,
}: {
  songs?: Song[];
  renderItem: (song: Song, index: number) => React.ReactElement;
  ListHeaderComponent?: React.ReactElement;
  emptyText?: string;
  contentContainerStyle?: object;
  sections?: Section[];
  onEndReached?: () => void;
  /** 当前播放歌曲：按艺术家分组时也要能定位过去。 */
  activeSongId?: string;
  /** 页面是否可见/聚焦：不可见时不定位、也不标记已定位（切回来会重新定位）。 */
  active?: boolean;
}) {
  const {colors, fs} = useTheme();
  const {onScroll, indicator} = useScrollIndicator(colors.textDim);
  const listRef = useRef<SectionList<Song>>(null);

  const grouped = useMemo<Section[]>(() => {
    if (sections) {
      return sections;
    }
    if (!songs || songs.length === 0) {
      return [];
    }
    const map = new Map<string, Song[]>();
    for (const song of songs) {
      const key = song.artist || '未知艺术家';
      const list = map.get(key) ?? [];
      list.push(song);
      map.set(key, list);
    }
    return Array.from(map.entries())
      .sort((a, b) => a[0].localeCompare(b[0], 'zh-Hans-CN'))
      .map(([title, data]) => ({title, data}));
  }, [songs, sections]);

  // 分组结果放进 ref：songs 常常每帧都是新数组，进 deps 会让 focus 定位反复重跑
  const groupedRef = useRef(grouped);
  groupedRef.current = grouped;
  // 同一首歌只定位一次
  const lastScrolledIdRef = useRef<string | undefined>(undefined);
  // 页面是否刚刚重新可见（用于清掉"已定位"重新滚一次）
  const prevActiveRef = useRef(active);

  // 首次定位完成前先把列表藏起来（opacity 0，仍参与布局），
  // 用户不会看到"列表自己滚过去"，只会看到一个已经在正确位置的列表。
  const [revealed, setRevealed] = useState(!activeSongId);
  const reveal = useCallback(() => setRevealed(true), []);

  useEffect(() => {
    if (!active) {
      // 不可见时 scrollToLocation 无效：不滚、不标记，等重新可见再定位
      prevActiveRef.current = false;
      return;
    }
    if (isRegainingFocus(prevActiveRef.current, active)) {
      lastScrolledIdRef.current = undefined;
    }
    prevActiveRef.current = true;
    if (!activeSongId || lastScrolledIdRef.current === activeSongId) {
      reveal();
      return;
    }
    const groups = groupedRef.current;
    let sectionIndex = -1;
    let itemIndex = -1;
    for (let s = 0; s < groups.length; s++) {
      const found = groups[s].data.findIndex(song => song.id === activeSongId);
      if (found >= 0) {
        sectionIndex = s;
        itemIndex = found;
        break;
      }
    }
    if (sectionIndex < 0) {
      lastScrolledIdRef.current = activeSongId;
      reveal();
      return;
    }

    const tryScroll = (attempt: number) => {
      try {
        listRef.current?.scrollToLocation({
          sectionIndex,
          itemIndex,
          animated: false,
          viewPosition: 0.4,
        });
        lastScrolledIdRef.current = activeSongId;
        if (attempt === 0) {
          // 再补一次：首帧行高没量好时第一次定位可能落空
          setTimeout(() => {
            try {
              listRef.current?.scrollToLocation({
                sectionIndex,
                itemIndex,
                animated: false,
                viewPosition: 0.4,
              });
            } catch {
              // ignore
            }
          }, 150);
        }
      } catch {
        // 行高还没测量，稍后重试
        if (attempt < 3) {
          setTimeout(() => tryScroll(attempt + 1), 150);
          return;
        }
        lastScrolledIdRef.current = undefined;
      }
      setTimeout(reveal, 120);
    };

    const timer = setTimeout(() => tryScroll(0), 60);
    return () => clearTimeout(timer);
  }, [active, activeSongId, grouped.length, reveal]);

  // 行 / 段头 / 空态 / 容器的引用都稳定下来：切 tab 时页面重渲染一次，
  // 但 SectionList 内部（以及它渲染的行）可以整个跳过，不跟着重算。
  const renderRow = useCallback(
    ({item, index}: {item: Song; index: number}) => renderItem(item, index),
    [renderItem],
  );
  const renderSectionHeader = useCallback(
    ({section}: {section: SectionListData<Song>}) => {
      const {title, data} = section as Section;
      return (
        <View style={[styles.header, {backgroundColor: colors.background}]}>
          <Text style={{color: colors.textDim, fontSize: fs(11), fontWeight: '700'}}>
            {title}
          </Text>
          <Text style={{color: colors.textFaint, fontSize: fs(10)}}>
            {data.length}
          </Text>
        </View>
      );
    },
    [colors.background, colors.textDim, colors.textFaint, fs],
  );
  const listEmpty = useMemo(
    () => (
      <View style={styles.empty}>
        <Text style={{color: colors.textDim, fontSize: fs(14)}}>
          {emptyText ?? '这里还没有歌曲'}
        </Text>
      </View>
    ),
    [colors.textDim, emptyText, fs],
  );
  const containerStyle = useMemo(
    () => [{paddingBottom: 24}, contentContainerStyle],
    [contentContainerStyle],
  );

  return (
    <View style={[styles.wrap, !revealed && styles.hidden]}>
      <SectionList
        ref={listRef}
        sections={grouped}
        keyExtractor={keyExtractor}
        renderItem={renderRow}
        ListHeaderComponent={ListHeaderComponent}
        ListEmptyComponent={listEmpty}
        renderSectionHeader={renderSectionHeader}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={containerStyle}
        onEndReached={onEndReached}
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={32}
      />
      {indicator}
    </View>
  );
}

const keyExtractor = (item: Song) => item.id;

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
  },
  hidden: {
    opacity: 0,
  },
  empty: {
    paddingVertical: 48,
    alignItems: 'center',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 4,
  },
});
