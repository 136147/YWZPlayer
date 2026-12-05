import {NativeModules, Platform} from 'react-native';

/**
 * 播放音色（均衡器预设）的 JS 侧封装。
 *
 * 原生实现（android/.../AudioFx.java）把系统 Equalizer 挂到 ExoPlayer 所用的
 * audio session 上：切换音色只改变 EQ 增益，不动播放状态机，也不影响其他 App 的声音。
 * 个别机型不支持 AudioEffect，此时 setTonePreset 返回 false —— 播放本身不受影响。
 */

export type TonePresetId =
  | 'off'
  | 'pop'
  | 'classical'
  | 'metal'
  | 'vocal'
  | 'bass'
  | 'treble';

export interface TonePreset {
  id: TonePresetId;
  label: string;
  desc: string;
}

/** 顺序与原生 PRESET_IDS 一致；label 用于弹窗展示。 */
export const TONE_PRESETS: TonePreset[] = [
  {id: 'off', label: '原声', desc: '关闭均衡器，不做任何修饰'},
  {id: 'pop', label: '流行', desc: '低频微抬、高频加亮，适合大多数流行歌'},
  {id: 'classical', label: '古典', desc: '整体温润，保留高频延展'},
  {id: 'metal', label: '金属', desc: '低频更猛、高频更炸，适合摇滚 / 金属'},
  {id: 'vocal', label: '人声', desc: '削低频、提中频，人声更靠前'},
  {id: 'bass', label: '重低音', desc: '低频大幅提升，鼓点更沉'},
  {id: 'treble', label: '清亮', desc: '高频提升，声音更通透'},
];

interface AudioFxNative {
  getPreset(): Promise<string>;
  setPreset(preset: string): Promise<boolean>;
}

const native: AudioFxNative | undefined =
  Platform.OS === 'android'
    ? (NativeModules as {YWZAudioFx?: AudioFxNative}).YWZAudioFx
    : undefined;

function isTonePresetId(value: unknown): value is TonePresetId {
  return (
    typeof value === 'string' &&
    TONE_PRESETS.some(preset => preset.id === value)
  );
}

/** 本机是否具备音效能力（原生模块是否存在）。 */
export function isAudioFxSupported(): boolean {
  return !!native;
}

export function toneLabel(id: TonePresetId): string {
  return TONE_PRESETS.find(preset => preset.id === id)?.label ?? '原声';
}

/** 读取上次保存的音色；失败或无原生模块时回落到原声。 */
export async function getTonePreset(): Promise<TonePresetId> {
  if (!native) {
    return 'off';
  }
  try {
    const value = await native.getPreset();
    return isTonePresetId(value) ? value : 'off';
  } catch {
    return 'off';
  }
}

/**
 * 切换音色，原生立即生效并持久化。
 * @returns true 表示本机音效可用且已生效；false 表示设备/系统不支持。
 */
export async function setTonePreset(preset: TonePresetId): Promise<boolean> {
  if (!native) {
    return false;
  }
  try {
    return await native.setPreset(preset);
  } catch {
    return false;
  }
}
