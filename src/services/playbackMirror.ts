import {NativeModules} from 'react-native';

/**
 * 播放记录的原生镜像（SharedPreferences.commit 同步落盘）。
 *
 * <p>双击返回退出走的是原生 finish()，进程几乎立刻被杀，AsyncStorage 的异步
 * 写入经常来不及完成。这里每次落盘额外写一份原生镜像，冷启动时取
 * AsyncStorage 与镜像中 updatedAt 较新的那份，保证「退出前最后播放的那首」不丢。</p>
 */
interface PlaybackStoreNative {
  write: (json: string) => void;
  read: () => Promise<string | null>;
}

const native = NativeModules.PlaybackStore as PlaybackStoreNative | undefined;

/** 同步写镜像；失败静默，不能影响播放主流程 */
export function writePlaybackMirror(value: unknown): void {
  if (!native || typeof native.write !== 'function') {
    return;
  }
  try {
    native.write(JSON.stringify(value));
  } catch {
    // 镜像写失败不影响 AsyncStorage 主路径
  }
}

/** 读镜像；没有模块、解析失败或原生不返回（1.2s 超时）时当作没有 */
export async function readPlaybackMirror<T>(): Promise<T | null> {
  if (!native || typeof native.read !== 'function') {
    return null;
  }
  try {
    const raw = await Promise.race([
      native.read(),
      new Promise<null>(resolve => setTimeout(() => resolve(null), 1200)),
    ]);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
