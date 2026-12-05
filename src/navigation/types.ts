export type RootStackParamList = {
  Tabs: undefined;
  Player: undefined;
  PlaylistDetail: {playlistId: string};
  Favorites: undefined;
  Queue: undefined;
  Lyrics: undefined;
  /** 歌词制作/编辑页；songId 缺省时用当前播放歌曲 */
  LyricsEditor: {songId?: string};
  /** 本地歌词库：列出 App 内的 .ywzlrc/.lrc，可编辑/重命名/删除 */
  LocalLyrics: undefined;
  AllSongs: undefined;
  Folders: undefined;
};

export type TabParamList = {
  Home: undefined;
  Search: undefined;
  Playlists: undefined;
  Settings: undefined;
};
