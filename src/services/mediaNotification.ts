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
  setProgress?: (positionMs: number, durationMs: number, isPlaying: boolean) => void;
  /** 切歌：前台/后台都走这里，由原生服务记录「当前曲目」并换源（单一写入口） */
  switchSource?: (uri: string) => void;
  /** 读取原生服务持有的播放状态副本（唯一真相） */
  getPlaybackState?: () => Promise<Record<string, unknown> | null>;
  /** 桌面歌词开关：返回 { granted, enabled, locked }；没有悬浮窗权限时 granted=false */
  setDesktopLyricsEnabled?: (
    enabled: boolean,
  ) => Promise<{granted?: boolean; enabled?: boolean; locked?: boolean}>;
  /** 推送当前歌曲的歌词行（timeMs 已含用户设置的 offset） */
  updateDesktopLyrics?: (
    lines: Array<{timeMs: number; text: string}>,
    title: string,
    artist: string,
  ) => void;
  hasOverlayPermission?: () => Promise<boolean>;
  requestOverlayPermission?: () => void;
  /** App 前后台：前台收起悬浮歌词，退到后台才显示（进入 App 时不弹） */
  setDesktopLyricsForeground?: (foreground: boolean) => void;
}

const native: MediaNotificationNative | undefined = NativeModules.MediaNotification;

