/**
 * 歌词文件变更广播。
 *
 * `useSongLyrics` 只在 song / 歌词偏移 / version 变化时重读歌词文件；制作页保存后如果不广播，
 * 桌面歌词（DesktopLyricsSync）就不会重新推送，悬浮窗会一直停在保存前的旧歌词上
 * （真机反馈：「制作歌词，保存后，桌面歌词没联动更新」）。这里用一个极轻的订阅表解决：
 * 保存成功后调用 `bumpLyricsRevision()`，所有正在用歌词的地方重读并重新推送。
 */

type Listener = () => void;

const listeners = new Set<Listener>();
let revision = 0;

/** 歌词文件写入（保存 / 导出 / 删除）后调用，通知所有监听者重读歌词。 */
export function bumpLyricsRevision(): number {
  revision += 1;
  listeners.forEach(listener => {
    try {
      listener();
    } catch {
      // 单个订阅者出错不能影响其它订阅者
    }
  });
  return revision;
}

/** 当前修订号（调试/日志用）。 */
export function getLyricsRevision(): number {
  return revision;
}

/** 订阅歌词变更，返回取消订阅函数。 */
export function subscribeLyricsRevision(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
