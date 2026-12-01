import {useCallback, useEffect, useState} from 'react';

// 列表行高在运行期测量，而不是写死常量：
// 行内字号走 fs()（按屏幕短边缩放），不同设备行高不同；写死会导致
// scrollToIndex / getItemLayout 的偏移随 index 累积误差，滚到几千首后严重错位。
// 全仓所有列表共用同一个 SongRow，行高恒定，因此测量一次（首行布局）即可复用。
let songRowHeight = 0;
const listeners = new Set<(height: number) => void>();

export function reportSongRowHeight(height: number) {
  if (!(height > 0) || Math.abs(height - songRowHeight) < 0.5) {
    return;
  }
  songRowHeight = height;
  listeners.forEach(listener => listener(height));
}

export function getSongRowHeight(): number {
  return songRowHeight;
}

export function subscribeSongRowHeight(
  listener: (height: number) => void,
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export interface RowLayout {
  rowHeight: number;
  // FlatList 的 getItemLayout：行高已知（首行已布局过）后传入，
  // 列表不再逐行测量，scrollToIndex 也能一次跳到位。
  getItemLayout?:
    | ((data: ArrayLike<unknown> | null | undefined, index: number) => {
        length: number;
        offset: number;
        index: number;
      })
    | undefined;
}

export function useSongRowLayout(): RowLayout {
  const [height, setHeight] = useState<number>(getSongRowHeight);
  useEffect(() => {
    if (getSongRowHeight() > 0) {
      setHeight(getSongRowHeight());
    }
    return subscribeSongRowHeight(setHeight);
  }, []);
  const getItemLayout = useCallback(
    (_data: ArrayLike<unknown> | null | undefined, index: number) => ({
      length: height,
      offset: height * index,
      index,
    }),
    [height],
  );
  return {rowHeight: height, getItemLayout: height > 0 ? getItemLayout : undefined};
}
