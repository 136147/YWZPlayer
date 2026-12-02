import {useEffect, useRef} from 'react';

import {navigationRef} from '../navigation/navigationRef';
import {usePlayer} from '../state/PlayerContext';
import {useAndroidBackGuard} from '../utils/backHandling';

/**
 * 全局返回键守卫：挂在 RootNavigator 里、导航容器之外，一开机就常驻，
 * 保证冷启动 / 后台回来 / 通知栏点进来都走同一套逻辑（详见 utils/backHandling.ts）。
 */
export function BackExitGuard() {
  useAndroidBackGuard();
  return null;
}

const TAB_ROUTE_NAMES = new Set([
  'Home',
  'Search',
  'Playlists',
  'Settings',
  'Tabs',
]);

/**
 * 启动续播跳转：设置里开着「启动时继续上次播放」，且退出 App 时正在播放
 * （hydrate 之后 PlayerContext 的 autoResumed 为 true），启动完成就直接进播放页。
 *
 * 只跳一次：命中后写死 jumpedRef；用户在 App 内主动点播时会由 PlayerContext
 * 把 autoResumed 清掉，不会出现「听歌听到一半被强制拉到播放页」。
 */
export function LaunchJump() {
  const {autoResumed, isPlaying} = usePlayer();
  const jumpedRef = useRef(false);

  useEffect(() => {
    // 只有「恢复出来的确正在播放」才跳播放页：若恢复失败/停在暂停态，
    // 留在首页由用户自己点播，避免出现「进了播放页却没有声音」。
    if (!autoResumed || !isPlaying || jumpedRef.current) {
      return;
    }
    jumpedRef.current = true;

    // 导航容器可能还没 ready（hydrate 很快时），轮询等待最多约 2 秒
    let attempts = 0;
    const timer = setInterval(() => {
      attempts += 1;
      if (navigationRef.isReady()) {
        clearInterval(timer);
        const current = navigationRef.getCurrentRoute()?.name;
        if (!current || TAB_ROUTE_NAMES.has(current)) {
          navigationRef.navigate('Player');
        }
        return;
      }
      if (attempts > 40) {
        clearInterval(timer);
      }
    }, 50);

    return () => clearInterval(timer);
  }, [autoResumed, isPlaying]);

  return null;
}
