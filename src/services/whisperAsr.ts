import {
  initWhisper,
  type TranscribeResult,
  type TranscribeToken,
  type WhisperContext,
} from 'whisper.rn';

import type {AsrLanguageId, AsrModelId, Song} from '../types';
import type {YwzLyricLine} from '../utils/ywzlrc';
import {diag} from './diag';
import {
  decodeAudioToWav,
  deleteModelFile,
  detectSpeechSegments,
  queryModelDownload,
  resolveModelFile,
  startModelDownload,
  type NativeSpeechRange,
} from './scanner';

/**
 * 离线语音识别（whisper.rn / whisper.cpp）生成歌词初稿。
 *
 * 链路：歌曲 -> 原生解码成 16kHz 单声道 WAV（可选人声增强）-> whisper 识别
 *      -> 过滤静音段/幻觉句 -> 生成 .ywzlrc 行（起止时间来自识别片段的 t0/t1）。
 *
 * 模型（按 `歌词文件模型识别分析.html` 的实测，只保留字符准确率 > 50% 的模型）：
 * - small：中文约 79%，轻量推荐；
 * - medium：中文约 90%，最准但更慢。
 * 旧配置里的 tiny/base/turbo 会自动回落到 small（turbo 的粤语优势被“准确率 > 50%”规则排除）。
 */

/** 模型下载镜像（huggingface 官方直连在国内不可用） */
const HF_MIRROR_BASE = 'https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/';

export interface AsrModelOption {
  id: AsrModelId;
  label: string;
  sizeLabel: string;
  /** whisper.cpp 官方仓库里的 ggml 文件名 */
  fileName: string;
  note: string;
}

export const ASR_MODELS: readonly AsrModelOption[] = [
  {
    id: 'small',
    label: 'small',
    sizeLabel: '约 181MB',
    fileName: 'ggml-small-q5_1.bin',
    note: '轻量推荐：中文约 79%，速度较快',
  },
  {
    id: 'medium',
    label: 'medium',
    sizeLabel: '约 539MB',
    fileName: 'ggml-medium-q5_0.bin',
    note: '最准：中文约 90%，较慢、低端机吃力',
  },
];

/** 默认模型（也是设置页模型列表的第一项） */
export const DEFAULT_ASR_MODEL: AsrModelId = 'small';

export interface AsrLanguageOption {
  id: AsrLanguageId;
  label: string;
  /** 传给 whisper 的 language（不传 = 自动检测） */
  whisper?: string;
  /** 传给 whisper 的 prompt，用来纠正语种/用字（粤语写口语字、普通话写简体） */
  prompt?: string;
  /** 设置页展示的补充说明 */
  note?: string;
}

export const ASR_LANGUAGES: readonly AsrLanguageOption[] = [
  {id: 'zh', label: '普通话', whisper: 'zh', prompt: '以下是普通话歌曲的歌词，请用简体中文输出歌词。'},
  {id: 'yue', label: '粤语', whisper: 'yue', prompt: '以下是粤语歌曲的歌词，请用粤语口语用字输出。'},
  {id: 'en', label: '英语', whisper: 'en', prompt: '以下是英语歌曲的歌词，请用英文输出歌词。'},
  {id: 'ja', label: '日语', whisper: 'ja', prompt: '以下是日语歌曲的歌词，请用日文输出歌词。'},
  {id: 'auto', label: '自动识别', note: '让模型自己判断语言'},
];

/** 默认语言：普通话；只有用户主动切到「自动识别」才不传 language */
export const DEFAULT_ASR_LANGUAGE: AsrLanguageId = 'zh';

/** 常见的 Whisper 幻觉句（YouTube 字幕训练数据留下的口头禅），命中直接丢弃 */
const HALLUCINATION_PATTERNS = [
  /字幕由\S*提供/,
  /字幕由\S*制作/,
  /请不吝点赞/,
  /订阅|关注(?:我们|频道)/,
  /打赏|赞助/,
  /明镜与点点/,
  /转发给更多/,
  /^[\s♪♫]+$/,
  /^[.。,，!！?？…、；;：:]+$/,
];

let context: WhisperContext | null = null;
let contextModelPath: string | null = null;
let activeStop: (() => Promise<void>) | null = null;

