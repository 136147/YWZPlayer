import React, {useMemo, useState} from 'react';
import {Pressable, ScrollView, StyleSheet, Text, ToastAndroid, View} from 'react-native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';

import type {PlayMode} from '../types';
import type {RootStackParamList} from '../navigation/types';
import {usePlayer, usePlayerProgress} from '../state/PlayerContext';
import {useLibrary} from '../state/LibraryContext';
import {useTheme} from '../theme/theme';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {PLAY_MODE_LABELS} from '../utils/queue';
import {formatCountdown, formatDurationHuman} from '../utils/format';
import {
  Cover,
  IconButton,
  IconImage,
  MarqueeText,
  OrderIcon,
  PlayPauseButton,
  RepeatIcon,
  Screen,
  ShuffleIcon,
} from '../components/Common';
import heartFilledIcon from '../assets/icons/heart_filled.png';
import heartOutlineIcon from '../assets/icons/heart_outline.png';
import lyricsIcon from '../assets/icons/lyrics.png';
import playlistAddIcon from '../assets/icons/playlist_add.png';
import queueMusicIcon from '../assets/icons/queue_music.png';
import sleepIcon from '../assets/icons/sleep.png';
import arrowBackIcon from '../assets/icons/arrow_back.png';
import homeIcon from '../assets/icons/home.png';
import skipPrevIcon from '../assets/icons/skip_previous.png';
import skipNextIcon from '../assets/icons/skip_next.png';
import {SeekBar} from '../components/SeekBar';
import {PlaylistPickerModal} from '../components/Modals';
import {SleepTimerModal} from '../components/SleepTimerModal';

type Props = NativeStackScreenProps<RootStackParamList, 'Player'>;

const PLAY_MODE_CYCLE: PlayMode[] = ['order', 'loop', 'one', 'shuffle'];

