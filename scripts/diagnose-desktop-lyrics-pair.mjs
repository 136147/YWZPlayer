// 桌面歌词「双行成对」离线回放工具（不依赖 Android 构建）。
//
// 复刻 android/app/src/main/java/com/ywzplayer/DesktopLyricsController.java 里
// findLineIndex / activeIndexAt / displayIndex 的逻辑，用真实 .ywzlrc 时间轴逐帧（16ms）
// 回放，打印悬浮窗两行文本随时间的变化，用来核对「两句一组、两句都渲染完才换组」是否成立。
//
// 用法：
//   node scripts/diagnose-desktop-lyrics-pair.mjs <*.ywzlrc> [chunk|current|stable]
//     chunk   当前实现的组队方式（按非空行序号两两成组，间隔里保持当前组）——默认
//     current 旧实现（afterGap 强制重排，复现「第二行一到播放就跳到第一行」）
//     stable  只去掉 afterGap 的滚动窗口版本（组内第二句在自己那行原地逐字）
import fs from 'node:fs';

const file = process.argv[2];
if (!file) {
  console.error('用法: node scripts/diagnose-desktop-lyrics-pair.mjs <ywzlrc 文件> [chunk|current|stable]');
  process.exit(1);
}
const doc = JSON.parse(fs.readFileSync(file, 'utf8'));
const LINES = doc.lines.map(line => (line.text ?? '').trim());
const STARTS = doc.lines.map(line => line.startMs);
const REAL_ENDS = doc.lines.map(line => (typeof line.endMs === 'number' ? line.endMs : -1));

const MODE = process.argv[3] || 'chunk';
const GAP_HOLD_MS = 260;
const twoLines = true;
const durationMs = Math.max(240000, ...doc.lines.map(line => line.endMs ?? line.startMs));

let pairBase = -1;
let pairBottom = -1;
let gapHoldingPair = false;
let currentIndex = -2;

const findLineIndex = position => {
  let low = 0;
  let high = STARTS.length - 1;
  let result = -1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    if (STARTS[mid] <= position) {
      result = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return result;
};
const lineRealEndMs = index => {
  if (index < 0 || index >= STARTS.length) return -1;
  const start = STARTS[index];
  const explicitEnd = index >= 0 && index < REAL_ENDS.length ? REAL_ENDS[index] : -1;
  if (explicitEnd > start) return explicitEnd;
  const nextStart = index + 1 < STARTS.length ? STARTS[index + 1] : -1;
  if (nextStart > start) return nextStart;
  return durationMs > start ? durationMs : start + 3000;
};
const activeIndexAt = position => {
  const index = findLineIndex(position);
  if (index < 0) return -1;
  const end = lineRealEndMs(index);
  if (position < end) return index;
  const nextStart = index + 1 < STARTS.length ? STARTS[index + 1] : Number.MAX_SAFE_INTEGER;
  if (nextStart - end < GAP_HOLD_MS) return index;
  return -1;
};
const lineText = index => (index >= 0 && index < LINES.length ? LINES[index] : '');
const nextNonEmptyIndex = from => {
  for (let i = Math.max(0, from); i < LINES.length; i++) if (LINES[i].length > 0) return i;
  return -1;
};
const previousNonEmptyIndex = from => {
  for (let i = Math.min(from, LINES.length - 1); i >= 0; i--) if (LINES[i].length > 0) return i;
  return -1;
};
const nonEmptyOrdinalUpTo = lineIndex => {
  let ordinal = -1;
  for (let i = 0; i <= Math.min(lineIndex, LINES.length - 1); i++) if (LINES[i].length > 0) ordinal++;
  return ordinal;
};
const indexOfNonEmptyOrdinal = ordinal => {
  if (ordinal < 0) return -1;
  let seen = 0;
  for (let i = 0; i < LINES.length; i++) {
    if (LINES[i].length > 0) {
      if (seen === ordinal) return i;
      seen++;
    }
  }
  return -1;
};

const displayIndex = position => {
  const index = activeIndexAt(position);
  if (!twoLines) {
    pairBase = -1;
    pairBottom = -1;
    gapHoldingPair = false;
    return index;
  }
  if (MODE === 'chunk') {
    const lineIndex = index >= 0 ? index : findLineIndex(position);
    if (lineIndex < 0) {
      pairBase = -1;
      pairBottom = -1;
      return index;
    }
    const ordinal = nonEmptyOrdinalUpTo(lineIndex);
    if (ordinal < 0) {
      pairBase = lineIndex;
      pairBottom = nextNonEmptyIndex(lineIndex + 1);
      return pairBase;
    }
    const groupStart = ordinal - (ordinal % 2);
    const base = indexOfNonEmptyOrdinal(groupStart);
    pairBase = base >= 0 ? base : lineIndex;
    pairBottom = nextNonEmptyIndex(pairBase + 1);
    return pairBase;
  }
  if (index < 0) {
    const gapIndex = findLineIndex(position);
    if (gapIndex < 0) {
      pairBase = -1;
      pairBottom = -1;
      gapHoldingPair = false;
      return -1;
    }
    const hold = previousNonEmptyIndex(gapIndex);
    pairBase = hold >= 0 ? hold : gapIndex;
    pairBottom = nextNonEmptyIndex(gapIndex + 1);
    gapHoldingPair = true;
    return pairBase;
  }
  const afterGap = gapHoldingPair;
  gapHoldingPair = false;
  if (currentIndex < 0 || (MODE === 'current' && afterGap) || index < pairBase || index > pairBottom) {
    pairBase = index;
    pairBottom = nextNonEmptyIndex(index + 1);
  }
  return pairBase;
};

const rows = [];
let lastTop = '';
let lastBottom = '';
for (let t = 0; t <= durationMs; t += 16) {
  const want = displayIndex(t);
  if (want === currentIndex) continue;
  // updateOverlayText 会再取一次 displayIndex（真实代码就是这么调的）
  const index = displayIndex(t);
  currentIndex = index;
  let top = '';
  let bottom = '';
  if (LINES.length === 0) {
    top = doc.title;
  } else if (index < 0) {
    top = findLineIndex(t) >= 0 && activeIndexAt(t) < 0 ? '' : doc.title || lineText(0);
  } else {
    top = lineText(index) || '♪';
    if (twoLines) bottom = pairBottom >= 0 ? lineText(pairBottom) : '';
  }
  if (twoLines && bottom === top) bottom = '';
  const shifted = lastTop.length > 0 && bottom.length > 0 && lastBottom === top;
  rows.push({t, top, bottom, shifted});
  lastTop = top;
  lastBottom = bottom;
}

const fmt = ms => {
  const m = Math.floor(ms / 60000);
  const s = ((ms % 60000) / 1000).toFixed(2).padStart(5, '0');
  return `${m}:${s}`;
};
console.log('idx   start    end      text');
doc.lines.forEach((line, i) => {
  const prevEnd = i > 0 ? doc.lines[i - 1].endMs ?? doc.lines[i - 1].startMs : 0;
  const gap = i > 0 ? line.startMs - prevEnd : 0;
  console.log(
    String(i).padStart(3),
    fmt(line.startMs),
    fmt(line.endMs),
    (gap > 0 ? `(+${gap}ms gap) ` : '') + line.text,
  );
});
console.log(`\n=== 悬浮窗两行随时间的变化（mode=${MODE}，共 ${rows.length} 次换组）===`);
for (const row of rows) {
  console.log(
    fmt(row.t).padEnd(8),
    'row1=[' + row.top + ']',
    'row2=[' + row.bottom + ']',
    row.shifted ? '  <-- 原第二行跳到第一行' : '',
  );
}
