/**
 * YWZPlayer 数据模型
 * 曲库来自本地 MediaStore 扫描（>30s、可解码音频、排除视频容器）。
 */

export interface Song {
  /** MediaStore _ID */
  id: string;
  title: string;
  artist: string;
  album: string;
  albumId: string;
  /** content://media/external/audio/albumart/{albumId} */
  albumArtUri?: string;
  durationMs: number;
  /** /storage/emulated/0/Music/xxx.mp3 */
  path: string;
  /** content://media/external/audio/media/{id}，播放器优先使用 */
  uri: string;
  size: number;
  mimeType: string;
  ext: string;
  addedAt: number;
  track: number;
  year: number;
  /** 同目录同名 .lrc 是否存在且可读 */
  hasLyrics?: boolean;
  lrcPath?: string;
}

export type RepeatMode = 'off' | 'all' | 'one';

/** 播放模式：随机 / 顺序 / 列表循环 / 单曲循环（四选一，不再拆分设置） */
export type PlayMode = 'shuffle' | 'order' | 'loop' | 'one';

/** 主题：石墨灰（默认）/ 曜石黑 / 午夜蓝 / 暖白 */
export type ThemeName = 'graphite' | 'ink' | 'aurora' | 'paper';

export type OrientationMode = 'auto' | 'portrait' | 'landscape';

export type SortMode = 'title' | 'artist' | 'added';

export interface Playlist {
  id: string;
  name: string;
  songIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface ScanStats {
  total: number;
  skippedShort: number;
  skippedUnsupported: number;
  skippedVideo: number;
  skippedEmpty: number;
  elapsedMs: number;
  minDurationMs: number;
}

export interface ScanResult {
  songs: Song[];
  stats: ScanStats;
}

export interface PermissionStatus {
  audio: boolean;
  allFiles: boolean;
  sdkInt: number;
}

export interface AppInfo {
  packageName: string;
  versionName: string;
  versionCode: number;
}

export interface LyricLine {
  timeMs: number;
  text: string;
}

export interface Settings {
  /** 启动时恢复上次队列与进度 */
  resumeLastPlayback: boolean;
  /** 点击播放页封面快速进入歌词页（默认开启） */
  quickLyricsJump: boolean;
  /** 歌词整体偏移（毫秒，正数=歌词延后） */
  lyricOffsetMs: number;
  orientation: OrientationMode;
  sort: SortMode;
  /** 睡眠定时关闭后是否暂停（默认 true） */
  autoPauseOnSleep: boolean;
  /** 界面主题 */
  theme: ThemeName;
  /** 自动排除手机录音 / 通话录音（按目录与文件名启发式，默认开启） */
  excludeRecordings: boolean;
  /** 用户在「文件夹管理」里手动排除的目录 */
  excludedDirs: string[];
  /** 用户在「文件夹管理」里手动重新收录的目录（覆盖录音启发式） */
  includedDirs: string[];
}

export interface SavedPlayback {
  songIds: string[];
  index: number;
  positionMs: number;
  shuffle: boolean;
  repeat: RepeatMode;
  /** 保存时是否处于播放状态：为 true 时重开 App 会自动续播 */
  playing: boolean;
  /** 上次播放来源（如「全部歌曲」「我的收藏」「歌单：开车」），用于恢复展示 */
  contextLabel: string;
  updatedAt: number;
}

/**
 * 睡眠定时：倒计时（endAt 为毫秒时间戳）。
 * 到点后不打断当前歌曲：若本曲仍在播放，等它自然播完再暂停（PlayerContext.sleepStopPending）；
 * 已暂停 / 没有歌曲时到点立即停。
 * 「播放完当前歌曲后关闭」是独立开关（PlayerContext.stopAfterTrack），可与倒计时同时生效。
 */
export type SleepTimer = {minutes: number; endAt: number};
