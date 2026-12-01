import React, {useEffect, useMemo, useRef} from 'react';
import {SectionList, StyleSheet, Text, View} from 'react-native';
import {useIsFocused} from '@react-navigation/native';

import type {Song} from '../types';
import {useTheme} from '../theme/theme';
import {useScrollIndicator} from './ScrollIndicator';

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
  // 同一首歌只定位一次；切页时不重复滚动（用户反馈"闪动跳转"）
  const lastScrolledIdRef = useRef<string | undefined>(undefined);
  const isFocused = useIsFocused();

  useEffect(() => {
    if (!activeSongId || lastScrolledIdRef.current === activeSongId) {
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
    if (sectionIndex < 0 || (sectionIndex === 0 && itemIndex <= 1)) {
      return;
    }
    const scroll = () => {
      try {
        listRef.current?.scrollToLocation({
          sectionIndex,
          itemIndex,
          animated: false,
          viewPosition: 0.4,
        });
        if (isFocused) {
          lastScrolledIdRef.current = activeSongId;
        }
      } catch {
        // 首帧还没测量行高时会抛错，放弃这一次定位，下次再试
        lastScrolledIdRef.current = undefined;
      }
    };
    if (isFocused) {
      // 不可见期间已经后台定位过（lastScrolledIdRef 命中会提前 return）。
      // 走到这里说明还没定位成功：可见时做一次瞬间跳位（animated:false），
      // 不再出现"滚动过去"的过程，也不会反复闪。
      const timer = setTimeout(scroll, 80);
      return () => clearTimeout(timer);
    }
    const timer = setTimeout(scroll, 300);
    return () => clearTimeout(timer);
  }, [activeSongId, isFocused, grouped.length]);

  return (
    <View style={styles.wrap}>
      <SectionList
        ref={listRef}
        sections={grouped}
        keyExtractor={item => item.id}
        renderItem={({item, index}) => renderItem(item, index)}
        ListHeaderComponent={ListHeaderComponent}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Text style={{color: colors.textDim, fontSize: fs(14)}}>
              {emptyText ?? '这里还没有歌曲'}
            </Text>
          </View>
        }
        renderSectionHeader={({section}) => (
          <View style={[styles.header, {backgroundColor: colors.background}]}>
            <Text style={{color: colors.textDim, fontSize: fs(11), fontWeight: '700'}}>
              {section.title}
            </Text>
            <Text style={{color: colors.textFaint, fontSize: fs(10)}}>
              {section.data.length}
            </Text>
          </View>
        )}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={[{paddingBottom: 24}, contentContainerStyle]}
        onEndReached={onEndReached}
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={32}
      />
      {indicator}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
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
