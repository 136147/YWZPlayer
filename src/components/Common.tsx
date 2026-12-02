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
  type ImageSourcePropType,
  type ImageStyle,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

import {useTheme} from '../theme/theme';
import arrowForwardIcon from '../assets/icons/arrow_forward.png';
import musicNoteIcon from '../assets/icons/music_note.png';
import repeatOneIcon from '../assets/icons/repeat_one.png';
import repeatIcon from '../assets/icons/repeat.png';
import shuffleIcon from '../assets/icons/shuffle.png';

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
  style,
}: {
  title: string;
  actionLabel?: string;
  onAction?: () => void;
  /** 覆盖默认间距（例如首页需要更紧凑的标题行） */
  style?: StyleProp<ViewStyle>;
}) {
  const {colors, fs} = useTheme();
  return (
    <View style={[styles.sectionHeader, style]}>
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
  icon,
  iconSize = 24,
  onPress,
  size = 44,
  color,
  active,
  hitSlop = 6,
  disabled,
  accessibilityLabel,
}: {
  label?: string;
  /** 统一图标（Material 归一化 PNG）；给了 icon 就不再渲染 label 字形 */
  icon?: ImageSourcePropType;
  iconSize?: number;
  onPress: () => void;
  size?: number;
  color?: string;
  active?: boolean;
  hitSlop?: number;
  disabled?: boolean;
  /** 读屏软件念出的名称；不传时退回 label（纯字形按钮） */
  accessibilityLabel?: string;
}) {
  const {colors, fs, ss} = useTheme();
  const dim = ss(size);
  const tint = color ?? (active ? colors.accent : colors.text);
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={hitSlop}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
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
      {icon ? (
        <IconImage source={icon} size={iconSize} color={tint} />
      ) : (
        <Text
          style={{
            fontSize: fs(size * 0.4),
            color: tint,
            fontWeight: '600',
          }}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}

/**
 * 播放页统一的矢量图标：白色 PNG + tintColor 上色。
 *
 * 图形取自 Material Design Icons 官方路径（Apache-2.0），由 scripts/gen-icons.mjs
 * 预先生成成白色 PNG，运行时用 tintColor 跟随主题上色。
 * 之前模式图标是 View 手绘（圆角横线 + 三角箭头 + 文字「1」），在 26dp 下线条粗细不一、
 * 箭头偏胖、圈 1 的字体和整体不搭；底部操作栏则直接用了 ♡ / 词 / ⏱ 三个字体字形，
 * 字宽、字重、基线各不相同。现在整页图标同一家族、同一尺寸。
 */
export function IconImage({
  source,
  size = 24,
  color,
  style,
}: {
  source: ImageSourcePropType;
  size?: number;
  color: string;
  style?: StyleProp<ImageStyle>;
}) {
  const {ss} = useTheme();
  const dim = ss(size);
  return (
    <Image
      source={source}
      resizeMode="contain"
      style={[{width: dim, height: dim, tintColor: color}, style]}
    />
  );
}

export function RepeatIcon({
  one,
  size = 22,
  color,
}: {
  one?: boolean;
  size?: number;
  color: string;
}) {
  return (
    <IconImage source={one ? repeatOneIcon : repeatIcon} size={size} color={color} />
  );
}

export function ShuffleIcon({size = 22, color}: {size?: number; color: string}) {
  return <IconImage source={shuffleIcon} size={size} color={color} />;
}

/** 顺序播放：单向箭头。 */
export function OrderIcon({size = 22, color}: {size?: number; color: string}) {
  return <IconImage source={arrowForwardIcon} size={size} color={color} />;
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
      accessibilityRole="button"
      accessibilityLabel={playing ? '暂停' : '播放'}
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

export const Cover = React.memo(function Cover({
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

  // source 对象必须缓存：父组件每次重渲染都新建 {uri} 会让 Image 重新解码，
  // 播放页频繁刷新时封面会一闪一闪。
  const source = React.useMemo(() => (uri ? {uri} : null), [uri]);

  const showImage = Boolean(source) && !failed;
  if (showImage && source) {
    return (
      <Image
        source={source}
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
});

export function EmptyState({
  icon,
  title,
  description,
  actionLabel,
  onAction,
  loading,
}: {
  icon?: ImageSourcePropType;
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
        <IconImage
          source={icon ?? musicNoteIcon}
          size={56}
          color={colors.accent}
          style={{opacity: 0.32}}
        />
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
  marqueeBox: {
    width: '100%',
    overflow: 'hidden',
  },
  marqueeTrack: {
    flexDirection: 'row',
  },
  /** 不滚动时撑满整行，靠 textAlign 定位，避免 row + justifyContent 居中在部分机型上偏移。 */
  marqueeFill: {
    width: '100%',
  },
  /** 隐藏的测量行：绝对定位不吃布局，只用来量文本自然宽度。 */
  marqueeMeasure: {
    position: 'absolute',
    left: 0,
    top: 0,
    opacity: 0,
  },
  marqueeLeft: {
    textAlign: 'left',
  },
  marqueeCenter: {
    textAlign: 'center',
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
  align = 'center',
}: {
  text: string;
  style?: StyleProp<TextStyle>;
  active?: boolean;
  align?: 'center' | 'left';
}) {
  const [boxWidth, setBoxWidth] = useState(0);
  const [measure, setMeasure] = useState({text: '', width: 0});
  const shift = useRef(new Animated.Value(0)).current;
  const textWidth = measure.text === text ? measure.width : 0;
  const overflow = boxWidth > 0 && textWidth > boxWidth + 2;
  const gap = 48;
  const alignStyle = align === 'left' ? styles.marqueeLeft : styles.marqueeCenter;

  const reportWidth = (width: number) => {
    setMeasure(prev => {
      const base = prev.text === text ? prev.width : 0;
      return base >= width ? prev : {text, width};
    });
  };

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
      style={styles.marqueeBox}>
      {/*
        隐藏测量行：量文本自然宽度，决定要不要滚动。
        onLayout 和 onTextLayout 取较大值 —— 被父容器约束的 Text 在部分机型上
        onLayout 会被截到容器宽度，那样就永远判不出溢出。
      */}
      <Text
        numberOfLines={1}
        accessible={false}
        onLayout={event => reportWidth(event.nativeEvent.layout.width)}
        onTextLayout={event => {
          const line = event.nativeEvent.lines[0];
          if (line) {
            reportWidth(line.width);
          }
        }}
        style={[style, alignStyle, styles.marqueeMeasure]}>
        {text}
      </Text>
      {overflow ? (
        <Animated.View style={[styles.marqueeTrack, {transform: [{translateX: shift}]}]}>
          <Text numberOfLines={1} style={[style, styles.marqueeLeft]}>
            {text}
          </Text>
          <View style={{width: gap}} />
          <Text numberOfLines={1} style={[style, styles.marqueeLeft]}>
            {text}
          </Text>
        </Animated.View>
      ) : (
        <Text numberOfLines={1} style={[style, alignStyle, styles.marqueeFill]}>
          {text}
        </Text>
      )}
    </View>
  );
}
