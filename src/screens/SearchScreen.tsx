import React, {
  useCallback,
  useDeferredValue,
  useMemo,
  useRef,
  useState,
} from 'react';
import {FlatList, StyleSheet, Text, TextInput, View} from 'react-native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {useNavigation} from '@react-navigation/native';

import type {RootStackParamList} from '../navigation/types';
import type {Song} from '../types';
import {useLibrary} from '../state/LibraryContext';
import {usePlayer} from '../state/PlayerContext';
import {useTheme} from '../theme/theme';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {EmptyState, Screen} from '../components/Common';
import searchIcon from '../assets/icons/search.png';
import {SongRow} from '../components/SongRow';
import {useSongRowLayout} from '../components/rowMetrics';
import {useScrollIndicator} from '../components/ScrollIndicator';
import {
  makeScrollToIndexFailed,
  useAutoScrollToCurrent,
} from '../components/useAutoScrollToCurrent';
import {ActionSheetModal, PlaylistPickerModal} from '../components/Modals';

export function SearchScreen() {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const {
    sortedSongs,
    favoriteSet,
    toggleFavorite,
    playlists,
    addToPlaylist,
    createPlaylist,
  } = useLibrary();
  const {playQueue, currentSong} = usePlayer();
  const {colors, fs} = useTheme();
  const insets = useSafeAreaInsets();
  const {onScroll, indicator} = useScrollIndicator(colors.textDim);
  const [query, setQuery] = useState('');
  const [moreSong, setMoreSong] = useState<Song | null>(null);
  const [pickerSong, setPickerSong] = useState<Song | null>(null);
  const listRef = useRef<FlatList<Song>>(null);
  // 行高测量到之后才传 getItemLayout：定位不必逐行测量，滚动更稳
  const {getItemLayout} = useSongRowLayout();
  // 过滤用「延迟值」：输入框按键立即回显，几千首的全量过滤落在低优先级渲染里
  const deferredQuery = useDeferredValue(query);

  const results = useMemo(() => {
    const keyword = deferredQuery.trim().toLowerCase();
    if (!keyword) {
      return sortedSongs;
    }
    return sortedSongs.filter(song =>
      [song.title, song.artist, song.album, song.path, song.ext]
        .join(' ')
        .toLowerCase()
        .includes(keyword),
    );
  }, [deferredQuery, sortedSongs]);

  // 和首页一致：进入/返回搜索页时定位到正在播放的歌。
  // 搜索结果每变一次都先隐藏列表、定位好再显示（用户：搜索完等一下、别闪跳）。
  const [revealedFor, setRevealedFor] = useState<string | null>(null);
  const revealResults = useCallback(
    () => setRevealedFor(deferredQuery),
    [deferredQuery],
  );
  useAutoScrollToCurrent(listRef, results, currentSong?.id, 0.4, {
    onPositioned: revealResults,
    resetKey: deferredQuery,
  });
  const resultsRevealed = revealedFor === deferredQuery;

  return (
    <Screen>
      <View style={styles.header}>
        <Text style={{color: colors.text, fontSize: fs(24), fontWeight: '900'}}>
          搜索
        </Text>
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="歌名 / 艺术家 / 专辑 / 文件名"
          placeholderTextColor={colors.textFaint}
          autoCorrect={false}
          style={[
            styles.input,
            {
              color: colors.text,
              backgroundColor: colors.surface,
              borderColor: colors.border,
              fontSize: fs(14),
            },
          ]}
        />
        <Text style={{color: colors.textFaint, fontSize: fs(11), marginTop: 8}}>
          找到 {results.length} 首
        </Text>
      </View>
      {results.length === 0 ? (
        <EmptyState
          icon={searchIcon}
          title={query ? '没有找到匹配的歌曲' : '曲库为空'}
          description={
            query
              ? '试试更短的关键词，或换一个字段搜索。'
              : '先去首页扫描本地音频，再回来搜索。'
          }
        />
      ) : (
        <View style={{flex: 1, opacity: resultsRevealed ? 1 : 0}}>
          <FlatList
            ref={listRef}
            data={results}
            keyExtractor={item => item.id}
            getItemLayout={getItemLayout}
            renderItem={({item, index}) => (
              // 与首页同一套行组件与「⋯」菜单能力（收藏 / 添加到歌单 / 打开播放页）
              <SongRow
                song={item}
                active={currentSong?.id === item.id}
                favorite={favoriteSet.has(item.id)}
                onPress={() => {
                  playQueue(results, index, query.trim() ? `搜索「${query.trim()}」` : '全部歌曲');
                  navigation.navigate('Player');
                }}
                onToggleFavorite={() => toggleFavorite(item.id)}
                onMore={() => setMoreSong(item)}
              />
            )}
            contentContainerStyle={{paddingBottom: 24 + insets.bottom}}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            onScroll={onScroll}
            scrollEventThrottle={32}
            onScrollToIndexFailed={makeScrollToIndexFailed(listRef)}
          />
          {indicator}
        </View>
      )}

      <ActionSheetModal
        visible={moreSong != null}
        title={moreSong?.title}
        items={[
          {
            label: '添加到歌单',
            onPress: () => setPickerSong(moreSong),
          },
          {
            label: moreSong
              ? favoriteSet.has(moreSong.id)
                ? '取消收藏'
                : '收藏'
              : '收藏',
            onPress: () => {
              if (moreSong) {
                toggleFavorite(moreSong.id);
              }
            },
          },
          {
            label: '打开播放页',
            onPress: () => navigation.navigate('Player'),
          },
        ]}
        onClose={() => setMoreSong(null)}
      />
      <PlaylistPickerModal
        visible={pickerSong != null}
        playlists={playlists}
        songTitle={pickerSong?.title}
        onPick={playlistId => {
          if (pickerSong) {
            addToPlaylist(playlistId, [pickerSong.id]);
          }
          setPickerSong(null);
        }}
        onCreateAndAdd={name => {
          const created = createPlaylist(name);
          if (pickerSong) {
            addToPlaylist(created.id, [pickerSong.id]);
          }
          setPickerSong(null);
        }}
        onClose={() => setPickerSong(null)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    paddingHorizontal: 20,
    paddingTop: 22,
    paddingBottom: 8,
  },
  input: {
    marginTop: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
});
