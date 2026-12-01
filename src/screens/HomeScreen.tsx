import React, {useCallback, useState} from 'react';
import {
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type {BottomTabScreenProps} from '@react-navigation/bottom-tabs';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {useNavigation} from '@react-navigation/native';

import type {TabParamList, RootStackParamList} from '../navigation/types';
import type {Song} from '../types';
import {useLibrary} from '../state/LibraryContext';
import {usePlayer} from '../state/PlayerContext';
import {useTheme} from '../theme/theme';
import {useDoubleBackToExit} from '../utils/backHandling';
import {
  formatCount,
  formatDateTime,
  totalDurationMs,
  formatDurationHuman,
} from '../utils/format';
import {
  EmptyState,
  PrimaryButton,
  Screen,
  SectionHeader,
} from '../components/Common';
import {SongRow} from '../components/SongRow';
import {SongSectionList} from '../components/SongSectionList';
import {ActionSheetModal, PlaylistPickerModal} from '../components/Modals';

type Props = BottomTabScreenProps<TabParamList, 'Home'>;

export function HomeScreen({navigation}: Props) {
  useDoubleBackToExit();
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
  } = useLibrary();
  const {playQueue, currentSong} = usePlayer();
  const {colors, fs} = useTheme();
  const [moreSong, setMoreSong] = useState<Song | null>(null);
  const [pickerSong, setPickerSong] = useState<Song | null>(null);

  const onPlay = useCallback(
    (songId: string) => {
      const index = sortedSongs.findIndex(song => song.id === songId);
      if (index >= 0) {
        playQueue(sortedSongs, index);
      }
    },
    [playQueue, sortedSongs],
  );

  const header = (
    <View>
      <View style={styles.hero}>
        <Text style={{color: colors.accent, fontSize: fs(12), letterSpacing: 2}}>
          YWZ MUSIC
        </Text>
        <Text
          style={{
            color: colors.text,
            fontSize: fs(28),
            fontWeight: '900',
            marginTop: 4,
          }}>
          YWZPlayer
        </Text>
        <Text style={{color: colors.textDim, fontSize: fs(13), marginTop: 2}}>
          本地纯净播放器 · 只播放你设备里的音乐
        </Text>
      </View>

      <View style={[styles.statsCard, {backgroundColor: colors.surface, borderColor: colors.border}]}>
        <View style={styles.statsRow}>
          <View style={styles.stat}>
            <Text style={{color: colors.text, fontSize: fs(22), fontWeight: '800'}}>
              {formatCount(songs.length)}
            </Text>
            <Text style={{color: colors.textFaint, fontSize: fs(11), marginTop: 2}}>
              首歌曲
            </Text>
          </View>
          <View style={styles.stat}>
            <Text style={{color: colors.text, fontSize: fs(22), fontWeight: '800'}}>
              {formatDurationHuman(totalDurationMs(songs))}
            </Text>
            <Text style={{color: colors.textFaint, fontSize: fs(11), marginTop: 2}}>
              总时长
            </Text>
          </View>
          <View style={styles.stat}>
            <Text style={{color: colors.text, fontSize: fs(22), fontWeight: '800'}}>
              {formatCount(playlists.length)}
            </Text>
            <Text style={{color: colors.textFaint, fontSize: fs(11), marginTop: 2}}>
              个歌单
            </Text>
          </View>
        </View>
        <Text style={{color: colors.textFaint, fontSize: fs(10), marginTop: 10}}>
          {lastScan
            ? `上次扫描：${formatDateTime(lastScan)}`
            : '尚未扫描过本地曲库'}
          {scanStats
            ? ` · 跳过短音频 ${scanStats.skippedShort} 个 / 视频 ${scanStats.skippedVideo} 个`
            : ''}
        </Text>
      </View>

      <View style={styles.actions}>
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
          <Text style={{color: '#1A1A1A', fontWeight: '800', fontSize: fs(14)}}>
            {scanning ? '正在扫描…' : songs.length > 0 ? '重新扫描' : '扫描本地音频'}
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
          <Text style={{color: colors.text, fontWeight: '600', fontSize: fs(14)}}>
            收藏夹 {favoriteSongs.length > 0 ? `· ${favoriteSongs.length}` : ''}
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
          <Text style={{color: colors.text, fontWeight: '600', fontSize: fs(14)}}>
            播放队列
          </Text>
        </Pressable>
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

      <SectionHeader
        title={`全部歌曲${songs.length > 0 ? ` · ${songs.length}` : ''}`}
        actionLabel={songs.length > 0 ? '按艺术家分组' : undefined}
      />
    </View>
  );

  if (songs.length === 0) {
    return (
      <Screen>
        {header}
        <EmptyState
          loading={scanning}
          icon="♪"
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

  return (
    <Screen>
      <SongSectionList
        songs={sortedSongs}
        ListHeaderComponent={header}
        renderItem={song => (
          <SongRow
            song={song}
            active={currentSong?.id === song.id}
            favorite={favoriteSet.has(song.id)}
            onPress={() => onPlay(song.id)}
            onToggleFavorite={() => toggleFavorite(song.id)}
            onMore={() => setMoreSong(song)}
          />
        )}
      />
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
    paddingTop: 22,
  },
  statsCard: {
    marginHorizontal: 20,
    marginTop: 16,
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
  },
  statsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  stat: {
    alignItems: 'flex-start',
    flex: 1,
  },
  actions: {
    flexDirection: 'row',
    paddingHorizontal: 20,
    marginTop: 14,
    gap: 10,
    flexWrap: 'wrap',
  },
  actionButton: {
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  actionGhost: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  banner: {
    marginHorizontal: 20,
    marginTop: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    padding: 12,
  },
});
