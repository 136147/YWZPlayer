import React, {useCallback, useRef, useState} from 'react';
import {
  Linking,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  ToastAndroid,
  View,
} from 'react-native';
import type {FlashListRef} from '@shopify/flash-list';
import type {BottomTabScreenProps} from '@react-navigation/bottom-tabs';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {useIsFocused, useNavigation} from '@react-navigation/native';

import type {TabParamList, RootStackParamList} from '../navigation/types';
import type {Song} from '../types';
import {useLibrary} from '../state/LibraryContext';
import {usePlayer} from '../state/PlayerContext';
import {useTheme} from '../theme/theme';
import {reportTopAreaHeight} from '../theme/topArea';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {
  EmptyState,
  IconImage,
  Screen,
  SectionHeader,
} from '../components/Common';
import searchIcon from '../assets/icons/search.png';
import musicNoteIcon from '../assets/icons/music_note.png';
import {SongRow} from '../components/SongRow';
import {SongList} from '../components/SongList';
import {SongSectionList} from '../components/SongSectionList';
import type {SectionGroupBy} from '../components/SongSectionList';
import {useScrollIndicator} from '../components/ScrollIndicator';
import {
  useAutoScrollToCurrent,
} from '../components/useAutoScrollToCurrent';
import {ActionSheetModal, PlaylistPickerModal} from '../components/Modals';
import {playlistAddMessage} from '../utils/playlistFeedback';
import {SORT_OPTIONS, sortMenuLabel} from '../utils/sort';

type Props = BottomTabScreenProps<TabParamList, 'Home'>;

