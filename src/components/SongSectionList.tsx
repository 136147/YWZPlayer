import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {SectionList, StyleSheet, Text, View} from 'react-native';
import type {SectionListData} from 'react-native';

import type {Song} from '../types';
import {useTheme} from '../theme/theme';
import {useScrollIndicator} from './ScrollIndicator';
import {isRegainingFocus} from '../utils/locate';

interface Section {
  title: string;
  /** 段头副标题：按专辑分组时显示歌手，避免不同歌手的同名专辑混在一起看不出区别 */
  subtitle?: string;
  data: Song[];
}

/** 分段维度：艺术家（默认）或专辑 */
export type SectionGroupBy = 'artist' | 'album';

const UNKNOWN_ARTIST = '未知艺术家';
const UNKNOWN_ALBUM = '未知专辑';

export function SongSectionList({
  songs,
  renderItem,
  ListHeaderComponent,
  emptyText,
  contentContainerStyle,
  sections,
  groupBy = 'artist',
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
  /** 未传 sections 时按哪个字段分组，默认艺术家 */
  groupBy?: SectionGroupBy;
  onEndReached?: () => void;
  /** 当前播放歌曲：分组列表也要能定位过去。 */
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
    if (groupBy === 'album') {
      // 专辑用 albumId 做 key（MediaStore 里每张专辑唯一），没有 albumId 时退回
      // 「歌手 + 专辑名」，避免两位歌手的同名专辑被并成一段。
      const map = new Map<string, {title: string; artists: Set<string>; data: Song[]}>();
      for (const song of songs) {
        const album = song.album || UNKNOWN_ALBUM;
        const key = song.albumId ? `id:${song.albumId}` : `name:${song.artist}|${album}`;
        let entry = map.get(key);
        if (!entry) {
          entry = {title: album, artists: new Set<string>(), data: []};
          map.set(key, entry);
        }
        entry.data.push(song);
        if (song.artist) {
          entry.artists.add(song.artist);
        }
      }
      return Array.from(map.values())
        .map(entry => {
          const artists = Array.from(entry.artists).sort((a, b) =>
            a.localeCompare(b, 'zh-Hans-CN'),
          );
          return {
            title: entry.title,
            subtitle:
              artists.length === 0
                ? UNKNOWN_ARTIST
                : artists.length === 1
                  ? artists[0]
                  : `${artists[0]} 等 ${artists.length} 位歌手`,
            data: entry.data,
          };
        })
        .sort(
          (a, b) =>
            a.title.localeCompare(b.title, 'zh-Hans-CN') ||
            (a.subtitle ?? '').localeCompare(b.subtitle ?? '', 'zh-Hans-CN'),
        );
    }
    const map = new Map<string, Song[]>();
    for (const song of songs) {
      const key = song.artist || UNKNOWN_ARTIST;
      const list = map.get(key) ?? [];
      list.push(song);
      map.set(key, list);
    }
    return Array.from(map.entries())
      .sort((a, b) => a[0].localeCompare(b[0], 'zh-Hans-CN'))
      .map(([title, data]) => ({title, data}));
  }, [songs, sections, groupBy]);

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
      const {title, subtitle, data} = section as Section;
      return (
        <View style={[styles.header, {backgroundColor: colors.background}]}>
          <View style={styles.headerText}>
            <Text
              numberOfLines={1}
              style={{color: colors.textDim, fontSize: fs(11), fontWeight: '700'}}>
              {title}
            </Text>
            {subtitle ? (
              <Text
                numberOfLines={1}
                style={{color: colors.textFaint, fontSize: fs(10), marginTop: 1}}>
                {subtitle}
              </Text>
            ) : null}
          </View>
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
  headerText: {
    flex: 1,
    paddingRight: 12,
  },
});