export interface MediaNotificationInfo {
  title: string;
  artist: string;
  album: string;
  artworkUri: string | null;
  /** 当前曲目 uri：后台时 JS 换源到不了原生，服务端用它直接重新 setSrc */
  uri?: string | null;
  isPlaying: boolean;
  positionMs: number;
  durationMs: number;
  /** 当前 App 前后台状态（'active' / 'background' / 'inactive'），原生只在后台做换源兜底 */
  appState?: string;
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
    uri: info.uri ?? '',
    isPlaying: info.isPlaying,
    positionMs: info.positionMs,
    durationMs: info.durationMs,
    appState: info.appState ?? '',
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

/**
 * 后台切歌：直接让原生播放器换到新曲，不先暂停。
 * 后台状态下 <Video> 的 source 提交会被系统挂起，旧曲会多唱一两秒；
 * 先换源可以让旧播放器立刻释放，新曲马上开始加载。
 */
export function switchSourceNative(uri: string): void {
  if (!native?.switchSource || !uri) {
    return;
  }
  try {
    native.switchSource(uri);
  } catch {
    // 原生不可用时不影响播放
  }
}

/**
 * 同步播放进度（只刷 MediaSession 的播放位置，不重建通知）。
 * 通知栏/锁屏的进度条由系统按 PlaybackState 外推，因此拖动进度条、切歌后都要主动上报，
 * 否则两边会各走各的。
 */
export function updateMediaProgress(
  positionMs: number,
  durationMs: number,
  isPlaying: boolean,
): void {
  if (!native?.setProgress) {
    return;
  }
  try {
    native.setProgress(
      Math.max(0, Math.round(positionMs)),
      Math.max(0, Math.round(durationMs)),
      isPlaying,
    );
  } catch {
    // 原生服务不可用时不影响播放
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
export function subscribeMediaActions(handler: (action: string) => void): () => void {
  const subscription = DeviceEventEmitter.addListener('YWZMediaAction', handler);
  return () => subscription.remove();
}

/**
 * 原生服务持有的播放状态副本（唯一真相）。
 * 以前「当前曲目 / 是否在播 / 进度」由 JS 和原生各存一份、各自写，
 * 前后台切换时两份会短暂分叉（通知栏已经是下一首、实际还在放上一首）。
 * 现在由原生服务记录：JS 只发「换到哪首」的意图，播放事实（在播/进度）用这份副本回读。
 */
export interface NativePlaybackState {
  uri: string;
  isPlaying: boolean;
  positionMs: number;
  durationMs: number;
}

export function getNativePlaybackState(): Promise<NativePlaybackState | null> {
  if (!native?.getPlaybackState) {
    return Promise.resolve(null);
  }
  try {
    return native
      .getPlaybackState()
      .then(raw => {
        if (!raw || typeof raw !== 'object') {
          return null;
        }
        const uri = typeof raw.uri === 'string' ? raw.uri : '';
        if (!uri) {
          return null;
        }
        return {
          uri,
          isPlaying: raw.isPlaying === true,
          positionMs: typeof raw.positionMs === 'number' ? raw.positionMs : 0,
          durationMs: typeof raw.durationMs === 'number' ? raw.durationMs : 0,
        };
      })
      .catch(() => null);
  } catch {
    return Promise.resolve(null);
  }
}

/** 订阅原生服务的状态广播（换源/播放/暂停/进度变化时推一次）。返回取消订阅函数。 */
export function subscribeNativePlaybackState(
  handler: (state: NativePlaybackState) => void,
): () => void {
  const subscription = DeviceEventEmitter.addListener(
    'YWZPlaybackState',
    (raw: Record<string, unknown>) => {
      if (!raw || typeof raw !== 'object') {
        return;
      }
      const uri = typeof raw.uri === 'string' ? raw.uri : '';
      if (!uri) {
        return;
      }
      handler({
        uri,
        isPlaying: raw.isPlaying === true,
        positionMs: typeof raw.positionMs === 'number' ? raw.positionMs : 0,
        durationMs: typeof raw.durationMs === 'number' ? raw.durationMs : 0,
      });
    },
  );
  return () => subscription.remove();
}

// ---------------------------------------------------------------------------
// 桌面歌词（全局悬浮窗由前台服务持有，这里只做桥接）
// ---------------------------------------------------------------------------

export interface DesktopLyricsToggleResult {
  granted: boolean;
  enabled: boolean;
  locked: boolean;
}

/** 打开/关闭桌面歌词；没有悬浮窗权限时 granted=false，调用方负责引导授权。 */
export async function setDesktopLyricsEnabled(
  enabled: boolean,
): Promise<DesktopLyricsToggleResult> {
  const fallback: DesktopLyricsToggleResult = {granted: false, enabled: false, locked: false};
  if (!native?.setDesktopLyricsEnabled) {
    return fallback;
  }
  try {
    const raw = await native.setDesktopLyricsEnabled(enabled);
    return {
      granted: raw?.granted === true,
      enabled: raw?.enabled === true,
      locked: raw?.locked === true,
    };
  } catch {
    return fallback;
  }
}

/**
 * 推送歌词行；原生按播放进度自己取当前句（暂停时保留最后一句）。
 * .ywzlrc 有逐句的显式结束时间（endMs）：带上它原生才能把「句间间隔」渲染成留白；
 * .lrc 没有 endMs，原生退回用下一句开始时间。
 */
export function updateDesktopLyrics(
  lines: Array<{timeMs: number; text: string; endMs?: number}>,
  title: string,
  artist: string,
): void {
  if (!native?.updateDesktopLyrics) {
    return;
  }
  try {
    native.updateDesktopLyrics(lines, title, artist);
  } catch {
    // 悬浮窗不可用时不影响播放
  }
}

/** 向上层同步 App 前后台：前台收起悬浮歌词，退到后台且开着才显示。 */
export function setDesktopLyricsForeground(foreground: boolean): void {
  try {
    native?.setDesktopLyricsForeground?.(foreground);
  } catch {
    // 悬浮窗不可用时不影响播放
  }
}

export async function hasOverlayPermission(): Promise<boolean> {
  if (!native?.hasOverlayPermission) {
    return false;
  }
  try {
    return (await native.hasOverlayPermission()) === true;
  } catch {
    return false;
  }
}

/** 跳系统「显示在其他应用上层」授权页；没有权限页的 ROM 上静默失败。 */
export function requestOverlayPermission(): void {
  try {
    native?.requestOverlayPermission?.();
  } catch {
    // ignore
  }
}

/** 订阅通知栏「词」按钮引起的开关变化（原生直接控制悬浮窗后广播回来）。 */
export function subscribeDesktopLyricsState(
  handler: (enabled: boolean) => void,
): () => void {
  const subscription = DeviceEventEmitter.addListener(
    'YWZDesktopLyricsState',
    (enabled: unknown) => handler(enabled === true),
  );
  return () => subscription.remove();
}

/** 用户在权限页拒绝/未授权时原生抛一次，供界面提示。 */
export function subscribeDesktopLyricsDenied(handler: () => void): () => void {
  const subscription = DeviceEventEmitter.addListener('YWZDesktopLyricsDenied', handler);
  return () => subscription.remove();
}
