// Turning a phone photo of a printed page into a clean, upright, right-sized
// black-on-white image for the text reader. Everything runs on the device.
//
//   loadPhoto()   full-resolution, fully decoded, EXIF-rotated canvas
//   findPage()    the four corners of the paper (the default crop)
//   prepareScan() crop + flatten perspective, turn upright, straighten,
//                 scale to ~300 DPI text size, then grayscale, even lighting,
//                 denoise, contrast and sharpen — in a single resample.
import { loadImage, makeCanvas, drawScaled } from './image.js';
import { findMarks } from './marks.js';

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
function paperBlob(canvas) {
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
  return { lab, best, w, h, k };
}

// The paper's outline at low resolution (holes for text filled in), so everything
// outside the sheet - the table, the wood - can be blanked before reading.
export function paperMask(canvas) {
  const { lab, best, w, h, k } = paperBlob(canvas);
  if (best.n < w * h * 0.08) return null;
  const m = new Uint8Array(w * h);
  // background = not paper and reachable from the photo's edge; the rest is the sheet
  const out = new Uint8Array(w * h); const q = new Int32Array(w * h); let qt = 0, qh = 0;
  for (let x = 0; x < w; x++) for (const y of [0, h - 1]) { const p = y * w + x; if (lab[p] !== best.id && !out[p]) { out[p] = 1; q[qt++] = p; } }
  for (let y = 0; y < h; y++) for (const x of [0, w - 1]) { const p = y * w + x; if (lab[p] !== best.id && !out[p]) { out[p] = 1; q[qt++] = p; } }
  while (qh < qt) {
    const p = q[qh++]; const x = p % w, y = (p / w) | 0;
    for (const nb of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1]) if (nb >= 0 && !out[nb] && lab[nb] !== best.id) { out[nb] = 1; q[qt++] = nb; }
  }
  // grow the sheet back a little (finding it shaved its edges)
  const R = 5;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!out[y * w + x]) { m[y * w + x] = 1; continue; }
    let near = false;
    for (let dy = -R; dy <= R && !near; dy += 1) { const yy = y + dy; if (yy < 0 || yy >= h) continue; for (let dx = -R; dx <= R; dx += 1) { const xx = x + dx; if (xx >= 0 && xx < w && !out[yy * w + xx]) { near = true; break; } } }
    if (near) m[y * w + x] = 1;
  }
  return { m, w, h, k };
}

