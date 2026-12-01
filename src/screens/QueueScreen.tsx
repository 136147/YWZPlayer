import React, {useRef, useState} from 'react';
import {FlatList, Pressable, StyleSheet, Text, View} from 'react-native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';

import type {Song} from '../types';
import type {RootStackParamList} from '../navigation/types';
import {usePlayer} from '../state/PlayerContext';
import {useTheme} from '../theme/theme';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import arrowBackIcon from '../assets/icons/arrow_back.png';
import queueMusicIcon from '../assets/icons/queue_music.png';
import {EmptyState, IconButton, Screen} from '../components/Common';
import {SongRow} from '../components/SongRow';
import {useScrollIndicator} from '../components/ScrollIndicator';
import {ActionSheetModal} from '../components/Modals';
import {
  makeScrollToIndexFailed,
  useAutoScrollToCurrent,
} from '../components/useAutoScrollToCurrent';

type Props = NativeStackScreenProps<RootStackParamList, 'Queue'>;

export function QueueScreen({navigation}: Props) {
  const {
    queue,
    currentSong,
    playQueue,
    removeFromQueue,
    clearPlayback,
  } = usePlayer();
  const {colors, fs} = useTheme();
  const insets = useSafeAreaInsets();
  const {onScroll, indicator} = useScrollIndicator(colors.textDim);
  const [selected, setSelected] = useState<Song | null>(null);
  const listRef = useRef<FlatList<Song>>(null);
  useAutoScrollToCurrent(listRef, queue, currentSong?.id);

  return (
    <Screen>
      <View style={styles.header}>
        <IconButton icon={arrowBackIcon} onPress={() => navigation.goBack()} size={40} />
        <View style={{flex: 1}}>
          <Text style={{color: colors.text, fontSize: fs(18), fontWeight: '800'}}>
            播放队列
          </Text>
          <Text style={{color: colors.textDim, fontSize: fs(11), marginTop: 2}}>
            共 {queue.length} 首 · 点按切换，长按管理
          </Text>
        </View>
        {queue.length > 0 ? (
          <Pressable
            onPress={() => {
              clearPlayback();
              navigation.goBack();
            }}
            style={({pressed}) => [
              styles.clearButton,
              {
                borderColor: colors.border,
                backgroundColor: pressed ? colors.surfaceHigh : 'transparent',
              },
            ]}>
            <Text style={{color: colors.textDim, fontSize: fs(12)}}>清空队列</Text>
          </Pressable>
        ) : null}
      </View>

      {queue.length === 0 ? (
        <EmptyState
          icon={queueMusicIcon}
          title="队列是空的"
          description="从首页、搜索或歌单里点一首歌就开始播放，之后这里会显示播放顺序。"
        />
      ) : (
        <View style={{flex: 1}}>
          <FlatList
            ref={listRef}
            data={queue}
            keyExtractor={(item, index) => `${item.id}-${index}`}
            renderItem={({item, index}) => (
              <SongRow
                song={item}
                showIndex
                index={index}
                active={currentSong?.id === item.id}
                playing={currentSong?.id === item.id}
                onPress={() => {
                  playQueue(queue, index, '播放队列');
                  navigation.navigate('Player');
                }}
                onMore={() => setSelected(item)}
              />
            )}
            contentContainerStyle={{paddingBottom: 24 + insets.bottom}}
            showsVerticalScrollIndicator={false}
            onScroll={onScroll}
            scrollEventThrottle={32}
            onScrollToIndexFailed={makeScrollToIndexFailed(listRef)}
          />
          {indicator}
        </View>
      )}

      <ActionSheetModal
        visible={!!selected}
        title={selected?.title}
        onClose={() => setSelected(null)}
        items={[
          {
            label: '从队列移除',
            tone: 'danger',
            onPress: () => {
              if (!selected) {
                return;
              }
              const queueIndex = queue.findIndex(song => song.id === selected.id);
              if (queueIndex >= 0) {
                removeFromQueue(queueIndex);
              }
            },
          },
        ]}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingTop: 6,
    paddingBottom: 6,
  },
  clearButton: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
    marginRight: 12,
  },
});
