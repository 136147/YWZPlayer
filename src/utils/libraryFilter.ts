/**
 * 曲库过滤与「文件夹管理」工具。
 *
 * 背景：MediaStore 会把手机录音（通话录音、录音机、语音备忘录）一并当作音频返回，
 * 这些文件大多落在 Recorder / sound_recorder / 通话录音 之类的目录里，扩展名常见
 * amr / awb / m4a / mp3。默认按目录与文件名启发式排除，用户可在「文件夹管理」里
 * 逐个文件夹开关（重新收录某个目录会覆盖启发式，用于误判兜底）。
 */
import type {Settings, Song} from '../types';

/** 目录名命中这些词 ⇒ 视为录音目录 */
const RECORDING_DIR_RE =
  /(^|\/)(recordings?|records?|recorder|sound[_-]?recorder|call[_-]?rec(?:ord(?:er)?|ording)?|voice[_-]?(?:memo|recorder|note|records?)|通话录音|录音|录音机|语音备忘录|语音|录音文件|会议录音)(\/|$)/i;

/** 文件名（不含扩展名）命中这些词 ⇒ 视为录音文件 */
const RECORDING_NAME_RE =
  /(通话录音|录音|语音备忘录|录音机|voicerecorder|voice[_-]?memo|call[_-]?rec(?:ord)?|recording)/i;

/** 通话录音的常见容器格式 */
const CALL_RECORDING_EXT = new Set(['amr', 'awb']);

/** 一个被扫描器看到的目录（无论当前是否收录） */
export interface LibraryDir {
  /** 绝对路径，如 /storage/emulated/0/Music */
  path: string;
  name: string;
  /** 目录下符合扫描条件的歌曲数 */
  count: number;
  /** 启发式判断为录音目录 */
  suspectedRecording: boolean;
  /** 当前是否收录（false = 被排除，歌曲不进曲库） */
  enabled: boolean;
}

export function dirNameOf(path: string): string {
  const trimmed = path.replace(/\/+$/, '');
  const index = trimmed.lastIndexOf('/');
  return index >= 0 ? trimmed.slice(index + 1) : trimmed;
}

export function isUnderDir(path: string, dir: string): boolean {
  const normalized = dir.replace(/\/+$/, '');
  return path === normalized || path.startsWith(`${normalized}/`);
}

function fileStemOf(path: string): string {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

/** 目录级启发式 */
export function isRecordingDir(path: string): boolean {
  return RECORDING_DIR_RE.test(`${path.replace(/\/+$/, '')}/`);
}

/** 文件级启发式（目录 + 文件名 + 扩展名） */
export function isRecordingSong(song: Song): boolean {
  if (CALL_RECORDING_EXT.has((song.ext || '').toLowerCase())) {
    return true;
  }
  return (
    isRecordingDir(song.path.slice(0, song.path.lastIndexOf('/'))) ||
    RECORDING_NAME_RE.test(fileStemOf(song.path))
  );
}

/** 目录当前是否收录：手动排除优先，其次「自动排除录音」启发式，再次手动收录覆盖 */
export function isDirEnabled(
  path: string,
  suspectedRecording: boolean,
  settings: Settings,
): boolean {
  if (settings.excludedDirs.some(dir => isUnderDir(path, dir))) {
    return false;
  }
  if (
    suspectedRecording &&
    settings.excludeRecordings &&
    !settings.includedDirs.some(dir => isUnderDir(path, dir))
  ) {
    return false;
  }
  return true;
}

/** 从一次扫描结果统计目录列表（含被排除的目录，供「文件夹管理」展示） */
export function collectDirs(
  songs: ReadonlyArray<Song>,
  settings: Settings,
): LibraryDir[] {
  const map = new Map<string, LibraryDir>();
  for (const song of songs) {
    const path = song.path.slice(0, song.path.lastIndexOf('/'));
    if (!path) {
      continue;
    }
    const existing = map.get(path);
    if (existing) {
      existing.count += 1;
      continue;
    }
    const suspected = isRecordingSong(song) || isRecordingDir(path);
    map.set(path, {
      path,
      name: dirNameOf(path),
      count: 1,
      suspectedRecording: suspected,
      enabled: isDirEnabled(path, suspected, settings),
    });
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** 按设置过滤扫描结果（排除目录 & 录音） */
export function filterScannedSongs(
  songs: ReadonlyArray<Song>,
  settings: Settings,
): Song[] {
  return songs.filter(song => {
    const dir = song.path.slice(0, song.path.lastIndexOf('/'));
    const suspected = isRecordingSong(song);
    return isDirEnabled(dir, suspected, settings);
  });
}
