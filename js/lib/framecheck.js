// Live checks on the camera picture, a few times a second, before the shot:
// is the page in view, is the phone straight above it, is there enough light,
// is it sharp. Works on a small copy of the video frame, on the device.
import { findPage, grayData } from './scan.js';
import { drawScaled } from './image.js';

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function quadArea(q) { let s = 0; for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4]; s += a.x * b.y - b.x * a.y; } return Math.abs(s) / 2; }

// Sharpness: how strong the fine edges are inside the page (the variance of
// the Laplacian), measured on the page's middle, where the text is.
function sharpness(g, w, h, box) {
  let n = 0, s = 0, s2 = 0;
  for (let y = Math.max(1, box.y0); y < Math.min(h - 1, box.y1); y++) {
    for (let x = Math.max(1, box.x0); x < Math.min(w - 1, box.x1); x++) {
      const i = y * w + x;
      const l = 4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w];
      s += l; s2 += l * l; n++;
    }
  }
  if (!n) return 0;
  const m = s / n; return s2 / n - m * m;
}

// frame: a canvas or video. Returns { quad (0..1 of the frame), problems: [..], hint, ok, scores }.
export function checkFrame(frame, prev) {
  const c = drawScaled(frame, 480);
  const w = c.width, h = c.height;
  const quad = findPage(c);
  const { g } = grayData(c);
  const out = { quad: quad ? quad.map((p) => ({ x: p.x / w, y: p.y / h })) : null, problems: [], scores: {} };
  // light: the page's brightness (or the whole frame without a page)
  const box = quad
    ? (() => { const xs = quad.map((p) => p.x), ys = quad.map((p) => p.y); const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys); const mx = (x1 - x0) * 0.2, my = (y1 - y0) * 0.2; return { x0: Math.round(x0 + mx), x1: Math.round(x1 - mx), y0: Math.round(y0 + my), y1: Math.round(y1 - my) }; })()
    : { x0: Math.round(w * 0.2), x1: Math.round(w * 0.8), y0: Math.round(h * 0.2), y1: Math.round(h * 0.8) };
  let sum = 0, n = 0, lo = 0;
  for (let y = box.y0; y < box.y1; y += 2) for (let x = box.x0; x < box.x1; x += 2) { const v = g[y * w + x]; sum += v; n++; if (v < 60) lo++; }
  const bright = n ? sum / n : 0;
  out.scores.bright = Math.round(bright);
  const sharp = sharpness(g, w, h, box);
  out.scores.sharp = Math.round(sharp);
  // movement since the last frame
  if (prev?.g && prev.g.length === g.length) {
    let d = 0, m = 0; for (let i = 0; i < g.length; i += 7) { d += Math.abs(g[i] - prev.g[i]); m++; }
    out.scores.motion = Math.round((d / m) * 10) / 10;
  }
  out.g = g;
  if (!quad) out.problems.push('nopage');
  else {
    const [tl, tr, br, bl] = quad;
    const top = dist(tl, tr), bottom = dist(bl, br), left = dist(tl, bl), right = dist(tr, br);
    // a page seen from straight above is a rectangle; seen at a slant it's a trapezoid
    const keystone = Math.max(top / bottom, bottom / top, left / right, right / left);
    out.scores.keystone = Math.round(keystone * 100) / 100;
    const area = quadArea(quad) / (w * h);
    out.scores.area = Math.round(area * 100) / 100;
    if (keystone > 1.3) out.problems.push('tilted');
    if (area < 0.3) out.problems.push('far');
    // a corner cut off by the edge of the frame
    if (quad.some((p) => p.x < 2 || p.y < 2 || p.x > w - 3 || p.y > h - 3)) out.problems.push('cutoff');
  }
  if (bright < 105 || lo / Math.max(1, n) > 0.5) out.problems.push('dark');
  if (out.scores.motion > 9) out.problems.push('moving');
  else if (sharp < 140) out.problems.push('blurry');
  c.width = 0;
  const first = out.problems[0];
  out.hint = {
    nopage: 'Point the camera at the page',
    tilted: 'Hold the phone flat, straight above the page',
    far: 'Move closer — fill the frame with the page',
    cutoff: 'Move back a little — a corner is cut off',
    dark: 'Too dark — find more light',
    moving: 'Hold still…',
    blurry: 'Blurry — hold steady, or tap the page to focus',
  }[first] || 'Looks good — tap to take it';
  out.ok = !first;
  return out;
}
