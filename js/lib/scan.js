// Turning a phone photo of a printed page into a clean, upright, right-sized
// black-on-white image for the text reader. Everything runs on the device.
//
//   loadPhoto()   full-resolution, fully decoded, EXIF-rotated canvas
//   findPage()    the four corners of the paper (the default crop)
//   prepareScan() crop + flatten perspective, turn upright, straighten,
//                 scale to ~300 DPI text size, then grayscale, even lighting,
//                 denoise, contrast and sharpen — in a single resample.
import { loadImage, makeCanvas, drawScaled } from './image.js';

const MAX_SIDE = 4032;       // an iPhone photo, full size
const MAX_PIXELS = 12e6;     // stay well under iOS's canvas limit (16.7 MP)
const TARGET_CHAR = 26;      // median letter height in px ≈ 10–11 pt text at 300 DPI

// ---------- loading ----------
export async function loadPhoto(file, maxSide = MAX_SIDE) {
  const img = await loadImage(file);
  // make sure every pixel is decoded before anything reads it
  try { await img.decode?.(); } catch { /* already decoded */ }
  if (!img.naturalWidth) throw new Error('That photo could not be opened.');
  let side = maxSide;
  while (img.naturalWidth * img.naturalHeight * Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight)) ** 2 > 16e6) side *= 0.9;
  return drawScaled(img, side);
}

// ---------- small helpers on Uint8 grayscale buffers ----------
export function grayData(canvas) {
  const { width: w, height: h } = canvas;
  const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const g = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = (d[i] * 77 + d[i + 1] * 151 + d[i + 2] * 28) >> 8;
  return { g, w, h };
}
export function grayCanvas({ g, w, h }) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const id = ctx.createImageData(w, h); const d = id.data;
  for (let j = 0, i = 0; j < g.length; j++, i += 4) { d[i] = d[i + 1] = d[i + 2] = g[j]; d[i + 3] = 255; }
  ctx.putImageData(id, 0, 0);
  return c;
}
function boxBlur(g, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) {
    let acc = 0; const row = y * w;
    for (let x = -r; x <= r; x++) acc += g[row + Math.min(w - 1, Math.max(0, x))];
    for (let x = 0; x < w; x++) { tmp[row + x] = acc / (2 * r + 1); acc += g[row + Math.min(w - 1, x + r + 1)] - g[row + Math.max(0, x - r)]; }
  }
  for (let x = 0; x < w; x++) {
    let acc = 0;
    for (let y = -r; y <= r; y++) acc += tmp[Math.min(h - 1, Math.max(0, y)) * w + x];
    for (let y = 0; y < h; y++) { out[y * w + x] = acc / (2 * r + 1); acc += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x]; }
  }
  return out;
}
export function otsu(g) {
  const hist = new Float64Array(256);
  for (let i = 0; i < g.length; i++) hist[g[i]]++;
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = -1, th = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = g.length - wB; if (!wF) break;
    sumB += t * hist[t];
    const between = wB * wF * (sumB / wB - (sum - sumB) / wF) ** 2;
    if (between > best) { best = between; th = t; }
  }
  return th;
}
function percentile(g, p, step = 1, filter) {
  const hist = new Float64Array(256); let n = 0;
  for (let i = 0; i < g.length; i += step) { const v = g[i]; if (filter && !filter(v)) continue; hist[v]++; n++; }
  let acc = 0; for (let t = 0; t < 256; t++) { acc += hist[t]; if (acc >= n * p) return t; }
  return 255;
}

