import {useEffect} from 'react';
import {BackHandler, DeviceEventEmitter, ToastAndroid} from 'react-native';

import {navigationRef} from '../navigation/navigationRef';
import {setNativeBackRoot} from '../services/scanner';
import {decideBack, HOME_ROUTES} from './backDecision';

const EXIT_MESSAGE = '再按一次退出 YWZPlayer';

/** 根栈深度：> 1 说明压着二级页（文件夹管理/播放页/队列…），返回应交给 native-stack 出栈。 */
function stackDepth(): number {
  if (!navigationRef.isReady()) {
    return 0;
  }
  const state = navigationRef.getRootState();
  const routes = (state as {routes?: unknown[]} | undefined)?.routes;
  return Array.isArray(routes) ? routes.length : 0;
}

function currentRouteName(): string | undefined {
  if (!navigationRef.isReady()) {
    return undefined;
  }
  let route = navigationRef.getCurrentRoute();
  // react-navigation 的 route 可能是嵌套结构，取最里层的叶子路由名
  while (route && 'state' in route && route.state) {
    const state = route.state as {
      index?: number;
      routes?: {name: string; state?: unknown}[];
    };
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
 * 兜底状态：正常情况下首页级的两次退出由原生 MainActivity 直接消费
 * （见 android/app/src/main/java/com/ywzplayer/MainActivity.java），
 * JS 收到的返回事件只可能出现在非首页级页面。
 * 但为了「原生同步失败 / 事件仍然送进 JS」的极端情况，这里保留一份
 * 提示-退出的 fallback 状态，两次按下的时间窗与原生一致（2 秒）。
 */
let armedAt = 0;

function resetArm(): void {
  armedAt = 0;
}

/** 把「是否停留在首页级」同步给原生，原生只在首页级消费返回键 */
function syncNativeRoot(): void {
  const route = currentRouteName();
  const isRoot =
    !route || (HOME_ROUTES.has(route) && stackDepth() <= 1);
  setNativeBackRoot(isRoot);
}

/**
 * 全局 Android 返回键处理。
 *
 * 职责划分（单一真源，按键不会被两侧同时处理）：
 * - 原生 MainActivity.onBackPressed：首页级 2 秒内连按两次退出（Toast 提示），
 *   其余情况回调 super，把事件交给 JS；
 * - 本文件（JS）：非首页级页面的出栈 / 切回首页。二级页交给 native-stack
 *   （屏幕位移动画由它负责），搜索/歌单/设置切回首页。
 *
 * 历史根因（保留记录，避免回退）：
 * - 根因 1：Tab 导航器默认 backBehavior 会抢走返回键，已设 backBehavior="none"；
 * - 根因 2：预测式返回（Android 15+ / targetSdk 35+）不走 onBackPressed，
 *   manifest 已设 enableOnBackInvokedCallback="false"；
 * - 根因 3：此前「两侧各自维护 armed 状态」导致时灵时不灵；
 * - 根因 4（本轮回退）：把两次退出完全交给 JS 后，部分机型返回事件不进 JS，
 *   于是把「退出窗口」交回原生，JS 只做导航决策，并用 setAtRoot 同步首页级状态。
 */
export function useAndroidBackGuard(): void {
  useEffect(() => {
    syncNativeRoot();

    const stateSub = navigationRef.addListener('state', () => {
      resetArm();
      syncNativeRoot();
    });

    const backSub = BackHandler.addEventListener('hardwareBackPress', () => {
      const action = decideBack({
        routeName: currentRouteName(),
        stackDepth: stackDepth(),
        armedAt,
        now: Date.now(),
      });

      switch (action.type) {
        case 'warn':
          // 正常不会走到这里（首页级由原生消费），仅作兜底
          armedAt = action.armedAt;
          ToastAndroid.show(EXIT_MESSAGE, ToastAndroid.SHORT);
          return true;
        case 'exit':
          resetArm();
          // 先通知播放器落盘播放记录，再退出；等 400ms 给 AsyncStorage 写完。
          DeviceEventEmitter.emit('YWZAppExiting');
          setTimeout(() => BackHandler.exitApp(), 400);
          return true;
        case 'home': {
          resetArm();
          const navigate = navigationRef.navigate as unknown as (
            name: string,
            params?: object,
          ) => void;
          navigate('Tabs', {screen: 'Home'});
          return true;
        }
        case 'pop':
        default:
          resetArm();
          return false;
      }
    });

    return () => {
      stateSub();
      backSub.remove();
    };
  }, []);
}
