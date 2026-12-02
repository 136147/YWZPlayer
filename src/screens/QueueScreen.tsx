import React, {useMemo, useRef, useState} from 'react';
import {
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {FlashList, type FlashListRef} from '@shopify/flash-list';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {useIsFocused} from '@react-navigation/native';

import type {Song} from '../types';
import type {RootStackParamList} from '../navigation/types';
import {usePlayer} from '../state/PlayerContext';
import {useTheme} from '../theme/theme';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import arrowBackIcon from '../assets/icons/arrow_back.png';
import queueMusicIcon from '../assets/icons/queue_music.png';
import searchIcon from '../assets/icons/search.png';
import closeIcon from '../assets/icons/close.png';
import {EmptyState, IconButton, IconImage, Screen} from '../components/Common';
import {SongRow} from '../components/SongRow';
import {useScrollIndicator} from '../components/ScrollIndicator';
import {ActionSheetModal} from '../components/Modals';
import {
  useAutoScrollToCurrent,
} from '../components/useAutoScrollToCurrent';

type Props = NativeStackScreenProps<RootStackParamList, 'Queue'>;

interface QueueRow {
  /** 歌曲 id（与 song.id 相同，供自动定位使用） */
  id: string;
  song: Song;
  /** 在原始队列里的下标，播放时必须用它 */
  index: number;
}

export function QueueScreen({navigation}: Props) {
  const {
    queue,
    currentSong,
    playQueue,
    removeFromQueue,
    clearPlayback,
  } = usePlayer();
  const {colors, fs} = useTheme();
  const insets = useSafeAreaInsets();
  const {onScroll, indicator} = useScrollIndicator(colors.textDim);
  const [selected, setSelected] = useState<Song | null>(null);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const listRef = useRef<FlashListRef<QueueRow>>(null);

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

  const isFocused = useIsFocused();
  useAutoScrollToCurrent(listRef, rows, currentSong?.id, 0.4, {active: isFocused});

  const confirmClear = () => {
    Alert.alert(
      '清空播放列表',
      '清空后播放队列里的歌曲都会被移除，当前播放也会停止。确定要清空吗？',
      [
        {text: '取消', style: 'cancel'},
        {
          text: '清空',
          style: 'destructive',
          onPress: () => {
            clearPlayback();
            navigation.goBack();
          },
        },
      ],
    );
  };

  const closeSearch = () => {
    setSearchOpen(false);
    setQuery('');
  };

  return (
    <Screen>
      <View style={styles.header}>
        <IconButton icon={arrowBackIcon} onPress={() => navigation.goBack()} size={40} />
        <View style={{flex: 1}}>
          <Text style={{color: colors.text, fontSize: fs(18), fontWeight: '800'}}>
            播放队列
          </Text>
          <Text style={{color: colors.textDim, fontSize: fs(11), marginTop: 2}}>
            {keyword ? `${rows.length} / ${queue.length} 首` : `共 ${queue.length} 首`}
          </Text>
        </View>
        {queue.length > 0 ? (
          <IconButton
            icon={searchIcon}
            onPress={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
            size={38}
          />
        ) : null}
        {queue.length > 0 ? (
          <Pressable
            onPress={confirmClear}
            style={({pressed}) => [
              styles.clearButton,
              {
                borderColor: colors.border,
                backgroundColor: pressed ? colors.surfaceHigh : 'transparent',
              },
            ]}>
            <Text style={{color: colors.textDim, fontSize: fs(12)}}>清空队列</Text>
          </Pressable>
        ) : null}
      </View>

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

      {queue.length === 0 ? (
        <EmptyState
          icon={queueMusicIcon}
          title="队列是空的"
          description="从首页、搜索或歌单里点一首歌就开始播放，之后这里会显示播放顺序。"
        />
      ) : (
        <View style={{flex: 1}}>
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
                onPress={() => {
                  playQueue(queue, row.index, '播放队列');
                  navigation.navigate('Player');
                }}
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
        </View>
      )}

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
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingTop: 2,
    paddingBottom: 6,
  },
  clearButton: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
    marginRight: 12,
    marginLeft: 4,
  },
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
