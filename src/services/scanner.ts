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
  /** 探测歌曲同目录下是否存在同名歌词（优先 .ywzlrc，其次 .lrc），返回绝对路径或 null */
  findLyrics(songPath: string): Promise<string | null>;
  /** App 内部歌词目录（Android/data/<pkg>/files/lyrics），原生自动创建 */
  getLyricsDir(): Promise<string>;
  /** 用系统文件管理器打开目录（传空串 = App 内部歌词目录）；无法打开返回 false */
  openDirectory(path: string): Promise<boolean>;
  /** 公共歌词目录（Download/YWZPlayer/lyrics），原生自动创建 */
  getPublicLyricsDir(): Promise<string>;
  /** 把内部歌词目录里的 .ywzlrc/.lrc 同步导出到公共目录，返回 {dir, copied} */
  syncLyricsToPublic(): Promise<{dir: string; copied: number}>;
  /** 在 App 内部歌词目录查同名歌词（优先 .ywzlrc，其次 .lrc），返回绝对路径或 null */
  findStoredLyrics(songPath: string): Promise<string | null>;
  /** 本地歌词库列表（内部歌词目录里 .ywzlrc/.lrc），按修改时间倒序 */
  listLocalLyrics(): Promise<LocalLyricsEntry[]>;
  /** 删除某条本地歌词（绝对路径），同时删除公共目录里的同名导出拷贝 */
  deleteLyricsFile(path: string): Promise<{deleted: boolean; publicDeleted: boolean}>;
  /** 重命名本地歌词库里的文件（同步公共目录） */
  renameLocalLyrics(
    fileName: string,
    newName: string,
  ): Promise<{fileName: string; path: string; publicCopied: boolean}>;
  /** 覆盖写入本地歌词库文件（歌词文本编辑），同步公共目录 */
  writeLocalLyrics(
    fileName: string,
    content: string,
  ): Promise<{path: string; publicCopied: boolean}>;
  /** 写入 UTF-8 文本文件（歌词编辑页保存 .ywzlrc 用） */
  writeTextFile(path: string, content: string): Promise<string>;
  /** 把 APK assets 里的文件复制到 cacheDir（whisper 模型），返回绝对路径 */
  copyAssetToCache(assetPath: string, fileName: string): Promise<string>;
  /** 解码音频为 16kHz 单声道 16bit WAV */
  decodeAudioToWav(inputPath: string, outputPath: string, vocalEnhance: boolean): Promise<{
    path: string;
    sampleRate: number;
    durationMs: number;
    samples: number;
  }>;
  /** 查询模型文件是否已下载（返回绝对路径或空串） */
  resolveModelFile(fileName: string): Promise<string>;
  /** 删除已下载的模型文件 */
  deleteModelFile(fileName: string): Promise<boolean>;
  /** 交给系统 DownloadManager 后台下载模型，返回下载任务 id 与目标路径 */
  startModelDownload(
    url: string,
    fileName: string,
    title: string,
  ): Promise<{downloadId: number; path: string}>;
  /** 查询系统下载任务进度 */
  queryModelDownload(downloadId: number): Promise<{
    status: 'pending' | 'running' | 'paused' | 'successful' | 'failed';
    downloaded: number;
    total: number;
  }>;
  cancelModelDownload(downloadId: number): Promise<boolean>;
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

/** 写入 UTF-8 文本（歌词编辑页保存用）；返回写入的绝对路径 */
export async function writeLyricsTextFile(
  path: string,
  content: string,
): Promise<string> {
  const scanner = requireScanner();
  return scanner.writeTextFile(path, content);
}

/** 把 APK assets 内的文件（whisper 模型）复制到缓存目录，返回可用路径 */
export async function copyAssetToCache(
  assetPath: string,
  fileName: string,
): Promise<string> {
  const scanner = requireScanner();
  return scanner.copyAssetToCache(assetPath, fileName);
}

/** 解码音频为 16kHz 单声道 WAV（语音识别用） */
export async function decodeAudioToWav(
  inputPath: string,
  outputPath: string,
  vocalEnhance: boolean,
): Promise<{path: string; sampleRate: number; durationMs: number; samples: number}> {
  const scanner = requireScanner();
  return scanner.decodeAudioToWav(inputPath, outputPath, vocalEnhance);
}

/**
 * 模型文件是否已下载好（已下载返回绝对路径，否则返回空串）。
 * 模型放在 App 专属目录 models/ 下，卸载 App 才会清掉。
 */
export async function resolveModelFile(fileName: string): Promise<string> {
  const scanner = requireScanner();
  return scanner.resolveModelFile(fileName);
}

export interface ModelDownloadStart {
  /** -1 表示本地已有、没有新建下载任务 */
  downloadId: number;
  path: string;
}

export interface ModelDownloadState {
  status: 'pending' | 'running' | 'paused' | 'successful' | 'failed';
  downloaded: number;
  total: number;
}

/**
 * 交给系统 DownloadManager 后台下载（自带通知栏进度条，切后台/锁屏继续下）。
 * 已在本地时返回 downloadId=-1。
 */
export async function startModelDownload(
  url: string,
  fileName: string,
  title: string,
): Promise<ModelDownloadStart> {
  const scanner = requireScanner();
  return scanner.startModelDownload(url, fileName, title);
}

