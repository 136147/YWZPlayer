import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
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
import {useFocusEffect} from '@react-navigation/native';

import type {RootStackParamList} from '../navigation/types';
import {usePlayer, usePlayerProgress} from '../state/PlayerContext';
import {useLibrary} from '../state/LibraryContext';
import {useTheme} from '../theme/theme';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useSongLyrics} from '../components/LyricsView';
import {findActiveLyricIndex, findActiveSegmentIndex} from '../utils/lrc';
import {formatDuration} from '../utils/format';
import arrowBackIcon from '../assets/icons/arrow_back.png';
import playArrowIcon from '../assets/icons/play_arrow.png';
import pauseIcon from '../assets/icons/pause.png';
import lyricsIcon from '../assets/icons/lyrics.png';
import {IconButton, IconImage} from '../components/Common';
import {toggleDesktopLyrics} from '../services/desktopLyrics';
import {resolveLyricsPath} from '../services/lyricsFile';
import {deleteLyricsFile} from '../services/scanner';
import {bumpLyricsRevision} from '../services/lyricsRevision';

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
  const {settings, updateSettings} = useLibrary();
  const {lines, loading, reload} = useSongLyrics(currentSong, settings.lyricOffsetMs);

  // 从「歌词制作」返回时重新探测同目录 .ywzlrc，否则刚保存的歌词看不到。
  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload]),
  );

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

  // 歌词制作入口：跳编辑页（新增/修改 .ywzlrc，支持 AI 识别初稿与手动打轴）
  const onOpenEditor = () => {
    if (!currentSong) {
      return;
    }
    navigation.navigate('LyricsEditor', {songId: currentSong.id});
  };

  // 删除本地：「制作」下面，二次确认后删掉当前歌曲的本地歌词（内部 .ywzlrc 优先，其次歌曲同目录 .lrc）
  const onDeleteLocalLyrics = () => {
    if (!currentSong) {
      return;
    }
    Alert.alert(
      '删除本地歌词',
      `确定删除「${currentSong.title}」的本地歌词吗？删掉后这首歌会变回没有歌词。`,
      [
        {text: '取消', style: 'cancel'},
        {
          text: '删除',
          style: 'destructive',
          onPress: async () => {
            const path = await resolveLyricsPath(currentSong);
            if (!path) {
              Alert.alert('没有本地歌词', '这首歌当前没有可删除的本地歌词文件。');
              return;
            }
            const deleted = await deleteLyricsFile(path);
            if (!deleted) {
              Alert.alert('删除失败', '无法删除歌词文件，请稍后重试。');
              return;
            }
            bumpLyricsRevision();
            reload();
            Alert.alert('已删除', '本地歌词已删除。');
          },
        },
      ],
    );
  };

  const desktopLyricsOn = settings.desktopLyrics;
  // 桌面歌词：默认关闭，点一次开（缺权限先去系统设置授权，回来自动开），再点关
  const onToggleDesktopLyrics = () => {
    const next = !desktopLyricsOn;
    toggleDesktopLyrics(next)
      .then(result => {
        updateSettings({desktopLyrics: result.enabled});
        if (next && !result.granted) {
          Alert.alert(
            '需要悬浮窗权限',
            '桌面歌词要显示在其他应用之上。请在弹出的系统设置里允许「显示在其他应用上层」，回到 App 后会自动开启。',
          );
        }
      })
      .catch(() => undefined);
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
        同目录同名的 .ywzlrc（优先）或 .lrc 会自动显示；也可以点下面「歌词制作」自己新增/修改歌词、用本地语音识别生成初稿。制作的歌词固定保存在 Download/YWZPlayer/lyrics（不需要「所有文件访问」）；读取歌曲所在目录的歌词才需要开启该权限。
      </Text>
      <Pressable
        onPress={onOpenEditor}
        style={({pressed}) => [
          styles.onlineButton,
          {
            backgroundColor: pressed ? colors.surfaceHigh : colors.surface,
            borderColor: colors.border,
          },
        ]}>
        <IconImage source={lyricsIcon} size={18} color={colors.accent} />
        <Text style={{color: colors.accent, fontSize: fs(13), fontWeight: '600'}}>
          歌词制作
        </Text>
      </Pressable>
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
              const activeSegment = active
                ? findActiveSegmentIndex(item, positionMs)
                : -1;
              const hasSegments = !!item.segments && item.segments.length > 1;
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
                      opacity: active ? 1 : 0.9,
                    }}>
                    {hasSegments && active
                      ? item.segments!.map((segment, segmentIndex) => (
                          <Text
                            key={`${segment.startMs}-${segmentIndex}`}
                            style={{
                              color:
                                segmentIndex <= activeSegment
                                  ? undefined
                                  : colors.textFaint,
                            }}>
                            {segment.text}
                            {segmentIndex < item.segments!.length - 1 ? ' ' : ''}
                          </Text>
                        ))
                      : item.text || '♪'}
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
        点击任意歌词可跳转播放
      </Text>

      {/* 桌面歌词开关：右下角单个汉字「词」，默认灰色描边，开启后填色 */}
      <Pressable
        accessibilityRole="switch"
        accessibilityState={{checked: desktopLyricsOn}}
        accessibilityLabel={desktopLyricsOn ? '关闭桌面歌词' : '开启桌面歌词'}
        onPress={onToggleDesktopLyrics}
        style={({pressed}) => [
          styles.desktopLyricsButton,
          {
            bottom: 16 + insets.bottom,
            backgroundColor: desktopLyricsOn ? colors.accent : colors.surface,
            borderColor: desktopLyricsOn ? colors.accent : colors.border,
            opacity: pressed ? 0.78 : 1,
          },
        ]}>
        <Text
          style={{
            color: desktopLyricsOn ? '#15171C' : colors.textDim,
            fontSize: fs(17),
            fontWeight: '800',
          }}>
          词
        </Text>
      </Pressable>
      {/* 歌词制作入口：右侧浮动按钮（距右 2%、距顶 60%），做新增/修改歌词 */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="歌词制作"
        onPress={onOpenEditor}
        style={({pressed}) => [
          styles.editorButton,
          {
            backgroundColor: colors.surface,
            borderColor: colors.border,
            opacity: pressed ? 0.78 : 1,
          },
        ]}>
        <IconImage source={lyricsIcon} size={16} color={colors.accent} />
        <Text
          style={{
            color: colors.accent,
            fontSize: fs(12),
            fontWeight: '700',
            marginLeft: 4,
          }}>
          制作
        </Text>
      </Pressable>
      {/* 删除本地歌词：放在「制作」下面，二次确认后删除当前歌曲的本地歌词 */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="删除本地歌词"
        onPress={onDeleteLocalLyrics}
        style={({pressed}) => [
          styles.deleteLyricsButton,
          {
            backgroundColor: colors.surface,
            borderColor: colors.danger,
            opacity: pressed ? 0.78 : 1,
          },
        ]}>
        <Text
          style={{
            color: colors.danger,
            fontSize: fs(12),
            fontWeight: '700',
          }}>
          删
        </Text>
      </Pressable>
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
  desktopLyricsButton: {
    position: 'absolute',
    right: 18,
    width: 46,
    height: 46,
    borderRadius: 23,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editorButton: {
    position: 'absolute',
    right: '2%',
    top: '60%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    height: 40,
    paddingHorizontal: 12,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
  },
  deleteLyricsButton: {
    position: 'absolute',
    right: '2%',
    top: '60%',
    marginTop: 50,
    alignItems: 'center',
    justifyContent: 'center',
    height: 40,
    paddingHorizontal: 18,
    borderRadius: 20,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
