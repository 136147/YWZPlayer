import {NativeModules} from 'react-native';

import type {AsrLanguageId, Song} from '../types';
import type {YwzLyricLine} from '../utils/ywzlrc';
import {diag} from './diag';
import {
  decodeAudioToWav,
  deleteModelFile,
  queryModelDownload,
  resolveModelFile,
  startModelDownload,
} from './scanner';

/**
 * SenseVoiceSmall（sherpa-onnx，离线）识别。
 *
 * 与 whisper 引擎并列、由设置里的「识别引擎」选择：
 * - 粤语识别明显更好（whisper 只有 large-v3-turbo 支持粤语）；
 * - VAD 切句自带句级时间戳（每句 = 一个语音段），没有词级时间戳。
 *
 * 原生桥见 android/app/src/main/java/com/ywzplayer/SenseVoiceModule.kt；
 * 模型 model.int8.onnx（约 239MB）运行时下载，tokens.txt / silero_vad.onnx 打包在 assets/sense_voice。
 */

export const SENSEVOICE_FILE = 'sense-voice-model.int8.onnx';

const SENSEVOICE_URL =
  'https://hf-mirror.com/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/main/model.int8.onnx';

export interface SenseVoiceModelOption {
  id: string;
  label: string;
  sizeLabel: string;
  fileName: string;
  note: string;
}

export const SENSEVOICE_MODEL: SenseVoiceModelOption = {
  id: 'sensevoice-small',
  label: 'SenseVoiceSmall',
  sizeLabel: '约 239MB',
  fileName: SENSEVOICE_FILE,
  note: '粤语/普通话/日语/英语/韩语；粤语优于 whisper',
};

interface SenseVoiceNativeModule {
  prepare(): Promise<{tokensPath: string; vadPath: string}>;
  recognize(
    wavPath: string,
    modelPath: string,
    language: string,
  ): Promise<Array<{text: string; startMs: number; endMs: number}>>;
  cancel(): void;
}

const native = (NativeModules as Record<string, unknown>).SenseVoice as
  | SenseVoiceNativeModule
  | undefined;

export function isSenseVoiceAvailable(): boolean {
  return !!native;
}

let assetsPromise: Promise<{tokensPath: string; vadPath: string}> | null = null;

function ensureAssets(): Promise<{tokensPath: string; vadPath: string}> {
  if (!native) {
    return Promise.reject(new Error('当前安装包没有 SenseVoice 引擎，请更新 APK'));
  }
  if (!assetsPromise) {
    assetsPromise = native.prepare().catch(error => {
      assetsPromise = null;
      throw error;
    });
  }
  return assetsPromise;
}

/** 已下载的 SenseVoice 模型路径；未下载返回 null */
export async function getSenseVoiceLocalPath(): Promise<string | null> {
  try {
    const local = await resolveModelFile(SENSEVOICE_FILE);
    return local || null;
  } catch {
    return null;
  }
}

export async function deleteSenseVoiceModel(): Promise<boolean> {
  diag('asr', '删除 SenseVoice 模型文件');
  return deleteModelFile(SENSEVOICE_FILE);
}

function downloadPercent(state: {downloaded: number; total: number}): number {
  if (state.total > 0) {
    return Math.max(0, Math.min(100, Math.round((state.downloaded / state.total) * 100)));
  }
  return 0;
}

