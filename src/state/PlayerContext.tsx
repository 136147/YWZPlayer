import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {AppState, StyleSheet, View} from 'react-native';
import Video, {
  type OnBufferData,
  type OnLoadData,
  type OnProgressData,
  type VideoRef,
} from 'react-native-video';

import type {
  PlayMode,
  RepeatMode,
  SavedPlayback,
  SleepTimer,
  Song,
} from '../types';
import {
  buildPlaybackOrder,
  nextOrderPosition,
  playbackFlagsOf,
  playModeOf,
  positionOf,
  prevOrderPosition,
} from '../utils/queue';
import {loadPlayback, savePlayback} from '../services/storage';
import {
  ensureNotificationPermission,
  hideMediaNotification,
  subscribeMediaActions,
  updateMediaNotification,
} from '../services/mediaNotification';
import {useLibrary} from './LibraryContext';

const MAX_SLEEP_MINUTES = 6 * 60;

interface PlayerContextValue {
  queue: Song[];
  currentSong: Song | null;
  isPlaying: boolean;
  /** 四合一播放模式：随机 / 顺序 / 列表循环 / 单曲循环 */
  playMode: PlayMode;
  sleepTimer: SleepTimer | null;
  sleepRemainingSec: number | null;
  /**
   * 倒计时已到点、正在等当前歌曲自然播完再暂停（不打断本曲）。
   * 用户要求：定时结束后若歌曲没播完，播完再停。
   */
  sleepStopPending: boolean;
  /** 是否开启「播放完当前歌曲后关闭」，与倒计时相互独立、可同时生效 */
  stopAfterTrack: boolean;
  buffering: boolean;
  errorMessage: string | null;
  playQueue: (songs: Song[], startIndex: number, label?: string) => void;
  playSong: (song: Song, context?: Song[], label?: string) => void;
  togglePlay: () => void;
  play: () => void;
  pause: () => void;
  next: (auto?: boolean) => void;
  prev: () => void;
  seekTo: (ms: number) => void;
  setPlayMode: (mode: PlayMode) => void;
  /** 设置倒计时睡眠定时（1..360 分钟），传 null 清除 */
  setSleepTimer: (minutes: number | null) => void;
  /** 是否「播完当前歌曲后关闭」 */
  setStopAfterTrack: (enabled: boolean) => void;
  clearSleepTimer: () => void;
  removeFromQueue: (queueIndex: number) => void;
  moveQueueItem: (from: number, to: number) => void;
  clearPlayback: () => void;
  /** 本次启动按「续播上次播放」自动进入播放状态（App 层据此自动跳播放页） */
  autoResumed: boolean;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);

/**
 * 播放进度（每 500ms 更新）单独拆一个 context。
 *
 * 拆分原因：进度以前和「队列 / 播放状态 / 控制方法」放在同一个 value 里，
 * 于是 `progressUpdateInterval={500}` 每 500ms 就让所有 usePlayer 消费者
 * （常驻 MiniPlayer + 6 个列表页）全部重渲染一次。现在 usePlayer 不再包含
 * 进度，只有真正画进度条 / 歌词高亮的组件用 usePlayerProgress 订阅。
 */
export interface PlayerProgressValue {
  positionMs: number;
  durationMs: number;
}

const PlayerProgressContext = createContext<PlayerProgressValue | null>(null);

