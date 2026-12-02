import React from 'react';
import {Modal, Pressable, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {IconButton} from './Common';
import closeIcon from '../assets/icons/close.png';
import {useTheme} from '../theme/theme';

/**
 * 播放页底部抽屉容器（纯 JS Modal：仓库没有 reanimated / bottom-sheet，不引新原生依赖）。
 *
 * - 竖屏：从底部滑出，占屏幕高度约 72%；
 * - 横屏：从右侧滑出，宽约半屏、全高（避免横屏下抽屉把播放区挤没）；
 * - 点遮罩或返回键关闭；头部统一渲染标题 / 副标题 / 右侧操作 / 关闭按钮。
 * 收藏夹和播放队列是两个各自独立的抽屉（各自状态、各自关），不做 Tab 合并。
 */
export function PlayerDrawer({
  visible,
  title,
  subtitle,
  headerRight,
  onClose,
  children,
}: {
  visible: boolean;
  title: string;
  subtitle?: string;
  /** 头部右侧操作（搜索、播放全部、清空队列等） */
  headerRight?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const {colors, fs, isLandscape, width, height} = useTheme();
  const insets = useSafeAreaInsets();
  // 横屏用右滑 + 淡入，竖屏用底部滑入；横屏高度太小，滑出全高抽屉再动画会显得跳
  const landscapeWidth = Math.min(430, Math.round(width * 0.5));

  return (
    <Modal
      visible={visible}
      transparent
      animationType={isLandscape ? 'fade' : 'slide'}
      statusBarTranslucent
      onRequestClose={onClose}>
      <View
        style={[
          styles.root,
          {flexDirection: isLandscape ? 'row' : 'column'},
        ]}>
        <Pressable
          style={styles.backdrop}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="关闭抽屉"
        />
        <View
          style={[
            styles.sheet,
            {backgroundColor: colors.surface},
            isLandscape
              ? {
                  width: landscapeWidth,
                  height: '100%',
                  borderTopLeftRadius: 18,
                  borderBottomLeftRadius: 18,
                }
              : {
                  height: Math.round(height * 0.72),
                  borderTopLeftRadius: 18,
                  borderTopRightRadius: 18,
                },
          ]}>
          <View style={[styles.handle, {backgroundColor: colors.border}]} />
          <View style={styles.header}>
            <View style={{flex: 1}}>
              <Text
                style={{color: colors.text, fontSize: fs(17), fontWeight: '800'}}>
                {title}
              </Text>
              {subtitle ? (
                <Text
                  style={{color: colors.textDim, fontSize: fs(11), marginTop: 2}}>
                  {subtitle}
                </Text>
              ) : null}
            </View>
            {headerRight}
            <IconButton
              icon={closeIcon}
              onPress={onClose}
              size={36}
              accessibilityLabel="关闭"
            />
          </View>
          <View style={{flex: 1, overflow: 'hidden'}}>{children}</View>
          <View style={{height: Math.max(insets.bottom, 6)}} />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },
  backdrop: {
    flex: 1,
  },
  sheet: {
    overflow: 'hidden',
    elevation: 12,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 16,
    shadowOffset: {width: 0, height: -4},
  },
  handle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    marginTop: 8,
    marginBottom: 4,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingTop: 2,
    paddingBottom: 8,
    gap: 4,
  },
});
