import React from 'react';
import {ActivityIndicator, StyleSheet, Text, View} from 'react-native';

/**
 * 启动加载页。
 *
 * 背景色刻意和 Android 原生启动窗口（android/app/src/main/res/values/styles.xml
 * 里的 windowBackground #0F0F0F）保持一致：原生窗口 → JS 加载页 → 主界面的
 * 两次衔接都不会出现色块跳变。
 *
 * 加载页只用固定的中性深色 + 金色点缀，不依赖用户主题——因为此刻主题配置
 * 还没从本地存储读出来，等读出来（hydrate）之后才挂载真正的界面，避免
 * 「先按默认主题画一遍主页、再闪一下换成用户主题」。
 */
export const SPLASH_BACKGROUND = '#0F0F0F';
const SPLASH_ACCENT = '#FFB300';
const SPLASH_TEXT = '#F3F4F6';
const SPLASH_DIM = '#A7AEBB';

export function BootSplash() {
  return (
    <View style={styles.root}>
      <View style={styles.logo}>
        <Text style={styles.logoGlyph}>♪</Text>
      </View>
      <Text style={styles.title}>YWZPlayer</Text>
      <Text style={styles.subtitle}>正在加载配置…</Text>
      <ActivityIndicator
        style={styles.spinner}
        size="small"
        color={SPLASH_ACCENT}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: SPLASH_BACKGROUND,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logo: {
    width: 64,
    height: 64,
    borderRadius: 20,
    borderWidth: 2,
    borderColor: 'rgba(255,179,0,0.5)',
    backgroundColor: 'rgba(255,179,0,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoGlyph: {
    fontSize: 32,
    lineHeight: 38,
    color: SPLASH_ACCENT,
  },
  title: {
    marginTop: 16,
    fontSize: 20,
    fontWeight: '700',
    letterSpacing: 1,
    color: SPLASH_TEXT,
  },
  subtitle: {
    marginTop: 8,
    fontSize: 13,
    color: SPLASH_DIM,
  },
  spinner: {
    marginTop: 24,
  },
});
