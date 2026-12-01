import React, {useMemo, useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';

import type {PlayMode} from '../types';
import type {RootStackParamList} from '../navigation/types';
import {usePlayer} from '../state/PlayerContext';
import {useLibrary} from '../state/LibraryContext';
import {useTheme} from '../theme/theme';
import {
  PLAY_MODE_ICONS,
  PLAY_MODE_LABELS,
} from '../utils/queue';
import {formatCountdown, formatDurationHuman} from '../utils/format';
import {
  Cover,
  IconButton,
  PlayPauseButton,
  RepeatIcon,
  Screen,
} from '../components/Common';
import {SeekBar} from '../components/SeekBar';
import {ActionSheetModal} from '../components/Modals';
import {SleepTimerModal} from '../components/SleepTimerModal';

type Props = NativeStackScreenProps<RootStackParamList, 'Player'>;

const PLAY_MODE_OPTIONS: PlayMode[] = ['shuffle', 'order', 'loop', 'one'];

export function PlayerScreen({navigation}: Props) {
  const {colors, fs, isLandscape, width, height} = useTheme();
  const {
    currentSong,
    isPlaying,
    positionMs,
    durationMs,
    playMode,
    sleepTimer,
    sleepRemainingSec,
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
  const {favoriteSet, toggleFavorite, settings} = useLibrary();
  const [sleepSheet, setSleepSheet] = useState(false);
  const [modeSheet, setModeSheet] = useState(false);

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
          <IconButton label="‹" onPress={() => navigation.goBack()} size={40} />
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
  const sleepActive = !!sleepTimer;
  const sleepLabel =
    sleepTimer?.kind === 'endOfTrack'
      ? '播完关闭'
      : sleepRemainingSec != null
      ? `定时 ${formatCountdown(sleepRemainingSec)}`
      : '定时关闭';

  const infoBlock = (
    <>
      <Text
        numberOfLines={2}
        style={{
          color: colors.text,
          fontSize: fs(22),
          fontWeight: '800',
          textAlign: isLandscape ? 'left' : 'center',
        }}>
        {currentSong.title}
      </Text>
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

  const controls = (
    <View style={styles.controls}>
      {playMode === 'loop' || playMode === 'one' ? (
        <Pressable
          onPress={() => setModeSheet(true)}
          hitSlop={6}
          style={styles.modeButton}>
          <RepeatIcon one={playMode === 'one'} size={26} color={colors.accent} />
        </Pressable>
      ) : (
        <IconButton
          label={PLAY_MODE_ICONS[playMode]}
          size={44}
          active={playMode !== 'order'}
          color={playMode !== 'order' ? colors.accent : colors.textDim}
          onPress={() => setModeSheet(true)}
          hitSlop={6}
        />
      )}      <IconButton label="⏮" size={48} color={colors.text} onPress={prev} />
      <PlayPauseButton playing={isPlaying} onPress={togglePlay} size={66} />
      <IconButton
        label="⏭"
        size={48}
        color={colors.text}
        onPress={() => next()}
      />
      <IconButton
        label="≡"
        size={44}
        color={colors.textDim}
        onPress={() => navigation.navigate('Queue')}
        hitSlop={6}
      />
    </View>
  );

  const secondary = (
    <View style={styles.secondary}>
      <Pressable onPress={() => toggleFavorite(currentSong.id)} style={styles.secondaryItem}>
        <Text style={{fontSize: fs(20), color: isFavorite ? colors.accent : colors.textDim}}>
          {isFavorite ? '♥' : '♡'}
        </Text>
        <Text style={{color: colors.textDim, fontSize: fs(10), marginTop: 2}}>
          {isFavorite ? '已收藏' : '收藏'}
        </Text>
      </Pressable>
      <Pressable
        onPress={() => navigation.navigate('Lyrics')}
        style={styles.secondaryItem}>
        <Text style={{fontSize: fs(18), color: colors.textDim}}>词</Text>
        <Text style={{color: colors.textDim, fontSize: fs(10), marginTop: 2}}>
          歌词
        </Text>
      </Pressable>
      <Pressable onPress={() => setSleepSheet(true)} style={styles.secondaryItem}>
        <Text style={{fontSize: fs(18), color: sleepActive ? colors.accent : colors.textDim}}>
          ⏱
        </Text>
        <Text style={{color: colors.textDim, fontSize: fs(10), marginTop: 2}}>
          {sleepLabel}
        </Text>
      </Pressable>
      <Pressable onPress={() => navigation.navigate('Favorites')} style={styles.secondaryItem}>
        <Text style={{fontSize: fs(18), color: colors.textDim}}>♡</Text>
        <Text style={{color: colors.textDim, fontSize: fs(10), marginTop: 2}}>
          收藏夹
        </Text>
      </Pressable>
    </View>
  );

  const modeHint = `播放模式：${PLAY_MODE_LABELS[playMode]}`;

  return (
    <Screen>
      <View style={styles.header}>
        <IconButton label="‹" onPress={() => navigation.goBack()} size={40} />
        <Text style={{color: colors.text, fontSize: fs(14), fontWeight: '700'}}>
          正在播放
        </Text>
        {/* 返回主页：直接弹回导航栈根部，避免在栈里再压入一个 Tabs 造成返回键回退到歌词 */}
        <Pressable
          onPress={() => navigation.popToTop()}
          hitSlop={10}
          style={styles.homeButton}>
          <Text style={{color: colors.textDim, fontSize: fs(19)}}>⌂</Text>
        </Pressable>
      </View>

      {isLandscape ? (
        <View style={styles.landscapeBody}>
          <View style={styles.landscapeLeft}>
            <Cover uri={currentSong.albumArtUri} size={largeCover} />
          </View>
          <View style={styles.landscapeRight}>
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
          </View>
        </View>
      ) : (
        <View style={styles.portraitBody}>
          <Cover uri={currentSong.albumArtUri} size={largeCover} />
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

      <ActionSheetModal
        visible={modeSheet}
        title="播放模式"
        onClose={() => setModeSheet(false)}
        items={PLAY_MODE_OPTIONS.map(mode => ({
          label: PLAY_MODE_LABELS[mode],
          hint: playMode === mode ? '当前' : undefined,
          tone: playMode === mode ? 'accent' : 'default',
          onPress: () => setPlayMode(mode),
        }))}
      />

      <SleepTimerModal
        visible={sleepSheet}
        timer={sleepTimer}
        remainingSec={sleepRemainingSec}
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
    paddingTop: 6,
    paddingBottom: 4,
  },
  homeButton: {
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderRadius: 8,
  },
  modeButton: {
    width: 44,
    height: 44,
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
  landscapeRight: {
    flex: 1,
    justifyContent: 'center',
    paddingLeft: 20,
  },
  landscapeInfo: {
    alignItems: 'flex-start',
  },
  controls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    maxWidth: 520,
    marginTop: 14,
  },
  secondary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    width: '100%',
    maxWidth: 520,
    marginTop: 16,
  },
  secondaryItem: {
    alignItems: 'center',
    minWidth: 64,
  },
});
