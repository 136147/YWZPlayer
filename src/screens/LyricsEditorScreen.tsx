import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  ToastAndroid,
  View,
} from 'react-native';
import type {NativeStackScreenProps} from '@react-navigation/native-stack';

import type {RootStackParamList} from '../navigation/types';
import type {AsrEngine, AsrLanguageId, AsrModelId, LyricSegment} from '../types';
import {useLibrary} from '../state/LibraryContext';
import {usePlayer, usePlayerProgress} from '../state/PlayerContext';
import {useTheme} from '../theme/theme';
import {
  exportLyricsLrc,
  loadLyricsDocument,
  saveYwzLyrics,
  syncLyricsToPublicDir,
} from '../services/lyricsFile';
import {
  ASR_LANGUAGES,
  ASR_MODELS,
  generateLyricsDraft,
  prefetchModel,
  stopLyricsGeneration,
} from '../services/whisperAsr';
import {
  SENSEVOICE_MODEL,
  generateSenseVoiceDraft,
  getSenseVoiceLocalPath,
  prefetchSenseVoiceModel,
  stopSenseVoice,
} from '../services/senseVoiceAsr';

/** 制作页可直接切换的识别引擎（与设置页保持一致） */
const ENGINE_OPTIONS: {id: AsrEngine; label: string; note: string}[] = [
  {
    id: 'whisper',
    label: 'whisper.cpp',
    note: '普通话 small / medium，中文准确率 79%~90%；无粤语专用模型',
  },
  {
    id: 'sensevoice',
    label: 'SenseVoiceSmall',
    note: '普通话 / 粤语 / 日语 / 英语；粤语识别明显更好，模型约 239MB',
  },
];
import {getPublicLyricsDir, openDirectory, resolveModelFile} from '../services/scanner';
import {diag} from '../services/diag';
import {bumpLyricsRevision} from '../services/lyricsRevision';
import {
  lyricLinesToYwzDocument,
  splitLineIntoSegments,
} from '../utils/ywzlrc';
import arrowBackIcon from '../assets/icons/arrow_back.png';
import playArrowIcon from '../assets/icons/play_arrow.png';
import pauseIcon from '../assets/icons/pause.png';
import {IconButton} from '../components/Common';
import {useKeyboardHeight} from '../components/useKeyboardHeight';

type Props = NativeStackScreenProps<RootStackParamList, 'LyricsEditor'>;

interface EditorLine {
  key: string;
  text: string;
  startMs: number;
  endMs: number;
  segments?: LyricSegment[];
}

let lineKeySeed = 0;

function nextKey(): string {
  lineKeySeed += 1;
  return `line-${Date.now()}-${lineKeySeed}`;
}

/**
 * 编辑页时间显示：默认 mm:ss.cc；超过 1 小时显示 HH:mm:ss.cc。
 * 之前固定两位数分钟，长音频/长歌词会显示成 23:60:60 这种越界时间。
 */
