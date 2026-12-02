import {DeviceEventEmitter, NativeModules, PermissionsAndroid, Platform} from 'react-native';

import type {
  AppInfo,
  OrientationMode,
  PermissionStatus,
  ScanResult,
  Song,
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
  /** 同步「是否停留在首页级」给原生返回键逻辑（两次退出由 MainActivity 消费） */
  setAtRoot(isRoot: boolean): void;
  /** 探测歌曲同目录下是否存在同名 .lrc，返回绝对路径或 null */
  findLyrics(songPath: string): Promise<string | null>;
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

/**
 * 订阅扫描分批事件（原生每 200 首回调一次）。
 * 返回取消订阅函数；扫描结束时调用它，避免事件堆积。
 */
export function subscribeScanBatches(
  listener: (songs: Song[]) => void,
): () => void {
  const subscription = DeviceEventEmitter.addListener(
    'MusicScanBatch',
    (event?: {songs?: Song[]}) => {
      if (event && Array.isArray(event.songs)) {
        listener(event.songs);
      }
    },
  );
  return () => subscription.remove();
}

export async function readLyricsFile(
  path: string,
): Promise<{content: string; encoding: string}> {
  const scanner = requireScanner();
  return scanner.readTextFile(path);
}

/**
 * 现场探测歌曲同目录下是否有同名 .lrc（大小写不敏感）。
 * 用于播放页/歌词页进入时重新确认歌词，兼容扫描之后才放入歌词文件的场景。
 * 模块不可用（Jest/未编译宿主）时返回 null。
 */
export async function findSiblingLyrics(songPath: string): Promise<string | null> {
  if (!nativeScanner) {
    return null;
  }
  try {
    return await nativeScanner.findLyrics(songPath);
  } catch (error) {
    console.warn('[YWZPlayer] 探测同目录歌词失败', error);
    return null;
  }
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

/**
 * 把「当前是否在首页级」同步给原生返回键逻辑：
 * 原生只在首页级消费返回键（2 秒内连按两次退出），其余交回 JS。
 * 模块不可用（如 Jest）时静默跳过。
 */
export function setNativeBackRoot(isRoot: boolean): void {
  if (!nativeScanner) {
    return;
  }
  try {
    nativeScanner.setAtRoot(isRoot);
  } catch (error) {
    console.warn('[YWZPlayer] 同步返回键根级状态失败', error);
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