export function findPage(canvas) {
  const { lab, best, w, h, k } = paperBlob(canvas);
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
  let quad = polyArea(B) > polyArea(A) * 1.05 ? B : A;
  const area = polyArea(quad);
  if (area < w * h * 0.08 || best.n < area * 0.6 || !convexish(quad)) return null;
  // Extreme points land on curled or torn corners. Fit a straight line along the
  // middle of each edge instead, and put the corners where those lines meet.
  const refined = refineQuad(lab, best.id, w, h, quad);
  if (refined) quad = refined;
  // grow back what the shaving took off
  const cx = quad.reduce((a, p) => a + p.x, 0) / 4, cy = quad.reduce((a, p) => a + p.y, 0) / 4;
  return quad.map((p) => { const dx = p.x - cx, dy = p.y - cy, L = Math.hypot(dx, dy) || 1;
    return { x: Math.min(canvas.width, Math.max(0, (p.x + 0.5 + (dx / L) * 4) * k)), y: Math.min(canvas.height, Math.max(0, (p.y + 0.5 + (dy / L) * 4) * k)) }; });
}
function refineQuad(lab, id, w, h, quad) {
  const edge = [];
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const p = y * w + x; if (lab[p] !== id) continue;
    if (lab[p - 1] !== id || lab[p + 1] !== id || lab[p - w] !== id || lab[p + w] !== id) edge.push(x, y);
  }
  const lines = [];
  for (let i = 0; i < 4; i++) {
    const a = quad[i], b = quad[(i + 1) % 4];
    const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy); if (len < 20) return null;
    const ux = dx / len, uy = dy / len; const tol = Math.max(4, len * 0.05);
    let pts = [];
    for (let j = 0; j < edge.length; j += 2) {
      const px = edge[j] - a.x, py = edge[j + 1] - a.y; const t = (px * ux + py * uy) / len, d = Math.abs(px * uy - py * ux);
      if (t > 0.15 && t < 0.85 && d < tol) pts.push([edge[j], edge[j + 1]]);
    }
    let L = null;
    for (let it = 0; it < 4; it++) {
      if (pts.length < 12) return null;
      // total least squares line through the points
      let mx = 0, my = 0; for (const [x, y] of pts) { mx += x; my += y; } mx /= pts.length; my /= pts.length;
      let sxx = 0, syy = 0, sxy = 0; for (const [x, y] of pts) { sxx += (x - mx) ** 2; syy += (y - my) ** 2; sxy += (x - mx) * (y - my); }
      const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy); const nx = -Math.sin(ang), ny = Math.cos(ang);
      L = { mx, my, nx, ny };
      const res = pts.map(([x, y]) => Math.abs((x - mx) * nx + (y - my) * ny));
      const med = [...res].sort((p, q) => p - q)[res.length >> 1];
      const keep = pts.filter((_, k) => res[k] <= med * 2 + 1);
      if (keep.length === pts.length) break; pts = keep;
    }
    lines.push(L);
  }
  const meet = (P, Q) => { // n·(x - m) = 0 for both
    const c1 = P.nx * P.mx + P.ny * P.my, c2 = Q.nx * Q.mx + Q.ny * Q.my; const det = P.nx * Q.ny - P.ny * Q.nx;
    if (Math.abs(det) < 1e-6) return null; return { x: (c1 * Q.ny - P.ny * c2) / det, y: (P.nx * c2 - c1 * Q.nx) / det };
  };
  const q = [0, 1, 2, 3].map((i) => meet(lines[(i + 3) % 4], lines[i]));
  if (q.some((p) => !p || p.x < -w * 0.05 || p.y < -h * 0.05 || p.x > w * 1.05 || p.y > h * 1.05)) return null;
  const a0 = polyArea(quad), a1 = polyArea(q);
  if (!convexish(q) || a1 < a0 * 0.8 || a1 > a0 * 1.25) return null;
  return q.map((p) => ({ x: Math.min(w, Math.max(0, p.x)), y: Math.min(h, Math.max(0, p.y)) }));
}
export function orderCorners(pts) {
  const cx = pts.reduce((s, p) => s + p.x, 0) / 4, cy = pts.reduce((s, p) => s + p.y, 0) / 4;
  const s = [...pts].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  // start at the top-left-most corner, clockwise
  let i0 = 0; for (let i = 1; i < 4; i++) if (s[i].x + s[i].y < s[i0].x + s[i0].y) i0 = i;
  return [0, 1, 2, 3].map((i) => s[(i0 + i) % 4]);
}
function pointInQuad(x, y, q) {
  let inside = false;
  for (let i = 0, j = 3; i < 4; j = i++) { const a = q[i], b = q[j]; if ((a.y > y) !== (b.y > y) && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside; }
  return inside;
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
function warpGray(src, M, ow, oh, mask) {
  const { g, w, h } = src; const out = new Uint8ClampedArray(ow * oh);
  const mk = mask ? 1 / mask.k : 0;
  const [a, b, c, d, e, f, gg, hh, ii] = M;
  for (let y = 0; y < oh; y++) {
    let X = b * y + c, Y = e * y + f, Z = hh * y + ii;
    const row = y * ow;
    for (let x = 0; x < ow; x++, X += a, Y += d, Z += gg) {
      const sx = X / Z - 0.5, sy = Y / Z - 0.5;
      if (sx < 0 || sy < 0 || sx >= w - 1 || sy >= h - 1) { out[row + x] = 255; continue; }
      if (mask) { const mx = ((sx + 0.5) * mk) | 0, my = ((sy + 0.5) * mk) | 0; if (mx >= mask.w || my >= mask.h || !mask.m[my * mask.w + mx]) { out[row + x] = 255; continue; } }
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
// Lighting: each pixel is divided by the paper's own brightness around it (a
// local background estimate), so a shadow across one corner or a bright patch
// from a window come out the same even white. That's adaptive (local), not one
// brightness for the whole page. A hard black/white adaptive threshold
// (Sauvola) was tried on the test photos and read worse: the reader does better
// with soft letter edges, so the page stays grey-scale ("Extra crisp" makes it
// pure black and white for pages where that helps).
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

// ---------- curved paper: straighten the text lines ----------
// A sheet that isn't lying flat bends the lines of text, which a single
// perspective correction can't fix. Cut the page into narrow upright strips,
// find how far each strip's lines sit above or below its neighbour's, and
// slide each strip so every line runs straight across.
function rowProfile(g, w, h, x0, x1, r) {
  const P = new Float32Array(h);
  for (let y = 0; y < h; y++) { let a = 0; const row = y * w; for (let x = x0; x < x1; x += 2) a += 255 - g[row + x]; P[y] = a; }
  if (r < 1) return P;
  const Q = new Float32Array(h); let acc = 0;
  for (let y = -r; y <= r; y++) acc += P[Math.min(h - 1, Math.max(0, y))];
  for (let y = 0; y < h; y++) { Q[y] = acc / (2 * r + 1); acc += P[Math.min(h - 1, y + r + 1)] - P[Math.max(0, y - r)]; }
  return Q;
}
function lineSharpness(g, w, h, L) {
  const P = rowProfile(g, w, h, 0, w, Math.max(1, Math.round(L / 8)));
  let m = 0; for (let y = 0; y < h; y++) m += P[y]; m /= h;
  let v = 0; for (let y = 0; y < h; y++) v += (P[y] - m) ** 2;
  return v / (m * m * h || 1);
}
const DEG = 2;
const poly = (c, u) => { let v = 0, p = 1; for (const k of c) { v += k * p; p *= u; } return v; };
function fitPoly(ys, ds, ws, deg) {
  const n = deg + 1; const A = Array.from({ length: n }, () => new Float64Array(n)); const b = new Float64Array(n);
  for (let i = 0; i < ys.length; i++) {
    const p = [1]; for (let k = 1; k < n; k++) p.push(p[k - 1] * ys[i]);
    for (let r = 0; r < n; r++) { b[r] += ws[i] * p[r] * ds[i]; for (let c = 0; c < n; c++) A[r][c] += ws[i] * p[r] * p[c]; }
  }
  for (let r = 0; r < n; r++) A[r][r] += 1e-9;
  return solve(A.map((r) => [...r]), [...b]);
}
export function straightenLines(gs, L) {
  const { g, w, h } = gs;
  if (!L || w < L * 20 || h < L * 20) return { gs, bent: 0 };
  const S = Math.max(6, Math.min(24, Math.round(w / (L * 7))));
  const sw = w / S; const r = Math.max(1, Math.round(L / 6));
  const prof = []; for (let i = 0; i < S; i++) prof.push(rowProfile(g, w, h, Math.round(i * sw), Math.round((i + 1) * sw), r));
  const R = Math.max(3, Math.round(L * 0.5)), Hw = Math.round(L * 3), step = Math.round(L * 1.5);
  const Ys = h; // y is scaled to 0..1 for the fit
  const Rw = Math.round(L * 1.6);
  const shiftFn = (s, t) => { // how far strip s's lines sit below strip t's, as a function of y
    const ys = [], ds = [], ws = [];
    const A = prof[t], B = prof[s];
    const wins = [];
    for (let yc = Hw + Rw; yc < h - Hw - Rw; yc += step) {
      let ea = 0, eb = 0; for (let y = yc - Hw; y <= yc + Hw; y++) { ea += A[y] * A[y]; eb += B[y] * B[y]; }
      if (ea < 1 || eb < 1) continue;
      const sc = new Float32Array(2 * Rw + 1);
      for (let d = -Rw; d <= Rw; d++) {
        let c = 0, e2 = 0; for (let y = yc - Hw; y <= yc + Hw; y++) { c += A[y] * B[y + d]; e2 += B[y + d] * B[y + d]; }
        sc[d + Rw] = c / Math.sqrt(ea * e2 || 1);
      }
      wins.push({ yc, sc, ea });
    }
    if (wins.length < 6) return null;
    // the shift the whole strip agrees on (a wrong line match doesn't agree everywhere)
    const agg = new Float64Array(2 * Rw + 1);
    for (const wn of wins) for (let i = 0; i < agg.length; i++) agg[i] += wn.sc[i] * Math.sqrt(wn.ea);
    let p = 0; for (let i = 1; i < agg.length; i++) if (agg[i] > agg[p]) p = i;
    p -= Rw;
    for (const { yc, sc, ea } of wins) {
      let best = -1, bd = 0;
      for (let d = Math.max(-Rw, p - R); d <= Math.min(Rw, p + R); d++) { const v = sc[d + Rw]; if (v > best) { best = v; bd = d; } }
      if (best < 0.55 || Math.abs(bd - p) === R || Math.abs(bd) === Rw) continue;
      const i = bd + Rw; const y0 = sc[i - 1], y1 = sc[i], y2 = sc[i + 1];
      const sub = (y0 - y2) / (2 * (y0 - 2 * y1 + y2) || 1);
      let lo = 1; for (let d = Math.max(-Rw, p - R); d <= Math.min(Rw, p + R); d++) lo = Math.min(lo, sc[d + Rw]);
      ys.push(yc / Ys); ds.push(bd + Math.max(-0.5, Math.min(0.5, sub))); ws.push((best - lo) * Math.sqrt(ea));
    }
    if (ys.length < 6) return null;
    let coef = fitPoly(ys, ds, ws, DEG);
    for (let it = 0; it < 2; it++) { // drop matches that disagree with the curve, refit
      const res = ys.map((y, i) => Math.abs(ds[i] - poly(coef, y)));
      const keep = res.map((e) => e < Math.max(1.5, L * 0.18));
      if (keep.filter(Boolean).length < 6) break;
      coef = fitPoly(ys.filter((_, i) => keep[i]), ds.filter((_, i) => keep[i]), ws.filter((_, i) => keep[i]), DEG);
    }
    return coef;
  };
  // walk out from the middle strip, adding up the shifts
  const D = Array.from({ length: S }, () => new Float32Array(h));
  const mid = S >> 1;
  for (const dir of [-1, 1]) { let last = null; for (let s = mid + dir; s >= 0 && s < S; s += dir) {
    const t = s - dir; let c = shiftFn(s, t);
    // neighbouring strips bend alike; a strip that disagrees wildly (little text in it) follows its neighbour
    if (c && last) { for (const u of [0, 0.25, 0.5, 0.75, 1]) { const a = poly(c, u), b = poly(last, u); if (Math.abs(a - b) > L * 0.45) { c = last; break; } } }
    if (!c) c = last;
    last = c;
    for (let y = 0; y < h; y++) {
      const yt = y + D[t][y]; const u = yt / Ys;
      D[s][y] = D[t][y] + (c ? poly(c, u) : 0);
    }
  } }
  let bent = 0; for (const d of D) for (let y = 0; y < h; y += 8) bent = Math.max(bent, Math.abs(d[y]));
  if (globalThis.__dbgOn) globalThis.__dbg = { S, L, sharp0: lineSharpness(g, w, h, L), D: D.map((d) => [0.1, 0.3, 0.5, 0.7, 0.9].map((f) => Math.round(d[Math.round(f * (h - 1))]))) };
  if (bent < 1.5 || bent > w * 0.16) return { gs, bent: 0 };
  const out = new Uint8ClampedArray(w * h);
  for (let x = 0; x < w; x++) {
    const f = Math.min(S - 1, Math.max(0, x / sw - 0.5)); const s0 = Math.floor(f), s1 = Math.min(S - 1, s0 + 1), t = f - s0;
    const d0 = D[s0], d1 = D[s1];
    for (let y = 0; y < h; y++) {
      const sy = y + d0[y] * (1 - t) + d1[y] * t;
      if (sy < 0 || sy >= h - 1) { out[y * w + x] = 255; continue; }
      const yi = sy | 0, ty = sy - yi; out[y * w + x] = g[yi * w + x] * (1 - ty) + g[(yi + 1) * w + x] * ty;
    }
  }
  const res = { g: out, w, h };
  // keep it only if the lines really did come out straighter
  if (globalThis.__dbg) globalThis.__dbg.sharp1 = lineSharpness(out, w, h, L);
  return lineSharpness(out, w, h, L) > lineSharpness(g, w, h, L) * 1.03 ? { gs: res, bent: Math.round(bent) } : { gs, bent: 0 };
}

// ---------- the whole thing ----------
// opts: quad (crop corners in canvas px), turn (extra 0/90/180/270), crisp
export async function prepareScan(canvas, { quad, turn = 0, crisp = false, auto = true } = {}) {
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const q = quad || fullQuad(canvas);
  // blank out the table round the sheet, if the sheet we can see matches the crop
  let mask = quad ? paperMask(canvas) : null;
  if (mask) {
    let inside = 0, n = 0; const k = mask.k;
    const minx = Math.min(...q.map((p) => p.x)) / k, maxx = Math.max(...q.map((p) => p.x)) / k, miny = Math.min(...q.map((p) => p.y)) / k, maxy = Math.max(...q.map((p) => p.y)) / k;
    for (let y = Math.max(0, miny | 0); y < Math.min(mask.h, maxy); y += 2) for (let x = Math.max(0, minx | 0); x < Math.min(mask.w, maxx); x += 2) {
      if (!pointInQuad(x * k, y * k, q)) continue; n++; if (mask.m[y * mask.w + x]) inside++;
    }
    if (!n || inside / n < 0.8) mask = null;
  }
  const src = grayData(canvas);
  await tick();
  // 1. quick low-res look: which way are the lines, how tilted, how big is the type
  const { w: W, h: H } = quadSize(q);
  const aScale = Math.min(1, 1600 / Math.max(W, H));
  let t0 = transform(q, turn, aScale);
  let look = clean(warpGray(src, t0.M, t0.ow, t0.oh, mask), { charH: 10, sharpen: false });
  let angle = 0, sideways = false;
  if (auto) ({ angle, sideways } = textAngle(look));
  const rot = turn + angle; // degrees clockwise to turn the text upright-ish
  await tick();
  let t1 = transform(q, rot, aScale);
  look = clean(warpGray(src, t1.M, t1.ow, t1.oh, mask), { charH: 10, sharpen: false });
  const ch = letterHeight(look);
  await tick();
  // 2. scale so letters come out ~300 DPI size, within the memory budget
  let s = ch ? (TARGET_CHAR / ch) * aScale : Math.min(1, 2400 / Math.max(W, H));
  s = Math.max(0.25, Math.min(4, s));
  if (W * H * s * s > MAX_PIXELS) s = Math.sqrt(MAX_PIXELS / (W * H));
  // 3. the single high-quality resample, then clean up
  const t2 = transform(q, rot, s);
  const charH = ch ? (ch * s) / aScale : TARGET_CHAR;
  let out = clean(warpGray(src, t2.M, t2.ow, t2.oh, mask), { charH, crisp });
  await tick();
  const st = straightenLines(out, charH); out = st.gs;
  await tick();
  const marks = findMarks(out, charH);
  return {
    canvas: grayCanvas(out), marks, masked: !!mask,
    info: { bent: st.bent, angle: Math.round((angle - (sideways ? 90 : 0)) * 10) / 10, sideways, turn, rot, scale: +s.toFixed(2), letter: ch ? Math.round((ch * s) / aScale) : null, size: `${out.w}×${out.h}` },
  };
}
