import React, {useEffect, useMemo, useState} from 'react';
import {Alert, Pressable, ScrollView, StyleSheet, Text, ToastAndroid, View} from 'react-native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';

import type {PlayMode} from '../types';
import type {RootStackParamList} from '../navigation/types';
import {usePlayer, usePlayerProgress} from '../state/PlayerContext';
import {useLibrary} from '../state/LibraryContext';
import {useTheme} from '../theme/theme';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {PLAY_MODE_LABELS} from '../utils/queue';
import {
  formatCount,
  formatCountdown,
  formatDurationHuman,
  totalDurationMs,
} from '../utils/format';
import {playlistAddMessage} from '../utils/playlistFeedback';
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
import searchIcon from '../assets/icons/search.png';
import skipPrevIcon from '../assets/icons/skip_previous.png';
import skipNextIcon from '../assets/icons/skip_next.png';
import {SeekBar} from '../components/SeekBar';
import {PlaylistPickerModal} from '../components/Modals';
import {SleepTimerModal} from '../components/SleepTimerModal';
import {ToneModal} from '../components/ToneModal';
import {PlayerDrawer} from '../components/PlayerDrawer';
import {FavoritesPanel} from '../components/FavoritesPanel';
import {QueuePanel} from '../components/QueuePanel';
import {toggleDesktopLyrics} from '../services/desktopLyrics';
import {
  getTonePreset,
  setTonePreset,
  toneLabel,
  type TonePresetId,
} from '../services/audioFx';

type Props = NativeStackScreenProps<RootStackParamList, 'Player'>;

const PLAY_MODE_CYCLE: PlayMode[] = ['order', 'loop', 'one', 'shuffle'];