export async function queryModelDownload(
  downloadId: number,
): Promise<ModelDownloadState> {
  const scanner = requireScanner();
  return scanner.queryModelDownload(downloadId);
}

export async function cancelModelDownload(downloadId: number): Promise<void> {
  const scanner = requireScanner();
  await scanner.cancelModelDownload(downloadId);
}

/**
 * 现场探测歌曲同目录下是否有同名 .lrc（大小写不敏感）。
 * 用于播放页/歌词页进入时重新确认歌词，兼容扫描之后才放入歌词文件的场景。
 * 模块不可用（Jest/未编译宿主）时返回 null。
 */
/** App 内部歌词目录的绝对路径（原生自动创建） */
export async function getLyricsDir(): Promise<string> {
  const scanner = requireScanner();
  return scanner.getLyricsDir();
}

/**
 * 用系统文件管理器打开目录（歌词编辑页「打开目录」、设置页「本地歌词库」）。
 * 传空串 = App 内部歌词目录；原生会先精确打开，打不开再逐级回退。
 * 模块不可用或系统没有可处理的应用时返回 false，由调用方提示用户。
 */
export async function openDirectory(path: string): Promise<boolean> {
  if (!nativeScanner) {
    return false;
  }
  try {
    return await nativeScanner.openDirectory(path);
  } catch {
    return false;
  }
}

/** 公共歌词目录（Download/YWZPlayer/lyrics）；模块不可用时返回空串 */
export async function getPublicLyricsDir(): Promise<string> {
  if (!nativeScanner) {
    return '';
  }
  return nativeScanner.getPublicLyricsDir();
}

/** 把内部歌词库同步导出到公共目录（Download/YWZPlayer/lyrics），返回 {dir, copied} */
export async function syncLyricsToPublic(): Promise<{dir: string; copied: number}> {
  const scanner = requireScanner();
  return scanner.syncLyricsToPublic();
}

/** 在 App 内部歌词目录查同名歌词；模块不可用时返回 null */
export async function findStoredLyrics(songPath: string): Promise<string | null> {
  if (!nativeScanner) {
    return null;
  }
  try {
    return await nativeScanner.findStoredLyrics(songPath);
  } catch {
    return null;
  }
}

export interface LocalLyricsEntry {
  /** 文件名，如「周杰伦 - 晴天.ywzlrc」 */
  fileName: string;
  /** 绝对路径 */
  path: string;
  /** 字节数 */
  size: number;
  /** 最后修改时间（毫秒时间戳） */
  updatedAt: number;
  /** 句数（.ywzlrc 数 startMs，.lrc 数时间标签行） */
  lineCount: number;
}

/** 本地歌词库列表；模块不可用或读取失败返回空数组 */
export async function listLocalLyrics(): Promise<LocalLyricsEntry[]> {
  if (!nativeScanner) {
    return [];
  }
  try {
    return await nativeScanner.listLocalLyrics();
  } catch {
    return [];
  }
}

/** 删除本地歌词（绝对路径）+ 公共目录同名导出拷贝；模块不可用返回 false */
export async function deleteLyricsFile(path: string): Promise<boolean> {
  if (!nativeScanner) {
    return false;
  }
  try {
    const result = await nativeScanner.deleteLyricsFile(path);
    return result.deleted;
  } catch {
    return false;
  }
}

/** 重命名本地歌词库文件；返回新文件名，失败返回 null */
export async function renameLocalLyricsFile(
  fileName: string,
  newName: string,
): Promise<string | null> {
  if (!nativeScanner) {
    return null;
  }
  try {
    const result = await nativeScanner.renameLocalLyrics(fileName, newName);
    return result.fileName;
  } catch {
    return null;
  }
}

/** 写入本地歌词库文件（文本编辑保存）；成功返回路径，失败 null */
export async function writeLocalLyricsFile(
  fileName: string,
  content: string,
): Promise<string | null> {
  if (!nativeScanner) {
    return null;
  }
  try {
    const result = await nativeScanner.writeLocalLyrics(fileName, content);
    return result.path;
  } catch {
    return null;
  }
}

/** 删除已下载的模型文件 */
export async function deleteModelFile(fileName: string): Promise<boolean> {
  const scanner = requireScanner();
  return scanner.deleteModelFile(fileName);
}

export interface NativeSpeechRange {
  startMs: number;
  endMs: number;
}

/**
 * 用内置 Silero VAD 探测整首歌的人声段（由 SenseVoice 原生模块提供，模型随 APK 内置）。
 * 用途：whisper 片段的 t0 常常把前奏/间奏静音算进去，用真实人声段把每句起点对齐到人声。
 * 模块不可用（Jest/未编译宿主）时返回 null。
 */
export async function detectSpeechSegments(
  wavPath: string,
): Promise<NativeSpeechRange[] | null> {
  const sense = NativeModules.SenseVoice as
    | {detectSpeech?: (path: string) => Promise<NativeSpeechRange[]>}
    | undefined;
  if (!sense?.detectSpeech) {
    return null;
  }
  try {
    return await sense.detectSpeech(wavPath);
  } catch (error) {
    console.warn('[YWZPlayer] 人声段探测失败', error);
    return null;
  }
}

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
