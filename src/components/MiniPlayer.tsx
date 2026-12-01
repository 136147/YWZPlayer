import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';

import {usePlayer} from '../state/PlayerContext';
import {useTheme} from '../theme/theme';
import type {RootStackParamList} from '../navigation/types';
import {Cover, IconImage} from './Common';
import skipPrevIcon from '../assets/icons/skip_previous.png';
import skipNextIcon from '../assets/icons/skip_next.png';
import playArrowIcon from '../assets/icons/play_arrow.png';
import pauseIcon from '../assets/icons/pause.png';

export function MiniPlayer() {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const {
    currentSong,
    isPlaying,
    positionMs,
    durationMs,
    togglePlay,
    next,
    prev,
  } = usePlayer();
  const {colors, fs} = useTheme();

  if (!currentSong) {
    return null;
  }
  const ratio =
    durationMs > 0 ? Math.min(1, Math.max(0, positionMs / durationMs)) : 0;

  return (
    <Pressable
      onPress={() => navigation.navigate('Player')}
      style={({pressed}) => [
        styles.container,
        {
          backgroundColor: pressed ? colors.surfaceHigh : colors.surface,
          borderTopColor: colors.border,
        },
      ]}>
      <View style={styles.progressTrack}>
        <View
          style={[
            styles.progressFill,
            {width: `${ratio * 100}%`, backgroundColor: colors.accent},
          ]}
        />
      </View>
      <View style={styles.content}>
        <Cover uri={currentSong.albumArtUri} size={40} compact />
        <View style={styles.texts}>
          <Text
            numberOfLines={1}
            style={{color: colors.text, fontSize: fs(14), fontWeight: '600'}}>
            {currentSong.title}
          </Text>
          <Text
            numberOfLines={1}
            style={{color: colors.textDim, fontSize: fs(11), marginTop: 2}}>
            {currentSong.artist}
          </Text>
        </View>
        <Pressable
          hitSlop={10}
          onPress={event => {
            event.stopPropagation?.();
            prev();
          }}
          style={styles.control}>
          <IconImage source={skipPrevIcon} size={24} color={colors.text} />
        </Pressable>
        <Pressable
          hitSlop={10}
          onPress={event => {
            event.stopPropagation?.();
            togglePlay();
          }}
          style={styles.control}>
          <IconImage
            source={isPlaying ? pauseIcon : playArrowIcon}
            size={26}
            color={colors.accent}
          />
        </Pressable>
        <Pressable
          hitSlop={10}
          onPress={event => {
            event.stopPropagation?.();
            next();
          }}
          style={styles.control}>
          <IconImage source={skipNextIcon} size={24} color={colors.text} />
        </Pressable>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  progressTrack: {
    height: 2,
    backgroundColor: 'transparent',
  },
  progressFill: {
    height: 2,
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  texts: {
    flex: 1,
    marginLeft: 10,
    marginRight: 6,
  },
  control: {
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
});
