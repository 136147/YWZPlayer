import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';

import type {RootStackParamList} from '../navigation/types';
import {usePlayer, usePlayerProgress} from '../state/PlayerContext';
import {useLibrary} from '../state/LibraryContext';
import {useTheme} from '../theme/theme';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useSongLyrics} from '../components/LyricsView';
import {findActiveLyricIndex} from '../utils/lrc';
import {formatDuration} from '../utils/format';
import arrowBackIcon from '../assets/icons/arrow_back.png';
import playArrowIcon from '../assets/icons/play_arrow.png';
import pauseIcon from '../assets/icons/pause.png';
import searchIcon from '../assets/icons/search.png';
import {IconButton, IconImage} from '../components/Common';

type Props = NativeStackScreenProps<RootStackParamList, 'Lyrics'>;

interface RowLayout {
  y: number;
  height: number;
}

export function LyricsScreen({navigation}: Props) {
  const {colors, fs, ss} = useTheme();
  const insets = useSafeAreaInsets();
  const {currentSong, isPlaying, seekTo, togglePlay} = usePlayer();
  // 只有歌词高亮和时间显示跟随进度
  const {positionMs} = usePlayerProgress();
  const {settings} = useLibrary();
  const {lines, encoding, loading} = useSongLyrics(currentSong, settings.lyricOffsetMs);

  const [viewportH, setViewportH] = useState(0);
  const [layoutVersion, setLayoutVersion] = useState(0);
  const scrollRef = useRef<ScrollView>(null);
  // 按行记录测量结果：当前句放大换行后行高会变，用测量值而不是固定行高
  const layoutsRef = useRef<Record<number, RowLayout>>({});

  const activeIndex = useMemo(
    () => (currentSong ? findActiveLyricIndex(lines, positionMs) : -1),
    [lines, positionMs, currentSong],
  );

  useEffect(() => {
    layoutsRef.current = {};
    setLayoutVersion(version => version + 1);
  }, [lines]);

  useEffect(() => {
    if (activeIndex < 0 || viewportH <= 0) {
      return;
    }
    const layout = layoutsRef.current[activeIndex];
    if (!layout) {
      return;
    }
    const target = layout.y + layout.height / 2 - viewportH / 2;
    scrollRef.current?.scrollTo({y: Math.max(0, target), animated: true});
  }, [activeIndex, viewportH, layoutVersion]);

  if (!currentSong) {
    return (
      <View style={[styles.root, {backgroundColor: colors.background}]}>
        <View style={styles.header}>
          <IconButton icon={arrowBackIcon} onPress={() => navigation.goBack()} size={40} />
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

  // 在线歌词入口保留，但在线词库服务已移除：点击只提示失败，不发起任何网络请求
  const onQueryOnlineLyrics = () => {
    Alert.alert('查询失败', '在线歌词暂不可用，请稍后再试。');
  };

  const emptyState = loading ? (
    <ActivityIndicator color={colors.accent} />
  ) : (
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
        把与歌曲同名的 .lrc 文件放在歌曲同目录即可自动显示；进入歌词页时会重新检查歌曲所在目录。读取本地歌词需要在系统设置中开启「所有文件访问」。
      </Text>
      {!currentSong.hasLyrics ? (
        <Pressable
          onPress={onQueryOnlineLyrics}
          style={({pressed}) => [
            styles.onlineButton,
            {
              backgroundColor: pressed ? colors.surfaceHigh : colors.surface,
              borderColor: colors.border,
            },
          ]}>
          <IconImage source={searchIcon} size={18} color={colors.accent} />
          <Text style={{color: colors.accent, fontSize: fs(13), fontWeight: '600'}}>
            查询在线歌词
          </Text>
        </Pressable>
      ) : null}
    </View>
  );

  return (
    <View style={[styles.root, {backgroundColor: colors.background}]}>
      <View style={styles.header}>
        <IconButton icon={arrowBackIcon} onPress={() => navigation.goBack()} size={40} />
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
          icon={isPlaying ? pauseIcon : playArrowIcon}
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

          <ScrollView
            ref={scrollRef}
            showsVerticalScrollIndicator={false}
            scrollEventThrottle={16}
            contentContainerStyle={{
              paddingTop: viewportH / 2,
              paddingBottom: viewportH / 2,
              paddingHorizontal: ss(48),
            }}>
            {lines.map((item, index) => {
              const active = index === activeIndex;
              return (
                <Pressable
                  key={`${item.timeMs}-${index}`}
                  onPress={() => seekTo(item.timeMs)}
                  onLayout={event => {
                    const {y, height} = event.nativeEvent.layout;
                    const previous = layoutsRef.current[index];
                    layoutsRef.current[index] = {y, height};
                    if (
                      active &&
                      (!previous || Math.abs(previous.height - height) > 0.5)
                    ) {
                      setLayoutVersion(version => version + 1);
                    }
                  }}
                  style={styles.row}>
                  <Text
                    numberOfLines={active ? undefined : 1}
                    style={{
                      textAlign: 'center',
                      color: active ? colors.accent : colors.textDim,
                      fontSize: active ? fs(22) : fs(15),
                      lineHeight: active ? fs(31) : fs(22),
                      fontWeight: active ? '800' : '500',
                    }}>
                    {item.text}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      )}

      <Text
        style={{
          color: colors.textFaint,
          fontSize: fs(10),
          textAlign: 'center',
          paddingBottom: 10 + insets.bottom,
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
    paddingTop: 2,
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
  row: {paddingVertical: 4, alignItems: 'center', justifyContent: 'center'},
  onlineButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 18,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
