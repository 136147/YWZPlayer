import { NativeModules } from 'react-native';

interface DiagNative {
  append?: (tag: string, message: string) => void;
  clear?: () => void;
  export?: () => Promise<string>;
}

const Diag = NativeModules.Diag as DiagNative | undefined;

let lastTag = '';
let lastAt = 0;

/**
 * 诊断日志：后台播放问题排查专用。
 * 写入 App 私有目录（Android/data/<pkg>/files/Documents/ywzplayer-diag.log），
 * 设置页可一键导出到系统「下载」目录交给开发者。
 * 为了不让日志刷爆，同一个 tag 200ms 内的重复写入会被丢弃。
 */
export function diag(tag: string, message: string = ''): void {
  try {
    const now = Date.now();
    if (tag === lastTag && now - lastAt < 200) {
      return;
    }
    lastTag = tag;
    lastAt = now;
    Diag?.append?.(tag, message);
  } catch {
    // 诊断日志绝不能影响播放
  }
}

export function exportDiagLog(): Promise<string> {
  try {
    return Diag?.export?.() ?? Promise.resolve('');
  } catch {
    return Promise.resolve('');
  }
}

export function clearDiagLog(): void {
  try {
    Diag?.clear?.();
  } catch {
    // ignore
  }
}
