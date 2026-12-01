import {useCallback, useRef} from 'react';
import {BackHandler, ToastAndroid} from 'react-native';
import {useFocusEffect, useNavigation} from '@react-navigation/native';

/**
 * 首页（根页面）按系统返回键：等一会再按一次才退出应用，第一次只提示。
 *
 * 「不是立即退出」有两条约束要同时满足：
 * 1. targetSdk 36 的机子上 Android 15+ 默认开启预测式返回手势，
 *    系统会绕过 onBackPressed，导致这里的 JS 监听收不到事件、按一下就退出。
 *    已在 AndroidManifest 里显式 `android:enableOnBackInvokedCallback="false"`
 *    回到传统返回路径（见 react-native#58407）。
 * 2. 两次按下的间隔窗口给足 2.5 秒：手慢一点也算「再按一次」，
 *    超时后重新提示，且不会误退。
 */
const EXIT_WINDOW_MS = 2500;

export function useDoubleBackToExit(message = '再按一次退出 YWZPlayer') {
  const lastPressRef = useRef(0);

  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener(
        'hardwareBackPress',
        () => {
          const now = Date.now();
          if (now - lastPressRef.current < EXIT_WINDOW_MS) {
            lastPressRef.current = 0;
            BackHandler.exitApp();
            return true;
          }
          lastPressRef.current = now;
          ToastAndroid.show(message, ToastAndroid.SHORT);
          return true;
        },
      );
      return () => {
        subscription.remove();
        // 离开首页时作废计时：从别的页面退回来不会被算成「第二次」
        lastPressRef.current = 0;
      };
    }, [message]),
  );
}

/**
 * 非首页 Tab（搜索/歌单/设置）按返回键：先回到首页，而不是直接退出或产生重复页面。
 */
export function useBackToHomeTab() {
  const navigation = useNavigation();

  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener(
        'hardwareBackPress',
        () => {
          navigation.navigate('Home' as never);
          return true;
        },
      );
      return () => subscription.remove();
    }, [navigation]),
  );
}
