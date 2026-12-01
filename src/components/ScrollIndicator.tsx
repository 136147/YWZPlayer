import React, {useCallback, useState} from 'react';
import {
  NativeScrollEvent,
  NativeSyntheticEvent,
  StyleSheet,
  View,
} from 'react-native';

interface ScrollMetrics {
  contentHeight: number;
  viewportHeight: number;
  offset: number;
}

/**
 * 主题感知的列表滚动条：
 * Android 原生滚动条颜色跟随系统并且默认淡出，在暖白主题下几乎看不见，
 * 因此关闭原生指示器，改用 onScroll 计算出的自绘细条，颜色取主题 textDim，任何主题都清晰可辨。
 */
export function useScrollIndicator(color: string) {
  const [metrics, setMetrics] = useState<ScrollMetrics>({
    contentHeight: 0,
    viewportHeight: 0,
    offset: 0,
  });

  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const {contentOffset, contentSize, layoutMeasurement} = event.nativeEvent;
      setMetrics({
        contentHeight: contentSize.height,
        viewportHeight: layoutMeasurement.height,
        offset: contentOffset.y,
      });
    },
    [],
  );

  const scrollable = metrics.contentHeight - metrics.viewportHeight;
  const showBar = scrollable > 8 && metrics.viewportHeight > 0;
  const barHeight = showBar
    ? Math.max(22, (metrics.viewportHeight / metrics.contentHeight) * metrics.viewportHeight)
    : 0;
  const barTop = showBar
    ? Math.min(1, Math.max(0, metrics.offset / scrollable)) *
      (metrics.viewportHeight - barHeight)
    : 0;

  const indicator = showBar ? (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <View
        style={{
          position: 'absolute',
          right: 2,
          width: 3,
          borderRadius: 2,
          backgroundColor: color,
          opacity: 0.65,
          top: barTop,
          height: barHeight,
        }}
      />
    </View>
  ) : null;

  return {onScroll, indicator};
}
