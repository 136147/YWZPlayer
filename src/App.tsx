import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Animated, StatusBar, StyleSheet, View, type ImageSourcePropType} from 'react-native';
import {
  DarkTheme,
  NavigationContainer,
  type Theme,
} from '@react-navigation/native';
import {
  createNativeStackNavigator,
  type NativeStackNavigationOptions,
} from '@react-navigation/native-stack';
import {
  BottomTabBar,
  createBottomTabNavigator,
  type BottomTabBarProps,
} from '@react-navigation/bottom-tabs';
import {SafeAreaView} from 'react-native-safe-area-context';

import type {RootStackParamList, TabParamList} from './navigation/types';
import {LibraryProvider, useLibrary} from './state/LibraryContext';
import {PlayerProvider} from './state/PlayerContext';
import {ThemeProvider, isLightTheme, useTheme} from './theme/theme';
import {MiniPlayer} from './components/MiniPlayer';
import {IconImage} from './components/Common';
import homeIcon from './assets/icons/home.png';
import searchIcon from './assets/icons/search.png';
import libraryMusicIcon from './assets/icons/library_music.png';
import settingsIcon from './assets/icons/settings.png';
import {BootSplash, SPLASH_BACKGROUND} from './components/BootSplash';
import {BackExitGuard, LaunchJump} from './components/AppBehaviors';
import {DesktopLyricsSync} from './components/DesktopLyricsSync';
import {syncNavigationBar} from './services/systemBars';
import {navigationRef} from './navigation/navigationRef';
import {HomeScreen} from './screens/HomeScreen';
import {SearchScreen} from './screens/SearchScreen';
import {PlaylistsScreen} from './screens/PlaylistsScreen';
import {SettingsScreen} from './screens/SettingsScreen';
import {PlayerScreen} from './screens/PlayerScreen';
import {PlaylistDetailScreen} from './screens/PlaylistDetailScreen';
import {FavoritesScreen} from './screens/FavoritesScreen';
import {QueueScreen} from './screens/QueueScreen';
import {LyricsScreen} from './screens/LyricsScreen';
import {LyricsEditorScreen} from './screens/LyricsEditorScreen';
import {LocalLyricsScreen} from './screens/LocalLyricsScreen';
import {FoldersScreen} from './screens/FoldersScreen';

const RootStack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<TabParamList>();

// Tab 图标与播放页/列表统一使用归一化后的 Material PNG：同一墨迹面积、同一 24dp 盒子，
// 不再用 ♪ ⌕ ≡ ⚙ 这类字体字形（字宽、字重、基线各不相同，和下方文字对不齐）。
const TAB_ICONS: Record<keyof TabParamList, ImageSourcePropType> = {
  Home: homeIcon,
  Search: searchIcon,
  Playlists: libraryMusicIcon,
  Settings: settingsIcon,
};

const TAB_LABELS: Record<keyof TabParamList, string> = {
  Home: '首页',
  Search: '搜索',
  Playlists: '歌单',
  Settings: '设置',
};

function AppTabBar(props: BottomTabBarProps) {
  const {colors} = useTheme();
  // 全屏：底部不再给系统导航栏让位，Tab 栏直接贴屏幕物理底部；系统虚拟导航栏由
  // MainActivity 沉浸式隐藏，侧滑只临时浮出、不占布局高度（用户要求「直接全屏」）。
  return (
    <View style={{backgroundColor: colors.surface}}>
      <MiniPlayer />
      <BottomTabBar {...props} />
    </View>
  );
}

function Tabs() {
  const {colors, fs, ss, isLandscape} = useTheme();
  return (
    <Tab.Navigator
      // 关键：Tab 导航器默认 backBehavior="firstRoute" 会在「非首页 Tab」时把返回键
      // 变成"切回首页"并返回 true，抢在 App 级监听之前消费掉一次按键（RN 监听是
      // LIFO，导航容器后注册先执行）→ 用户在搜索/歌单/设置页按两次返回只看到一次
      // 切首页，表现为「两次返回退出有时生效有时不生效」。这里关掉它，返回键统一
      // 交给 utils/backHandling.ts 的 App 级状态机处理。
      backBehavior="none"
      detachInactiveScreens={false}
      tabBar={props => <AppTabBar {...props} />}
      screenOptions={({route}) => ({
        headerShown: false,
        // 全部 Tab 启动时就挂载并保持布局：这样「定位当前播放歌曲」可以在不可见时
        // 后台滚好，用户切过去时列表已经在正确位置，看不到滚动（用户反馈闪现滚动）。
        lazy: false,
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textFaint,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          borderTopWidth: StyleSheet.hairlineWidth,
          // 横屏高度压到 46：横屏纵向本来就只有 1080px 左右，58 的 Tab 栏 + 迷你播放器
          // 会把列表可见行数压到 1 行（用户反馈）。
          height: isLandscape ? ss(46) : ss(58),
          paddingTop: isLandscape ? 2 : 4,
          paddingBottom: isLandscape ? 2 : 6,
        },
        tabBarLabel: TAB_LABELS[route.name],
        tabBarLabelStyle: {fontSize: fs(isLandscape ? 9 : 10), fontWeight: '600'},
        tabBarIcon: ({color, focused}) => (
          <IconImage
            source={TAB_ICONS[route.name]}
            size={isLandscape ? 20 : 24}
            color={color}
            style={{opacity: focused ? 1 : 0.85}}
          />
        ),
      })}>
      <Tab.Screen name="Home" component={HomeScreen} />
      <Tab.Screen name="Search" component={SearchScreen} />
      <Tab.Screen name="Playlists" component={PlaylistsScreen as never} />
      <Tab.Screen name="Settings" component={SettingsScreen} />
    </Tab.Navigator>
  );
}

