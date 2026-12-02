import React, {useEffect, useMemo, useRef, useState} from 'react';
import {ScrollView, StyleSheet, Text, View} from 'react-native';

import type {LyricLine, Song} from '../types';
import {useTheme} from '../theme/theme';
import {findSiblingLyrics, readLyricsFile} from '../services/scanner';
import {emptyLyricsHint, findActiveLyricIndex, parseLrc} from '../utils/lrc';

export function useSongLyrics(song: Song | null, offsetMs = 0) {
  const [lines, setLines] = useState<LyricLine[]>([]);
  const [encoding, setEncoding] = useState<string>('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let alive = true;
    setLines([]);
    setEncoding('');
    if (!song) {
      return;
    }
    setLoading(true);
    // 扫描结果可能过期：每次切到这首歌都重新探测同目录 .lrc，找到再读。
    const resolvePath = async (): Promise<string | null> => {
      if (song.hasLyrics && song.lrcPath) {
        return song.lrcPath;
      }
      return findSiblingLyrics(song.path);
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
          setLines(parseLrc(result.content, offsetMs));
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
  }, [song, offsetMs]);

  return {lines, encoding, loading};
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
            {line.text || '♪'}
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
