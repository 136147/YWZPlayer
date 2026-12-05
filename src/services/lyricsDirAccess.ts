import {Alert, ToastAndroid} from 'react-native';

import {diag} from './diag';
import {
  getLyricsDir,
  getPermissionStatus,
  getPublicLyricsDir,
  openAllFilesSettings,
  openDirectory,
} from './scanner';

/** 是否落在 App 专属外部目录（Android/data、Android/obb）——系统文件管理器打不开这类路径 */
export function isPrivateStoragePath(path: string): boolean {
  return /\/Android\/(data|obb)(\/|$)/i.test(path);
}

function promptAllFilesAccess(dir: string): void {
  Alert.alert(
    '歌词目录打不开',
    `歌词现在保存在 App 私有目录：\n${dir}\n\n` +
      '系统文件管理器打不开 Android/data。开启「所有文件访问权限」后，' +
      '歌词会直接保存到公共目录 Download/YWZPlayer/lyrics（旧歌词自动迁移），这里也能一键打开。',
    [
      {text: '稍后', style: 'cancel'},
      {
        text: '去开启',
        onPress: () => {
          openAllFilesSettings().catch(() => {});
        },
      },
    ],
  );
}

async function resolveLyricsDir(path?: string): Promise<string> {
  if (path) {
    return path;
  }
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
 * 「能保存却打不开」的真实原因要分清，否则只会给一句无用的 toast：
 * 1) 没开「所有文件访问权限」→ 歌词只能存在 App 私有目录 Android/data（写得进、但系统文件管理器不让浏览），
 *    此时直接引导去授权；授权后原生 ensureLyricsDir 会自动把旧歌词迁到 Download/YWZPlayer/lyrics；
 * 2) 权限正常但系统文件管理器处理不了这次 intent → 才退回 toast。
 */
export async function openLyricsDirectory(path?: string): Promise<void> {
  const dir = await resolveLyricsDir(path);
  if (!dir) {
    ToastAndroid.show('找不到歌词目录', ToastAndroid.SHORT);
    return;
  }
  const privateDir = isPrivateStoragePath(dir);
  const status = await getPermissionStatus().catch(() => null);
  const allFiles = status ? status.allFiles : true;
  if (privateDir) {
    diag('lyrics-dir', `打开目录：private dir=${dir} allFiles=${allFiles}`);
    promptAllFilesAccess(dir);
    return;
  }
  const opened = await openDirectory(dir).catch(() => false);
  diag('lyrics-dir', `打开目录：dir=${dir} opened=${opened} allFiles=${allFiles}`);
  if (opened) {
    return;
  }
  if (!allFiles) {
    promptAllFilesAccess(dir);
    return;
  }
  ToastAndroid.show('系统文件管理器打不开该目录', ToastAndroid.SHORT);
}
