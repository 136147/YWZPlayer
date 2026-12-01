import React, {createContext, useContext, useMemo} from 'react';
import {
  Dimensions,
  PixelRatio,
  useWindowDimensions,
} from 'react-native';

import type {ThemeName} from '../types';

/**
 * 主题与自适应。
 *
 * 缩放 rules（用户要求：分辨率越大字体越大；图标随字体一起缩放）：
 * 旧实现 scale = min(w,h) / 720 * … 在 1080p@420dpi 上只有 0.7，字体被缩得很小。
 * 新实现同时考虑「逻辑 dp 尺寸」与「物理像素密度」：
 * - dpFactor   : dp 宽度越大（平板/折叠屏）字号越大；
 * - densityFactor: 同样布局尺寸但像素密度更高（2K 屏），字号更大；
 * - fontFactor : 尊重系统字体缩放（无障碍）。
 * 1080x1920@420dpi ≈ 1.0；1440p 主流旗舰 ≈ 1.25~1.35；平板 ≈ 1.6+。
 */
export function computeScale(width: number, height: number): number {
  const density = PixelRatio.get() || 2.75;
  const fontScale = PixelRatio.getFontScale ? PixelRatio.getFontScale() : 1;
  const shortSideDp = Math.min(width, height) / density;
  const dpFactor = clamp(shortSideDp / 392, 0.9, 1.9);
  const densityFactor = clamp(density / 2.75, 0.9, 1.5);
  const fontFactor = clamp(fontScale, 0.9, 1.4);
  return round2(clamp(dpFactor * densityFactor * fontFactor, 0.9, 2.2));
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) {
    return 1;
  }
  return Math.min(max, Math.max(min, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export interface Palette {
  background: string;
  surface: string;
  surfaceAlt: string;
  surfaceHigh: string;
  border: string;
  text: string;
  textDim: string;
  textFaint: string;
  accent: string;
  accentSoft: string;
  accentDim: string;
  danger: string;
  success: string;
  /** 金色/强调色上的文字与图标颜色 */
  onAccent: string;
}

/** 默认主题：石墨灰，刻意避开纯黑，长时间看更舒服 */
export const THEMES: Record<ThemeName, Palette> = {
  graphite: {
    background: '#15171C',
    surface: '#1D2027',
    surfaceAlt: '#262A33',
    surfaceHigh: '#2E333E',
    border: '#353B47',
    text: '#F3F4F6',
    textDim: '#A7AEBB',
    textFaint: '#6D7482',
    accent: '#FFB300',
    accentSoft: '#3A2E12',
    accentDim: 'rgba(255,179,0,0.18)',
    danger: '#FF5F5A',
    success: '#51B36B',
    onAccent: '#191203',
  },
  ink: {
    background: '#000000',
    surface: '#0E0F11',
    surfaceAlt: '#17191D',
    surfaceHigh: '#22252B',
    border: '#2A2E35',
    text: '#F4F4F5',
    textDim: '#9BA0A8',
    textFaint: '#63676E',
    accent: '#FFC233',
    accentSoft: '#33280E',
    accentDim: 'rgba(255,194,51,0.18)',
    danger: '#FF5F5A',
    success: '#51B36B',
    onAccent: '#191203',
  },
  aurora: {
    background: '#0B1420',
    surface: '#101D2C',
    surfaceAlt: '#16283A',
    surfaceHigh: '#1C3348',
    border: '#22425C',
    text: '#EAF2F8',
    textDim: '#93A8BB',
    textFaint: '#5F7488',
    accent: '#4FC3F7',
    accentSoft: '#123246',
    accentDim: 'rgba(79,195,247,0.18)',
    danger: '#FF6B6B',
    success: '#4CC38A',
    onAccent: '#061319',
  },
  paper: {
    background: '#F4F1EA',
    surface: '#FFFFFF',
    surfaceAlt: '#ECE7DD',
    surfaceHigh: '#E1DBCE',
    border: '#D9D2C4',
    text: '#211F1B',
    textDim: '#6A655C',
    textFaint: '#968F83',
    accent: '#C98A00',
    accentSoft: '#F3E3BF',
    accentDim: 'rgba(201,138,0,0.18)',
    danger: '#C9403A',
    success: '#2E8B57',
    onAccent: '#1E1A0C',
  },
};

export const THEME_NAMES: ThemeName[] = ['graphite', 'ink', 'aurora', 'paper'];

export const THEME_META: Array<{
  id: ThemeName;
  label: string;
  description: string;
}> = [
  {id: 'graphite', label: '石墨灰', description: '默认 · 深灰背景，久看不累'},
  {id: 'ink', label: '曜石黑', description: '纯黑 · OLED 省电'},
  {id: 'aurora', label: '午夜蓝', description: '深蓝 · 清爽'},
  {id: 'paper', label: '暖白', description: '浅色 · 白天使用'},
];

export function isLightTheme(theme: ThemeName): boolean {
  return (THEMES[theme] ?? THEMES.graphite).background === THEMES.paper.background;
}

export interface ThemeValue {
  theme: ThemeName;
  colors: Palette;
  width: number;
  height: number;
  isLandscape: boolean;
  isTablet: boolean;
  /** 字体/图标字号缩放比（≥1 表示按屏幕放大） */
  scale: number;
  /** 字号缩放：fs(14) */
  fs: (size: number) => number;
  /** 尺寸缩放：ss(44)，用于图标按钮等尺寸 */
  ss: (size: number) => number;
}

const ThemeContext = createContext<ThemeValue | null>(null);

export function ThemeProvider({
  theme = 'graphite',
  children,
}: {
  theme?: ThemeName;
  children: React.ReactNode;
}) {
  const {width, height} = useWindowDimensions();
  const value = useMemo(
    () => buildThemeValue(theme, width, height),
    [theme, width, height],
  );
  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}

function buildThemeValue(
  theme: ThemeName,
  width: number,
  height: number,
): ThemeValue {
  const safeTheme = THEMES[theme] ? theme : 'graphite';
  const colors = THEMES[safeTheme];
  const scale = computeScale(width, height);
  const density = PixelRatio.get() || 3;
  return {
    theme: safeTheme,
    colors,
    width,
    height,
    isLandscape: width > height,
    isTablet: Math.min(width, height) / density >= 600,
    scale,
    fs: (size: number) => Math.max(1, Math.round(size * scale)),
    ss: (size: number) => Math.max(1, Math.round(size * scale)),
  };
}

const FALLBACK = buildThemeValue(
  'graphite',
  Dimensions.get('window').width,
  Dimensions.get('window').height,
);

/** 在 ThemeProvider 之外调用时回退到默认主题（例如单测渲染） */
export function useTheme(): ThemeValue {
  const context = useContext(ThemeContext);
  return context ?? FALLBACK;
}
