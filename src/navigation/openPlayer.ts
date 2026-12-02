import {StackActions, type NavigationAction} from '@react-navigation/native';

/**
 * 打开播放页时优先复用栈里已有的 Player，而不是再 push 一个。
 * 背景：React Navigation 7 的 navigate 只在目标是当前栈顶时才复用（StackRouter 里
 * 非栈顶同名路由会 push 新实例），旧实现反复「列表页 → 播放页」会把栈堆成
 * [Tabs, Player, Favorites, Player, ...]，旧 Player 实例不销毁、每层都挂着进度订阅。
 * popTo 在目标不存在时等价于替换当前路由，不会抛错。
 *
 * 入参用结构化类型而不是 NavigationProp：各页面拿到的
 * NativeStackNavigationProp<RootStackParamList, 'X'> 带 route 名泛型，
 * 和 NavigationProp<RootStackParamList> 的私有字段不兼容（TS2345）。
 */
type PlayerNavigator = {
  getState: () => {routes: ReadonlyArray<{name: string}>} | undefined;
  navigate: (screen: 'Player') => void;
  dispatch: (action: NavigationAction) => void;
};

export function openPlayer(navigation: PlayerNavigator) {
  const routes = navigation.getState()?.routes ?? [];
  if (routes.some(route => route.name === 'Player')) {
    navigation.dispatch(StackActions.popTo('Player'));
    return;
  }
  navigation.navigate('Player');
}