export function PlayerScreen({navigation}: Props) {
  const {colors, fs, ss, isLandscape, width, height} = useTheme();
  const insets = useSafeAreaInsets();
  const {
    currentSong,
    isPlaying,
    playMode,
    queue,
    sleepTimer,
    sleepRemainingSec,
    sleepStopPending,
    stopAfterTrack,
    errorMessage,
    togglePlay,
    next,
    prev,
    seekTo,
    playQueue,
    clearPlayback,
    setPlayMode,
    setSleepTimer,
    setStopAfterTrack,
    clearSleepTimer,
  } = usePlayer();
  // 进度订阅下沉到 ProgressBlock、缓冲提示下沉到 BufferingHint：
  // 播放页主体不再每 500ms（或每次缓冲状态变化）整页重渲染。
  const {
    favoriteSet,
    favoriteSongs,
    toggleFavorite,
    playlists,
    addToPlaylist,
    createPlaylistWithSongs,
    settings,
    updateSettings,
  } = useLibrary();
  const [sleepSheet, setSleepSheet] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  // 播放页里的收藏夹 / 播放队列各自是一个独立抽屉（不再推整页，避免页面栈无限增长）
  const [favoritesOpen, setFavoritesOpen] = useState(false);
  const [queueOpen, setQueueOpen] = useState(false);
  const [favoritesSearchOpen, setFavoritesSearchOpen] = useState(false);
  const [queueSearchOpen, setQueueSearchOpen] = useState(false);
  // 竖屏自适应封面：先量出可用高度与「除封面外」的固定高度，
  // 再反推封面能占多大，保证小屏（如 320x480）一屏放得下、不出现滚动条。
  const [bodyHeight, setBodyHeight] = useState(0);
  const [fixedHeight, setFixedHeight] = useState(0);
  // 音色（均衡器预设）：弹窗里选中立即生效，原生负责记住上次选择
  const [toneSheet, setToneSheet] = useState(false);
  const [tonePreset, setTonePresetState] = useState<TonePresetId>('off');

  useEffect(() => {
    let mounted = true;
    getTonePreset().then(value => {
      if (mounted) {
        setTonePresetState(value);
      }
    });
    return () => {
      mounted = false;
    };
  }, []);

  // 队列清空（currentSong 变 null）时收起抽屉，避免下次播放页带着旧抽屉状态重新弹出
  useEffect(() => {
    if (!currentSong) {
      setFavoritesOpen(false);
      setQueueOpen(false);
    }
  }, [currentSong]);

  const closeFavoritesDrawer = () => {
    setFavoritesOpen(false);
    setFavoritesSearchOpen(false);
  };

  const closeQueueDrawer = () => {
    setQueueOpen(false);
    setQueueSearchOpen(false);
  };

  const confirmClearQueue = () => {
    Alert.alert(
      '清空播放列表',
      '清空后播放队列里的歌曲都会被移除，当前播放也会停止。确定要清空吗？',
      [
        {text: '取消', style: 'cancel'},
        {
          text: '清空',
          style: 'destructive',
          onPress: () => {
            closeQueueDrawer();
            clearPlayback();
          },
        },
      ],
    );
  };

  // 封面点击进歌词由「快速歌词跳转」开关控制，默认开启
  const coverPress = settings.quickLyricsJump
    ? () => navigation.navigate('Lyrics')
    : undefined;

  // 播放页右侧浮动按钮：快速开关桌面歌词，和歌词页开关走同一套流程
  // （缺悬浮窗权限时弹系统设置授权，回到 App 后由 resumePendingDesktopLyrics 自动开）
  const desktopLyricsOn = settings.desktopLyrics;
  const onToggleDesktopLyrics = () => {
    const next = !desktopLyricsOn;
    toggleDesktopLyrics(next)
      .then(result => {
        updateSettings({desktopLyrics: result.enabled});
        if (next && !result.granted) {
          Alert.alert(
            '需要悬浮窗权限',
            '桌面歌词要显示在其他应用之上。请在弹出的系统设置里允许「显示在其他应用上层」，回到 App 后会自动开启。',
          );
        }
      })
      .catch(() => undefined);
  };

  // 播放页左侧浮动按钮：音色（原声/流行/古典/金属/人声/重低音/清亮），选中即生效
  const onSelectTone = (id: TonePresetId) => {
    setTonePresetState(id);
    setTonePreset(id)
      .then(applied => {
        if (!applied && id !== 'off') {
          ToastAndroid.show('当前设备不支持音效', ToastAndroid.SHORT);
        }
      })
      .catch(() => undefined);
  };

  // 小屏竖屏时压缩各处纵向间距：480dp 高的屏幕上默认间距会把底部动作栏顶出屏幕
  const compact = !isLandscape && height < 620;
  const gapInfo = compact ? 10 : 18;
  const gapControls = compact ? 8 : 14;
  const gapSecondary = compact ? 8 : 16;

  const baseCover = useMemo(() => {
    if (isLandscape) {
      return Math.max(120, Math.min(260, height * 0.62));
    }
    return Math.max(150, Math.min(width * 0.62, height - 380, 250));
  }, [isLandscape, width, height]);

  // 小屏竖屏：用实测的剩余空间决定封面大小（128~baseCover），一屏放得下就不滚动
  const fittedCover =
    bodyHeight > 0 && fixedHeight > 0
      ? Math.max(96, Math.min(baseCover, bodyHeight - fixedHeight - gapInfo - 10))
      : null;
  const coverSize = !isLandscape && fittedCover != null ? fittedCover : baseCover;

  useEffect(() => {
    // 分辨率/横竖屏切换后重新测量
    setBodyHeight(0);
    setFixedHeight(0);
  }, [width, height, isLandscape]);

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
  const sleepActive = !!sleepTimer || sleepStopPending;
  const sleepLabel = sleepStopPending
    ? '播完本曲停止'
    : sleepTimer
    ? `定时 ${formatCountdown(sleepRemainingSec ?? 0)}`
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
      <BufferingHint alignLeft={isLandscape} />
    </>
  );

  const seekBlock = (
    <ProgressBlock
      fallbackDurationMs={currentSong.durationMs}
      errorMessage={errorMessage}
      onSeek={seekTo}
      dark
      compact={compact}
    />
  );

  const cycleMode = () => {
    const nextMode =
      PLAY_MODE_CYCLE[(PLAY_MODE_CYCLE.indexOf(playMode) + 1) % PLAY_MODE_CYCLE.length];
    setPlayMode(nextMode);
  };

  const controls = (
    <View style={[styles.controls, {marginTop: gapControls}]}>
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
          onPress={() => prev()}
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
          onPress={() => setQueueOpen(true)}
          hitSlop={6}
          accessibilityLabel="播放队列"
        />
      </View>
    </View>
  );

  const secondary = (
    <View style={[styles.secondary, {marginTop: gapSecondary}]}>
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
        onPress={() => setFavoritesOpen(true)}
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
        {/* 返回主页：直接弹回导航栈根部，避免在栈里再压入一个 Tabs 造成返回键回退到歌单 */}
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
              <Cover uri={currentSong.albumArtUri} size={baseCover} />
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
        // 竖屏：封面大小按实测剩余空间自适应（小屏会自动缩小），
        // 正常情况下整页一屏放得下、不会滚动；万一极端小屏仍溢出，ScrollView 保证内容可滚动到。
        <ScrollView
          style={styles.portraitScroll}
          contentContainerStyle={[
            styles.portraitContent,
            {paddingBottom: 10 + insets.bottom},
          ]}
          showsVerticalScrollIndicator={false}
          onLayout={event => setBodyHeight(Math.round(event.nativeEvent.layout.height))}>
          <Pressable
            onPress={coverPress}
            disabled={!coverPress}
            accessibilityRole={coverPress ? 'button' : undefined}
            accessibilityLabel="查看歌词">
            <Cover uri={currentSong.albumArtUri} size={coverSize} />
          </Pressable>
          <View
            style={styles.portraitFixed}
            onLayout={event => setFixedHeight(Math.round(event.nativeEvent.layout.height))}>
            <View style={[styles.portraitInfo, {marginTop: gapInfo}]}>{infoBlock}</View>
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
        </ScrollView>
      )}

      {/* 浮动歌词按钮：右侧垂直居中，距屏幕右边缘 2% 宽度，点一下开关桌面歌词。
          必须渲染在内容之后（同级中后者在上层），否则会被整块 ScrollView 盖住收不到点击 */}
      <Pressable
        onPress={onToggleDesktopLyrics}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={desktopLyricsOn ? '关闭桌面歌词' : '开启桌面歌词'}
        style={({pressed}) => [
          styles.floatingLyrics,
          {
            right: Math.round(width * 0.02),
            backgroundColor: desktopLyricsOn ? colors.accent : colors.surface,
            borderColor: desktopLyricsOn ? colors.accent : colors.border,
            opacity: pressed ? 0.8 : 1,
          },
        ]}>
        <Text
          style={{
            color: desktopLyricsOn ? colors.onAccent : colors.accent,
            fontSize: fs(17),
            fontWeight: '800',
          }}>
          词
        </Text>
      </Pressable>

      {/* 浮动音色按钮：与「词」按钮左右对称，距屏幕左边缘 2% 宽度，
          点一下弹音色选择（原声 / 流行 / 古典 / 金属 / 人声 / 重低音 / 清亮），选中即生效 */}
      <Pressable
        onPress={() => setToneSheet(true)}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel={`音色：${toneLabel(tonePreset)}`}
        style={({pressed}) => [
          styles.floatingLyrics,
          {
            left: Math.round(width * 0.02),
            backgroundColor:
              tonePreset !== 'off' ? colors.accent : colors.surface,
            borderColor: tonePreset !== 'off' ? colors.accent : colors.border,
            opacity: pressed ? 0.8 : 1,
          },
        ]}>
        <Text
          style={{
            color: tonePreset !== 'off' ? colors.onAccent : colors.accent,
            fontSize: fs(17),
            fontWeight: '800',
          }}>
          音
        </Text>
      </Pressable>

      <PlaylistPickerModal
        visible={pickerOpen}
        playlists={playlists}
        songTitle={currentSong.title}
        songId={currentSong.id}
        onPick={playlistId => {
          const target = playlists.find(item => item.id === playlistId);
          const result = addToPlaylist(playlistId, [currentSong.id]);
          setPickerOpen(false);
          ToastAndroid.show(
            playlistAddMessage(target?.name ?? '歌单', result),
            ToastAndroid.SHORT,
          );
        }}
        onCreateAndAdd={name => {
          const {playlist, added} = createPlaylistWithSongs(name, [
            currentSong.id,
          ]);
          setPickerOpen(false);
          ToastAndroid.show(
            playlistAddMessage(playlist.name, {added}),
            ToastAndroid.SHORT,
          );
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

      <ToneModal
        visible={toneSheet}
        current={tonePreset}
        onSelect={onSelectTone}
        onClose={() => setToneSheet(false)}
      />

      {/* 两个独立抽屉：收藏夹、播放队列。只盖在播放页上，不再往导航栈里推页面 */}
      <PlayerDrawer
        visible={favoritesOpen}
        title="我的收藏"
        subtitle={`${formatCount(favoriteSongs.length)} 首 · ${formatDurationHuman(
          totalDurationMs(favoriteSongs),
        )}`}
        onClose={closeFavoritesDrawer}
        headerRight={
          favoriteSongs.length > 0 ? (
            <View style={{flexDirection: 'row', alignItems: 'center', gap: 4}}>
              <IconButton
                icon={searchIcon}
                onPress={() => setFavoritesSearchOpen(open => !open)}
                size={36}
                active={favoritesSearchOpen}
                accessibilityLabel="搜索收藏"
              />
              <Pressable
                onPress={() => {
                  playQueue(favoriteSongs, 0, '我的收藏');
                  closeFavoritesDrawer();
                }}
                style={({pressed}) => ({
                  backgroundColor: colors.accent,
                  opacity: pressed ? 0.85 : 1,
                  borderRadius: 999,
                  paddingHorizontal: 12,
                  paddingVertical: 8,
                })}>
                <Text
                  style={{color: colors.onAccent, fontWeight: '800', fontSize: fs(12)}}>
                  ▶ 播放全部
                </Text>
              </Pressable>
            </View>
          ) : undefined
        }>
        <FavoritesPanel
          active={favoritesOpen}
          searchOpen={favoritesSearchOpen}
          onRequestCloseSearch={() => setFavoritesSearchOpen(false)}
          onPlay={index => {
            playQueue(favoriteSongs, index, '我的收藏');
            closeFavoritesDrawer();
          }}
        />
      </PlayerDrawer>

      <PlayerDrawer
        visible={queueOpen}
        title="播放队列"
        subtitle={`共 ${queue.length} 首`}
        onClose={closeQueueDrawer}
        headerRight={
          queue.length > 0 ? (
            <View style={{flexDirection: 'row', alignItems: 'center', gap: 4}}>
              <IconButton
                icon={searchIcon}
                onPress={() => setQueueSearchOpen(open => !open)}
                size={36}
                active={queueSearchOpen}
                accessibilityLabel="搜索队列"
              />
              <Pressable
                onPress={confirmClearQueue}
                style={({pressed}) => ({
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: colors.border,
                  backgroundColor: pressed ? colors.surfaceHigh : 'transparent',
                  borderRadius: 999,
                  paddingHorizontal: 12,
                  paddingVertical: 7,
                })}>
                <Text style={{color: colors.textDim, fontSize: fs(12)}}>
                  清空队列
                </Text>
              </Pressable>
            </View>
          ) : undefined
        }>
        <QueuePanel
          active={queueOpen}
          searchOpen={queueSearchOpen}
          onRequestCloseSearch={() => setQueueSearchOpen(false)}
          onPlay={index => {
            playQueue(queue, index, '播放队列');
            closeQueueDrawer();
          }}
        />
      </PlayerDrawer>
    </Screen>
  );
}