// ---------- finding the page ----------
// The paper is the biggest bright region. Returns corners [tl, tr, br, bl] in
// the canvas's pixels, or null if the page fills the frame / can't be told apart.
export function findPage(canvas) {
  const small = drawScaled(canvas, 640);
  const k = canvas.width / small.width;
  const w = small.width, h = small.height;
  const d = small.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  // "paperness": bright and neutral. Wood, cloth and shadows are darker or more coloured.
  let g = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) {
    const r = d[i], gr = d[i + 1], b = d[i + 2];
    g[j] = ((r * 77 + gr * 151 + b * 28) >> 8) - 1.5 * (Math.max(r, gr, b) - Math.min(r, gr, b));
  }
  g = boxBlur(g, w, h, 3);
  const t0 = otsu(g);
  // shave the bright region's edges so thin bridges to bright bits of the table break
  const m = new Uint8ClampedArray(w * h); for (let i = 0; i < m.length; i++) m[i] = g[i] > t0 ? 255 : 0;
  const er = boxBlur(m, w, h, 3);
  for (let i = 0; i < g.length; i++) g[i] = er[i] > 250 ? 255 : 0;
  const t = 128;
  // biggest bright 4-connected region
  const lab = new Int32Array(w * h); const q = new Int32Array(w * h);
  let best = { n: 0, id: 0 }, id = 0;
  for (let s = 0; s < w * h; s++) {
    if (lab[s] || g[s] <= t) continue;
    id++; let qh = 0, qt = 0, n = 0; q[qt++] = s; lab[s] = id;
    while (qh < qt) {
      const p = q[qh++]; n++;
      const x = p % w, y = (p / w) | 0;
      if (x > 0 && !lab[p - 1] && g[p - 1] > t) { lab[p - 1] = id; q[qt++] = p - 1; }
      if (x < w - 1 && !lab[p + 1] && g[p + 1] > t) { lab[p + 1] = id; q[qt++] = p + 1; }
      if (y > 0 && !lab[p - w] && g[p - w] > t) { lab[p - w] = id; q[qt++] = p - w; }
      if (y < h - 1 && !lab[p + w] && g[p + w] > t) { lab[p + w] = id; q[qt++] = p + w; }
    }
    if (n > best.n) best = { n, id };
  }
  small.width = 0;
  if (best.n < w * h * 0.08) return null;
  // corners two ways: along the diagonals, and along the axes (for pages turned ~45°)
  const ext = { tl: [1e9], tr: [-1e9], br: [-1e9], bl: [-1e9], T: [1e9], R: [-1e9], B: [-1e9], L: [1e9] };
  let touches = 0, minx = w, miny = h, maxx = 0, maxy = 0;
  for (let p = 0; p < w * h; p++) {
    if (lab[p] !== best.id) continue;
    const x = p % w, y = (p / w) | 0;
    if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
    if (x + y < ext.tl[0]) ext.tl = [x + y, x, y];
    if (x - y > ext.tr[0]) ext.tr = [x - y, x, y];
    if (x + y > ext.br[0]) ext.br = [x + y, x, y];
    if (y - x > ext.bl[0]) ext.bl = [y - x, x, y];
    if (y < ext.T[0]) ext.T = [y, x, y];
    if (x > ext.R[0]) ext.R = [x, x, y];
    if (y > ext.B[0]) ext.B = [y, x, y];
    if (x < ext.L[0]) ext.L = [x, x, y];
  }
  touches = (minx <= 1) + (miny <= 1) + (maxx >= w - 2) + (maxy >= h - 2);
  if (touches >= 3) return null; // the page fills the photo already
  const pt = (e) => ({ x: e[1], y: e[2] });
  const A = [pt(ext.tl), pt(ext.tr), pt(ext.br), pt(ext.bl)];
  const B = orderCorners([pt(ext.T), pt(ext.R), pt(ext.B), pt(ext.L)]);
  const quad = polyArea(B) > polyArea(A) * 1.05 ? B : A;
  const area = polyArea(quad);
  if (area < w * h * 0.08 || best.n < area * 0.6 || !convexish(quad)) return null;
  // grow back what the shaving took off
  const cx = quad.reduce((a, p) => a + p.x, 0) / 4, cy = quad.reduce((a, p) => a + p.y, 0) / 4;
  return quad.map((p) => { const dx = p.x - cx, dy = p.y - cy, L = Math.hypot(dx, dy) || 1;
    return { x: Math.min(canvas.width, Math.max(0, (p.x + 0.5 + (dx / L) * 4) * k)), y: Math.min(canvas.height, Math.max(0, (p.y + 0.5 + (dy / L) * 4) * k)) }; });
}
export function orderCorners(pts) {
  const cx = pts.reduce((s, p) => s + p.x, 0) / 4, cy = pts.reduce((s, p) => s + p.y, 0) / 4;
  const s = [...pts].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  // start at the top-left-most corner, clockwise
  let i0 = 0; for (let i = 1; i < 4; i++) if (s[i].x + s[i].y < s[i0].x + s[i0].y) i0 = i;
  return [0, 1, 2, 3].map((i) => s[(i0 + i) % 4]);
}
export function polyArea(p) { let a = 0; for (let i = 0; i < p.length; i++) { const j = (i + 1) % p.length; a += p[i].x * p[j].y - p[j].x * p[i].y; } return Math.abs(a) / 2; }
function convexish(q) {
  for (let i = 0; i < 4; i++) {
    const a = q[(i + 3) % 4], b = q[i], c = q[(i + 1) % 4];
    const v1 = { x: a.x - b.x, y: a.y - b.y }, v2 = { x: c.x - b.x, y: c.y - b.y };
    const ang = Math.acos((v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y) || 1)) * 180 / Math.PI;
    if (!(ang > 40 && ang < 140)) return false;
  }
  return true;
}
export function fullQuad(canvas) { const W = canvas.width, H = canvas.height; return [{ x: 0, y: 0 }, { x: W, y: 0 }, { x: W, y: H }, { x: 0, y: H }]; }
export function quadSize(q) {
  const d = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  return { w: (d(q[0], q[1]) + d(q[3], q[2])) / 2, h: (d(q[0], q[3]) + d(q[1], q[2])) / 2 };
}