export function PlayerScreen({navigation}: Props) {
  const {colors, fs, ss, isLandscape, width, height} = useTheme();
  const insets = useSafeAreaInsets();
  const {
    currentSong,
    isPlaying,
    playMode,
    sleepTimer,
    sleepRemainingSec,
    sleepStopPending,
    stopAfterTrack,
    buffering,
    errorMessage,
    togglePlay,
    next,
    prev,
    seekTo,
    setPlayMode,
    setSleepTimer,
    setStopAfterTrack,
    clearSleepTimer,
  } = usePlayer();
  // 进度单独订阅：整页只有进度条依赖它
  const {positionMs, durationMs} = usePlayerProgress();
  const {favoriteSet, toggleFavorite, playlists, addToPlaylist, createPlaylist, settings} =
    useLibrary();
  const [sleepSheet, setSleepSheet] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  // 封面点击进歌词由「快速歌词跳转」开关控制，默认开启
  const coverPress = settings.quickLyricsJump
    ? () => navigation.navigate('Lyrics')
    : undefined;

  const largeCover = useMemo(() => {
    if (isLandscape) {
      return Math.max(120, Math.min(260, height * 0.62));
    }
    return Math.max(150, Math.min(width * 0.62, height - 380, 250));
  }, [isLandscape, width, height]);

  if (!currentSong) {
    return (
      <Screen>
        <View style={styles.header}>
          <IconButton
          icon={arrowBackIcon}
          onPress={() => navigation.goBack()}
          size={40}
          accessibilityLabel="返回"
        />
          <Text style={{color: colors.text, fontSize: fs(15), fontWeight: '700'}}>
            正在播放
          </Text>
          <View style={{width: 40}} />
        </View>
        <View style={styles.center}>
          <Text style={{color: colors.textDim, fontSize: fs(14)}}>
            还没有正在播放的歌曲
          </Text>
          <Pressable onPress={() => navigation.goBack()} style={{marginTop: 16}}>
            <Text style={{color: colors.accent, fontSize: fs(14)}}>去挑选一首</Text>
          </Pressable>
        </View>
      </Screen>
    );
  }

  const isFavorite = favoriteSet.has(currentSong.id);
  const sleepActive = !!sleepTimer || stopAfterTrack || sleepStopPending;
  const sleepLabel = sleepStopPending
    ? '播完本曲停止'
    : sleepTimer
    ? `定时 ${formatCountdown(sleepRemainingSec ?? 0)}`
    : stopAfterTrack
    ? '播完关闭'
    : '定时关闭';

  const infoBlock = (
    <>
      {/* 标题容器显式撑满整行，居中交给 MarqueeText 内部的 textAlign，
          避免 auto 宽度 + 百分比宽度叠加导致标题偏到一侧 */}
      <View style={{width: '100%', alignItems: isLandscape ? 'flex-start' : 'center'}}>
        <MarqueeText
          text={currentSong.title}
          align={isLandscape ? 'left' : 'center'}
          style={{
            color: colors.text,
            fontSize: fs(19),
            fontWeight: '800',
            textAlign: isLandscape ? 'left' : 'center',
          }}
        />
      </View>
      <Text
        numberOfLines={1}
        style={{
          color: colors.textDim,
          fontSize: fs(13),
          marginTop: 6,
          textAlign: isLandscape ? 'left' : 'center',
        }}>
        {currentSong.artist} · {currentSong.album}
        {currentSong.year ? ` · ${currentSong.year}` : ''}
      </Text>
      <Text
        style={{
          color: colors.textFaint,
          fontSize: fs(11),
          marginTop: 4,
          textAlign: isLandscape ? 'left' : 'center',
        }}>
        {currentSong.mimeType || currentSong.ext.toUpperCase()} ·{' '}
        {formatDurationHuman(currentSong.durationMs)}
        {buffering ? ' · 缓冲中…' : ''}
      </Text>
    </>
  );

  const seekBlock = (
    <View style={{marginTop: 18, width: '100%'}}>
      <SeekBar
        positionMs={positionMs}
        durationMs={durationMs || currentSong.durationMs}
        onSeek={seekTo}
        dark
      />
      {errorMessage ? (
        <Text
          style={{color: colors.danger, fontSize: fs(12), marginTop: 8, textAlign: 'center'}}>
          {errorMessage}
        </Text>
      ) : null}
    </View>
  );

  const cycleMode = () => {
    const nextMode =
      PLAY_MODE_CYCLE[(PLAY_MODE_CYCLE.indexOf(playMode) + 1) % PLAY_MODE_CYCLE.length];
    setPlayMode(nextMode);
  };

  const controls = (
    <View style={styles.controls}>
      {/* 左右两组各 flex:1、组内 space-between ⇒ 播放键永远落在容器正中。
          旧实现整行 space-between，最左模式键是原生 44dp、最右「≡」是 ss(44)，
          两边宽度不等，会让播放键整体偏左约 4dp。 */}
      <View style={[styles.controlsSide, {paddingRight: ss(10)}]}>
        <Pressable
          onPress={cycleMode}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={`播放模式：${PLAY_MODE_LABELS[playMode]}，点击切换`}
          style={[styles.modeButton, {width: ss(44), height: ss(44)}]}>
          {playMode === 'shuffle' ? (
            <ShuffleIcon size={30} color={colors.accent} />
          ) : playMode === 'loop' || playMode === 'one' ? (
            <RepeatIcon one={playMode === 'one'} size={30} color={colors.accent} />
          ) : (
            <OrderIcon size={30} color={colors.textDim} />
          )}
        </Pressable>
        <IconButton
          icon={skipPrevIcon}
          size={48}
          color={colors.text}
          onPress={prev}
          accessibilityLabel="上一首"
        />
      </View>
      <PlayPauseButton playing={isPlaying} onPress={togglePlay} size={66} />
      <View style={[styles.controlsSide, {paddingLeft: ss(10)}]}>
        <IconButton
          icon={skipNextIcon}
          size={48}
          color={colors.text}
          onPress={() => next()}
          accessibilityLabel="下一首"
        />
        <IconButton
          icon={queueMusicIcon}
          size={44}
          color={colors.textDim}
          onPress={() => navigation.navigate('Queue')}
          hitSlop={6}
          accessibilityLabel="播放队列"
        />
      </View>
    </View>
  );

  const secondary = (
    <View style={styles.secondary}>
      {/* 四个入口统一：24dp 同家族图标 + 等高图标盒 + 同一行标签，
          旧实现是 ♡(20) / 词(18) / ⏱(18) / ♡(18) 四个字体字形，字宽字重基线都不一样。 */}
      <Pressable
        onPress={() => toggleFavorite(currentSong.id)}
        accessibilityRole="button"
        accessibilityLabel={isFavorite ? '取消收藏' : '收藏'}
        style={styles.secondaryItem}>
        <View style={[styles.secondaryIcon, {height: ss(26)}]}>
          <IconImage
            source={isFavorite ? heartFilledIcon : heartOutlineIcon}
            size={24}
            color={isFavorite ? colors.accent : colors.textDim}
          />
        </View>
        <Text style={{color: colors.textDim, fontSize: fs(10), marginTop: ss(3)}}>
          {isFavorite ? '已收藏' : '收藏'}
        </Text>
      </Pressable>
      <Pressable
        onPress={() => navigation.navigate('Lyrics')}
        accessibilityRole="button"
        accessibilityLabel="歌词"
        style={styles.secondaryItem}>
        <View style={[styles.secondaryIcon, {height: ss(26)}]}>
          <IconImage source={lyricsIcon} size={24} color={colors.textDim} />
        </View>
        <Text style={{color: colors.textDim, fontSize: fs(10), marginTop: ss(3)}}>
          歌词
        </Text>
      </Pressable>
      <Pressable
        onPress={() => setSleepSheet(true)}
        accessibilityRole="button"
        accessibilityLabel={`定时关闭：${sleepLabel}`}
        style={styles.secondaryItem}>
        <View style={[styles.secondaryIcon, {height: ss(26)}]}>
          <IconImage
            source={sleepIcon}
            size={24}
            color={sleepActive ? colors.accent : colors.textDim}
          />
        </View>
        <Text
          style={{
            color: sleepActive ? colors.accent : colors.textDim,
            fontSize: fs(10),
            marginTop: ss(3),
          }}>
          {sleepLabel}
        </Text>
      </Pressable>
      <Pressable
        onPress={() => navigation.navigate('Favorites')}
        accessibilityRole="button"
        accessibilityLabel="收藏夹"
        style={styles.secondaryItem}>
        <View style={[styles.secondaryIcon, {height: ss(26)}]}>
          <IconImage source={queueMusicIcon} size={24} color={colors.textDim} />
        </View>
        <Text style={{color: colors.textDim, fontSize: fs(10), marginTop: ss(3)}}>
          收藏夹
        </Text>
      </Pressable>
      {/* 与首页列表「⋯ → 添加到歌单」同一套选择器；和收藏按钮同排、同尺寸 */}
      <Pressable
        onPress={() => setPickerOpen(true)}
        accessibilityRole="button"
        accessibilityLabel="添加到歌单"
        style={styles.secondaryItem}>
        <View style={[styles.secondaryIcon, {height: ss(26)}]}>
          <IconImage source={playlistAddIcon} size={24} color={colors.textDim} />
        </View>
        <Text style={{color: colors.textDim, fontSize: fs(10), marginTop: ss(3)}}>
          歌单
        </Text>
      </Pressable>
    </View>
  );

  const modeHint = `播放模式：${PLAY_MODE_LABELS[playMode]}`;

  return (
    <Screen>
      <View style={styles.header}>
        <IconButton
          icon={arrowBackIcon}
          onPress={() => navigation.goBack()}
          size={40}
          accessibilityLabel="返回"
        />
        <Text
          style={{
            color: colors.text,
            fontSize: fs(14),
            fontWeight: '700',
            flex: 1,
            marginLeft: 12,
            textAlign: isLandscape ? 'left' : 'center',
          }}>
          正在播放
        </Text>
        {/* 返回主页：直接弹回导航栈根部，避免在栈里再压入一个 Tabs 造成返回键回退到歌词 */}
        <Pressable
          onPress={() => navigation.popToTop()}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="回到首页"
          style={styles.homeButton}>
          <IconImage source={homeIcon} size={24} color={colors.textDim} />
        </Pressable>
      </View>

      {isLandscape ? (
        <View style={[styles.landscapeBody, {paddingBottom: 12 + insets.bottom}]}>
          <View style={styles.landscapeLeft}>
            <Pressable
              onPress={coverPress}
              disabled={!coverPress}
              accessibilityRole={coverPress ? 'button' : undefined}
              accessibilityLabel="查看歌词">
              <Cover uri={currentSong.albumArtUri} size={largeCover} />
            </Pressable>
          </View>
          <ScrollView
            style={styles.landscapeRightScroll}
            contentContainerStyle={styles.landscapeRightContent}
            showsVerticalScrollIndicator={false}>
            <View style={styles.landscapeInfo}>{infoBlock}</View>
            {seekBlock}
            <View style={{marginTop: 8}}>
              {controls}
              <Text
                style={{
                  color: colors.textFaint,
                  fontSize: fs(10),
                  textAlign: 'center',
                  marginTop: 4,
                }}>
                {modeHint}
              </Text>
              {secondary}
            </View>
          </ScrollView>
        </View>
      ) : (
        <View style={[styles.portraitBody, {paddingBottom: 10 + insets.bottom}]}>
          <Pressable
            onPress={coverPress}
            disabled={!coverPress}
            accessibilityRole={coverPress ? 'button' : undefined}
            accessibilityLabel="查看歌词">
            <Cover uri={currentSong.albumArtUri} size={largeCover} />
          </Pressable>
          <View style={styles.portraitInfo}>{infoBlock}</View>
          {seekBlock}
          {controls}
          <Text
            style={{
              color: colors.textFaint,
              fontSize: fs(10),
              textAlign: 'center',
              marginTop: 4,
            }}>
            {modeHint}
          </Text>
          {secondary}
        </View>
      )}

      <PlaylistPickerModal
        visible={pickerOpen}
        playlists={playlists}
        songTitle={currentSong.title}
        onPick={playlistId => {
          addToPlaylist(playlistId, [currentSong.id]);
          setPickerOpen(false);
          ToastAndroid.show('已添加到歌单', ToastAndroid.SHORT);
        }}
        onCreateAndAdd={name => {
          const created = createPlaylist(name);
          addToPlaylist(created.id, [currentSong.id]);
          setPickerOpen(false);
          ToastAndroid.show(`已添加到「${created.name}」`, ToastAndroid.SHORT);
        }}
        onClose={() => setPickerOpen(false)}
      />

      <SleepTimerModal
        visible={sleepSheet}
        timer={sleepTimer}
        remainingSec={sleepRemainingSec}
        stopAfterTrack={stopAfterTrack}
        stopPending={sleepStopPending}
        onSetMinutes={minutes => {
          setSleepTimer(minutes);
        }}
        onSetStopAfterTrack={enabled => {
          setStopAfterTrack(enabled);
        }}
        onClear={clearSleepTimer}
        onClose={() => setSleepSheet(false)}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: 2,
    paddingBottom: 4,
  },
  homeButton: {
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: 8,
  },
  modeButton: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  portraitBody: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 22,
    paddingBottom: 10,
  },
  portraitInfo: {
    marginTop: 18,
    alignItems: 'center',
    width: '100%',
  },
  landscapeBody: {
    flex: 1,
    flexDirection: 'row',
    paddingHorizontal: 24,
    paddingBottom: 12,
  },
  landscapeLeft: {
    width: '42%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  landscapeRightScroll: {
    flex: 1,
    paddingLeft: 20,
  },
  landscapeRightContent: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  landscapeInfo: {
    alignItems: 'flex-start',
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    maxWidth: 520,
    marginTop: 14,
  },
  controlsSide: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  secondary: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    width: '100%',
    maxWidth: 520,
    marginTop: 16,
  },
  secondaryItem: {
    flex: 1,
    alignItems: 'center',
  },
  secondaryIcon: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
