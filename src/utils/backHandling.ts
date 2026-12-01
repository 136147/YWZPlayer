import {useEffect} from 'react';
import {AppState, BackHandler, NativeModules, ToastAndroid} from 'react-native';

import {navigationRef} from '../navigation/navigationRef';

const EXIT_WINDOW_MS = 2000;
const EXIT_MESSAGE = '再按一次退出 YWZPlayer';
/** 直接展示首页的根路由名（含 Tabs 锚点、导航未就绪时的兜底）。 */
const HOME_ROUTES = new Set(['Home', 'Tabs', 'Library']);
/**
 * 非首页的 Tab 页：按返回先切回首页，不退出。
 * 注意：Folders（文件夹管理）是**根栈二级页**，不是 Tab，绝不能放进这里——
 * 之前放进来导致「设置 → 文件夹管理 → 侧滑返回」被跳成首页（用户反馈）。
 */
const SECONDARY_TAB_ROUTES = new Set(['Search', 'Playlists', 'Settings']);

interface NativeBackBridge {
  setAtRootTab?: (atRoot: boolean) => void;
}

/**
 * 把「当前是否停在根 Tab」同步给原生：MainActivity 用它在根页做两次返回退出，
 * 即使 JS 的 BackHandler 事件被系统吞掉（RN 0.8x 预测式返回的已知缺陷）也能退出。
 */
function syncNativeRoot(atRoot: boolean): void {
  try {
    const scanner = NativeModules.MusicScanner as NativeBackBridge | undefined;
    scanner?.setAtRootTab?.(atRoot);
  } catch {
    // 原生模块缺失（iOS / 单测环境）时忽略
  }
}

function isRootRoute(routeName: string | undefined): boolean {
  return !routeName || HOME_ROUTES.has(routeName);
}

/** 根栈深度：> 1 说明压着二级页（文件夹管理/播放页/队列…），返回应交给 native-stack 出栈。 */
function stackDepth(): number {
  if (!navigationRef.isReady()) {
    return 0;
  }
  const state = navigationRef.getRootState();
  const routes = (state as {routes?: unknown[]} | undefined)?.routes;
  return Array.isArray(routes) ? routes.length : 0;
}

/**
 * 「再按一次退出」的状态放在模块级变量里，而不是组件 ref：
 * 组件重挂载（主题切换、Fast Refresh 等）不会把已按下的那一次丢掉，
 * 也就不会出现「第一次按了没反应 / 第二次按了又只弹提示」的抖动。
 */
let armedAt = 0;

function resetArm(): void {
  armedAt = 0;
}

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
 * 全局 Android 返回键处理（App 级唯一监听）。
 *
 * 历史问题与对策（用户多次反馈「两次返回退出有时生效有时不生效」）：
 * - 根因 1：Tab 导航器默认 backBehavior="firstRoute" 会在非首页 Tab 上把返回键
 *   变成"切回首页"并返回 true；RN 的 BackHandler 是 LIFO（后注册先执行），
 *   NavigationContainer 晚于本文件注册，于是它先消费掉一次按键，本文件的
 *   「第一次按＝提示、第二次＝退出」状态机根本收不到第一次。现已改为
 *   Tabs 上 `backBehavior="none"`（见 src/App.tsx），返回键统一走这里。
 * - 根因 2：状态原先存在组件 ref 里，组件重挂载会清零 → 出现"按了第二次退出
 *   不生效"。现改为模块级变量，只有「离开当前路由 / 进入后台 / 完成退出」
 *   三种情况才清零。
 * - 根因 3：预测式返回（Android 15+ / targetSdk 35+）不走 onBackPressed，
 *   JS 收不到事件 → 一次就退。AndroidManifest 已设
 *   `android:enableOnBackInvokedCallback="false"` 关闭（react-native#58407）。
 *
 * 当前行为：
 * - 首页（Home/Tabs）：第一次提示「再按一次退出」，2 秒内第二次真正退出；
 * - 其它 Tab（搜索/歌单/设置）：第一次切回首页（不提示、不退出），回首页后再按两次；
 * - 栈内二级页（播放页/队列/歌单详情/收藏/歌词）：不拦截，交给 native-stack 出栈。
 */
export function useAndroidBackGuard(): void {
  useEffect(() => {
    let lastRoute = currentRouteName();

    syncNativeRoot(isRootRoute(lastRoute));

    const stateSub = navigationRef.addListener('state', () => {
      const name = currentRouteName();
      syncNativeRoot(isRootRoute(name));
      if (name !== lastRoute) {
        lastRoute = name;
        resetArm();
      }
    });

    const appStateSub = AppState.addEventListener('change', state => {
      if (state !== 'active') {
        resetArm();
      }
    });

    const backSub = BackHandler.addEventListener('hardwareBackPress', () => {
      const routeName = currentRouteName();

      // 根栈上压着二级页（文件夹管理/播放页/队列/歌单详情…）：不拦截，交给 native-stack 出栈。
      if (stackDepth() > 1) {
        resetArm();
        return false;
      }

      // 其它 Tab（搜索/歌单/设置）：先切回首页，不退出
      if (routeName && SECONDARY_TAB_ROUTES.has(routeName)) {
        resetArm();
        const navigate = navigationRef.navigate as unknown as (
          name: string,
          params?: object,
        ) => void;
        navigate('Tabs', {screen: 'Home'});
        return true;
      }

      // 首页（含导航未就绪、Tabs 锚点等所有兜底情形）：两次返回才退出
      if (!routeName || HOME_ROUTES.has(routeName)) {
        const now = Date.now();
        if (armedAt > 0 && now - armedAt <= EXIT_WINDOW_MS) {
          resetArm();
          BackHandler.exitApp();
          return true;
        }
        armedAt = now;
        ToastAndroid.show(EXIT_MESSAGE, ToastAndroid.SHORT);
        return true;
      }

      // 栈内二级页（播放页/队列/歌单详情/收藏/歌词）：交给 native-stack 出栈
      resetArm();
      return false;
    });

    return () => {
      stateSub();
      appStateSub.remove();
      backSub.remove();
    };
  }, []);
}
