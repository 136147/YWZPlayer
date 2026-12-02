import React, {useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {useIsFocused} from '@react-navigation/native';

import type {RootStackParamList} from '../navigation/types';
import {useLibrary} from '../state/LibraryContext';
import {usePlayer} from '../state/PlayerContext';
import {useTheme} from '../theme/theme';
import {formatCount, formatDurationHuman, totalDurationMs} from '../utils/format';
import arrowBackIcon from '../assets/icons/arrow_back.png';
import searchIcon from '../assets/icons/search.png';
import {IconButton, Screen} from '../components/Common';
import {FavoritesPanel} from '../components/FavoritesPanel';
import {openPlayer} from '../navigation/openPlayer';

type Props = NativeStackScreenProps<RootStackParamList, 'Favorites'>;

export function FavoritesScreen({navigation}: Props) {
  const {favoriteSongs} = useLibrary();
  const {playQueue} = usePlayer();
  const {colors, fs} = useTheme();
  const [searchOpen, setSearchOpen] = useState(false);
  const isFocused = useIsFocused();

  return (
    <Screen>
      <View style={styles.header}>
        <IconButton icon={arrowBackIcon} onPress={() => navigation.goBack()} size={40} />
        <View style={{flex: 1}}>
          <Text style={{color: colors.text, fontSize: fs(18), fontWeight: '800'}}>
            我的收藏
          </Text>
          <Text style={{color: colors.textDim, fontSize: fs(11), marginTop: 2}}>
            {`${formatCount(favoriteSongs.length)} 首 · ${formatDurationHuman(
              totalDurationMs(favoriteSongs),
            )}`}
          </Text>
        </View>
        {favoriteSongs.length > 0 ? (
          <Pressable
            onPress={() => {
              playQueue(favoriteSongs, 0, '我的收藏');
              openPlayer(navigation);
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
        {favoriteSongs.length > 0 ? (
          <IconButton
            icon={searchIcon}
            onPress={() => setSearchOpen(open => !open)}
            size={38}
          />
        ) : null}
      </View>

      <FavoritesPanel
        active={isFocused}
        searchOpen={searchOpen}
        onRequestCloseSearch={() => setSearchOpen(false)}
        onPlay={index => {
          playQueue(favoriteSongs, index, '我的收藏');
          openPlayer(navigation);
        }}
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
