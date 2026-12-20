// Marks on a printed page that confuse the text reader, found before reading:
//  - bullet dots: noted (so each bullet starts a new ingredient) and erased,
//    because the reader turns them into stray letters ("e", "poe", "vo");
//  - dashed lines (the box many recipe printouts draw round the recipe): erased.
// Works on the cleaned grayscale page (black text on white).

// Connected blobs of ink. Returns per-blob boxes and pixel counts, plus the label map.
export function blobs(g, w, h, t = 140) {
  const lab = new Int32Array(w * h); const q = new Int32Array(w * h);
  const B = []; let id = 0;
  for (let s = 0; s < w * h; s++) {
    if (lab[s] || g[s] >= t) continue;
    id++; let qh = 0, qt = 0; q[qt++] = s; lab[s] = id;
    let x0 = w, x1 = 0, y0 = h, y1 = 0, n = 0;
    while (qh < qt) {
      const p = q[qh++]; n++;
      const x = p % w, y = (p / w) | 0;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      if (x > 0 && !lab[p - 1] && g[p - 1] < t) { lab[p - 1] = id; q[qt++] = p - 1; }
      if (x < w - 1 && !lab[p + 1] && g[p + 1] < t) { lab[p + 1] = id; q[qt++] = p + 1; }
      if (y > 0 && !lab[p - w] && g[p - w] < t) { lab[p - w] = id; q[qt++] = p - w; }
      if (y < h - 1 && !lab[p + w] && g[p + w] < t) { lab[p + w] = id; q[qt++] = p + w; }
    }
    B.push({ id, x0, y0, x1, y1, n, w: x1 - x0 + 1, h: y1 - y0 + 1 });
  }
  return { lab, B };
}

// whiten the mark and the grey fringe round it (a fringe left behind reads as "o" or "0")
function erase(g, w, lab, b) {
  const h = g.length / w, m = 2;
  for (let y = Math.max(0, b.y0 - m); y <= Math.min(h - 1, b.y1 + m); y++) for (let x = Math.max(0, b.x0 - m); x <= Math.min(w - 1, b.x1 + m); x++) {
    const i = y * w + x; if (lab[i] === b.id || (!lab[i] && g[i] < 250)) g[i] = 255;
  }
}
function inkIn(g, w, h, x0, y0, x1, y1, t = 140) {
  x0 = Math.max(0, Math.round(x0)); y0 = Math.max(0, Math.round(y0)); x1 = Math.min(w - 1, Math.round(x1)); y1 = Math.min(h - 1, Math.round(y1));
  let n = 0;
  for (let y = y0; y <= y1; y += 2) for (let x = x0; x <= x1; x++) if (g[y * w + x] < t) n++;
  return n;
}

// Chains of small, evenly spaced dashes along one axis.
function dashChains(list, axis, L, strict = false) {
  const along = axis === 'x' ? (b) => [b.x0, b.x1] : (b) => [b.y0, b.y1];
  const across = axis === 'x' ? (b) => (b.y0 + b.y1) / 2 : (b) => (b.x0 + b.x1) / 2;
  const sorted = [...list].sort((a, b) => along(a)[0] - along(b)[0]);
  const used = new Set(); const chains = [];
  for (const start of sorted) {
    if (used.has(start)) continue;
    const chain = [start]; let cur = start;
    for (;;) {
      const [, e] = along(cur); const len = e - along(cur)[0] + 1; let best = null;
      for (const c of sorted) {
        if (used.has(c) || chain.includes(c)) continue;
        const [s] = along(c);
        if (s <= e) continue;
        if (s - e > Math.max(len * 3, L * 1.2)) break;
        if (Math.abs(across(c) - across(cur)) > L * 0.45) continue;
        if (!best || s < along(best)[0]) best = c;
      }
      if (!best) break;
      chain.push(best); cur = best;
    }
    let ok = chain.length >= (strict ? 12 : 8);
    if (ok && strict) {
      // a printed dotted line: evenly spaced, same-sized dots
      const gaps = chain.slice(1).map((c, i) => along(c)[0] - along(chain[i])[0]);
      const mean = gaps.reduce((a, b) => a + b, 0) / gaps.length;
      const sd = Math.sqrt(gaps.reduce((a, b) => a + (b - mean) ** 2, 0) / gaps.length);
      const sizes = chain.map((c) => c.n); const ms = sizes.reduce((a, b) => a + b, 0) / sizes.length;
      ok = sd < mean * 0.25 && sizes.every((n) => n < ms * 2.2 && n > ms * 0.4);
    }
    if (ok) { chain.forEach((c) => used.add(c)); chains.push(chain); }
  }
  return chains;
}

