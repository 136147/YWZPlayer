import React, {useCallback, useState} from 'react';
import {
  Alert,
  Linking,
  Modal,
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
import type {AppInfo, AsrEngine, AsrLanguageId, AsrModelId, OrientationMode} from '../types';
import type {RootStackParamList} from '../navigation/types';
import {formatDateTime} from '../utils/format';
import {clearDiagLog, exportDiagLog} from '../services/diag';
import {
  ASR_LANGUAGES,
  ASR_MODELS,
  DEFAULT_ASR_MODEL,
  deleteModel,
  downloadModel,
  getModelLocalPath,
} from '../services/whisperAsr';
import {
  SENSEVOICE_MODEL,
  deleteSenseVoiceModel,
  downloadSenseVoiceModel,
  getSenseVoiceLocalPath,
} from '../services/senseVoiceAsr';
import {SORT_OPTIONS, sortLabel} from '../utils/sort';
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

/** 通用底部选择弹窗（主题 / 排序 / 模型 / 语言共用） */
function ChoiceModal({
  visible,
  title,
  onClose,
  children,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const {colors, fs} = useTheme();
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.modalOverlay} onPress={onClose}>
        <Pressable
          style={[
            styles.modalCard,
            {backgroundColor: colors.surfaceHigh, borderColor: colors.border},
          ]}
          onPress={event => event.stopPropagation()}>
          <Text style={{color: colors.text, fontSize: fs(16), fontWeight: '800'}}>
            {title}
          </Text>
          {children}
          <Pressable
            onPress={onClose}
            style={({pressed}) => [
              styles.modalClose,
              {borderColor: colors.border, opacity: pressed ? 0.7 : 1},
            ]}>
            <Text style={{color: colors.textDim, fontSize: fs(13)}}>关闭</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const FORMAT_CHIPS = ['MP3', 'FLAC', 'AAC', 'M4A', 'OGG', 'OPUS', 'WAV', 'AIFF', 'MKA', 'AMR', 'MIDI'];

type ModalKind = 'theme' | 'sort' | 'model' | 'language' | 'engine' | null;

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
  const [modal, setModal] = useState<ModalKind>(null);
  /** 模型本机状态：true=已下载，false=未下载 */
  const [modelDownloaded, setModelDownloaded] = useState<Record<string, boolean>>({});
  /** 下载进度 0~100；undefined 表示没有在下载 */
  const [modelProgress, setModelProgress] = useState<Record<string, number>>({});
  const [senseVoiceDownloaded, setSenseVoiceDownloaded] = useState(false);
  const [senseVoiceProgress, setSenseVoiceProgress] = useState<number | undefined>();

  const refreshModelStatus = useCallback(async () => {
    const entries = await Promise.all(
      ASR_MODELS.map(async option => {
        const local = await getModelLocalPath(option.id);
        return [option.id, !!local] as const;
      }),
    );
    setModelDownloaded(Object.fromEntries(entries));
    const sense = await getSenseVoiceLocalPath();
    setSenseVoiceDownloaded(!!sense);
  }, []);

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
      refreshModelStatus().catch(() => undefined);
      return () => {
        alive = false;
      };
    }, [refreshModelStatus]),
  );

  const startDownload = useCallback(
    (id: AsrModelId) => {
      if (!settings.asrModel) {
        updateSettings({asrModel: DEFAULT_ASR_MODEL});
      }
      setModelProgress(prev => ({...prev, [id]: 0}));
      downloadModel(id, progress => {
        setModelProgress(prev => ({...prev, [id]: progress}));
      })
        .then(() => {
          setModelDownloaded(prev => ({...prev, [id]: true}));
          setModelProgress(prev => {
            const next = {...prev};
            delete next[id];
            return next;
          });
          Alert.alert('下载完成', '识别模型已保存到本机，可以在歌词制作页直接使用。');
        })
        .catch(error => {
          setModelProgress(prev => {
            const next = {...prev};
            delete next[id];
            return next;
          });
          Alert.alert(
            '下载失败',
            error instanceof Error ? error.message : String(error),
          );
        });
    },
    [settings.asrModel, updateSettings],
  );

  const startSenseVoiceDownload = useCallback(() => {
    setSenseVoiceProgress(0);
    downloadSenseVoiceModel(progress => setSenseVoiceProgress(progress))
      .then(() => {
        setSenseVoiceDownloaded(true);
        setSenseVoiceProgress(undefined);
        Alert.alert('下载完成', 'SenseVoiceSmall 已保存到本机，可以在歌词制作页直接使用。');
      })
      .catch(error => {
        setSenseVoiceProgress(undefined);
        Alert.alert('下载失败', error instanceof Error ? error.message : String(error));
      });
  }, []);

  const confirmDeleteSenseVoice = useCallback(() => {
    Alert.alert('清理模型', '确定删除本机上的 SenseVoiceSmall 模型吗？下次使用需要重新下载。', [
      {text: '取消', style: 'cancel'},
      {
        text: '删除',
        style: 'destructive',
        onPress: () => {
          deleteSenseVoiceModel()
            .then(ok => {
              if (!ok) {
                Alert.alert('删除失败', '文件暂时删不掉，可能正在被占用');
                return;
              }
              setSenseVoiceDownloaded(false);
            })
            .catch(error =>
              Alert.alert(
                '删除失败',
                error instanceof Error ? error.message : String(error),
              ),
            );
        },
      },
    ]);
  }, []);

  const confirmDelete = useCallback((id: AsrModelId, label: string) => {
    Alert.alert('清理模型', `确定删除本机上的 ${label} 模型文件吗？下次使用需要重新下载。`, [
      {text: '取消', style: 'cancel'},
      {
        text: '删除',
        style: 'destructive',
        onPress: () => {
          deleteModel(id)
            .then(ok => {
              if (!ok) {
                Alert.alert('删除失败', '文件暂时删不掉，可能正在被占用');
                return;
              }
              setModelDownloaded(prev => ({...prev, [id]: false}));
            })
            .catch(error =>
              Alert.alert(
                '删除失败',
                error instanceof Error ? error.message : String(error),
              ),
            );
        },
      },
    ]);
  }, []);

  const currentModel = ASR_MODELS.find(model => model.id === settings.asrModel) ?? ASR_MODELS[0];
  const currentLanguage =
    ASR_LANGUAGES.find(language => language.id === settings.asrLanguage) ?? ASR_LANGUAGES[0];
  const themeMeta = THEME_META.find(meta => meta.id === settings.theme) ?? THEME_META[0];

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
              ? '已开启：可读取歌曲所在目录里的 .lrc 歌词'
              : '未开启：只能读公共歌词目录（Download/YWZPlayer/lyrics）里的歌词；制作的歌词保存不受影响'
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

        <SectionTitle title="语音识别（歌词制作）" />
        <Row
          label="识别引擎"
          hint={
            settings.asrEngine === 'sensevoice'
              ? 'SenseVoiceSmall：粤语识别明显更好；模型需单独下载（约 239MB）'
              : 'whisper.cpp：普通话为主，中文准确率 79%~90%'
          }
          onPress={() => setModal('engine')}
          right={
            <View style={styles.valueRight}>
              <Text style={{color: colors.textDim, fontSize: fs(12)}}>
                {settings.asrEngine === 'sensevoice' ? 'SenseVoice' : 'whisper'}
              </Text>
              <IconImage source={chevronRightIcon} size={24} color={colors.textFaint} />
            </View>
          }
        />
        <Row
          label="识别模型"
          hint={
            settings.asrEngine === 'sensevoice'
              ? `${SENSEVOICE_MODEL.sizeLabel} · ${SENSEVOICE_MODEL.note}`
              : `${currentModel.sizeLabel} · ${currentModel.note}`
          }
          onPress={() => {
            setModal('model');
            refreshModelStatus().catch(() => undefined);
          }}
          right={
            <View style={styles.valueRight}>
              <Text style={{color: colors.textDim, fontSize: fs(12)}}>
                {settings.asrEngine === 'sensevoice' ? SENSEVOICE_MODEL.label : currentModel.label}
              </Text>
              <IconImage source={chevronRightIcon} size={24} color={colors.textFaint} />
            </View>
          }
        />
        <Row
          label="识别语言"
          hint="默认普通话；只有切到「自动识别」时才会让模型自己判断"
          onPress={() => setModal('language')}
          right={
            <View style={styles.valueRight}>
              <Text style={{color: colors.textDim, fontSize: fs(12)}}>{currentLanguage.label}</Text>
              <IconImage source={chevronRightIcon} size={24} color={colors.textFaint} />
            </View>
          }
        />
        <Row
          label="模型文件管理"
          hint="查看已下载的模型、下载新模型或清理占用空间"
          onPress={() => {
            setModal('model');
            refreshModelStatus().catch(() => undefined);
          }}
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
        <Row
          label="主题外观"
          hint={themeMeta.description}
          onPress={() => setModal('theme')}
          right={
            <View style={styles.valueRight}>
              <View
                style={[
                  styles.swatch,
                  {
                    backgroundColor: THEMES[settings.theme].background,
                    borderColor: THEMES[settings.theme].border,
                  },
                ]}>
                <View
                  style={[styles.swatchDot, {backgroundColor: THEMES[settings.theme].accent}]}
                />
              </View>
              <Text style={{color: colors.textDim, fontSize: fs(12), minWidth: 48, textAlign: 'right'}}>
                {themeMeta.label}
              </Text>
              <IconImage source={chevronRightIcon} size={24} color={colors.textFaint} />
            </View>
          }
        />

        <SectionTitle title="排序与歌词" />
        <Row
          label="曲库默认排序"
          hint="首页「全部歌曲」的顺序；可按标题、艺术家、专辑或添加时间"
          onPress={() => setModal('sort')}
          right={
            <View style={styles.valueRight}>
              <Text style={{color: colors.textDim, fontSize: fs(12)}}>{sortLabel(settings.sort)}</Text>
              <IconImage source={chevronRightIcon} size={24} color={colors.textFaint} />
            </View>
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

        <Row
          label="本地歌词库"
          hint="歌词统一存放在 Download/YWZPlayer/lyrics，这里只列打轴的 .ywzlrc：查看、修改、重命名或删除"
          onPress={() => navigation.navigate('LocalLyrics')}
          right={
            <View style={styles.valueRight}>
              <Text style={{color: colors.textDim, fontSize: fs(12)}}>管理</Text>
              <IconImage source={chevronRightIcon} size={24} color={colors.textFaint} />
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
        <Row
          label="清空诊断日志"
          hint="日志只增不减会越积越大；排查完或导出后点这里清空，下次播放重新记录"
          onPress={() => {
            Alert.alert(
              '清空诊断日志',
              '确定删除本机已记录的诊断日志吗？已导出到「下载」目录的文件不受影响。',
              [
                {text: '取消', style: 'cancel'},
                {
                  text: '清空',
                  style: 'destructive',
                  onPress: () => {
                    clearDiagLog();
                    Alert.alert('已清空', '诊断日志已删除，之后的播放会重新开始记录');
                  },
                },
              ],
            );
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

      {/* 主题选择弹窗：外部只显示当前主题名，点开才能切换 */}
      <ChoiceModal visible={modal === 'theme'} title="选择主题" onClose={() => setModal(null)}>
        {THEME_META.map(meta => {
          const active = settings.theme === meta.id;
          const palette = THEMES[meta.id];
          return (
            <Pressable
              key={meta.id}
              onPress={() => {
                updateSettings({theme: meta.id});
                setModal(null);
              }}
              style={({pressed}) => [
                styles.modalOption,
                {backgroundColor: pressed ? colors.surfaceAlt : 'transparent'},
              ]}>
              <View style={{flex: 1}}>
                <Text style={{color: colors.text, fontSize: fs(14), fontWeight: '700'}}>
                  {meta.label}
                </Text>
                <Text style={{color: colors.textFaint, fontSize: fs(11), marginTop: 2}}>
                  {meta.description}
                </Text>
              </View>
              <View
                style={[
                  styles.swatch,
                  {backgroundColor: palette.background, borderColor: palette.border},
                ]}>
                <View style={[styles.swatchDot, {backgroundColor: palette.accent}]} />
              </View>
              <Text
                style={{
                  color: active ? colors.accent : 'transparent',
                  fontSize: fs(15),
                  fontWeight: '900',
                  width: 20,
                  textAlign: 'right',
                }}>
                ✓
              </Text>
            </Pressable>
          );
        })}
      </ChoiceModal>

      {/* 曲库默认排序弹窗（含“按专辑”） */}
      <ChoiceModal visible={modal === 'sort'} title="曲库默认排序" onClose={() => setModal(null)}>
        {SORT_OPTIONS.map(option => {
          const active = settings.sort === option.value;
          return (
            <Pressable
              key={option.value}
              onPress={() => {
                updateSettings({sort: option.value});
                setModal(null);
              }}
              style={({pressed}) => [
                styles.modalOption,
                {backgroundColor: pressed ? colors.surfaceAlt : 'transparent'},
              ]}>
              <Text style={{color: colors.text, fontSize: fs(14), fontWeight: '600'}}>
                {option.menuLabel}
              </Text>
              <Text
                style={{
                  color: active ? colors.accent : 'transparent',
                  fontSize: fs(15),
                  fontWeight: '900',
                }}>
                ✓
              </Text>
            </Pressable>
          );
        })}
      </ChoiceModal>

      {/* 识别引擎弹窗 */}
      <ChoiceModal
        visible={modal === 'engine'}
        title="识别引擎"
        onClose={() => setModal(null)}>
        {(
          [
            {
              id: 'whisper' as AsrEngine,
              label: 'whisper.cpp',
              hint: '普通话 small/medium，模型 181~539MB；中文准确率 79%~90%（无粤语专用模型）',
            },
            {
              id: 'sensevoice' as AsrEngine,
              label: 'SenseVoiceSmall',
              hint: '普通话/粤语/日语/英语；粤语识别明显更好，模型约 239MB',
            },
          ] as const
        ).map(option => {
          const active = settings.asrEngine === option.id;
          return (
            <Pressable
              key={option.id}
              onPress={() => {
                updateSettings({asrEngine: option.id});
                setModal(null);
              }}
              style={({pressed}) => [
                styles.modalOption,
                {backgroundColor: pressed ? colors.surfaceAlt : 'transparent'},
              ]}>
              <View style={{flex: 1}}>
                <Text style={{color: colors.text, fontSize: fs(14), fontWeight: '600'}}>
                  {option.label}
                </Text>
                <Text style={{color: colors.textFaint, fontSize: fs(11), marginTop: 2}}>
                  {option.hint}
                </Text>
              </View>
              <Text
                style={{
                  color: active ? colors.accent : 'transparent',
                  fontSize: fs(15),
                  fontWeight: '900',
                }}>
                ✓
              </Text>
            </Pressable>
          );
        })}
      </ChoiceModal>

      {/* 识别语言弹窗 */}
      <ChoiceModal
        visible={modal === 'language'}
        title="识别语言"
        onClose={() => setModal(null)}>
        {ASR_LANGUAGES.map(language => {
          const active = settings.asrLanguage === language.id;
          return (
            <Pressable
              key={language.id}
              onPress={() => {
                updateSettings({asrLanguage: language.id as AsrLanguageId});
                setModal(null);
              }}
              style={({pressed}) => [
                styles.modalOption,
                {backgroundColor: pressed ? colors.surfaceAlt : 'transparent'},
              ]}>
              <View style={{flex: 1}}>
                <Text style={{color: colors.text, fontSize: fs(14), fontWeight: '600'}}>
                  {language.label}
                </Text>
                <Text style={{color: colors.textFaint, fontSize: fs(11), marginTop: 2}}>
                  {language.id === 'auto'
                    ? '模型自己判断语言；只有在知道歌曲语种时才准'
                    : `whisper language=${language.whisper ?? ''}`}
                </Text>
              </View>
              <Text
                style={{
                  color: active ? colors.accent : 'transparent',
                  fontSize: fs(15),
                  fontWeight: '900',
                }}>
                ✓
              </Text>
            </Pressable>
          );
        })}
      </ChoiceModal>

      {/* 模型查询/下载/清理弹窗 */}
      <ChoiceModal
        visible={modal === 'model'}
        title="识别模型"
        onClose={() => setModal(null)}>
        <Text style={{color: colors.textFaint, fontSize: fs(11), lineHeight: 16}}>
          只列出实测中文准确率 &gt; 50% 的模型；下载在系统通知栏显示进度，可切后台继续。
        </Text>
        <View
          style={[
            styles.modelRow,
            {
              borderColor: settings.asrEngine === 'sensevoice' ? colors.accent : colors.border,
              backgroundColor: colors.surfaceAlt,
              marginTop: 4,
            },
          ]}>
          <Pressable
            style={{flex: 1}}
            onPress={() => {
              updateSettings({asrEngine: 'sensevoice'});
              setModal(null);
            }}>
            <View style={{flexDirection: 'row', alignItems: 'center', gap: 6}}>
              <Text style={{color: colors.text, fontSize: fs(14), fontWeight: '700'}}>
                {SENSEVOICE_MODEL.label}
              </Text>
              {settings.asrEngine === 'sensevoice' ? (
                <Text style={{color: colors.accent, fontSize: fs(10), fontWeight: '800'}}>
                  当前引擎
                </Text>
              ) : null}
            </View>
            <Text style={{color: colors.textFaint, fontSize: fs(11), marginTop: 3}}>
              {SENSEVOICE_MODEL.sizeLabel} · {SENSEVOICE_MODEL.note}
            </Text>
            <Text
              style={{
                color: senseVoiceDownloaded ? colors.accent : colors.textFaint,
                fontSize: fs(11),
                marginTop: 3,
              }}>
              {senseVoiceProgress !== undefined
                ? `下载中 ${Math.round(senseVoiceProgress)}%`
                : senseVoiceDownloaded
                  ? '已下载到本机'
                  : '未下载'}
            </Text>
          </Pressable>
          {senseVoiceProgress !== undefined ? (
            <Text style={{color: colors.accent, fontSize: fs(12), fontWeight: '700'}}>
              {Math.round(senseVoiceProgress)}%
            </Text>
          ) : senseVoiceDownloaded ? (
            <Pressable
              onPress={confirmDeleteSenseVoice}
              style={({pressed}) => [
                styles.modelAction,
                {
                  borderColor: colors.danger,
                  backgroundColor: pressed ? colors.surfaceAlt : 'transparent',
                },
              ]}>
              <Text style={{color: colors.danger, fontSize: fs(12)}}>清理</Text>
            </Pressable>
          ) : (
            <Pressable
              onPress={startSenseVoiceDownload}
              style={({pressed}) => [
                styles.modelAction,
                {
                  backgroundColor: colors.accent,
                  borderColor: colors.accent,
                  opacity: pressed ? 0.85 : 1,
                },
              ]}>
              <Text style={{color: colors.onAccent, fontSize: fs(12), fontWeight: '800'}}>
                下载
              </Text>
            </Pressable>
          )}
        </View>
        {ASR_MODELS.map(option => {
          const active = settings.asrModel === option.id;
          const progress = modelProgress[option.id];
          const downloading = progress !== undefined;
          const downloaded = !!modelDownloaded[option.id];
          return (
            <View
              key={option.id}
              style={[
                styles.modelRow,
                {
                  borderColor: active ? colors.accent : colors.border,
                  backgroundColor: colors.surfaceAlt,
                },
              ]}>
              <Pressable
                style={{flex: 1}}
                onPress={() => updateSettings({asrModel: option.id})}>
                <View style={{flexDirection: 'row', alignItems: 'center', gap: 6}}>
                  <Text style={{color: colors.text, fontSize: fs(14), fontWeight: '700'}}>
                    {option.label}
                  </Text>
                  {active ? (
                    <Text style={{color: colors.accent, fontSize: fs(10), fontWeight: '800'}}>
                      当前使用
                    </Text>
                  ) : null}
                </View>
                <Text style={{color: colors.textFaint, fontSize: fs(11), marginTop: 3}}>
                  {option.sizeLabel} · {option.note}
                </Text>
                <Text
                  style={{
                    color: downloaded ? colors.accent : colors.textFaint,
                    fontSize: fs(11),
                    marginTop: 3,
                  }}>
                  {downloading
                    ? `下载中 ${Math.round(progress ?? 0)}%`
                    : downloaded
                      ? '已下载到本机'
                      : '未下载'}
                </Text>
              </Pressable>
              {downloading ? (
                <Text style={{color: colors.accent, fontSize: fs(12), fontWeight: '700'}}>
                  {Math.round(progress ?? 0)}%
                </Text>
              ) : downloaded ? (
                <Pressable
                  onPress={() => confirmDelete(option.id, option.label)}
                  style={({pressed}) => [
                    styles.modelAction,
                    {
                      borderColor: colors.danger,
                      backgroundColor: pressed ? colors.surfaceAlt : 'transparent',
                    },
                  ]}>
                  <Text style={{color: colors.danger, fontSize: fs(12)}}>清理</Text>
                </Pressable>
              ) : (
                <Pressable
                  onPress={() => startDownload(option.id)}
                  style={({pressed}) => [
                    styles.modelAction,
                    {
                      backgroundColor: colors.accent,
                      borderColor: colors.accent,
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}>
                  <Text style={{color: colors.onAccent, fontSize: fs(12), fontWeight: '800'}}>
                    下载
                  </Text>
                </Pressable>
              )}
            </View>
          );
        })}
      </ChoiceModal>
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
  valueRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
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
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    borderRadius: 16,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 18,
    gap: 10,
    maxHeight: '80%',
  },
  modalOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 11,
    paddingHorizontal: 8,
    borderRadius: 10,
    gap: 12,
  },
  modalClose: {
    marginTop: 6,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingVertical: 10,
    alignItems: 'center',
  },
  modelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 10,
  },
  modelAction: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
});
