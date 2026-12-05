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

/** 公共歌词目录（Download/YWZPlayer/lyrics）的固定展示文案，避免每次拼错。 */
const PUBLIC_LYRICS_DIR_HINT = 'Download/YWZPlayer/lyrics';

function promptAllFilesAccess(dir: string, privateDir: boolean): void {
  const body = privateDir
    ? `歌词现在保存在 App 私有目录：\n${dir}\n\n` +
      '系统文件管理器打不开 Android/data，所以这里点「打开目录」没反应。\n\n' +
      `开启「所有文件访问权限」后，歌词会直接保存到公共目录 ${PUBLIC_LYRICS_DIR_HINT}，` +
      '点这个按钮就能用系统「文件」应用打开。'
    : `歌词存放在公共目录：\n${dir}\n\n` +
      '但这个目录现在 App 读不了也写不了（保存会退回 App 私有目录），' +
      '所以打开时被系统拦住了。\n\n' +
      `开启「所有文件访问权限」后即可正常保存并打开 ${PUBLIC_LYRICS_DIR_HINT}。\n` +
      '如果已经开启过，请回设置里确认这一项确实是开着的（重装 App 后需要重新授权）。';
  Alert.alert('歌词目录打不开', body, [
    {text: '稍后', style: 'cancel'},
    {
      text: '去开启',
      onPress: () => {
        openAllFilesSettings().catch(() => {});
      },
    },
  ]);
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
 * 「能保存却打不开」要分清三种情况，否则只会给一句无用的 toast：
 * 1) 歌词在 App 私有目录 Android/data（没授权时的回退位置）→ 系统文件管理器根本不让你浏览，直接引导授权；
 * 2) 歌词在公共 Download/YWZPlayer/lyrics、但「所有文件访问」没开 → 目录不可读写，打开失败也引导授权；
 * 3) 权限正常、目录也可读写，只是系统「文件」应用处理不了这个 intent → 才退回 toast。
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
  diag('lyrics-dir', `打开目录：private=${privateDir} dir=${dir} allFiles=${allFiles}`);
  if (privateDir) {
    promptAllFilesAccess(dir, true);
    return;
  }
  const opened = await openDirectory(dir).catch(() => false);
  diag('lyrics-dir', `打开目录结果：dir=${dir} opened=${opened} allFiles=${allFiles}`);
  if (opened) {
    return;
  }
  if (!allFiles) {
    promptAllFilesAccess(dir, false);
    return;
  }
  ToastAndroid.show('系统文件管理器打不开该目录', ToastAndroid.SHORT);
}
