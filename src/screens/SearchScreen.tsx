import React, {useMemo, useState} from 'react';
import {FlatList, StyleSheet, Text, TextInput, View} from 'react-native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {useNavigation} from '@react-navigation/native';

import type {RootStackParamList} from '../navigation/types';
import {useLibrary} from '../state/LibraryContext';
import {usePlayer} from '../state/PlayerContext';
import {useTheme} from '../theme/theme';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {EmptyState, Screen} from '../components/Common';
import {SongRow} from '../components/SongRow';
import {useScrollIndicator} from '../components/ScrollIndicator';

export function SearchScreen() {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const {sortedSongs, favoriteSet, toggleFavorite} = useLibrary();
  const {playQueue, currentSong} = usePlayer();
  const {colors, fs} = useTheme();
  const insets = useSafeAreaInsets();
  const {onScroll, indicator} = useScrollIndicator(colors.textDim);
  const [query, setQuery] = useState('');

  const results = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) {
      return sortedSongs;
    }
    return sortedSongs.filter(song =>
      [song.title, song.artist, song.album, song.path, song.ext]
        .join(' ')
        .toLowerCase()
        .includes(keyword),
    );
  }, [query, sortedSongs]);

  return (
    <Screen>
      <View style={styles.header}>
        <Text style={{color: colors.text, fontSize: fs(24), fontWeight: '900'}}>
          搜索
        </Text>
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="歌名 / 艺术家 / 专辑 / 文件名"
          placeholderTextColor={colors.textFaint}
          autoCorrect={false}
          style={[
            styles.input,
            {
              color: colors.text,
              backgroundColor: colors.surface,
              borderColor: colors.border,
              fontSize: fs(14),
            },
          ]}
        />
        <Text style={{color: colors.textFaint, fontSize: fs(11), marginTop: 8}}>
          找到 {results.length} 首
        </Text>
      </View>
      {results.length === 0 ? (
        <EmptyState
          icon="⌕"
          title={query ? '没有找到匹配的歌曲' : '曲库为空'}
          description={
            query
              ? '试试更短的关键词，或换一个字段搜索。'
              : '先去首页扫描本地音频，再回来搜索。'
          }
        />
      ) : (
        <View style={{flex: 1}}>
          <FlatList
            data={results}
            keyExtractor={item => item.id}
            renderItem={({item, index}) => (
              <SongRow
                song={item}
                favorite={favoriteSet.has(item.id)}
                active={currentSong?.id === item.id}
                onPress={() => {
                  playQueue(results, index, `搜索「${query.trim()}」`);
                  navigation.navigate('Player');
                }}
                onToggleFavorite={() => toggleFavorite(item.id)}
              />
            )}
            contentContainerStyle={{paddingBottom: 24 + insets.bottom}}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            onScroll={onScroll}
            scrollEventThrottle={32}
          />
          {indicator}
        </View>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    paddingHorizontal: 20,
    paddingTop: 22,
    paddingBottom: 8,
  },
  input: {
    marginTop: 12,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
});