function formatClock(ms: number): string {
  const total = Math.max(0, Math.round(ms));
  const hours = Math.floor(total / 3_600_000);
  const minutes = Math.floor((total % 3_600_000) / 60_000);
  const seconds = Math.floor((total % 60_000) / 1000);
  const centis = Math.floor((total % 1000) / 10);
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  const cc = String(centis).padStart(2, '0');
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${mm}:${ss}.${cc}`;
  }
  return `${mm}:${ss}.${cc}`;
}

/**
 * 时间弹窗的三段结构：分 / 秒 / 毫秒，各自独立输入与 ± 微调。
 */
type TimeUnit = 'min' | 'sec' | 'milli';
interface TimeParts {
  min: string;
  sec: string;
  milli: string;
}

/** 毫秒 → 三段（分/秒不补零方便直接输入，毫秒段保留三位） */
function msToParts(ms: number): TimeParts {
  const total = Math.max(0, Math.round(ms));
  return {
    min: String(Math.floor(total / 60_000)),
    sec: String(Math.floor((total % 60_000) / 1_000)),
    milli: String(total % 1_000),
  };
}

function partsToMs(parts: TimeParts): number {
  return (
    (Number.parseInt(parts.min, 10) || 0) * 60_000 +
    (Number.parseInt(parts.sec, 10) || 0) * 1_000 +
    (Number.parseInt(parts.milli, 10) || 0)
  );
}

/** 夹在 [0, 24h) 内：手动输入或 ± 都不会产生负时间/越界时间 */
function clampTimeMs(ms: number): number {
  return Math.min(24 * 3600 * 1000 - 1, Math.max(0, Math.round(ms)));
}

/**
 * 「拆」的默认拆分点：从中间往两边找最近的标点（，。！？；、：等），切在标点之后；
 * 找不到标点就切在正中间。返回 [上句, 下句]（已 trim）。
 */
function suggestSplit(text: string): [string, string] {
  const trimmed = text.trim();
  if (trimmed.length < 2) {
    return [trimmed, ''];
  }
  const mid = Math.floor(trimmed.length / 2);
  const punct = '，,。.！!？?；;、：:';
  for (let offset = 0; offset < trimmed.length; offset += 1) {
    const right = mid + offset;
    if (right > 0 && right < trimmed.length && punct.includes(trimmed[right - 1])) {
      return [trimmed.slice(0, right).trim(), trimmed.slice(right).trim()];
    }
    const left = mid - offset;
    if (left > 0 && left < trimmed.length && punct.includes(trimmed[left - 1])) {
      return [trimmed.slice(0, left).trim(), trimmed.slice(left).trim()];
    }
  }
  return [trimmed.slice(0, mid).trim(), trimmed.slice(mid).trim()];
}

/**
 * 时间输入解析：支持
 * - "83" / "83.5"（秒）、"83500"（毫秒）
 * - "01:23"、"01:23.45"（mm:ss.cc）
 * - "01:23:45" / "01:23:45.67"（HH:mm:ss.cc）
 */
function parseTimeInput(raw: string): number | null {
  const text = raw
    .trim()
    .replace(/：/g, ':')
    .replace(/，/g, '.')
    .replace(/,/g, '.');
  if (!text) {
    return null;
  }
  let ms: number;
  if (text.includes(':')) {
    const parts = text.split(':');
    if (parts.some(part => part === '' || Number.isNaN(Number(part)))) {
      return null;
    }
    let total = 0;
    for (const part of parts) {
      total = total * 60 + Number(part);
    }
    ms = Math.round(total * 1000);
  } else {
    const num = Number(text);
    if (Number.isNaN(num)) {
      return null;
    }
    // 不带小时/分号的数字：小于 1000 当秒，否则当毫秒
    ms = num < 1000 ? Math.round(num * 1000) : Math.round(num);
  }
  return ms >= 0 && ms < 24 * 3600 * 1000 ? ms : null;
}

function toEditorLines(
  source: {startMs: number; endMs: number; text: string; segments?: LyricSegment[]}[],
): EditorLine[] {
  return source.map(line => ({
    key: nextKey(),
    text: line.text,
    startMs: Math.max(0, Math.round(line.startMs)),
    endMs: Math.max(0, Math.round(line.endMs)),
    segments: line.segments,
  }));
}

export function LyricsEditorScreen({navigation, route}: Props) {
  const {colors, fs} = useTheme();
  const {songs, settings, updateSettings} = useLibrary();
  const keyboardHeight = useKeyboardHeight();
  const {currentSong, isPlaying, togglePlay, pause, play, seekTo} = usePlayer();
  const {positionMs, durationMs} = usePlayerProgress();
  const songId = route.params?.songId;

  const song = useMemo(() => {
    if (songId) {
      return songs.find(item => item.id === songId) ?? null;
    }
    return currentSong;
  }, [songId, songs, currentSong]);

  const [lines, setLines] = useState<EditorLine[]>([]);
  const [loading, setLoading] = useState(true);
  const [sourceLabel, setSourceLabel] = useState('');
  const [dirty, setDirty] = useState(false);
  const [syncMode, setSyncMode] = useState(false);
  const [vocalEnhance, setVocalEnhance] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [generateStage, setGenerateStage] = useState('');
  const [generateProgress, setGenerateProgress] = useState(0);
  const [saving, setSaving] = useState(false);
  /** 正在选择识别模型 / 语言（null = 不显示弹窗） */
  const [picker, setPicker] = useState<'model' | 'language' | null>(null);
  /** 「分」分句前先问停顿毫秒与结束位置：null = 不显示弹窗 */
  const [pauseTarget, setPauseTarget] = useState<EditorLine | null>(null);
  const [pauseInput, setPauseInput] = useState('300');
  const [pauseEndInput, setPauseEndInput] = useState('');
  /** 手动编辑某句开始/结束时间（null = 不显示弹窗） */
  const [timeTarget, setTimeTarget] = useState<{
    key: string;
    field: 'start' | 'end';
    label: string;
  } | null>(null);
  /** 时间弹窗里两段「分/秒/毫秒」：开始与结束时间都能改 */
  const [timeStartParts, setTimeStartParts] = useState<TimeParts>(msToParts(0));
  const [timeEndParts, setTimeEndParts] = useState<TimeParts>(msToParts(0));
  /** 「拆」把一行拆成上下两句（null = 不显示弹窗） */
  const [splitTarget, setSplitTarget] = useState<EditorLine | null>(null);
  const [splitHead, setSplitHead] = useState('');
  const [splitTail, setSplitTail] = useState('');
  /** 当前聚焦的行：排序/ 打轴后自动滚动到它并高亮，避免「不知道排到哪去了」 */
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [scrollTick, setScrollTick] = useState(0);
  const [sortedNotice, setSortedNotice] = useState(false);
  const [hintOpen, setHintOpen] = useState(false);
  const [singleKey, setSingleKey] = useState<string | null>(null);
  const singleEndRef = useRef<number | null>(null);
  const singleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 上次停止是「自动播到句尾」：位置已对齐句末，再点 ▶ 应从句首完整重播 */
  const stoppedAtEndRef = useRef(false);
  const listRef = useRef<FlatList<EditorLine> | null>(null);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;

  const positionRef = useRef(0);
  positionRef.current = positionMs;

  const clearSingleLine = useCallback(() => {
    setSingleKey(null);
    singleEndRef.current = null;
    stoppedAtEndRef.current = false;
    if (singleTimerRef.current) {
      clearTimeout(singleTimerRef.current);
      singleTimerRef.current = null;
    }
  }, []);

  /** 进入制作页先暂停播放（用户要求：进歌词制作时不要还在放歌） */
  const pausedOnEntryRef = useRef(false);
  useEffect(() => {
    if (pausedOnEntryRef.current) {
      return;
    }
    pausedOnEntryRef.current = true;
    if (isPlaying) {
      pause();
      diag('lyrics-editor', '进入歌词制作：暂停当前播放');
    }
  }, [isPlaying, pause]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    if (!song) {
      setLoading(false);
      return;
    }
    loadLyricsDocument(song)
      .then(loaded => {
        if (!alive) {
          return;
        }
        setLines(toEditorLines(loaded.document.lines));
        setSourceLabel(
          loaded.source === 'ywzlrc'
            ? '已加入 .ywzlrc'
            : loaded.source === 'lrc'
              ? '已从 .lrc 转换（保存后生成 .ywzlrc）'
              : '新建歌词',
        );
        diag(
          'lyrics-editor',
          `加载歌词：song=${song.title} source=${loaded.source} path=${loaded.path ?? '(无)'} lines=${loaded.document.lines.length}`,
        );
        setDirty(false);
      })
      .catch(error => {
        diag(
          'lyrics-editor',
          `加载歌词失败：song=${song.title} error=${error instanceof Error ? error.message : String(error)}`,
        );
        if (alive) {
          setLines([]);
          setSourceLabel('新建歌词');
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
  }, [song]);

  useEffect(() => {
    return () => {
      if (singleTimerRef.current) {
        clearTimeout(singleTimerRef.current);
      }
    };
  }, []);

  const updateLine = useCallback((key: string, patch: Partial<EditorLine>) => {
    setLines(prev =>
      prev.map(line => (line.key === key ? {...line, ...patch, key} : line)),
    );
    setDirty(true);
  }, []);

  const sortLines = useCallback((next: EditorLine[]) => {
    return [...next].sort((a, b) => a.startMs - b.startMs);
  }, []);

  /** 聚焦某句；scroll=false 时只选中不滚动，避免点选后列表跳走 */
  const focusLine = useCallback((key: string, scroll = true) => {
    setFocusedKey(key);
    if (scroll) {
      setScrollTick(value => value + 1);
    }
  }, []);

  useEffect(() => {
    if (!focusedKey) {
      return;
    }
    const index = lines.findIndex(line => line.key === focusedKey);
    if (index < 0) {
      return;
    }
    const timer = setTimeout(() => {
      try {
        listRef.current?.scrollToIndex({index, animated: true, viewPosition: 0.4});
      } catch {
        listRef.current?.scrollToOffset({offset: index * 96, animated: true});
      }
    }, 80);
    return () => clearTimeout(timer);
  }, [focusedKey, lines, scrollTick]);

  // 键盘弹出/换行编辑时，把正在编辑的那句滚到键盘上方（edge-to-edge 下窗口不会自己缩）
  const linesRef = useRef<EditorLine[]>([]);
  linesRef.current = lines;
  useEffect(() => {
    if (keyboardHeight <= 0 || !focusedKey) {
      return;
    }
    const index = linesRef.current.findIndex(line => line.key === focusedKey);
    if (index < 0) {
      return;
    }
    const timer = setTimeout(() => {
      try {
        listRef.current?.scrollToIndex({index, animated: true, viewPosition: 0.3});
      } catch {
        // 行高还没测量完时忽略，下一次输入/滚动会再触发
      }
    }, 120);
    return () => clearTimeout(timer);
  }, [focusedKey, keyboardHeight]);

  const openTimeEditor = useCallback(
    (line: EditorLine, field: 'start' | 'end') => {
      // 弹窗里开始、结束两行都能改：点哪栏只决定先改哪一段
      setTimeStartParts(msToParts(line.startMs));
      setTimeEndParts(msToParts(line.endMs));
      setTimeTarget({key: line.key, field, label: line.text});
      setFocusedKey(line.key);
    },
    [],
  );

  const confirmTimeEdit = useCallback(() => {
    const target = timeTarget;
    if (!target) {
      return;
    }
    const start = clampTimeMs(partsToMs(timeStartParts));
    const end = clampTimeMs(partsToMs(timeEndParts));
    // 结束时间至少比开始晚 200ms，避免出现 0 长度句子
    const nextEnd = Math.max(start + 200, end);
    setLines(prev =>
      sortLines(
        prev.map(line =>
          line.key === target.key
            ? {...line, startMs: start, endMs: nextEnd}
            : line,
        ),
      ),
    );
    setDirty(true);
    setFocusedKey(target.key);
    setScrollTick(value => value + 1);
    diag('lyrics-editor', `手动改时间：start=${start}ms end=${nextEnd}ms`);
    setTimeTarget(null);
  }, [sortLines, timeEndParts, timeStartParts, timeTarget]);

  /** 按开始时间自动排序，并给出「已排序」提示 + 滚回刚才选中的那句 */
  const applyAutoSort = useCallback(() => {
    setLines(prev => sortLines(prev));
    setDirty(true);
    setSortedNotice(true);
    setScrollTick(value => value + 1);
    diag('lyrics-editor', '按开始时间自动排序');
    const timer = setTimeout(() => setSortedNotice(false), 1600);
    return () => clearTimeout(timer);
  }, [sortLines]);

  /** 用当前播放位置设置这一句的开始时间，并顺带把上一句结束时间收到这里 */
  const markStart = useCallback(
    (line: EditorLine) => {
      const start = Math.max(0, Math.round(positionRef.current));
      const end = Math.max(start + 200, line.endMs);
      setLines(prev =>
        prev.map(item => {
          if (item.key === line.key) {
            return {...item, startMs: start, endMs: end};
          }
          if (item.endMs > start && item.startMs < start) {
            return {...item, endMs: start};
          }
          return item;
        }),
      );
      setDirty(true);
      focusLine(line.key);
    },
    [focusLine],
  );

  const markEnd = useCallback(
    (line: EditorLine) => {
      const end = Math.max(line.startMs + 200, Math.round(positionRef.current));
      updateLine(line.key, {endMs: end});
      focusLine(line.key);
    },
    [focusLine, updateLine],
  );

  const toggleSegments = useCallback(
    (line: EditorLine) => {
      if (line.segments && line.segments.length > 1) {
        updateLine(line.key, {segments: undefined});
        return;
      }
      // 先让用户填两段之间大概停顿多少毫秒、这一句到哪里结束，再按字数比例分配
      setPauseInput('300');
      setPauseEndInput(formatClock(line.endMs));
      setPauseTarget(line);
    },
    [updateLine],
  );

  const confirmPause = useCallback(() => {
    const target = pauseTarget;
    if (!target) {
      return;
    }
    const pause = Math.min(2000, Math.max(0, Number.parseInt(pauseInput, 10) || 0));
    const parsedEnd = parseTimeInput(pauseEndInput);
    const endMs = Math.max(
      target.startMs + 200,
      parsedEnd == null ? target.endMs : parsedEnd,
    );
    const segments = splitLineIntoSegments(target.text, target.startMs, endMs, pause);
    updateLine(target.key, {endMs, segments});
    diag(
      'lyrics-editor',
      `分句：line=${target.key} start=${target.startMs} end=${endMs} pause=${pause} segments=${segments.length}`,
    );
    setPauseTarget(null);
  }, [pauseEndInput, pauseInput, pauseTarget, updateLine]);

  /** 时间三段的手动输入：分/秒最多两位、毫秒三位，超界即时夹紧 */
  const setTimePart = useCallback(
    (which: 'start' | 'end', unit: TimeUnit, raw: string) => {
      const limit = unit === 'milli' ? 999 : unit === 'sec' ? 59 : 99;
      const maxLen = unit === 'milli' ? 3 : 2;
      const digits = raw.replace(/[^0-9]/g, '').slice(0, maxLen);
      const value = String(Math.min(limit, digits ? Number.parseInt(digits, 10) : 0));
      const setter = which === 'start' ? setTimeStartParts : setTimeEndParts;
      setter(prev => ({...prev, [unit]: value}));
    },
    [],
  );

  /** 时间三段的 ±：先折算总毫秒再拆回三段，秒满 60 会自动进位到分 */
  const stepTimePart = useCallback(
    (which: 'start' | 'end', unit: TimeUnit, dir: 1 | -1) => {
      const stepMs = unit === 'min' ? 60_000 : unit === 'sec' ? 1_000 : 10;
      const setter = which === 'start' ? setTimeStartParts : setTimeEndParts;
      setter(prev => msToParts(clampTimeMs(partsToMs(prev) + dir * stepMs)));
    },
    [],
  );

  /** 「拆」：把过长的句子拆成上下两句，时间按两行字数比例切分 */
  const openSplitEditor = useCallback((line: EditorLine) => {
    const [head, tail] = suggestSplit(line.text);
    setSplitHead(head);
    setSplitTail(tail);
    setSplitTarget(line);
    setFocusedKey(line.key);
  }, []);

  const confirmSplit = useCallback(() => {
    const target = splitTarget;
    if (!target) {
      return;
    }
    const head = splitHead.trim();
    const tail = splitTail.trim();
    if (!head || !tail) {
      ToastAndroid.show('上句和下句都不能为空', ToastAndroid.SHORT);
      return;
    }
    const start = target.startMs;
    const end = Math.max(start + 400, target.endMs);
    // 按两行字数比例分配这一句的时长，再夹在 [开始+200ms, 结束-200ms] 内
    const ratio = head.length / (head.length + tail.length);
    const splitAt = Math.min(
      end - 200,
      Math.max(start + 200, start + Math.round((end - start) * ratio)),
    );
    const next: EditorLine = {
      key: nextKey(),
      text: tail,
      startMs: splitAt,
      endMs: end,
    };
    setLines(prev =>
      sortLines(
        prev
          .map(line =>
            line.key === target.key
              ? {...line, text: head, endMs: splitAt, segments: undefined}
              : line,
          )
          .concat(next),
      ),
    );
    setDirty(true);
    setFocusedKey(target.key);
    setScrollTick(value => value + 1);
    diag(
      'lyrics-editor',
      `拆句：line=${target.key} head=${head.length}字 tail=${tail.length}字 splitAt=${splitAt}ms`,
    );
    setSplitTarget(null);
  }, [sortLines, splitHead, splitTail, splitTarget]);

  const modelOption = ASR_MODELS.find(item => item.id === settings.asrModel) ?? ASR_MODELS[0];
  const languageOption =
    ASR_LANGUAGES.find(item => item.id === settings.asrLanguage) ?? ASR_LANGUAGES[0];
  const engine = settings.asrEngine;
  const modelLabel = engine === 'sensevoice' ? SENSEVOICE_MODEL.label : modelOption.label;
  /** 在制作页直接切换识别引擎；缺模型时顺手开始后台下载 */
  const pickEngine = useCallback(
    (next: AsrEngine) => {
      setPicker(null);
      if (next === settings.asrEngine) {
        return;
      }
      updateSettings({asrEngine: next});
      diag('lyrics-editor', `切换识别引擎：${next}`);
      if (next !== 'sensevoice') {
        return;
      }
      getSenseVoiceLocalPath()
        .then(local => {
          if (local) {
            return;
          }
          prefetchSenseVoiceModel();
          Alert.alert(
            '正在后台下载 SenseVoiceSmall',
            `${SENSEVOICE_MODEL.sizeLabel}，进度在通知栏看，可以切走或锁屏。下载完再点「AI 识别」就用 SenseVoice。`,
          );
        })
        .catch(() => undefined);
    },
    [settings.asrEngine, updateSettings],
  );

  /** 当前歌词文件全部句子的字数（不是整首歌的时长/字数） */
  const totalChars = useMemo(
    () => lines.reduce((sum, line) => sum + Array.from(line.text).length, 0),
    [lines],
  );

  const onSelectModel = useCallback(
    (model: AsrModelId) => {
      setPicker(null);
      if (settings.asrEngine === 'sensevoice') {
        diag('lyrics-editor', '选择 SenseVoice 模型');
        prefetchSenseVoiceModel();
        Alert.alert(
          '正在后台下载 SenseVoiceSmall',
          `${SENSEVOICE_MODEL.sizeLabel}，进度在通知栏看，可以切走或锁屏。下载完再点「AI 识别」就用 SenseVoice。`,
        );
        return;
      }
      const option = ASR_MODELS.find(item => item.id === model);
      if (!option) {
        return;
      }
      updateSettings({asrModel: model});
      diag('lyrics-editor', `选择识别模型：${option.label}（${option.sizeLabel}）`);
      resolveModelFile(option.fileName)
        .then(local => {
          if (local) {
            return;
          }
          prefetchModel(model).catch(() => undefined);
          Alert.alert(
            `正在后台下载 ${option.label}`,
            `${option.sizeLabel}，进度在通知栏看，可以切走或锁屏。下载完再点「AI 识别」就用这个模型。`,
          );
        })
        .catch(() => undefined);
    },
    [settings.asrEngine, updateSettings],
  );

  const onSelectLanguage = useCallback(
    (language: AsrLanguageId) => {
      setPicker(null);
      updateSettings({asrLanguage: language});
      diag('lyrics-editor', `选择识别语言：${language}`);
    },
    [updateSettings],
  );

  const removeLine = useCallback((key: string) => {
    setLines(prev => prev.filter(line => line.key !== key));
    setDirty(true);
    clearSingleLine();
  }, [clearSingleLine]);

  const addLine = useCallback(() => {
    const start = Math.max(0, Math.round(positionRef.current));
    const line: EditorLine = {
      key: nextKey(),
      text: '',
      startMs: start,
      endMs: start + 3000,
    };
    setLines(prev => sortLines([...prev, line]));
    setDirty(true);
  }, [sortLines]);

  /** 停在句末：暂停，并把播放位置对齐到句末——左上角时间与句末一致，再点 ▶ 也不会从半截续播 */
  const stopSingleLine = useCallback(() => {
    if (singleTimerRef.current) {
      clearTimeout(singleTimerRef.current);
      singleTimerRef.current = null;
    }
    pause();
    const end = singleEndRef.current;
    if (end != null) {
      stoppedAtEndRef.current = true;
      // 句末可能贴着歌曲结尾：seek 到 duration 会让播放器进入结束态并触发自动切歌，
      // 留 10ms 余量（对显示无感），确保停稳后不会把歌曲切走
      const target = durationMs > 0 ? Math.min(end, Math.max(0, durationMs - 10)) : end;
      seekTo(target);
      diag('lyrics-editor', `单句试听到句尾停止：对齐到 ${target}（句末 ${end}）`);
    } else {
      diag('lyrics-editor', `单句试听停止：pos=${positionRef.current}`);
    }
  }, [durationMs, pause, seekTo]);

  /** 单句试听的定时器：到句尾自动暂停（保留 singleKey，方便再次点 ▶ 重播） */
  const armSingleTimer = useCallback(
    (durationMs: number) => {
      if (singleTimerRef.current) {
        clearTimeout(singleTimerRef.current);
      }
      singleTimerRef.current = setTimeout(stopSingleLine, Math.max(60, durationMs));
    },
    [stopSingleLine],
  );

  /** 单句试听：独立控制播放/暂停/继续；播到该句结束位置自动暂停，再点 ▶ 从头重播 */
  const playSingleLine = useCallback(
    (line: EditorLine) => {
      if (generating) {
        ToastAndroid.show('正在识别，先取消识别再试听', ToastAndroid.SHORT);
        return;
      }
      const sameLine = singleKey === line.key;
      if (sameLine && isPlaying) {
        // 单句播放中：暂停，保留句标记，稍后可以继续
        pause();
        stoppedAtEndRef.current = false;
        if (singleTimerRef.current) {
          clearTimeout(singleTimerRef.current);
          singleTimerRef.current = null;
        }
        diag('lyrics-editor', `单句试听暂停：pos=${positionRef.current}`);
        ToastAndroid.show('已暂停这一句，再点 ▶ 继续', ToastAndroid.SHORT);
        return;
      }
      singleEndRef.current = line.endMs;
      if (sameLine) {
        if (stoppedAtEndRef.current) {
          // 上次是播到句尾自动停止（位置已对齐句末）：再点 ▶ 从句首完整重播
          stoppedAtEndRef.current = false;
          seekTo(line.startMs);
          armSingleTimer(line.endMs - line.startMs + 30);
          if (!isPlaying) {
            play();
          }
          diag(
            'lyrics-editor',
            `单句试听重播：start=${line.startMs} end=${line.endMs}`,
          );
          return;
        }
        // 同一句的暂停状态：从当前位置继续
        armSingleTimer(line.endMs - positionRef.current + 30);
        if (!isPlaying) {
          play();
        }
        diag(
          'lyrics-editor',
          `单句试听继续：pos=${positionRef.current} start=${line.startMs} end=${line.endMs}`,
        );
        return;
      }
      // 换一句：先定位到句首再播，避免从上一句的播放位置起播
      stoppedAtEndRef.current = false;
      seekTo(line.startMs);
      setSingleKey(line.key);
      armSingleTimer(line.endMs - line.startMs + 30);
      if (!isPlaying) {
        play();
      }
      diag(
        'lyrics-editor',
        `单句试听：start=${line.startMs} end=${line.endMs} text=${line.text}`,
      );
    },
    [armSingleTimer, generating, isPlaying, pause, play, seekTo, singleKey],
  );

  // 进度兜底 + 停点校时：positionMs 每 500ms 更新一次；离句尾不足 0.6s 时按
  // 「剩余时长 + 30ms」重新校时，停止点误差 ≤30ms；越过句尾立即停止并对齐句末。
  useEffect(() => {
    if (!singleKey) {
      return;
    }
    const end = singleEndRef.current;
    if (end == null) {
      return;
    }
    if (!stoppedAtEndRef.current && positionMs >= end) {
      stopSingleLine();
      return;
    }
    if (isPlaying && positionMs < end - 30) {
      const remaining = end - positionMs;
      if (remaining <= 600) {
        armSingleTimer(remaining + 30);
      }
    }
  }, [positionMs, singleKey, isPlaying, armSingleTimer, stopSingleLine]);

  /** 打轴模式：点一行就把该行开始时间设为当前播放位置 */
  const onRowPress = useCallback(
    (line: EditorLine) => {
      focusLine(line.key, false);
      if (syncMode) {
        markStart(line);
      }
    },
    [focusLine, markStart, syncMode],
  );

  const onGenerate = useCallback(() => {
    if (!song) {
      return;
    }
    Alert.alert(
      '语音识别初稿',
      `用手机本地模型（${modelLabel} · ${languageOption.label}）识别这首歌的人声，生成逐句初稿。识别质量有限（尤其有伴奏时），生成后需要手动校对打轴。\n\n这会覆盖当前编辑内容。`,
      [
        {text: '取消', style: 'cancel'},
        {
          text: '开始识别',
          onPress: () => {
            clearSingleLine();
            if (isPlaying) {
              pause();
            }
            setGenerating(true);
            setGenerateStage('准备模型…');
            setGenerateProgress(0);
            diag(
              'lyrics-editor',
              `开始 AI 识别：song=${song.title} model=${settings.asrModel} language=${settings.asrLanguage} vocalEnhance=${vocalEnhance} lines=${lines.length}`,
            );
            const onProgress = (
              stage: 'download' | 'decode' | 'transcribe',
              progress: number,
              detail?: string,
            ) => {
              setGenerateStage(
                detail ??
                  (stage === 'decode'
                    ? '解码音频…'
                    : stage === 'download'
                      ? '下载模型…'
                      : '识别中…'),
              );
              setGenerateProgress(Math.round(progress));
            };
            const task =
              settings.asrEngine === 'sensevoice'
                ? generateSenseVoiceDraft(song, {
                    vocalEnhance,
                    language: settings.asrLanguage,
                    onProgress,
                  })
                : generateLyricsDraft(song, {
                    vocalEnhance,
                    model: settings.asrModel,
                    language: settings.asrLanguage,
                    onProgress,
                  });
            task
              .then(result => {
                setLines(toEditorLines(result.lines));
                setSourceLabel(
                  result.lines.length > 0
                    ? `AI 初稿（${result.language}，需校对）`
                    : 'AI 没有识别出可用歌词',
                );
                setDirty(true);
                diag(
                  'lyrics-editor',
                  `AI 识别完成：language=${result.language} lines=${result.lines.length}`,
                );
              })
              .catch(error => {
                const message = String((error as Error)?.message ?? error);
                diag('lyrics-editor', `AI 识别失败：${message}`);
                if (message.includes('取消') || message.includes('cancel')) {
                  ToastAndroid.show('识别已取消', ToastAndroid.SHORT);
                } else {
                  Alert.alert('识别失败', message);
                }
              })
              .finally(() => {
                setGenerating(false);
                setGenerateStage('');
              });
          },
        },
      ],
    );
  }, [
    clearSingleLine,
    isPlaying,
    languageOption.label,
    lines.length,
    modelLabel,
    pause,
    settings.asrEngine,
    settings.asrModel,
    settings.asrLanguage,
    song,
    vocalEnhance,
  ]);

  const onCancelGenerate = useCallback(() => {
    if (settings.asrEngine === 'sensevoice') {
      stopSenseVoice();
    } else {
      stopLyricsGeneration();
    }
    setGenerating(false);
    setGenerateStage('');
    diag('lyrics-editor', '用户取消 AI 识别');
  }, [settings.asrEngine]);

  const onSave = useCallback(async () => {
    if (!song) {
      return;
    }
    setSaving(true);
    try {
      const document = lyricLinesToYwzDocument(
        lines.map(line => ({
          timeMs: line.startMs,
          endMs: line.endMs,
          text: line.text,
          segments: line.segments,
        })),
        {title: song.title, artist: song.artist},
      );
      const path = await saveYwzLyrics(song, document);
      // 通知所有正在用歌词的地方重读（桌面歌词 / 歌词页），否则悬浮窗还是保存前的旧歌词
      bumpLyricsRevision();
      setDirty(false);
      // 同步一份到公共目录 Download/YWZPlayer/lyrics：Android/data 系统文件管理器通常进不去
      const publicDir = await syncLyricsToPublicDir().catch(() => null);
      diag(
        'lyrics-editor',
        `保存歌词：song=${song.title} path=${path} lines=${lines.length}` +
          ` publicDir=${publicDir ?? '(同步失败)'}`,
      );
      Alert.alert(
        '已保存',
        `歌词已写入：\n${path}` +
          (publicDir
            ? `\n\n已同步导出到：\n${publicDir}`
            : '\n\n同步到公共目录失败：可能未开启「所有文件访问」权限。'),
        [
          {
            // Android 弹窗最多 3 个按钮：打开目录 / 继续编辑 / 返回歌词页
            text: '打开目录',
            onPress: () => {
              const fallbackDir =
                path.slice(0, Math.max(0, path.lastIndexOf('/')));
              // 公共目录 Download/YWZPlayer/lyrics 系统文件管理器可进入；
              // 同步失败时也要问一次原生公共目录，最后才退回保存目录（Android/data 通常打不开）。
              const target = publicDir
                ? Promise.resolve(publicDir)
                : getPublicLyricsDir().catch(() => null);
              target
                .then(dir => openDirectory(dir ?? fallbackDir))
                .then(opened => {
                  diag(
                    'lyrics-editor',
                    `打开目录：dir=${publicDir ?? '(同步失败)'} opened=${opened}`,
                  );
                  if (!opened) {
                    ToastAndroid.show(
                      '系统文件管理器打不开该目录，歌词已同步到 Download/YWZPlayer/lyrics',
                      ToastAndroid.SHORT,
                    );
                  }
                })
                .catch(error => {
                  diag('lyrics-editor', `打开目录失败：${String(error)}`);
                  ToastAndroid.show('打开目录失败', ToastAndroid.SHORT);
                });
            },
          },
          {text: '继续编辑'},
          {text: '返回歌词页', onPress: () => navigation.goBack()},
        ],
      );
    } catch (error) {
      const message = String((error as Error)?.message ?? error);
      diag('lyrics-editor', `保存失败：song=${song.title} error=${message}`);
      Alert.alert(
        '保存失败',
        `${message}\n\n如果提示 EPERM，说明歌曲目录没有写权限：新版会优先保存到 App 内部歌词目录，「设置 → 所有文件访问权限」只影响扫描歌曲目录里的 .lrc。`,
      );
    } finally {
      setSaving(false);
    }
  }, [lines, navigation, song]);

  const onExportLrc = useCallback(async () => {
    if (!song) {
      return;
    }
    try {
      const document = lyricLinesToYwzDocument(
        lines.map(line => ({
          timeMs: line.startMs,
          endMs: line.endMs,
          text: line.text,
        })),
        {title: song.title, artist: song.artist},
      );
      const path = await exportLyricsLrc(song, document);
      bumpLyricsRevision();
      const publicDir = await syncLyricsToPublicDir().catch(() => null);
      Alert.alert(
        '已导出 LRC',
        `${path}` +
          (publicDir
            ? `\n\n已同步导出到：\n${publicDir}`
            : '\n\n同步到公共目录失败：可能未开启「所有文件访问」权限。'),
      );
    } catch (error) {
      Alert.alert('导出失败', String((error as Error)?.message ?? error));
    }
  }, [lines, song]);

  const onBack = useCallback(() => {
    if (generating) {
      Alert.alert('识别进行中', '返回会取消当前识别，确定离开吗？', [
        {text: '继续识别', style: 'cancel'},
        {
          text: '取消识别并返回',
          style: 'destructive',
          onPress: () => {
            stopLyricsGeneration();
            setGenerating(false);
            diag('lyrics-editor', '识别中返回：已取消识别');
            navigation.goBack();
          },
        },
      ]);
      return;
    }
    if (!dirtyRef.current) {
      navigation.goBack();
      return;
    }
    Alert.alert('还没有保存', '要保存这次的歌词修改吗？', [
      {text: '取消', style: 'cancel'},
      {text: '不保存', style: 'destructive', onPress: () => navigation.goBack()},
      {text: '保存', onPress: () => onSave().then(() => undefined)},
    ]);
  }, [generating, navigation, onSave]);

  const renderLine = useCallback(
    ({item, index}: {item: EditorLine; index: number}) => {
      const activeSegments = item.segments && item.segments.length > 1;
      const focused = focusedKey === item.key;
      const playingThis = singleKey === item.key && isPlaying;
      return (
        <View
          style={[
            styles.lineRow,
            {
              borderColor: focused ? colors.accent : colors.border,
              backgroundColor: focused ? colors.surfaceHigh : colors.surface,
            },
          ]}>
          <View style={styles.lineIndexWrap}>
            <Text style={{color: colors.textFaint, fontSize: fs(10)}}>
              {index + 1}
            </Text>
            <Pressable
              onPress={() => openTimeEditor(item, 'start')}
              hitSlop={6}
              accessibilityLabel="手动调整开始时间">
              <Text
                numberOfLines={1}
                style={{
                  color: colors.accent,
                  fontSize: fs(10),
                  marginTop: 2,
                  minWidth: 54,
                  fontVariant: ['tabular-nums'],
                  textDecorationLine: 'underline',
                }}>
                {formatClock(item.startMs)}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => openTimeEditor(item, 'end')}
              hitSlop={6}
              accessibilityLabel="手动调整结束时间">
              <Text
                numberOfLines={1}
                style={{
                  color: colors.textFaint,
                  fontSize: fs(9),
                  minWidth: 50,
                  fontVariant: ['tabular-nums'],
                  textDecorationLine: 'underline',
                }}>
                {formatClock(item.endMs)}
              </Text>
            </Pressable>
          </View>
          <View style={styles.lineMain}>
            <Pressable
              onPress={() => onRowPress(item)}
              onLongPress={() => seekTo(item.startMs)}
              style={styles.lineTextWrap}>
              <TextInput
                value={item.text}
                onChangeText={text =>
                  updateLine(item.key, {text, segments: undefined})
                }
                onFocus={() => setFocusedKey(item.key)}
                placeholder={syncMode ? '点文字区按当前播放位置打轴…' : '输入这一句歌词'}
                placeholderTextColor={colors.textFaint}
                multiline
                scrollEnabled={false}
                textAlignVertical="top"
                style={{
                  color: colors.text,
                  fontSize: fs(14),
                  lineHeight: fs(20),
                  paddingVertical: 4,
                  paddingHorizontal: 0,
                }}
              />
            </Pressable>
            {activeSegments ? (
              <Text
                numberOfLines={1}
                style={{color: colors.textFaint, fontSize: fs(9), marginTop: 2}}>
                中段 {item.segments!.length} 段：
                {item.segments!.map(segment => segment.text).join(' / ')}
              </Text>
            ) : null}
            <View style={styles.lineActions}>
              <SmallAction
                label={playingThis ? '❚❚' : '▶'}
                onPress={() => playSingleLine(item)}
                color={playingThis ? colors.accent : colors.textDim}
                borderColor={colors.border}
              />
              <SmallAction
                label="起"
                onPress={() => markStart(item)}
                color={colors.textDim}
                borderColor={colors.border}
                highlight={syncMode}
              />
              <SmallAction
                label="止"
                onPress={() => markEnd(item)}
                color={colors.textDim}
                borderColor={colors.border}
              />
              <SmallAction
                label="分"
                onPress={() => toggleSegments(item)}
                color={activeSegments ? colors.accent : colors.textDim}
                borderColor={colors.border}
              />
              <SmallAction
                label="拆"
                onPress={() => openSplitEditor(item)}
                color={colors.textDim}
                borderColor={colors.border}
              />
              <SmallAction
                label="删"
                onPress={() => removeLine(item.key)}
                color="#E06C6C"
                borderColor={colors.border}
              />
            </View>
            {focused ? (
              <View
                accessibilityLabel="当前选中句已满格渲染"
                style={[styles.focusedBar, {backgroundColor: colors.accent}]}
              />
            ) : null}
          </View>
        </View>
      );
    },
    [
      colors,
      focusedKey,
      fs,
      isPlaying,
      markEnd,
      markStart,
      openSplitEditor,
      openTimeEditor,
      onRowPress,
      playSingleLine,
      removeLine,
      seekTo,
      singleKey,
      syncMode,
      toggleSegments,
      updateLine,
    ],
  );

  // 弹窗在键盘弹出时整体抬高，避免时间三段/拆句输入被输入法盖住
  const overlayPad =
    keyboardHeight > 0 ? {paddingBottom: keyboardHeight + 12} : null;

  if (!song) {
    return (
      <View style={[styles.root, {backgroundColor: colors.background}]}>
        <Header title="歌词制作" onBack={() => navigation.goBack()} />
        <View style={styles.center}>
          <Text style={{color: colors.textDim, fontSize: fs(14)}}>
            先播放一首歌，再制作它的歌词
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View
      style={[
        styles.root,
        {backgroundColor: colors.background, paddingBottom: keyboardHeight},
      ]}>
      <View style={styles.header}>
        <IconButton
          icon={arrowBackIcon}
          onPress={onBack}
          size={40}
        />
        <View style={styles.headerTitle}>
          <Text style={{color: colors.text, fontSize: fs(15), fontWeight: '700'}}>
            歌词制作
          </Text>
          <Text
            numberOfLines={1}
            style={{color: colors.textDim, fontSize: fs(11), marginTop: 2}}>
            {song.title} · {song.artist}
          </Text>
        </View>
        <IconButton
          icon={isPlaying ? pauseIcon : playArrowIcon}
          onPress={() => {
            clearSingleLine();
            togglePlay();
          }}
          size={40}
          color={colors.accent}
        />
      </View>

      <View style={styles.statusBar}>
        <Text
          style={{
            color: colors.accent,
            fontSize: fs(13),
            fontWeight: '700',
            minWidth: 78,
            fontVariant: ['tabular-nums'],
          }}>
          {formatClock(positionMs)}
        </Text>
        <Text style={{color: colors.textFaint, fontSize: fs(10), flex: 1}} numberOfLines={1}>
          {sourceLabel} · 共 {lines.length} 句
        </Text>
        <Text
          accessibilityLabel="当前歌词文件总字数"
          style={{color: colors.textDim, fontSize: fs(10), marginRight: 6}}>
          全文 {totalChars} 字
        </Text>
        <Pressable
          onPress={() => setVocalEnhance(value => !value)}
          style={[
            styles.chip,
            {
              borderColor: vocalEnhance ? colors.accent : colors.border,
              backgroundColor: vocalEnhance ? colors.surfaceHigh : colors.surface,
            },
          ]}>
          <Text
            style={{
              color: vocalEnhance ? colors.accent : colors.textDim,
              fontSize: fs(10),
              fontWeight: '600',
            }}>
            人声增强{vocalEnhance ? '开' : '关'}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setSyncMode(value => !value)}
          style={[
            styles.chip,
            {
              borderColor: syncMode ? colors.accent : colors.border,
              backgroundColor: syncMode ? colors.accent : colors.surface,
            },
          ]}>
          <Text
            style={{
              color: syncMode ? '#15171C' : colors.textDim,
              fontSize: fs(10),
              fontWeight: '700',
            }}>
            打轴模式
          </Text>
        </Pressable>
      </View>

      <View style={styles.asrRow}>
        <Pressable
          onPress={() => setPicker('model')}
          style={[styles.chip, {borderColor: colors.border, backgroundColor: colors.surface}]}>
          <Text style={{color: colors.textDim, fontSize: fs(10), fontWeight: '600'}}>
            {modelLabel}
          </Text>
        </Pressable>
        <Pressable
          onPress={() => setPicker('language')}
          style={[styles.chip, {borderColor: colors.border, backgroundColor: colors.surface}]}>
          <Text style={{color: colors.textDim, fontSize: fs(10), fontWeight: '600'}}>
            语言：{languageOption.label}
          </Text>
        </Pressable>
        <Pressable
          onPress={applyAutoSort}
          style={[
            styles.chip,
            {
              borderColor: sortedNotice ? colors.accent : colors.border,
              backgroundColor: sortedNotice ? colors.accent : colors.surface,
            },
          ]}>
          <Text
            style={{
              color: sortedNotice ? '#15171C' : colors.textDim,
              fontSize: fs(10),
              fontWeight: '700',
            }}>
            {sortedNotice ? '已排序' : '排序'}
          </Text>
        </Pressable>
        <View style={{flex: 1}} />
        <Pressable
          onPress={() => setHintOpen(value => !value)}
          hitSlop={8}
          accessibilityLabel="操作提示"
          style={[
            styles.hintButton,
            {
              borderColor: hintOpen ? colors.accent : colors.border,
              backgroundColor: hintOpen ? colors.accent : colors.surface,
            },
          ]}>
          <Text
            style={{
              color: hintOpen ? '#15171C' : colors.textDim,
              fontSize: fs(12),
              fontWeight: '900',
            }}>
            !
          </Text>
        </Pressable>
      </View>

      {hintOpen ? (
        <View style={styles.hintOverlay} pointerEvents="box-none">
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setHintOpen(false)}
          />
          <View
            style={[
              styles.hintPanel,
              {
                backgroundColor: colors.surface,
                borderColor: colors.accent,
                shadowColor: '#000',
              },
            ]}>
            <View style={styles.hintHeader}>
              <View style={[styles.hintDot, {backgroundColor: colors.accent}]}>
                <Text style={{color: '#15171C', fontSize: fs(11), fontWeight: '900'}}>!</Text>
              </View>
              <Text style={{color: colors.text, fontSize: fs(13), fontWeight: '700'}}>
                打轴提示
              </Text>
              <View style={{flex: 1}} />
              <Pressable
                onPress={() => setHintOpen(false)}
                hitSlop={10}
                style={styles.hintClose}>
                <Text style={{color: colors.accent, fontSize: fs(11), fontWeight: '700'}}>
                  知道了
                </Text>
              </Pressable>
            </View>
            <Text style={{color: colors.textDim, fontSize: fs(11), lineHeight: 18, marginTop: 8}}>
              · 点左侧时间可手动改开始/结束（分 / 秒 / 毫秒三段，± 步长 1/1/10）{'\n'}
              · ▶ 独立控制当前句的播放/暂停/继续，播到句尾自动暂停，再点可重播{'\n'}
              · 「起/止」用当前位置打轴；「分」把一句拆成多段，「拆」把过长的句子拆成上下两行
            </Text>
            <Text style={{color: colors.textFaint, fontSize: fs(10), marginTop: 8}}>
              点空白处收起
            </Text>
          </View>
        </View>
      ) : null}

      {generating ? (
        <View style={[styles.progressBox, {borderColor: colors.border, backgroundColor: colors.surface}]}>
          <ActivityIndicator color={colors.accent} />
          <View style={{flex: 1, marginLeft: 10}}>
            <Text style={{color: colors.text, fontSize: fs(12)}}>
              {generateStage} {generateProgress > 0 ? `${generateProgress}%` : ''}
            </Text>
            <View style={[styles.progressTrack, {backgroundColor: colors.surfaceHigh}]}>
              <View
                style={{
                  width: `${Math.min(100, generateProgress)}%`,
                  height: 4,
                  borderRadius: 2,
                  backgroundColor: colors.accent,
                }}
              />
            </View>
          </View>
          <Pressable onPress={onCancelGenerate} style={styles.cancelButton}>
            <Text style={{color: colors.textDim, fontSize: fs(12)}}>取消</Text>
          </Pressable>
        </View>
      ) : null}

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : (
        <FlatList
          ref={listRef}
          data={lines}
          keyExtractor={item => item.key}
          renderItem={renderLine}
          contentContainerStyle={{padding: 10, paddingBottom: 24}}
          keyboardShouldPersistTaps="handled"
          initialNumToRender={12}
          maxToRenderPerBatch={12}
          onScrollToIndexFailed={info => {
            listRef.current?.scrollToOffset({
              offset: Math.max(0, info.averageItemLength * info.index),
              animated: true,
            });
          }}
          ListEmptyComponent={
            <View style={styles.center}>
              <Text style={{color: colors.textDim, fontSize: fs(13), textAlign: 'center'}}>
                还没有歌词句子。{'\n'}
                播放到要出现歌词的位置，点「添加一句」，或直接用「AI 识别」生成初稿。
              </Text>
            </View>
          }
        />
      )}

      <View style={[styles.toolbar, {borderTopColor: colors.border}]}>
        <ToolbarButton label="添加一句" onPress={addLine} color={colors.text} borderColor={colors.border} bg={colors.surface} />
        <ToolbarButton
          label={generating ? '识别中…' : 'AI 识别'}
          onPress={onGenerate}
          color={colors.accent}
          borderColor={colors.accent}
          bg={colors.surface}
          disabled={generating}
        />
        <ToolbarButton label="导出 LRC" onPress={onExportLrc} color={colors.textDim} borderColor={colors.border} bg={colors.surface} />
        <ToolbarButton
          label={saving ? '保存中…' : dirty ? '保存*' : '保存'}
          onPress={onSave}
          color="#15171C"
          borderColor={colors.accent}
          bg={colors.accent}
          disabled={saving}
        />
      </View>

      <Modal
        transparent
        visible={picker !== null}
        animationType="fade"
        onRequestClose={() => setPicker(null)}>
        <Pressable style={styles.modalOverlay} onPress={() => setPicker(null)}>
          <View
            style={[
              styles.modalCard,
              {backgroundColor: colors.surface, borderColor: colors.border},
            ]}>
            <Text style={{color: colors.text, fontSize: fs(14), fontWeight: '700'}}>
              {picker === 'model' ? '识别引擎与模型' : '选择识别语言'}
            </Text>
            {picker === 'model' ? (
              <>
                <Text style={{color: colors.textFaint, fontSize: fs(10), marginTop: 10}}>
                  识别引擎
                </Text>
                {ENGINE_OPTIONS.map(item => {
                  const active = engine === item.id;
                  return (
                    <Pressable
                      key={item.id}
                      onPress={() => pickEngine(item.id)}
                      style={[
                        styles.modalItem,
                        {borderColor: active ? colors.accent : colors.border},
                      ]}>
                      <View style={{flexDirection: 'row', alignItems: 'center', gap: 6}}>
                        <Text
                          style={{
                            color: active ? colors.accent : colors.text,
                            fontSize: fs(12),
                            fontWeight: '700',
                          }}>
                          {item.label}
                        </Text>
                        {active ? (
                          <Text
                            style={{color: colors.accent, fontSize: fs(9), fontWeight: '800'}}>
                            当前
                          </Text>
                        ) : null}
                      </View>
                      <Text style={{color: colors.textFaint, fontSize: fs(10), marginTop: 2}}>
                        {item.note}
                      </Text>
                    </Pressable>
                  );
                })}
                <Text style={{color: colors.textFaint, fontSize: fs(10), marginTop: 10}}>
                  {engine === 'sensevoice' ? 'SenseVoice 模型' : 'whisper.cpp 模型'}
                </Text>
                {engine === 'sensevoice' ? (
                  <Pressable
                    onPress={() => {
                      setPicker(null);
                      getSenseVoiceLocalPath()
                        .then(local => {
                          if (local) {
                            return;
                          }
                          prefetchSenseVoiceModel();
                          Alert.alert(
                            '正在后台下载 SenseVoiceSmall',
                            `${SENSEVOICE_MODEL.sizeLabel}，进度在通知栏看，可以切走或锁屏。下载完再点「AI 识别」就用 SenseVoice。`,
                          );
                        })
                        .catch(() => undefined);
                    }}
                    style={[styles.modalItem, {borderColor: colors.accent}]}>
                    <Text style={{color: colors.accent, fontSize: fs(12), fontWeight: '700'}}>
                      {SENSEVOICE_MODEL.label} · {SENSEVOICE_MODEL.sizeLabel}
                    </Text>
                    <Text style={{color: colors.textFaint, fontSize: fs(10), marginTop: 2}}>
                      {SENSEVOICE_MODEL.note}
                    </Text>
                  </Pressable>
                ) : (
                  ASR_MODELS.map(option => (
                    <Pressable
                      key={option.id}
                      onPress={() => onSelectModel(option.id)}
                      style={[
                        styles.modalItem,
                        {
                          borderColor:
                            option.id === settings.asrModel
                              ? colors.accent
                              : colors.border,
                        },
                      ]}>
                      <Text
                        style={{
                          color:
                            option.id === settings.asrModel ? colors.accent : colors.text,
                          fontSize: fs(12),
                          fontWeight: '700',
                        }}>
                        {option.label} · {option.sizeLabel}
                      </Text>
                      <Text style={{color: colors.textFaint, fontSize: fs(10), marginTop: 2}}>
                        {option.note}
                      </Text>
                    </Pressable>
                  ))
                )}
              </>
            ) : (
              ASR_LANGUAGES.map(option => (
                <Pressable
                  key={option.id}
                  onPress={() => onSelectLanguage(option.id)}
                  style={[
                    styles.modalItem,
                    {
                      borderColor:
                        option.id === settings.asrLanguage
                          ? colors.accent
                          : colors.border,
                    },
                  ]}>
                  <Text
                    style={{
                      color:
                        option.id === settings.asrLanguage ? colors.accent : colors.text,
                      fontSize: fs(12),
                      fontWeight: '700',
                    }}>
                    {option.label}
                  </Text>
                </Pressable>
              ))
            )}
          </View>
        </Pressable>
      </Modal>

      <Modal
        transparent
        visible={pauseTarget !== null}
        animationType="fade"
        onRequestClose={() => setPauseTarget(null)}>
        <View style={[styles.modalOverlay, overlayPad]}>
          <View
            style={[
              styles.modalCard,
              {backgroundColor: colors.surface, borderColor: colors.border},
            ]}>
            <Text style={{color: colors.text, fontSize: fs(14), fontWeight: '700'}}>
              分段停顿与结束位置
            </Text>
            <Text style={{color: colors.textDim, fontSize: fs(11), marginTop: 6}}>
              「{pauseTarget?.text ?? ''}」按空格拆成多段；每两段之间留多少毫秒空拍、这一句在哪里结束，都可以控制。
            </Text>
            <View style={{flexDirection: 'row', gap: 8}}>
              <View style={{flex: 1}}>
                <Text style={{color: colors.textFaint, fontSize: fs(10), marginTop: 8}}>
                  段间停顿（毫秒）
                </Text>
                <TextInput
                  value={pauseInput}
                  onChangeText={setPauseInput}
                  keyboardType="number-pad"
                  placeholder="300"
                  placeholderTextColor={colors.textFaint}
                  style={[
                    styles.pauseInput,
                    {
                      color: colors.text,
                      borderColor: colors.border,
                      backgroundColor: colors.background,
                    },
                  ]}
                />
              </View>
              <View style={{flex: 1}}>
                <Text style={{color: colors.textFaint, fontSize: fs(10), marginTop: 8}}>
                  结束位置
                </Text>
                <TextInput
                  value={pauseEndInput}
                  onChangeText={setPauseEndInput}
                  keyboardType="numbers-and-punctuation"
                  placeholder="00:00.00"
                  placeholderTextColor={colors.textFaint}
                  style={[
                    styles.pauseInput,
                    {
                      color: colors.text,
                      borderColor: colors.border,
                      backgroundColor: colors.background,
                    },
                  ]}
                />
              </View>
            </View>
            <View style={styles.pauseShortcuts}>
              {['100', '200', '300', '500', '800'].map(value => (
                <Pressable
                  key={value}
                  onPress={() => setPauseInput(value)}
                  style={[styles.pauseShortcut, {borderColor: colors.border}]}>
                  <Text style={{color: colors.textDim, fontSize: fs(10)}}>{value}ms</Text>
                </Pressable>
              ))}
              <Pressable
                onPress={() =>
                  setPauseEndInput(formatClock(Math.round(positionRef.current)))
                }
                style={[styles.pauseShortcut, {borderColor: colors.accent}]}>
                <Text style={{color: colors.accent, fontSize: fs(10), fontWeight: '700'}}>
                  结束=当前位置
                </Text>
              </Pressable>
            </View>
            <View style={styles.modalActions}>
              <Pressable
                onPress={() => setPauseTarget(null)}
                style={[styles.modalButton, {borderColor: colors.border}]}>
                <Text style={{color: colors.textDim, fontSize: fs(12)}}>取消</Text>
              </Pressable>
              <Pressable
                onPress={confirmPause}
                style={[styles.modalButton, {backgroundColor: colors.accent}]}>
                <Text style={{color: '#15171C', fontSize: fs(12), fontWeight: '700'}}>
                  按空格分句
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        transparent
        visible={timeTarget !== null}
        animationType="fade"
        onRequestClose={() => setTimeTarget(null)}>
        <View style={[styles.modalOverlay, overlayPad]}>
          <View
            style={[
              styles.modalCard,
              {backgroundColor: colors.surface, borderColor: colors.border},
            ]}>
            <Text style={{color: colors.text, fontSize: fs(14), fontWeight: '700'}}>
              {timeTarget?.field === 'start' ? '调整开始时间' : '调整结束时间'}
            </Text>
            <Text style={{color: colors.textDim, fontSize: fs(10), marginTop: 4}}>
              分 / 秒 / 毫秒 三段：点数字用数字键盘直接改，两侧 − / + 微调（分、秒步长 1，毫秒 10）。
            </Text>
            <Text
              numberOfLines={2}
              style={{color: colors.textDim, fontSize: fs(11), marginTop: 6}}>
              「{timeTarget?.label ?? ''}」
            </Text>
            <TimePartsEditor
              label="开始时间"
              parts={timeStartParts}
              onChangePart={(unit, text) => setTimePart('start', unit, text)}
              onStep={(unit, dir) => stepTimePart('start', unit, dir)}
              onUsePosition={() =>
                setTimeStartParts(msToParts(clampTimeMs(Math.round(positionMs))))
              }
            />
            <TimePartsEditor
              label="结束时间"
              parts={timeEndParts}
              onChangePart={(unit, text) => setTimePart('end', unit, text)}
              onStep={(unit, dir) => stepTimePart('end', unit, dir)}
              onUsePosition={() =>
                setTimeEndParts(msToParts(clampTimeMs(Math.round(positionMs))))
              }
            />
            <Text style={{color: colors.textFaint, fontSize: fs(10), marginTop: 8}}>
              结束时间至少比开始时间晚 0.2 秒，两句会一起保存。
            </Text>
            <View style={styles.modalActions}>
              <Pressable
                onPress={() => setTimeTarget(null)}
                style={[styles.modalButton, {borderColor: colors.border}]}>
                <Text style={{color: colors.textDim, fontSize: fs(12)}}>取消</Text>
              </Pressable>
              <Pressable
                onPress={confirmTimeEdit}
                style={[styles.modalButton, {backgroundColor: colors.accent}]}>
                <Text style={{color: '#15171C', fontSize: fs(12), fontWeight: '700'}}>
                  确定
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        transparent
        visible={splitTarget !== null}
        animationType="fade"
        onRequestClose={() => setSplitTarget(null)}>
        <View style={[styles.modalOverlay, overlayPad]}>
          <View
            style={[
              styles.modalCard,
              {backgroundColor: colors.surface, borderColor: colors.border},
            ]}>
            <Text style={{color: colors.text, fontSize: fs(14), fontWeight: '700'}}>
              拆成两句
            </Text>
            <Text style={{color: colors.textDim, fontSize: fs(10), marginTop: 4}}>
              AI 识别出来的长句可以拆成上下两行；时间按两行字数比例切分，拆完仍可单独微调。
            </Text>
            <Text style={{color: colors.textDim, fontSize: fs(11), marginTop: 8}}>上句</Text>
            <TextInput
              value={splitHead}
              onChangeText={setSplitHead}
              multiline
              placeholder="上句"
              placeholderTextColor={colors.textFaint}
              style={[
                styles.splitInput,
                {
                  color: colors.text,
                  borderColor: colors.border,
                  backgroundColor: colors.background,
                },
              ]}
            />
            <Text style={{color: colors.textDim, fontSize: fs(11), marginTop: 8}}>下句</Text>
            <TextInput
              value={splitTail}
              onChangeText={setSplitTail}
              multiline
              placeholder="下句"
              placeholderTextColor={colors.textFaint}
              style={[
                styles.splitInput,
                {
                  color: colors.text,
                  borderColor: colors.border,
                  backgroundColor: colors.background,
                },
              ]}
            />
            <Text style={{color: colors.textFaint, fontSize: fs(10), marginTop: 8}}>
              默认拆在最靠近中间的标点处；上句、下句都可以直接改字。
            </Text>
            <View style={styles.modalActions}>
              <Pressable
                onPress={() => setSplitTarget(null)}
                style={[styles.modalButton, {borderColor: colors.border}]}>
                <Text style={{color: colors.textDim, fontSize: fs(12)}}>取消</Text>
              </Pressable>
              <Pressable
                onPress={confirmSplit}
                style={[styles.modalButton, {backgroundColor: colors.accent}]}>
                <Text style={{color: '#15171C', fontSize: fs(12), fontWeight: '700'}}>
                  拆成两句
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function Header({title, onBack}: {title: string; onBack: () => void}) {
  const {colors, fs} = useTheme();
  return (
    <View style={styles.header}>
      <IconButton icon={arrowBackIcon} onPress={onBack} size={40} />
      <Text style={{color: colors.text, fontSize: fs(15), fontWeight: '700'}}>
        {title}
      </Text>
      <View style={{width: 40}} />
    </View>
  );
}

function SmallAction({
  label,
  onPress,
  color,
  borderColor,
  highlight,
}: {
  label: string;
  onPress: () => void;
  color: string;
  borderColor: string;
  highlight?: boolean;
}) {
  const {fs} = useTheme();
  return (
    <Pressable
      onPress={onPress}
      style={({pressed}) => [
        styles.smallAction,
        {
          borderColor: highlight ? color : borderColor,
          opacity: pressed ? 0.6 : 1,
        },
      ]}>
      <Text style={{color, fontSize: fs(11), fontWeight: '700'}}>{label}</Text>
    </Pressable>
  );
}

function ToolbarButton({
  label,
  onPress,
  color,
  borderColor,
  bg,
  disabled,
}: {
  label: string;
  onPress: () => void;
  color: string;
  borderColor: string;
  bg: string;
  disabled?: boolean;
}) {
  const {fs} = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({pressed}) => [
        styles.toolbarButton,
        {
          backgroundColor: bg,
          borderColor,
          opacity: disabled ? 0.5 : pressed ? 0.7 : 1,
        },
      ]}>
      <Text style={{color, fontSize: fs(12), fontWeight: '700'}}>{label}</Text>
    </Pressable>
  );
}

/** 一段时间的「分 / 秒 / 毫秒」三段编辑：中间输入、两侧 − / + 微调 */
function TimePartsEditor({
  label,
  parts,
  onChangePart,
  onStep,
  onUsePosition,
}: {
  label: string;
  parts: TimeParts;
  onChangePart: (unit: TimeUnit, text: string) => void;
  onStep: (unit: TimeUnit, dir: 1 | -1) => void;
  onUsePosition: () => void;
}) {
  const {colors, fs} = useTheme();
  const units: {id: TimeUnit; label: string}[] = [
    {id: 'min', label: '分'},
    {id: 'sec', label: '秒'},
    {id: 'milli', label: '毫秒'},
  ];
  return (
    <View style={styles.timeEditor}>
      <View style={styles.timeEditorHeader}>
        <Text style={{color: colors.textDim, fontSize: fs(11)}}>
          {label} · {formatClock(partsToMs(parts))}
        </Text>
        <Pressable
          onPress={onUsePosition}
          style={[styles.pauseShortcut, {borderColor: colors.accent}]}>
          <Text style={{color: colors.accent, fontSize: fs(10), fontWeight: '700'}}>
            当前位置
          </Text>
        </Pressable>
      </View>
      <View style={styles.timePartsRow}>
        {units.map(unit => (
          <View key={unit.id} style={styles.timePart}>
            <Text
              style={{color: colors.textFaint, fontSize: fs(9), textAlign: 'center'}}>
              {unit.label}
            </Text>
            <View style={styles.timePartControls}>
              <Pressable
                onPress={() => onStep(unit.id, -1)}
                hitSlop={6}
                style={[styles.stepButton, {borderColor: colors.border}]}>
                <Text
                  style={{color: colors.text, fontSize: fs(12), fontWeight: '700'}}>
                  −
                </Text>
              </Pressable>
              <TextInput
                value={parts[unit.id]}
                onChangeText={text => onChangePart(unit.id, text)}
                keyboardType="number-pad"
                maxLength={unit.id === 'milli' ? 3 : 2}
                selectTextOnFocus
                accessibilityLabel={`${label}${unit.label}`}
                style={[
                  styles.stepInput,
                  {
                    color: colors.text,
                    borderColor: colors.border,
                    backgroundColor: colors.background,
                    fontSize: fs(13),
                  },
                ]}
              />
              <Pressable
                onPress={() => onStep(unit.id, 1)}
                hitSlop={6}
                style={[styles.stepButton, {borderColor: colors.border}]}>
                <Text
                  style={{color: colors.text, fontSize: fs(12), fontWeight: '700'}}>
                  +
                </Text>
              </Pressable>
            </View>
          </View>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1},
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
    paddingTop: 2,
    paddingBottom: 4,
  },
  headerTitle: {alignItems: 'center', flex: 1, paddingHorizontal: 8},
  center: {flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 20},
  statusBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  chip: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  hintButton: {
    width: 26,
    height: 26,
    borderRadius: 13,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hintOverlay: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    zIndex: 30,
    elevation: 30,
    backgroundColor: 'transparent',
  },
  hintPanel: {
    position: 'absolute',
    left: 12,
    right: 12,
    top: 8,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 14,
    elevation: 12,
    shadowOpacity: 0.3,
    shadowRadius: 16,
    shadowOffset: {width: 0, height: 8},
  },
  hintHeader: {flexDirection: 'row', alignItems: 'center', gap: 8},
  hintDot: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hintClose: {paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8},
  progressBox: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 12,
    marginBottom: 6,
    padding: 10,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  progressTrack: {height: 4, borderRadius: 2, marginTop: 6, overflow: 'hidden'},
  cancelButton: {paddingHorizontal: 8, paddingVertical: 4},
  lineRow: {
    flexDirection: 'row',
    padding: 8,
    marginBottom: 6,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
  },
  lineIndexWrap: {width: 62, alignItems: 'flex-start'},
  lineMain: {flex: 1},
  lineTextWrap: {minHeight: 26, justifyContent: 'center'},
  lineActions: {flexDirection: 'row', gap: 6, marginTop: 4},
  focusedBar: {height: 3, borderRadius: 2, marginTop: 8, width: '100%'},
  smallAction: {
    minWidth: 30,
    height: 24,
    borderRadius: 6,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
  },
  toolbar: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  toolbarButton: {
    flex: 1,
    height: 38,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconButton: {padding: 8},
  asrRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingBottom: 6,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  modalCard: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    padding: 14,
  },
  modalItem: {
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginTop: 8,
  },
  pauseInput: {
    height: 40,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    marginTop: 6,
  },
  pauseShortcuts: {flexDirection: 'row', gap: 6, marginTop: 8, flexWrap: 'wrap'},
  pauseShortcut: {
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  modalActions: {flexDirection: 'row', gap: 8, marginTop: 14},
  modalButton: {
    flex: 1,
    height: 38,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
  },
  timeEditor: {marginTop: 8},
  timeEditorHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  timePartsRow: {flexDirection: 'row', gap: 6, marginTop: 4},
  timePart: {flex: 1},
  timePartControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    marginTop: 2,
  },
  stepButton: {
    width: 24,
    height: 34,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepInput: {
    flex: 1,
    height: 34,
    borderRadius: 8,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 1,
    paddingVertical: 0,
    textAlign: 'center',
  },
  splitInput: {
    minHeight: 44,
    borderRadius: 10,
    borderWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginTop: 6,
    textAlignVertical: 'top',
  },
});
