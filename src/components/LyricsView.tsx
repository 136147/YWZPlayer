import React, {useEffect, useMemo, useRef, useState} from 'react';
import {ScrollView, StyleSheet, Text, View} from 'react-native';

import type {LyricLine, Song} from '../types';
import {useTheme} from '../theme/theme';
import {readLyricsFile} from '../services/scanner';
import {emptyLyricsHint, findActiveLyricIndex, parseLrc} from '../utils/lrc';

export function useSongLyrics(song: Song | null, offsetMs = 0) {
  const [lines, setLines] = useState<LyricLine[]>([]);
  const [encoding, setEncoding] = useState<string>('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let alive = true;
    setLines([]);
    setEncoding('');
    if (!song || !song.lrcPath || !song.hasLyrics) {
      return;
    }
    setLoading(true);
    readLyricsFile(song.lrcPath)
      .then(result => {
        if (!alive) {
          return;
        }
        setLines(parseLrc(result.content, offsetMs));
        setEncoding(result.encoding);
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
  if (!song.hasLyrics) {
    return (
      <View style={styles.center}>
        <Text style={{color: colors.textFaint, fontSize: fs(13)}}>
          {emptyLyricsHint(false)}
        </Text>
        <Text
          style={{
            color: colors.textFaint,
            fontSize: fs(11),
            marginTop: 8,
            textAlign: 'center',
            lineHeight: fs(17),
          }}>
          把同名 .lrc 文件放在歌曲同目录即可自动显示；\n读取歌词需要「所有文件访问」权限。
        </Text>
      </View>
    );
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