export function HomeScreen({navigation}: Props) {
  const stackNavigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const {
    songs,
    sortedSongs,
    playlists,
    scanning,
    audioPermission,
    scanError,
    storageError,
    scanLibrary,
    favoriteSet,
    toggleFavorite,
    createPlaylistWithSongs,
    addToPlaylist,
    settings,
    updateSettings,
  } = useLibrary();
  const {playQueue, currentSong, pause, isPlaying} = usePlayer();
  // 首页是 tab：切走时页面仍挂载，此时 scrollToIndex 不生效，必须等重新可见再定位
  const isFocused = useIsFocused();
  const {colors, fs, isLandscape} = useTheme();
  const insets = useSafeAreaInsets();
  const {onScroll, indicator} = useScrollIndicator(colors.textDim);
  const listRef = useRef<FlashListRef<Song>>(null);
  // 首次定位完成前先把列表藏起来：用户看到的第一帧就已经在正确位置，
  // 不会出现"列表自己滚到当前歌曲"的过程（v1.1.22 需求）。
  const [listRevealed, setListRevealed] = useState(false);
  const revealList = useCallback(() => setListRevealed(true), []);
  // 首页是 tab：从播放页返回、或从别的 tab 切回来时都要定位到正在播放的歌
  useAutoScrollToCurrent(listRef, sortedSongs, currentSong?.id, 0.4, {
    onPositioned: revealList,
    active: isFocused,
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

  const playSong = useCallback(
    (song: Song) => {
      const index = sortedSongs.findIndex(item => item.id === song.id);
      if (index >= 0) {
        playQueue(sortedSongs, index, '全部歌曲');
        stackNavigation.navigate('Player');
      }
    },
    [playQueue, sortedSongs, stackNavigation],
  );

  // 行组件与回调都保持引用稳定：切 tab 时首页会重渲染一次，
  // 稳定之后 SongList（memo）与 SongSectionList 的列表子树不会跟着重渲染。
  const renderSongRow = useCallback(
    (song: Song) => (
      <SongRow
        song={song}
        active={currentSong?.id === song.id}
        favorite={favoriteSet.has(song.id)}
        onPress={() => playSong(song)}
        onToggleFavorite={() => toggleFavorite(song.id)}
        onMore={() => setMoreSong(song)}
      />
    ),
    [currentSong?.id, favoriteSet, playSong, toggleFavorite],
  );

  const onPressSong = useCallback((song: Song) => playSong(song), [playSong]);

  const header = (
    <View
      onLayout={event => reportTopAreaHeight(event.nativeEvent.layout.height)}>
      <View style={[styles.hero, isLandscape && styles.heroLandscape]}>
        <View style={styles.brandRow}>
          <Text style={{color: colors.accent, fontSize: fs(10), letterSpacing: 1.6}}>
            YWZ MUSIC
          </Text>
          <Text
            style={{
              color: colors.text,
              fontSize: fs(isLandscape ? 18 : 22),
              fontWeight: '900',
              marginLeft: isLandscape ? 8 : 0,
              marginTop: isLandscape ? 0 : 2,
            }}>
            YWZPlayer
          </Text>
        </View>
        {!isLandscape ? (
          <Text style={{color: colors.textDim, fontSize: fs(11.5), marginTop: 1}}>
            本地纯净播放器 · 只播放你设备里的音乐
          </Text>
        ) : null}
      </View>

      {storageError ? (
        <Text
          style={{
            color: colors.text,
            backgroundColor: colors.surface,
            borderColor: colors.border,
            borderWidth: 1,
            borderRadius: 10,
            paddingHorizontal: 12,
            paddingVertical: 8,
            marginTop: 10,
            fontSize: fs(11.5),
            lineHeight: 16,
          }}>
          ⚠ {storageError}
        </Text>
      ) : null}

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
          actionLabel={songs.length > 0 ? `${sortMenuLabel(settings.sort)} ▾` : undefined}
          onAction={openSortMenu}
          style={styles.sortHeader}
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

  // 艺术家 / 专辑两种排序都用分段列表：专辑段头下再显歌手，同名专辑不会混淆
  const groupBy: SectionGroupBy | null =
    settings.sort === 'artist' ? 'artist' : settings.sort === 'album' ? 'album' : null;

  return (
    <Screen>
      {header}
      {groupBy ? (
        <SongSectionList
          songs={sortedSongs}
          groupBy={groupBy}
          activeSongId={currentSong?.id}
          active={isFocused}
          renderItem={renderSongRow}
        />
      ) : (
        <View style={{flex: 1, opacity: listRevealed ? 1 : 0}}>
          <SongList
            listRef={listRef}
            data={sortedSongs}
            activeSongId={currentSong?.id}
            favoriteSet={favoriteSet}
            onPress={onPressSong}
            onToggleFavorite={toggleFavorite}
            onMore={setMoreSong}
            bottomInset={insets.bottom}
            onScroll={onScroll}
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
              {SORT_OPTIONS.map(option => {
                const active = settings.sort === option.value;
                return (
                  <Pressable
                    key={option.value}
                    onPress={() => {
                      updateSettings({sort: option.value});
                      setSortOpen(false);
                    }}
                    style={styles.sortItem}>
                    <Text
                      style={{
                        color: active ? colors.accent : colors.text,
                        fontSize: fs(13),
                        fontWeight: active ? '700' : '500',
                      }}>
                      {option.menuLabel}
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
            label: '制作歌词',
            hint: '进入歌词制作，并暂停当前播放',
            onPress: () => {
              if (isPlaying) {
                pause();
              }
              if (moreSong) {
                stackNavigation.navigate('LyricsEditor', {songId: moreSong.id});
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
  hero: {
    paddingHorizontal: 20,
    // 顶部只留 2px，内容紧贴状态栏下方（用户要求「顶部到边缘隔开 2px」）
    paddingTop: 2,
  },
  heroLandscape: {
    paddingHorizontal: 16,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  actions: {
    paddingHorizontal: 20,
    // 顶部按钮紧贴「本地纯净播放器」副标题（用户要求缩小间距）
    marginTop: 4,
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
  sortHeader: {
    // 「全部歌曲」与顶部按钮之间只留 4px
    paddingTop: 4,
  },
});
