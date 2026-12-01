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
  createPlaylistRecord,
  DEFAULT_SETTINGS,
  loadLibrary,
  normalizeSongIds,
  removeSongFromPlaylistRecord,
  renamePlaylistRecord,
  sanitizeSettings,
  saveFavorites,
  saveLastScan,
  savePlaylists,
  saveSettings,
  saveSongs,
  sortSongs,
} from '../services/storage';
import {
  applyOrientation,
  getPermissionStatus,
  openAllFilesSettings as openAllFilesSettingsNative,
  requestAudioPermission,
  scanLocalAudio,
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
  audioPermission: boolean;
  favoriteSet: ReadonlySet<string>;
  songById: ReadonlyMap<string, Song>;
  favoriteSongs: Song[];
  sortedSongs: Song[];
  scanLibrary: () => Promise<void>;
  refreshPermission: () => Promise<boolean>;
  requestPermission: () => Promise<boolean>;
  openAllFilesSettings: () => Promise<boolean>;
  toggleFavorite: (songId: string) => void;
  createPlaylist: (name: string) => Playlist;
  renamePlaylist: (playlistId: string, name: string) => void;
  deletePlaylist: (playlistId: string) => void;
  addToPlaylist: (playlistId: string, songIds: string[]) => void;
  removeFromPlaylist: (playlistId: string, songId: string) => void;
  updateSettings: (patch: Partial<Settings>) => void;
  songsOfPlaylist: (playlistId: string) => Song[];
}

const LibraryContext = createContext<LibraryContextValue | null>(null);

function sortWithSettings(songs: Song[], settings: Settings): Song[] {
  return sortSongs(songs, settings.sort);
}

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
  const [audioPermission, setAudioPermission] = useState(false);

  const hydratedRef = useRef(false);

  // 首次启动：读取本地曲库/歌单/收藏/设置
  useEffect(() => {
    let alive = true;
    (async () => {
      const persisted = await loadLibrary();
      if (!alive) {
        return;
      }
      setSongs(persisted.songs);
      setPlaylists(persisted.playlists);
      setFavorites(persisted.favorites);
      setSettings(persisted.settings);
      setLastScan(persisted.lastScan);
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

  // 设置变化：落盘 + 应用屏幕方向
  useEffect(() => {
    if (!hydratedRef.current) {
      return;
    }
    saveSettings(settings);
    applyOrientation(settings.orientation);
  }, [settings]);

  // 曲库 / 歌单 / 收藏 落盘
  useEffect(() => {
    if (hydratedRef.current) {
      saveSongs(songs);
    }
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
      setSongs(previous => {
        const oldMap = new Map(previous.map(song => [song.id, song]));
        return result.songs.map(song => {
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

  const createPlaylist = useCallback(
    (name: string) => {
      const playlist = createPlaylistRecord(name, playlists);
      setPlaylists(previous => [playlist, ...previous]);
      return playlist;
    },
    [playlists],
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

  const addToPlaylist = useCallback((playlistId: string, songIds: string[]) => {
    setPlaylists(previous =>
      previous.map(item =>
        item.id === playlistId
          ? addSongsToPlaylistRecord(item, songIds)
          : item,
      ),
    );
  }, []);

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
  const sortedSongs = useMemo(
    () => sortWithSettings(songs, settings),
    [songs, settings],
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
      audioPermission,
      favoriteSet,
      songById,
      favoriteSongs,
      sortedSongs,
      scanLibrary,
      refreshPermission,
      requestPermission,
      openAllFilesSettings,
      toggleFavorite,
      createPlaylist,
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
      audioPermission,
      favoriteSet,
      songById,
      favoriteSongs,
      sortedSongs,
      scanLibrary,
      refreshPermission,
      requestPermission,
      openAllFilesSettings,
      toggleFavorite,
      createPlaylist,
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
