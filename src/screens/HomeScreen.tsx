import React, {useCallback, useRef, useState} from 'react';
import {
  FlatList,
  Linking,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type {BottomTabScreenProps} from '@react-navigation/bottom-tabs';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {useNavigation} from '@react-navigation/native';

import type {TabParamList, RootStackParamList} from '../navigation/types';
import type {Song, SortMode} from '../types';
import {useLibrary} from '../state/LibraryContext';
import {usePlayer} from '../state/PlayerContext';
import {useTheme} from '../theme/theme';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {
  EmptyState,
  IconImage,
  PrimaryButton,
  Screen,
  SectionHeader,
} from '../components/Common';
import searchIcon from '../assets/icons/search.png';
import musicNoteIcon from '../assets/icons/music_note.png';
import {SongRow} from '../components/SongRow';
import {useSongRowLayout} from '../components/rowMetrics';
import {SongSectionList} from '../components/SongSectionList';
import {useScrollIndicator} from '../components/ScrollIndicator';
import {
  makeScrollToIndexFailed,
  useAutoScrollToCurrent,
} from '../components/useAutoScrollToCurrent';
import {ActionSheetModal, PlaylistPickerModal} from '../components/Modals';

type Props = BottomTabScreenProps<TabParamList, 'Home'>;

const SORT_LABELS: Record<SortMode, string> = {
  title: '按标题',
  artist: '按艺术家分组',
  added: '按添加时间',
};

export function HomeScreen({navigation}: Props) {
  const stackNavigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const {
    songs,
    sortedSongs,
    playlists,
    favoriteSongs,
    scanning,
    scanStats,
    lastScan,
    audioPermission,
    scanError,
    scanLibrary,
    favoriteSet,
    toggleFavorite,
    createPlaylist,
    addToPlaylist,
    settings,
    updateSettings,
  } = useLibrary();
  const {playQueue, currentSong} = usePlayer();
  const {colors, fs} = useTheme();
  const insets = useSafeAreaInsets();
  const {onScroll, indicator} = useScrollIndicator(colors.textDim);
  const listRef = useRef<FlatList<Song>>(null);
  // 行高测量到之后才传 getItemLayout：列表不再逐行测量，定位一次到位
  const {getItemLayout} = useSongRowLayout();
  // 首次定位完成前先把列表藏起来：用户看到的第一帧就已经在正确位置，
  // 不会出现"列表自己滚到当前歌曲"的过程（v1.1.22 需求）。
  const [listRevealed, setListRevealed] = useState(false);
  const revealList = useCallback(() => setListRevealed(true), []);
  // 首页是 tab：从播放页返回、或从别的 tab 切回来时都要定位到正在播放的歌
  useAutoScrollToCurrent(listRef, sortedSongs, currentSong?.id, 0.4, {
    onPositioned: revealList,
  });
  const [moreSong, setMoreSong] = useState<Song | null>(null);
  const [pickerSong, setPickerSong] = useState<Song | null>(null);
  const [sortOpen, setSortOpen] = useState(false);
  const [sortMenuPos, setSortMenuPos] = useState<{top: number; right: number} | null>(
    null,
  );
  const sortRowRef = useRef<View>(null);

  const openSortMenu = useCallback(() => {
    sortRowRef.current?.measureInWindow((x, y, w, h) => {
      setSortMenuPos({top: y + h + 6, right: 16});
    });
    setSortOpen(true);
  }, []);

  const onPlay = useCallback(
    (songId: string) => {
      const index = sortedSongs.findIndex(song => song.id === songId);
      if (index >= 0) {
        playQueue(sortedSongs, index, '全部歌曲');
        stackNavigation.navigate('Player');
      }
    },
    [playQueue, sortedSongs, stackNavigation],
  );

  const header = (
    <View>
      <View style={styles.hero}>
        <Text style={{color: colors.accent, fontSize: fs(10), letterSpacing: 1.6}}>
          YWZ MUSIC
        </Text>
        <Text
          style={{
            color: colors.text,
            fontSize: fs(22),
            fontWeight: '900',
            marginTop: 2,
          }}>
          YWZPlayer
        </Text>
        <Text style={{color: colors.textDim, fontSize: fs(11.5), marginTop: 1}}>
          本地纯净播放器 · 只播放你设备里的音乐
        </Text>
      </View>

      <View style={styles.actions}>
        <View style={styles.actionsRow}>
          <Pressable
            onPress={scanLibrary}
            disabled={scanning}
            style={({pressed}) => [
              styles.actionButton,
              {
                backgroundColor: colors.accent,
                opacity: scanning ? 0.6 : pressed ? 0.85 : 1,
              },
            ]}>
            <Text style={{color: colors.onAccent, fontWeight: '800', fontSize: fs(13)}}>
              {scanning ? '扫描中…' : songs.length > 0 ? '重新扫描' : '扫描本地音频'}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => stackNavigation.navigate('Favorites')}
            style={({pressed}) => [
              styles.actionGhost,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
                opacity: pressed ? 0.8 : 1,
              },
            ]}>
            <Text style={{color: colors.text, fontWeight: '600', fontSize: fs(13)}}>
              收藏夹
            </Text>
          </Pressable>
          <Pressable
            onPress={() => stackNavigation.navigate('Queue')}
            style={({pressed}) => [
              styles.actionGhost,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
                opacity: pressed ? 0.8 : 1,
              },
            ]}>
            <Text style={{color: colors.text, fontWeight: '600', fontSize: fs(13)}}>
              播放队列
            </Text>
          </Pressable>
          <Pressable
            onPress={() => navigation.navigate('Search')}
            accessibilityRole="button"
            accessibilityLabel="搜索"
            hitSlop={6}
            style={({pressed}) => [
              styles.actionGhost,
              styles.searchButton,
              {
                backgroundColor: colors.surface,
                borderColor: colors.border,
                opacity: pressed ? 0.8 : 1,
              },
            ]}>
            <IconImage source={searchIcon} size={20} color={colors.text} />
          </Pressable>
        </View>
      </View>

      {scanError ? (
        <View style={[styles.banner, {borderColor: colors.danger}]}>
          <Text style={{color: colors.danger, fontSize: fs(12)}}>{scanError}</Text>
          {!audioPermission ? (
            <Pressable onPress={() => Linking.openSettings()} style={{marginTop: 6}}>
              <Text style={{color: colors.accent, fontSize: fs(12)}}>
                去系统设置授予权限
              </Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}

      <View ref={sortRowRef} collapsable={false}>
        <SectionHeader
          title={`全部歌曲${songs.length > 0 ? ` · ${songs.length}` : ''}`}
          actionLabel={songs.length > 0 ? `${SORT_LABELS[settings.sort]} ▾` : undefined}
          onAction={openSortMenu}
        />
      </View>
    </View>
  );

  if (songs.length === 0) {
    return (
      <Screen>
        {header}
        <EmptyState
          loading={scanning}
          icon={musicNoteIcon}
          title={scanning ? '正在扫描本地音频…' : '曲库还是空的'}
          description={
            'YWZPlayer 只扫描设备里时长大于 30 秒的音频文件，支持 MP3 / FLAC / AAC / M4A / OGG / OPUS / WAV / AIFF / MKA 等格式，视频文件不会被收录。'
          }
          actionLabel={scanning ? '扫描中…' : '扫描本地音频'}
          onAction={scanLibrary}
        />
      </Screen>
    );
  }

  const grouped = settings.sort === 'artist';
  const renderSongRow = (song: Song) => (
    <SongRow
      song={song}
      active={currentSong?.id === song.id}
      favorite={favoriteSet.has(song.id)}
      onPress={() => onPlay(song.id)}
      onToggleFavorite={() => toggleFavorite(song.id)}
      onMore={() => setMoreSong(song)}
    />
  );

  return (
    <Screen>
      {header}
      {grouped ? (
        <SongSectionList
          songs={sortedSongs}
          activeSongId={currentSong?.id}
          renderItem={song => renderSongRow(song)}
        />
      ) : (
        <View style={{flex: 1, opacity: listRevealed ? 1 : 0}}>
          <FlatList
            ref={listRef}
            data={sortedSongs}
            keyExtractor={item => item.id}
            getItemLayout={getItemLayout}
            renderItem={({item}) => renderSongRow(item)}
            contentContainerStyle={{paddingBottom: 24 + insets.bottom}}
            initialNumToRender={24}
            windowSize={7}
            showsVerticalScrollIndicator={false}
            onScroll={onScroll}
            scrollEventThrottle={32}
            onScrollToIndexFailed={makeScrollToIndexFailed(listRef)}
          />
          {indicator}
        </View>
      )}

      <Modal
        visible={sortOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setSortOpen(false)}>
        <Pressable style={{flex: 1}} onPress={() => setSortOpen(false)}>
          {sortMenuPos ? (
            <Pressable
              onPress={() => {}}
              style={[
                styles.sortMenu,
                {
                  position: 'absolute',
                  top: sortMenuPos.top,
                  right: sortMenuPos.right,
                  backgroundColor: colors.surface,
                  borderColor: colors.border,
                },
              ]}>
              {(['title', 'artist', 'added'] as SortMode[]).map(mode => {
                const active = settings.sort === mode;
                return (
                  <Pressable
                    key={mode}
                    onPress={() => {
                      updateSettings({sort: mode});
                      setSortOpen(false);
                    }}
                    style={styles.sortItem}>
                    <Text
                      style={{
                        color: active ? colors.accent : colors.text,
                        fontSize: fs(13),
                        fontWeight: active ? '700' : '500',
                      }}>
                      {SORT_LABELS[mode]}
                    </Text>
                    {active ? (
                      <Text style={{color: colors.accent, fontSize: fs(12)}}>✓</Text>
                    ) : null}
                  </Pressable>
                );
              })}
            </Pressable>
          ) : null}
        </Pressable>
      </Modal>

      <ActionSheetModal
        visible={moreSong != null}
        title={moreSong?.title}
        items={[
          {
            label: '添加到歌单',
            onPress: () => setPickerSong(moreSong),
          },
          {
            label: moreSong ? (favoriteSet.has(moreSong.id) ? '取消收藏' : '收藏') : '收藏',
            onPress: () => {
              if (moreSong) {
                toggleFavorite(moreSong.id);
              }
            },
          },
          {
            label: '打开播放页',
            onPress: () => stackNavigation.navigate('Player'),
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
  hero: {
    paddingHorizontal: 20,
    paddingTop: 12,
  },
  actions: {
    paddingHorizontal: 20,
    marginTop: 10,
  },
  actionsRow: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
    alignItems: 'center',
    gap: 6,
  },
  actionButton: {
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  actionGhost: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  searchButton: {
    width: 40,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 0,
    paddingVertical: 0,
  },
  banner: {
    marginHorizontal: 20,
    marginTop: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    padding: 12,
  },
  sortMenu: {
    minWidth: 172,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingVertical: 6,
  },
  sortItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
});
