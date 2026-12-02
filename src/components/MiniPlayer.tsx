import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';

import {usePlayer, usePlayerProgress} from '../state/PlayerContext';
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
    togglePlay,
    next,
    prev,
  } = usePlayer();
  // 进度单独订阅：MiniPlayer 常驻底栏，不能因为进度每 500ms 抖动就重渲染整个播放器状态
  const {positionMs, durationMs} = usePlayerProgress();
  const {colors, fs, isLandscape} = useTheme();

  if (!currentSong) {
    return null;
  }
  const ratio =
    durationMs > 0 ? Math.min(1, Math.max(0, positionMs / durationMs)) : 0;

  return (
    <Pressable
      onPress={() => navigation.navigate('Player')}
      accessibilityRole="button"
      accessibilityLabel={`打开播放页：${currentSong.title}，${currentSong.artist}`}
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
      <View style={[styles.content, isLandscape && styles.contentLandscape]}>
        <Cover uri={currentSong.albumArtUri} size={isLandscape ? 32 : 40} compact />
        <View style={styles.texts}>
          <Text
            numberOfLines={1}
            style={{color: colors.text, fontSize: fs(isLandscape ? 12.5 : 14), fontWeight: '600'}}>
            {currentSong.title}
          </Text>
          <Text
            numberOfLines={1}
            style={{
              color: colors.textDim,
              fontSize: fs(isLandscape ? 9.5 : 11),
              marginTop: isLandscape ? 0 : 2,
            }}>
            {currentSong.artist}
          </Text>
        </View>
        <Pressable
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="上一首"
          onPress={event => {
            event.stopPropagation?.();
            prev();
          }}
          style={[styles.control, isLandscape && styles.controlLandscape]}>
          <IconImage
            source={skipPrevIcon}
            size={isLandscape ? 20 : 24}
            color={colors.text}
          />
        </Pressable>
        <Pressable
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={isPlaying ? '暂停' : '播放'}
          onPress={event => {
            event.stopPropagation?.();
            togglePlay();
          }}
          style={[styles.control, isLandscape && styles.controlLandscape]}>
          <IconImage
            source={isPlaying ? pauseIcon : playArrowIcon}
            size={isLandscape ? 22 : 26}
            color={colors.accent}
          />
        </Pressable>
        <Pressable
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="下一首"
          onPress={event => {
            event.stopPropagation?.();
            next();
          }}
          style={[styles.control, isLandscape && styles.controlLandscape]}>
          <IconImage
            source={skipNextIcon}
            size={isLandscape ? 20 : 24}
            color={colors.text}
          />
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
  contentLandscape: {
    paddingHorizontal: 12,
    paddingVertical: 3,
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
  controlLandscape: {
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
});
