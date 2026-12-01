import {useEffect, useRef} from 'react';
import {BackHandler, ToastAndroid} from 'react-native';

import {navigationRef} from '../navigation/navigationRef';

const EXIT_WINDOW_MS = 2500;
const EXIT_MESSAGE = '再按一次退出 YWZPlayer';
/** 直接展示首页的根路由名（含 Tabs 锚点、导航未就绪时的兜底）。 */
const HOME_ROUTES = new Set(['Home', 'Tabs', 'Library']);
/** 非首页的 Tab 页：按返回先切回首页，不退出。 */
const SECONDARY_TAB_ROUTES = new Set(['Search', 'Playlists', 'Settings', 'Folders']);

function currentRouteName(): string | undefined {
  if (!navigationRef.isReady()) {
    return undefined;
  }
  let route = navigationRef.getCurrentRoute();
  // react-navigation 的 route 可能是嵌套结构，取最里层的叶子路由名
  while (route && 'state' in route && route.state) {
    const state = route.state as {index?: number; routes?: {name: string; state?: unknown}[]};
    const index = typeof state.index === 'number' ? state.index : 0;
    const child = state.routes?.[index];
    if (!child) {
      break;
    }
    route = child as typeof route;
  }
  return route?.name;
}

/**
 * 全局 Android 返回键处理（App 级常驻监听，不再挂到各屏幕的 useFocusEffect 上）。
 *
 * 背景（1.1.4 用户反馈）：冷启动后按一次返回键，App 直接退到手机桌面 —— 播放还在
 * 继续（媒体通知还在），但从通知栏点回 App 后再按返回，反而要按两次才真正退出。
 * 说明返回事件存在两条不同路径：
 *
 * 1. 预测式返回（Android 15+/targetSdk 35+ 默认开启）：系统自己处理返回手势，不走
 *    onBackPressed，JS 的 hardwareBackPress 收不到事件 → 一次就退。1.1.4 已在
 *    AndroidManifest 加 `android:enableOnBackInvokedCallback="false"` 关掉它
 *    （参考 react-native#58407）。
 * 2. 传统返回事件：以前监听是在 HomeScreen 的 useFocusEffect 里挂的，冷启动焦点
 *    建立时机、从后台/通知栏回来时焦点恢复顺序都会影响它，于是出现「有时第一次
 *    就退出、有时要按两次」。
 *
 * 现在改成「全局常驻监听 + 路由判断」，任何入口（冷启动、后台回来、通知栏进来）
 * 行为一致：
 * - 根 Tab 页（首页）：第一次提示「再按一次退出」，2.5 秒内第二次才真正退出；
 * - 其它 Tab（搜索/歌单/设置）：先切回首页，不直接退；
 * - 栈内二级页（播放页/队列/歌单详情/收藏/歌词）：不拦截，交给 native-stack 出栈。
 */
export function useAndroidBackGuard(): void {
  const lastPressRef = useRef(0);

  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        const routeName = currentRouteName();

        // 其它 Tab（搜索/歌单/设置/文件夹）：先切回首页，不直接退出
        if (routeName && SECONDARY_TAB_ROUTES.has(routeName)) {
          lastPressRef.current = 0;
          const navigate = navigationRef.navigate as unknown as (
            name: string,
            params?: object,
          ) => void;
          navigate('Tabs', {screen: 'Home'});
          return true;
        }

        // 首页（含导航未就绪、Tabs 锚点等所有兜底情形）：两次返回才退出
        const isHomeLike =
          !routeName || HOME_ROUTES.has(routeName);
        if (isHomeLike) {
          const now = Date.now();
          if (now - lastPressRef.current < EXIT_WINDOW_MS) {
            lastPressRef.current = 0;
            BackHandler.exitApp();
            return true;
          }
          lastPressRef.current = now;
          ToastAndroid.show(EXIT_MESSAGE, ToastAndroid.SHORT);
          return true;
        }

        // 栈内二级页（播放页/队列/歌单详情/收藏/歌词）：交给 native-stack 出栈
        lastPressRef.current = 0;
        return false;
      },
    );
    return () => subscription.remove();
  }, []);
}
