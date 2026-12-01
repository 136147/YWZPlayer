import {NativeModules, PermissionsAndroid, Platform} from 'react-native';

import type {
  AppInfo,
  OrientationMode,
  PermissionStatus,
  ScanResult,
} from '../types';
import {MIN_DURATION_MS} from '../utils/format';

interface MusicScannerNative {
  scanAudio(options: {
    minDurationMs: number;
    detectLyrics: boolean;
  }): Promise<ScanResult>;
  getPermissionStatus(): Promise<PermissionStatus>;
  openAllFilesSettings(): Promise<boolean>;
  readTextFile(path: string): Promise<{content: string; encoding: string}>;
  setOrientation(mode: OrientationMode): Promise<boolean>;
  getAppInfo(): Promise<AppInfo>;
}

const nativeScanner: MusicScannerNative | undefined = (
  NativeModules as {MusicScanner?: MusicScannerNative}
).MusicScanner;

export function isNativeScannerAvailable(): boolean {
  return !!nativeScanner;
}

function requireScanner(): MusicScannerNative {
  if (!nativeScanner) {
    throw new Error(
      '原生扫描模块不可用：请使用 Android 构建（iOS 需接入等价的媒体库扫描实现）',
    );
  }
  return nativeScanner;
}

export async function getPermissionStatus(): Promise<PermissionStatus> {
  if (!nativeScanner) {
    return {audio: false, allFiles: false, sdkInt: 0};
  }
  return nativeScanner.getPermissionStatus();
}

/**
 * 申请音频读取权限：
 * Android 13+ → READ_MEDIA_AUDIO；Android 6~12 → READ_EXTERNAL_STORAGE。
 */
export async function requestAudioPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') {
    return false;
  }
  const sdkInt = Number(Platform.Version);
  const permission =
    sdkInt >= 33
      ? 'android.permission.READ_MEDIA_AUDIO'
      : PermissionsAndroid.PERMISSIONS.READ_EXTERNAL_STORAGE;
  try {
    const granted = await PermissionsAndroid.request(permission as never, {
      title: '读取本地音频',
      message: 'YWZPlayer 需要读取本地音频文件，才能建立纯净的本地曲库。',
      buttonPositive: '允许',
      buttonNegative: '取消',
    });
    return granted === PermissionsAndroid.RESULTS.GRANTED;
  } catch (error) {
    console.warn('[YWZPlayer] 申请音频权限失败', error);
    return false;
  }
}

/** 读取「所有文件访问」状态（仅用于展示；歌词/封面读取失败会自动降级） */
export async function openAllFilesSettings(): Promise<boolean> {
  if (!nativeScanner) {
    return false;
  }
  try {
    await nativeScanner.openAllFilesSettings();
    return true;
  } catch (error) {
    console.warn('[YWZPlayer] 打开所有文件访问设置失败', error);
    return false;
  }
}

export async function scanLocalAudio(
  minDurationMs: number = MIN_DURATION_MS,
): Promise<ScanResult> {
  const scanner = requireScanner();
  return scanner.scanAudio({minDurationMs, detectLyrics: true});
}

export async function readLyricsFile(
  path: string,
): Promise<{content: string; encoding: string}> {
  const scanner = requireScanner();
  return scanner.readTextFile(path);
}

export async function applyOrientation(mode: OrientationMode): Promise<void> {
  if (!nativeScanner) {
    return;
  }
  try {
    await nativeScanner.setOrientation(mode);
  } catch (error) {
    console.warn('[YWZPlayer] 设置屏幕方向失败', error);
  }
}

export async function getAppInfo(): Promise<AppInfo | null> {
  if (!nativeScanner) {
    return null;
  }
  try {
    return await nativeScanner.getAppInfo();
  } catch {
    return null;
  }
}
