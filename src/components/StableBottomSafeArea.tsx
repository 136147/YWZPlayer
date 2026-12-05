import React, {useEffect, useMemo, useState} from 'react';
import {Dimensions} from 'react-native';
import {
  SafeAreaInsetsContext,
  useSafeAreaInsets,
  type EdgeInsets,
} from 'react-native-safe-area-context';

/**
 * 底部 inset 稳定器。
 *
 * MainActivity 是沉浸式的（隐藏系统导航栏，只允许侧滑临时浮出）。系统栏临时浮出的一瞬间，
 * safe-area 的 insets.bottom 会从 0 跳到导航栏高度 → 依赖它的 Tab 栏、歌词页底部、
 * 悬浮按钮整体上移一下；从任务列表切走再回来又跳一次。这就是用户反馈的「界面错位一下」。
 *
 * 做法：把 bottom 冻结成「窗口尺寸没变时的旧值」。临时浮出的系统栏是 overlay，不改变
 * Dimensions，所以不会触发重采样；横竖屏、分屏、键盘弹起这类真正改变窗口尺寸的场景
 * 才重新取一次系统值。top / left / right 原样透传，刘海屏不受影响。
 */
export function StableBottomSafeArea({children}: {children: React.ReactNode}) {
  const insets = useSafeAreaInsets();
  const [windowSize, setWindowSize] = useState(() => Dimensions.get('window'));
  const [bottom, setBottom] = useState(insets.bottom);

  useEffect(() => {
    const subscription = Dimensions.addEventListener('change', ({window}) => {
      setWindowSize(previous =>
        previous.width === window.width && previous.height === window.height
          ? previous
          : window,
      );
    });
    return () => subscription.remove();
  }, []);

  // 只在窗口尺寸真的变化时重新采样底部 inset（旋转/分屏/键盘）
  useEffect(() => {
    setBottom(insets.bottom);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [windowSize.width, windowSize.height]);

  const value: EdgeInsets = useMemo(() => ({...insets, bottom}), [insets, bottom]);

  return (
    <SafeAreaInsetsContext.Provider value={value}>
      {children}
    </SafeAreaInsetsContext.Provider>
  );
}
