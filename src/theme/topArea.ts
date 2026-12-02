import {useSyncExternalStore} from 'react';

/**
 * 首页顶部区域（品牌区 + 操作按钮行 + 排序标题行）的实测高度。
 *
 * 首页与「搜索」都是 Tab 页、共用同一个安全区/容器，但两边顶部内容不一样：
 * 首页多了按钮行和「全部歌曲」排序行，搜索页只有标题 + 输入框 + 结果数，
 * 结果列表就会比首页列表高一截。这里由首页 header 的 onLayout 上报真实高度，
 * 搜索页用同样的 minHeight 撑住顶部区域，两页列表起点就对齐了（横竖屏、
 * 系统字体缩放都会自动跟随，不用手算像素）。
 */
let topAreaHeight = 0;
const listeners = new Set<() => void>();

export function reportTopAreaHeight(height: number): void {
  if (!(height > 0) || Math.abs(height - topAreaHeight) < 0.5) {
    return;
  }
  topAreaHeight = height;
  listeners.forEach(listener => listener());
}

export function getTopAreaHeight(): number {
  return topAreaHeight;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useTopAreaHeight(): number {
  return useSyncExternalStore(subscribe, getTopAreaHeight);
}
