import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {AppState, type AppStateStatus} from 'react-native';

import type {
  Playlist,
  ScanResult,
  Settings,
  Song,
} from '../types';
import {
  addSongsToPlaylistRecord,
  countPlaylistAdditions,
  createPlaylistRecord,
  DEFAULT_SETTINGS,
  loadLibrary,
  loadRawSongs,
  normalizeSongIds,
  removeSongFromPlaylistRecord,
  renamePlaylistRecord,
  sanitizeSettings,
  saveDirs,
  saveFavorites,
  saveLastScan,
  savePlaylists,
  saveRawSongs,
  saveSettings,
  saveSongs,
  sortSongs,
} from '../services/storage';
import {
  collectDirs,
  filterScannedSongs,
  type LibraryDir,
} from '../utils/libraryFilter';
import {
  applyOrientation,
  getPermissionStatus,
  openAllFilesSettings as openAllFilesSettingsNative,
  requestAudioPermission,
  scanLocalAudio,
  subscribeScanBatches,
} from '../services/scanner';

interface LibraryContextValue {
  hydrated: boolean;
  songs: Song[];
  playlists: Playlist[];
  favorites: string[];
  settings: Settings;
  lastScan: number | null;
  scanStats: ScanResult['stats'] | null;
  scanning: boolean;
  scanError: string | null;
  /** 曲库落盘失败时给用户看的提示（不再静默丢数据） */
  storageError: string | null;
  audioPermission: boolean;
  favoriteSet: ReadonlySet<string>;
  songById: ReadonlyMap<string, Song>;
  favoriteSongs: Song[];
  sortedSongs: Song[];
  /** 扫描到的所有文件夹（含被排除的），供「文件夹管理」使用 */
  dirs: LibraryDir[];
  scanLibrary: () => Promise<void>;
  refreshPermission: () => Promise<boolean>;
  requestPermission: () => Promise<boolean>;
  openAllFilesSettings: () => Promise<boolean>;
  toggleFavorite: (songId: string) => void;
  /** 打开 / 关闭某个文件夹的收录（false = 该目录歌曲不进曲库） */
  setDirEnabled: (path: string, enabled: boolean) => void;
  createPlaylist: (name: string) => Playlist;
  /**
   * 新建歌单并立刻把歌曲放进去（原子操作，避免 createPlaylist 后
   * 立刻 addToPlaylist 时 playlistsRef 还是旧快照、被误判为「歌单不存在」）。
   * 返回的 added 就是本次真正新增的歌曲数，调用方据此提示。
   */
  createPlaylistWithSongs: (
    name: string,
    songIds: string[],
  ) => {playlist: Playlist; added: number; skipped: number};
  renamePlaylist: (playlistId: string, name: string) => void;
  deletePlaylist: (playlistId: string) => void;
  /**
   * 把歌曲加进歌单；返回本次实际新增 / 被跳过（已存在、重复、非法 id）的数量，
   * 调用方据此提示「已添加」或「已有这首歌」，不再无条件报成功。
   */
  addToPlaylist: (
    playlistId: string,
    songIds: string[],
  ) => {added: number; skipped: number};
  removeFromPlaylist: (playlistId: string, songId: string) => void;
  updateSettings: (patch: Partial<Settings>) => void;
  songsOfPlaylist: (playlistId: string) => Song[];
}

const LibraryContext = createContext<LibraryContextValue | null>(null);

