// Renders the IAW icon (ink tile, paper cursor, signal-orange spark – the
// nasty.codes palette) into PNG buffers without any image dependency.
import { deflateSync } from 'node:zlib';

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};

function encodePng(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// Geometry in a 100-unit box. Keep in sync with IawMark in src/ui/icons.tsx.
export const MARK = {
  radius: 22,
  cursor: [[30.4, 24.8], [30.4, 68], [43.2, 55.8], [52.2, 74.4], [59.8, 71.2], [51.2, 53], [68.8, 53]],
  spark: [[72, 14], [75.6, 26.4], [88, 30], [75.6, 33.6], [72, 46], [68.4, 33.6], [56, 30], [68.4, 26.4]],
};
const INK = [20, 19, 15], PAPER = [244, 242, 236], SIGNAL = [255, 74, 28];

const sdRoundRect = (x, y, r) => {
  const qx = Math.abs(x - 50) - (50 - r);
  const qy = Math.abs(y - 50) - (50 - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};
const inPolygon = (x, y, pts) => {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

function shade(x, y) {
  const u = x * 100, v = y * 100;
  const d = sdRoundRect(u, v, MARK.radius);
  if (d > 0) return null;
  if (inPolygon(u, v, MARK.spark)) return SIGNAL;
  if (inPolygon(u, v, MARK.cursor)) return PAPER;
  // A faint paper hairline keeps the ink tile visible on dark toolbars.
  return d > -2.5 ? mix(INK, PAPER, 0.16) : INK;
}

export function renderIcons(sizes) {
  return sizes.map((size) => {
    const ss = 8; // supersampling
    const buf = Buffer.alloc(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        let r = 0, g = 0, b = 0, a = 0;
        for (let sy = 0; sy < ss; sy++) {
          for (let sx = 0; sx < ss; sx++) {
            const c = shade((x + (sx + 0.5) / ss) / size, (y + (sy + 0.5) / ss) / size);
            if (c) { r += c[0]; g += c[1]; b += c[2]; a += 1; }
          }
        }
        const i = (y * size + x) * 4;
        buf[i] = a ? r / a : 0; buf[i + 1] = a ? g / a : 0; buf[i + 2] = a ? b / a : 0;
        buf[i + 3] = Math.round((a / (ss * ss)) * 255);
      }
    }
    return [size, encodePng(size, buf)];
  });
}
