/**
 * 生成播放界面用的 Material Design 图标 PNG 资源。
 *
 * 为什么不用 react-native-svg：
 *   实测 node_modules 里没有装 svg 相关原生依赖，联网重新装包风险高（曾有装包失败史），
 *   这些图标只用到直线命令（M/L/H/V/Z）与三次贝塞尔（C/c，逐段离散成折线），
 *   所以这里自己解析路径 → 扫描线填充 → 写 PNG，完全离线、零新依赖。
 *
 * 用法：node scripts/gen-icons.mjs
 * 输出：src/assets/icons/*.png（白色 + 透明底，配合 tintColor 上色）
 *       .tmp-shots/icon-preview.png（深/浅两套底色的目视校验图，非交付物）
 */
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'src', 'assets', 'icons');
const PREVIEW_DIR = path.join(ROOT, '.tmp-shots');

// 24x24 视口，来自 Material Design Icons（Apache-2.0）——
// https://cdn.jsdelivr.net/npm/@material-design-icons/svg@0.14.13/filled/*.svg
const ICONS = {
  shuffle:
    'M10.59 9.17 5.41 4 4 5.41l5.17 5.17 1.42-1.41zM14.5 4l2.04 2.04L4 18.59 5.41 20 17.96 7.46 20 9.5V4h-5.5zm.33 9.41-1.41 1.41 3.13 3.13L14.5 20H20v-5.5l-2.04 2.04-3.13-3.13z',
  repeat: 'M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4z',
  repeat_one:
    'M7 7h10v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4zm-4-2V9h-1l-2 1v1h1.5v4H13z',
  arrow_forward: 'm12 4-1.41 1.41L16.17 11H4v2h12.17l-5.58 5.59L12 20l8-8z',

  // —— 播放页底部操作栏：与上面同一套 Material 家族，统一 24dp 盒子，避免 ♡ / 词 / ⏱
  //    这类字体字形各自字宽、字重、基线不同，摆在一起大小不一。
  heart_outline:
    'M16.5 3c-1.74 0-3.41.81-4.5 2.09C10.91 3.81 9.24 3 7.5 3 4.42 3 2 5.42 2 8.5c0 3.78 3.4 6.86 8.55 11.54L12 21.35l1.45-1.32C18.6 15.36 22 12.28 22 8.5 22 5.42 19.58 3 16.5 3zm-4.4 15.55-.1.1-.1-.1C7.14 14.24 4 11.39 4 8.5 4 6.5 5.5 5 7.5 5c1.54 0 3.04.99 3.57 2.36h1.87C13.46 5.99 14.96 5 16.5 5c2 0 3.5 1.5 3.5 3.5 0 2.89-3.14 5.74-7.9 10.05z',
  heart_filled:
    'm12 21.35-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z',
  lyrics:
    'M14 9c0-2.04 1.24-3.79 3-4.57V4c0-1.1-.9-2-2-2H4c-1.1 0-1.99.9-1.99 2L2 22l4-4h9c1.1 0 2-.9 2-2v-2.42c-1.76-.78-3-2.53-3-4.58zm-4 5H6v-2h4v2zm3-3H6V9h7v2zm0-3H6V6h7v2z',
  sleep:
    'M12.34 2.02C6.59 1.82 2 6.42 2 12c0 5.52 4.48 10 10 10 3.71 0 6.93-2.02 8.66-5.02-7.51-.25-12.09-8.43-8.32-14.96z',
  queue_music:
    'M15 6H3v2h12V6zm0 4H3v2h12v-2zM3 16h8v-2H3v2zM17 6v8.18c-.31-.11-.65-.18-1-.18-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3V8h3V6h-5z',
  // 播放页顶部「添加到歌单」按钮
  playlist_add:
    'M14 10H2v2h12v-2zm0-4H2v2h12V6zm4 8v-4h-2v4h-4v2h4v4h2v-4h4v-2h-4zM2 16h8v-2H2v2z',
  // 首页 hero 区搜索按钮
  search:
    'M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z',

  // —— 全应用统一图标集：所有按钮/标签图标都从这里取，保证同一家族、同一墨迹面积
  home: 'M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z',
  library_music:
    'M20 2H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-2 5h-3v5.5c0 1.38-1.12 2.5-2.5 2.5S10 13.88 10 12.5s1.12-2.5 2.5-2.5c.57 0 1.08.19 1.5.51V5h4v2zM4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6z',
  music_note:
    'M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z',
  settings:
    'M19.14 12.94c.04-.3.06-.61.06-.94 0-.32-.02-.64-.07-.94l2.03-1.58c.18-.14.23-.41.12-.61l-1.92-3.32c-.12-.22-.37-.29-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54c-.04-.24-.24-.41-.48-.41h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96c-.22-.08-.47 0-.59.22L2.74 8.87c-.12.21-.08.47.12.61l2.03 1.58c-.05.3-.09.63-.09.94s.02.64.07.94l-2.03 1.58c-.18.14-.23.41-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32c.12-.22.07-.47-.12-.61l-2.01-1.58zM12 15.6c-1.98 0-3.6-1.62-3.6-3.6s1.62-3.6 3.6-3.6 3.6 1.62 3.6 3.6-1.62 3.6-3.6 3.6z',
  arrow_back:
    'M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z',
  close:
    'M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
  more_horiz:
    'M6 10c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm12 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm-6 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z',
  swap_vert: 'M16 17.01V10h-2v7.01h-3L15 21l4-3.99h-3zM9 3 5 6.99h3V14h2V6.99h3L9 3z',
  add: 'M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z',
  chevron_right: 'M10 6 8.59 7.41 13.17 12l-4.58 4.59L10 18l6-6z',
  skip_previous: 'M6 6h2v12H6zm3.5 6 8.5 6V6z',
  skip_next: 'M6 18l8.5-6L6 6v12zM16 6v12h2V6h-2z',
  play_arrow: 'M8 5v14l11-7z',
  pause: 'M6 19h4V5H6v14zm8-14v14h4V5h-4z',
  // 本地歌词库右上角「打开存放目录」
  folder_open:
    'M20 6h-8l-2-2H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2zm0 12H4V8h16v10z',
};

