import React, {useEffect, useMemo, useRef, useState} from 'react';
import {ScrollView, StyleSheet, Text, View} from 'react-native';

import type {LyricLine, Song} from '../types';
import {useTheme} from '../theme/theme';
import {findSiblingLyrics, findStoredLyrics, readLyricsFile} from '../services/scanner';
import {
  emptyLyricsHint,
  finalizeLrcLines,
  findActiveLyricIndex,
  findActiveSegmentIndex,
  parseLrc,
} from '../utils/lrc';
import {
  isYwzLyricsPath,
  parseYwzLyricsDocument,
  ywzDocumentToLyricLines,
} from '../utils/ywzlrc';
import {subscribeLyricsRevision} from '../services/lyricsRevision';

export function useSongLyrics(song: Song | null, offsetMs = 0) {
  const [lines, setLines] = useState<LyricLine[]>([]);
  const [encoding, setEncoding] = useState<string>('');
  const [loading, setLoading] = useState(false);
  // 编辑页保存后返回歌词页时，需要重新探测同目录的 .ywzlrc/.lrc。
  const [version, setVersion] = useState(0);
  const reload = React.useCallback(() => setVersion(v => v + 1), []);

  // 制作页保存歌词后广播一次（lyricsRevision）：这里重读文件，
  // DesktopLyricsSync / 歌词页随之拿到新 lines 并重新推给桌面歌词悬浮窗。
  useEffect(() => subscribeLyricsRevision(reload), [reload]);

  useEffect(() => {
    let alive = true;
    setLines([]);
    setEncoding('');
    if (!song) {
      return;
    }
    setLoading(true);
    // 扫描结果可能过期：每次切到这首歌都重新探测歌词，顺序为
    // 歌词目录（Download/YWZPlayer/lyrics 的 .ywzlrc）-> 歌曲同目录（.ywzlrc 优先）-> 扫描到的 lrcPath，
    // 这样编辑页保存后返回歌词页就能立刻看到新文件。
    const resolvePath = async (): Promise<string | null> => {
      const stored = await findStoredLyrics(song.path);
      if (stored) {
        return stored;
      }
      const sibling = await findSiblingLyrics(song.path);
      if (sibling) {
        return sibling;
      }
      if (song.hasLyrics && song.lrcPath) {
        return song.lrcPath;
      }
      return null;
    };
    resolvePath()
      .then(lrcPath => {
        if (!alive) {
          return;
        }
        if (!lrcPath) {
          setLoading(false);
          return;
        }
        return readLyricsFile(lrcPath).then(result => {
          if (!alive) {
            return;
          }
          // `.ywzlrc` 自带每句起止时间（可能还有中段），优先用它渲染进度；
          // 旧 `.lrc` 没有结束时间，按下一句起点补上。
          if (isYwzLyricsPath(lrcPath)) {
            const document = parseYwzLyricsDocument(result.content);
            setLines(
              document ? ywzDocumentToLyricLines(document, offsetMs) : [],
            );
          } else {
            setLines(finalizeLrcLines(parseLrc(result.content, offsetMs)));
          }
          setEncoding(result.encoding);
        });
      })
      .catch(() => {
        if (alive) {
          setLines([]);
        }
      })
      .finally(() => {
        if (alive) {
          setLoading(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [song, offsetMs, version]);

  return {lines, encoding, loading, reload};
}

export function LyricsView({
  song,
  positionMs,
  onSeek,
  offsetMs = 0,
  compact,
}: {
  song: Song | null;
  positionMs: number;
  onSeek?: (ms: number) => void;
  offsetMs?: number;
  compact?: boolean;
}) {
  const {colors, fs} = useTheme();
  const {lines, encoding, loading} = useSongLyrics(song, offsetMs);
  const activeIndex = useMemo(
    () => findActiveLyricIndex(lines, positionMs),
    [lines, positionMs],
  );
  const scrollRef = useRef<ScrollView>(null);
  const lastScrolled = useRef(-1);

  useEffect(() => {
    if (activeIndex < 0 || activeIndex === lastScrolled.current) {
      return;
    }
    lastScrolled.current = activeIndex;
    const timer = setTimeout(() => {
      scrollRef.current?.scrollTo({
        y: Math.max(0, activeIndex * (compact ? 30 : 40) - 80),
        animated: true,
      });
    }, 30);
    return () => clearTimeout(timer);
  }, [activeIndex, compact]);

  if (!song) {
    return null;
  }
  if (loading) {
    return (
      <View style={styles.center}>
        <Text style={{color: colors.textFaint, fontSize: fs(13)}}>歌词加载中…</Text>
      </View>
    );
  }
  if (lines.length === 0) {
    return (
      <View style={styles.center}>
        <Text style={{color: colors.textFaint, fontSize: fs(13)}}>
          {emptyLyricsHint(true)}
        </Text>
        {encoding && encoding !== 'UTF-8' ? (
          <Text style={{color: colors.textFaint, fontSize: fs(10), marginTop: 6}}>
            已按 {encoding} 解码
          </Text>
        ) : null}
      </View>
    );
  }

  return (
    <ScrollView
      ref={scrollRef}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={{paddingVertical: compact ? 28 : 48}}>
      {lines.map((line, index) => {
        const active = index === activeIndex;
        const activeSegment = active ? findActiveSegmentIndex(line, positionMs) : -1;
        const hasSegments = !!line.segments && line.segments.length > 1;
        return (
          <Text
            key={`${line.timeMs}-${index}`}
            onPress={() => onSeek?.(line.timeMs)}
            style={{
              paddingVertical: compact ? 6 : 8,
              paddingHorizontal: 12,
              textAlign: 'center',
              fontSize: fs(active ? 17 : 14),
              lineHeight: fs(active ? 26 : 22),
              color: active ? colors.accent : colors.textDim,
              fontWeight: active ? '700' : '400',
              opacity: active ? 1 : 0.75,
            }}>
            {hasSegments
              ? line.segments!.map((segment, segmentIndex) => (
                  <Text
                    key={`${segment.startMs}-${segmentIndex}`}
                    style={{
                      color:
                        active && segmentIndex <= activeSegment
                          ? colors.accent
                          : undefined,
                    }}>
                    {segment.text}
                    {segmentIndex < line.segments!.length - 1 ? ' ' : ''}
                  </Text>
                ))
              : line.text || '♪'}
          </Text>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  center: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
});
