// 换源 / 回前台同步的决策逻辑（纯函数，便于单测）。
//
// 背景：以前「当前曲目、是否在播、进度」在 JS 和原生服务里各存一份、各自写。
// 退后台时 JS 换源到不了原生，服务端再自己换一次，两份就会短暂分叉——通知栏
// 已经是下一首、实际还在放上一首，或者从通知栏进 App 时又切一次歌、还顿一下。
//
// 现在的约定（单一真相）：
// 1. 「换到哪首」只有一个写入口：JS 发意图 → 原生服务记录并换源（switchSource）。
// 2. 播放事实（在播/进度）以原生服务持有的副本为准，JS 用快照回读/订阅来对齐。
// 3. 回前台时不再重放任何挂起的 source 提交（源一直等于当前曲目，setSrc 幂等）。
//
// 注意：原生副本里的「是否在播」是通知栏/会话的记账值——切歌的那一瞬间它会先被
// 写成 false（会话要显示 PAUSED、进度条要停住），真实播放器其实还在切源。以前这里
// 会把这个 false 采纳回 JS，于是 setIsPlaying(false) → paused=true → 声音被掐掉，
// 用户看到的就是「通知栏切下一首后回到 App 没声音 / 播两秒自己静音」。所以：
// **在播状态只认 JS 的意图，快照只用来看「实际是哪首、播到哪」。**

/** 两次换源间隔小于该值就算「连点」，合并成一次尾部换源 */
export const BG_SWITCH_COALESCE_MS = 400;
/** 连点合并后，安静这么久再真正换源 */
export const BG_SWITCH_TRAILING_MS = 300;
/** 换源后若没换成功，补一次的延迟（原生桥拿不到 Activity 时兜底） */
export const BG_SWITCH_RETRY_MS = 700;
/** 用户刚手动切过歌时，这段时间内的原生快照不允许把歌「拉回去」 */
export const NATIVE_ADOPT_GUARD_MS = 800;
/** 进度差超过该值才用快照纠正（小抖动交给 RNV 自己的进度回调） */
export const NATIVE_POSITION_TOLERANCE_MS = 1200;
/** 快照进度小于该值且本地进度靠后 → 认为播放器被重置，需要 seek 回去 */
export const NATIVE_RESET_MIN_MS = 1500;
/**
 * 刚换过源的一小段时间内，原生快照里的「进度」不可信：换源那一瞬间 ExoPlayer 还
 * 报着上一首的位置（日志 23:54:25 换歌后快照 uri 已是新曲、position 却还是上一首
 * 的 196895），若当成 position-drift 采纳，新曲就会「从上一首播放到的位置开始播」。
 * 这段时间只对表「哪首」以外什么都不做。
 */
export const NATIVE_SWITCH_FRESH_MS = 2500;

/** 这次换源是否应该合并到尾部（连点中） */
export function shouldCoalesceBgSwitch(now: number, lastSwitchAt: number): boolean {
  return now - lastSwitchAt < BG_SWITCH_COALESCE_MS;
}

/** 原生服务持有的播放状态副本 */
export interface NativePlaybackSnapshot {
  uri: string;
  isPlaying: boolean;
  positionMs: number;
  durationMs: number;
}

export interface NativeAdoptDecision {
  /** 采纳后应所在的曲目下标；null 表示保持本地不动 */
  orderPos: number | null;
  /** 需要改写的播放状态；始终为 null（在播状态只归 JS） */
  playing: boolean | null;
  /** 需要 seek 到的位置（毫秒）；null 表示不动 */
  seekTo: number | null;
  /** 诊断用原因 */
  reason: string;
}

/**
 * 用原生快照校准本地状态（只对齐「哪首、播到哪」，不改在播状态）。
 * - 快照里的歌不在队列里 → 什么都没法对齐，保持本地（返回全 null）。
 * - 刚换过源（sourceSwitchAgoMs 很小）→ 快照进度多半还是上一首的，整份快照都不采纳，
 *   等播放器落定（详见 NATIVE_SWITCH_FRESH_MS）。
 * - 快照的歌 != 本地曲目：用户没有更近的手动切歌 → 采纳原生那首（通知栏/音频/播放页
 *   从此一致），曲目变了就把位置也带过去；本地刚手动切过则忽略这次快照。
 * - 同一首：进度只在偏差较大时用快照纠正，播放器被归零时用本地进度 seek 回去。
 */