const VIEWBOX = 24;
const SIZE = 128; // 展示尺寸 28dp，4x 屏幕 ≈ 112px，留点余量
const SS = 8; // 每像素 8x8 超采样

const NUM = /-?\d*\.?\d+(?:e[-+]?\d+)?/i;

/** 把 SVG 路径解析成多边形（直线命令 + 三次贝塞尔，足够覆盖这些图标）。 */
function pathToPolygons(d) {
  const tokens = d.match(/[MmLlHhVvZzCcSsQqTtAa]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? [];
  const polys = [];
  let cur = [];
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  let lastC2x = 0;
  let lastC2y = 0;
  let hasCubic = false;
  let i = 0;
  const num = () => Number(tokens[i++]);

  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (!/[MmLlHhVvCcSsZz]/.test(cmd)) {
      throw new Error(`不支持的路径命令：${cmd}`);
    }
    const rel = cmd === cmd.toLowerCase();
    switch (cmd.toUpperCase()) {
      case 'M': {
        hasCubic = false;
        // 首对坐标是 moveto，后续坐标对当作 lineto
        if (cur.length) polys.push(cur);
        cur = [];
        x = rel ? x + num() : num();
        y = rel ? y + num() : num();
        startX = x;
        startY = y;
        cur.push([x, y]);
        while (i < tokens.length && NUM.test(tokens[i])) {
          x = rel ? x + num() : num();
          y = rel ? y + num() : num();
          cur.push([x, y]);
        }
        break;
      }
      case 'L':
        hasCubic = false;
        while (i < tokens.length && NUM.test(tokens[i])) {
          x = rel ? x + num() : num();
          y = rel ? y + num() : num();
          cur.push([x, y]);
        }
        break;
      case 'H':
        hasCubic = false;
        while (i < tokens.length && NUM.test(tokens[i])) {
          x = rel ? x + num() : num();
          cur.push([x, y]);
        }
        break;
      case 'V':
        hasCubic = false;
        while (i < tokens.length && NUM.test(tokens[i])) {
          y = rel ? y + num() : num();
          cur.push([x, y]);
        }
        break;
      case 'Z':
        if (cur.length) {
          cur.push([startX, startY]);
          polys.push(cur);
          cur = [];
        }
        // 闭合路径后当前点回到子路径起点（SVG 语义），否则后续相对坐标会整体偏移
        x = startX;
        y = startY;
        break;
      case 'C': {
        // 三次贝塞尔：按控制多边形长度自适应切分，离散成折线后照常参与扫描线填充
        while (i < tokens.length && NUM.test(tokens[i])) {
          const c1x = rel ? x + num() : num();
          const c1y = rel ? y + num() : num();
          const c2x = rel ? x + num() : num();
          const c2y = rel ? y + num() : num();
          const ex = rel ? x + num() : num();
          const ey = rel ? y + num() : num();
          flattenCubic(cur, x, y, c1x, c1y, c2x, c2y, ex, ey);
          lastC2x = c2x;
          lastC2y = c2y;
          hasCubic = true;
          x = ex;
          y = ey;
        }
        break;
      }
      case 'S': {
        // 平滑三次贝塞尔：第一个控制点取上一段控制点的镜像
        while (i < tokens.length && NUM.test(tokens[i])) {
          const c1x = hasCubic ? 2 * x - lastC2x : x;
          const c1y = hasCubic ? 2 * y - lastC2y : y;
          const c2x = rel ? x + num() : num();
          const c2y = rel ? y + num() : num();
          const ex = rel ? x + num() : num();
          const ey = rel ? y + num() : num();
          flattenCubic(cur, x, y, c1x, c1y, c2x, c2y, ex, ey);
          lastC2x = c2x;
          lastC2y = c2y;
          x = ex;
          y = ey;
        }
        break;
      }
    }
  }
  if (cur.length > 1) polys.push(cur);
  return polys;
}