/** 取消令牌：一次识别一个，stopLyricsGeneration 会把最近的一次标记为取消 */
interface CancelToken {
  cancelled: boolean;
}
let activeToken: CancelToken | null = null;

export type LyricsDraftStage = 'download' | 'decode' | 'transcribe';

export interface LyricsDraftOptions {
  vocalEnhance: boolean;
  /** 识别模型，默认 small */
  model?: AsrModelId;
  /** 识别语言，默认普通话 */
  language?: AsrLanguageId;
  /** 阶段进度：progress 为 0~100 */
  onProgress?: (stage: LyricsDraftStage, progress: number, detail?: string) => void;
}

export interface LyricsDraftResult {
  lines: YwzLyricLine[];
  language: string;
}

function isHallucination(text: string, noSpeechProb?: number, avgLogprob?: number): boolean {
  const trimmed = text.trim();
  if (!trimmed) {
    return true;
  }
  if (noSpeechProb !== undefined && noSpeechProb > 0.85) {
    return true;
  }
  if (avgLogprob !== undefined && avgLogprob < -1.4) {
    return true;
  }
  return HALLUCINATION_PATTERNS.some(pattern => pattern.test(trimmed));
}

function findModelOption(model: AsrModelId): AsrModelOption {
  return ASR_MODELS.find(option => option.id === model) ?? ASR_MODELS[0];
}

function findLanguageOption(language: AsrLanguageId): AsrLanguageOption {
  return ASR_LANGUAGES.find(option => option.id === language) ?? ASR_LANGUAGES[0];
}

function ensureNotCancelled(token?: CancelToken): void {
  if (token?.cancelled) {
    throw new Error('识别已取消');
  }
}

/** 进行中的系统下载任务：fileName -> {downloadId, path}，避免重复入队 */
const activeDownloads = new Map<string, {downloadId: number; path: string}>();

function downloadPercent(state: {downloaded: number; total: number}): number {
  if (state.total > 0) {
    return Math.max(0, Math.min(100, Math.round((state.downloaded / state.total) * 100)));
  }
  return 0;
}

