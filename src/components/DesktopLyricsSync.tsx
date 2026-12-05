import {useEffect, useRef} from 'react';
import {AppState} from 'react-native';

import {useLibrary} from '../state/LibraryContext';
import {usePlayer} from '../state/PlayerContext';
import {useSongLyrics} from './LyricsView';
import {resumePendingDesktopLyrics} from '../services/desktopLyrics';
import {
  setDesktopLyricsEnabled,
  setDesktopLyricsForeground,
  subscribeDesktopLyricsState,
  updateDesktopLyrics,
} from '../services/mediaNotification';

/**
 * 桌面歌词的全局同步器（挂在 PlayerProvider 内，不渲染任何界面）。
 *
 * 三条路都汇到这里：
 * 1. 设置里的开关（歌词页浮动按钮 / 持久化恢复）→ 推送原生悬浮窗；
 * 2. 当前歌曲的歌词（含用户的 lyricOffsetMs）→ 推给原生，原生按播放进度取当前句；
 * 3. 通知栏「词」按钮改了开关 → 原生广播回来，回写设置，保证两边一致。
 */
export function DesktopLyricsSync() {
  const {settings, updateSettings} = useLibrary();
  const {currentSong} = usePlayer();
  const {lines} = useSongLyrics(currentSong, settings.lyricOffsetMs);
  const enabled = settings.desktopLyrics;
  // 上一次已经同步给原生的开关值：避免「原生广播 → updateSettings → effect 再推一遍」打转
  const lastApplied = useRef<boolean | null>(null);

  useEffect(() => {
    if (lastApplied.current === enabled) {
      return;
    }
    lastApplied.current = enabled;
    // 这里只同步状态：缺权限时不能自动拉起系统设置页（启动/前台切换会误弹），
    // 需要授权由用户点歌词页按钮或通知栏按钮时显式触发。
    setDesktopLyricsEnabled(enabled).catch(() => undefined);
  }, [enabled]);

  useEffect(() => {
    // endMs 是 .ywzlrc 的显式结束时间：原生用它区分「这句还在唱」和「两句之间的间隔」；
    // .lrc 没有 endMs，字段省略，原生退回用下一句开始时间切句。
    const rows = currentSong
      ? lines.map(line => ({
          timeMs: line.timeMs,
          text: line.text,
          ...(typeof line.endMs === 'number' ? {endMs: line.endMs} : {}),
        }))
      : [];
    updateDesktopLyrics(rows, currentSong?.title ?? '', currentSong?.artist ?? '');
  }, [currentSong, lines]);

  useEffect(
    () =>
      subscribeDesktopLyricsState(next => {
        lastApplied.current = next;
        updateSettings({desktopLyrics: next});
      }),
    [updateSettings],
  );

  // 桌面歌词只在 App 退到后台时显示：进入 App / 回到前台立刻收起，避免挡住界面。
  // 注意 Android 上 AppState 事件顺序不可靠（active→inactive→active、甚至只来一次），
  // 所以每次变化都同步一次，并在 300ms 后再对一次表，修「后台回桌面不显示歌词」。
  useEffect(() => {
    const sync = () => {
      setDesktopLyricsForeground(AppState.currentState === 'active');
    };
    sync();
    const subscription = AppState.addEventListener('change', () => {
      sync();
      const timer = setTimeout(sync, 300);
      return () => clearTimeout(timer);
    });
    return () => subscription.remove();
  }, [enabled]);

  // 用户点「词」→ 跳系统授权页 → 回到 App：如果权限已给，自动把歌词开起来
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'active') {
        return;
      }
      resumePendingDesktopLyrics()
        .then(next => {
          if (typeof next === 'boolean') {
            lastApplied.current = next;
            updateSettings({desktopLyrics: next});
          }
        })
        .catch(() => undefined);
    });
    return () => subscription.remove();
  }, [updateSettings]);

  return null;
}
