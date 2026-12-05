import React from 'react';
import {Modal, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';

import {useTheme} from '../theme/theme';
import {PrimaryButton} from './Common';
import {TONE_PRESETS, type TonePresetId} from '../services/audioFx';

interface Props {
  visible: boolean;
  current: TonePresetId;
  onSelect: (id: TonePresetId) => void;
  onClose: () => void;
}

/**
 * 播放音色弹窗：参照主流播放器的「音效 / 音色」入口，用系统均衡器实现，
 * 选中即生效，弹窗不关闭，方便来回对比。
 */
export function ToneModal({visible, current, onSelect, onClose}: Props) {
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
          <ScrollView showsVerticalScrollIndicator={false}>
            <Text style={{color: colors.text, fontSize: fs(18), fontWeight: '800'}}>
              音色
            </Text>
            <Text
              style={{
                color: colors.textFaint,
                fontSize: fs(11),
                marginTop: 4,
                marginBottom: 12,
              }}>
              通过系统均衡器调整本机播放的声音，选中立即生效并记住；只影响本 App 的播放
            </Text>

            {TONE_PRESETS.map(preset => {
              const active = preset.id === current;
              return (
                <Pressable
                  key={preset.id}
                  onPress={() => onSelect(preset.id)}
                  accessibilityRole="button"
                  accessibilityLabel={`音色 ${preset.label}`}
                  style={({pressed}) => [
                    styles.option,
                    {
                      backgroundColor: active
                        ? colors.surfaceAlt
                        : pressed
                        ? colors.surfaceHigh
                        : 'transparent',
                      borderColor: active ? colors.accent : colors.border,
                    },
                  ]}>
                  <View style={styles.optionText}>
                    <Text
                      style={{
                        color: active ? colors.accent : colors.text,
                        fontSize: fs(14),
                        fontWeight: active ? '800' : '600',
                      }}>
                      {preset.label}
                    </Text>
                    <Text
                      style={{
                        color: colors.textFaint,
                        fontSize: fs(11),
                        marginTop: 2,
                      }}>
                      {preset.desc}
                    </Text>
                  </View>
                  <Text
                    style={{
                      color: colors.accent,
                      fontSize: fs(16),
                      fontWeight: '800',
                      opacity: active ? 1 : 0,
                    }}>
                    ✓
                  </Text>
                </Pressable>
              );
            })}

            <View style={{marginTop: 10}}>
              <PrimaryButton label="完成" onPress={onClose} />
            </View>
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.66)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 26,
    maxHeight: '88%',
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    marginBottom: 8,
  },
  optionText: {
    flex: 1,
  },
});
