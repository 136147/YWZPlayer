import React, {useState} from 'react';
import {Alert, FlatList, Pressable, StyleSheet, Text, View} from 'react-native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';

import type {Playlist} from '../types';
import type {RootStackParamList} from '../navigation/types';
import {useLibrary} from '../state/LibraryContext';
import {useTheme} from '../theme/theme';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {formatCount} from '../utils/format';
import {IconImage, EmptyState, Screen} from '../components/Common';
import addIcon from '../assets/icons/add.png';
import musicNoteIcon from '../assets/icons/music_note.png';
import chevronRightIcon from '../assets/icons/chevron_right.png';
import libraryMusicIcon from '../assets/icons/library_music.png';
import {ActionSheetModal, NamePromptModal} from '../components/Modals';

type Props = NativeStackScreenProps<RootStackParamList, 'Tabs'>;

export function PlaylistsScreen({navigation}: Props) {
  const {
    playlists,
    createPlaylist,
    renamePlaylist,
    deletePlaylist,
  } = useLibrary();
  const {colors, fs} = useTheme();
  const insets = useSafeAreaInsets();
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<Playlist | null>(null);
  const [selected, setSelected] = useState<Playlist | null>(null);

  return (
    <Screen>
      <View style={styles.header}>
        <Text style={{color: colors.text, fontSize: fs(24), fontWeight: '900'}}>
          歌单
        </Text>
        <Pressable
          onPress={() => setCreating(true)}
          style={({pressed}) => [
            styles.newButton,
            {backgroundColor: colors.accent, opacity: pressed ? 0.85 : 1},
          ]}>
          <View style={{flexDirection: 'row', alignItems: 'center'}}>
            <IconImage source={addIcon} size={18} color={colors.onAccent} />
            <Text
              style={{
                color: colors.onAccent,
                fontWeight: '800',
                fontSize: fs(13),
                marginLeft: 4,
              }}>
              新建歌单
            </Text>
          </View>
        </Pressable>
      </View>

      {playlists.length === 0 ? (
        <EmptyState
          icon={libraryMusicIcon}
          title="还没有歌单"
          description="把喜欢的歌整理成歌单，方便按场景播放。长按歌单可以重命名或删除。"
          actionLabel="新建歌单"
          onAction={() => setCreating(true)}
        />
      ) : (
        <FlatList
          data={playlists}
          keyExtractor={item => item.id}
          contentContainerStyle={{paddingBottom: 24 + insets.bottom, paddingTop: 2}}
          renderItem={({item}) => (
            <Pressable
              onPress={() =>
                navigation.navigate('PlaylistDetail', {playlistId: item.id})
              }
              onLongPress={() => setSelected(item)}
              delayLongPress={350}
              style={({pressed}) => [
                styles.playlistRow,
                {
                  backgroundColor: pressed ? colors.surfaceHigh : 'transparent',
                  borderBottomColor: colors.border,
                },
              ]}>
              <View
                style={[
                  styles.playlistCover,
                  {backgroundColor: colors.surfaceAlt, borderColor: colors.border},
                ]}>
                <IconImage source={musicNoteIcon} size={24} color={colors.accent} />
              </View>
              <View style={{flex: 1}}>
                <Text
                  numberOfLines={1}
                  style={{color: colors.text, fontSize: fs(16), fontWeight: '600'}}>
                  {item.name}
                </Text>
                <Text style={{color: colors.textDim, fontSize: fs(12), marginTop: 3}}>
                  {formatCount(item.songIds.length)} 首歌曲
                </Text>
              </View>
              <IconImage source={chevronRightIcon} size={24} color={colors.textFaint} />
            </Pressable>
          )}
        />
      )}

      <NamePromptModal
        visible={creating}
        title="新建歌单"
        placeholder="给歌单起个名字"
        confirmLabel="创建"
        onSubmit={name => createPlaylist(name)}
        onClose={() => setCreating(false)}
      />

      <NamePromptModal
        visible={!!renaming}
        title="重命名歌单"
        placeholder="歌单名称"
        initialValue={renaming?.name ?? ''}
        confirmLabel="保存"
        onSubmit={name => {
          if (renaming) {
            renamePlaylist(renaming.id, name);
          }
        }}
        onClose={() => setRenaming(null)}
      />

      <ActionSheetModal
        visible={!!selected}
        title={selected?.name}
        onClose={() => setSelected(null)}
        items={[
          {label: '重命名', onPress: () => setRenaming(selected)},
          {
            label: '删除歌单',
            tone: 'danger',
            onPress: () => {
              const target = selected;
              if (!target) {
                return;
              }
              Alert.alert(
                '删除歌单',
                `确定删除「${target.name}」吗？歌单里的歌曲不会被从曲库删除，只是不再出现在这个歌单里。`,
                [
                  {text: '取消', style: 'cancel'},
                  {
                    text: '删除',
                    style: 'destructive',
                    onPress: () => {
                      deletePlaylist(target.id);
                      setSelected(null);
                    },
                  },
                ],
              );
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
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 2,
    paddingBottom: 8,
  },
  newButton: {
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  playlistRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  playlistCover: {
    width: 52,
    height: 52,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 14,
  },
});
