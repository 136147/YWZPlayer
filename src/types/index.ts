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

export type SortMode = 'title' | 'artist' | 'album' | 'added';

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

export interface LyricSegment {
  startMs: number;
  endMs: number;
  text: string;
}

export interface LyricLine {  /** 该句开始时间（渲染时会加上用户设置的歌词偏移） */
  timeMs: number;
  text: string;
  /** 该句结束时间；`.lrc` 来源由下一句起点推断，`.ywzlrc` 来源是显式值 */
  endMs?: number;
  /** 句内中段（`.ywzlrc` 才有），用于逐词高亮 */
  segments?: LyricSegment[];
}

/** 语音识别模型：tiny 内置在 APK 里，其余首次使用从 hf-mirror 下载到手机 */
export type AsrModelId = 'tiny' | 'base' | 'small' | 'medium' | 'turbo';

/** 语音识别语言 */
export type AsrLanguageId = 'auto' | 'zh' | 'yue' | 'en' | 'ja';

/** 歌词制作使用的离线识别引擎 */
export type AsrEngine = 'whisper' | 'sensevoice';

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
  /** 桌面歌词悬浮窗（默认关闭；开启需要「显示在其他应用上层」权限） */
  desktopLyrics: boolean;
  /** 语音识别歌词用的 whisper 模型（tiny 内置，其余首次使用下载到手机） */
  asrModel: AsrModelId;
  /** 语音识别语言：自动 / 普通话 / 粤语 / 英语 / 日语 */
  asrLanguage: AsrLanguageId;
  /** 识别引擎：whisper.cpp 或 SenseVoiceSmall（粤语更好） */
  asrEngine: AsrEngine;
}

export interface SavedPlayback {
  songIds: string[];
  index: number;
  /**
   * 保存时正在播的那首歌的 id。
   * 恢复时优先按它定位：曲库里的歌被删/被过滤后，saved.songIds 里对不上的那条会
   * 被丢掉，后面的下标整体前移一位，只按 index 恢复就会落到相邻的另一首
   * （用户反馈「退出后保存的不是当时那首」）。
   */
  songId?: string;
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
 * 到点后的行为由「到点后播完本曲再停」开关（PlayerContext.stopAfterTrack）决定：
 * - 开关开启且本曲仍在播放：等它自然播完再暂停（PlayerContext.sleepStopPending）；
 * - 开关关闭（或已暂停 / 没有歌曲）：到点立即暂停。
 * 该开关只对睡眠定时到点生效，单独开启不会让每首歌播完就暂停。
 */
export type SleepTimer = {minutes: number; endAt: number};