// ---------- geometry: one 3×3 matrix from output pixel → source pixel ----------
function solve(A, b) { // Gaussian elimination, 8×8
  const n = b.length; const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < n; r++) { if (r === c) continue; const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
// maps the rectangle (0,0)-(W,H) onto quad
function homography(W, H, q) {
  const src = [[0, 0], [W, 0], [W, H], [0, H]]; const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [u, v] = src[i], { x, y } = q[i];
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); b.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]); b.push(y);
  }
  const h = solve(A, b);
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}
const mul = (A, B) => [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => A[r * 3] * B[c] + A[r * 3 + 1] * B[3 + c] + A[r * 3 + 2] * B[6 + c]));
// output (rotated by deg, scaled by s) → rectangle (W,H) → quad in the source
function transform(q, deg, s) {
  const { w: W, h: H } = quadSize(q);
  const a = (deg * Math.PI) / 180, cos = Math.cos(a), sin = Math.sin(a);
  const ow = Math.round(Math.abs(W * s * cos) + Math.abs(H * s * sin));
  const oh = Math.round(Math.abs(W * s * sin) + Math.abs(H * s * cos));
  // output px → centred, un-rotate → scaled rect → rect → source
  const T1 = [1, 0, -ow / 2, 0, 1, -oh / 2, 0, 0, 1];
  const R = [cos, sin, 0, -sin, cos, 0, 0, 0, 1];
  const T2 = [1, 0, (W * s) / 2, 0, 1, (H * s) / 2, 0, 0, 1];
  const S = [1 / s, 0, 0, 0, 1 / s, 0, 0, 0, 1];
  const M = mul(homography(W, H, q), mul(S, mul(T2, mul(R, T1))));
  return { M, ow: Math.max(1, ow), oh: Math.max(1, oh) };
}
// Resample a gray buffer through M (bilinear). Outside the source → white.
function warpGray(src, M, ow, oh) {
  const { g, w, h } = src; const out = new Uint8ClampedArray(ow * oh);
  const [a, b, c, d, e, f, gg, hh, ii] = M;
  for (let y = 0; y < oh; y++) {
    let X = b * y + c, Y = e * y + f, Z = hh * y + ii;
    const row = y * ow;
    for (let x = 0; x < ow; x++, X += a, Y += d, Z += gg) {
      const sx = X / Z - 0.5, sy = Y / Z - 0.5;
      if (sx < 0 || sy < 0 || sx >= w - 1 || sy >= h - 1) { out[row + x] = 255; continue; }
      const x0 = sx | 0, y0 = sy | 0, tx = sx - x0, ty = sy - y0, p = y0 * w + x0;
      const top = g[p] + (g[p + 1] - g[p]) * tx, bot = g[p + w] + (g[p + w + 1] - g[p + w]) * tx;
      out[row + x] = top + (bot - top) * ty;
    }
  }
  return { g: out, w: ow, h: oh };
}
// Colour version (for the saved, cropped photo)
export function warpColor(canvas, q, maxSide = 2000) {
  const { w: W, h: H } = quadSize(q);
  const s = Math.min(1, maxSide / Math.max(W, H));
  const { M, ow, oh } = transform(q, 0, s);
  const sd = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, canvas.width, canvas.height).data;
  const sw = canvas.width, sh = canvas.height;
  const c = makeCanvas(ow, oh); const ctx = c.getContext('2d'); const id = ctx.createImageData(ow, oh); const d = id.data;
  const [a, b, cc, dd, e, f, gg, hh, ii] = M;
  for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
    const Z = gg * x + hh * y + ii; const sx = Math.min(sw - 1, Math.max(0, Math.round((a * x + b * y + cc) / Z - 0.5))), sy = Math.min(sh - 1, Math.max(0, Math.round((dd * x + e * y + f) / Z - 0.5)));
    const si = (sy * sw + sx) * 4, di = (y * ow + x) * 4;
    d[di] = sd[si]; d[di + 1] = sd[si + 1]; d[di + 2] = sd[si + 2]; d[di + 3] = 255;
  }
  ctx.putImageData(id, 0, 0);
  return c;
}

