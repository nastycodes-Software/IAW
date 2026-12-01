// Renders the IAW icon (rounded square, indigo→violet gradient, white cursor
// glyph with a spark) into PNG buffers without any image dependency.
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

// Signed-distance helpers in unit space [0,1].
const sdRoundRect = (x, y, r) => {
  const qx = Math.abs(x - 0.5) - (0.5 - r);
  const qy = Math.abs(y - 0.5) - (0.5 - r);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
};
const inTriangle = (px, py, a, b, c) => {
  const s = (p1, p2, p3) => (p1[0] - p3[0]) * (p2[1] - p3[1]) - (p2[0] - p3[0]) * (p1[1] - p3[1]);
  const d1 = s([px, py], a, b), d2 = s([px, py], b, c), d3 = s([px, py], c, a);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
};

function shade(x, y) {
  if (sdRoundRect(x, y, 0.22) > 0) return null;
  const t = (x + y) / 2;
  let r = 79 + (139 - 79) * t, g = 70 + (92 - 70) * t, b = 229 + (246 - 229) * t;
  // Cursor arrow
  const cursor = inTriangle(x, y, [0.27, 0.22], [0.27, 0.74], [0.66, 0.56]);
  // Spark (four-point star) top-right
  const sx = x - 0.7, sy = y - 0.3;
  const spark = Math.abs(sx) * Math.abs(sy) < 0.0009 && Math.abs(sx) + Math.abs(sy) < 0.15;
  if (cursor || spark) { r = 255; g = 255; b = 255; }
  return [r, g, b];
}

export function renderIcons(sizes) {
  return sizes.map((size) => {
    const ss = 4; // supersampling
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
