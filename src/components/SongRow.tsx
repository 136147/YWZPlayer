import React from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';

import type {Song} from '../types';
import {useTheme} from '../theme/theme';
import {formatDuration} from '../utils/format';

interface SongRowProps {
  song: Song;
  index?: number;
  active?: boolean;
  playing?: boolean;
  favorite?: boolean;
  showIndex?: boolean;
  onPress?: () => void;
  onToggleFavorite?: () => void;
  onMore?: () => void;
}

export function SongRow({
  song,
  index,
  active,
  playing,
  favorite,
  showIndex,
  onPress,
  onToggleFavorite,
  onMore,
}: SongRowProps) {
  const {colors, fs} = useTheme();
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onMore}
      delayLongPress={350}
      style={({pressed}) => [
        styles.row,
        {
          backgroundColor: pressed ? colors.surfaceHigh : 'transparent',
          borderBottomColor: colors.border,
        },
      ]}>
      <View style={styles.leading}>
        {active ? (
          <Text style={{color: colors.accent, fontSize: fs(12)}}>
            {playing ? '▶' : '❚❚'}
          </Text>
        ) : showIndex && index != null ? (
          <Text style={{color: colors.textFaint, fontSize: fs(11)}}>
            {String(index + 1).padStart(2, '0')}
          </Text>
        ) : (
          <Text style={{color: colors.textFaint, fontSize: fs(12)}}>♪</Text>
        )}
      </View>
      <View style={styles.middle}>
        <Text
          numberOfLines={1}
          style={{
            color: active ? colors.accent : colors.text,
            fontSize: fs(14),
            fontWeight: active ? '700' : '500',
          }}>
          {song.title}
        </Text>
        <Text
          numberOfLines={1}
          style={{color: colors.textDim, fontSize: fs(11), marginTop: 1}}>
          {song.artist} · {song.album}
        </Text>
      </View>
      {song.hasLyrics ? (
        <View
          style={[
            styles.lyricBadge,
            {borderColor: colors.accentDim, backgroundColor: colors.accentDim},
          ]}>
          <Text style={{color: colors.accent, fontSize: fs(8), fontWeight: '700'}}>
            词
          </Text>
        </View>
      ) : null}
      <Text style={{color: colors.textFaint, fontSize: fs(11), marginRight: 4}}>
        {formatDuration(song.durationMs)}
      </Text>
      {onToggleFavorite ? (
        <Pressable onPress={onToggleFavorite} hitSlop={8} style={styles.action}>
          <Text
            style={{
              color: favorite ? colors.accent : colors.textFaint,
              fontSize: fs(15),
            }}>
            {favorite ? '♥' : '♡'}
          </Text>
        </Pressable>
      ) : null}
      {onMore ? (
        <Pressable onPress={onMore} hitSlop={8} style={styles.action}>
          <Text style={{color: colors.textDim, fontSize: fs(15)}}>⋯</Text>
        </Pressable>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  leading: {
    width: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  middle: {
    flex: 1,
    marginRight: 8,
  },
  lyricBadge: {
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 3,
    paddingVertical: 0,
    marginRight: 6,
  },
  action: {
    paddingHorizontal: 4,
  },
});