export function decideNativeAdopt(input: {
  snapshot: NativePlaybackSnapshot;
  /** 按 orderPos 索引的曲目 uri 列表 */
  songUris: (string | null | undefined)[];
  orderPos: number;
  localPositionMs: number;
  /** 用户最近一次手动切歌距现在多少毫秒 */
  manualNavAgoMs: number;
  /** 距最近一次换歌（自动/手动都算）多少毫秒 */
  sourceSwitchAgoMs: number;
}): NativeAdoptDecision {
  const { snapshot, songUris, orderPos, localPositionMs, manualNavAgoMs, sourceSwitchAgoMs } = input;
  if (!snapshot.uri) {
    // 原生侧还没有曲目（服务刚起、或还没收到第一份状态）：不做任何推断
    return { orderPos: null, playing: null, seekTo: null, reason: 'no-native-uri' };
  }
  if (sourceSwitchAgoMs < NATIVE_SWITCH_FRESH_MS) {
    // 刚换歌：快照里的 uri/进度正处在「旧曲 → 新曲」的中间态，采纳会把歌拉回旧曲，
    // 或把旧曲进度 seek 进新曲。换源瞬间收到的广播一律忽略，交给 onProgress 正常对齐。
    return { orderPos: null, playing: null, seekTo: null, reason: 'fresh-source' };
  }
  const idx = songUris.findIndex(uri => !!uri && uri === snapshot.uri);
  if (idx < 0) {
    return { orderPos: null, playing: null, seekTo: null, reason: 'uri-not-in-queue' };
  }
  if (idx !== orderPos) {
    if (manualNavAgoMs < NATIVE_ADOPT_GUARD_MS) {
      return { orderPos: null, playing: null, seekTo: null, reason: 'local-nav-newer' };
    }
    return {
      orderPos: idx,
      playing: null,
      seekTo: snapshot.positionMs > 0 ? snapshot.positionMs : null,
      reason: 'adopt-song',
    };
  }
  if (manualNavAgoMs < NATIVE_ADOPT_GUARD_MS) {
    return { orderPos: null, playing: null, seekTo: null, reason: 'same-song-fresh-nav' };
  }
  if (snapshot.positionMs < NATIVE_RESET_MIN_MS && localPositionMs >= NATIVE_RESET_MIN_MS) {
    return { orderPos: null, playing: null, seekTo: localPositionMs, reason: 'player-reset' };
  }
  if (Math.abs(snapshot.positionMs - localPositionMs) > NATIVE_POSITION_TOLERANCE_MS) {
    return { orderPos: null, playing: null, seekTo: snapshot.positionMs, reason: 'position-drift' };
  }
  return { orderPos: null, playing: null, seekTo: null, reason: 'in-sync' };
}

/** 恢复上次播放时，从「能对上的曲目列表」里定位当时那首 */
export interface RestoreIndexDecision {
  index: number;
  /** 'by-id' = 按保存的曲目 id 找到；'by-index' = 只能退化用保存的下标 */
  reason: 'by-id' | 'by-index';
}

/**
 * 定位恢复要播的那首。
 * saved.songIds 在恢复时可能少几首（曲库删歌/过滤掉不可播放的文件）：对不上的 id
 * 被丢掉后，后面的下标整体前移，只按 index 取就会落到相邻的另一首，于是用户看到
 * 「退出时在播 A，重开却在放 A 的隔壁」。所以优先按保存时那首的 id 找；
 * 找不到（旧版本没存 id、或那首确实被删了）再退回 index。
 */
export function resolveRestoreIndex(
  restored: ReadonlyArray<{id: string}>,
  savedIndex: number,
  savedSongId?: string,
): RestoreIndexDecision {
  if (savedSongId) {
    const byId = restored.findIndex(song => song.id === savedSongId);
    if (byId >= 0) {
      return { index: byId, reason: 'by-id' };
    }
  }
  const clamped = Math.min(Math.max(0, savedIndex), Math.max(0, restored.length - 1));
  return { index: clamped, reason: 'by-index' };
}
