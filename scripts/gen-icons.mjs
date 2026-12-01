/**
 * 生成播放界面用的 Material Design 图标 PNG 资源。
 *
 * 为什么不用 react-native-svg：
 *   实测 node_modules 里没有装 svg 相关原生依赖，联网重新装包风险高（曾有装包失败史），
 *   这几张图标路径全部由直线命令（M/L/H/V/Z 及小写相对命令）构成，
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
};

const VIEWBOX = 24;
const SIZE = 128; // 展示尺寸 28dp，4x 屏幕 ≈ 112px，留点余量
const SS = 8; // 每像素 8x8 超采样

const NUM = /-?\d*\.?\d+(?:e[-+]?\d+)?/i;

/** 把 SVG 路径解析成多边形（只支持直线命令，足够覆盖这些图标）。 */
function pathToPolygons(d) {
  const tokens = d.match(/[MmLlHhVvZzCcSsQqTtAa]|-?\d*\.?\d+(?:e[-+]?\d+)?/gi) ?? [];
  const polys = [];
  let cur = [];
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  let i = 0;
  const num = () => Number(tokens[i++]);

  while (i < tokens.length) {
    const cmd = tokens[i++];
    if (!/[MmLlHhVvZz]/.test(cmd)) {
      throw new Error(`不支持的路径命令：${cmd}`);
    }
    const rel = cmd === cmd.toLowerCase();
    switch (cmd.toUpperCase()) {
      case 'M': {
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
        while (i < tokens.length && NUM.test(tokens[i])) {
          x = rel ? x + num() : num();
          y = rel ? y + num() : num();
          cur.push([x, y]);
        }
        break;
      case 'H':
        while (i < tokens.length && NUM.test(tokens[i])) {
          x = rel ? x + num() : num();
          cur.push([x, y]);
        }
        break;
      case 'V':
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
        break;
    }
  }
  if (cur.length > 1) polys.push(cur);
  return polys;
}

/** 非零环绕规则：点是否在多边形内部。 */
function windingContains(poly, px, py) {
  let winding = 0;
  for (let i = 0; i < poly.length - 1; i++) {
    const [x0, y0] = poly[i];
    const [x1, y1] = poly[i + 1];
    if (y0 <= py) {
      if (y1 > py && (x1 - x0) * (py - y0) - (px - x0) * (y1 - y0) > 0) winding++;
    } else if (y1 <= py) {
      if ((x1 - x0) * (py - y0) - (px - x0) * (y1 - y0) < 0) winding--;
    }
  }
  return winding !== 0;
}

/** 光栅化成 size x size 的覆盖率数组（0..1）。 */
function rasterize(d, size) {
  const polys = pathToPolygons(d);
  const coverage = new Float32Array(size * size);
  const scale = VIEWBOX / size;

  for (const poly of polys) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [px, py] of poly) {
      if (px < minX) minX = px;
      if (py < minY) minY = py;
      if (px > maxX) maxX = px;
      if (py > maxY) maxY = py;
    }
    const x0 = Math.max(0, Math.floor(minX / scale));
    const x1 = Math.min(size - 1, Math.ceil(maxX / scale));
    const y0 = Math.max(0, Math.floor(minY / scale));
    const y1 = Math.min(size - 1, Math.ceil(maxY / scale));

    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        let hits = 0;
        for (let sy = 0; sy < SS; sy++) {
          const iy = (py + (sy + 0.5) / SS) * scale;
          for (let sx = 0; sx < SS; sx++) {
            const ix = (px + (sx + 0.5) / SS) * scale;
            if (windingContains(poly, ix, iy)) hits++;
          }
        }
        if (!hits) continue;
        const cov = hits / (SS * SS);
        const idx = py * size + px;
        if (cov > coverage[idx]) coverage[idx] = cov;
      }
    }
  }
  return coverage;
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
    const coverage = rasterize(d, SIZE);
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
