import React from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';

import arrowBackIcon from '../assets/icons/arrow_back.png';
import {IconImage, Screen} from '../components/Common';
import type {RootStackParamList} from '../navigation/types';
import {useLibrary} from '../state/LibraryContext';
import {useTheme} from '../theme/theme';

type Props = NativeStackScreenProps<RootStackParamList, 'Folders'>;

/**
 * 文件夹管理：
 * - 顶部开关控制「自动排除录音」（通话录音 / 录音机 / 语音备忘录，按目录与文件名启发式）；
 * - 列表是扫描到的所有文件夹，开关控制该文件夹的歌曲是否进曲库；
 * - 被启发式判定为录音的目录会打「疑似录音」标记，手动打开收录即可强制收录（覆盖启发式）。
 */
export function FoldersScreen({navigation}: Props) {
  const {colors, fs, ss} = useTheme();
  const insets = useSafeAreaInsets();
  const {dirs, settings, updateSettings, setDirEnabled, scanning, scanLibrary} =
    useLibrary();

  const enabledCount = dirs.filter(dir => dir.enabled).length;
  const suspectedCount = dirs.filter(
    dir => dir.suspectedRecording && !dir.enabled,
  ).length;

  return (
    <Screen>
      <View style={styles.header}>
        <Pressable
          onPress={() => navigation.goBack()}
          hitSlop={12}
          style={styles.back}>
          <IconImage source={arrowBackIcon} size={24} color={colors.accent} />
        </Pressable>
        <Text style={{color: colors.text, fontSize: fs(18), fontWeight: '800'}}>
          文件夹管理
        </Text>
        <View style={styles.back} />
      </View>

      <View style={{paddingHorizontal: 20, paddingBottom: 6}}>
        <Text style={{color: colors.textDim, fontSize: fs(12), lineHeight: fs(18)}}>
          扫描到 {dirs.length} 个文件夹，收录 {enabledCount} 个
          {suspectedCount > 0 ? ` · 已自动排除 ${suspectedCount} 个录音目录` : ''}
        </Text>
      </View>

      <View
        style={[
          styles.switchRow,
          {backgroundColor: colors.surface, borderColor: colors.border},
        ]}>
        <View style={{flex: 1, paddingRight: 12}}>
          <Text style={{color: colors.text, fontSize: fs(14), fontWeight: '600'}}>
            自动排除录音
          </Text>
          <Text style={{color: colors.textFaint, fontSize: fs(11), marginTop: 3}}>
            通话录音、录音机、语音备忘录等目录不收录；误判可在下面单独打开
          </Text>
        </View>
        <Switch
          value={settings.excludeRecordings}
          onValueChange={value => updateSettings({excludeRecordings: value})}
          trackColor={{false: colors.surfaceHigh, true: colors.accentDim}}
          thumbColor={settings.excludeRecordings ? colors.accent : colors.textFaint}
        />
      </View>

      {dirs.length === 0 ? (
        <View style={{padding: 24, alignItems: 'center'}}>
          <Text style={{color: colors.textDim, fontSize: fs(13), textAlign: 'center'}}>
            还没有扫描结果{'\n'}先回设置页扫描一次本地音频
          </Text>
          <Pressable
            onPress={scanLibrary}
            disabled={scanning}
            style={({pressed}) => [
              styles.scanPill,
              {
                backgroundColor: colors.accent,
                opacity: scanning ? 0.6 : pressed ? 0.85 : 1,
              },
            ]}>
            <Text style={{color: colors.onAccent, fontSize: fs(12), fontWeight: '800'}}>
              {scanning ? '扫描中…' : '立即扫描'}
            </Text>
          </Pressable>
        </View>
      ) : (
        <FlatList
          data={dirs}
          keyExtractor={item => item.path}
          contentContainerStyle={{paddingBottom: 24 + insets.bottom}}
          renderItem={({item}) => (
            <View
              style={[
                styles.dirRow,
                {borderBottomColor: colors.border},
              ]}>
              <View style={{flex: 1, paddingRight: 12}}>
                <View style={styles.dirTitleRow}>
                  <Text
                    numberOfLines={1}
                    style={{
                      color: item.enabled ? colors.text : colors.textFaint,
                      fontSize: fs(14),
                      fontWeight: '600',
                      flexShrink: 1,
                    }}>
                    {item.name}
                  </Text>
                  {item.suspectedRecording ? (
                    <Text
                      style={[
                        styles.badge,
                        {color: colors.danger, borderColor: colors.danger},
                      ]}>
                      疑似录音
                    </Text>
                  ) : null}
                </View>
                <Text
                  numberOfLines={1}
                  style={{color: colors.textFaint, fontSize: fs(10), marginTop: 3}}>
                  {item.path} · {item.count} 首
                </Text>
              </View>
              <Switch
                value={item.enabled}
                onValueChange={value => setDirEnabled(item.path, value)}
                trackColor={{false: colors.surfaceHigh, true: colors.accentDim}}
                thumbColor={item.enabled ? colors.accent : colors.textFaint}
              />
            </View>
          )}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 10,
  },
  back: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginTop: 10,
    marginBottom: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
  scanPill: {
    marginTop: 16,
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 8,
  },
  dirRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  dirTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  badge: {
    fontSize: 9,
    fontWeight: '700',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 4,
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
});
