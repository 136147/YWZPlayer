import React, {useEffect, useState} from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';

import type {SleepTimer} from '../types';
import {useTheme} from '../theme/theme';
import {formatCountdown} from '../utils/format';
import {PrimaryButton} from './Common';

const QUICK_MINUTES = [15, 30, 45, 60, 90, 120, 180, 240, 360];
const MAX_HOURS = 6;

export function formatMinutesLabel(minutes: number): string {
  if (minutes % 60 === 0) {
    return `${minutes / 60} 小时`;
  }
  if (minutes < 60) {
    return `${minutes} 分钟`;
  }
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`;
}

/**
 * 睡眠定时面板：
 * - 快捷：15 分钟 ~ 6 小时
 * - 自定义：按时、分选择（最多 6 小时，默认 1 小时）
 * - 开关：睡眠定时到点后是否等本曲播完再停（不影响单曲结束，不会每首播完就暂停）
 * - 倒计时到点：开关开启且本曲还在播时只置「待停」，播完再暂停；
 *   开关关闭则到点立即暂停
 */
export function SleepTimerModal({
  visible,
  timer,
  remainingSec,
  stopAfterTrack,
  stopPending,
  onSetMinutes,
  onSetStopAfterTrack,
  onClear,
  onClose,
}: {
  visible: boolean;
  timer: SleepTimer | null;
  remainingSec: number | null;
  stopAfterTrack: boolean;
  /** 倒计时已到点，正在等当前歌曲播完再暂停 */
  stopPending: boolean;
  onSetMinutes: (minutes: number) => void;
  onSetStopAfterTrack: (enabled: boolean) => void;
  onClear: () => void;
  onClose: () => void;
}) {
  const {colors, fs} = useTheme();
  const [hours, setHours] = useState(1);
  const [minutes, setMinutes] = useState(0);

  useEffect(() => {
    if (!visible) {
      return;
    }
    const current = timer?.minutes ?? 60;
    setHours(Math.floor(current / 60));
    setMinutes(current % 60);
  }, [visible, timer]);

  const totalMinutes = hours * 60 + minutes;
  const valid = totalMinutes >= 1 && totalMinutes <= MAX_HOURS * 60;

  const stepHours = (delta: number) =>
    setHours(previous => Math.min(MAX_HOURS, Math.max(0, previous + delta)));
  const stepMinutes = (delta: number) =>
    setMinutes(previous => {
      const next = previous + delta;
      if (next < 0) {
        return 55;
      }
      if (next >= 60) {
        return 0;
      }
      return next;
    });

  const stepper = (
    value: string,
    onMinus: () => void,
    onPlus: () => void,
    hint: string,
  ) => (
    <View style={styles.stepper}>
      <Pressable
        onPress={onMinus}
        style={[styles.stepButton, {borderColor: colors.border}]}>
        <Text style={{color: colors.text, fontSize: fs(18)}}>−</Text>
      </Pressable>
      <View style={{alignItems: 'center', minWidth: 78}}>
        <Text style={{color: colors.text, fontSize: fs(22), fontWeight: '700'}}>
          {value}
        </Text>
        <Text style={{color: colors.textFaint, fontSize: fs(10), marginTop: 2}}>
          {hint}
        </Text>
      </View>
      <Pressable
        onPress={onPlus}
        style={[styles.stepButton, {borderColor: colors.border}]}>
        <Text style={{color: colors.text, fontSize: fs(18)}}>＋</Text>
      </Pressable>
    </View>
  );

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
            <Text
              style={{
                color: colors.text,
                fontSize: fs(18),
                fontWeight: '800',
              }}>
              睡眠定时
            </Text>
            <Text
              style={{
                color: colors.textFaint,
                fontSize: fs(11),
                marginTop: 4,
                marginBottom: 12,
              }}>
              定时到点：开关开启则播完本曲再停，关闭则立即停止；最多可设置 6 小时
            </Text>

            {timer || stopAfterTrack || stopPending ? (
              <View
                style={[
                  styles.statusCard,
                  {
                    backgroundColor: colors.surfaceAlt,
                    borderColor: colors.border,
                  },
                ]}>
                {timer ? (
                  <Text style={{color: colors.accent, fontSize: fs(12)}}>
                    当前：{formatMinutesLabel(timer.minutes)} · 剩余{' '}
                    {formatCountdown(remainingSec ?? 0)}
                  </Text>
                ) : null}
                {stopAfterTrack ? (
                  <Text
                    style={{
                      color: colors.accent,
                      fontSize: fs(12),
                      marginTop: timer ? 3 : 0,
                    }}>
                    已开启：定时到点后，等本曲播完再停
                  </Text>
                ) : null}
                {stopPending ? (
                  <Text
                    style={{
                      color: colors.accent,
                      fontSize: fs(12),
                      marginTop: timer || stopAfterTrack ? 3 : 0,
                    }}>
                    定时已到点：播完当前歌曲后暂停
                  </Text>
                ) : null}
              </View>
            ) : null}

            <Text
              style={{
                color: colors.textDim,
                fontSize: fs(12),
                fontWeight: '700',
                marginTop: 4,
                marginBottom: 8,
              }}>
              快捷选择
            </Text>
            <View style={styles.chips}>
              {QUICK_MINUTES.map(value => {
                const active = !!timer && timer.minutes === value;
                return (
                  <Pressable
                    key={value}
                    onPress={() => onSetMinutes(value)}
                    style={[
                      styles.chip,
                      {
                        backgroundColor: active
                          ? colors.accent
                          : colors.surfaceAlt,
                        borderColor: active ? colors.accent : colors.border,
                      },
                    ]}>
                    <Text
                      style={{
                        color: active ? colors.onAccent : colors.textDim,
                        fontSize: fs(12),
                        fontWeight: active ? '800' : '600',
                      }}>
                      {formatMinutesLabel(value)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            <Text
              style={{
                color: colors.textDim,
                fontSize: fs(12),
                fontWeight: '700',
                marginTop: 16,
                marginBottom: 4,
              }}>
              自定义（时 / 分）
            </Text>
            <View style={styles.customRow}>
              {stepper(`${hours} 小时`, () => stepHours(-1), () => stepHours(1), '最多 6')}
              {stepper(`${minutes} 分`, () => stepMinutes(-5), () => stepMinutes(5), '0~55')}
            </View>
            <View style={{marginTop: 4, opacity: valid ? 1 : 0.5}}>
              <PrimaryButton
                label={`开始倒计时 ${formatCountdown(totalMinutes * 60)}`}
                onPress={() => onSetMinutes(totalMinutes)}
              />
            </View>

            <View
              style={[styles.divider, {backgroundColor: colors.border}]}
            />

            <View style={styles.switchRow}>
              <View style={{flex: 1}}>
                <Text
                  style={{
                    color: colors.text,
                    fontSize: fs(14),
                    fontWeight: '600',
                  }}>
                  到点后播完本曲再停
                </Text>
                <Text
                  style={{
                    color: colors.textFaint,
                    fontSize: fs(11),
                    marginTop: 3,
                  }}>
                  仅对睡眠定时生效：到点时本曲还没播完，开启则继续播完再暂停，关闭则到点立即暂停；不会让每一首播完就停
                </Text>
              </View>
              <Switch
                value={stopAfterTrack}
                onValueChange={onSetStopAfterTrack}
                trackColor={{false: colors.surfaceHigh, true: colors.accentDim}}
                thumbColor={stopAfterTrack ? colors.accent : colors.textFaint}
              />
            </View>

            {timer || stopPending ? (
              <Pressable
                onPress={onClear}
                style={({pressed}) => [
                  styles.clearButton,
                  {
                    backgroundColor: pressed
                      ? colors.surfaceHigh
                      : colors.surfaceAlt,
                  },
                ]}>
                <Text
                  style={{
                    color: colors.danger,
                    fontSize: fs(14),
                    fontWeight: '700',
                  }}>
                  清除定时
                </Text>
              </Pressable>
            ) : null}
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
  statusCard: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 10,
  },
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  chip: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  customRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    marginTop: 6,
    marginBottom: 12,
  },
  stepper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  stepButton: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 14,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  clearButton: {
    marginTop: 14,
    borderRadius: 12,
    paddingVertical: 12,
    alignItems: 'center',
  },
});
