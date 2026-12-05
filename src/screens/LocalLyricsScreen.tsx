import React, {useCallback, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  ToastAndroid,
  View,
} from 'react-native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {useFocusEffect} from '@react-navigation/native';

import type {RootStackParamList} from '../navigation/types';
import {usePlayer} from '../state/PlayerContext';
import {useLibrary} from '../state/LibraryContext';
import {useTheme} from '../theme/theme';
import arrowBackIcon from '../assets/icons/arrow_back.png';
import folderOpenIcon from '../assets/icons/folder_open.png';
import {IconButton, PrimaryButton, Screen} from '../components/Common';
import {
  deleteLyricsFile,
  getLyricsDir,
  getPublicLyricsDir,
  listLocalLyrics,
  openDirectory,
  readLyricsFile,
  renameLocalLyricsFile,
  writeLocalLyricsFile,
  type LocalLyricsEntry,
} from '../services/scanner';
import {bumpLyricsRevision} from '../services/lyricsRevision';
import {lyricsBaseName} from '../services/lyricsFile';
import {YWZ_LYRICS_EXTENSION} from '../utils/ywzlrc';

type Props = NativeStackScreenProps<RootStackParamList, 'LocalLyrics'>;

function stripExtension(fileName: string): string {
  const dot = fileName.lastIndexOf('.');
  return dot > 0 ? fileName.slice(0, dot) : fileName;
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  if (bytes >= 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${bytes} B`;
}

function formatTime(timestamp: number): string {
  if (!timestamp) {
    return '';
  }
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

export function LocalLyricsScreen({navigation}: Props) {
  const {colors, fs, ss} = useTheme();
  const {pause} = usePlayer();
  const {songs} = useLibrary();
  const [items, setItems] = useState<LocalLyricsEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [editing, setEditing] = useState<LocalLyricsEntry | null>(null);
  const [editText, setEditText] = useState('');
  const [editLoading, setEditLoading] = useState(false);
  const [renaming, setRenaming] = useState<LocalLyricsEntry | null>(null);
  const [renameText, setRenameText] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const list = await listLocalLyrics();
    setItems(list);
    setLoading(false);
    setRefreshing(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      load().catch(() => setLoading(false));
    }, [load]),
  );

  const onRefresh = () => {
    setRefreshing(true);
    load().catch(() => setRefreshing(false));
  };

  /** 右上角文件夹按钮：跳系统文件管理器打开歌词存放目录（Download/YWZPlayer/lyrics） */
  const openLyricsDir = useCallback(async () => {
    try {
      const dir = await getLyricsDir();
      const opened = await openDirectory(dir);
      if (!opened) {
        ToastAndroid.show('系统文件管理器打不开该目录', ToastAndroid.SHORT);
      }
    } catch {
      const fallback = await getPublicLyricsDir().catch(() => '');
      const opened = fallback ? await openDirectory(fallback) : false;
      if (!opened) {
        ToastAndroid.show('打开目录失败', ToastAndroid.SHORT);
      }
    }
  }, []);

  const openEditor = async (entry: LocalLyricsEntry) => {
    setEditing(entry);
    setEditText('');
    setEditLoading(true);
    try {
      const result = await readLyricsFile(entry.path);
      setEditText(result.content);
    } catch {
      setEditText('');
      Alert.alert('读取失败', `无法读取 ${entry.fileName}`);
    } finally {
      setEditLoading(false);
    }
  };

  const openMakeLyrics = (entry: LocalLyricsEntry) => {
    const base = stripExtension(entry.fileName);
    const song = songs.find(item => lyricsBaseName(item) === base);
    if (!song) {
      Alert.alert(
        '找不到对应的歌曲',
        '这首歌不在当前曲库中（可能歌曲文件被移动或删除了），只能编辑歌词文本。',
      );
      return;
    }
    pause();
    navigation.navigate('LyricsEditor', {songId: song.id});
  };

  const saveEditor = async () => {
    if (!editing) {
      return;
    }
    const trimmed = editText.trim();
    if (!trimmed) {
      Alert.alert('不能保存空内容', '歌词内容不能为空。');
      return;
    }
    if (editing.fileName.toLowerCase().endsWith(YWZ_LYRICS_EXTENSION)) {
      try {
        JSON.parse(trimmed);
      } catch {
        Alert.alert('内容不是合法 JSON', '保存后这首歌词可能无法显示，确定要保存吗？', [
          {text: '取消', style: 'cancel'},
          {text: '仍然保存', style: 'destructive', onPress: () => doSaveEditor(trimmed)},
        ]);
        return;
      }
    }
    await doSaveEditor(trimmed);
  };

  const doSaveEditor = async (content: string) => {
    if (!editing) {
      return;
    }
    setSaving(true);
    const path = await writeLocalLyricsFile(editing.fileName, content);
    setSaving(false);
    if (!path) {
      Alert.alert('保存失败', '无法写入歌词文件。');
      return;
    }
    bumpLyricsRevision();
    setEditing(null);
    await load();
  };

  const confirmRename = async () => {
    if (!renaming) {
      return;
    }
    const name = renameText.trim();
    if (!name) {
      Alert.alert('文件名不能为空', '请输入新的文件名。');
      return;
    }
    setSaving(true);
    const next = await renameLocalLyricsFile(renaming.fileName, name);
    setSaving(false);
    if (!next) {
      Alert.alert('重命名失败', '可能已存在同名歌词，或文件名不合法。');
      return;
    }
    bumpLyricsRevision();
    setRenaming(null);
    await load();
  };

  const confirmDelete = (entry: LocalLyricsEntry) => {
    Alert.alert('删除本地歌词', `确定删除「${stripExtension(entry.fileName)}」吗？删掉后这首歌会变回没有歌词。`, [
      {text: '取消', style: 'cancel'},
      {
        text: '删除',
        style: 'destructive',
        onPress: async () => {
          const ok = await deleteLyricsFile(entry.path);
          if (!ok) {
            Alert.alert('删除失败', `无法删除 ${entry.fileName}`);
            return;
          }
          bumpLyricsRevision();
          await load();
        },
      },
    ]);
  };

  return (
    <Screen>
      <View style={styles.header}>
        <IconButton icon={arrowBackIcon} onPress={() => navigation.goBack()} size={40} />
        <View style={styles.headerTitle}>
          <Text style={{color: colors.text, fontSize: fs(18), fontWeight: '800'}}>
            本地歌词库
          </Text>
          <Text style={{color: colors.textDim, fontSize: fs(11), marginTop: 2}}>
            {loading ? '读取中…' : `${items.length} 条`}
          </Text>
        </View>
        <IconButton
          icon={folderOpenIcon}
          iconSize={22}
          size={40}
          color={colors.textDim}
          accessibilityLabel="打开歌词存放目录"
          onPress={openLyricsDir}
        />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : items.length === 0 ? (
        <View style={styles.center}>
          <Text style={{color: colors.textDim, fontSize: fs(14)}}>还没有制作过歌词</Text>
          <Text
            style={{
              color: colors.textFaint,
              fontSize: fs(12),
              marginTop: 8,
              textAlign: 'center',
              paddingHorizontal: 40,
            }}>
            在歌词页点「制作」可以新增/修改歌词；保存过的歌词会出现在这里。
          </Text>
        </View>
      ) : (
        <ScrollView
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.accent}
              colors={[colors.accent]}
            />
          }
          contentContainerStyle={styles.listContent}>
          {items.map(entry => {
            return (
              <View
                key={entry.path}
                style={[
                  styles.card,
                  {backgroundColor: colors.surface, borderColor: colors.border},
                ]}>
                <View style={styles.cardHead}>
                  <Text
                    numberOfLines={1}
                    style={{color: colors.text, fontSize: fs(14), fontWeight: '700', flex: 1}}>
                    {stripExtension(entry.fileName)}
                  </Text>
                  <View
                    style={[
                      styles.badge,
                      {backgroundColor: colors.surfaceHigh, borderColor: colors.border},
                    ]}>
                    <Text style={{color: colors.textDim, fontSize: fs(10)}}>YWZ</Text>
                  </View>
                </View>
                <Text style={{color: colors.textFaint, fontSize: fs(11), marginTop: 4}}>
                  {`${entry.lineCount} 句 · ${formatSize(entry.size)} · ${formatTime(entry.updatedAt)}`}
                </Text>
                <View style={styles.actions}>
                  <Pressable
                    onPress={() => openMakeLyrics(entry)}
                    style={({pressed}) => [
                      styles.action,
                      {
                        borderColor: colors.accent,
                        backgroundColor: colors.accentDim,
                        opacity: pressed ? 0.7 : 1,
                      },
                    ]}>
                    <Text style={{color: colors.accent, fontSize: fs(12), fontWeight: '800'}}>
                      制作
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => openEditor(entry).catch(() => undefined)}
                    style={({pressed}) => [
                      styles.action,
                      {
                        borderColor: colors.border,
                        backgroundColor: colors.surfaceHigh,
                        opacity: pressed ? 0.7 : 1,
                      },
                    ]}>
                    <Text style={{color: colors.accent, fontSize: fs(12), fontWeight: '700'}}>
                      文本
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      setRenaming(entry);
                      setRenameText(stripExtension(entry.fileName));
                    }}
                    style={({pressed}) => [
                      styles.action,
                      {
                        borderColor: colors.border,
                        backgroundColor: colors.surfaceHigh,
                        opacity: pressed ? 0.7 : 1,
                      },
                    ]}>
                    <Text style={{color: colors.text, fontSize: fs(12), fontWeight: '700'}}>
                      重命名
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => confirmDelete(entry)}
                    style={({pressed}) => [
                      styles.action,
                      {
                        borderColor: colors.danger,
                        backgroundColor: 'transparent',
                        opacity: pressed ? 0.7 : 1,
                      },
                    ]}>
                    <Text style={{color: colors.danger, fontSize: fs(12), fontWeight: '700'}}>
                      删除
                    </Text>
                  </Pressable>
                </View>
              </View>
            );
          })}
        </ScrollView>
      )}

      {/* 编辑歌词文本 */}
      <Modal
        visible={!!editing}
        transparent
        animationType="fade"
        onRequestClose={() => setEditing(null)}>
        <Pressable style={styles.backdrop} onPress={() => setEditing(null)}>
          <Pressable
            style={[styles.sheet, {backgroundColor: colors.surface}]}
            onPress={event => event.stopPropagation?.()}>
            <Text style={{color: colors.text, fontSize: fs(16), fontWeight: '800'}}>
              编辑歌词文本
            </Text>
            <Text style={{color: colors.textDim, fontSize: fs(11), marginTop: 4}}>
              想改时间轴请点「制作」进打轴界面；这里只改文件内容。
            </Text>
            <Text style={{color: colors.textDim, fontSize: fs(11), marginTop: 4}}>
              {editing?.fileName}
            </Text>
            {editLoading ? (
              <ActivityIndicator
                color={colors.accent}
                style={{marginTop: 24, marginBottom: 24}}
              />
            ) : (
              <TextInput
                value={editText}
                onChangeText={setEditText}
                multiline
                autoCapitalize="none"
                autoCorrect={false}
                style={[
                  styles.editor,
                  {
                    color: colors.text,
                    backgroundColor: colors.surfaceHigh,
                    borderColor: colors.border,
                    fontSize: fs(11),
                    maxHeight: ss(360),
                  },
                ]}
              />
            )}
            <View style={styles.sheetActions}>
              <PrimaryButton
                label="取消"
                tone="ghost"
                onPress={() => setEditing(null)}
              />
              <PrimaryButton
                label="保存"
                onPress={saveEditor}
                disabled={saving || editLoading}
                loading={saving}
              />
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* 重命名 */}
      <Modal
        visible={!!renaming}
        transparent
        animationType="fade"
        onRequestClose={() => setRenaming(null)}>
        <Pressable style={styles.backdrop} onPress={() => setRenaming(null)}>
          <Pressable
            style={[styles.sheet, {backgroundColor: colors.surface}]}
            onPress={event => event.stopPropagation?.()}>
            <Text style={{color: colors.text, fontSize: fs(16), fontWeight: '800'}}>
              重命名歌词
            </Text>
            <Text style={{color: colors.textDim, fontSize: fs(11), marginTop: 4}}>
              不支持改后缀，改名后会自动同步到公共歌词目录。
            </Text>
            <TextInput
              value={renameText}
              onChangeText={setRenameText}
              autoFocus
              autoCapitalize="none"
              autoCorrect={false}
              style={[
                styles.input,
                {
                  color: colors.text,
                  backgroundColor: colors.surfaceHigh,
                  borderColor: colors.border,
                  fontSize: fs(14),
                },
              ]}
            />
            <View style={styles.sheetActions}>
              <PrimaryButton label="取消" tone="ghost" onPress={() => setRenaming(null)} />
              <PrimaryButton label="保存" onPress={confirmRename} disabled={saving} loading={saving} />
            </View>
          </Pressable>
        </Pressable>
      </Modal>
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
  headerTitle: {flex: 1, alignItems: 'center'},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center'},
  listContent: {paddingHorizontal: 14, paddingBottom: 24},
  card: {
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginTop: 10,
  },
  cardHead: {flexDirection: 'row', alignItems: 'center', gap: 8},
  badge: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  actions: {flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12},
  action: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  backdrop: {flex: 1, backgroundColor: 'rgba(0,0,0,0.66)', justifyContent: 'flex-end'},
  sheet: {
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 26,
  },
  editor: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 12,
    minHeight: 160,
    textAlignVertical: 'top',
    fontFamily: 'monospace',
  },
  input: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginTop: 12,
  },
  sheetActions: {flexDirection: 'row', gap: 12, marginTop: 16},
});