export function LibraryProvider({children}: {children: React.ReactNode}) {
  const [hydrated, setHydrated] = useState(false);
  const [songs, setSongs] = useState<Song[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [favorites, setFavorites] = useState<string[]>([]);
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [lastScan, setLastScan] = useState<number | null>(null);
  const [scanStats, setScanStats] = useState<ScanResult['stats'] | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [audioPermission, setAudioPermission] = useState(false);
  const [dirs, setDirs] = useState<LibraryDir[]>([]);

  const hydratedRef = useRef(false);
  /** 最近一次扫描的原始结果（未过滤），用于文件夹开关后即时重算，无需重新扫盘 */
  const rawSongsRef = useRef<Song[] | null>(null);
  /** 设置的最新快照：给不随设置变化而重建的 useCallback/effect 读用（避免切主题时重排/重过滤） */
  const settingsRef = useRef<Settings>(settings);
  settingsRef.current = settings;
  /** 歌单最新快照：给不随歌单变化而重建的 useCallback 同步读取用（addToPlaylist 需要同步算结果） */
  const playlistsRef = useRef<Playlist[]>(playlists);
  playlistsRef.current = playlists;

  // 首次启动：读取本地曲库/歌单/收藏/设置
  useEffect(() => {
    let alive = true;
    (async () => {
      const persisted = await loadLibrary();
      if (!alive) {
        return;
      }
      // 原始扫描结果优先；旧版本没有原始数据时退回已保存曲库（至少能开关当前可见的目录）
      const rawSongs = await loadRawSongs();
      rawSongsRef.current = rawSongs.length ? rawSongs : persisted.songs;
      setSongs(persisted.songs);
      setPlaylists(persisted.playlists);
      setFavorites(persisted.favorites);
      setSettings(persisted.settings);
      setLastScan(persisted.lastScan);
      setDirs(collectDirs(rawSongsRef.current, persisted.settings));
      hydratedRef.current = true;
      setHydrated(true);
      const permission = await getPermissionStatus();
      if (alive) {
        setAudioPermission(!!permission.audio);
      }
    })().catch(error => {
      console.warn('[YWZPlayer] 读取本地数据失败', error);
      hydratedRef.current = true;
      setHydrated(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  // 设置变化：落盘（任何一项都存）
  useEffect(() => {
    if (!hydratedRef.current) {
      return;
    }
    saveSettings(settings);
  }, [settings]);

  // 屏幕方向只在方向项变化时下发：避免切主题/排序时也去调系统 setRequestedOrientation
  // （部分机型会触发配置变更，表现为界面卡住十几秒）
  useEffect(() => {
    if (!hydratedRef.current) {
      return;
    }
    applyOrientation(settings.orientation);
  }, [settings.orientation]);

  // 曲库 / 歌单 / 收藏 落盘。曲库动辄几千首（JSON 数 MB），JSON.stringify 发生在
  // JS 线程上；扫描刚结束时立刻落盘会让「切底部 Tab」明显发顿。这里延后 800ms 合并写入，
  // 用户连续操作（扫描→切 Tab）时只写最后一次。
  useEffect(() => {
    if (!hydratedRef.current) {
      return;
    }
    const timer = setTimeout(() => {
      saveSongs(songs)
        .then(result => {
          setStorageError(
            result.ok
              ? null
              : `曲库保存失败：${result.error ?? '未知错误'}（本次改动重启后可能丢失）`,
          );
        })
        .catch((error: unknown) => {
          setStorageError(`曲库保存失败：${String(error)}`);
        });
    }, 800);
    return () => clearTimeout(timer);
  }, [songs]);
  useEffect(() => {
    if (hydratedRef.current) {
      savePlaylists(playlists);
    }
  }, [playlists]);
  useEffect(() => {
    if (hydratedRef.current) {
      saveFavorites(favorites);
    }
  }, [favorites]);
  useEffect(() => {
    if (hydratedRef.current) {
      saveDirs(dirs);
    }
  }, [dirs]);

  const refreshPermission = useCallback(async () => {
    const permission = await getPermissionStatus();
    setAudioPermission(!!permission.audio);
    return !!permission.audio;
  }, []);

  const requestPermission = useCallback(async () => {
    const granted = await requestAudioPermission();
    const permission = await getPermissionStatus();
    setAudioPermission(!!permission.audio || granted);
    return granted;
  }, []);

  // 从后台返回时刷新权限状态（用户可能刚在系统设置里授予）
  useEffect(() => {
    const onChange = (state: AppStateStatus) => {
      if (state === 'active' && hydratedRef.current) {
        refreshPermission().catch(() => undefined);
      }
    };
    const subscription = AppState.addEventListener('change', onChange);
    return () => subscription.remove();
  }, [refreshPermission]);

  const scanLibrary = useCallback(async () => {
    setScanning(true);
    setScanError(null);
    // 扫描分批到达时就增量落盘：扫到一半被杀/退出，下次启动仍有可用曲库
    const partial: Song[] = [];
    let batchCount = 0;
    const unsubscribeBatches = subscribeScanBatches(batchSongs => {
      partial.push(...batchSongs);
      batchCount += 1;
      if (batchCount % 10 === 0) {
        saveSongs(filterScannedSongs(partial, settingsRef.current)).catch(
          () => undefined,
        );
      }
    });
    try {
      const granted = await getPermissionStatus();
      if (!granted.audio) {
        const ok = await requestAudioPermission();
        if (!ok) {
          throw new Error('没有音频读取权限：请先允许访问本地音频');
        }
      }
      const result = await scanLocalAudio();
      const now = Date.now();
      const latest = settingsRef.current;
      // 原始结果留存：文件夹开关 / 「自动排除录音」切换时即时重算，不必重新扫盘
      rawSongsRef.current = result.songs;
      saveRawSongs(result.songs)
        .then(saveResult => {
          if (!saveResult.ok) {
            setStorageError(
              `扫描结果保存失败：${saveResult.error ?? '未知错误'}（重启后需重新扫描）`,
            );
          }
        })
        .catch(() => undefined);
      const scannedDirs = collectDirs(result.songs, latest);
      setDirs(scannedDirs);
      setSongs(previous => {
        const oldMap = new Map(previous.map(song => [song.id, song]));
        return filterScannedSongs(result.songs, latest).map(song => {
          const old = oldMap.get(song.id);
          return old && old.addedAt ? {...song, addedAt: old.addedAt} : song;
        });
      });
      setScanStats(result.stats);
      setLastScan(now);
      saveLastScan(now);
      setAudioPermission(true);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : '扫描本地音频失败';
      setScanError(message);
    } finally {
      unsubscribeBatches();
      setScanning(false);
    }
  }, []);

  const toggleFavorite = useCallback((songId: string) => {
    setFavorites(previous =>
      previous.includes(songId)
        ? previous.filter(id => id !== songId)
        : [songId, ...previous],
    );
  }, []);

  // 「自动排除录音」或文件夹开关变化：用上次扫描的原始结果即时重算曲库。
  // 依赖只列这三项——切主题等其它设置不会再触发重过滤（否则会连带重排整张曲库，表现为卡十几秒）。
  useEffect(() => {
    const raw = rawSongsRef.current;
    if (!raw || !hydratedRef.current) {
      return;
    }
    const current = settingsRef.current;
    setSongs(previous => {
      const next = filterScannedSongs(raw, current);
      if (next.length === previous.length) {
        let same = true;
        for (let i = 0; i < next.length; i++) {
          if (next[i].id !== previous[i].id) {
            same = false;
            break;
          }
        }
        if (same) {
          return previous;
        }
      }
      return next;
    });
    setDirs(previous => {
      const next = collectDirs(raw, current);
      // 内容完全一致时复用旧数组，避免每次开关都让整个文件夹列表重渲染（Android Switch 会重新播动画）
      const same =
        previous.length === next.length &&
        previous.every((dir, i) => {
          const item = next[i];
          return (
            dir.path === item.path &&
            dir.enabled === item.enabled &&
            dir.count === item.count &&
            dir.suspectedRecording === item.suspectedRecording
          );
        });
      return same ? previous : next;
    });
  }, [settings.excludeRecordings, settings.excludedDirs, settings.includedDirs]);

  const setDirEnabled = useCallback((path: string, enabled: boolean) => {
    const normalized = path.replace(/\/+$/, '');
    setSettings(previous => {
      const excludedDirs = enabled
        ? previous.excludedDirs.filter(dir => dir !== normalized)
        : [...previous.excludedDirs.filter(dir => dir !== normalized), normalized];
      const includedDirs = enabled
        ? [...previous.includedDirs.filter(dir => dir !== normalized), normalized]
        : previous.includedDirs.filter(dir => dir !== normalized);
      // 状态没有实际变化时直接返回旧对象，避免多余的状态提交与重渲染
      const same =
        excludedDirs.length === previous.excludedDirs.length &&
        includedDirs.length === previous.includedDirs.length;
      if (same) {
        return previous;
      }
      return sanitizeSettings({...previous, excludedDirs, includedDirs});
    });
  }, []);

  const createPlaylist = useCallback(
    (name: string) => {
      const playlist = createPlaylistRecord(name, playlists);
      setPlaylists(previous => [playlist, ...previous]);
      return playlist;
    },
    [playlists],
  );

  // 新建 + 立即加歌：用 playlistsRef 的最新快照建歌单，并把歌曲直接放进新建的
  // 记录里再一次性 setState。不能在 createPlaylist 之后马上 addToPlaylist——
  // 那个函数读 playlistsRef，此时 React 还没重渲染，新歌单不在快照里，
  // target 为 undefined，于是误报「里已经有这首歌了」。
  const createPlaylistWithSongs = useCallback(
    (name: string, songIds: string[]) => {
      const record = createPlaylistRecord(name, playlistsRef.current);
      const counts = countPlaylistAdditions(record, songIds);
      const playlist =
        counts.added > 0 ? addSongsToPlaylistRecord(record, songIds) : record;
      setPlaylists(previous => [playlist, ...previous]);
      return {playlist, ...counts};
    },
    [],
  );

  const renamePlaylist = useCallback((playlistId: string, name: string) => {
    setPlaylists(previous =>
      previous.map(item =>
        item.id === playlistId ? renamePlaylistRecord(item, name) : item,
      ),
    );
  }, []);

  const deletePlaylist = useCallback((playlistId: string) => {
    setPlaylists(previous => previous.filter(item => item.id !== playlistId));
  }, []);

  const addToPlaylist = useCallback(
    (playlistId: string, songIds: string[]) => {
      const target = playlistsRef.current.find(item => item.id === playlistId);
      const counts = target
        ? countPlaylistAdditions(target, songIds)
        : {added: 0, skipped: songIds.length};
      if (target && counts.added > 0) {
        setPlaylists(previous =>
          previous.map(item =>
            item.id === playlistId
              ? addSongsToPlaylistRecord(item, songIds)
              : item,
          ),
        );
      }
      return counts;
    },
    [],
  );

  const removeFromPlaylist = useCallback(
    (playlistId: string, songId: string) => {
      setPlaylists(previous =>
        previous.map(item =>
          item.id === playlistId
            ? removeSongFromPlaylistRecord(item, songId)
            : item,
        ),
      );
    },
    [],
  );

  const updateSettings = useCallback((patch: Partial<Settings>) => {
    setSettings(previous => sanitizeSettings({...previous, ...patch}));
  }, []);

  const openAllFilesSettings = useCallback(async () => {
    return openAllFilesSettingsNative();
  }, []);

  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);
  const songById = useMemo(
    () => new Map(songs.map(song => [song.id, song])),
    [songs],
  );
  const favoriteSongs = useMemo(
    () =>
      normalizeSongIds(favorites)
        .map(id => songById.get(id))
        .filter((song): song is Song => !!song),
    [favorites, songById],
  );
  // 只依赖排序方式：切主题/切其它设置时不再重排整个曲库（大会次曲库上这是卡顿主因）
  const sortedSongs = useMemo(
    () => sortSongs(songs, settings.sort),
    [songs, settings.sort],
  );

  const songsOfPlaylist = useCallback(
    (playlistId: string): Song[] => {
      const playlist = playlists.find(item => item.id === playlistId);
      if (!playlist) {
        return [];
      }
      return playlist.songIds
        .map(id => songById.get(id))
        .filter((song): song is Song => !!song);
    },
    [playlists, songById],
  );

  const value = useMemo<LibraryContextValue>(
    () => ({
      hydrated,
      songs,
      playlists,
      favorites,
      settings,
      lastScan,
      scanStats,
      scanning,
      scanError,
      storageError,
      audioPermission,
      favoriteSet,
      songById,
      favoriteSongs,
      sortedSongs,
      dirs,
      scanLibrary,
      refreshPermission,
      requestPermission,
      openAllFilesSettings,
      toggleFavorite,
      setDirEnabled,
      createPlaylist,
      createPlaylistWithSongs,
      renamePlaylist,
      deletePlaylist,
      addToPlaylist,
      removeFromPlaylist,
      updateSettings,
      songsOfPlaylist,
    }),
    [
      hydrated,
      songs,
      playlists,
      favorites,
      settings,
      lastScan,
      scanStats,
      scanning,
      scanError,
      storageError,
      audioPermission,
      favoriteSet,
      songById,
      favoriteSongs,
      sortedSongs,
      dirs,
      scanLibrary,
      refreshPermission,
      requestPermission,
      openAllFilesSettings,
      toggleFavorite,
      setDirEnabled,
      createPlaylist,
      createPlaylistWithSongs,
      renamePlaylist,
      deletePlaylist,
      addToPlaylist,
      removeFromPlaylist,
      updateSettings,
      songsOfPlaylist,
    ],
  );

  return (
    <LibraryContext.Provider value={value}>{children}</LibraryContext.Provider>
  );
}

export function useLibrary(): LibraryContextValue {
  const context = useContext(LibraryContext);
  if (!context) {
    throw new Error('useLibrary 必须在 LibraryProvider 内使用');
  }
  return context;
}