export function PlayerProvider({children}: {children: React.ReactNode}) {
  const {hydrated, songById, settings} = useLibrary();
  const videoRef = useRef<VideoRef>(null);
  const pendingSeekRef = useRef<number | null>(null);
  const resumedRef = useRef(false);
  const [autoResumed, setAutoResumed] = useState(false);

  const [queue, setQueue] = useState<Song[]>([]);
  const [order, setOrder] = useState<number[]>([]);
  const [orderPos, setOrderPos] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [contextLabel, setContextLabel] = useState('');
  const [positionMs, setPositionMs] = useState(0);
  const [durationMs, setDurationMs] = useState(0);
  const [repeat, setRepeat] = useState<RepeatMode>('off');
  const [shuffle, setShuffle] = useState(false);
  const [sleepTimer, setSleepTimerState] = useState<SleepTimer | null>(null);
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(null);
  const [sleepStopPending, setSleepStopPending] = useState(false);
  const [stopAfterTrack, setStopAfterTrackState] = useState(false);
  const [buffering, setBuffering] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const currentQueueIndex = order.length > 0 ? order[orderPos] : -1;
  const currentSong = currentQueueIndex >= 0 ? queue[currentQueueIndex] ?? null : null;
  const playMode = playModeOf(shuffle, repeat);

  // 恢复上次播放（暂停状态，等待用户点击继续）
  useEffect(() => {
    if (!hydrated || resumedRef.current) {
      return;
    }
    resumedRef.current = true;
    if (!settings.resumeLastPlayback) {
      return;
    }
    (async () => {
      const saved: SavedPlayback | null = await loadPlayback();
      if (!saved) {
        return;
      }
      const restored = saved.songIds
        .map(id => songById.get(id))
        .filter((song): song is Song => !!song);
      if (restored.length === 0) {
        return;
      }
      const index = Math.min(Math.max(0, saved.index), restored.length - 1);
      const restoredOrder = buildPlaybackOrder(restored.length, index, saved.shuffle);
      setQueue(restored);
      setOrder(restoredOrder);
      setOrderPos(positionOf(restoredOrder, index));
      setShuffle(saved.shuffle);
      setRepeat(saved.repeat);
      setDurationMs(restored[index].durationMs);
      // 续播时回溯 2 秒：避免上次退出点正好卡在切歌/尾音上，不足 2 秒则从头开始
      const restoredPositionMs = Math.max(0, (saved.positionMs ?? 0) - 2000);
      pendingSeekRef.current = restoredPositionMs;
      setPositionMs(restoredPositionMs);
      setContextLabel(saved.contextLabel || '上次播放');
      // 退出时正在播放的，重开直接续播；否则保持暂停等待用户点击
      setIsPlaying(saved.playing === true);
      setAutoResumed(saved.playing === true);
    })().catch(error => {
      console.warn('[YWZPlayer] 恢复播放失败', error);
    });
  }, [hydrated, settings.resumeLastPlayback, songById]);

  // 播放进度/队列状态持久化（防抖 1.2s，避免频繁写盘）
  useEffect(() => {
    if (!resumedRef.current || queue.length === 0) {
      return;
    }
    const timer = setTimeout(() => {
      savePlayback({
        songIds: queue.map(song => song.id),
        index: order.length > 0 ? order[orderPos] ?? 0 : 0,
        positionMs,
        shuffle,
        repeat,
        playing: isPlaying,
        contextLabel,
        updatedAt: Date.now(),
      });
    }, 1200);
    return () => clearTimeout(timer);
  }, [queue, order, orderPos, positionMs, shuffle, repeat, isPlaying, contextLabel]);

  // 退到后台/被系统回收前立即落盘（不等 1.2s 防抖，避免杀进程丢进度）
  const persistNowRef = useRef<() => void>(() => {});
  persistNowRef.current = () => {
    if (!resumedRef.current || queue.length === 0) {
      return;
    }
    savePlayback({
      songIds: queue.map(song => song.id),
      index: order.length > 0 ? order[orderPos] ?? 0 : 0,
      positionMs,
      shuffle,
      repeat,
      playing: isPlaying,
      contextLabel,
      updatedAt: Date.now(),
    });
  };
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background' || state === 'inactive') {
        persistNowRef.current();
      }
    });
    return () => subscription.remove();
  }, []);

  const playQueue = useCallback(
    (songs: Song[], startIndex: number, label?: string) => {
      if (songs.length === 0) {
        return;
      }
      const safeIndex = Math.min(Math.max(0, startIndex), songs.length - 1);
      const nextOrder = buildPlaybackOrder(songs.length, safeIndex, shuffle);
      pendingSeekRef.current = 0;
      setErrorMessage(null);
      setQueue(songs);
      setOrder(nextOrder);
      setOrderPos(positionOf(nextOrder, safeIndex));
      setPositionMs(0);
      setDurationMs(songs[safeIndex].durationMs);
      setIsPlaying(true);
      setContextLabel(label ?? '');
      // 用户主动点播新歌：取消「启动续播后跳播放页」的资格
      setAutoResumed(false);
    },
    [shuffle],
  );

  const playSong = useCallback(
    (song: Song, context?: Song[], label?: string) => {
      const list = context && context.length > 0 ? context : [song];
      const index = Math.max(0, list.findIndex(item => item.id === song.id));
      playQueue(list, index, label);
    },
    [playQueue],
  );

  const play = useCallback(() => {
    if (queue.length === 0) {
      return;
    }
    setIsPlaying(true);
  }, [queue.length]);

  const pause = useCallback(() => {
    setIsPlaying(false);
    // 手动暂停视为用户接管：睡眠定时「等本曲播完」不再有意义
    setSleepStopPending(false);
  }, []);
  const togglePlay = useCallback(() => {
    if (queue.length === 0) {
      return;
    }
    if (isPlaying) {
      setSleepStopPending(false);
    }
    setIsPlaying(previous => !previous);
  }, [isPlaying, queue.length]);

  const seekTo = useCallback((ms: number) => {
    const clamped = Math.max(0, ms);
    setPositionMs(clamped);
    const video = videoRef.current;
    if (video) {
      video.seek(clamped / 1000);
      pendingSeekRef.current = null;
    } else {
      pendingSeekRef.current = clamped;
    }
  }, []);

  const next = useCallback(
    (auto: boolean = false) => {
      if (order.length === 0) {
        return;
      }
      const pos = nextOrderPosition(order.length, orderPos, repeat, auto);
      if (pos < 0) {
        setIsPlaying(false);
        setPositionMs(durationMs || 0);
        return;
      }
      if (pos === orderPos) {
        // 单曲循环：回到开头
        seekTo(0);
        setIsPlaying(true);
        return;
      }
      setOrderPos(pos);
      setPositionMs(0);
      setIsPlaying(true);
    },
    [durationMs, order.length, orderPos, repeat, seekTo],
  );

  const prev = useCallback(() => {
    if (order.length === 0) {
      return;
    }
    const pos = prevOrderPosition(order.length, orderPos, repeat);
    if (pos === orderPos) {
      // 列表头部且非循环：回到本曲开头
      seekTo(0);
      return;
    }
    setOrderPos(pos);
    setPositionMs(0);
    setIsPlaying(true);
  }, [order.length, orderPos, repeat, seekTo]);

  /** 四合一播放模式：把随机/顺序/循环/单曲循环收敛成一个入口 */
  const setPlayMode = useCallback(
    (mode: PlayMode) => {
      const flags = playbackFlagsOf(mode);
      const currentIndex = order.length > 0 ? order[orderPos] ?? 0 : 0;
      if (order.length === 0) {
        setShuffle(flags.shuffle);
        setRepeat(flags.repeat);
        return;
      }
      const nextOrder = buildPlaybackOrder(order.length, currentIndex, flags.shuffle);
      setShuffle(flags.shuffle);
      setRepeat(flags.repeat);
      setOrder(nextOrder);
      setOrderPos(flags.shuffle ? 0 : positionOf(nextOrder, currentIndex));
    },
    [order, orderPos],
  );

  // 倒计时读秒时要读到最新播放状态，用 ref 避免每秒重建 interval
  const sleepTickRef = useRef({playing: false, hasSong: false});
  sleepTickRef.current = {playing: isPlaying, hasSong: !!currentSong};

  // 睡眠定时：倒计时每秒刷新。
  // 到点后不立刻暂停 —— 若当前歌曲还在播放，置 pending，等本曲自然播完由 onEnd 停；
  // 没在播（已暂停 / 没有歌曲）才直接停。用户要求「定时结束后播完当前歌曲再停」。
  useEffect(() => {
    if (!sleepTimer) {
      setSleepRemainingSec(null);
      return;
    }
    const endAt = sleepTimer.endAt;
    const tick = () => {
      const remaining = Math.max(0, Math.round((endAt - Date.now()) / 1000));
      setSleepRemainingSec(remaining);
      if (remaining > 0) {
        return;
      }
      setSleepTimerState(null);
      const {playing, hasSong} = sleepTickRef.current;
      if (playing && hasSong) {
        setSleepStopPending(true);
      } else {
        setSleepStopPending(false);
        setIsPlaying(false);
        setSleepRemainingSec(null);
      }
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [sleepTimer]);

  const setSleepTimer = useCallback((minutes: number | null) => {
    if (minutes === null || !Number.isFinite(minutes) || minutes <= 0) {
      setSleepTimerState(null);
      setSleepRemainingSec(null);
      return;
    }
    const safeMinutes = Math.min(MAX_SLEEP_MINUTES, Math.round(minutes));
    setSleepStopPending(false);
    setSleepTimerState({
      minutes: safeMinutes,
      endAt: Date.now() + safeMinutes * 60_000,
    });
  }, []);

  const setStopAfterTrack = useCallback((enabled: boolean) => {
    setStopAfterTrackState(enabled);
  }, []);

  const clearSleepTimer = useCallback(() => {
    setSleepTimerState(null);
    setSleepRemainingSec(null);
    setSleepStopPending(false);
  }, []);

  const removeFromQueue = useCallback(
    (queueIndex: number) => {
      if (queueIndex < 0 || queueIndex >= queue.length) {
        return;
      }
      if (queue.length <= 1) {
        setQueue([]);
        setOrder([]);
        setOrderPos(0);
        setIsPlaying(false);
        setPositionMs(0);
        setSleepStopPending(false);
        return;
      }
      const removingCurrent = order[orderPos] === queueIndex;
      const nextQueue = queue.filter((_, index) => index !== queueIndex);
      const nextOrder = order
        .filter(index => index !== queueIndex)
        .map(index => (index > queueIndex ? index - 1 : index));
      let nextPos = orderPos;
      if (removingCurrent) {
        nextPos = Math.min(orderPos, nextOrder.length - 1);
      } else if (order[orderPos] > queueIndex) {
        nextPos = orderPos - 1;
      }
      setQueue(nextQueue);
      setOrder(nextOrder);
      setOrderPos(Math.max(0, nextPos));
      if (removingCurrent) {
        setPositionMs(0);
      }
    },
    [order, orderPos, queue],
  );

  const moveQueueItem = useCallback(
    (from: number, to: number) => {
      if (
        from === to ||
        from < 0 ||
        to < 0 ||
        from >= queue.length ||
        to >= queue.length
      ) {
        return;
      }
      const nextQueue = [...queue];
      const [moved] = nextQueue.splice(from, 1);
      nextQueue.splice(to, 0, moved);
      const currentIndex = order[orderPos] ?? 0;
      const songChanging = currentIndex === from;
      const newCurrentIndex = songChanging
        ? to
        : currentIndex > from && currentIndex <= to
        ? currentIndex - 1
        : currentIndex < from && currentIndex >= to
        ? currentIndex + 1
        : currentIndex;
      const naturalOrder = Array.from({length: nextQueue.length}, (_, i) => i);
      setQueue(nextQueue);
      setOrder(naturalOrder);
      setOrderPos(positionOf(naturalOrder, newCurrentIndex));
      if (songChanging) {
        setPositionMs(0);
      }
    },
    [order, orderPos, queue],
  );

  const clearPlayback = useCallback(() => {
    setQueue([]);
    setOrder([]);
    setOrderPos(0);
    setIsPlaying(false);
    setPositionMs(0);
    setDurationMs(0);
    setErrorMessage(null);
    setSleepStopPending(false);
    setSleepTimerState(null);
    setSleepRemainingSec(null);
    savePlayback({
      songIds: [],
      index: 0,
      positionMs: 0,
      shuffle,
      repeat,
      playing: false,
      contextLabel: '',
      updatedAt: Date.now(),
    });
  }, [repeat, shuffle]);

  const onLoad = useCallback((data: OnLoadData) => {
    setDurationMs(Math.max(0, Math.round(data.duration * 1000)));
    if (pendingSeekRef.current != null) {
      const target = pendingSeekRef.current;
      pendingSeekRef.current = null;
      if (target > 0) {
        videoRef.current?.seek(target / 1000);
        setPositionMs(target);
      }
    }
  }, []);

  const onProgress = useCallback((data: OnProgressData) => {
    setPositionMs(Math.round(data.currentTime * 1000));
    if (!durationMs && data.playableDuration > 0) {
      setDurationMs(Math.round(data.playableDuration * 1000));
    }
  }, [durationMs]);

  const onEnd = useCallback(() => {
    // 睡眠定时到点后的收尾：等本曲自然播完再暂停，不切下一首
    if (sleepStopPending) {
      setIsPlaying(false);
      setSleepStopPending(false);
      setSleepTimerState(null);
      setSleepRemainingSec(null);
      // 若同时开了「播完关闭」，本次停止同样满足它，一并复位
      setStopAfterTrackState(false);
      setPositionMs(durationMs || positionMs);
      return;
    }
    // 「播完当前歌曲后关闭」：本曲播完即暂停，不切下一首；倒计时定时保持不动
    if (stopAfterTrack) {
      setIsPlaying(false);
      setStopAfterTrackState(false);
      setPositionMs(durationMs || positionMs);
      return;
    }
    next(true);
  }, [durationMs, next, positionMs, sleepStopPending, stopAfterTrack]);

  const onBuffer = useCallback((data: OnBufferData) => {
    setBuffering(!!data.isBuffering);
  }, []);

  const onError = useCallback((event: {error?: {errorString?: string}}) => {
    setErrorMessage(event?.error?.errorString ?? '播放失败：文件不可访问或格式不支持');
    setIsPlaying(false);
  }, []);

  // 通知栏 / 锁屏媒体控制：把按钮动作转给播放器
  const mediaActionsRef = useRef({togglePlay, play, pause, next, prev, clearPlayback});
  useEffect(() => {
    mediaActionsRef.current = {togglePlay, play, pause, next, prev, clearPlayback};
  }, [togglePlay, play, pause, next, prev, clearPlayback]);

  useEffect(() => {
    const unsubscribe = subscribeMediaActions(action => {
      switch (action) {
        case 'play':
          mediaActionsRef.current.play();
          break;
        case 'pause':
          mediaActionsRef.current.pause();
          break;
        case 'toggle':
          mediaActionsRef.current.togglePlay();
          break;
        case 'next':
          mediaActionsRef.current.next(false);
          break;
        case 'prev':
          mediaActionsRef.current.prev();
          break;
        case 'stop':
          mediaActionsRef.current.clearPlayback();
          break;
      }
    });
    return unsubscribe;
  }, []);

  // 同步当前歌曲到通知栏（切歌、播放/暂停、时长变化时刷新）
  const positionRef = useRef(0);
  positionRef.current = positionMs;
  useEffect(() => {
    if (!currentSong) {
      hideMediaNotification();
      return;
    }
    let cancelled = false;
    ensureNotificationPermission().then(() => {
      if (cancelled) {
        return;
      }
      updateMediaNotification({
        title: currentSong.title,
        artist: currentSong.artist,
        album: currentSong.album,
        artworkUri: currentSong.albumArtUri ?? null,
        isPlaying,
        positionMs: positionRef.current,
        durationMs,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [currentSong, isPlaying, durationMs]);

  useEffect(() => () => hideMediaNotification(), []);

  const value = useMemo<PlayerContextValue>(
    () => ({
      queue,
      currentSong,
      isPlaying,
      playMode,
      sleepTimer,
      sleepRemainingSec,
      sleepStopPending,
      stopAfterTrack,
      buffering,
      errorMessage,
      playQueue,
      playSong,
      togglePlay,
      play,
      pause,
      next,
      prev,
      seekTo,
      setPlayMode,
      setSleepTimer,
      setStopAfterTrack,
      clearSleepTimer,
      removeFromQueue,
      moveQueueItem,
      clearPlayback,
      autoResumed,
    }),
    [
      queue,
      autoResumed,
      currentSong,
      isPlaying,
      playMode,
      sleepTimer,
      sleepRemainingSec,
      sleepStopPending,
      stopAfterTrack,
      buffering,
      errorMessage,
      playQueue,
      playSong,
      togglePlay,
      play,
      pause,
      next,
      prev,
      seekTo,
      setPlayMode,
      setSleepTimer,
      setStopAfterTrack,
      clearSleepTimer,
      removeFromQueue,
      moveQueueItem,
      clearPlayback,
    ],
  );

  const progressValue = useMemo<PlayerProgressValue>(
    () => ({positionMs, durationMs}),
    [positionMs, durationMs],
  );

  return (
    <PlayerContext.Provider value={value}>
      <PlayerProgressContext.Provider value={progressValue}>
        {children}
      </PlayerProgressContext.Provider>
      {currentSong ? (
        <View pointerEvents="none" style={styles.hidden}>
          <Video
            ref={videoRef}
            source={{uri: currentSong.uri}}
            paused={!isPlaying}
            playInBackground
            repeat={repeat === 'one'}
            progressUpdateInterval={500}
            onLoad={onLoad}
            onProgress={onProgress}
            onEnd={onEnd}
            onBuffer={onBuffer}
            onError={onError}
            style={styles.hiddenVideo}
          />
        </View>
      ) : null}
    </PlayerContext.Provider>
  );
}

const styles = StyleSheet.create({
  hidden: {
    position: 'absolute',
    width: 1,
    height: 1,
    opacity: 0,
  },
  hiddenVideo: {
    width: 1,
    height: 1,
  },
});

export function usePlayer(): PlayerContextValue {
  const context = useContext(PlayerContext);
  if (!context) {
    throw new Error('usePlayer 必须在 PlayerProvider 内使用');
  }
  return context;
}

/** 订阅播放进度（约 500ms 一次）。只需要进度的组件用它，别拖累 usePlayer。 */
export function usePlayerProgress(): PlayerProgressValue {
  const context = useContext(PlayerProgressContext);
  if (!context) {
    throw new Error('usePlayerProgress 必须在 PlayerProvider 内使用');
  }
  return context;
}
