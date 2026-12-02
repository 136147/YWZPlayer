import React, {useMemo, useRef, useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {FlashList, type FlashListRef} from '@shopify/flash-list';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {useIsFocused} from '@react-navigation/native';

import type {Song} from '../types';
import type {RootStackParamList} from '../navigation/types';
import {useLibrary} from '../state/LibraryContext';
import {usePlayer} from '../state/PlayerContext';
import {useTheme} from '../theme/theme';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {formatCount, totalDurationMs, formatDurationHuman} from '../utils/format';
import arrowBackIcon from '../assets/icons/arrow_back.png';
import libraryMusicIcon from '../assets/icons/library_music.png';
import musicNoteIcon from '../assets/icons/music_note.png';
import {EmptyState, IconButton, Screen} from '../components/Common';
import {SongRow} from '../components/SongRow';
import {useScrollIndicator} from '../components/ScrollIndicator';
import {
  useAutoScrollToCurrent,
} from '../components/useAutoScrollToCurrent';
import {ActionSheetModal} from '../components/Modals';

type Props = NativeStackScreenProps<RootStackParamList, 'PlaylistDetail'>;

export function PlaylistDetailScreen({navigation, route}: Props) {
  const {playlistId} = route.params;
  const {
    playlists,
    songsOfPlaylist,
    removeFromPlaylist,
    favoriteSet,
    toggleFavorite,
  } = useLibrary();
  const {playQueue, currentSong} = usePlayer();
  const {colors, fs} = useTheme();
  const insets = useSafeAreaInsets();
  const {onScroll, indicator} = useScrollIndicator(colors.textDim);
  const [selected, setSelected] = useState<Song | null>(null);

  const playlist = playlists.find(item => item.id === playlistId);
  const songs = useMemo(() => songsOfPlaylist(playlistId), [playlistId, songsOfPlaylist]);
  const listRef = useRef<FlashListRef<Song>>(null);
  const isFocused = useIsFocused();
  useAutoScrollToCurrent(listRef, songs, currentSong?.id, 0.4, {active: isFocused});

  if (!playlist) {
    return (
      <Screen>
        <View style={styles.header}>
          <IconButton icon={arrowBackIcon} onPress={() => navigation.goBack()} size={40} />
        </View>
        <EmptyState icon={libraryMusicIcon} title="歌单不存在或已被删除" />
      </Screen>
    );
  }

  return (
    <Screen>
      <View style={styles.header}>
        <IconButton icon={arrowBackIcon} onPress={() => navigation.goBack()} size={40} />
        <View style={{flex: 1, marginLeft: 4}}>
          <Text
            numberOfLines={1}
            style={{color: colors.text, fontSize: fs(18), fontWeight: '800'}}>
            {playlist.name}
          </Text>
          <Text style={{color: colors.textDim, fontSize: fs(11), marginTop: 2}}>
            {formatCount(songs.length)} 首 · {formatDurationHuman(totalDurationMs(songs))}
          </Text>
        </View>
        {songs.length > 0 ? (
          <Pressable
            onPress={() => {
              playQueue(songs, 0, `歌单：${playlist.name}`);
              navigation.navigate('Player');
            }}
            style={({pressed}) => [
              styles.playAll,
              {backgroundColor: colors.accent, opacity: pressed ? 0.85 : 1},
            ]}>
            <Text style={{color: colors.onAccent, fontWeight: '800', fontSize: fs(12)}}>
              ▶ 播放全部
            </Text>
          </Pressable>
        ) : null}
      </View>

      {songs.length === 0 ? (
        <EmptyState
          icon={musicNoteIcon}
          title="歌单里还没有歌曲"
          description="在首页或搜索页点击歌曲右侧的「⋯」，选择「添加到歌单」即可把歌加进来。"
        />
      ) : (
        <View style={{flex: 1}}>
          <FlashList
            ref={listRef}
            data={songs}
            keyExtractor={item => item.id}
            renderItem={({item, index}) => (
              <SongRow
                song={item}
                showIndex
                index={index}
                favorite={favoriteSet.has(item.id)}
                active={currentSong?.id === item.id}
                onPress={() => {
                  playQueue(songs, index, `歌单：${playlist.name}`);
                  navigation.navigate('Player');
                }}
                onToggleFavorite={() => toggleFavorite(item.id)}
                onMore={() => setSelected(item)}
              />
            )}
            contentContainerStyle={{paddingBottom: 24 + insets.bottom}}
            showsVerticalScrollIndicator={false}
            onScroll={onScroll}
            scrollEventThrottle={32}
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
            label: '从歌单移除',
            tone: 'danger',
            onPress: () => {
              if (selected) {
                removeFromPlaylist(playlistId, selected.id);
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
  playAll: {
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginRight: 12,
  },
});
