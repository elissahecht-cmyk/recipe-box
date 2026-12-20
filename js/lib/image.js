// On-device image helpers: resizing, rotating, cropping, and cleaning up a
// photo of a printed page before OCR (deskew + lighting/contrast correction).

export function loadImage(src) {
  return new Promise((resolve, reject) => {
    const url = src instanceof Blob ? URL.createObjectURL(src) : src;
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => { resolve(img); if (src instanceof Blob) setTimeout(() => URL.revokeObjectURL(url), 1000); };
    img.onerror = () => reject(new Error('Could not open that image. If it is HEIC, try a JPEG or PNG.'));
    img.src = url;
  });
}

export function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  return c;
}

export function drawScaled(source, maxSide) {
  const w = source.videoWidth || source.naturalWidth || source.width, h = source.videoHeight || source.naturalHeight || source.height;
  const s = Math.min(1, maxSide / Math.max(w, h));
  const c = makeCanvas(w * s, h * s);
  const ctx = c.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, c.width, c.height);
  return c;
}

export async function fileToCanvas(file, maxSide = 2400) {
  const img = await loadImage(file);
  return drawScaled(img, maxSide);
}

export function canvasToBlob(canvas, type = 'image/jpeg', quality = 0.86) {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), type, quality));
}

export async function fileToJpeg(file, maxSide = 1600, quality = 0.85) {
  const c = await fileToCanvas(file, maxSide);
  const b = await canvasToBlob(c, 'image/jpeg', quality);
  c.width = 0;
  return b;
}

export function rotate90(canvas, dir = 1) {
  const c = makeCanvas(canvas.height, canvas.width);
  const ctx = c.getContext('2d');
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((dir * Math.PI) / 2);
  ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return c;
}

export function cropCanvas(canvas, r) {
  const x = Math.max(0, Math.round(r.x)), y = Math.max(0, Math.round(r.y));
  const w = Math.min(canvas.width - x, Math.round(r.w)), h = Math.min(canvas.height - y, Math.round(r.h));
  const c = makeCanvas(w, h);
  c.getContext('2d').drawImage(canvas, x, y, w, h, 0, 0, w, h);
  return c;
}

export function rotateCanvas(canvas, deg, bg = '#ffffff') {
  const a = (deg * Math.PI) / 180;
  const cos = Math.abs(Math.cos(a)), sin = Math.abs(Math.sin(a));
  const W = canvas.width * cos + canvas.height * sin, H = canvas.width * sin + canvas.height * cos;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, c.width, c.height);
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate(a);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  return c;
}

function grayOf(canvas) {
  const { width: w, height: h } = canvas;
  const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const g = new Uint8ClampedArray(w * h);
  for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = (d[i] * 77 + d[i + 1] * 151 + d[i + 2] * 28) >> 8;
  return g;
}
function grayToCanvas(g, w, h) {
  const c = makeCanvas(w, h);
  const ctx = c.getContext('2d');
  const id = ctx.createImageData(w, h);
  const d = id.data;
  for (let j = 0, i = 0; j < g.length; j++, i += 4) { d[i] = d[i + 1] = d[i + 2] = g[j]; d[i + 3] = 255; }
  ctx.putImageData(id, 0, 0);
  return c;
}

export function otsu(g) {
  const hist = new Array(256).fill(0);
  for (let i = 0; i < g.length; i++) hist[g[i]]++;
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, th = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = g.length - wB; if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; th = t; }
  }
  return th;
}

// Estimate paper brightness everywhere (removes shadows / uneven light):
// shrink, take a local max to erase the text, blur, and scale back up.
function background(g, w, h) {
  const k = Math.max(8, Math.round(Math.max(w, h) / 160));
  const sw = Math.ceil(w / k), sh = Math.ceil(h / k);
  let small = new Float32Array(sw * sh);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    let m = 0;
    for (let yy = y * k; yy < Math.min(h, (y + 1) * k); yy += 2) for (let xx = x * k; xx < Math.min(w, (x + 1) * k); xx += 2) { const v = g[yy * w + xx]; if (v > m) m = v; }
    small[y * sw + x] = m;
  }
  const pass = (src, r, op) => {
    const out = new Float32Array(src.length);
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
      let acc = op === 'max' ? 0 : 0, n = 0;
      for (let dy = -r; dy <= r; dy++) { const yy = y + dy; if (yy < 0 || yy >= sh) continue;
        for (let dx = -r; dx <= r; dx++) { const xx = x + dx; if (xx < 0 || xx >= sw) continue;
          const v = src[yy * sw + xx]; if (op === 'max') { if (v > acc) acc = v; } else { acc += v; n++; } } }
      out[y * sw + x] = op === 'max' ? acc : acc / n;
    }
    return out;
  };
  small = pass(small, 2, 'max');
  small = pass(small, 3, 'mean');
  // bilinear upsample
  const bg = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = Math.min(sh - 1.001, Math.max(0, y / k - 0.5)); const y0 = fy | 0, ty = fy - y0;
    for (let x = 0; x < w; x++) {
      const fx = Math.min(sw - 1.001, Math.max(0, x / k - 0.5)); const x0 = fx | 0, tx = fx - x0;
      const i = y0 * sw + x0;
      const a = small[i], b = small[i + 1] ?? a, c = small[i + sw] ?? a, d = small[i + sw + 1] ?? a;
      bg[y * w + x] = (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
    }
  }
  return bg;
}

