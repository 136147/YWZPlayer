import React, {useCallback, useState} from 'react';
import {
  Alert,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import {useFocusEffect, useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';

import {useLibrary} from '../state/LibraryContext';
import {usePlayer} from '../state/PlayerContext';
import {THEMES, THEME_META, useTheme} from '../theme/theme';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {getAppInfo, getPermissionStatus} from '../services/scanner';
import type {AppInfo, OrientationMode, SortMode} from '../types';
import type {RootStackParamList} from '../navigation/types';
import {formatDateTime} from '../utils/format';
import {exportDiagLog} from '../services/diag';
import {IconImage, Screen} from '../components/Common';
import chevronRightIcon from '../assets/icons/chevron_right.png';

function Row({
  label,
  hint,
  right,
  onPress,
  danger,
}: {
  label: string;
  hint?: string;
  right?: React.ReactNode;
  onPress?: () => void;
  danger?: boolean;
}) {
  const {colors, fs} = useTheme();
  const content = (
    <View style={styles.row}>
      <View style={{flex: 1}}>
        <Text
          style={{
            color: danger ? colors.danger : colors.text,
            fontSize: fs(14),
            fontWeight: '600',
          }}>
          {label}
        </Text>
        {hint ? (
          <Text style={{color: colors.textFaint, fontSize: fs(11), marginTop: 3}}>
            {hint}
          </Text>
        ) : null}
      </View>
      {right}
    </View>
  );
  if (!onPress) {
    return content;
  }
  return (
    <Pressable
      onPress={onPress}
      style={({pressed}) => [
        {backgroundColor: pressed ? colors.surfaceHigh : 'transparent'},
      ]}>
      {content}
    </Pressable>
  );
}

function SectionTitle({title}: {title: string}) {
  const {colors, fs} = useTheme();
  return (
    <Text
      style={{
        color: colors.accent,
        fontSize: fs(12),
        fontWeight: '700',
        letterSpacing: 1,
        paddingHorizontal: 20,
        paddingTop: 20,
        paddingBottom: 6,
      }}>
      {title}
    </Text>
  );
}

function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: {label: string; value: T}[];
  value: T;
  onChange: (value: T) => void;
}) {
  const {colors, fs} = useTheme();
  return (
    <View
      style={[
        styles.segmented,
        {backgroundColor: colors.surfaceAlt, borderColor: colors.border},
      ]}>
      {options.map(option => {
        const active = option.value === value;
        return (
          <Pressable
            key={option.value}
            onPress={() => onChange(option.value)}
            style={[
              styles.segment,
              active && {backgroundColor: colors.accent},
            ]}>
            <Text
              style={{
                color: active ? colors.onAccent : colors.textDim,
                fontSize: fs(12),
                fontWeight: active ? '800' : '500',
              }}>
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const FORMAT_CHIPS = ['MP3', 'FLAC', 'AAC', 'M4A', 'OGG', 'OPUS', 'WAV', 'AIFF', 'MKA', 'AMR', 'MIDI'];

export function SettingsScreen() {
  const {
    songs,
    playlists,
    favoriteSongs,
    settings,
    updateSettings,
    lastScan,
    scanning,
    scanLibrary,
    openAllFilesSettings,
    dirs,
  } = useLibrary();
  const {queue, clearPlayback} = usePlayer();
  const {colors, fs} = useTheme();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [allFiles, setAllFiles] = useState(false);
  const insets = useSafeAreaInsets();
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);

  useFocusEffect(
    useCallback(() => {
      let alive = true;
      getPermissionStatus()
        .then(status => {
          if (alive) {
            setAllFiles(!!status.allFiles);
          }
        })
        .catch(() => undefined);
      getAppInfo()
        .then(info => {
          if (alive) {
            setAppInfo(info);
          }
        })
        .catch(() => undefined);
      return () => {
        alive = false;
      };
    }, []),
  );

  return (
    <Screen>
      <ScrollView contentContainerStyle={{paddingBottom: 40 + insets.bottom}}>
        <View style={{paddingHorizontal: 20, paddingTop: 2}}>
          <Text style={{color: colors.text, fontSize: fs(24), fontWeight: '900'}}>
            设置
          </Text>
          <Text style={{color: colors.textDim, fontSize: fs(12), marginTop: 4}}>
            所有数据只保存在本机，不联网、不上传。
          </Text>
        </View>

        <SectionTitle title="曲库" />
        <Row
          label="扫描本地音频"
          hint={`当前曲库 ${songs.length} 首 · ${playlists.length} 个歌单 · ${favoriteSongs.length} 首收藏`}
          right={
            <Pressable
              onPress={scanLibrary}
              disabled={scanning}
              style={({pressed}) => [
                styles.pill,
                {
                  backgroundColor: colors.accent,
                  opacity: scanning ? 0.6 : pressed ? 0.85 : 1,
                },
              ]}>
              <Text style={{color: colors.onAccent, fontSize: fs(12), fontWeight: '800'}}>
                {scanning ? '扫描中' : '立即扫描'}
              </Text>
            </Pressable>
          }
        />
        <Row
          label="上次扫描"
          hint="只收录时长 ≥ 30 秒的音频文件，视频格式会被跳过"
          right={
            <Text style={{color: colors.textDim, fontSize: fs(12)}}>
              {lastScan ? formatDateTime(lastScan) : '从未'}
            </Text>
          }
        />
        <Row
          label="所有文件访问权限"
          hint={
            allFiles
              ? '已开启：可读取 .lrc 歌词文件'
              : '未开启：歌词显示需要手动授予（可选）'
          }
          right={
            <Pressable
              onPress={() => {
                openAllFilesSettings().catch(() => Linking.openSettings());
              }}
              style={({pressed}) => [
                styles.pillGhost,
                {
                  borderColor: colors.border,
                  backgroundColor: pressed ? colors.surfaceHigh : 'transparent',
                },
              ]}>
              <Text style={{color: colors.accent, fontSize: fs(12)}}>
                {allFiles ? '已开启' : '去开启'}
              </Text>
            </Pressable>
          }
        />

        <Row
          label="文件夹管理"
          hint={
            dirs.length
              ? `扫描到 ${dirs.length} 个文件夹 · 收录 ${dirs.filter(dir => dir.enabled).length} 个；可手动增删文件夹、排除录音目录`
              : '手动选择哪些文件夹的歌曲进曲库，并可排除通话录音等目录'
          }
          onPress={() => navigation.navigate('Folders')}
          right={<IconImage source={chevronRightIcon} size={24} color={colors.textFaint} />}
        />

        <SectionTitle title="播放" />
        <Row
          label="启动时继续上次播放"
          hint="退出或被杀后记住队列、来源歌单与进度；退出时为播放状态则重开自动续播"
          right={
            <Switch
              value={settings.resumeLastPlayback}
              onValueChange={value =>
                updateSettings({resumeLastPlayback: value})
              }
              trackColor={{false: colors.surfaceHigh, true: colors.accentDim}}
              thumbColor={settings.resumeLastPlayback ? colors.accent : colors.textFaint}
            />
          }
        />
        <Row
          label="快速歌词跳转"
          hint="在播放页点击封面可直接进入歌词页；关闭后点封面不再跳转"
          right={
            <Switch
              value={settings.quickLyricsJump}
              onValueChange={value =>
                updateSettings({quickLyricsJump: value})
              }
              trackColor={{false: colors.surfaceHigh, true: colors.accentDim}}
              thumbColor={settings.quickLyricsJump ? colors.accent : colors.textFaint}
            />
          }
        />
        <Row
          label="清空播放队列"
          hint={`当前队列 ${queue.length} 首`}
          danger={queue.length > 0}
          onPress={
            queue.length > 0
              ? () => {
                  Alert.alert(
                    '清空播放队列',
                    '清空后播放队列里的歌曲都会被移除，当前播放也会停止。确定要清空吗？',
                    [
                      {text: '取消', style: 'cancel'},
                      {
                        text: '清空',
                        style: 'destructive',
                        onPress: clearPlayback,
                      },
                    ],
                  );
                }
              : undefined
          }
          right={<IconImage source={chevronRightIcon} size={24} color={colors.textFaint} />}
        />

        <SectionTitle title="外观与布局" />
        <Row
          label="屏幕方向"
          hint="默认竖屏；横屏下播放页自动切换为左右分栏"
          right={
            <Segmented<OrientationMode>
              options={[
                {label: '自动', value: 'auto'},
                {label: '竖屏', value: 'portrait'},
                {label: '横屏', value: 'landscape'},
              ]}
              value={settings.orientation}
              onChange={value => updateSettings({orientation: value})}
            />
          }
        />

        <SectionTitle title="主题" />
        {THEME_META.map(meta => {
          const active = settings.theme === meta.id;
          const palette = THEMES[meta.id];
          return (
            <Row
              key={meta.id}
              label={meta.label}
              hint={meta.description}
              onPress={() => updateSettings({theme: meta.id})}
              right={
                <View style={styles.themeRight}>
                  <View
                    style={[
                      styles.swatch,
                      {
                        backgroundColor: palette.background,
                        borderColor: palette.border,
                      },
                    ]}>
                    <View
                      style={[
                        styles.swatchDot,
                        {backgroundColor: palette.accent},
                      ]}
                    />
                  </View>
                  <Text
                    style={{
                      color: active ? colors.accent : colors.textFaint,
                      fontSize: fs(14),
                      fontWeight: '700',
                      minWidth: 18,
                    }}>
                    {active ? '✓' : ''}
                  </Text>
                </View>
              }
            />
          );
        })}

        <SectionTitle title="排序与歌词" />
        <Row
          label="曲库默认排序"
          hint="首页「全部歌曲」的顺序；选「艺术家」时按艺术家分组显示"
          right={
            <Segmented<SortMode>
              options={[
                {label: '标题', value: 'title'},
                {label: '艺术家', value: 'artist'},
                {label: '添加时间', value: 'added'},
              ]}
              value={settings.sort}
              onChange={value => updateSettings({sort: value})}
            />
          }
        />
        <Row
          label="歌词偏移"
          hint="歌词整体提前/延后，单位毫秒"
          right={
            <View style={styles.offsetRow}>
              <Pressable
                onPress={() =>
                  updateSettings({lyricOffsetMs: settings.lyricOffsetMs - 100})
                }
                style={[styles.offsetButton, {borderColor: colors.border}]}>
                <Text style={{color: colors.text, fontSize: fs(14)}}>−</Text>
              </Pressable>
              <Text
                style={{
                  color: settings.lyricOffsetMs === 0 ? colors.textDim : colors.accent,
                  fontSize: fs(13),
                  minWidth: 74,
                  textAlign: 'center',
                }}>
                {settings.lyricOffsetMs > 0 ? '+' : ''}
                {settings.lyricOffsetMs} ms
              </Text>
              <Pressable
                onPress={() =>
                  updateSettings({lyricOffsetMs: settings.lyricOffsetMs + 100})
                }
                style={[styles.offsetButton, {borderColor: colors.border}]}>
                <Text style={{color: colors.text, fontSize: fs(14)}}>＋</Text>
              </Pressable>
              <Pressable
                onPress={() => updateSettings({lyricOffsetMs: 0})}
                style={{marginLeft: 6}}>
                <Text style={{color: colors.textFaint, fontSize: fs(11)}}>重置</Text>
              </Pressable>
            </View>
          }
        />

        <SectionTitle title="关于" />
        <Row
          label="YWZPlayer"
          hint="YWZ Music · 本地纯净播放器"
          right={
            <Text style={{color: colors.textDim, fontSize: fs(12)}}>
              v{appInfo?.versionName ?? '1.0.0'}
            </Text>
          }
        />
        <Row
          label="导出诊断日志"
          hint="播放问题排查用：导出到系统「下载」目录后发给开发者"
          onPress={() => {
            exportDiagLog()
              .then(path => {
                Alert.alert(
                  '已导出',
                  path
                    ? `诊断日志已保存到：\n${path}`
                    : '暂无日志：请先播放一段时间再导出',
                );
              })
              .catch(() => Alert.alert('导出失败', '请稍后重试'));
          }}
        />
        <View style={{paddingHorizontal: 20, paddingTop: 10}}>
          <Text style={{color: colors.textFaint, fontSize: fs(11), marginBottom: 8}}>
            支持的音频格式
          </Text>
          <View style={styles.chips}>
            {FORMAT_CHIPS.map(chip => (
              <View
                key={chip}
                style={[
                  styles.chip,
                  {backgroundColor: colors.surface, borderColor: colors.border},
                ]}>
                <Text style={{color: colors.textDim, fontSize: fs(10)}}>{chip}</Text>
              </View>
            ))}
          </View>
          <Text
            style={{
              color: colors.textFaint,
              fontSize: fs(11),
              lineHeight: fs(17),
              marginTop: 12,
            }}>
            播放引擎基于 ExoPlayer（react-native-video）。扫描通过 Android MediaStore
            完成，歌曲标题/艺术家/专辑/封面均取自系统媒体库；同名 .lrc 文件会自动作为歌词。
          </Text>
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: 'rgba(255,255,255,0.06)',
    gap: 12,
  },
  section: {
    paddingHorizontal: 20,
  },
  pill: {
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  pillGhost: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  segmented: {
    flexDirection: 'row',
    borderRadius: 9,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 2,
  },
  segment: {
    borderRadius: 7,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  offsetRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  offsetButton: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 7,
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  themeRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  swatch: {
    width: 30,
    height: 30,
    borderRadius: 9,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatchDot: {
    width: 12,
    height: 12,
    borderRadius: 6,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  chip: {
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
});
