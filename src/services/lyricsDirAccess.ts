import {ToastAndroid} from 'react-native';

import {diag} from './diag';
import {getLyricsDir, getPublicLyricsDir, openDirectory} from './scanner';

/** 是否落在 App 专属外部目录（Android/data、Android/obb）——系统文件管理器打不开这类路径 */
export function isPrivateStoragePath(path: string): boolean {
  return /\/Android\/(data|obb)(\/|$)/i.test(path);
}

/** 公共歌词目录（Download/YWZPlayer/lyrics）的固定展示文案，避免每次拼错。 */
const PUBLIC_LYRICS_DIR_HINT = 'Download/YWZPlayer/lyrics';

async function resolveLyricsDir(): Promise<string> {
  try {
    return await getLyricsDir();
  } catch {
    // 原生目录不可用，退回公共目录
  }
  try {
    return await getPublicLyricsDir();
  } catch {
    return '';
  }
}

/**
 * 打开歌词存放目录（本地歌词库右上角按钮 / 歌词制作页「打开目录」）。
 *
 * 歌词现在固定保存在公共目录 Download/YWZPlayer/lyrics，不需要「所有文件访问」权限，
 * 系统文件管理器可以直接打开；只有系统「文件」应用处理不了这个 intent 时才退回 toast。
 * 传进来的旧路径（可能是历史 Android/data 路径）一律忽略，只开公共歌词目录。
 */
export async function openLyricsDirectory(path?: string): Promise<void> {
  const dir = (await resolveLyricsDir()) || path || '';
  if (!dir) {
    ToastAndroid.show('找不到歌词目录', ToastAndroid.SHORT);
    return;
  }
  const opened = await openDirectory(dir).catch(() => false);
  diag('lyrics-dir', `打开目录：dir=${dir} opened=${opened} hint=${PUBLIC_LYRICS_DIR_HINT}`);
  if (opened) {
    return;
  }
  ToastAndroid.show(
    '系统文件管理器打不开该目录，请在「文件」App 里进入 Download/YWZPlayer/lyrics',
    ToastAndroid.LONG,
  );
}