// gs: { g, w, h } (modified in place). L: typical letter height in px.
export function findMarks(gs, L) {
  const { g, w, h } = gs;
  if (!L) return { bullets: [], dashes: 0 };
  const { lab, B } = blobs(g, w, h);
  // 1. dashed and dotted borders first, so they don't count as text beside a bullet
  const hd = [], vd = [], dots = [];
  for (const b of B) {
    const fill = b.n / (b.w * b.h);
    if (b.h <= Math.max(3, L * 0.3) && b.w >= b.h * 1.5 && b.w <= L * 1.6) hd.push(b);
    else if (b.w <= Math.max(3, L * 0.3) && b.h >= b.w * 1.5 && b.h <= L * 1.6) vd.push(b);
    else if (b.w <= L * 0.35 && b.h <= L * 0.35 && b.w >= 2 && b.h >= 2 && fill > 0.5) dots.push(b);
  }
  let dashes = 0;
  for (const ch of [...dashChains(hd, 'x', L), ...dashChains(vd, 'y', L), ...dashChains(dots, 'x', L, true), ...dashChains(dots, 'y', L, true)]) { for (const b of ch) { erase(g, w, lab, b); b.gone = true; } dashes += ch.length; }
  // big dark shapes are never letters: table edges, shadows, a curled corner. The
  // reader treats an area holding one as a picture and skips the text beside it.
  let big = 0;
  for (const b of B) if (!b.gone && (b.h > L * 6 || (b.w > L * 40 && b.h > L * 0.8) || (b.w > L * 4 && b.h > L * 4 && b.n / (b.w * b.h) > 0.75))) { erase(g, w, lab, b); b.gone = true; big++; }
  // 2. bullet dots: small, solid, round, nothing to the left, words to the right
  const bullets = [];
  for (const b of B) {
    if (b.gone) continue;
    const fill = b.n / (b.w * b.h);
    if (globalThis.__marksDbg && b.w >= L * 0.2 && b.w <= L * 1.2 && b.h >= L * 0.2 && b.h <= L * 1.2 && fill > 0.5) globalThis.__marksDbg.push({ x: b.x0, y: b.y0, w: b.w, h: b.h, fill: +fill.toFixed(2) });
    if (b.w >= L * 0.28 && b.w <= L * 1.1 && b.h >= L * 0.28 && b.h <= L * 1.1 && b.w / b.h > 0.7 && b.w / b.h < 1.43 && fill > 0.62) {
      const cy = (b.y0 + b.y1) / 2;
      const left = inkIn(g, w, h, b.x0 - L * 2.2, cy - L * 0.45, b.x0 - 2, cy + L * 0.45);
      const right = inkIn(g, w, h, b.x1 + 2, cy - L * 0.7, b.x1 + L * 3.5, cy + L * 0.7);
      if (left < L * 0.3 && right > L) bullets.push({ x: (b.x0 + b.x1) / 2, y: cy, r: b.w / 2, b });
    }
  }
  // A real list has its bullets in a column, a line or more apart. A lone dot is more
  // likely punctuation; dots packed closer than a line are a dotted border.
  const sameCol = (p, o) => o !== p && Math.abs(o.x - p.x) < L * 0.8;
  const dotted = new Set(bullets.filter((p) => bullets.some((o) => sameCol(p, o) && Math.abs(o.y - p.y) < L * 1.6)));
  const keep = bullets.filter((p) => !dotted.has(p) && bullets.some((o) => sameCol(p, o) && !dotted.has(o) && Math.abs(o.y - p.y) < L * 12));
  for (const p of dotted) erase(g, w, lab, p.b);
  for (const p of keep) erase(g, w, lab, p.b);
  return { bullets: keep.map(({ x, y, r }) => ({ x: Math.round(x), y: Math.round(y), r: Math.round(r) })), dashes, big };
}
