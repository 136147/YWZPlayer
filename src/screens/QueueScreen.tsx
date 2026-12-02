import React, {useState} from 'react';
import {Alert, Pressable, StyleSheet, Text, View} from 'react-native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import {useIsFocused} from '@react-navigation/native';

import type {RootStackParamList} from '../navigation/types';
import {usePlayer} from '../state/PlayerContext';
import {useTheme} from '../theme/theme';
import arrowBackIcon from '../assets/icons/arrow_back.png';
import searchIcon from '../assets/icons/search.png';
import {IconButton, Screen} from '../components/Common';
import {QueuePanel} from '../components/QueuePanel';
import {openPlayer} from '../navigation/openPlayer';

type Props = NativeStackScreenProps<RootStackParamList, 'Queue'>;

export function QueueScreen({navigation}: Props) {
  const {queue, playQueue, clearPlayback} = usePlayer();
  const {colors, fs} = useTheme();
  const [searchOpen, setSearchOpen] = useState(false);
  const isFocused = useIsFocused();

  const confirmClear = () => {
    Alert.alert(
      '清空播放列表',
      '清空后播放队列里的歌曲都会被移除，当前播放也会停止。确定要清空吗？',
      [
        {text: '取消', style: 'cancel'},
        {
          text: '清空',
          style: 'destructive',
          onPress: () => {
            clearPlayback();
            navigation.goBack();
          },
        },
      ],
    );
  };

  return (
    <Screen>
      <View style={styles.header}>
        <IconButton icon={arrowBackIcon} onPress={() => navigation.goBack()} size={40} />
        <View style={{flex: 1}}>
          <Text style={{color: colors.text, fontSize: fs(18), fontWeight: '800'}}>
            播放队列
          </Text>
          <Text style={{color: colors.textDim, fontSize: fs(11), marginTop: 2}}>
            {`共 ${queue.length} 首`}
          </Text>
        </View>
        {queue.length > 0 ? (
          <IconButton
            icon={searchIcon}
            onPress={() => setSearchOpen(open => !open)}
            size={38}
          />
        ) : null}
        {queue.length > 0 ? (
          <Pressable
            onPress={confirmClear}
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

      <QueuePanel
        active={isFocused}
        searchOpen={searchOpen}
        onRequestCloseSearch={() => setSearchOpen(false)}
        onPlay={index => {
          playQueue(queue, index, '播放队列');
          openPlayer(navigation);
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingTop: 2,
    paddingBottom: 6,
  },
  clearButton: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 7,
    marginRight: 12,
    marginLeft: 4,
  },
});
