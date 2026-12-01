import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';

import type {RootStackParamList} from '../navigation/types';
import {usePlayer} from '../state/PlayerContext';
import {useLibrary} from '../state/LibraryContext';
import {useTheme} from '../theme/theme';
import {useSongLyrics} from '../components/LyricsView';
import {findActiveLyricIndex} from '../utils/lrc';
import {formatDuration} from '../utils/format';
import {IconButton} from '../components/Common';

type Props = NativeStackScreenProps<RootStackParamList, 'Lyrics'>;

export function LyricsScreen({navigation}: Props) {
  const {colors, fs, ss} = useTheme();
  const {currentSong, positionMs, isPlaying, seekTo, togglePlay} = usePlayer();
  const {settings} = useLibrary();
  const {lines, encoding, loading} = useSongLyrics(
    currentSong,
    settings.lyricOffsetMs,
  );

  const rowH = ss(46);
  const [viewportH, setViewportH] = useState(0);
  const listRef = useRef<FlatList<{timeMs: number; text: string}>>(null);

  const activeIndex = useMemo(
    () => (currentSong ? findActiveLyricIndex(lines, positionMs) : -1),
    [lines, positionMs, currentSong],
  );

  useEffect(() => {
    if (activeIndex >= 0 && lines.length > 0) {
      listRef.current?.scrollToOffset({
        offset: activeIndex * rowH,
        animated: true,
      });
    }
  }, [activeIndex, lines.length, rowH]);

  if (!currentSong) {
    return (
      <View style={[styles.root, {backgroundColor: colors.background}]}>
        <View style={styles.header}>
          <IconButton label="‹" onPress={() => navigation.goBack()} size={40} />
          <Text style={{color: colors.text, fontSize: fs(15), fontWeight: '700'}}>
            歌词
          </Text>
          <View style={{width: 40}} />
        </View>
        <View style={styles.center}>
          <Text style={{color: colors.textDim, fontSize: fs(14)}}>
            还没有正在播放的歌曲
          </Text>
        </View>
      </View>
    );
  }

  const paddingTop = viewportH > 0 ? Math.max(0, viewportH / 2 - rowH / 2) : 0;

  const emptyState = loading ? (
    <ActivityIndicator color={colors.accent} />
  ) : lines.length === 0 ? (
    <View style={styles.center}>
      <Text style={{color: colors.textDim, fontSize: fs(14), textAlign: 'center'}}>
        {currentSong.hasLyrics
          ? '歌词文件为空或无法解析'
          : '未找到同目录同名的 .lrc 歌词文件'}
      </Text>
      <Text
        style={{
          color: colors.textFaint,
          fontSize: fs(12),
          marginTop: 8,
          textAlign: 'center',
          paddingHorizontal: 32,
        }}>
        把与歌曲同名的 .lrc 文件放在歌曲同目录即可自动显示；读取本地歌词需要在系统设置中开启「所有文件访问」。
      </Text>
    </View>
  ) : null;

  return (
    <View style={[styles.root, {backgroundColor: colors.background}]}>
      <View style={styles.header}>
        <IconButton label="‹" onPress={() => navigation.goBack()} size={40} />
        <View style={styles.headerTitle}>
          <Text style={{color: colors.text, fontSize: fs(15), fontWeight: '700'}}>
            歌词
          </Text>
          <Text
            numberOfLines={1}
            style={{color: colors.textDim, fontSize: fs(11), marginTop: 2}}>
            {currentSong.title} · {currentSong.artist}
          </Text>
        </View>
        <IconButton
          label={isPlaying ? '❚❚' : '▶'}
          onPress={togglePlay}
          size={40}
          color={colors.accent}
        />
      </View>

      {lines.length === 0 ? (
        <View style={styles.center}>{emptyState}</View>
      ) : (
        <View
          style={styles.listWrap}
          onLayout={event => setViewportH(event.nativeEvent.layout.height)}>
          {/* 定位虚线：屏幕正中 */}
          <View
            pointerEvents="none"
            style={[
              styles.dashLine,
              {
                borderTopColor: colors.accent,
                borderTopWidth: StyleSheet.hairlineWidth * 2,
              },
            ]}
          />
          {/* 当前定位时间：在虚线右端，不遮挡歌词文字 */}
          <View
            pointerEvents="none"
            style={[
              styles.timeBadge,
              {backgroundColor: colors.surfaceHigh, borderColor: colors.border},
            ]}>
            <Text style={{color: colors.accent, fontSize: fs(11), fontWeight: '700'}}>
              {formatDuration(positionMs)}
            </Text>
          </View>

          <FlatList
            ref={listRef}
            data={lines}
            keyExtractor={(item, index) => `${item.timeMs}-${index}`}
            showsVerticalScrollIndicator={false}
            getItemLayout={(_, index) => ({
              length: rowH,
              offset: rowH * index,
              index,
            })}
            contentContainerStyle={{
              paddingTop,
              paddingBottom: paddingTop,
              paddingHorizontal: ss(64),
            }}
            renderItem={({item, index}) => {
              const active = index === activeIndex;
              return (
                <Pressable
                  onPress={() => seekTo(item.timeMs)}
                  style={[styles.row, {height: rowH}]}>
                  <Text
                    numberOfLines={1}
                    style={{
                      textAlign: 'center',
                      color: active ? colors.accent : colors.textDim,
                      fontSize: active ? fs(23) : fs(15),
                      fontWeight: active ? '800' : '500',
                    }}>
                    {item.text}
                  </Text>
                </Pressable>
              );
            }}
          />
        </View>
      )}

      <Text
        style={{
          color: colors.textFaint,
          fontSize: fs(10),
          textAlign: 'center',
          paddingBottom: 10,
        }}>
        点击任意歌词可跳转播放{encoding ? ` · ${encoding}` : ''}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    paddingTop: 6,
    paddingBottom: 4,
  },
  headerTitle: {alignItems: 'center', flex: 1, paddingHorizontal: 8},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center'},
  listWrap: {flex: 1, justifyContent: 'center'},
  dashLine: {
    position: 'absolute',
    left: 14,
    right: 14,
    top: '50%',
    marginTop: -1,
    borderStyle: 'dashed',
  },
  timeBadge: {
    position: 'absolute',
    right: 10,
    top: '50%',
    marginTop: -12,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  row: {alignItems: 'center', justifyContent: 'center'},
});