/** 三次贝塞尔按控制多边形长度自适应切分，离散成折线顶点追加到 cur。 */
function flattenCubic(cur, x0, y0, c1x, c1y, c2x, c2y, ex, ey) {
  const steps = Math.max(
    6,
    Math.min(
      64,
      Math.ceil(
        (Math.hypot(c1x - x0, c1y - y0) +
          Math.hypot(c2x - c1x, c2y - c1y) +
          Math.hypot(ex - c2x, ey - c2y)) *
          2,
      ),
    ),
  );
  for (let s = 1; s <= steps; s++) {
    const t = s / steps;
    const u = 1 - t;
    cur.push([
      u * u * u * x0 + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * ex,
      u * u * u * y0 + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * ey,
    ]);
  }
}

/**
 * 光栅化成 size x size 的覆盖率数组（0..1）。
 *
 * 用真正的非零环绕扫描线（把所有子路径的边放在一起算 winding），
 * 这样「空心心形」这种外圈 + 反向内圈的结构才能正确掏空；
 * 早期版本对每个多边形单独取 max，凡是带洞的图标都会被填实。
 */
function rasterize(d, size) {
  const polys = pathToPolygons(d);
  const scale = VIEWBOX / size;
  const cover = new Float32Array(size * size);
  const edges = [];
  for (const poly of polys) {
    for (let i = 0; i < poly.length - 1; i++) {
      const [x0, y0] = poly[i];
      const [x1, y1] = poly[i + 1];
      if (y0 === y1) continue;
      edges.push([x0, y0, x1, y1]);
    }
  }

  const samples = size * SS;
  const crossings = [];
  for (let sy = 0; sy < samples; sy++) {
    const iy = ((sy + 0.5) / SS) * scale;
    crossings.length = 0;
    for (const [x0, y0, x1, y1] of edges) {
      if (y0 <= iy && iy < y1) {
        crossings.push([x0 + ((iy - y0) * (x1 - x0)) / (y1 - y0), 1]);
      } else if (y1 <= iy && iy < y0) {
        crossings.push([x0 + ((iy - y0) * (x1 - x0)) / (y1 - y0), -1]);
      }
    }
    if (!crossings.length) continue;
    crossings.sort((a, b) => a[0] - b[0]);
    let winding = 0;
    let spanStart = 0;
    const py = Math.floor(sy / SS);
    for (const [cx, dir] of crossings) {
      const before = winding;
      winding += dir;
      if (before === 0 && winding !== 0) {
        spanStart = cx;
      } else if (before !== 0 && winding === 0) {
        // 把 [spanStart, cx] 这段覆盖按列累加（边缘像素取覆盖比例）
        const from = Math.max(0, Math.floor(spanStart / scale));
        const to = Math.min(size - 1, Math.floor(cx / scale));
        for (let ix = from; ix <= to; ix++) {
          const left = Math.max(spanStart, ix * scale);
          const right = Math.min(cx, (ix + 1) * scale);
          if (right > left) {
            cover[py * size + ix] += (right - left) / scale / SS;
          }
        }
      }
    }
  }
  for (let i = 0; i < cover.length; i++) {
    if (cover[i] > 1) cover[i] = 1;
  }
  return cover;
}

// ---------- 极简 PNG 编码 ----------
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/**
 * 墨迹归一化：把所有图标的可见内容重新缩放/居中到同一个「视觉盒子」里。
 *
 * Material 原始图形各自占满 24x24 的程度不同（queue_music 满格、lyrics 偏小、
 * bed/sleep 月亮更瘦），直接按同一 dp 渲染时视觉大小与基线都不一致——这正是
 * 「底部栏图标和文字对不齐、播放界面也对不齐」的根因。这里统一取墨迹最长边 =
 * INK_RATIO * 画布（20/24），并让墨迹几何中心落在画布中心。
 */
