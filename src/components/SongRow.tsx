import React, {memo} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';

import {reportSongRowHeight} from './rowMetrics';

import type {Song} from '../types';
import {useTheme} from '../theme/theme';
import {formatDurationFixed} from '../utils/format';
import playArrowIcon from '../assets/icons/play_arrow.png';
import pauseIcon from '../assets/icons/pause.png';
import musicNoteIcon from '../assets/icons/music_note.png';
import heartFilledIcon from '../assets/icons/heart_filled.png';
import heartOutlineIcon from '../assets/icons/heart_outline.png';
import moreHorizIcon from '../assets/icons/more_horiz.png';
import {IconImage} from './Common';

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

function SongRowBase({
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
      accessibilityRole="button"
      accessibilityLabel={`${song.title}，${song.artist}`}
      accessibilityHint={onMore === undefined ? undefined : '长按查看更多操作'}
      // 量一次真实行高给 getItemLayout 用（行高依赖 fs() 缩放，不能写死）
      onLayout={event => reportSongRowHeight(event.nativeEvent.layout.height)}
      style={({pressed}) => [
        styles.row,
        {
          backgroundColor: pressed ? colors.surfaceHigh : 'transparent',
          borderBottomColor: colors.border,
        },
      ]}>
      <View style={styles.leading}>
        {active ? (
          <IconImage
            source={playing ? playArrowIcon : pauseIcon}
            size={14}
            color={colors.accent}
          />
        ) : showIndex && index != null ? (
          <Text
            numberOfLines={1}
            style={{
              width: 26,
              textAlign: 'center',
              color: colors.textFaint,
              fontSize: fs(11),
            }}>
            {String(index + 1).padStart(2, '0')}
          </Text>
        ) : (
          <IconImage source={musicNoteIcon} size={14} color={colors.textFaint} />
        )}
      </View>
      <View style={styles.middle}>
        <Text
          numberOfLines={1}
          style={{
            color: active ? colors.accent : colors.text,
            fontSize: fs(13),
            fontWeight: active ? '700' : '500',
          }}>
          {song.title}
        </Text>
        <Text
          numberOfLines={1}
          style={{color: colors.textDim, fontSize: fs(10), marginTop: 1}}>
          {song.artist} · {song.album}
        </Text>
      </View>
      {/* 「词」标志固定占位：有歌词的显示徽标，没歌词也留同宽空位，保证右侧时长/按钮各行对齐 */}
      <View style={styles.lyricSlot}>
        {song.hasLyrics ? (
          <View
            style={[
              styles.lyricBadge,
              {borderColor: colors.accentDim, backgroundColor: colors.accentDim},
            ]}>
            <Text
              style={{
                color: colors.accent,
                fontSize: fs(8),
                fontWeight: '700',
                textAlign: 'center',
              }}>
              词
            </Text>
          </View>
        ) : null}
      </View>
      {/* 时长给固定宽度并右对齐：比例字体的数字宽度不一，不定宽会让「词」列随每行时长左右偏移 */}
      <Text
        style={{
          color: colors.textFaint,
          fontSize: fs(10),
          width: fs(38),
          textAlign: 'right',
          marginRight: 4,
          // 数字等宽：否则「1」比「0」窄，时长右对齐后左边界每行不齐，
          // 看起来像「词」列跟着左右漂（v1.1.22）。
          fontVariant: ['tabular-nums'],
        }}>
        {formatDurationFixed(song.durationMs)}
      </Text>
      {onToggleFavorite ? (
        <Pressable
          onPress={onToggleFavorite}
          hitSlop={8}
          style={styles.action}
          accessibilityRole="button"
          accessibilityLabel={favorite ? '取消收藏' : '收藏'}>
          <IconImage
            source={favorite ? heartFilledIcon : heartOutlineIcon}
            size={20}
            color={favorite ? colors.accent : colors.textFaint}
          />
        </Pressable>
      ) : null}
      {onMore ? (
        <Pressable
          onPress={onMore}
          hitSlop={8}
          style={styles.action}
          accessibilityRole="button"
          accessibilityLabel="更多操作">
          <IconImage source={moreHorizIcon} size={20} color={colors.textDim} />
        </Pressable>
      ) : null}
    </Pressable>
  );
}

// 行组件在列表里被大量复用：滚动、扫描进度、播放状态刷新都会让父级重渲染，
// memo 让 props 没变的行直接跳过（列表越长越明显）。
export const SongRow = memo(SongRowBase);

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  leading: {
    width: 28,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 2,
  },
  middle: {
    flex: 1,
    marginRight: 6,
  },
  lyricSlot: {
    width: 22,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 4,
  },
  lyricBadge: {
    borderRadius: 4,
    borderWidth: StyleSheet.hairlineWidth,
    // 定宽 + 文字居中：徽标宽度不再取决于字体度量，各行「词」列不可能错位
    width: 16,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 0,
  },
  action: {
    paddingHorizontal: 4,
  },
});