// Text is thin; big solid dark areas (shadows, table edges) are not.
// Whiten any spot whose surroundings are mostly dark.
function whitenSolidDark(g, w, h) {
  const r = Math.max(8, Math.round(Math.max(w, h) / 90));
  const I = new Uint32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) { row += g[y * w + x] < 110 ? 1 : 0; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + row; }
  }
  const mask = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
    for (let x = 0; x < w; x++) {
      if (g[y * w + x] >= 110) continue;
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1);
      const n = I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
      if (n > (y1 - y0) * (x1 - x0) * 0.62) mask[y * w + x] = 1;
    }
  }
  for (let i = 0; i < mask.length; i++) if (mask[i]) g[i] = 255;
}

// Flatten lighting and boost contrast. Returns a grayscale canvas.
export function enhance(canvas, { bw = false, strength = 1 } = {}) {
  const { width: w, height: h } = canvas;
  const g = grayOf(canvas);
  const bg = background(g, w, h);
  const out = new Uint8ClampedArray(w * h);
  for (let i = 0; i < g.length; i++) out[i] = Math.min(255, (g[i] / Math.max(40, bg[i])) * 255);
  // contrast stretch between the 1st percentile and paper white, with a gentle gamma to thicken strokes
  const hist = new Array(256).fill(0);
  for (let i = 0; i < out.length; i += 3) hist[out[i]]++;
  let lo = 0, acc = 0; const n = out.length / 3;
  for (let t = 0; t < 256; t++) { acc += hist[t]; if (acc > n * 0.01) { lo = t; break; } }
  const hi = 236, gamma = 1 + 0.6 * strength;
  const lut = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) { const x = Math.max(0, Math.min(1, (v - lo) / Math.max(1, hi - lo))); lut[v] = Math.round(255 * Math.pow(x, gamma)); }
  for (let i = 0; i < out.length; i++) out[i] = lut[out[i]];
  whitenSolidDark(out, w, h);
  if (bw) { const t = otsu(out); for (let i = 0; i < out.length; i++) out[i] = out[i] > t ? 255 : 0; }
  return grayToCanvas(out, w, h);
}

// Find the angle (degrees) of the text lines using a projection profile.
export function estimateSkew(canvas, range = 15) {
  const small = drawScaled(canvas, 900);
  const w = small.width, h = small.height;
  const g = grayOf(small);
  const t = Math.min(otsu(g), 170);
  const xs = [], ys = [];
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (g[y * w + x] < t) { xs.push(x - w / 2); ys.push(y - h / 2); }
  if (xs.length < 200) return 0;
  // subsample for speed
  const step = Math.max(1, Math.floor(xs.length / 40000));
  const px = [], py = [];
  for (let i = 0; i < xs.length; i += step) { px.push(xs[i]); py.push(ys[i]); }
  const diag = Math.ceil(Math.hypot(w, h));
  const bins = new Float64Array(diag * 2 + 2);
  const score = (deg) => {
    const a = (deg * Math.PI) / 180, s = Math.sin(a), c = Math.cos(a);
    bins.fill(0);
    for (let i = 0; i < px.length; i++) bins[Math.round(py[i] * c - px[i] * s) + diag]++;
    let sc = 0; for (let i = 0; i < bins.length; i++) sc += bins[i] * bins[i];
    return sc;
  };
  let best = 0, bestS = score(0);
  const zero = bestS;
  for (let d = -range; d <= range; d += 0.5) { const s = score(d); if (s > bestS) { bestS = s; best = d; } }
  for (let d = best - 0.5; d <= best + 0.5; d += 0.1) { const s = score(d); if (s > bestS) { bestS = s; best = d; } }
  small.width = 0;
  if (bestS < zero * 1.03) return 0; // not confident – leave it alone
  return Math.round(best * 10) / 10;
}

// Full pipeline used before OCR.
export function prepareForOcr(canvas, { bw = false, deskew = true, enhanceOn = true } = {}) {
  const c = canvas.width > 2400 || canvas.height > 2400 ? drawScaled(canvas, 2400) : canvas;
  // Even out the lighting first: that also turns the table/background around
  // the page white, so only the text is left to measure the angle from.
  let out = enhanceOn ? enhance(c, { bw }) : c;
  let angle = 0;
  if (deskew) {
    angle = estimateSkew(out);
    if (Math.abs(angle) >= 0.3) out = rotateCanvas(out, -angle, '#ffffff');
  }
  return { canvas: out, angle };
}
