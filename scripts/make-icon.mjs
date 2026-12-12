// Draws the app icon (1024×1024 PNG): a red rounded square with a white handwritten stroke and a baseline,
// i.e. "a signature on a document". No image libraries: plain RGBA buffer + zlib.
// Usage: node scripts/make-icon.mjs desktop/app-icon.png   then   npx tauri icon desktop/app-icon.png -o desktop/src-tauri/icons
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';

const N = 1024, out = process.argv[2] || 'desktop/app-icon.png';
const px = new Float32Array(N * N * 4);

// rounded square, vertical gradient
const R = 210, pad = 40;
const top = [232, 72, 47], bot = [196, 38, 24];
function sdRound(x, y) {
  const cx = N / 2, h = N / 2 - pad;
  const qx = Math.abs(x - cx) - (h - R), qy = Math.abs(y - cx) - (h - R);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - R;
}
// signature stroke: a looping cursive line, sampled as a polyline
const pts = [];
for (let i = 0; i <= 420; i++) {
  const t = i / 420;
  const x = 230 + 560 * t + 46 * Math.sin(t * Math.PI * 7);
  const y = 520 - 120 * Math.sin(t * Math.PI * 3.2) * (1 - t * 0.55) - 70 * Math.cos(t * Math.PI * 7) * (0.6 + 0.4 * t);
  pts.push([x, y]);
}
const line = [[250, 700], [774, 700]];
function dSeg(x, y, a, b) {
  const vx = b[0] - a[0], vy = b[1] - a[1], wx = x - a[0], wy = y - a[1];
  const t = Math.max(0, Math.min(1, (wx * vx + wy * vy) / (vx * vx + vy * vy)));
  return Math.hypot(wx - vx * t, wy - vy * t);
}
const minX = 150, maxX = 880, minY = 300, maxY = 760;
for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
  const i = (y * N + x) * 4;
  const a = Math.max(0, Math.min(1, 0.5 - sdRound(x + 0.5, y + 0.5)));
  if (!a) continue;
  const k = y / N;
  let r = top[0] + (bot[0] - top[0]) * k, g = top[1] + (bot[1] - top[1]) * k, b = top[2] + (bot[2] - top[2]) * k;
  let w = 0;
  if (x > minX && x < maxX && y > minY && y < maxY) {
    let d = Infinity;
    for (let j = 1; j < pts.length; j++) d = Math.min(d, dSeg(x + 0.5, y + 0.5, pts[j - 1], pts[j]));
    w = Math.max(w, Math.max(0, Math.min(1, 19 - d)));
    w = Math.max(w, 0.9 * Math.max(0, Math.min(1, 9 - dSeg(x + 0.5, y + 0.5, line[0], line[1]))));
  }
  r += (255 - r) * w; g += (255 - g) * w; b += (255 - b) * w;
  px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = 255 * a;
}

// PNG encoder
const raw = Buffer.alloc((N * 4 + 1) * N);
for (let y = 0; y < N; y++) {
  raw[y * (N * 4 + 1)] = 0;
  for (let x = 0; x < N * 4; x++) raw[y * (N * 4 + 1) + 1 + x] = Math.round(px[y * N * 4 + x]);
}
const crcT = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
const crc = b => { let c = -1; for (const v of b) c = crcT[(c ^ v) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
const chunk = (type, data) => { const l = Buffer.alloc(4); l.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4); ihdr[8] = 8; ihdr[9] = 6;
writeFileSync(out, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]));
console.log('icon written:', out);
