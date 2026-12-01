import React, {useMemo} from 'react';
import {StatusBar, StyleSheet, Text, View} from 'react-native';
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
import {HomeScreen} from './screens/HomeScreen';
import {SearchScreen} from './screens/SearchScreen';
import {PlaylistsScreen} from './screens/PlaylistsScreen';
import {SettingsScreen} from './screens/SettingsScreen';
import {PlayerScreen} from './screens/PlayerScreen';
import {PlaylistDetailScreen} from './screens/PlaylistDetailScreen';
import {FavoritesScreen} from './screens/FavoritesScreen';
import {QueueScreen} from './screens/QueueScreen';
import {LyricsScreen} from './screens/LyricsScreen';

const RootStack = createNativeStackNavigator<RootStackParamList>();
const Tab = createBottomTabNavigator<TabParamList>();

const TAB_ICONS: Record<keyof TabParamList, string> = {
  Home: '♪',
  Search: '⌕',
  Playlists: '≡',
  Settings: '⚙',
};

const TAB_LABELS: Record<keyof TabParamList, string> = {
  Home: '首页',
  Search: '搜索',
  Playlists: '歌单',
  Settings: '设置',
};

function AppTabBar(props: BottomTabBarProps) {
  const {colors} = useTheme();
  return (
    <View style={{backgroundColor: colors.surface}}>
      <MiniPlayer />
      <BottomTabBar {...props} />
    </View>
  );
}

function Tabs() {
  const {colors, fs, ss} = useTheme();
  return (
    <Tab.Navigator
      tabBar={props => <AppTabBar {...props} />}
      screenOptions={({route}) => ({
        headerShown: false,
        lazy: true,
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textFaint,
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          borderTopWidth: StyleSheet.hairlineWidth,
          height: ss(58),
          paddingTop: 4,
          paddingBottom: 6,
        },
        tabBarLabel: TAB_LABELS[route.name],
        tabBarLabelStyle: {fontSize: fs(10), fontWeight: '600'},
        tabBarIcon: ({color, focused}) => (
          <Text
            style={{
              color,
              fontSize: fs(18),
              opacity: focused ? 1 : 0.85,
            }}>
            {TAB_ICONS[route.name]}
          </Text>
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
        <NavigationContainer theme={navTheme}>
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
          </RootStack.Navigator>
        </NavigationContainer>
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

export function App() {
  return (
    <LibraryProvider>
      <AppWithTheme />
    </LibraryProvider>
  );
}
