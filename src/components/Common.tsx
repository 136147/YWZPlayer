import React, {useEffect, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

import {useTheme} from '../theme/theme';

export function Screen({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const {colors} = useTheme();
  return (
    <View style={[styles.screen, {backgroundColor: colors.background}, style]}>
      {children}
    </View>
  );
}

export function SectionHeader({
  title,
  actionLabel,
  onAction,
}: {
  title: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  const {colors, fs} = useTheme();
  return (
    <View style={styles.sectionHeader}>
      <Text style={[styles.sectionTitle, {color: colors.text, fontSize: fs(15)}]}>
        {title}
      </Text>
      {actionLabel ? (
        <Pressable onPress={onAction} hitSlop={8}>
          <Text style={{color: colors.accent, fontSize: fs(12)}}>
            {actionLabel}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function PrimaryButton({
  label,
  onPress,
  disabled,
  loading,
  tone = 'accent',
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  tone?: 'accent' | 'ghost';
}) {
  const {colors, fs} = useTheme();
  const isDisabled = !!disabled;
  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      style={({pressed}) => [
        styles.primaryButton,
        {
          backgroundColor:
            tone === 'accent' ? colors.accent : colors.surfaceHigh,
          opacity: isDisabled ? 0.45 : pressed ? 0.8 : 1,
        },
      ]}>
      {loading ? (
        <ActivityIndicator color={tone === 'accent' ? colors.onAccent : colors.accent} />
      ) : (
        <Text
          style={{
            fontSize: fs(15),
            fontWeight: '700',
            color: tone === 'accent' ? colors.onAccent : colors.text,
          }}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}

export function IconButton({
  label,
  onPress,
  size = 44,
  color,
  active,
  hitSlop = 6,
  disabled,
}: {
  label: string;
  onPress: () => void;
  size?: number;
  color?: string;
  active?: boolean;
  hitSlop?: number;
  disabled?: boolean;
}) {
  const {colors, fs, ss} = useTheme();
  const dim = ss(size);
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={hitSlop}
      style={({pressed}) => [
        styles.iconButton,
        {
          width: dim,
          height: dim,
          borderRadius: dim / 2,
          backgroundColor: active ? colors.accentSoft : 'transparent',
          opacity: disabled ? 0.4 : pressed ? 0.6 : 1,
        },
      ]}>
      <Text
        style={{
          fontSize: fs(size * 0.4),
          color: color ?? (active ? colors.accent : colors.text),
          fontWeight: '600',
        }}>
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * 列表循环 / 单曲循环图标：两支反向箭头构成闭环，单曲循环在中间叠加圈「1」。
 * 全部用 View 手绘，避免引入图标库；颜色跟随主题。
 */
export function RepeatIcon({
  one,
  size = 22,
  color,
}: {
  one?: boolean;
  size?: number;
  color: string;
}) {
  const {ss} = useTheme();
  const dim = ss(size);
  const stroke = Math.max(1.4, dim * 0.075);
  const head = dim * 0.17;
  const inset = dim * 0.16;
  const lineWidth = dim * 0.68;
  const topY = dim * 0.24;
  const bottomY = dim * 0.24;
  const circle = dim * 0.44;
  return (
    <View style={{width: dim, height: dim}}>
      {/* 上横线 + 右箭头 */}
      <View
        style={{
          position: 'absolute',
          left: inset,
          top: topY,
          width: lineWidth,
          height: stroke,
          borderRadius: stroke / 2,
          backgroundColor: color,
        }}
      />
      <View
        style={{
          position: 'absolute',
          left: inset + lineWidth - head * 0.85,
          top: topY + stroke / 2 - head / 2,
          width: 0,
          height: 0,
          borderTopWidth: head / 2,
          borderBottomWidth: head / 2,
          borderLeftWidth: head,
          borderTopColor: 'transparent',
          borderBottomColor: 'transparent',
          borderLeftColor: color,
        }}
      />
      {/* 下横线 + 左箭头 */}
      <View
        style={{
          position: 'absolute',
          left: inset,
          bottom: bottomY,
          width: lineWidth,
          height: stroke,
          borderRadius: stroke / 2,
          backgroundColor: color,
        }}
      />
      <View
        style={{
          position: 'absolute',
          left: inset - head * 0.15,
          bottom: bottomY + stroke / 2 - head / 2,
          width: 0,
          height: 0,
          borderTopWidth: head / 2,
          borderBottomWidth: head / 2,
          borderRightWidth: head,
          borderTopColor: 'transparent',
          borderBottomColor: 'transparent',
          borderRightColor: color,
        }}
      />
      {one ? (
        <View
          style={{
            position: 'absolute',
            left: (dim - circle) / 2,
            top: (dim - circle) / 2,
            width: circle,
            height: circle,
            borderRadius: circle / 2,
            borderWidth: Math.max(1.1, stroke),
            borderColor: color,
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          <Text
            style={{
              color,
              fontSize: circle * 0.6,
              lineHeight: circle * 0.72,
              fontWeight: '800',
            }}>
            1
          </Text>
        </View>
      ) : null}
    </View>
  );
}

/**
 * 随机播放图标：两条交叉箭头（shuffle），与 RepeatIcon 同一套线条风格。
 */
export function ShuffleIcon({size = 22, color}: {size?: number; color: string}) {
  const {ss} = useTheme();
  const dim = ss(size);
  const stroke = Math.max(1.4, dim * 0.075);
  const head = dim * 0.15;
  const len = dim * 0.66;
  const angle = 22;
  return (
    <View style={{width: dim, height: dim}}>
      <View
        style={{
          position: 'absolute',
          left: (dim - len) / 2,
          top: (dim - stroke) / 2,
          width: len,
          height: stroke,
          borderRadius: stroke / 2,
          backgroundColor: color,
          transform: [{rotate: `${angle}deg`}],
        }}
      />
      <View
        style={{
          position: 'absolute',
          left: (dim - len) / 2,
          top: (dim - stroke) / 2,
          width: len,
          height: stroke,
          borderRadius: stroke / 2,
          backgroundColor: color,
          transform: [{rotate: `${-angle}deg`}],
        }}
      />
      <View
        style={{
          position: 'absolute',
          right: dim * 0.08,
          top: dim * 0.19 + stroke / 2 - head / 2,
          width: 0,
          height: 0,
          borderTopWidth: head / 2,
          borderBottomWidth: head / 2,
          borderLeftWidth: head,
          borderTopColor: 'transparent',
          borderBottomColor: 'transparent',
          borderLeftColor: color,
          transform: [{rotate: `${angle}deg`}],
        }}
      />
      <View
        style={{
          position: 'absolute',
          right: dim * 0.08,
          bottom: dim * 0.19 + stroke / 2 - head / 2,
          width: 0,
          height: 0,
          borderTopWidth: head / 2,
          borderBottomWidth: head / 2,
          borderLeftWidth: head,
          borderTopColor: 'transparent',
          borderBottomColor: 'transparent',
          borderLeftColor: color,
          transform: [{rotate: `${-angle}deg`}],
        }}
      />
    </View>
  );
}

export function PlayPauseButton({  playing,
  onPress,
  size = 64,
  accent = true,
}: {
  playing: boolean;
  onPress: () => void;
  size?: number;
  accent?: boolean;
}) {
  const {colors, ss} = useTheme();
  const dim = ss(size);
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      style={({pressed}) => [
        styles.playPause,
        {
          width: dim,
          height: dim,
          borderRadius: dim / 2,
          backgroundColor: accent ? colors.accent : colors.surfaceHigh,
          opacity: pressed ? 0.85 : 1,
        },
      ]}>
      {playing ? (
        <View style={styles.pauseRow}>
          <View
            style={[
              styles.pauseBar,
              {
                width: dim * 0.1,
                height: dim * 0.34,
                backgroundColor: colors.onAccent,
              },
            ]}
          />
          <View
            style={[
              styles.pauseBar,
              {
                width: dim * 0.1,
                height: dim * 0.34,
                backgroundColor: colors.onAccent,
                marginLeft: dim * 0.08,
              },
            ]}
          />
        </View>
      ) : (
        <View
          style={{
            marginLeft: dim * 0.06,
            width: 0,
            height: 0,
            borderTopWidth: dim * 0.19,
            borderBottomWidth: dim * 0.19,
            borderLeftWidth: dim * 0.3,
            borderTopColor: 'transparent',
            borderBottomColor: 'transparent',
            borderLeftColor: colors.onAccent,
          }}
        />
      )}
    </Pressable>
  );
}

export function Cover({
  uri,
  size,
  radius,
  compact,
}: {
  uri?: string | null;
  size: number;
  radius?: number;
  compact?: boolean;
}) {
  const {colors} = useTheme();
  const radiusValue = radius ?? size * 0.14;
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    setFailed(false);
  }, [uri]);

  const showImage = Boolean(uri) && !failed;
  if (showImage) {
    return (
      <Image
        source={{uri: uri as string}}
        onError={() => setFailed(true)}
        style={{width: size, height: size, borderRadius: radiusValue}}
        resizeMode="cover"
      />
    );
  }
  return (
    <View
      style={[
        styles.coverFallback,
        {
          width: size,
          height: size,
          borderRadius: radiusValue,
          backgroundColor: colors.surfaceAlt,
          borderColor: colors.border,
        },
      ]}>
      <Text style={{color: colors.accent, fontSize: compact ? size * 0.42 : size * 0.34}}>
        ♪
      </Text>
    </View>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  actionLabel,
  onAction,
  loading,
}: {
  icon?: string;
  title: string;
  description?: string;
  actionLabel?: string;
  onAction?: () => void;
  loading?: boolean;
}) {
  const {colors, fs} = useTheme();
  return (
    <View style={styles.emptyState}>
      {loading ? (
        <ActivityIndicator color={colors.accent} size="large" />
      ) : (
        <Text style={{fontSize: fs(40), color: colors.accentDim}}>
          {icon ?? '♪'}
        </Text>
      )}
      <Text
        style={{
          marginTop: 14,
          fontSize: fs(17),
          fontWeight: '700',
          color: colors.text,
          textAlign: 'center',
        }}>
        {title}
      </Text>
      {description ? (
        <Text
          style={{
            marginTop: 8,
            fontSize: fs(13),
            lineHeight: fs(20),
            color: colors.textDim,
            textAlign: 'center',
            maxWidth: 460,
          }}>
          {description}
        </Text>
      ) : null}
      {actionLabel && onAction ? (
        <View style={{marginTop: 20, minWidth: 180}}>
          <PrimaryButton label={actionLabel} onPress={onAction} />
        </View>
      ) : null}
    </View>
  );
}

export function Divider() {
  const {colors} = useTheme();
  return <View style={{height: StyleSheet.hairlineWidth, backgroundColor: colors.border}} />;
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 6,
  },
  sectionTitle: {
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  primaryButton: {
    minHeight: 46,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  iconButton: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  playPause: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  pauseRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  pauseBar: {
    borderRadius: 2,
  },
  coverFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
  },
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 28,
    paddingVertical: 40,
  },
  marqueeLeft: {
    textAlign: 'left',
  },
});

/**
 * 单行走马灯文本：文字超出容器宽度时不换行，改为循环横向滚动。
 * 内容放得下时保持原来的居中/左对齐，不产生动画。
 */
export function MarqueeText({
  text,
  style,
  active = true,
}: {
  text: string;
  style?: StyleProp<TextStyle>;
  active?: boolean;
}) {
  const [boxWidth, setBoxWidth] = useState(0);
  const [textWidth, setTextWidth] = useState(0);
  const shift = useRef(new Animated.Value(0)).current;
  const overflow = boxWidth > 0 && textWidth > boxWidth + 2;
  const gap = 48;

  useEffect(() => {
    if (!active || !overflow) {
      shift.stopAnimation();
      shift.setValue(0);
      return;
    }
    const distance = textWidth + gap;
    const duration = Math.max(2200, distance * 26);
    const animation = Animated.loop(
      Animated.timing(shift, {
        toValue: -distance,
        duration,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    animation.start();
    return () => {
      animation.stop();
      shift.setValue(0);
    };
  }, [active, overflow, shift, textWidth]);

  return (
    <View
      onLayout={event => setBoxWidth(event.nativeEvent.layout.width)}
      style={{width: '100%', overflow: 'hidden'}}>
      <Animated.View
        style={[
          {flexDirection: 'row'},
          overflow
            ? {transform: [{translateX: shift}]}
            : {width: '100%', justifyContent: 'center'},
        ]}>
        <Text
          numberOfLines={1}
          onLayout={event => setTextWidth(event.nativeEvent.layout.width)}
          style={[style, overflow ? styles.marqueeLeft : null]}>
          {text}
        </Text>
        {overflow ? (
          <>
            <View style={{width: gap}} />
            <Text numberOfLines={1} style={[style, styles.marqueeLeft]}>
              {text}
            </Text>
          </>
        ) : null}
      </Animated.View>
    </View>
  );
}
