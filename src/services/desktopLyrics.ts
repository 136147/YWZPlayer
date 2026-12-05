import {
  hasOverlayPermission,
  requestOverlayPermission,
  setDesktopLyricsEnabled,
  type DesktopLyricsToggleResult,
} from './mediaNotification';

/**
 * 桌面歌词开关的 JS 侧编排。
 *
 * 悬浮窗本身由前台播放服务持有（DesktopLyricsController），这里只处理两件 JS 该管的事：
 * 1. 打开前需要「显示在其他应用上层」这个特殊权限（不是运行时权限，必须跳系统设置页）；
 * 2. 用户点开、跳去授权、再回到 App 之后，自动把歌词打开，不用他再点一次。
 */

let pendingEnable = false;

/** 是否处于「等用户去系统设置授悬浮窗权限」的状态。 */
export function isDesktopLyricsPending(): boolean {
  return pendingEnable;
}

/**
 * 切换桌面歌词。返回原生真实结果：
 * - granted=false 表示没有悬浮窗权限（已顺手拉起系统授权页，并记住待开启）；
 * - enabled 才是悬浮窗是否真的打开了。
 */
export async function toggleDesktopLyrics(
  next: boolean,
): Promise<DesktopLyricsToggleResult> {
  const result = await setDesktopLyricsEnabled(next);
  if (next && !result.granted) {
    pendingEnable = true;
    requestOverlayPermission();
  } else {
    pendingEnable = false;
  }
  return result;
}

/** App 回到前台时调用：之前因缺权限待开启、且现在已经授权，就自动打开。 */
export async function resumePendingDesktopLyrics(): Promise<boolean | null> {
  if (!pendingEnable) {
    return null;
  }
  if (!(await hasOverlayPermission())) {
    return null;
  }
  pendingEnable = false;
  const result = await setDesktopLyricsEnabled(true);
  return result.enabled;
}
