import {createNavigationContainerRef} from '@react-navigation/native';

import type {RootStackParamList} from './types';

/**
 * 全局导航引用。
 *
 * 全局返回键守卫、启动续播跳转这类「不在任何屏幕内部」的逻辑，
 * 拿不到 useNavigation() 的屏幕上下文，只能通过这个 ref 读写当前路由。
 */
export const navigationRef = createNavigationContainerRef<RootStackParamList>();