function RootNavigator() {
  const {settings} = useLibrary();
  const {colors} = useTheme();
  const light = isLightTheme(settings.theme);

  // 导航栏透明后图标明暗必须跟着主题走（浅色背景用深色图标），Android 14 及以下顺带刷底色
  useEffect(() => {
    syncNavigationBar(light, colors.surface);
  }, [light, colors.surface]);

  const navTheme: Theme = useMemo(
    () => ({
      ...DarkTheme,
      dark: !light,
      colors: {
        ...DarkTheme.colors,
        background: colors.background,
        card: colors.surface,
        text: colors.text,
        primary: colors.accent,
        border: colors.border,
        notification: colors.accent,
      },
    }),
    [colors, light],
  );

  const stackOptions: NativeStackNavigationOptions = useMemo(
    () => ({
      headerShown: false,
      contentStyle: {backgroundColor: colors.background},
      animation: 'slide_from_right',
    }),
    [colors.background],
  );

  return (
    <SafeAreaView
      style={{flex: 1, backgroundColor: colors.background}}
      edges={['top', 'left', 'right']}>
      <StatusBar
        barStyle={light ? 'dark-content' : 'light-content'}
        backgroundColor={colors.background}
      />
      <PlayerProvider>
        <NavigationContainer ref={navigationRef} theme={navTheme}>
          <RootStack.Navigator screenOptions={stackOptions}>
            <RootStack.Screen name="Tabs" component={Tabs} />
            <RootStack.Screen
              name="Player"
              component={PlayerScreen}
              options={{animation: 'slide_from_bottom'}}
            />
            <RootStack.Screen name="Queue" component={QueueScreen} />
            <RootStack.Screen
              name="PlaylistDetail"
              component={PlaylistDetailScreen}
            />
            <RootStack.Screen name="Favorites" component={FavoritesScreen} />
            <RootStack.Screen name="Lyrics" component={LyricsScreen} />
            <RootStack.Screen name="LyricsEditor" component={LyricsEditorScreen} />
            <RootStack.Screen name="LocalLyrics" component={LocalLyricsScreen} />
            <RootStack.Screen name="Folders" component={FoldersScreen} />
          </RootStack.Navigator>
        </NavigationContainer>
        <LaunchJump />
        <BackExitGuard />
        {/* 桌面歌词同步器：开关/当前歌词 ←→ 原生悬浮窗（不渲染界面） */}
        <DesktopLyricsSync />
      </PlayerProvider>
    </SafeAreaView>
  );
}

function AppWithTheme() {
  const {settings} = useLibrary();
  return (
    <ThemeProvider theme={settings.theme}>
      <RootNavigator />
    </ThemeProvider>
  );
}

/** 加载页最短展示时间：hydrate 很快时不至于闪一下就没了 */
const BOOT_MIN_VISIBLE_MS = 380;

/**
 * 启动闸门：本地配置（主题/曲库/歌单/收藏）读完之前不挂载主界面。
 *
 * 以前是 LibraryProvider 一挂载就渲染 Home，此时 settings 还是默认值，
 * 用户设置的是暖白/午夜蓝等主题，就会先按默认石墨灰画一遍主页、再闪一下换成
 * 用户主题。现在：默认先显示与原生启动窗口同色的加载页 → 读到配置 → 用正确
 * 主题第一次就画对，再淡出加载页。
 */
function BootGate() {
  const {hydrated} = useLibrary();
  const [splashVisible, setSplashVisible] = useState(true);
  const [minElapsed, setMinElapsed] = useState(false);
  const opacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    const timer = setTimeout(() => setMinElapsed(true), BOOT_MIN_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!hydrated || !minElapsed || !splashVisible) {
      return;
    }
    const animation = Animated.timing(opacity, {
      toValue: 0,
      duration: 240,
      useNativeDriver: true,
    });
    animation.start(({finished}) => {
      if (finished) {
        setSplashVisible(false);
      }
    });
    return () => animation.stop();
  }, [hydrated, minElapsed, opacity, splashVisible]);

  return (
    <View style={styles.bootRoot}>
      {hydrated ? <AppWithTheme /> : null}
      {splashVisible ? (
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            {backgroundColor: SPLASH_BACKGROUND, opacity},
          ]}>
          <BootSplash />
          <StatusBar
            barStyle="light-content"
            backgroundColor={SPLASH_BACKGROUND}
          />
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bootRoot: {flex: 1, backgroundColor: SPLASH_BACKGROUND},
});

export function App() {
  return (
    <LibraryProvider>
      <BootGate />
    </LibraryProvider>
  );
}
