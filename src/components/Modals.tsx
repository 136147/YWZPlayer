import React, {useEffect, useState} from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import type {Playlist} from '../types';
import {useTheme} from '../theme/theme';
import {formatCount} from '../utils/format';
import {PrimaryButton} from './Common';

interface ActionItem {
  label: string;
  hint?: string;
  tone?: 'default' | 'accent' | 'danger';
  onPress: () => void;
}

export function ActionSheetModal({
  visible,
  title,
  items,
  onClose,
}: {
  visible: boolean;
  title?: string;
  items: ActionItem[];
  onClose: () => void;
}) {
  const {colors, fs} = useTheme();
  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable
          style={[styles.sheet, {backgroundColor: colors.surface}]}
          onPress={event => event.stopPropagation?.()}>
          {title ? (
            <Text
              numberOfLines={1}
              style={{
                color: colors.textDim,
                fontSize: fs(12),
                marginBottom: 4,
              }}>
              {title}
            </Text>
          ) : null}
          {items.map((item, index) => (
            <Pressable
              key={`${item.label}-${index}`}
              onPress={() => {
                onClose();
                item.onPress();
              }}
              style={({pressed}) => [
                styles.sheetItem,
                {
                  borderBottomColor: colors.border,
                  borderBottomWidth:
                    index === items.length - 1 ? 0 : StyleSheet.hairlineWidth,
                  backgroundColor: pressed ? colors.surfaceHigh : 'transparent',
                },
              ]}>
              <Text
                style={{
                  fontSize: fs(15),
                  color:
                    item.tone === 'danger'
                      ? colors.danger
                      : item.tone === 'accent'
                      ? colors.accent
                      : colors.text,
                  fontWeight: item.tone === 'default' ? '500' : '700',
                }}>
                {item.label}
              </Text>
              {item.hint ? (
                <Text style={{color: colors.textFaint, fontSize: fs(12)}}>
                  {item.hint}
                </Text>
              ) : null}
            </Pressable>
          ))}
          <Pressable
            onPress={onClose}
            style={({pressed}) => [
              styles.cancel,
              {backgroundColor: pressed ? colors.surfaceHigh : colors.surfaceAlt},
            ]}>
            <Text style={{color: colors.textDim, fontSize: fs(14)}}>取消</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

export function NamePromptModal({
  visible,
  title,
  placeholder = '输入名称',
  initialValue = '',
  confirmLabel = '确定',
  onSubmit,
  onClose,
}: {
  visible: boolean;
  title: string;
  placeholder?: string;
  initialValue?: string;
  confirmLabel?: string;
  onSubmit: (name: string) => void;
  onClose: () => void;
}) {
  const {colors, fs} = useTheme();
  const [value, setValue] = useState(initialValue);

  useEffect(() => {
    if (visible) {
      setValue(initialValue);
    }
  }, [visible, initialValue]);

  const submit = () => {
    const trimmed = value.trim();
    if (!trimmed) {
      return;
    }
    onSubmit(trimmed);
    onClose();
  };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable
          style={[styles.card, {backgroundColor: colors.surface}]}
          onPress={event => event.stopPropagation?.()}>
          <Text
            style={{
              color: colors.text,
              fontSize: fs(17),
              fontWeight: '700',
              marginBottom: 14,
            }}>
            {title}
          </Text>
          <TextInput
            value={value}
            onChangeText={setValue}
            placeholder={placeholder}
            placeholderTextColor={colors.textFaint}
            autoFocus
            onSubmitEditing={submit}
            style={[
              styles.input,
              {
                color: colors.text,
                borderColor: colors.border,
                backgroundColor: colors.surfaceAlt,
                fontSize: fs(15),
              },
            ]}
          />
          <View style={styles.cardActions}>
            <Pressable onPress={onClose} style={styles.cancelText}>
              <Text style={{color: colors.textDim, fontSize: fs(14)}}>取消</Text>
            </Pressable>
            <PrimaryButton label={confirmLabel} onPress={submit} />
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

export function PlaylistPickerModal({
  visible,
  playlists,
  songTitle,
  songId,
  onPick,
  onCreateAndAdd,
  onClose,
}: {
  visible: boolean;
  playlists: Playlist[];
  songTitle?: string;
  /** 当前待添加歌曲的 id：用于在列表里标出「已添加 ✓」，避免重复点却仍提示成功 */
  songId?: string;
  onPick: (playlistId: string) => void;
  onCreateAndAdd: (name: string) => void;
  onClose: () => void;
}) {
  const {colors, fs} = useTheme();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');

  useEffect(() => {
    if (visible) {
      setCreating(false);
      setName('');
    }
  }, [visible]);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable
          style={[styles.card, {backgroundColor: colors.surface}]}
          onPress={event => event.stopPropagation?.()}>
          <Text
            style={{
              color: colors.text,
              fontSize: fs(17),
              fontWeight: '700',
              marginBottom: 4,
            }}>
            添加到歌单
          </Text>
          {songTitle ? (
            <Text
              numberOfLines={1}
              style={{color: colors.textFaint, fontSize: fs(12), marginBottom: 10}}>
              {songTitle}
            </Text>
          ) : null}
          <ScrollView style={{maxHeight: 320}}>
            {playlists.length === 0 ? (
              <Text
                style={{
                  color: colors.textDim,
                  fontSize: fs(13),
                  paddingVertical: 16,
                }}>
                还没有歌单，先新建一个吧
              </Text>
            ) : (
              playlists.map(playlist => {
                const contains = !!songId && playlist.songIds.includes(songId);
                return (
                  <Pressable
                    key={playlist.id}
                    onPress={() => onPick(playlist.id)}
                    style={({pressed}) => [
                      styles.pickerRow,
                      {
                        borderBottomColor: colors.border,
                        backgroundColor: pressed
                          ? colors.surfaceHigh
                          : 'transparent',
                      },
                    ]}>
                    <Text style={{color: colors.text, fontSize: fs(15)}}>
                      {playlist.name}
                    </Text>
                    <View style={{flexDirection: 'row', alignItems: 'center'}}>
                      {contains ? (
                        <Text
                          style={{
                            color: colors.accent,
                            fontSize: fs(12),
                            marginRight: 8,
                          }}>
                          已添加 ✓
                        </Text>
                      ) : null}
                      <Text style={{color: colors.textFaint, fontSize: fs(12)}}>
                        {formatCount(playlist.songIds.length)} 首
                      </Text>
                    </View>
                  </Pressable>
                );
              })
            )}
          </ScrollView>
          {creating ? (
            <View style={{marginTop: 12}}>
              <TextInput
                value={name}
                onChangeText={setName}
                placeholder="新歌单名称"
                placeholderTextColor={colors.textFaint}
                autoFocus
                onSubmitEditing={() => {
                  if (name.trim()) {
                    onCreateAndAdd(name.trim());
                  }
                }}
                style={[
                  styles.input,
                  {
                    color: colors.text,
                    borderColor: colors.border,
                    backgroundColor: colors.surfaceAlt,
                    fontSize: fs(15),
                  },
                ]}
              />
              <View style={styles.cardActions}>
                <Pressable onPress={() => setCreating(false)}>
                  <Text style={{color: colors.textDim, fontSize: fs(14)}}>
                    返回
                  </Text>
                </Pressable>
                <PrimaryButton
                  label="新建并添加"
                  onPress={() => {
                    if (name.trim()) {
                      onCreateAndAdd(name.trim());
                    }
                  }}
                />
              </View>
            </View>
          ) : (
            <Pressable
              onPress={() => setCreating(true)}
              style={({pressed}) => [
                styles.newRow,
                {backgroundColor: pressed ? colors.surfaceHigh : colors.surfaceAlt},
              ]}>
              <Text style={{color: colors.accent, fontSize: fs(14), fontWeight: '700'}}>
                ＋ 新建歌单
              </Text>
            </Pressable>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.62)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 26,
  },
  sheetItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 15,
  },
  cancel: {
    marginTop: 12,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
  card: {
    margin: 20,
    borderRadius: 16,
    padding: 20,
  },
  input: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  cardActions: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    marginTop: 16,
    gap: 20,
  },
  cancelText: {
    paddingVertical: 8,
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 13,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  newRow: {
    marginTop: 12,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
});
