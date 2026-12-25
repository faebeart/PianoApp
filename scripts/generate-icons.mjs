import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  const crcVal = crc32(Buffer.concat([typeBuf, data]));
  crcBuf.writeUInt32BE(crcVal, 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function insideRoundedRect(x, y, rx, ry, rw, rh, r) {
  if (x < rx || x >= rx + rw || y < ry || y >= ry + rh) return false;
  const cx = Math.max(rx + r, Math.min(rx + rw - r, x));
  const cy = Math.max(ry + r, Math.min(ry + rh - r, y));
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r;
}

function blendPixel(buf, size, x, y, r, g, b, a = 1) {
  if (x < 0 || y < 0 || x >= size || y >= size) return;
  const idx = (y * size + x) * 4;
  const inv = 1 - a;
  buf[idx] = Math.round(r * a + buf[idx] * inv);
  buf[idx + 1] = Math.round(g * a + buf[idx + 1] * inv);
  buf[idx + 2] = Math.round(b * a + buf[idx + 2] * inv);
  buf[idx + 3] = 255;
}

function fillRoundedRect(buf, size, rx, ry, rw, rh, radius, color, a = 1) {
  const x0 = Math.max(0, Math.floor(rx));
  const y0 = Math.max(0, Math.floor(ry));
  const x1 = Math.min(size, Math.ceil(rx + rw));
  const y1 = Math.min(size, Math.ceil(ry + rh));
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (insideRoundedRect(x + 0.5, y + 0.5, rx, ry, rw, rh, radius)) {
        blendPixel(buf, size, x, y, color[0], color[1], color[2], a);
      }
    }
  }
}

function drawIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const s = size / 512;

  // Background rounded tile with subtle vertical gradient (#0b0f17 -> #111c2e)
  for (let y = 0; y < size; y++) {
    const t = y / (size - 1);
    const br = Math.round(11 + 8 * t);
    const bg = Math.round(15 + 15 * t);
    const bb = Math.round(23 + 26 * t);
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      buf[idx] = br;
      buf[idx + 1] = bg;
      buf[idx + 2] = bb;
      buf[idx + 3] = 255;
    }
  }

  // Soft outer frame glow
  fillRoundedRect(buf, size, 28 * s, 28 * s, 456 * s, 456 * s, 88 * s, [30, 41, 59], 0.55);
  fillRoundedRect(buf, size, 36 * s, 36 * s, 440 * s, 440 * s, 82 * s, [13, 20, 34], 1);

  // Falling Synthesia-style note bars
  const bars = [
    { x: 96, y: 112, w: 42, h: 120, color: [167, 139, 250] }, // violet left hand
    { x: 162, y: 158, w: 42, h: 92, color: [167, 139, 250] },
    { x: 238, y: 92, w: 44, h: 146, color: [56, 189, 248] },  // cyan right hand
    { x: 308, y: 132, w: 44, h: 122, color: [52, 211, 153] }, // emerald active hit
    { x: 374, y: 80, w: 42, h: 96, color: [56, 189, 248] },
  ];
  for (const bar of bars) {
    fillRoundedRect(
      buf,
      size,
      (bar.x - 4) * s,
      (bar.y - 4) * s,
      (bar.w + 8) * s,
      (bar.h + 8) * s,
      18 * s,
      bar.color,
      0.22
    );
    fillRoundedRect(buf, size, bar.x * s, bar.y * s, bar.w * s, bar.h * s, 14 * s, bar.color, 0.95);
  }

  // Wait-mode horizontal hit line
  fillRoundedRect(buf, size, 72 * s, 268 * s, 368 * s, 6 * s, 3 * s, [52, 211, 153], 0.9);

  // Piano keyboard base
  const kbX = 76 * s;
  const kbY = 286 * s;
  const kbW = 360 * s;
  const kbH = 148 * s;
  const whiteCount = 6;
  const gap = 6 * s;
  const whiteW = (kbW - gap * (whiteCount - 1)) / whiteCount;

  for (let i = 0; i < whiteCount; i++) {
    const x = kbX + i * (whiteW + gap);
    const isHit = i === 3;
    const isTarget = i === 4;
    const color = isHit ? [52, 211, 153] : isTarget ? [251, 191, 36] : [241, 245, 249];
    fillRoundedRect(buf, size, x, kbY, whiteW, kbH, 10 * s, color, 1);
  }

  // Black keys
  const blackPositions = [0, 1, 3, 4];
  const blackW = whiteW * 0.62;
  const blackH = kbH * 0.58;
  for (const pos of blackPositions) {
    const x = kbX + (pos + 1) * whiteW + pos * gap + gap / 2 - blackW / 2;
    fillRoundedRect(buf, size, x, kbY - 2 * s, blackW, blackH, 7 * s, [15, 23, 42], 1);
    fillRoundedRect(buf, size, x + 3 * s, kbY, blackW - 6 * s, blackH * 0.72, 5 * s, [30, 41, 59], 0.6);
  }

  return encodePng(size, size, buf);
}

const publicDir = path.resolve('public');
fs.mkdirSync(publicDir, { recursive: true });

for (const size of [192, 512]) {
  const png = drawIcon(size);
  const outPath = path.join(publicDir, `icon-${size}.png`);
  fs.writeFileSync(outPath, png);
  console.log(`Generated ${outPath} (${png.length} bytes)`);
}
