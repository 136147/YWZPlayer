import React, {useCallback, useRef, useState} from 'react';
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

// 松手后保持目标位置的时间上限：等原生 seek 的进度回调追上，
// 否则会出现「松手 → 进度条回跳到旧位置 → 再跳到新位置」的闪动。
const HOLD_MAX_MS = 1200;
// 外部进度与目标位置差值小于该值就认为 seek 已完成，立即交还外部进度
const HOLD_TOLERANCE_MS = 500;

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

  const hitRef = useRef<View>(null);
  // 滑条命中区域相对屏幕的宽度/左边界。必须用 View 自身的布局来换算，
  // 不能用「按下点的 locationX」——手指落在滑块/已播进度上时 locationX 是
  // 相对那个子 View 的，算出的基准会整体偏右，表现为一按就跳、拖动时闪动。
  const widthRef = useRef(0);
  const leftRef = useRef(0);
  const dragRef = useRef<number | null>(null);
  const lastMoveAtRef = useRef(0);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [dragMs, setDragMs] = useState<number | null>(null);
  const [holdMs, setHoldMs] = useState<number | null>(null);

  // PanResponder 只创建一次，必须用 ref 读最新时长/回调，否则闭包里永远是首帧的值
  const durationRef = useRef(durationMs);
  durationRef.current = durationMs;
  const onSeekRef = useRef(onSeek);
  onSeekRef.current = onSeek;

  const setDrag = useCallback((value: number | null) => {
    dragRef.current = value;
    setDragMs(value);
  }, []);

  const clearHold = useCallback(() => {
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    setHoldMs(null);
  }, []);

  const measure = useCallback(() => {
    const node = hitRef.current;
    if (!node) {
      return;
    }
    node.measureInWindow((x, _y, width) => {
      if (width > 0) {
        widthRef.current = width;
        leftRef.current = x;
      }
    });
  }, []);

  const applyPageX = useCallback(
    (pageX: number) => {
      const total = durationRef.current;
      const width = widthRef.current;
      if (total <= 0 || width <= 0) {
        return;
      }
      const ratio = Math.min(1, Math.max(0, (pageX - leftRef.current) / width));
      setDrag(Math.round(ratio * total));
    },
    [setDrag],
  );

  const commitDrag = useCallback(() => {
    const target = dragRef.current;
    setDrag(null);
    if (target == null) {
      return;
    }
    onSeekRef.current(target);
    setHoldMs(target);
    if (holdTimerRef.current) {
      clearTimeout(holdTimerRef.current);
    }
    holdTimerRef.current = setTimeout(() => {
      holdTimerRef.current = null;
      setHoldMs(null);
    }, HOLD_MAX_MS);
  }, [setDrag]);

  // 外部进度已经追上目标：立刻交还，避免滑块停在目标位置不动
  React.useEffect(() => {
    if (holdMs != null && Math.abs(positionMs - holdMs) <= HOLD_TOLERANCE_MS) {
      if (holdTimerRef.current) {
        clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      setHoldMs(null);
    }
  }, [holdMs, positionMs]);

  React.useEffect(
    () => () => {
      if (holdTimerRef.current) {
        clearTimeout(holdTimerRef.current);
      }
    },
    [],
  );

  const responder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onStartShouldSetPanResponderCapture: () => true,
      onMoveShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponderCapture: () => true,
      // 拖动中拒绝父级（横屏的 ScrollView 等）抢手势：被抢会 terminate → 回弹 → 闪动
      onPanResponderTerminationRequest: () => false,
      onShouldBlockNativeResponder: () => true,
      onPanResponderGrant: event => {
        const {pageX, locationX} = event.nativeEvent;
        lastMoveAtRef.current = 0;
        clearHold();
        // 子 View 都是 pointerEvents="none"，这里的 locationX 是相对命中区域的，
        // 因此 pageX - locationX 就是滑条左边界；layout 还没量到宽度时先记下来。
        if (Number.isFinite(pageX) && Number.isFinite(locationX)) {
          leftRef.current = pageX - locationX;
        }
        if (widthRef.current <= 0) {
          measure();
        }
        if (Number.isFinite(pageX)) {
          applyPageX(pageX);
        }
      },
      onPanResponderMove: (event, gesture) => {
        // 按帧节流：move 事件一帧可能来好几次，每次都 setState 会让轨道/滑块反复重排
        const now = Date.now();
        if (now - lastMoveAtRef.current < 16) {
          return;
        }
        lastMoveAtRef.current = now;
        // 优先页面坐标：手指移出滑条后 locationX 会越界，gesture.moveX 在个别机型上会归零
        const pageX = event?.nativeEvent?.pageX ?? gesture.moveX;
        if (Number.isFinite(pageX) && pageX > 0) {
          applyPageX(pageX);
        }
      },
      onPanResponderRelease: commitDrag,
      onPanResponderTerminate: commitDrag,
    }),
  ).current;

  // 拖动中跟手；松手后短窗口内保持目标位置，等原生 seek 的进度追上再交还外部进度
  const effectivePosition = dragMs ?? holdMs ?? positionMs;
  const ratio =
    durationMs > 0 ? Math.min(1, Math.max(0, effectivePosition / durationMs)) : 0;

  const timeColor = onDark ? 'rgba(255,255,255,0.82)' : colors.textDim;

  return (
    <View style={styles.container}>
      <View
        ref={hitRef}
        style={styles.hitArea}
        onLayout={(event: LayoutChangeEvent) => {
          widthRef.current = Math.max(1, event.nativeEvent.layout.width);
          // 布局完成后再量一次屏幕左边界；横竖屏切换/滚动后也能校正
          measure();
        }}
        {...responder.panHandlers}>
        {/* pointerEvents="none"：让整条命中区域成为触摸目标，locationX 才是相对滑条的 */}
        <View
          pointerEvents="none"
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
          pointerEvents="none"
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
