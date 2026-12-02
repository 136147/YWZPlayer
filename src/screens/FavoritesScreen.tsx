import React, {useRef} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {FlashList, type FlashListRef} from '@shopify/flash-list';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {useIsFocused} from '@react-navigation/native';

import type {RootStackParamList} from '../navigation/types';
import {useLibrary} from '../state/LibraryContext';
import {usePlayer} from '../state/PlayerContext';
import {useTheme} from '../theme/theme';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {formatCount, formatDurationHuman, totalDurationMs} from '../utils/format';
import arrowBackIcon from '../assets/icons/arrow_back.png';
import heartOutlineIcon from '../assets/icons/heart_outline.png';
import {EmptyState, IconButton, Screen} from '../components/Common';
import {SongRow} from '../components/SongRow';
import {useScrollIndicator} from '../components/ScrollIndicator';
import {
  useAutoScrollToCurrent,
} from '../components/useAutoScrollToCurrent';
import type {Song} from '../types';

type Props = NativeStackScreenProps<RootStackParamList, 'Favorites'>;

export function FavoritesScreen({navigation}: Props) {
  const {favoriteSongs, favoriteSet, toggleFavorite} = useLibrary();
  const {playQueue, currentSong} = usePlayer();
  const {colors, fs} = useTheme();
  const insets = useSafeAreaInsets();
  const {onScroll, indicator} = useScrollIndicator(colors.textDim);
  const listRef = useRef<FlashListRef<Song>>(null);
  const isFocused = useIsFocused();
  // active：页面不可见时不做定位也不标记，切回来时会重新定位（v1.1.26 bug 修复）
  useAutoScrollToCurrent(listRef, favoriteSongs, currentSong?.id, 0.4, {
    active: isFocused,
  });

  return (
    <Screen>
      <View style={styles.header}>
        <IconButton icon={arrowBackIcon} onPress={() => navigation.goBack()} size={40} />
        <View style={{flex: 1}}>
          <Text style={{color: colors.text, fontSize: fs(18), fontWeight: '800'}}>
            我的收藏
          </Text>
          <Text style={{color: colors.textDim, fontSize: fs(11), marginTop: 2}}>
            {formatCount(favoriteSongs.length)} 首 ·{' '}
            {formatDurationHuman(totalDurationMs(favoriteSongs))}
          </Text>
        </View>
        {favoriteSongs.length > 0 ? (
          <Pressable
            onPress={() => {
              playQueue(favoriteSongs, 0, '我的收藏');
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

      {favoriteSongs.length === 0 ? (
        <EmptyState
          icon={heartOutlineIcon}
          title="还没有收藏的歌曲"
          description="在歌曲列表或播放页点击 ♡ 即可收藏，收藏的歌曲会集中显示在这里。"
        />
      ) : (
        <View style={{flex: 1}}>
          <FlashList
            ref={listRef}
            data={favoriteSongs}
            keyExtractor={item => item.id}
            renderItem={({item, index}) => (
              <SongRow
                song={item}
                showIndex
                index={index}
                favorite={favoriteSet.has(item.id)}
                active={currentSong?.id === item.id}
                onPress={() => {
                  playQueue(favoriteSongs, index, '我的收藏');
                  navigation.navigate('Player');
                }}
                onToggleFavorite={() => toggleFavorite(item.id)}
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
