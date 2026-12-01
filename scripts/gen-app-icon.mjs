// 生成 Android 传统 launcher 图标（API<26 使用 mipmap PNG），与
// res/drawable/ic_launcher_foreground.xml 里的矢量图形保持一致：
// 深底 + 金色音符（符干折线 / 符头椭圆 / 左右两条波形弧）。
// 用法：node scripts/gen-app-icon.mjs
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const OFFSET_X = -2.95;
const OFFSET_Y = -4.9;
const BG = [0x0f, 0x0f, 0x0f];
const GOLD = [0xff, 0xb3, 0x00];
const OUTPUT = path.resolve('android/app/src/main/res');

// 108 单位视口 → 归一化后按尺寸绘制
const STEM = [
  [54, 73],
  [54, 44],
  [59.6, 35.6],
  [66, 32.6],
];
const STEM_W = 4.8;
const HEAD = {cx: 44.4, cy: 80, rx: 8.8, ry: 7.2};
const ARCS = [
  // [起点, 控制点, 终点]
  [[35.6, 47], [32.4, 51.2], [35.6, 62.4]],
  [[72, 44.4], [76.8, 50.8], [72, 66.4]],
];
const ARC_W = 2.8;

const off = p => [p[0] + OFFSET_X, p[1] + OFFSET_Y];
const STEM_PTS = STEM.map(off);
const ARCS_PTS = ARCS.map(([p0, c, p1]) => [off(p0), off(c), off(p1)]);

function segDist(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy;
  let t = len2 === 0 ? 0 : ((px - ax) * vx + (py - ay) * vy) / len2;
  t = Math.max(0, Math.min(1, t));
  const dx = ax + vx * t - px;
  const dy = ay + vy * t - py;
  return Math.sqrt(dx * dx + dy * dy);
}

function quadPoint(p0, c, p1, t) {
  const u = 1 - t;
  return [
    u * u * p0[0] + 2 * u * t * c[0] + t * t * p1[0],
    u * u * p0[1] + 2 * u * t * c[1] + t * t * p1[1],
  ];
}

function quadDist(px, py, p0, c, p1) {
  const steps = 16;
  let best = Infinity;
  let prev = p0;
  for (let i = 1; i <= steps; i++) {
    const next = quadPoint(p0, c, p1, i / steps);
    best = Math.min(best, segDist(px, py, prev[0], prev[1], next[0], next[1]));
    prev = next;
  }
  return best;
}

/** 返回某点在 108 视口内的覆盖判断：[是否音符, 是否在圆形/圆角方形背景内] */
function samplePoint(x, y, roundBg) {
  const headDx = (x - (HEAD.cx + OFFSET_X)) / HEAD.rx;
  const headDy = (y - (HEAD.cy + OFFSET_Y)) / HEAD.ry;
  const inHead = headDx * headDx + headDy * headDy <= 1;

  let onStem = Infinity;
  for (let i = 0; i < STEM_PTS.length - 1; i++) {
    const [a, b] = [STEM_PTS[i], STEM_PTS[i + 1]];
    onStem = Math.min(onStem, segDist(x, y, a[0], a[1], b[0], b[1]));
  }
  let onArc = Infinity;
  for (const [p0, c, p1] of ARCS_PTS) {
    onArc = Math.min(onArc, quadDist(x, y, p0, c, p1));
  }

  const note = inHead || onStem <= STEM_W / 2 || onArc <= ARC_W / 2;

  let bg;
  if (roundBg) {
    bg = Math.hypot(x - 54, y - 54) <= 54;
  } else {
    // 圆角方形（半径 16/108）
    const r = 16;
    const cx = Math.min(Math.max(x, 54 - 54 + r), 54 + 54 - r);
    const cy = Math.min(Math.max(y, 54 - 54 + r), 54 + 54 - r);
    bg = Math.hypot(x - cx, y - cy) <= r || (x >= 54 - 54 + r && x <= 54 + 54 - r && y >= 0 && y <= 108) ||
      (y >= 54 - 54 + r && y <= 54 + 54 - r && x >= 0 && x <= 108);
  }
  return {note, bg};
}

const SS = 4;

function render(size, roundBg) {
  const scale = 108 / size;
  const rgba = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let noteHits = 0;
      let bgHits = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = (px + (sx + 0.5) / SS) * scale;
          const y = (py + (sy + 0.5) / SS) * scale;
          const {note, bg} = samplePoint(x, y, roundBg);
          if (note) {
            noteHits++;
          }
          if (bg) {
            bgHits++;
          }
        }
      }
      const total = SS * SS;
      const bgAlpha = bgHits / total;
      const noteAlpha = noteHits / total;
      if (bgAlpha === 0 && noteAlpha === 0) {
        continue;
      }
      // 音符盖在背景上：先背景色、再按覆盖率混合金色
      const bgMix = bgAlpha;
      const noteMix = noteAlpha;
      const r = noteMix * GOLD[0] + (1 - noteMix) * BG[0];
      const g = noteMix * GOLD[1] + (1 - noteMix) * BG[1];
      const b = noteMix * GOLD[2] + (1 - noteMix) * BG[2];
      const a = Math.max(bgMix, noteMix);
      const idx = (py * size + px) * 4;
      rgba[idx] = Math.round(r);
      rgba[idx + 1] = Math.round(g);
      rgba[idx + 2] = Math.round(b);
      rgba[idx + 3] = Math.round(a * 255);
    }
  }
  return rgba;
}

// ---- 最小 PNG 编码器 ----
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePng(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, {level: 9})),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const DENSITIES = {mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192};

for (const [density, size] of Object.entries(DENSITIES)) {
  const dir = path.join(OUTPUT, `mipmap-${density}`);
  fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(
    path.join(dir, 'ic_launcher.png'),
    encodePng(size, render(size, false)),
  );
  fs.writeFileSync(
    path.join(dir, 'ic_launcher_round.png'),
    encodePng(size, render(size, true)),
  );
  console.log(`wrote mipmap-${density}/ic_launcher(+_round).png (${size}px)`);
}
