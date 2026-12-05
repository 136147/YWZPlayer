import React, {
  useCallback,
  useDeferredValue,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  ToastAndroid,
  View,
} from 'react-native';
import type {FlashListRef} from '@shopify/flash-list';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {useIsFocused, useNavigation} from '@react-navigation/native';

import type {RootStackParamList} from '../navigation/types';
import type {Song} from '../types';
import {useLibrary} from '../state/LibraryContext';
import {usePlayer} from '../state/PlayerContext';
import {useTheme} from '../theme/theme';
import {useTopAreaHeight} from '../theme/topArea';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {EmptyState, IconImage, Screen} from '../components/Common';
import searchIcon from '../assets/icons/search.png';
import closeIcon from '../assets/icons/close.png';
import {SongList} from '../components/SongList';
import {useScrollIndicator} from '../components/ScrollIndicator';
import {
  useAutoScrollToCurrent,
} from '../components/useAutoScrollToCurrent';
import {ActionSheetModal, PlaylistPickerModal} from '../components/Modals';
import {playlistAddMessage} from '../utils/playlistFeedback';

export function SearchScreen() {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const {
    sortedSongs,
    favoriteSet,
    toggleFavorite,
    playlists,
    addToPlaylist,
    createPlaylistWithSongs,
  } = useLibrary();
  const {playQueue, currentSong, pause, isPlaying} = usePlayer();
  // 搜索是 tab：在首页播放时它不可见，定位要等切回搜索页再做
  const isFocused = useIsFocused();
  const {colors, fs, isLandscape} = useTheme();
  const insets = useSafeAreaInsets();
  // 首页顶部区域实测高度：撑成同样高度后，两页的列表起点对齐
  const topAreaHeight = useTopAreaHeight();
  const {onScroll, indicator} = useScrollIndicator(colors.textDim);
  const [query, setQuery] = useState('');
  const [moreSong, setMoreSong] = useState<Song | null>(null);
  const [pickerSong, setPickerSong] = useState<Song | null>(null);
  const listRef = useRef<FlashListRef<Song>>(null);
  const inputRef = useRef<TextInput>(null);
  // 输入框靠右的「清除」按钮：清空关键词回到全部歌曲，并保持聚焦方便继续输入
  const clearQuery = useCallback(() => {
    setQuery('');
    inputRef.current?.focus();
  }, []);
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
  // revealWhenAbsent：在放 A 时搜索 B，A 永远不在结果里，定位逻辑没有可滚目标；
  // 不打开这个开关，列表就会一直隐藏——「找到 1 首」下面却全是空白（用户反馈）。
  const [revealedFor, setRevealedFor] = useState<string | null>(null);
  const revealResults = useCallback(
    () => setRevealedFor(deferredQuery),
    [deferredQuery],
  );
  useAutoScrollToCurrent(listRef, results, currentSong?.id, 0.4, {
    onPositioned: revealResults,
    resetKey: deferredQuery,
    active: isFocused,
    revealWhenAbsent: true,
  });
  const resultsRevealed = revealedFor === deferredQuery;

  // 搜索结果列表的行点击：放进 useCallback，切 tab 重渲染时 SongList 的 props 才稳定
  const handlePlay = useCallback(
    (song: Song, index: number) => {
      playQueue(
        results,
        index,
        query.trim() ? `搜索「${query.trim()}」` : '全部歌曲',
      );
      navigation.navigate('Player');
    },
    [navigation, playQueue, query, results],
  );

  return (
    <Screen>
      <View
        style={[
          styles.header,
          isLandscape && styles.headerLandscape,
          // 顶部区域高度对齐首页（首页 header 实测值），列表起点就一致
          topAreaHeight > 0 ? {minHeight: topAreaHeight} : null,
        ]}>
        {isLandscape ? (
          <View style={styles.landscapeRow}>
            <Text style={{color: colors.text, fontSize: fs(18), fontWeight: '900'}}>
              搜索
            </Text>
            <View
              style={[
                styles.inputWrap,
                styles.inputWrapLandscape,
                {backgroundColor: colors.surface, borderColor: colors.border},
              ]}>
              <TextInput
                ref={inputRef}
                value={query}
                onChangeText={setQuery}
                placeholder="歌名 / 艺术家 / 专辑 / 文件名"
                placeholderTextColor={colors.textFaint}
                autoCorrect={false}
                style={[
                  styles.inputInner,
                  styles.inputInnerLandscape,
                  {color: colors.text, fontSize: fs(13)},
                ]}
              />
              {query.length > 0 ? (
                <Pressable
                  onPress={clearQuery}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="清除搜索内容">
                  <IconImage
                    source={closeIcon}
                    size={20}
                    color={colors.textDim}
                  />
                </Pressable>
              ) : null}
            </View>
            <Text style={{color: colors.textFaint, fontSize: fs(11), marginLeft: 10}}>
              找到 {results.length} 首
            </Text>
          </View>
        ) : (
          <>
            <Text style={{color: colors.text, fontSize: fs(24), fontWeight: '900'}}>
              搜索
            </Text>
            <View
              style={[
                styles.inputWrap,
                {backgroundColor: colors.surface, borderColor: colors.border},
              ]}>
              <TextInput
                ref={inputRef}
                value={query}
                onChangeText={setQuery}
                placeholder="歌名 / 艺术家 / 专辑 / 文件名"
                placeholderTextColor={colors.textFaint}
                autoCorrect={false}
                style={[
                  styles.inputInner,
                  {color: colors.text, fontSize: fs(14)},
                ]}
              />
              {query.length > 0 ? (
                <Pressable
                  onPress={clearQuery}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="清除搜索内容">
                  <IconImage
                    source={closeIcon}
                    size={20}
                    color={colors.textDim}
                  />
                </Pressable>
              ) : null}
            </View>
            <Text style={{color: colors.textFaint, fontSize: fs(11), marginTop: 8}}>
              找到 {results.length} 首
            </Text>
          </>
        )}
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
          <SongList
            listRef={listRef}
            data={results}
            activeSongId={currentSong?.id}
            favoriteSet={favoriteSet}
            onPress={handlePlay}
            onToggleFavorite={toggleFavorite}
            onMore={setMoreSong}
            bottomInset={insets.bottom}
            onScroll={onScroll}
            keyboardShouldPersistTaps="handled"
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
            label: '制作歌词',
            hint: '进入歌词制作，并暂停当前播放',
            onPress: () => {
              if (isPlaying) {
                pause();
              }
              if (moreSong) {
                navigation.navigate('LyricsEditor', {songId: moreSong.id});
              }
            },
          },
        ]}
        onClose={() => setMoreSong(null)}
      />
      <PlaylistPickerModal
        visible={pickerSong != null}
        playlists={playlists}
        songTitle={pickerSong?.title}
        songId={pickerSong?.id}
        onPick={playlistId => {
          const song = pickerSong;
          if (song) {
            const target = playlists.find(item => item.id === playlistId);
            const result = addToPlaylist(playlistId, [song.id]);
            ToastAndroid.show(
              playlistAddMessage(target?.name ?? '歌单', result),
              ToastAndroid.SHORT,
            );
          }
          setPickerSong(null);
        }}
        onCreateAndAdd={name => {
          const song = pickerSong;
          if (song) {
            const {playlist, added} = createPlaylistWithSongs(name, [song.id]);
            ToastAndroid.show(
              playlistAddMessage(playlist.name, {added}),
              ToastAndroid.SHORT,
            );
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
    // 顶部只留 2px：内容紧贴状态栏下方（用户要求「顶部到边缘隔开 2px 就行」）
    paddingTop: 2,
    paddingBottom: 8,
  },
  headerLandscape: {
    paddingHorizontal: 16,
    paddingTop: 2,
    paddingBottom: 4,
  },
  landscapeRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  // 搜索框外框：输入框和靠右「清除」按钮同一行，按钮在框内（参照播放页「我的收藏」弹窗）
  inputWrap: {
    marginTop: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
  },
  inputWrapLandscape: {
    flex: 1,
    marginTop: 0,
    marginLeft: 12,
    borderRadius: 10,
  },
  inputInner: {
    flex: 1,
    paddingVertical: 11,
  },
  inputInnerLandscape: {
    paddingVertical: 7,
  },
});
