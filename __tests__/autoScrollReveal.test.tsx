import React, {useRef} from 'react';
import TestRenderer, {act} from 'react-test-renderer';

import {
  useAutoScrollToCurrent,
  type ScrollableIndexList,
} from '../src/components/useAutoScrollToCurrent';

type HarnessProps = {
  data: {id: string}[];
  currentSongId: string | undefined;
  onPositioned: () => void;
  revealWhenAbsent?: boolean;
};

function Harness({
  data,
  currentSongId,
  onPositioned,
  revealWhenAbsent,
}: HarnessProps) {
  const listRef = useRef<ScrollableIndexList | null>(null);
  useAutoScrollToCurrent(listRef, data, currentSongId, 0.4, {
    onPositioned,
    revealWhenAbsent,
  });
  return null;
}

function renderHarness(props: HarnessProps) {
  let renderer: TestRenderer.ReactTestRenderer | undefined;
  act(() => {
    renderer = TestRenderer.create(<Harness {...props} />);
  });
  return renderer!;
}

describe('useAutoScrollToCurrent 的 onPositioned（列表显示的放行信号）', () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it('当前播放歌不在列表里时，默认不放行（等数据加载，避免列表自己滚过去）', () => {
    const onPositioned = jest.fn();
    renderHarness({
      data: [{id: 'x'}],
      currentSongId: 'playing-elsewhere',
      onPositioned,
    });
    expect(onPositioned).not.toHaveBeenCalled();
  });

  it('revealWhenAbsent=true 时，当前播放歌不在列表里也要放行（否则列表永久空白）', () => {
    const onPositioned = jest.fn();
    renderHarness({
      data: [{id: 'x'}],
      currentSongId: 'playing-elsewhere',
      onPositioned,
      revealWhenAbsent: true,
    });
    expect(onPositioned).toHaveBeenCalledTimes(1);
  });

  it('revealWhenAbsent=true 但当前歌在列表里时，仍要等滚动定位完成后再放行', () => {
    jest.useFakeTimers();
    const onPositioned = jest.fn();
    renderHarness({
      data: [{id: 'x'}, {id: 'y'}],
      currentSongId: 'y',
      onPositioned,
      revealWhenAbsent: true,
    });
    expect(onPositioned).not.toHaveBeenCalled();
    act(() => {
      jest.advanceTimersByTime(1000);
    });
    expect(onPositioned).toHaveBeenCalledTimes(1);
  });
});