async function waitForDownload(
  downloadId: number,
  path: string,
  onProgress?: (progress: number) => void,
): Promise<string> {
  const MAX_WAIT_MS = 30 * 60 * 1000;
  const STUCK_MS = 120 * 1000;
  const startedAt = Date.now();
  let lastPercent = -1;
  let lastChangeAt = Date.now();
  for (;;) {
    const state = await queryModelDownload(downloadId);
    const percent = downloadPercent(state);
    if (percent !== lastPercent) {
      lastPercent = percent;
      lastChangeAt = Date.now();
      onProgress?.(percent);
    }
    if (state.status === 'successful') {
      onProgress?.(100);
      return path;
    }
    if (state.status === 'failed') {
      throw new Error('SenseVoice 模型下载失败，请检查网络后重试');
    }
    if (Date.now() - startedAt > MAX_WAIT_MS) {
      throw new Error('SenseVoice 模型下载太慢，已停止等待');
    }
    if (percent > 0 && Date.now() - lastChangeAt > STUCK_MS) {
      throw new Error('SenseVoice 模型下载卡住，请检查网络后重试');
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
}

/** 下载 SenseVoice 模型（前台服务，通知栏有进度）；onProgress 0~100 */
export async function downloadSenseVoiceModel(
  onProgress?: (progress: number) => void,
): Promise<string> {
  const local = await getSenseVoiceLocalPath();
  if (local) {
    onProgress?.(100);
    return local;
  }
  diag('asr', '开始下载 SenseVoice 模型');
  const started = await startModelDownload(
    SENSEVOICE_URL,
    SENSEVOICE_FILE,
    'SenseVoice 识别模型',
  );
  if (started.downloadId < 0) {
    onProgress?.(100);
    return started.path;
  }
  return waitForDownload(started.downloadId, started.path, onProgress);
}

export function prefetchSenseVoiceModel(): void {
  downloadSenseVoiceModel().catch(() => undefined);
}

const SENSEVOICE_LANGUAGE: Record<AsrLanguageId, string> = {
  zh: 'zh',
  yue: 'yue',
  en: 'en',
  ja: 'ja',
  auto: 'auto',
};

export interface SenseVoiceDraftOptions {
  vocalEnhance: boolean;
  language: AsrLanguageId;
  onProgress?: (stage: 'decode' | 'transcribe', progress: number, detail?: string) => void;
}

export interface SenseVoiceDraftResult {
  lines: YwzLyricLine[];
  language: string;
}

export async function generateSenseVoiceDraft(
  song: Song,
  options: SenseVoiceDraftOptions,
): Promise<SenseVoiceDraftResult> {
  if (!native) {
    throw new Error('当前安装包没有 SenseVoice 引擎，请更新 APK');
  }
  const modelPath = await getSenseVoiceLocalPath();
  if (!modelPath) {
    throw new Error('SenseVoice 模型还没下载：设置 → 语音识别 → 模型文件 → 下载');
  }
  diag(
    'asr',
    `开始 SenseVoice 识别：song=${song.title} language=${options.language} file=${song.path}`,
  );
  const cacheDir = modelPath.slice(0, modelPath.lastIndexOf('/'));
  const wavPath = `${cacheDir}/sensevoice-${Date.now()}.wav`;
  options.onProgress?.('decode', 0, '解码音频…');
  const decoded = await decodeAudioToWav(song.path, wavPath, options.vocalEnhance);
  diag('asr', `SenseVoice 解码完成：${decoded.durationMs}ms ${decoded.sampleRate}Hz`);
  options.onProgress?.('decode', 100, '解码完成');
  await ensureAssets();
  options.onProgress?.('transcribe', 0, 'SenseVoice 识别中…');
  const raw = await native.recognize(
    decoded.path,
    modelPath,
    SENSEVOICE_LANGUAGE[options.language],
  );
  const lines: YwzLyricLine[] = [];
  for (const segment of raw) {
    const text = segment.text.replace(/\s+/g, ' ').trim();
    if (!text || text.length < 2) {
      continue;
    }
    const startMs = Math.max(0, Math.round(segment.startMs));
    const endMs = Math.max(startMs + 300, Math.round(segment.endMs));
    const previous = lines[lines.length - 1];
    if (previous && previous.text === text && startMs - previous.endMs < 600) {
      previous.endMs = Math.max(previous.endMs, endMs);
      continue;
    }
    lines.push({startMs, endMs, text});
  }
  diag('asr', `SenseVoice 识别完成：segments=${raw.length} lines=${lines.length}`);
  return {lines, language: options.language};
}

export function stopSenseVoice(): void {
  diag('asr', '用户取消 SenseVoice 识别');
  native?.cancel();
}
