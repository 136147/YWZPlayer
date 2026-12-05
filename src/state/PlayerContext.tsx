import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {AppState, DeviceEventEmitter, StyleSheet, View} from 'react-native';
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
  getNativePlaybackState,
  hideMediaNotification,
  subscribeMediaActions,
  subscribeNativePlaybackState,
  switchSourceNative,
  updateMediaNotification,
  updateMediaProgress,
} from '../services/mediaNotification';
import {diag} from '../services/diag';
import {writePlaybackMirror} from '../services/playbackMirror';
import {
  BG_SWITCH_RETRY_MS,
  BG_SWITCH_TRAILING_MS,
  decideNativeAdopt,
  resolveRestoreIndex,
  shouldCoalesceBgSwitch,
} from './bgSwitch';
import {useLibrary} from './LibraryContext';

const MAX_SLEEP_MINUTES = 6 * 60;

interface PlayerContextValue {
  queue: Song[];
  currentSong: Song | null;
  isPlaying: boolean;
  /** 四合一播放模式：随…/ 顺序 / 列表循环 / 单曲循环 */
  playMode: PlayMode;
  sleepTimer: SleepTimer | null;
  sleepRemainingSec: number | null;
  /**
   * 倒计时已到点、正在等当前歌曲自然播完再暂停（不打断本曲）
   * 用户要求：定时结束后若歌曲没播完，播完再停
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
  /** 设置倒计时睡眠定时（1..360 分钟），…null 清除 */
  setSleepTimer: (minutes: number | null) => void;
  /** 是否「播完当前歌曲后关闭…*/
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
 * 播放进度（每 500ms 更新）单独拆一…context… *
 * 拆分原因：进度以前和「队…/ 播放状…/ 控制方法」放在同一…value 里，
 * 于是 `progressUpdateInterval={500}` …500ms 就让所…usePlayer 消费… * （常…MiniPlayer + 6 个列表页）全部重渲染一次。现…usePlayer 不再包含
 * 进度，只有真正画进度…/ 歌词高亮的组件用 usePlayerProgress 订阅… */
export interface PlayerProgressValue {
  positionMs: number;
  durationMs: number;
}

const PlayerProgressContext = createContext<PlayerProgressValue | null>(null);

// 恢复上次播放只允许执行一次：Provider 因主题/语言切换重建时，
// 不能把已经播到一半的进度重新拉回上次退出点（表现为「突然从头/从旧位置再来一遍」）
let restoreClaimed = false;

export function PlayerProvider({children}: {children: React.ReactNode}) {
  const {hydrated, songById, settings} = useLibrary();
  const videoRef = useRef<VideoRef>(null);
  const pendingSeekRef = useRef<number | null>(null);
  const resumedRef = useRef(false);
  // 本曲是否已经播完并停在末尾（此时按播放应推进到下一首，而不是原地恢复）
  const endedRef = useRef(false);
  const nextRef = useRef<(auto?: boolean) => void>(() => {});
  const playFromEndRef = useRef<() => void>(() => {});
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
  // App 前后台状态：通知栏服务据此决定是否允许「延迟换源」兜底。
  // 旧实现只把状态写进 ref、没进依赖数组，前后台切换不会同步给原生，
  // 原生一直以为在后台 → 前台切歌/冷启动也会被 1.5s 后的兜底换源二次初始化。
  const [appState, setAppState] = useState<string>(AppState.currentState);
  // 后台换源真正发出去之后 +1：通知栏标题据此刷新，避免「标题跑在实际换源前面」。
  const [bgSyncSeq, setBgSyncSeq] = useState(0);

  // ---------------------------------------------------------------
  // 后台自动切歌守护
  // 上一曲播完时 react-native-video …STATE_ENDED …abandonAudioFocus…  // 换源后如果焦点被别的应用（或系统）抢走，原生 playWhenReady 会被…false…  // 通知栏已经切到下一首、进度条还在…PlaybackState 外推，但手机其实没出声…  // 这里切歌后主…resume() 重新申请音频焦点，并…4 秒内没有真实进度时重挂载播放器兜底…  // ---------------------------------------------------------------
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const durationMsRef = useRef(durationMs);
  durationMsRef.current = durationMs;
  const pendingAdvanceRef = useRef<number | null>(null);
  const advanceKickRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const advanceWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastProgressPushRef = useRef(0);
  // 诊断：后台播放问题排查（日志可在 设置 …导出诊断日志 取回
  const appStateRef = useRef<string>(AppState.currentState);
  appStateRef.current = appState;
  // 最近一次「手动/通知栏切歌」的时间：用来丢弃切歌瞬间旧曲残留的 onEnd，
  // 否则一次点击会推进两首（界面看起来就是同一个动作重复了一次）
  const manualNavAtRef = useRef(0);
  const fromEndRef = useRef(false);
  const lastEndAtRef = useRef(0);
  const lastDiagProgressRef = useRef(0);
  const diagSongRef = useRef<string>('');
  // 当前曲目 uri（给诊断与回前台对表用，避免闭包过期）
  const currentUriRef = useRef<string | null>(null);
  // 换歌检测：上一次真正落定的曲目 uri，用于在「切歌那一瞬间」作废旧曲的进度状态。
  const lastSongUriRef = useRef<string | null>(null);
  // 距最近一次换歌（自动续播/手动切歌都算）的时间戳：换源瞬间原生快照的进度还
  // 挂在上一首上（日志 23:54:25 快照 seek=196895 即上一首结束位置），不能拿来对表。
  const lastSourceSwitchAtRef = useRef(0);
  // 回前台后的「进度回退」守卫：拿到 active 时的进度；若播放器在几秒内从中途回到 0
  // （原生被重新 prepare 过一次），就把进度拨回原处，避免「进 App 从头开始」。
  const resumeGuardRef = useRef<{at: number; pos: number} | null>(null);
  // 曲目下标镜子：AppState 监听与「跟原生对表」逻辑（[] 依赖）里要用最新值
  const orderPosRef = useRef(orderPos);
  orderPosRef.current = orderPos;
  // 最近一次交给原生桥的后台换源 uri（同一首不重复打桥，避免反复 prepare）
  const bgSwapUriRef = useRef<string | null>(null);
  const bgSwapAtRef = useRef(0);
  const bgSwapPendingRef = useRef<string | null>(null);
  const bgSwapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const bgSwapRetryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 后台换源统一出口。放 ref 里是为了不让下面的 AppState 监听（[] 依赖）拿到过期闭包
  const bgSwapApplyRef = useRef<(uri: string) => void>(() => {});
  bgSwapApplyRef.current = uri => {
    if (bgSwapTimerRef.current) {
      clearTimeout(bgSwapTimerRef.current);
      bgSwapTimerRef.current = null;
    }
    bgSwapPendingRef.current = null;
    if (uri === bgSwapUriRef.current) {
      setBgSyncSeq(seq => seq + 1);
      return;
    }
    bgSwapUriRef.current = uri;
    bgSwapAtRef.current = Date.now();
    diag('nav', `bg-switch uri=${uri}`);
    switchSourceNative(uri);
    // 换源真的发出去之后才让通知栏标题跟上：否则 300ms 合并窗口里通知栏会先显示
    // 一首根本没播的歌（用户看到「通知栏是歌 A、实际在播歌 B」）。
    setBgSyncSeq(seq => seq + 1);
    // 原生桥拿不到 Activity 时会空转（此时 <Video source> 的提交又被系统挂起，
    // 补不回来），所以补一次；幂等——Source 相等时 RNV 不会重建播放器。
    if (bgSwapRetryRef.current) {
      clearTimeout(bgSwapRetryRef.current);
    }
    bgSwapRetryRef.current = setTimeout(() => {
      bgSwapRetryRef.current = null;
      if (appStateRef.current === 'active' || bgSwapUriRef.current !== uri) {
        return;
      }
      diag('nav', `bg-switch-retry uri=${uri}`);
      switchSourceNative(uri);
    }, BG_SWITCH_RETRY_MS);
  };
  // 后台手动切歌时，立刻让原生播放器换到目标曲（不先暂停）。
  // 后台 <Video> 的 source 提交会被系统挂起：不主动换源的话，旧曲会继续唱一两秒，
  // 表现就是「点了下一首，旧歌还在响」。前台不需要——前台提交即时。
  const bgSwitchRef = useRef<(orderPosition: number) => void>(() => {});
  bgSwitchRef.current = orderPosition => {
    const queueIndex = order[orderPosition];
    const song = queueIndex != null ? queue[queueIndex] : null;
    const uri = song?.uri;
    if (!uri) {
      return;
    }
    if (appStateRef.current === 'active') {
      // 前台交给 <Video source> 提交（唯一写入口在前台就是 React），
      // 服务端的曲目由通知同步 effect 的 applyState 跟上。
      return;
    }
    const now = Date.now();
    // 连点：只保留最后一次，安静 300ms 之后再换源，避免 ExoPlayer 被反复 prepare
    if (shouldCoalesceBgSwitch(now, bgSwapAtRef.current)) {
      bgSwapPendingRef.current = uri;
      if (bgSwapTimerRef.current) {
        clearTimeout(bgSwapTimerRef.current);
      }
      bgSwapTimerRef.current = setTimeout(() => {
        bgSwapTimerRef.current = null;
        const pending = bgSwapPendingRef.current;
        if (pending && appStateRef.current !== 'active') {
          bgSwapApplyRef.current(pending);
        }
      }, BG_SWITCH_TRAILING_MS);
      return;
    }
    bgSwapApplyRef.current(uri);
  };

  const clearAdvanceGuard = useCallback(() => {
    pendingAdvanceRef.current = null;
    if (advanceKickRef.current) {
      clearTimeout(advanceKickRef.current);
      advanceKickRef.current = null;
    }
    if (advanceWatchdogRef.current) {
      clearTimeout(advanceWatchdogRef.current);
      advanceWatchdogRef.current = null;
    }
  }, []);

  const armAdvanceGuard = useCallback(() => {
    clearAdvanceGuard();
    pendingAdvanceRef.current = Date.now();
    diag('advance:arm', `app=${appStateRef.current} song=${diagSongRef.current}`);
    advanceKickRef.current = setTimeout(() => {
      // 只在后台才主…resume：前…RNV 会自己播，这里若在用户刚点暂停后又调
      // resume()，表现就是「通知栏暂停不生效、按了又自己响
      if (isPlayingRef.current && appStateRef.current !== 'active') {
        diag('advance:kick', `app=${appStateRef.current} resume()`);
        videoRef.current?.resume?.();
      }
    }, 600);
    advanceWatchdogRef.current = setTimeout(() => {
      if (pendingAdvanceRef.current == null || !isPlayingRef.current) {
        return;
      }
      pendingAdvanceRef.current = null;
      diag('advance:watchdog', `no progress 4s app=${appStateRef.current}`);
      // 不再重挂载播放器：后台的换源兜底已交给原生服务，前台重建会让正在播的歌从头再来一
      if (appStateRef.current !== 'active') {
        videoRef.current?.resume?.();
      }
    }, 4000);
  }, [clearAdvanceGuard]);

  const pushMediaProgress = useCallback(
    (ms: number, force: boolean = false) => {
      const now = Date.now();
      if (!force && now - lastProgressPushRef.current < 800) {
        return;
      }
      lastProgressPushRef.current = now;
      updateMediaProgress(ms, durationMsRef.current, isPlayingRef.current);
    },
    [],
  );

  const currentQueueIndex = order.length > 0 ? order[orderPos] : -1;
  const currentSong = currentQueueIndex >= 0 ? queue[currentQueueIndex] ?? null : null;
  const playMode = playModeOf(shuffle, repeat);
  useEffect(() => {
    diagSongRef.current = currentSong ? `${currentSong.id}:${currentSong.title}` : '';
    diag('song', `now=${diagSongRef.current} playing=${isPlayingRef.current} app=${appStateRef.current}`);
  }, [currentSong]);

  // 换歌的那一帧作废旧曲残留的进度类状态：
  // - resumeGuard（回前台进度守卫）留着的话，新曲进度从 0 起来会被它 seek 回旧曲的位置
  //   （日志 23:55:26 resume-recover from=0 to=253322，新歌从 4:13 开始）；
  // - 同时记录换歌时刻，让 reconcileNative 在换源落定前不采纳原生快照的进度。
  useEffect(() => {
    const uri = currentSong?.uri ?? null;
    const previous = lastSongUriRef.current;
    lastSongUriRef.current = uri;
    if (uri && previous && uri !== previous) {
      lastSourceSwitchAtRef.current = Date.now();
      resumeGuardRef.current = null;
    }
  }, [currentSong]);

  // 恢复上次播放（暂停状态，等待用户点击继续
  useEffect(() => {
    if (!hydrated || resumedRef.current || restoreClaimed) {
      return;
    }
    resumedRef.current = true;
    restoreClaimed = true;
    if (!settings.resumeLastPlayback) {
      return;
    }
    (async () => {
      const saved: SavedPlayback | null = await loadPlayback();
      diag('restore', saved ? `saved ids=${saved.songIds.length} idx=${saved.index} playing=${saved.playing}` : 'none');
      if (!saved) {
        return;
      }
      const restored = saved.songIds
        .map(id => songById.get(id))
        .filter((song): song is Song => !!song);
      diag('restore', `restored=${restored.length} of ${saved.songIds.length} lib=${songById.size}`);
      if (restored.length === 0) {
        return;
      }
      // 优先按 songId 定位：saved.songIds 里若有对不上的歌，restored 会整体前移，
      // 只按 index 恢复就会落到相邻的那一首（「退出后保存的不是当时那首」）。
      const located = resolveRestoreIndex(restored, saved.index, saved.songId);
      const index = located.index;
      diag(
        'restore',
        `index=${index} via=${located.reason} savedIdx=${saved.index} songId=${saved.songId ?? '-'}`,
      );
      const restoredOrder = buildPlaybackOrder(restored.length, index, saved.shuffle);
      setQueue(restored);
      setOrder(restoredOrder);
      setOrderPos(positionOf(restoredOrder, index));
      setShuffle(saved.shuffle);
      setRepeat(saved.repeat);
      setDurationMs(restored[index].durationMs);
      // 续播时回退 2 秒：避免上次退出点正好卡在切歌/尾音上，不足 2 秒则从头开。
      // 同时把落点限制在歌曲结尾 3 秒之前：旧版本保存的位置可能已经越过结尾
      // （保存在上一首的进度上），直接 seek 过去会立刻触发 onEnd → 看上去「没有播放」。
      const restoredDuration = restored[index].durationMs;
      const latestSafe = restoredDuration > 4000 ? restoredDuration - 3000 : 0;
      const restoredPositionMs = Math.max(0, Math.min((saved.positionMs ?? 0) - 2000, latestSafe));
      pendingSeekRef.current = restoredPositionMs;
      setPositionMs(restoredPositionMs);
      setContextLabel(saved.contextLabel || '上次播放');
      // 退出时正在播放的，重开直接续播；否则保持暂停等待用户点
      setIsPlaying(saved.playing === true);
      setAutoResumed(saved.playing === true);
    })().catch(error => {
      console.warn('[YWZPlayer] 恢复播放失败', error);
    });
  }, [hydrated, settings.resumeLastPlayback, songById]);

  // 双击返回退出只会销毁 Activity，进程经常被系统缓存着：下次点开 App 还是同一个
  // JS 运行时，模块级的 restoreClaimed 会把恢复逻辑拦掉，于是「重开后没有自动播放」。
  // Provider 卸载（Activity 销毁）时把标记清掉，保证下次进来能再恢复一次。
  useEffect(() => {
    return () => {
      restoreClaimed = false;
    };
  }, []);

  // 冷启动自动播放看门狗：恢复后若进度不推进（原生端没真正开始，或 seek 越界后停住），
  // 主动 resume；仍不动则再把进度 seek 回待播位置，避免「进了播放页却没有播放」。
  useEffect(() => {
    if (!autoResumed || !hydrated) {
      return;
    }
    let base = positionRef.current;
    let triedResume = false;
    let triedSeek = false;
    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (!isPlayingRef.current || appStateRef.current !== 'active') {
        return;
      }
      if (positionRef.current > base + 300) {
        base = positionRef.current;
        return;
      }
      const elapsed = Date.now() - startedAt;
      if (elapsed >= 2500 && !triedResume) {
        triedResume = true;
        diag('autoplay', `stalled resume pos=${positionRef.current}`);
        videoRef.current?.resume?.();
      } else if (elapsed >= 5500 && !triedSeek) {
        triedSeek = true;
        if (Date.now() - manualNavAtRef.current < 2500) {
          // 用户刚手动切过歌，别把看门狗触发的 seek 打到新歌上
          return;
        }
        const target = pendingSeekRef.current;
        diag('autoplay', `stalled resume+seek pos=${positionRef.current} target=${target}`);
        videoRef.current?.resume?.();
        if (typeof target === 'number' && target > 0) {
          videoRef.current?.seek?.(target / 1000);
          setPositionMs(target);
        }
        clearInterval(timer);
      }
    }, 500);
    return () => clearInterval(timer);
  }, [autoResumed, hydrated]);

  // 立即落盘用的函数引用：后面的持久化 effect 与 AppState 监听共用同一份实现。
  const persistPlaybackNowRef = useRef<() => void>(() => {});
  // 跟原生服务对表用的函数引用（同上：AppState 监听是 [] 依赖，只能走 ref）
  const reconcileNativeRef = useRef<() => void>(() => {});

  // 歌曲/播放状态变化时尽快落盘（400ms 防抖）。之前的持久化 effect 只依赖 positionMs，
  // 而进度每 500ms 刷新一次 → 1.2s 定时器永远被重置，正常播放时几乎不落盘，
  // 退出/被杀后恢复出来的就是旧歌、旧播放状态。
  useEffect(() => {
    if (!resumedRef.current || queue.length === 0) {
      return;
    }
    const timer = setTimeout(() => {
      diag('persist', 'state-change');
      persistPlaybackNowRef.current();
    }, 400);
    return () => clearTimeout(timer);
  }, [queue, order, orderPos, shuffle, repeat, isPlaying, contextLabel]);

  // 播放中每 5 秒落盘一次，保证被系统直接杀掉（收不到 AppState）也能恢复到近似位置。
  useEffect(() => {
    if (!isPlaying) {
      return;
    }
    const timer = setInterval(() => {
      persistPlaybackNowRef.current();
    }, 5000);
    return () => clearInterval(timer);
  }, [isPlaying]);

  // 播放中每秒同步一次原生镜像：双击返回退出会立刻杀进程，即使 JS 的退出事件
  // 来不及处理，也能恢复到「被杀前 1 秒内」的位置（只写 SharedPreferences，
  // 不碰 AsyncStorage，开销很小）。
  useEffect(() => {
    if (!isPlaying) {
      return;
    }
    const timer = setInterval(() => {
      if (!resumedRef.current || queue.length === 0) {
        return;
      }
      writePlaybackMirror({
        songIds: queue.map(song => song.id),
        index: order.length > 0 ? order[orderPos] ?? 0 : 0,
        songId: order.length > 0 ? queue[order[orderPos] ?? 0]?.id : undefined,
        positionMs: positionRef.current,
        shuffle,
        repeat,
        playing: isPlayingRef.current,
        contextLabel,
        updatedAt: Date.now(),
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [isPlaying, queue, order, orderPos, shuffle, repeat, contextLabel]);

  // 退到后台 / 被系统回收前立即落盘（不做防抖，避免杀进程丢进度）。
  // 位置用 positionRef（onProgress 每 500ms 写入）而不是渲染时的 positionMs，
  // 保证落盘的是「此刻」的进度。
  persistPlaybackNowRef.current = () => {
    if (!resumedRef.current || queue.length === 0) {
      return;
    }
    savePlayback({
      songIds: queue.map(song => song.id),
      index: order.length > 0 ? order[orderPos] ?? 0 : 0,
      songId: order.length > 0 ? queue[order[orderPos] ?? 0]?.id : undefined,
      positionMs: positionRef.current,
      shuffle,
      repeat,
      playing: isPlayingRef.current,
      contextLabel,
      updatedAt: Date.now(),
    });
  };
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      appStateRef.current = state;
      setAppState(state);
      diag('appstate', `${state} playing=${isPlayingRef.current} song=${diagSongRef.current}`);
      if (state === 'background' || state === 'inactive') {
        persistPlaybackNowRef.current();
      } else if (state === 'active') {
        // 回前台不再补发后台没发出去的换源：前台的 <Video source> 提交是即时的，
        // 由它换源；这时再补一次 bridge 就是「同一首 setSrc 两次」——播放器二次
        // prepare，用户听到的就是「从通知栏切回 App 顿一下 / 干脆没声音」。
        // 服务端那条 1.5s 兜底会在 applyState 的前台分支里被撤销。
        if (bgSwapPendingRef.current) {
          diag('nav', `bg-switch-drop uri=${bgSwapPendingRef.current}`);
        }
        bgSwapPendingRef.current = null;
        if (bgSwapTimerRef.current) {
          clearTimeout(bgSwapTimerRef.current);
          bgSwapTimerRef.current = null;
        }
        if (bgSwapRetryRef.current) {
          clearTimeout(bgSwapRetryRef.current);
          bgSwapRetryRef.current = null;
        }
        bgSwapUriRef.current = null;
        // 回前台时的进度守卫：原生偶尔会在这时被重新 prepare 一次（进度归零 → 从头播），
        // 记下此刻的进度，onProgress 里发现回退就拨回来。
        resumeGuardRef.current = {at: Date.now(), pos: positionRef.current};
        // 单一真相：以前这里会先冻结 <Video> 的 source、回前台再重放提交，
        // 结果是播放器二次初始化（「顿一下才继续」）甚至被 setSrc 回旧曲
        // （「通知栏已经是下一首、实际还在放上一首」）。现在源永远等于当前曲目，
        // 回前台只做一件事：跟原生服务对一次表（只对齐「哪首、播到哪」，不动在播状态）。
        reconcileNativeRef.current();
      }
    });
    return () => subscription.remove();
  }, []);
  // 双击返回退出前，原生 MainActivity 会先发 YWZAppExiting 再延迟 finish：
  // 这里立刻把播放记录写进 AsyncStorage。以前退出只靠 AppState 的 background
  // 落盘，但 finish() 紧接着就会杀进程，异步写盘经常来不及 →
  // 用户反馈「主页第二次返回退出后，没有保存到最后播放的那一首」。
  useEffect(() => {
    const subscription = DeviceEventEmitter.addListener('YWZAppExiting', () => {
      diag('persist', 'app-exiting');
      persistPlaybackNowRef.current();
    });
    return () => subscription.remove();
  }, []);
  useEffect(() => () => clearAdvanceGuard(), [clearAdvanceGuard]);
  // 诊断心跳：JS 定时器若在后台被冻结，日志里会出现明显空
  useEffect(() => {
    const timer = setInterval(() => {
      diag('tick', `playing=${isPlayingRef.current} app=${appStateRef.current} song=${diagSongRef.current}`);
      // 后台连点合并的尾部换源靠 300ms 定时器，定时器被系统冻结时它不会跑：
      // 这里兜一次，保证「通知栏/JS 状态」和原生播的那首不会长时间对不上。
      const pending = bgSwapPendingRef.current;
      if (pending && appStateRef.current !== 'active') {
        diag('nav', `bg-switch-late uri=${pending}`);
        bgSwapApplyRef.current(pending);
      }
    }, 4000);
    return () => clearInterval(timer);
  }, []);

  const playQueue = useCallback(
    (songs: Song[], startIndex: number, label?: string) => {
      if (songs.length === 0) {
        return;
      }
      const safeIndex = Math.min(Math.max(0, startIndex), songs.length - 1);
      const nextOrder = buildPlaybackOrder(songs.length, safeIndex, shuffle);
      clearAdvanceGuard();
      pendingSeekRef.current = 0;
      setErrorMessage(null);
      setQueue(songs);
      setOrder(nextOrder);
      setOrderPos(positionOf(nextOrder, safeIndex));
      setPositionMs(0);
      setDurationMs(songs[safeIndex].durationMs);
      setIsPlaying(true);
      setContextLabel(label ?? '');
      endedRef.current = false;
      // 用户主动点播新歌：取消「启动续播后跳播放页」的资格
      setAutoResumed(false);
    },
    [clearAdvanceGuard, shuffle],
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
    // 已停在结尾（播完/睡眠定时到点）时再按播放：推进到下一首，避免卡在最后一
    if (endedRef.current) {
      playFromEndRef.current();
      return;
    }
    setIsPlaying(true);
  }, [queue.length]);

  const pause = useCallback(() => {
    // 用户/通知栏暂停：撤销切歌守护，避…600ms 后的 resume() 把播放又拉起
    clearAdvanceGuard();
    setIsPlaying(false);
    // 手动暂停视为用户接管：睡眠定时「等本曲播完」不再有意义
    setSleepStopPending(false);
  }, [clearAdvanceGuard]);
  const togglePlay = useCallback(() => {
    if (queue.length === 0) {
      return;
    }
    if (!isPlaying) {
      // 本曲已播完停在结尾：恢复播放等价于「继续」，推进到下一
      if (endedRef.current) {
        playFromEndRef.current();
        return;
      }
      setIsPlaying(true);
      return;
    }
    clearAdvanceGuard();
    setSleepStopPending(false);
    setIsPlaying(false);
  }, [clearAdvanceGuard, isPlaying, queue.length]);

  const seekTo = useCallback((ms: number) => {
    const clamped = Math.max(0, ms);
    endedRef.current = false;
    // 用户/通知栏主动 seek：这次的前后跳转是预期的，别让回前台的守卫再拨回去
    resumeGuardRef.current = null;
    setPositionMs(clamped);
    const video = videoRef.current;
    if (video) {
      video.seek(clamped / 1000);
      pendingSeekRef.current = null;
    } else {
      pendingSeekRef.current = clamped;
    }
    // 手动拖动进度条后立刻把位置同步给通知…锁屏，避免两边进度不一
    pushMediaProgress(clamped, true);
  }, [pushMediaProgress]);

  const next = useCallback(
    (auto: boolean = false) => {
      if (order.length === 0) {
        return;
      }
      // 切歌即作废旧曲的「回前台进度守卫」：新曲进度从 0 起来时，守卫会把旧曲的
      // 进度 seek 回来（日志 23:55:26 resume-recover from=0 to=253322 就是这个）。
      resumeGuardRef.current = null;
      // 同一手势的重复回调（通知栏广播重复到达 / 事件重复派发）只认第一次；
      // onEnd 触发的自动切歌不参与去抖，也不刷新时间戳
      if (!fromEndRef.current) {
        const now = Date.now();
        if (now - manualNavAtRef.current < 250) {
          diag('nav', `next-dedup gap=${now - manualNavAtRef.current}`);
          return;
        }
        manualNavAtRef.current = now;
        // 手动切歌：旧曲的续播位置（冷启动 pendingSeek）必须作废，
        // 否则新歌加载完成后会被 seek 到上一首播到的位置，「下一首从上一首的位置开始播」
        pendingSeekRef.current = null;
      }
      const pos = nextOrderPosition(order.length, orderPos, repeat, auto);
      if (pos < 0) {
        // 顺序播放到列表末尾。只有「自动续播」（上一首自然播完）才停在这里；
        // 用户手动点「下一首」时从第一首重新开始。
        if (!fromEndRef.current) {
          endedRef.current = false;
          setOrderPos(0);
          setPositionMs(0);
          setIsPlaying(true);
          bgSwitchRef.current(0);
          return;
        }
        endedRef.current = true;
        setIsPlaying(false);
        setPositionMs(durationMs || 0);
        return;
      }
      endedRef.current = false;
      if (pos === orderPos) {
        // 单曲循环：回到开
        seekTo(0);
        setIsPlaying(true);
        return;
      }
      setOrderPos(pos);
      setPositionMs(0);
      setIsPlaying(true);
      bgSwitchRef.current(pos);
    },
    [durationMs, order.length, orderPos, repeat, seekTo],
  );
  nextRef.current = next;

  const prev = useCallback(
    (resume: boolean = true) => {
      if (order.length === 0) {
        return;
      }
      resumeGuardRef.current = null;
      const now = Date.now();
      if (now - manualNavAtRef.current < 250) {
        diag('nav', `prev-dedup gap=${now - manualNavAtRef.current}`);
        return;
      }
      manualNavAtRef.current = now;
      endedRef.current = false;
      // 同上：丢弃旧曲的续播位置，避免新歌从上一首的进度开始
      pendingSeekRef.current = null;
      const pos = prevOrderPosition(order.length, orderPos, repeat);
      if (pos === orderPos) {
        // 列表头部且非循环：回到本曲开
        seekTo(0);
        return;
      }
      setOrderPos(pos);
      setPositionMs(0);
      if (resume) {
        setIsPlaying(true);
      }
      bgSwitchRef.current(pos);
    },
    [order.length, orderPos, repeat, seekTo],
  );

  // 本曲已播完停在结尾时再按播放：能推进就推进到下一首；
  // 已是队列末尾（顺序播放）则从头重播本曲，避免停在 ENDED 状态按播放无反
  const playFromEnd = useCallback(() => {
    const pos = nextOrderPosition(order.length, orderPos, repeat, true);
    if (pos >= 0) {
      nextRef.current(true);
      return;
    }
    seekTo(0);
    endedRef.current = false;
    setIsPlaying(true);
  }, [order.length, orderPos, repeat, seekTo]);
  playFromEndRef.current = playFromEnd;

  /** 四合一播放模式：把随机/顺序/循环/单曲循环收敛成一个入…*/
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

  // 倒计时读秒时要读到最新播放状态，…ref 避免每秒重建 interval
  const sleepTickRef = useRef({playing: false, hasSong: false, stopAfterTrack: false});
  sleepTickRef.current = {playing: isPlaying, hasSong: !!currentSong, stopAfterTrack};

  // 睡眠定时：倒计时每秒刷新…  // 到点后的行为由「播放完当前歌曲后关闭」开关决定：
  // - 开关开启且本曲还在播：…pending，等本曲自然播完…onEnd 停（不打断本曲）…  // - 开关关闭（或本来就没在播）：到点立即暂停…  // 用户要求「开关开了才等本曲播完，没开就立即停止」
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
      const {playing, hasSong, stopAfterTrack: waitCurrentTrack} =
        sleepTickRef.current;
      if (playing && hasSong && waitCurrentTrack) {
        setSleepStopPending(true);
        return;
      }
      setSleepStopPending(false);
      setIsPlaying(false);
      setSleepRemainingSec(null);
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

  const setStopAfterTrack = useCallback(
    (enabled: boolean) => {
      setStopAfterTrackState(enabled);
      // 倒计时已到点、正在等本曲播完时又关掉开关：等价于改成“到点立即停”，马上暂停
      if (!enabled && sleepStopPending) {
        setSleepStopPending(false);
        setIsPlaying(false);
        setSleepRemainingSec(null);
      }
    },
    [sleepStopPending],
  );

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
      // 用「被移除歌曲在 order 里的位置」判断：shuffle 下 order 顺序和队列下标无关，
      // 旧写法 order[orderPos] > queueIndex 会在移除“排在当前歌之前的歌”时错误切歌。
      const removedPos = order.indexOf(queueIndex);
      let nextPos = orderPos;
      if (removingCurrent) {
        nextPos = Math.min(orderPos, nextOrder.length - 1);
      } else if (removedPos >= 0 && removedPos < orderPos) {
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
    endedRef.current = false;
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
    diag('load', `dur=${Math.round(data.duration * 1000)} app=${appStateRef.current} playing=${isPlayingRef.current} song=${diagSongRef.current}`);
    if (pendingSeekRef.current != null) {
      const target = pendingSeekRef.current;
      pendingSeekRef.current = null;
      if (target > 0) {
        diag('seek', `load-seek target=${target} pos=${Math.round(data.currentTime * 1000)}`);
        videoRef.current?.seek(target / 1000);
        setPositionMs(target);
      }
    }
    // 后台换源后，RNV 有时…prepare 不真正开播：这里显式补一…resume
    if (isPlayingRef.current) {
      videoRef.current?.resume?.();
    }
  }, []);

  const onProgress = useCallback(
    (data: OnProgressData) => {
      const ms = Math.round(data.currentTime * 1000);
      const now = Date.now();
      // 回前台「进度被归零」自愈：原生偶尔会在回到前台时重新 prepare 一次，
      // 进度退回 0（用户看到的就是「进 App 从头播 / 顿一下」），这里把进度拨回去。
      const guard = resumeGuardRef.current;
      if (guard && isPlayingRef.current) {
        if (now - guard.at > 6000) {
          resumeGuardRef.current = null;
        } else if (guard.pos > 1500 && ms < guard.pos - 2000) {
          resumeGuardRef.current = null;
          diag('resume-recover', `from=${ms} to=${guard.pos}`);
          videoRef.current?.seek(guard.pos / 1000);
          setPositionMs(guard.pos);
          pushMediaProgress(guard.pos);
          return;
        }
      }
      setPositionMs(ms);
      if (ms > 500 && pendingAdvanceRef.current != null) {
        // 新曲已经真的在往前走：切歌守护结束
        pendingAdvanceRef.current = null;
        if (advanceWatchdogRef.current) {
          clearTimeout(advanceWatchdogRef.current);
          advanceWatchdogRef.current = null;
        }
      }
      if (!durationMs && data.playableDuration > 0) {
        setDurationMs(Math.round(data.playableDuration * 1000));
      }
      if (now - lastDiagProgressRef.current > 2000) {
        lastDiagProgressRef.current = now;
        diag('progress', `ms=${ms} app=${appStateRef.current} playing=${isPlayingRef.current}`);
      }
      pushMediaProgress(ms);
    },
    [durationMs, pushMediaProgress],
  );

  const onEnd = useCallback(() => {
    diag('end', `pos=${positionMs} dur=${durationMs} app=${appStateRef.current} song=${diagSongRef.current}`);
    const now = Date.now();
    // 刚手动/通知栏切过歌：旧曲的 ENDED 事件可能在新曲加载后才到，这里丢掉，
    // 否则「点一次下一首」会被再推进一首，看起来就是动作重复了两次
    if (now - manualNavAtRef.current < 1200) {
      diag('end', `ignored-after-manual gap=${now - manualNavAtRef.current}`);
      return;
    }
    // 同一首歌重复收到 ENDED（换源/seek 边界）只处理一次
    if (now - lastEndAtRef.current < 1000) {
      diag('end', `ignored-duplicate gap=${now - lastEndAtRef.current}`);
      return;
    }
    lastEndAtRef.current = now;
    // 睡眠定时到点后的收尾：等本曲自然播完再暂停，不切下一
    if (sleepStopPending) {
      endedRef.current = true;
      setIsPlaying(false);
      setSleepStopPending(false);
      setSleepTimerState(null);
      setSleepRemainingSec(null);
      // 开关在定时到点时等本曲播完这一用途已完成，本次停止一并复
      setStopAfterTrackState(false);
      setPositionMs(durationMs || positionMs);
      return;
    }
    // 「定时到点后播完本曲再停」只作用于睡眠定时到点（见上面的 sleepStopPending），
    // 不在这里按单曲暂停，否则会变成“每首歌结束都自动暂停
    fromEndRef.current = true;
    try {
      next(true);
    } finally {
      fromEndRef.current = false;
    }
    // 后台播完自动切歌最容易停在「已换源但没出声」，加守护确保新曲真的开
    armAdvanceGuard();
  }, [armAdvanceGuard, durationMs, next, positionMs, sleepStopPending]);

  const onBuffer = useCallback((data: OnBufferData) => {
    setBuffering(!!data.isBuffering);
  }, []);

  const onError = useCallback((event: {error?: {errorString?: string}}) => {
    diag('error', `${event?.error?.errorString ?? 'unknown'} app=${appStateRef.current}`);
    setErrorMessage(event?.error?.errorString ?? '播放失败：文件不可访问或格式不支持');
    setIsPlaying(false);
  }, []);

  // 通知…/ 锁屏媒体控制：把按钮动作转给播放
  const mediaActionsRef = useRef({togglePlay, play, pause, next, prev, seekTo, clearPlayback});
  useEffect(() => {
    mediaActionsRef.current = {togglePlay, play, pause, next, prev, seekTo, clearPlayback};
  }, [togglePlay, play, pause, next, prev, seekTo, clearPlayback]);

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
        case 'prev': {
          // 直接切歌：不再先暂停当前曲目。旧曲由「换源」本身停止
          // （RNV 换 source 时会释放旧播放器），进度条也不会再因为「已暂停但会话在播放」而乱走。
          if (action === 'next') {
            mediaActionsRef.current.next();
          } else {
            mediaActionsRef.current.prev();
          }
          break;
        }
        case 'stop':
          mediaActionsRef.current.clearPlayback();
          break;
        default:
          // SystemUI 媒体卡拖动进度：原生回传 "seek:<ms>"
          if (action.startsWith('seek:')) {
            const ms = Number(action.slice(5));
            if (Number.isFinite(ms)) {
              mediaActionsRef.current.seekTo(ms);
            }
          }
          break;
      }
    });
    return unsubscribe;
  }, []);

  // 同步当前歌曲到通知栏（切歌、播…暂停、时长变化时刷新
  const positionRef = useRef(0);
  positionRef.current = positionMs;
  // 记录当前曲目 uri：诊断与回前台对表用
  currentUriRef.current = currentSong?.uri ?? null;

  // 跟原生服务对表：以「实际在播哪首 / 在播还是暂停 / 播到哪」为准，把本地状态对齐。
  // 这是修「通知栏连点下一首后进 App 又切一次歌、并且和通知栏显示的不一致」的关键——
  // 后台期间无论哪一侧写丢了，回前台（或收到原生广播）对一次表，播放页、通知栏、声音
  // 就都变成同一份数据。
  const reconcileNative = useCallback(() => {
    getNativePlaybackState()
      .then(snapshot => {
        if (!snapshot) {
          return;
        }
        const decision = decideNativeAdopt({
          snapshot,
          songUris: order.map(index => queue[index]?.uri ?? null),
          orderPos: orderPosRef.current,
          localPositionMs: positionRef.current,
          manualNavAgoMs: Date.now() - manualNavAtRef.current,
          sourceSwitchAgoMs: Date.now() - lastSourceSwitchAtRef.current,
        });
        // 每次都记：上一轮就是因为 in-sync 分支不透日志，静默改了在播状态没被看见
        diag(
          'nat',
          `adopt ${decision.reason} pos=${decision.orderPos} seek=${decision.seekTo} uri=${snapshot.uri} nativePlaying=${snapshot.isPlaying} localPlaying=${isPlayingRef.current}`,
        );
        if (decision.orderPos != null && decision.orderPos !== orderPosRef.current) {
          endedRef.current = false;
          orderPosRef.current = decision.orderPos;
          setOrderPos(decision.orderPos);
        }
        if (decision.playing != null) {
          setIsPlaying(decision.playing);
        }
        if (decision.seekTo != null) {
          const video = videoRef.current;
          if (video) {
            video.seek(decision.seekTo / 1000);
            setPositionMs(decision.seekTo);
          } else {
            pendingSeekRef.current = decision.seekTo;
          }
        }
      })
      .catch(() => undefined);
  }, [order, queue]);
  reconcileNativeRef.current = reconcileNative;

  // 原生服务广播（换源/播放/暂停）：后台期间也不要等回前台，立刻对表，
  // 否则「通知栏显示的歌」和「实际音量里的歌」会各走各的。
  useEffect(() => {
    return subscribeNativePlaybackState(() => {
      if (appStateRef.current !== 'active') {
        reconcileNativeRef.current();
      }
    });
  }, []);

  useEffect(() => {
    if (!currentSong) {
      hideMediaNotification();
      return;
    }
    // 后台连点合并在途：这条曲目还没真正换到原生，先不推通知，
    // 等换源那一下（bgSwapApplyRef 里 bgSyncSeq+1）再推，避免通知栏标题
    // 显示一首根本没播的歌。
    if (appStateRef.current !== 'active' && bgSwapPendingRef.current) {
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
        // 后台提交被挂起时，服务端用这…uri 直接让原生播放器换源
        uri: currentSong.uri,
        isPlaying,
        positionMs: positionRef.current,
        durationMs,
        // 原生服务据此判断是否真的在后台：只有后台才允许「延迟换源」兜底，
        // 前台重复换源会让播放器二次初始化，表现为切歌后又一次闪
        appState: appStateRef.current,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [currentSong, isPlaying, durationMs, appState, bgSyncSeq]);

  useEffect(
    () => () => {
      if (bgSwapTimerRef.current) {
        clearTimeout(bgSwapTimerRef.current);
        bgSwapTimerRef.current = null;
      }
      if (bgSwapRetryRef.current) {
        clearTimeout(bgSwapRetryRef.current);
        bgSwapRetryRef.current = null;
      }
      hideMediaNotification();
    },
    [],
  );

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

  // 后台期间不推动 <Video source>（只停在「退后台那一刻」的曲目上），前台才提交当前曲。
  //
  // 为什么不能一直跟着当前曲走：Android 上 React 的 props 提交在后台会被延迟，
  // 迟到的旧曲 source 会在回到前台之后才落到原生，把原生桥刚换好的新曲 setSrc 覆盖掉
  // ——通知栏是新歌、声音是旧歌（或者干脆没声音），并且触发一次多余 prepare
  //（「进 App 后从头开始 / 顿一下」）。后台换源只由原生桥接管；回到前台的同一次渲染里
  // appState 已经变成 active，直接取当前曲，只提交一次，不会先提交旧曲。
  const lastActiveSourceUriRef = useRef<string | null>(null);
  if (appState === 'active') {
    lastActiveSourceUriRef.current = currentSong?.uri ?? null;
  }
  const sourceUri =
    appState === 'active' ? currentSong?.uri : lastActiveSourceUriRef.current;
  // memo：每次渲染都新建 {uri} 对象会让 RNV 每帧都收到一次 source 属性更新
  // （源码里任何一次 props 更新都会走 setSrc → Source.equals 比较），
  // 固定对象引用能少走一条最容易出问题的路径。
  const videoSource = useMemo<{uri: string}>(() => ({uri: sourceUri as string}), [sourceUri]);

  return (
    <PlayerContext.Provider value={value}>
      <PlayerProgressContext.Provider value={progressValue}>
        {children}
      </PlayerProgressContext.Provider>
      {currentSong ? (
        <View pointerEvents="none" style={styles.hidden}>
          <PlaybackVideo
            // 切歌不重建播放器：只更新 source。重建会让新 View 先收到 src 再收到
            // disableFocus/playInBackground，后台初始化时焦点申请失败 → playWhenReady 停在
            // false，通知栏在走但没声音。
            // 前台：source 就是当前曲（React 是唯一写入口）；后台：source 停在退后台那首，
            // 换源交给通知服务的原生桥（NativeVideoBridge.forceReload），
            // 避免迟到的旧曲提交覆盖刚换好的新曲（见上面 sourceUri 的注释）。
            key="player"
            videoRef={videoRef}
            source={videoSource}
            paused={!isPlaying}
            repeat={repeat === 'one'}
            progressUpdateInterval={500}
            onLoad={onLoad}
            onProgress={onProgress}
            onEnd={onEnd}
            onBuffer={onBuffer}
            onError={onError}
            onAudioFocusChanged={({
              hasAudioFocus,
            }: {
              hasAudioFocus?: boolean;
            }) => {
              diag('focus', `hasAudioFocus=${hasAudioFocus} app=${appStateRef.current}`);
            }}
            onPlaybackStateChanged={({isPlaying: np}: {isPlaying?: boolean}) => {
              diag('state', `nativePlaying=${np} app=${appStateRef.current}`);
            }}
          />
        </View>
      ) : null}
    </PlayerContext.Provider>
  );
}

// ---------------------------------------------------------------- App 音量与起播淡入

/**
 * App 自己的输出音量（0~1），不是系统媒体音量（改不了，也不该改）。
 *
 * 真机上「启动后的第一声」「换歌的第一声」会被听成破音：ExoPlayer 一到 READY 就开始出声，
 * 第一段 PCM 直接以目标音量进入音频通路，廉价机型的功放/通路上来就吃满幅信号容易削顶。
 * 所以把 App 音量当成一个「可记住、可归零、可渐变」的量：
 * - 暂停时立刻归零（目标音量 APP_VOLUME 记住，不丢）；
 * - 起播时**先保持 0**，等原生确认真的开始出声，再从 0 每 20ms 走一步、500ms 回到 APP_VOLUME。
 * 关键在于「等真的出声」而不是「请求播放就淡入」：冷启动自动续播 prepare 要几百毫秒，
 * 提前淡入会在静音期跑完，第一声照样是满音量。
 */
const APP_VOLUME = 1;
const FADE_IN_MS = 500;
const FADE_IN_STEP_MS = 20;
/**
 * 等「真的出声」的兜底时限：正常几毫秒~几百毫秒就会到，万一事件没投递也必须放出声音，
 * 不能因为等不到信号一直静音。
 */
const FADE_START_FALLBACK_MS = 2000;

/** 日志里只留文件名，别把整条 content:// 写进诊断日志。 */
function shortUri(uri: string): string {
  const index = uri.lastIndexOf('/');
  return index >= 0 ? uri.slice(index + 1) : uri;
}

/**
 * 把 App 音量按「暂停归零、真出声后淡入」跑起来。
 *
 * 只依赖 Video 自己的 volume 属性（react-native-video 的 volume → setVolumeModifier →
 * player.setVolume），不碰系统音量、也不碰原生播放器内部状态，所以不会和通知栏/后台桥打架。
 *
 * 进入淡入的信号有两个：原生 onIsPlayingChanged（最准，音频真正开始输出）和 onLoad
 * （播放器就绪的首个进度回调，兜住 isPlaying 事件没到的情况），另有超时兜底。
 */
function useFadeVolume(paused: boolean, sourceUri: string, playSeq: number): number {
  const [volume, setVolume] = useState(0);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const seqRef = useRef(0);
  /**
   * 是否还处在「等原生出声信号」的静音等待期。
   *
   * 只有等待期里才允许启动淡入：一旦淡入开始（waitingRef 立刻置 false），后面再来的
   * isPlaying / onLoad 信号（seek 完成后恢复、重缓冲结束）只当普通事件忽略。
   * 早先的判断放在「淡入跑完」之后，于是淡入进行中被第二个信号打断就会
   * 出现 0.04 → 0 → 0.04 的音量回头（2.10.44 日志里能直接看到）。
   */
  const waitingRef = useRef(false);

  const stopFade = useCallback(() => {
    seqRef.current += 1;
    for (const timer of timersRef.current) {
      clearTimeout(timer);
    }
    timersRef.current = [];
  }, []);

  const fadeIn = useCallback(
    (reason: string) => {
      if (!waitingRef.current) {
        // 已经不在等信号了（淡入进行中或已经跑完）：再淡入一次只会听成「声音突然小下去又上来」
        diag('fade-skip', `reason=${reason} not-waiting`);
        return;
      }
      waitingRef.current = false;
      stopFade();
      const seq = seqRef.current;
      diag('fade-start', `reason=${reason} at=${Date.now()}`);
      setVolume(0);
      const steps = Math.max(1, Math.round(FADE_IN_MS / FADE_IN_STEP_MS));
      for (let step = 1; step <= steps; step++) {
        timersRef.current.push(
          setTimeout(() => {
            if (seqRef.current !== seq) {
              return;
            }
            setVolume((APP_VOLUME * step) / steps);
            if (step === steps) {
              timersRef.current = [];
              diag('fade-done', `volume=${APP_VOLUME} steps=${steps}`);
            }
          }, FADE_IN_STEP_MS * step),
        );
      }
    },
    [stopFade],
  );

  // 起播 / 换源：先保持静音，等「真的出声」的信号再淡入。
  // 静音这段顺带把 EQ 挂载（AudioEffect 启用）也盖住了，它的瞬态也在无声区间里。
  useEffect(() => {
    if (paused) {
      stopFade();
      waitingRef.current = true;
      setVolume(0);
      diag('fade-hold', `paused src=${shortUri(sourceUri)}`);
      return;
    }
    stopFade();
    waitingRef.current = true;
    setVolume(0);
    diag('fade-hold', `playing-wait-signal src=${shortUri(sourceUri)}`);
    const fallback = setTimeout(() => fadeIn('timeout'), FADE_START_FALLBACK_MS);
    timersRef.current.push(fallback);
  }, [paused, sourceUri, stopFade, fadeIn]);

  // playSeq 来自原生：onIsPlayingChanged(true) / onLoad 各推一次，代表音频真的开始输出了
  useEffect(() => {
    if (paused || playSeq === 0) {
      return;
    }
    fadeIn(`signal#${playSeq}`);
  }, [playSeq, paused, fadeIn]);

  // 卸载时把没跑完的淡入停掉，避免往已卸载组件里 setState
  useEffect(() => stopFade, [stopFade]);

  return volume;
}

/** react-native-video 的「播放状态变化」事件（原生 isPlaying 翻转时投递）。 */
type PlaybackStateEvent = Parameters<
  NonNullable<React.ComponentProps<typeof Video>['onPlaybackStateChanged']>
>[0];

/** react-native-video 的「就绪」事件（播放器准备完成后的首个进度回调）。 */
type LoadEvent = Parameters<
  NonNullable<React.ComponentProps<typeof Video>['onLoad']>
>[0];

type PlaybackVideoProps = Pick<
  React.ComponentProps<typeof Video>,
  | 'source'
  | 'paused'
  | 'repeat'
  | 'progressUpdateInterval'
  | 'onLoad'
  | 'onProgress'
  | 'onEnd'
  | 'onBuffer'
  | 'onError'
  | 'onAudioFocusChanged'
  | 'onPlaybackStateChanged'
> & {
  videoRef: React.RefObject<VideoRef | null>;
};

/**
 * 真正挂到 RNV 上的隐藏播放器。
 *
 * 单独拆出来是为了「淡入时只重渲染这一小块」：音量每 20ms 变一次，如果直接放在
 * PlayerProvider 里 setState，会把整棵播放状态树（以及所有 usePlayer 的页面）一起重渲染。
 */
function PlaybackVideo({
  videoRef,
  source,
  paused,
  onLoad,
  onPlaybackStateChanged,
  ...rest
}: PlaybackVideoProps) {
  // 原生每报一次「真的出声了」（onIsPlayingChanged(true) 或 onLoad）就 +1，
  // 让淡入踩在音频开始输出的那一刻，而不是踩在「请求播放」的那一刻
  const [playSeq, setPlaySeq] = useState(0);
  const playSeqRef = useRef(0);
  const sourceUri = typeof source?.uri === 'string' ? source.uri : '';
  const volume = useFadeVolume(!!paused, sourceUri, playSeq);
  const bumpPlaySeq = useCallback((reason: string) => {
    playSeqRef.current += 1;
    diag('fade-sig', `${reason} seq=${playSeqRef.current} t=${Date.now()}`);
    setPlaySeq(playSeqRef.current);
  }, []);
  // 记录 JS 侧「请求播放/暂停」的时刻，和上面的原生回调对表就能看出静音窗口有多长
  useEffect(() => {
    diag('play-prop', `paused=${paused} src=${shortUri(sourceUri)} t=${Date.now()}`);
  }, [paused, sourceUri]);
  const handlePlaybackStateChanged = useCallback(
    (event: PlaybackStateEvent) => {
      if (event?.isPlaying) {
        bumpPlaySeq('native-isPlaying');
      }
      onPlaybackStateChanged?.(event);
    },
    [bumpPlaySeq, onPlaybackStateChanged],
  );
  const handleLoad = useCallback(
    (event: LoadEvent) => {
      // 暂停状态下就绪（比如只恢复了封面/时长）不能淡入，否则会在暂停时把音量抬起来
      if (!paused) {
        bumpPlaySeq('native-load');
      }
      onLoad?.(event);
    },
    [bumpPlaySeq, onLoad, paused],
  );
  return (
    <Video
      ref={videoRef}
      source={source}
      paused={paused}
      {...rest}
      // 音量由本组件独占（见 useFadeVolume），别从外面再传一份
      volume={volume}
      onLoad={handleLoad}
      onPlaybackStateChanged={handlePlaybackStateChanged}
      playInBackground
      // RNV 在后台申请音频焦点可能被系统拒绝，拒绝后 playWhenReady 会停在 false
      // 表现为「通知栏在走进度、却没声音」。焦点改由前台服务自己管理，不再走 RNV 的门禁
      disableFocus
      style={styles.hiddenVideo}
    />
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

/** 订阅播放进度（约 500ms 一次）。只需要进度的组件用它，别拖累 usePlayer。*/
export function usePlayerProgress(): PlayerProgressValue {
  const context = useContext(PlayerProgressContext);
  if (!context) {
    throw new Error('usePlayerProgress 必须在 PlayerProvider 内使用');
  }
  return context;
}