// ---------- cleaning ----------
// Paper brightness everywhere (shrink, local max to erase the text, blur, upsample).
function background(g, w, h, cell) {
  const k = Math.max(6, Math.round(cell));
  const sw = Math.ceil(w / k), sh = Math.ceil(h / k);
  let small = new Float32Array(sw * sh);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    // a high percentile rather than the max, so specks of noise don't count as paper
    const vals = [];
    for (let yy = y * k; yy < Math.min(h, (y + 1) * k); yy += 2) for (let xx = x * k; xx < Math.min(w, (x + 1) * k); xx += 2) vals.push(g[yy * w + xx]);
    vals.sort((p, q) => p - q);
    small[y * sw + x] = vals[Math.floor(vals.length * 0.9)] ?? 255;
  }
  const pass = (src, r, op) => {
    const out = new Float32Array(src.length);
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
      let acc = 0, n = 0;
      for (let dy = -r; dy <= r; dy++) { const yy = y + dy; if (yy < 0 || yy >= sh) continue;
        for (let dx = -r; dx <= r; dx++) { const xx = x + dx; if (xx < 0 || xx >= sw) continue;
          const v = src[yy * sw + xx]; if (op === 'max') { if (v > acc) acc = v; } else { acc += v; n++; } } }
      out[y * sw + x] = op === 'max' ? acc : acc / n;
    }
    return out;
  };
  small = pass(small, 1, 'max');
  small = pass(small, 2, 'mean');
  const bg = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(sh - 1.001, Math.max(0, y / k - 0.5)); const y0 = fy | 0, ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(sw - 1.001, Math.max(0, x / k - 0.5)); const x0 = fx | 0, tx = fx - x0;
      const i = y0 * sw + x0;
      const a = small[i], b = x0 + 1 < sw ? small[i + 1] : a, c = y0 + 1 < sh ? small[i + sw] : a, d = x0 + 1 < sw && y0 + 1 < sh ? small[i + sw + 1] : a;
      bg[y * w + x] = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
    }
  }
  return bg;
}
function median3(g, w, h) {
  const out = new Uint8ClampedArray(g);
  const v = new Uint8Array(9);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    let n = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) v[n++] = g[(y + dy) * w + x + dx];
    v.sort(); out[y * w + x] = v[4];
  }
  return out;
}
function noiseLevel(g, w, h) {
  // typical difference between neighbouring paper pixels
  const diffs = new Float64Array(256); let n = 0;
  for (let y = 0; y < h; y += 3) for (let x = 0; x < w - 1; x += 3) {
    const a = g[y * w + x], b = g[y * w + x + 1];
    if (a > 170 && b > 170) { diffs[Math.abs(a - b)]++; n++; }
  }
  let acc = 0; for (let t = 0; t < 256; t++) { acc += diffs[t]; if (acc >= n / 2) return t * 1.05; }
  return 0;
}
// Text is thin; big solid dark areas (shadows, the edge of the table) are not.
function whitenSolidDark(g, w, h, r) {
  const I = new Uint32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += g[y * w + x] < 110 ? 1 : 0; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; } }
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      if (g[y * w + x] >= 110) continue;
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const n = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
      if (n > (y1 - y0) * (x1 - x0) * 0.6) g[y * w + x] = 255;
    }
  }
}
// Ruled lines (index cards, lined paper, table borders): long and thin.
// Whiten them, but keep any letter stroke that crosses one.
function removeRules(g, w, h, charH) {
  const dark = (v) => v < 150;
  const minRun = Math.round(charH * 6), thin = Math.max(2, Math.round(charH / 4.5));
  const kill = new Uint8Array(w * h);
  const pass = (n, len, at) => { // n lines of length len; at(i, j) -> index
    for (let i = 0; i < n; i++) {
      let j = 0;
      while (j < len) {
        if (!dark(g[at(i, j)])) { j++; continue; }
        let e = j; while (e < len && dark(g[at(i, e)])) e++;
        // allow tiny breaks in the line
        while (e + 3 < len && (dark(g[at(i, e + 1)]) || dark(g[at(i, e + 2)]))) { e++; while (e < len && dark(g[at(i, e)])) e++; }
        if (e - j >= minRun) for (let k = j; k < e; k++) kill[at(i, k)] = 1;
        j = e + 1;
      }
    }
  };
  pass(h, w, (y, x) => y * w + x);
  pass(w, h, (x, y) => y * w + x);
  // only where the ink across the line is thin (a letter crossing it is thicker)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; if (!kill[i]) continue;
    let up = 0; while (up <= thin && y - up - 1 >= 0 && dark(g[i - (up + 1) * w])) up++;
    let dn = 0; while (dn <= thin && y + dn + 1 < h && dark(g[i + (dn + 1) * w])) dn++;
    let lf = 0; while (lf <= thin && x - lf - 1 >= 0 && dark(g[i - lf - 1])) lf++;
    let rt = 0; while (rt <= thin && x + rt + 1 < w && dark(g[i + rt + 1])) rt++;
    if (up + dn < thin * 2 || lf + rt < thin * 2) kill[i] = 2;
  }
  for (let i = 0; i < kill.length; i++) if (kill[i] === 2) g[i] = 255;
}
// grayscale in → black text on white paper out
export function clean(src, { charH = TARGET_CHAR, sharpen = true, crisp = false } = {}) {
  const { w, h } = src; let g = src.g;
  const bg = background(g, w, h, Math.max(charH * 1.6, Math.max(w, h) / 180));
  const flat = new Uint8ClampedArray(w * h);
  for (let i = 0; i < g.length; i++) flat[i] = Math.min(255, (g[i] / Math.max(24, bg[i])) * 255);
  let noise = noiseLevel(flat, w, h);
  g = flat;
  if (noise > 5) { g = median3(g, w, h); noise = noiseLevel(g, w, h); }
  if (noise > 7) g = median3(g, w, h);
  // contrast: darkest 1.5% → black; just under the paper tone → white (so paper grain vanishes)
  const lo = percentile(g, 0.015, 3);
  const paper = percentile(g, 0.5, 3, (v) => v > 160);
  const hi = Math.max(lo + 40, paper - 18 - noise * 1.5);
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) { const x = Math.max(0, Math.min(1, (v - lo) / (hi - lo))); lut[v] = Math.round(255 * Math.pow(x, 1.15)); }
  const out = new Uint8ClampedArray(w * h);
  for (let i = 0; i < g.length; i++) out[i] = lut[g[i]];
  // unsharp mask to firm up letter edges
  if (sharpen) {
    const blur = boxBlur(out, w, h, Math.max(1, Math.round(charH / 18)));
    for (let i = 0; i < out.length; i++) { const v = out[i] + 0.7 * (out[i] - blur[i]); out[i] = v; }
  }
  removeRules(out, w, h, charH);
  whitenSolidDark(out, w, h, Math.max(10, Math.round(charH * 1.5)));
  if (crisp) { const t = otsu(out); for (let i = 0; i < out.length; i++) out[i] = out[i] > t ? 255 : 0; }
  return { g: out, w, h };
}

