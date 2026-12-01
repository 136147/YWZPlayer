import React, {useMemo} from 'react';
import {SectionList, StyleSheet, Text, View} from 'react-native';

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
}: {
  songs?: Song[];
  renderItem: (song: Song, index: number) => React.ReactElement;
  ListHeaderComponent?: React.ReactElement;
  emptyText?: string;
  contentContainerStyle?: object;
  sections?: Section[];
  onEndReached?: () => void;
}) {
  const {colors, fs} = useTheme();
  const {onScroll, indicator} = useScrollIndicator(colors.textDim);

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

  return (
    <View style={styles.wrap}>
      <SectionList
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