async function waitForModelDownload(
  downloadId: number,
  path: string,
  label: string,
  onProgress?: (progress: number) => void,
  token?: CancelToken,
): Promise<string> {
  const MAX_WAIT_MS = 20 * 60 * 1000;
  const STUCK_MS = 90 * 1000;
  const startedAt = Date.now();
  let lastPercent = -1;
  let lastChangeAt = Date.now();
  let pendingTicks = 0;
  for (;;) {
    ensureNotCancelled(token);
    const state = await queryModelDownload(downloadId);
    const percent = downloadPercent(state);
    if (percent !== lastPercent) {
      lastPercent = percent;
      lastChangeAt = Date.now();
      onProgress?.(percent);
    }
    if (state.status === 'successful') {
      onProgress?.(100);
      return path;
    }
    if (state.status === 'failed') {
      throw new Error(`模型 ${label} 下载失败，请检查网络后重试`);
    }
    if (state.status === 'pending' && state.downloaded === 0) {
      pendingTicks += 1;
      // 前台服务没起来时状态会一直停在 pending，先在 20 秒后确认文件是否已经落盘
      if (pendingTicks === 40) {
        const local = await resolveModelFile(path.split(/[\\/]/).pop() ?? '');
        if (local) {
          onProgress?.(100);
          return local;
        }
        throw new Error(`模型 ${label} 下载没有启动，请重试`);
      }
    }
    if (Date.now() - startedAt > MAX_WAIT_MS) {
      throw new Error(`模型 ${label} 下载太慢，已停止等待`);
    }
    if (percent > 0 && Date.now() - lastChangeAt > STUCK_MS) {
      throw new Error(`模型 ${label} 下载卡住了，请检查网络后重试`);
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
}

/**
 * 拿到模型在本机的绝对路径：已下载则秒返回；未下载就交给前台服务后台下载
 * （通知栏有进度条，切后台继续）。
 */
export async function resolveModelPath(
  model: AsrModelId,
  onDownloadProgress?: (progress: number) => void,
  token?: CancelToken,
): Promise<string> {
  const option = findModelOption(model);
  const fileName = option.fileName;
  const local = await resolveModelFile(fileName);
  if (local) {
    onDownloadProgress?.(100);
    return local;
  }
  ensureNotCancelled(token);
  let active = activeDownloads.get(fileName);
  if (!active) {
    diag('asr', `开始下载模型 ${option.label}（${fileName}）`);
    const started = await startModelDownload(
      `${HF_MIRROR_BASE}${fileName}`,
      fileName,
      `语音识别模型 ${option.label}`,
    );
    if (started.downloadId < 0) {
      return started.path;
    }
    active = {downloadId: started.downloadId, path: started.path};
    activeDownloads.set(fileName, active);
  }
  try {
    return await waitForModelDownload(
      active.downloadId,
      active.path,
      option.label,
      onDownloadProgress,
      token,
    );
  } finally {
    activeDownloads.delete(fileName);
  }
}

/**
 * 后台预下载模型：从「模型选择」界面触发，进度在系统通知栏看，
 * 不需要用户停留在这个页面，也不用去浏览器下载。
 */
export async function prefetchModel(model: AsrModelId): Promise<void> {
  await resolveModelPath(model);
}

/** 查询某个模型是否已经下载到本机；未下载返回 null */
export async function getModelLocalPath(model: AsrModelId): Promise<string | null> {
  const option = findModelOption(model);
  try {
    const local = await resolveModelFile(option.fileName);
    return local || null;
  } catch {
    return null;
  }
}

/** 设置页下载模型：返回落盘路径，onProgress 收到 0~100 */
export async function downloadModel(
  model: AsrModelId,
  onProgress?: (progress: number) => void,
): Promise<string> {
  return resolveModelPath(model, onProgress);
}

/** 删除已下载的模型文件；true = 已删除或本来就不存在 */
export async function deleteModel(model: AsrModelId): Promise<boolean> {
  const option = findModelOption(model);
  diag('asr', `删除模型 ${option.label}（${option.fileName}）`);
  return deleteModelFile(option.fileName);
}

async function ensureContext(
  model: AsrModelId,
  onDownloadProgress?: (progress: number) => void,
  token?: CancelToken,
): Promise<WhisperContext> {
  const modelPath = await resolveModelPath(model, onDownloadProgress, token);
  if (context && contextModelPath === modelPath) {
    return context;
  }
  if (context) {
    // 换模型：先释放旧上下文，避免同时驻留两份模型
    await context.release().catch(() => undefined);
    context = null;
    contextModelPath = null;
  }
  diag('asr', `加载 whisper 上下文：${modelPath}`);
  context = await initWhisper({filePath: modelPath});
  contextModelPath = modelPath;
  return context;
}

/** 片段的真实语音时间：有 token 时间戳时用首/尾 token，避免 segment 的 t0/t1 把静音算进去 */
function tokenRange(segment: {
  t0: number;
  t1: number;
  tokens?: TranscribeToken[];
}): {t0: number; t1: number} {
  const timed = (segment.tokens ?? []).filter(
    token => token.t0 >= 0 && token.t1 >= 0,
  );
  if (timed.length === 0) {
    return {t0: segment.t0, t1: segment.t1};
  }
  return {t0: timed[0].t0, t1: timed[timed.length - 1].t1};
}

/**
 * 用 VAD 人声段校正句子起点：whisper 的句子常常从前奏/间奏静音开始，
 * 这里如果句首之后（句子范围内）存在真正的人声起点，就把起点贴到人声前 100ms。
 */
function snapStartToVoice(
  startMs: number,
  endMs: number,
  speech: NativeSpeechRange[],
): number {
  if (speech.length === 0) {
    return startMs;
  }
  const chunk = speech.find(
    item => item.startMs > startMs + 200 && item.startMs < endMs - 100,
  );
  if (!chunk) {
    return startMs;
  }
  return Math.max(startMs, chunk.startMs - 100);
}

/** 一个连续人声识别窗口：VAD 段合并后前后补一点，避免把句首/句尾的气声切掉 */
export interface SpeechWindow {
  startMs: number;
  endMs: number;
}

/** 相邻人声段间隔小于这个值就并成同一个识别窗口（中间只是换气/短停顿） */
const WINDOW_JOIN_GAP_MS = 600;
/** 窗口前后各补一点，避免切掉句首/句尾的气声 */
const WINDOW_PAD_MS = 350;
/** 单个识别窗口最长时长：whisper 的编码窗口是 30s，这里留余量 */
const WINDOW_MAX_MS = 24_000;
/** 太短的窗口识别不出东西，直接跳过 */
const WINDOW_MIN_MS = 400;

/**
 * 把 VAD 人声段合并成「只含人声」的识别窗口。
 *
 * 这是修复「前奏里的句子整段不识别」的关键：whisper.cpp 自带 no-speech 门控
 * （no_speech_prob > 0.6 且 avg_logprobs < -1.0 就把整个解码窗口丢掉），轻唱的前奏
 * 很容易被误判成静音。只把 VAD 认定的人声片段喂给 whisper，门控就不会误触发。
 */
function buildSpeechWindows(
  speech: NativeSpeechRange[],
  totalMs: number,
): SpeechWindow[] {
  const sorted = speech
    .filter(item => item.endMs > item.startMs)
    .slice()
    .sort((a, b) => a.startMs - b.startMs);
  const merged: SpeechWindow[] = [];
  for (const item of sorted) {
    const last = merged[merged.length - 1];
    if (
      last &&
      item.startMs - last.endMs <= WINDOW_JOIN_GAP_MS &&
      item.endMs - last.startMs <= WINDOW_MAX_MS
    ) {
      last.endMs = Math.max(last.endMs, item.endMs);
      continue;
    }
    merged.push({startMs: item.startMs, endMs: item.endMs});
  }
  // 单个人声段本身可能超过上限（VAD 的 maxSpeechDuration 是 60s），按上限均分
  const split: SpeechWindow[] = [];
  for (const item of merged) {
    let cursor = item.startMs;
    while (item.endMs - cursor > WINDOW_MAX_MS) {
      split.push({startMs: cursor, endMs: cursor + WINDOW_MAX_MS});
      cursor += WINDOW_MAX_MS;
    }
    split.push({startMs: cursor, endMs: item.endMs});
  }
  const windows: SpeechWindow[] = [];
  let previousEnd = 0;
  for (const item of split) {
    const startMs = Math.max(previousEnd, item.startMs - WINDOW_PAD_MS, 0);
    const endMs = Math.min(
      totalMs > 0 ? totalMs : Number.MAX_SAFE_INTEGER,
      item.endMs + WINDOW_PAD_MS,
    );
    if (endMs - startMs < WINDOW_MIN_MS) {
      continue;
    }
    windows.push({startMs: Math.round(startMs), endMs: Math.round(endMs)});
    previousEnd = Math.round(endMs);
  }
  return windows;
}

/** 句子时间是否落在真实人声附近（窗口模式下用来兜住纯伴奏处的幻觉） */
function overlapsSpeech(
  startMs: number,
  endMs: number,
  speech: NativeSpeechRange[],
): boolean {
  return speech.some(
    item => item.startMs < endMs + 100 && item.endMs > startMs - 100,
  );
}

interface LineCandidate {
  startMs: number;
  endMs: number;
  text: string;
}

type SegmentRejectReason = 'hallucination' | 'noSpeech';

/**
 * 把一个 whisper 片段换算成绝对时间并做过滤。
 *
 * whisper.cpp 在 offset 模式下返回的 token 时间已经是整首歌的绝对时间；极少数实现
 * 返回窗口内相对时间，这里按窗口起点做一次防御归一，避免整句时间倒挂。
 */
function buildLineCandidate(
  segment: TranscribeResult['segments'][number],
  windowStartMs: number,
  speech: NativeSpeechRange[],
): {line?: LineCandidate; rejectReason?: SegmentRejectReason; rejectStartMs?: number} {
  const text = segment.text.replace(/\s+/g, ' ').trim();
  const range = tokenRange(segment);
  const rawStartMs = Math.max(0, range.t0 * 10);
  const startMs =
    rawStartMs >= windowStartMs - 800 ? rawStartMs : rawStartMs + windowStartMs;
  const endMs = startMs + Math.max(300, range.t1 * 10 - rawStartMs);
  if (isHallucination(text, segment.noSpeechProb, segment.avgLogprob)) {
    return {rejectReason: 'hallucination', rejectStartMs: startMs};
  }
  if (speech.length > 0 && !overlapsSpeech(startMs, endMs, speech)) {
    return {rejectReason: 'noSpeech', rejectStartMs: startMs};
  }
  return {line: {startMs: Math.round(startMs), endMs: Math.round(endMs), text}};
}

/** 追加句子：同一句被窗口切开就合并，时间倒挂时夹住起点 */
function appendLine(
  lines: YwzLyricLine[],
  candidate: LineCandidate,
): 'added' | 'merged' | 'dropped' {
  const previous = lines[lines.length - 1];
  if (
    previous &&
    previous.text === candidate.text &&
    candidate.startMs - previous.endMs < 400
  ) {
    previous.startMs = Math.min(previous.startMs, candidate.startMs);
    previous.endMs = Math.max(previous.endMs, candidate.endMs);
    return 'merged';
  }
  if (previous && candidate.startMs < previous.endMs) {
    const startMs = previous.endMs;
    if (candidate.endMs - startMs < 200) {
      return 'dropped';
    }
    lines.push({startMs, endMs: candidate.endMs, text: candidate.text});
    return 'added';
  }
  lines.push(candidate);
  return 'added';
}

function segmentsToLines(
  result: TranscribeResult,
  speech: NativeSpeechRange[],
): YwzLyricLine[] {
  const lines: YwzLyricLine[] = [];
  let filtered = 0;
  let snapped = 0;
  for (const segment of result.segments) {
    const text = segment.text.replace(/\s+/g, ' ').trim();
    if (isHallucination(text, segment.noSpeechProb, segment.avgLogprob)) {
      filtered += 1;
      diag(
        'asr',
        `过滤片段 text=${text} noSpeechProb=${
          segment.noSpeechProb?.toFixed(2) ?? '-'
        } avgLogprob=${segment.avgLogprob?.toFixed(2) ?? '-'}`,
      );
      continue;
    }
    const range = tokenRange(segment);
    const rawStartMs = Math.max(0, range.t0 * 10);
    const endMs = Math.max(rawStartMs + 300, range.t1 * 10);
    const startMs = snapStartToVoice(rawStartMs, endMs, speech);
    if (startMs !== rawStartMs) {
      snapped += 1;
    }
    appendLine(lines, {startMs, endMs, text});
  }
  diag(
    'asr',
    `识别完成：片段 ${result.segments.length} 个，过滤幻觉/静音 ${filtered} 个，` +
      `按人声起点校正 ${snapped} 句，保留 ${lines.length} 句`,
  );
  return lines;
}

/** 整段识别（VAD 不可用时的回退路径） */
async function transcribeWholeFile(
  whisperCtx: WhisperContext,
  wavPath: string,
  language: AsrLanguageOption,
  speech: NativeSpeechRange[],
  options: LyricsDraftOptions,
  token: CancelToken,
): Promise<LyricsDraftResult> {
  const {stop, promise} = whisperCtx.transcribe(wavPath, {
    // 不传 language = 让 whisper 自动检测（auto）
    language: language.whisper,
    prompt: language.prompt,
    maxLen: 0,
    // 打开 token 时间戳：句子起止用首/尾 token，比 segment.t0/t1 更贴合人声
    tokenTimestamps: true,
    includeTokens: true,
    translate: false,
    suppressNst: true,
    onProgress: progress => {
      options.onProgress?.('transcribe', progress, '识别中…');
    },
  });
  activeStop = stop;
  try {
    const result = await promise;
    if (result.isAborted || token.cancelled) {
      throw new Error('识别已取消');
    }
    diag('asr', `whisper 推理完成：language=${result.language}`);
    return {lines: segmentsToLines(result, speech), language: result.language};
  } finally {
    activeStop = null;
  }
}

interface WindowTranscribeOptions {
  language: AsrLanguageOption;
  /** 语种确定后固定下来，避免每个窗口重复检测出不同语种 */
  forcedLanguage?: string;
  token: CancelToken;
  onProgress: (percent: number) => void;
}

/** 只识别人声窗口 [start, end]；offset/duration 由原生 whisper.cpp 处理 */
async function transcribeWindow(
  whisperCtx: WhisperContext,
  wavPath: string,
  window: SpeechWindow,
  config: WindowTranscribeOptions,
): Promise<TranscribeResult> {
  const {stop, promise} = whisperCtx.transcribe(wavPath, {
    language: config.forcedLanguage ?? config.language.whisper,
    prompt: config.language.prompt,
    maxLen: 0,
    tokenTimestamps: true,
    includeTokens: true,
    translate: false,
    suppressNst: true,
    offset: Math.max(0, Math.round(window.startMs)),
    duration: Math.max(1000, Math.round(window.endMs - window.startMs)),
    // 窗口已经由 VAD 判定为人声，放宽 whisper 自带的静音门控，
    // 避免轻唱/气声窗口又被整窗丢弃（这是漏识别开头的直接原因）
    noSpeechThold: 0.9,
    logprobThold: -1.6,
    onProgress: config.onProgress,
  });
  activeStop = stop;
  try {
    const result = await promise;
    if (result.isAborted || config.token.cancelled) {
      throw new Error('识别已取消');
    }
    return result;
  } finally {
    activeStop = null;
  }
}

/** 按 VAD 人声窗口逐段识别，再把片段拼回整首歌的绝对时间轴 */
async function transcribeSpeechWindows(
  whisperCtx: WhisperContext,
  wavPath: string,
  windows: SpeechWindow[],
  language: AsrLanguageOption,
  speech: NativeSpeechRange[],
  options: LyricsDraftOptions,
  token: CancelToken,
): Promise<LyricsDraftResult> {
  const lines: YwzLyricLine[] = [];
  let segmentsTotal = 0;
  let filteredTotal = 0;
  let mergedTotal = 0;
  let detectedLanguage = '';
  const startedAt = Date.now();
  for (let index = 0; index < windows.length; index += 1) {
    ensureNotCancelled(token);
    const window = windows[index];
    const label = `识别中… ${index + 1}/${windows.length}`;
    diag(
      'asr',
      `窗口 ${index + 1}/${windows.length}：[${window.startMs}, ${window.endMs}]ms（${
        Math.round(window.endMs - window.startMs)
      }ms）`,
    );
    const windowStartedAt = Date.now();
    const result = await transcribeWindow(whisperCtx, wavPath, window, {
      language,
      forcedLanguage: detectedLanguage || undefined,
      token,
      onProgress: progress => {
        const overall =
          ((index + Math.min(100, Math.max(0, progress)) / 100) / windows.length) *
          100;
        options.onProgress?.('transcribe', overall, label);
      },
    });
    detectedLanguage = detectedLanguage || result.language || '';
    segmentsTotal += result.segments.length;
    let windowFiltered = 0;
    let windowMerged = 0;
    for (const segment of result.segments) {
      const built = buildLineCandidate(segment, window.startMs, speech);
      if (!built.line) {
        filteredTotal += 1;
        windowFiltered += 1;
        diag(
          'asr',
          `过滤片段 @${built.rejectStartMs ?? 0}ms 原因=${
            built.rejectReason ?? 'unknown'
          } text=${segment.text.trim()} noSpeechProb=${
            segment.noSpeechProb?.toFixed(2) ?? '-'
          } avgLogprob=${segment.avgLogprob?.toFixed(2) ?? '-'}`,
        );
        continue;
      }
      if (appendLine(lines, built.line) === 'merged') {
        mergedTotal += 1;
        windowMerged += 1;
      }
    }
    diag(
      'asr',
      `窗口 ${index + 1} 完成：片段 ${result.segments.length} 个，过滤 ${windowFiltered} 个，` +
        `合并 ${windowMerged} 段，用时 ${Date.now() - windowStartedAt}ms`,
    );
  }
  diag(
    'asr',
    `分段识别完成：窗口 ${windows.length} 个，片段 ${segmentsTotal} 个，过滤 ${filteredTotal} 个，` +
      `合并 ${mergedTotal} 段，保留 ${lines.length} 句，用时 ${Date.now() - startedAt}ms`,
  );
  return {lines, language: detectedLanguage || language.whisper || ''};
}

/** 生成歌词初稿；同一次会话里再次调用会复用已加载的模型 */
export async function generateLyricsDraft(
  song: Song,
  options: LyricsDraftOptions,
): Promise<LyricsDraftResult> {
  const model = options.model ?? DEFAULT_ASR_MODEL;
  const modelOption = findModelOption(model);
  const languageId = options.language ?? DEFAULT_ASR_LANGUAGE;
  const language = findLanguageOption(languageId);
  const token: CancelToken = {cancelled: false};
  activeToken = token;
  diag(
    'asr',
    `开始识别：song=${song.title} model=${modelOption.label} language=${languageId} file=${song.path} durationMs=${song.durationMs}`,
  );
  try {
    options.onProgress?.('download', 0, `准备 ${modelOption.label} 模型…`);
    const whisper = await ensureContext(
      model,
      progress => options.onProgress?.('download', progress, `下载 ${modelOption.label} 模型…`),
      token,
    );
    ensureNotCancelled(token);
    const modelPath = contextModelPath ?? (await resolveModelPath(model, undefined, token));
    const cacheDir = modelPath.slice(0, modelPath.lastIndexOf('/'));
    const wavPath = `${cacheDir}/asr-${Date.now()}.wav`;

    options.onProgress?.('decode', 0, '解码音频…');
    diag('asr', `解码音频：${song.path} -> ${wavPath} vocalEnhance=${options.vocalEnhance}`);
    const decoded = await decodeAudioToWav(song.path, wavPath, options.vocalEnhance);
    diag('asr', `解码完成：${decoded.durationMs}ms ${decoded.sampleRate}Hz`);
    options.onProgress?.('decode', 100, '解码完成');
    ensureNotCancelled(token);

    // 用 Silero VAD 找真实人声起点：whisper 的 t0 常把前奏/间奏算进句子开头。
    options.onProgress?.('decode', 100, '对齐人声…');
    let speech: NativeSpeechRange[] = [];
    try {
      speech = (await detectSpeechSegments(decoded.path)) ?? [];
      diag('asr', `VAD 人声段：${speech.length} 个（用于校正句子起点）`);
    } catch (error) {
      diag(
        'asr',
        `VAD 检测失败（忽略，按 whisper 原始时间）：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
    ensureNotCancelled(token);

    // whisper 自带的 no-speech 门控（no_speech_prob > 0.6 且 avg_logprobs < -1.0）会把
    // 「轻唱的前奏」整窗丢掉（实测《我怀念的》漏掉前 6 句 / 1 分钟），所以优先把 VAD
    // 判定的人声窗口逐段喂给 whisper；VAD 不可用（Jest/未编译宿主）才退回整段识别。
    const windows = buildSpeechWindows(speech, decoded.durationMs);
    diag('asr', `识别窗口：${windows.length} 个（VAD 人声 ${speech.length} 段合并后）`);
    options.onProgress?.('transcribe', 0, '识别中…');
    diag(
      'asr',
      `开始 whisper 推理：mode=${windows.length > 0 ? 'vad-window' : 'full'} ` +
        `language=${language.whisper ?? 'auto'} prompt=${language.prompt ?? ''}`,
    );
    const draft =
      windows.length > 0
        ? await transcribeSpeechWindows(
            whisper,
            decoded.path,
            windows,
            language,
            speech,
            options,
            token,
          )
        : await transcribeWholeFile(
            whisper,
            decoded.path,
            language,
            speech,
            options,
            token,
          );
    return draft;
  } catch (error) {
    diag('asr', `识别失败/取消：${error instanceof Error ? error.message : String(error)}`);
    throw error;
  } finally {
    if (activeToken === token) {
      activeToken = null;
    }
  }
}

/** 取消当前识别（Whisper 会尽快停并 reject promise；模型下载等待也会立即中断） */
export function stopLyricsGeneration(): void {
  if (activeToken) {
    activeToken.cancelled = true;
  }
  const stop = activeStop;
  activeStop = null;
  diag('asr', '用户取消识别');
  if (stop) {
    stop().catch(() => undefined);
  }
}

/** 释放模型上下文（设置页/退出编辑页时可选调用；常驻也没问题） */
export async function releaseWhisperContext(): Promise<void> {
  const current = context;
  context = null;
  contextModelPath = null;
  if (current) {
    await current.release().catch(() => undefined);
  }
}
