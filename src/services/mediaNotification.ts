import { DeviceEventEmitter, NativeModules, PermissionsAndroid, Platform } from 'react-native';

/**
 * 通知栏 / 锁屏媒体控制。
 * 原生侧：MediaNotificationModule + MediaNotificationService（MediaSessionCompat + MediaStyle）。
 * 这里只做薄封装：同步歌曲信息与播放状态，并把通知栏按钮动作转成回调。
 */

interface MediaNotificationNative {
  show?: (info: Record<string, unknown>) => void;
  update?: (info: Record<string, unknown>) => void;
  hide?: () => void;
}

const native: MediaNotificationNative | undefined = NativeModules.MediaNotification;

export interface MediaNotificationInfo {
  title: string;
  artist: string;
  album: string;
  artworkUri: string | null;
  isPlaying: boolean;
  positionMs: number;
  durationMs: number;
}

export type MediaAction = 'play' | 'pause' | 'next' | 'prev' | 'stop' | 'toggle';

export function isMediaNotificationAvailable(): boolean {
  return !!native;
}

export function updateMediaNotification(info: MediaNotificationInfo): void {
  if (!native) {
    return;
  }
  const payload = {
    title: info.title,
    artist: info.artist,
    album: info.album,
    artworkUri: info.artworkUri ?? '',
    isPlaying: info.isPlaying,
    positionMs: info.positionMs,
    durationMs: info.durationMs,
  };
  try {
    if (native.show) {
      native.show(payload);
    } else if (native.update) {
      native.update(payload);
    }
  } catch {
    // 原生服务不可用时不影响播放
  }
}

export function hideMediaNotification(): void {
  try {
    native?.hide?.();
  } catch {
    // ignore
  }
}

let notificationPermissionRequested = false;

/** Android 13+ 需要运行时通知权限，否则通知栏不显示。 */
export async function ensureNotificationPermission(): Promise<boolean> {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 33) {
    return true;
  }
  if (notificationPermissionRequested) {
    return true;
  }
  notificationPermissionRequested = true;
  try {
    const permission = (PermissionsAndroid.PERMISSIONS as Record<string, string>).POST_NOTIFICATIONS;
    if (!permission) {
      return true;
    }
    const result = await PermissionsAndroid.request(permission as never, {
      title: '通知栏播放控制',
      message: '允许通知后，可以在通知栏和锁屏上控制播放、上一首、下一首。',
      buttonPositive: '允许',
      buttonNegative: '暂不',
    });
    return result === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return false;
  }
}

/** 订阅通知栏/锁屏按钮动作。返回取消订阅函数。 */
export function subscribeMediaActions(handler: (action: MediaAction) => void): () => void {
  const subscription = DeviceEventEmitter.addListener('YWZMediaAction', handler);
  return () => subscription.remove();
}