// ---------- measuring the text: which way up, how tilted, how big ----------
function inkPoints(gs) {
  const { g, w, h } = gs; const t = Math.min(otsu(g), 170);
  const px = [], py = [];
  let count = 0; for (let i = 0; i < g.length; i++) if (g[i] < t) count++;
  const step = Math.max(1, Math.floor(count / 40000));
  let k = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (g[y * w + x] < t && (k++ % step === 0)) { px.push(x - w / 2); py.push(y - h / 2); }
  return { px, py, w, h };
}
function lineScore({ px, py, w, h }, deg) {
  const diag = Math.ceil(Math.hypot(w, h)); const bins = new Float64Array(diag * 2 + 2);
  const a = (deg * Math.PI) / 180, s = Math.sin(a), c = Math.cos(a);
  for (let i = 0; i < px.length; i++) bins[Math.round(py[i] * c - px[i] * s) + diag]++;
  let sc = 0; for (let i = 0; i < bins.length; i++) sc += bins[i] * bins[i];
  return sc;
}
// Angle that lines the text up horizontally, searching sideways too.
export function textAngle(gs, range = 15) {
  const pts = inkPoints(gs);
  if (pts.px.length < 200) return { angle: 0, sideways: false };
  let best = 0, bestS = -1;
  for (const base of [0, 90]) for (let d = -range; d <= range; d += 0.5) { const s = lineScore(pts, base + d); if (s > bestS) { bestS = s; best = base + d; } }
  for (let d = best - 0.5; d <= best + 0.5; d += 0.1) { const s = lineScore(pts, d); if (s > bestS) { bestS = s; best = d; } }
  const base = Math.abs(best) > 45 ? 90 : 0;
  // not clearly tilted? leave it alone
  if (Math.abs(best - base) >= 0.3 && bestS < lineScore(pts, base) * 1.02) best = base;
  return { angle: Math.round(best * 10) / 10, sideways: base === 90 };
}
// Median letter height (px) from connected blobs of ink.
export function letterHeight(gs) {
  const { g, w, h } = gs; const t = Math.min(otsu(g), 170);
  const lab = new Uint8Array(w * h); const q = new Int32Array(w * h); const hs = [];
  for (let s = 0; s < w * h; s++) {
    if (lab[s] || g[s] >= t) continue;
    let qh = 0, qt = 0; q[qt++] = s; lab[s] = 1;
    let x0 = w, x1 = 0, y0 = h, y1 = 0, n = 0;
    while (qh < qt && qt < 200000) {
      const p = q[qh++]; n++;
      const x = p % w, y = (p / w) | 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (const nb of [p - 1, p + 1, p - w, p + w]) {
        if (nb < 0 || nb >= w * h || lab[nb] || g[nb] >= t) continue;
        if ((nb === p - 1 && x === 0) || (nb === p + 1 && x === w - 1)) continue;
        lab[nb] = 1; q[qt++] = nb;
      }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (bh >= 3 && bh < h * 0.15 && bw < bh * 2.2 && bw * 3 > bh && n >= 6 && x0 > 0 && y0 > 0 && x1 < w - 1 && y1 < h - 1) hs.push(bh);
  }
  if (hs.length < 15) return null;
  hs.sort((a, b) => a - b);
  return hs[Math.floor(hs.length / 2)];
}

// ---------- the whole thing ----------
// opts: quad (crop corners in canvas px), turn (extra 0/90/180/270), crisp
export async function prepareScan(canvas, { quad, turn = 0, crisp = false, auto = true } = {}) {
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const q = quad || fullQuad(canvas);
  const src = grayData(canvas);
  await tick();
  // 1. quick low-res look: which way are the lines, how tilted, how big is the type
  const { w: W, h: H } = quadSize(q);
  const aScale = Math.min(1, 1600 / Math.max(W, H));
  let t0 = transform(q, turn, aScale);
  let look = clean(warpGray(src, t0.M, t0.ow, t0.oh), { charH: 10, sharpen: false });
  let angle = 0, sideways = false;
  if (auto) ({ angle, sideways } = textAngle(look));
  const rot = turn + angle; // degrees clockwise to turn the text upright-ish
  await tick();
  let t1 = transform(q, rot, aScale);
  look = clean(warpGray(src, t1.M, t1.ow, t1.oh), { charH: 10, sharpen: false });
  const ch = letterHeight(look);
  await tick();
  // 2. scale so letters come out ~300 DPI size, within the memory budget
  let s = ch ? (TARGET_CHAR / ch) * aScale : Math.min(1, 2400 / Math.max(W, H));
  s = Math.max(0.25, Math.min(4, s));
  if (W * H * s * s > MAX_PIXELS) s = Math.sqrt(MAX_PIXELS / (W * H));
  // 3. the single high-quality resample, then clean up
  const t2 = transform(q, rot, s);
  const out = clean(warpGray(src, t2.M, t2.ow, t2.oh), { charH: ch ? (ch * s) / aScale : TARGET_CHAR, crisp });
  return {
    canvas: grayCanvas(out),
    info: { angle: Math.round((angle - (sideways ? 90 : 0)) * 10) / 10, sideways, turn, rot, scale: +s.toFixed(2), letter: ch ? Math.round((ch * s) / aScale) : null, size: `${out.w}×${out.h}` },
  };
}