/**
 * 缓冲提示单独订阅：出现/消失不再重排播放页（固定高度槽位 + 400ms 防抖），
 * 避免拖动进度条时「缓冲中…」反复出现导致布局抖动。
 */
function BufferingHint({alignLeft}: {alignLeft?: boolean}) {
  const {buffering} = usePlayer();
  const {colors, fs} = useTheme();
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!buffering) {
      setVisible(false);
      return;
    }
    const timer = setTimeout(() => setVisible(true), 400);
    return () => clearTimeout(timer);
  }, [buffering]);
  return (
    <View
      style={{
        height: Math.round(fs(11) * 1.6),
        marginTop: 2,
        justifyContent: 'center',
        alignItems: alignLeft ? 'flex-start' : 'center',
        width: '100%',
      }}>
      {visible ? (
        <Text style={{color: colors.textFaint, fontSize: fs(11)}}>缓冲中…</Text>
      ) : null}
    </View>
  );
}

/**
 * 进度条单独成组件：只有它订阅 usePlayerProgress，
 * 播放页其余部分（封面/标题/按钮）不再每 500ms 跟着重渲染。
 */
function ProgressBlock({
  fallbackDurationMs,
  errorMessage,
  onSeek,
  dark,
  compact,
}: {
  fallbackDurationMs: number;
  errorMessage: string | null;
  onSeek: (ms: number) => void;
  dark?: boolean;
  compact?: boolean;
}) {
  const {colors, fs} = useTheme();
  const {positionMs, durationMs} = usePlayerProgress();
  return (
    <View style={{marginTop: compact ? 10 : 18, width: '100%'}}>
      <SeekBar
        positionMs={positionMs}
        durationMs={durationMs || fallbackDurationMs}
        onSeek={onSeek}
        dark={dark}
      />
      {errorMessage ? (
        <Text
          style={{color: colors.danger, fontSize: fs(12), marginTop: 8, textAlign: 'center'}}>
          {errorMessage}
        </Text>
      ) : null}
    </View>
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
  portraitScroll: {
    flex: 1,
    width: '100%',
  },
  portraitContent: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 22,
    paddingBottom: 10,
  },
  portraitFixed: {
    width: '100%',
    alignItems: 'center',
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
  // 播放页浮动歌词按钮：右侧垂直居中（top 50% 再上移半个按钮高），位置由 JSX 里的 right 计算
  floatingLyrics: {
    position: 'absolute',
    top: '50%',
    marginTop: -24,
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    shadowColor: '#000000',
    shadowOpacity: 0.18,
    shadowRadius: 8,
    shadowOffset: {width: 0, height: 2},
  },
});
