import {useCallback, useRef} from 'react';
import {BackHandler, ToastAndroid} from 'react-native';
import {useFocusEffect, useNavigation} from '@react-navigation/native';

/**
 * 首页（根页面）按系统返回键：2 秒内再按一次才退出应用，否则提示。
 * 参考 React Native BackHandler 文档与 React Navigation 自定义返回键指南。
 */
export function useDoubleBackToExit(message = '再按一次退出 YWZPlayer') {
  const lastPressRef = useRef(0);

  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener(
        'hardwareBackPress',
        () => {
          const now = Date.now();
          if (now - lastPressRef.current < 2000) {
            BackHandler.exitApp();
            return true;
          }
          lastPressRef.current = now;
          ToastAndroid.show(message, ToastAndroid.SHORT);
          return true;
        },
      );
      return () => subscription.remove();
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
