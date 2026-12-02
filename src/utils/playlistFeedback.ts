/**
 * 「添加到歌单」后的统一提示文案。
 * addToPlaylist 会返回本次实际新增数量：added > 0 才算真的加进去了，
 * added === 0 说明这首歌已经在歌单里（或被去重跳过），要提示「已有」而不是「已添加」。
 */
export function playlistAddMessage(
  playlistName: string,
  result: {added: number},
): string {
  if (result.added > 0) {
    return `已添加到「${playlistName}」`;
  }
  return `「${playlistName}」里已经有这首歌了`;
}
