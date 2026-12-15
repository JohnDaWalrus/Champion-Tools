// Generates the PNG app icons at build time (the repo is text-only, so PNGs aren't committed).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
function icon(n) {
  const s = n / 512, c = n / 2, R = 168 * s, rad = 112 * s;
  const raw = Buffer.alloc((n * 4 + 1) * n);
  for (let y = 0; y < n; y++) {
    raw[y * (n * 4 + 1)] = 0;
    for (let x = 0; x < n; x++) {
      const px = x + 0.5, py = y + 0.5;
      const qx = Math.max(rad - px, 0, px - (n - rad)), qy = Math.max(rad - py, 0, py - (n - rad));
      let col = null;
      if (qx * qx + qy * qy <= rad * rad) {
        col = '#2d2550';
        const d = Math.hypot(px - c, py - c);
        if (d <= R) col = Math.abs(py - c) <= 16 * s ? '#2d2550' : py < c ? '#8b7fc4' : '#f6f3ff';
        if (d <= 56 * s) col = '#2d2550';
        if (d <= 32 * s) col = '#22d3ee';
      }
      const o = y * (n * 4 + 1) + 1 + x * 4;
      if (col) { const [r, g, b] = hex(col); raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = 255; }
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(n, 0); ihdr.writeUInt32BE(n, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
for (const n of [180, 192, 512]) fs.writeFileSync(path.join(out, `icon-${n}.png`), icon(n));
console.log('icons written');