const INK_RATIO = 20 / 24;

function normalizeCoverage(coverage, size, ratio = INK_RATIO) {
  const threshold = 0.02;
  let minX = size;
  let minY = size;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (coverage[y * size + x] > threshold) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) {
    return coverage;
  }
  const bw = maxX - minX + 1;
  const bh = maxY - minY + 1;
  const k = (ratio * size) / Math.max(bw, bh);
  const srcCx = (minX + maxX + 1) / 2;
  const srcCy = (minY + maxY + 1) / 2;
  const dstC = size / 2;
  const at = (ix, iy) => {
    const x = Math.min(size - 1, Math.max(0, ix));
    const y = Math.min(size - 1, Math.max(0, iy));
    return coverage[y * size + x];
  };
  const out = new Float64Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // 输出像素中心映射回源图连续坐标（源像素 i 的中心在 i+0.5）
      const u = (x + 0.5 - dstC) / k + srcCx - 0.5;
      const v = (y + 0.5 - dstC) / k + srcCy - 0.5;
      const x0 = Math.floor(u);
      const y0 = Math.floor(v);
      const fx = u - x0;
      const fy = v - y0;
      out[y * size + x] =
        at(x0, y0) * (1 - fx) * (1 - fy) +
        at(x0 + 1, y0) * fx * (1 - fy) +
        at(x0, y0 + 1) * (1 - fx) * fy +
        at(x0 + 1, y0 + 1) * fx * fy;
    }
  }
  return out;
}

/** 白色图标 + 透明底。 */
function iconPng(coverage, size, [r, g, b]) {
  const rgba = Buffer.alloc(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    rgba[i * 4] = r;
    rgba[i * 4 + 1] = g;
    rgba[i * 4 + 2] = b;
    rgba[i * 4 + 3] = Math.round(Math.max(0, Math.min(1, coverage[i])) * 255);
  }
  return encodePng(size, size, rgba);
}

/** 把图标合成到纯色底上（预览用）。 */
function composite(coverage, size, bg, fg) {
  const rgba = Buffer.alloc(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const a = Math.max(0, Math.min(1, coverage[i]));
    for (let c = 0; c < 3; c++) rgba[i * 4 + c] = Math.round(bg[c] * (1 - a) + fg[c] * a);
    rgba[i * 4 + 3] = 255;
  }
  return rgba;
}

function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(PREVIEW_DIR, { recursive: true });

  const rendered = {};
  for (const [name, d] of Object.entries(ICONS)) {
    const coverage = normalizeCoverage(rasterize(d, SIZE), SIZE);
    rendered[name] = coverage;
    fs.writeFileSync(path.join(OUT_DIR, `${name}.png`), iconPng(coverage, SIZE, [255, 255, 255]));
    process.stdout.write(`wrote src/assets/icons/${name}.png (${SIZE}px)\n`);
  }

  // 预览：深色底（夜间主题）+ 浅色底（暖白主题），各画 3 个尺寸
  const names = Object.keys(ICONS);
  const cell = 150;
  const sheetW = cell * names.length;
  const sheetH = cell * 2;
  const sheet = Buffer.alloc(sheetW * sheetH * 4);
  const bgs = [
    [24, 28, 34], // 深
    [246, 243, 236], // 浅
  ];
  const fgs = [
    [228, 168, 90],
    [122, 90, 48],
  ];
  for (let band = 0; band < 2; band++) {
    for (let n = 0; n < names.length; n++) {
      const cov = rendered[names[n]];
      // 直接按 1:1 缩放绘制（每个 cell 内居中放大到 96px 展示）
      const show = 96;
      const offX = n * cell + Math.floor((cell - show) / 2);
      const offY = band * cell + Math.floor((cell - show) / 2);
      for (let y = 0; y < show; y++) {
        for (let x = 0; x < show; x++) {
          const sx = Math.floor((x / show) * SIZE);
          const sy = Math.floor((y / show) * SIZE);
          const a = cov[sy * SIZE + sx];
          const idx = ((offY + y) * sheetW + offX + x) * 4;
          for (let c = 0; c < 3; c++) {
            sheet[idx + c] = Math.round(bgs[band][c] * (1 - a) + fgs[band][c] * a);
          }
          sheet[idx + 3] = 255;
        }
      }
    }
  }
  fs.writeFileSync(path.join(PREVIEW_DIR, 'icon-preview.png'), encodePng(sheetW, sheetH, sheet));
  process.stdout.write('wrote .tmp-shots/icon-preview.png\n');
}

main();
