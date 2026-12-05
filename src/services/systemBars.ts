import {NativeModules} from 'react-native';

/**
 * 底部系统导航栏外观同步。
 *
 * <p>窗口是 edge-to-edge，导航栏透明，底部让位完全交给 Tab 栏的 insets.bottom。
 * 透明之后导航栏图标的明暗必须由 App 自己按主题设置：浅色主题用深色图标，
 * 深色主题用浅色图标；Android 14 及以下还要把导航栏底色刷成 Tab 栏的 surface，
 * 否则系统会在透明导航栏后面垫一层灰色遮罩（用户反馈的"底部灰带"）。</p>
 */
interface SystemBarsNative {
  setNavigationBarAppearance?: (darkIcons: boolean, surfaceColor: string) => void;
}

/** 主题切换时调用；原生模块缺失（如 iOS / 测试环境）时静默跳过 */
export function syncNavigationBar(darkIcons: boolean, surfaceColor: string): void {
  const native = NativeModules as unknown as {SystemBars?: SystemBarsNative};
  const module = native.SystemBars;
  if (!module || typeof module.setNavigationBarAppearance !== 'function') {
    return;
  }
  module.setNavigationBarAppearance(darkIcons, surfaceColor);
}
