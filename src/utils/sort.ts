import type {SortMode} from '../types';

/** 曲库排序选项（设置页下拉 / 首页排序菜单共用） */
export const SORT_OPTIONS: ReadonlyArray<{
  value: SortMode;
  label: string;
  menuLabel: string;
}> = [
  {value: 'title', label: '标题', menuLabel: '按标题'},
  {value: 'artist', label: '艺术家', menuLabel: '按艺术家分组'},
  {value: 'album', label: '专辑', menuLabel: '按专辑分组'},
  {value: 'added', label: '添加时间', menuLabel: '按添加时间'},
];

/** 设置页里显示的短名称 */
export function sortLabel(sort: SortMode): string {
  return SORT_OPTIONS.find(option => option.value === sort)?.label ?? '标题';
}

/** 首页「全部歌曲」右侧按钮与排序菜单里的文案 */
export function sortMenuLabel(sort: SortMode): string {
  return SORT_OPTIONS.find(option => option.value === sort)?.menuLabel ?? '按标题';
}
