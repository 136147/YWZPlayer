import React, {useCallback, useRef} from 'react';
import {
  PanResponder,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';

import {isLightTheme, useTheme} from '../theme/theme';
import {formatDuration} from '../utils/format';

interface SeekBarProps {
  positionMs: number;
  durationMs: number;
  onSeek: (ms: number) => void;
  dark?: boolean;
  showTime?: boolean;
}

export function SeekBar({
  positionMs,
  durationMs,
  onSeek,
  dark,
  showTime = true,
}: SeekBarProps) {
  const {colors, fs, theme} = useTheme();
  // 浅色主题（暖白）下不要用半透明白字/白轨道，改用主题色保证对比度
  const onDark = !!dark && !isLightTheme(theme);
  const widthRef = useRef(1);
  const [dragMs, setDragMs] = React.useState<number | null>(null);
  const dragRef = useRef<number | null>(null);

  const setDrag = useCallback((value: number | null) => {
    dragRef.current = value;
    setDragMs(value);
  }, []);

  // PanResponder 只创建一次，必须用 ref 读取最新的时长/回调，否则闭包里永远是首次渲染的值
  const durationRef = useRef(durationMs);
  durationRef.current = durationMs;
  const onSeekRef = useRef(onSeek);
  onSeekRef.current = onSeek;

  const updateFromX = useCallback(
    (x: number) => {
      const total = durationRef.current;
      if (total <= 0) {
        return;
      }
      const ratio = Math.min(1, Math.max(0, x / widthRef.current));
      setDrag(Math.round(ratio * total));
    },
    [setDrag],
  );

  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: event => {
        updateFromX(event.nativeEvent.locationX);
      },
      onPanResponderMove: event => {
        updateFromX(event.nativeEvent.locationX);
      },
      onPanResponderRelease: () => {
        const target = dragRef.current;
        if (target != null) {
          onSeekRef.current(target);
        }
        setDrag(null);
      },
      onPanResponderTerminate: () => setDrag(null),
    }),
  ).current;

  const effectivePosition = dragMs ?? positionMs;
  const ratio =
    durationMs > 0 ? Math.min(1, Math.max(0, effectivePosition / durationMs)) : 0;

  const timeColor = onDark ? 'rgba(255,255,255,0.82)' : colors.textDim;

  return (
    <View style={styles.container}>
      <View
        style={styles.hitArea}
        onLayout={(event: LayoutChangeEvent) => {
          widthRef.current = Math.max(1, event.nativeEvent.layout.width);
        }}
        {...responder.panHandlers}>
        <View
          style={[
            styles.track,
            {backgroundColor: onDark ? 'rgba(255,255,255,0.26)' : colors.border},
          ]}>
          <View
            style={[
              styles.fill,
              {width: `${ratio * 100}%`, backgroundColor: colors.accent},
            ]}
          />
        </View>
        <View
          style={[
            styles.thumb,
            {left: `${ratio * 100}%`, backgroundColor: colors.accent},
            onDark && styles.thumbDark,
          ]}
        />
      </View>
      {showTime ? (
        <View style={styles.timeRow}>
          <Text style={{fontSize: fs(12), color: timeColor}}>
            {formatDuration(effectivePosition)}
          </Text>
          <Text style={{fontSize: fs(12), color: timeColor}}>
            {formatDuration(durationMs)}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const THUMB = 14;

const styles = StyleSheet.create({
  container: {
    width: '100%',
    alignSelf: 'stretch',
  },
  hitArea: {
    height: 30,
    justifyContent: 'center',
  },
  track: {
    height: 4,
    borderRadius: 2,
    overflow: 'hidden',
  },
  fill: {
    height: 4,
    borderRadius: 2,
  },
  thumb: {
    position: 'absolute',
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    marginLeft: -THUMB / 2,
  },
  thumbDark: {
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.65)',
  },
  timeRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 2,
  },
});
