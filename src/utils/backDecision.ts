/**
 * 返回键决策（纯函数）。
 *
 * 以前「按返回该干什么」散落在 MainActivity（原生两次返回退出）和 backHandling.ts
 * 两处，两边状态各自为政，导致「时灵时不灵」。现在原生不再拦截返回键，
 * 这个文件是唯一真源：输入当前路由 + 栈深度 + 上次提示时间，输出唯一动作。
 */

export const EXIT_WINDOW_MS = 2000;

/** 直接展示首页的根路由名（含 Tabs 锚点、导航未就绪时的兜底）。 */
export const HOME_ROUTES: ReadonlySet<string> = new Set(['Home', 'Tabs', 'Library']);

/**
 * 非首页的 Tab 页：按返回先切回首页，不退出。
 * 注意：Folders（文件夹管理）是根栈二级页，不是 Tab —— 放进这里会导致
 * 「设置 → 文件夹管理 → 侧滑返回」被跳成首页（用户反馈过的历史缺陷）。
 */
export const SECONDARY_TAB_ROUTES: ReadonlySet<string> = new Set([
  'Search',
  'Playlists',
  'Settings',
]);

export interface BackContext {
  /** 当前叶子路由名；导航未就绪时为 undefined */
  routeName: string | undefined;
  /** 根栈深度；> 1 表示压着二级页（播放页/队列/文件夹管理…） */
  stackDepth: number;
  /** 上一次「再按一次」的时间戳，0 表示未 armed */
  armedAt: number;
  now: number;
}

export type BackAction =
  | {type: 'exit'}
  /** 首次提示「再按一次」：调用方应把 armedAt 更新为该时间戳 */
  | {type: 'warn'; armedAt: number}
  /** 次级 Tab：切回首页 */
  | {type: 'home'}
  /** 交给 native-stack 出栈（不消费事件） */
  | {type: 'pop'};

export function decideBack({
  routeName,
  stackDepth,
  armedAt,
  now,
}: BackContext): BackAction {
  // 根栈压着二级页：不拦截，交给 native-stack 出栈
  if (stackDepth > 1) {
    return {type: 'pop'};
  }
  // 其它 Tab（搜索/歌单/设置）：先切回首页，不退出
  if (routeName && SECONDARY_TAB_ROUTES.has(routeName)) {
    return {type: 'home'};
  }
  // 首页（含导航未就绪、Tabs 锚点等兜底情形）：两次返回才退出
  if (!routeName || HOME_ROUTES.has(routeName)) {
    if (armedAt > 0 && now - armedAt <= EXIT_WINDOW_MS) {
      return {type: 'exit'};
    }
    return {type: 'warn', armedAt: now};
  }
  // 栈内二级页（播放页/队列/歌单详情/收藏/歌词）：交给 native-stack 出栈
  return {type: 'pop'};
}
