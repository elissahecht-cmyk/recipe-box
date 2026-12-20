// On-device OCR with Tesseract.js. Every file it needs (engine, WebAssembly
// core, English language data) is served from this app's own folder — no CDN,
// no cloud service. After the first use it works offline.
import { makeCanvas } from './image.js';
import { loadPhoto, findPage, prepareScan, grayData, textAngle } from './scan.js';

let workerP = null;
// 6 = one uniform block of text
const PSM = '6';
let progressCb = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[data-src="${src}"]`)) return resolve();
    const s = document.createElement('script');
    s.src = src; s.dataset.src = src; s.onload = resolve;
    s.onerror = () => reject(new Error('Could not load the text reader. If you are offline, open the app once while online first.'));
    document.head.appendChild(s);
  });
}

const STATUS = {
  'loading tesseract core': 'Warming up the text reader…',
  'initializing tesseract': 'Warming up the text reader…',
  'loading language traineddata': 'Loading English…',
  'loaded language traineddata': 'Loading English…',
  'initializing api': 'Getting ready…',
  'recognizing text': 'Reading the page…',
};

// A tiny known sample: if the reader can't read this, the English data didn't load right.
function selfTestCanvas() {
  const c = makeCanvas(900, 140); const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.fillStyle = '#000'; x.font = '56px Georgia, "Times New Roman", serif'; x.textBaseline = 'middle';
  x.fillText('flour sugar butter 350', 30, 72);
  return c;
}

async function createReader(bust) {
  await loadScript(new URL('vendor/tesseract/tesseract.min.js', document.baseURI).href);
  const base = new URL('vendor/tesseract/', document.baseURI).href;
  const w = await window.Tesseract.createWorker('eng', 1, { // 'eng' = English, LSTM engine
    workerPath: base + 'worker.min.js',
    corePath: base + 'core',
    langPath: base + 'lang' + (bust ? `?r=${Date.now()}` : ''),
    gzip: true,
    // Always load the English data from the app's own (offline-cached) copy,
    // never from Tesseract's private cache, which could hold a broken download.
    cacheMethod: 'none',
    workerBlobURL: false,
    logger: (m) => progressCb?.(STATUS[m.status] || 'Working…', m.progress || 0, m.status),
  });
  await w.setParameters({ preserve_interword_spaces: '1', user_defined_dpi: '300', tessedit_pageseg_mode: globalThis.__psm || PSM });
  // createWorker only resolves once English is loaded; prove it can actually read.
  const { data } = await w.recognize(selfTestCanvas());
  if (!/flour|sugar|butter/i.test(data.text || '')) { await w.terminate(); throw new Error('selftest'); }
  return w;
}

async function getWorker() {
  if (!workerP) {
    workerP = createReader(false)
      .catch((e) => (e.message === 'selftest' ? createReader(true) : Promise.reject(e)))
      .catch((e) => {
        workerP = null;
        throw new Error(e.message === 'selftest' ? "The text reader didn't load properly. Close the app fully, reopen it while online, and try again." : e.message);
      });
  }
  return workerP;
}

// ---------- quality: is this text, or junk? ----------
const COMMON = new Set(`a about add added adding after all also and any are as at bake baked baking bay be beat beaten before black boil bowl bread brown butter by can chicken chopped cinnamon clean cloves cook cooked cool cover cream crust cup cups cut dice diced dish dough dried drain each egg eggs extra feel fine finely flour for fork fresh from garlic golden grated greased green ground half heat heavy high honey hot hour hours in into is it juice large leaf leaves lemon let lid light low medium melted milk minced minutes mix mixture more of oil olive on onion onions or out oven over pan paper pepper pinch place plus pot pour powder preheat put remove rice ripe salt sauce season serve serves serving set simmer skillet slice sliced small soda soft some stir stock sugar taste tbsp teaspoon teaspoons tablespoon tablespoons tender the then to together top tsp turn until up vanilla very warm water when while white whisk with yield yields you your cheese tomato tomatoes beans flour parsley thyme rosemary basil vinegar mustard wine chocolate cocoa yeast salted unsalted room temperature degrees inch inches oz ounces pound pounds lb lbs grams ml quart pint can cans package stick sticks clove`.split(/\s+/));
const FRACTION = /^(\d+([\/.,:]\d+)?|[½¼¾⅓⅔⅛⅜⅝⅞]|\d+[½¼¾⅓⅔⅛]|\d+-\d+|\d+°[fc]?|\d+(st|nd|rd|th|g|ml|oz|lb|in|f|c|x)?)$/i;
function plausibleWord(raw) {
  const t = raw.replace(/^[("'“‘[]+|[)"'”’\].,;:!?*]+$/g, '');
  if (!t) return false;
  if (FRACTION.test(t)) return true;
  if (!/^[A-Za-z][A-Za-z'’-]*$/.test(t)) return false;
  if (t.length === 1) return /^[aAI]$/.test(t);
  if (!/[aeiouyAEIOUY]/.test(t)) return false;
  if (/[^aeiouy\W]{5,}/i.test(t)) return false;
  if (/[a-z][A-Z]/.test(t)) return false; // "tHe", "SeE"
  return true;
}
export function judgeText(text, confidence = 0) {
  const tokens = String(text || '').split(/\s+/).filter(Boolean);
  let goodChars = 0, allChars = 0, common = 0;
  for (const tok of tokens) {
    const n = tok.length; allChars += n;
    if (plausibleWord(tok)) goodChars += n;
    if (COMMON.has(tok.toLowerCase().replace(/[^a-z]/g, ''))) common++;
  }
  const words = tokens.length;
  const wordy = allChars ? goodChars / allChars : 0;
  const commonRate = words ? common / words : 0;
  let level = 'good';
  const reasons = [];
  if (words < 5) { level = 'poor'; reasons.push('almost no text found'); }
  else {
    if (confidence < 45) reasons.push('the reader was unsure of most words');
    if (wordy < 0.6) reasons.push('much of it isn’t real words');
    if (words >= 12 && commonRate < 0.07) reasons.push('few recipe words');
    if (reasons.length) level = 'poor';
    else if (confidence < 68 || wordy < 0.8) level = 'fair';
  }
  const score = Math.round(confidence * 0.5 + wordy * 35 + Math.min(1, commonRate * 4) * 15);
  return { level, score, confidence: Math.round(confidence), wordy: Math.round(wordy * 100), common: Math.round(commonRate * 100), words, reasons };
}

// Is this line real text, or specks from a page edge / shadow?
function cleanLine(text, conf) {
  const j = judgeText(text, conf);
  const hasWord = /[A-Za-z]{3,}/.test(text) || /\d+\s*[\/½¼¾⅓⅔]|\d{3}/.test(text);
  if ((conf < 40 && j.wordy < 60) || j.wordy < 25 || /^[\W_]+$/.test(text.trim()) || (!hasWord && conf < 70)) return null;
  let t = text.replace(/^\s*(?:[©®~=\-—–_|'’‘"“”.,:;•*]+\s+)+(?=\S)/, '').replace(/(\s+[©®~=|_]+)+\s*$/, '').trim();
  return t || null;
}

// Rebuild the page from word positions: split side-by-side columns (ingredients
// | method), keep paragraph breaks, drop junk, and spot the title (biggest type).
function layoutText(data) {
  const segs = []; const heights = [];
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) {
    // specks read as symbols would stretch a line into the gap between columns
    const words = (l.words || []).filter((w) => w.text && w.text.trim() && (!/^[\W_]+$/.test(w.text.trim()) || /^[&+]$/.test(w.text.trim())) && !(w.confidence < 35 && !plausibleWord(w.text)));
    if (!words.length) continue;
    const hs = words.map((w) => w.bbox.y1 - w.bbox.y0).sort((x, y) => x - y);
    const lh = hs[hs.length >> 1] || 1;
    // a word box far wider than its letters has swallowed specks; trim it from the left
    for (let i = 0; i < words.length; i++) {
      const w = words[i], est = w.text.trim().length * lh * 0.62;
      if (w.bbox.x1 - w.bbox.x0 > est * 2 + lh) words[i] = { ...w, bbox: { ...w.bbox, x0: w.bbox.x1 - est * 1.2 } };
    }
    let cur = [words[0]];
    const flush = () => {
      const x0 = Math.min(...cur.map((w) => w.bbox.x0)), x1 = Math.max(...cur.map((w) => w.bbox.x1));
      const y0 = Math.min(...cur.map((w) => w.bbox.y0)), y1 = Math.max(...cur.map((w) => w.bbox.y1));
      const conf = cur.reduce((a, w) => a + (w.confidence || 0), 0) / cur.length;
      segs.push({ x0, x1, y0, y1, h: lh, conf, words: cur, text: cur.map((w) => w.text).join(' ') });
      heights.push(lh);
    };
    for (let i = 1; i < words.length; i++) {
      if (words[i].bbox.x0 - words[i - 1].bbox.x1 > lh * 1.8) { flush(); cur = []; }
      cur.push(words[i]);
    }
    flush();
  }
  if (!segs.length) return { text: data.text || '', dropped: 0, title: null };
  heights.sort((x, y) => x - y);
  const H = heights[heights.length >> 1];
  let dropped = 0;
  const good = segs.filter((sg) => { const t = cleanLine(sg.text, sg.conf); if (!t) { dropped++; return false; } sg.text = t; return true; });
  // column boundaries: many segments starting at about the same x, to the right of other text on their row
  const starts = good.filter((sg) => good.some((o) => o !== sg && o.x1 < sg.x0 && Math.abs((o.y0 + o.y1) / 2 - (sg.y0 + sg.y1) / 2) < H)).map((sg) => sg.x0).sort((x, y) => x - y);
  const bounds = [];
  for (let i = 0; i < starts.length;) {
    let j = i; while (j + 1 < starts.length && starts[j + 1] - starts[i] < H * 3) j++;
    if (j - i + 1 >= 3) bounds.push(starts[i] - H * 0.5);
    i = j + 1;
  }
  // a row whose two columns sit close together: split it at the column edge if there's a gap there
  for (let i = 0; i < good.length; i++) {
    const sg = good[i];
    for (const b of bounds) {
      { const f = (b - sg.x0) / Math.max(1, sg.x1 - sg.x0); if (!(f > 0.25 && f < 0.75)) continue; }
      const ws = sg.words; let k = -1;
      for (let j = 1; j < ws.length; j++) if (ws[j - 1].bbox.x1 < b + H && ws[j].bbox.x0 >= b - H * 0.6 && ws[j].bbox.x0 - ws[j - 1].bbox.x1 > H * 0.5) { k = j; break; }
      if (k < 0) continue;
      const mk = (list) => ({ ...sg, words: list, x0: Math.min(...list.map((w) => w.bbox.x0)), x1: Math.max(...list.map((w) => w.bbox.x1)), text: cleanLine(list.map((w) => w.text).join(' '), sg.conf) || '' });
      const L = mk(ws.slice(0, k)), R = mk(ws.slice(k));
      good.splice(i, 1, ...[L, R].filter((x) => x.text));
      break;
    }
  }
  // a line belongs to the column most of it sits in (edges can be stretched by specks)
  const colOf = (sg) => bounds.filter((b) => (sg.x0 + sg.x1) / 2 >= b).length;
  if (globalThis.__ocrDebug) globalThis.__lastLayout = { H, bounds, segs: good.map((g) => ({ x0: g.x0, x1: g.x1, y0: g.y0, h: g.h, t: g.text, ws: g.words.map((w) => [w.text, w.bbox.x0, w.bbox.x1]) })) };
  const spans = (sg) => bounds.some((b) => { const f = (b - sg.x0) / Math.max(1, sg.x1 - sg.x0); return f > 0.25 && f < 0.75; });
  const yc = (sg) => (sg.y0 + sg.y1) / 2;
  good.sort((a, b) => (Math.abs(yc(a) - yc(b)) < H * 0.5 ? a.x0 - b.x0 : yc(a) - yc(b)));
  const out = []; const geo = [];
  const push = (t, g) => { out.push(t); geo.push(g); };
  const emit = (list) => {
    let prev = null;
    for (const sg of list) {
      if (prev && Math.abs(yc(sg) - yc(prev)) < H * 0.5 && out.length) {
        out[out.length - 1] += ' ' + sg.text;
        const g = geo[geo.length - 1]; if (g) { g.x1 = Math.max(g.x1, sg.x1); g.y0 = Math.min(g.y0, sg.y0); g.y1 = Math.max(g.y1, sg.y1); g.text = out[out.length - 1]; g.parts.push({ text: sg.text, x0: sg.x0, x1: sg.x1 }); g.words.push(...sg.words.map((w) => ({ text: w.text, x0: w.bbox.x0, x1: w.bbox.x1, y0: w.bbox.y0, y1: w.bbox.y1, conf: w.confidence }))); }
        prev = sg; continue;
      }
      if (prev && sg.y0 - prev.y1 > Math.max(prev.h, sg.h) * 1.15) push('', null);
      push(sg.text, { text: sg.text, x0: sg.x0, y0: sg.y0, x1: sg.x1, y1: sg.y1, h: sg.h, conf: sg.conf, parts: [{ text: sg.text, x0: sg.x0, x1: sg.x1 }], words: sg.words.map((w) => ({ text: w.text, x0: w.bbox.x0, x1: w.bbox.x1, y0: w.bbox.y0, y1: w.bbox.y1, conf: w.confidence })) }); prev = sg;
    }
  };
  if (!bounds.length) emit(good);
  else {
    let band = [];
    const flushBand = () => {
      const cols = bounds.length + 1;
      for (let c = 0; c < cols; c++) { const col = band.filter((sg) => colOf(sg) === c); if (col.length) { if (out.length && out[out.length - 1] !== '') push('', null); emit(col); } }
      band = [];
    };
    let run = [];
    const flushRun = () => { if (run.length) { if (out.length && out[out.length - 1] !== '') push('', null); emit(run); run = []; } };
    for (const sg of good) {
      if (spans(sg)) { flushBand(); run.push(sg); }
      else { flushRun(); band.push(sg); }
    }
    flushRun(); flushBand();
  }
  // title: the biggest type near the top that reads as words
  const top = good.filter((sg) => sg.y0 <= good[0].y0 + (good[good.length - 1].y1 - good[0].y0) * 0.35 && /[A-Za-z]{3,}/.test(sg.text) && sg.text.length > 3);
  const big = top.sort((a, b) => b.h - a.h)[0];
  const title = big && big.h > H * 1.35 ? big.text : null;
  // the lines, with where they sit and how big their type is (for the recipe parser)
  const lines = []; let gap = false;
  for (const g of geo) { if (!g) { gap = true; continue; } lines.push({ ...g, gapBefore: gap, title: g.text === title }); gap = false; }
  return { text: out.join('\n').replace(/\n{3,}/g, '\n\n').trim(), dropped, title, columns: bounds.length + 1, lines, H };
}

// Which lines start at a bullet dot (found and erased before reading).
function tagBullets(lines, bullets, H) {
  if (!bullets?.length) return;
  for (const b of bullets) {
    let best = null, bd = 1e9;
    for (const l of lines) {
      const lh = Math.max(l.h, H * 0.8);
      if (b.y < l.y0 - lh * 0.6 || b.y > l.y1 + lh * 0.2) continue;
      let dx = l.x0 - b.x;
      if (dx < 0) { // specks read to the left of the bullet: measure from the first word after it
        const wd = (l.words || []).find((wd) => wd.x0 > b.x); if (!wd) continue; dx = wd.x0 - b.x;
      }
      if (dx < 0 || dx > lh * 4) continue;
      const d = Math.abs(b.y - (l.y0 + l.y1) / 2) + dx * 0.1;
      if (d < bd) { bd = d; best = l; }
    }
    if (best) {
      best.bullet = true; best.bulletX = b.x + b.r;
      if (best.x0 < b.x && best.words?.length) { // drop what was read left of the bullet
        const keep = best.words.filter((wd) => wd.x0 > b.x);
        if (keep.length) { best.words = keep; best.text = keep.map((wd) => wd.text).join(' '); best.x0 = keep[0].x0; }
      }
    }
  }
}

// ---------- the title and labels, read again ----------
// The top of a sheet is where paper curls most, so the title can sit at a slant of
// its own and come out in pieces. Read the lines above "Ingredients" again, each
// straightened on its own; keep a re-read only where the reader is surer of it.
const HEADING = /^\W*(ingredients?|instructions?|directions?|method|notes?)\b/i;
async function rereadTop(canvas, lines, H) {
  const stop = lines.findIndex((l) => HEADING.test(l.text) && l.text.length < 25);
  const top = lines.slice(0, stop > 0 ? stop : Math.min(lines.length, 8));
  if (!top.length) return;
  // pieces of one slanted line: overlapping rows, similar type size
  const groups = [];
  for (const l of top) {
    const g = groups.find((gr) => gr.some((o) => Math.min(o.y1, l.y1) - Math.max(o.y0, l.y0) > Math.min(o.h, l.h) * 0.35 && Math.abs(o.h - l.h) < Math.max(o.h, l.h) * 0.45));
    if (g) g.push(l); else groups.push([l]);
  }
  const todo = groups.filter((g) => g.length > 1 || g[0].conf < 88);
  if (!todo.length) return;
  const w = await getWorker();
  await w.setParameters({ tessedit_pageseg_mode: '7' });
  try {
    for (const g of todo) {
      const x0 = Math.min(...g.map((l) => l.x0)), x1 = Math.max(...g.map((l) => l.x1)), y0 = Math.min(...g.map((l) => l.y0)), y1 = Math.max(...g.map((l) => l.y1));
      const lh = Math.max(...g.map((l) => l.h)), pad = lh * 0.6;
      const cw = Math.round(x1 - x0 + pad * 2), ch = Math.round(y1 - y0 + pad * 2);
      if (cw < 10 || ch < 10 || cw * ch > 6e6) continue;
      const crop = makeCanvas(cw, ch); const cx = crop.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cw, ch);
      cx.drawImage(canvas, x0 - pad, y0 - pad, cw, ch, 0, 0, cw, ch);
      const gs = grayData(crop); const { angle } = textAngle(gs, 8);
      const rot = makeCanvas(cw, ch); const rx = rot.getContext('2d'); rx.fillStyle = '#fff'; rx.fillRect(0, 0, cw, ch);
      rx.translate(cw / 2, ch / 2); rx.rotate((-angle * Math.PI) / 180); rx.drawImage(crop, -cw / 2, -ch / 2);
      const { data } = await w.recognize(rot);
      const text = (data.text || '').replace(/\s+/g, ' ').trim();
      const old = g.reduce((a, l) => a + l.conf * l.text.length, 0) / Math.max(1, g.reduce((a, l) => a + l.text.length, 0));
      if (!text || data.confidence < Math.max(old + 3, 60) || judgeText(text, data.confidence).wordy < 70) continue;
      const first = g[0];
      Object.assign(first, { text, x0, x1, y0, y1, h: lh, conf: data.confidence, parts: [{ text, x0, x1 }], words: (data.words || []).map((wd) => ({ text: wd.text, conf: wd.confidence, x0: x0 + wd.bbox.x0 - pad, x1: x0 + wd.bbox.x1 - pad, y0, y1 })), reread: true });
      for (const l of g.slice(1)) l.dropped = true;
    }
  } finally { await w.setParameters({ tessedit_pageseg_mode: PSM }); }
  for (let i = lines.length - 1; i >= 0; i--) if (lines[i].dropped) lines.splice(i, 1);
}

// ---------- fractions ----------
// The reader turns ¼ ½ ⅓ into letters ("Ya", "V2", "%") or skips them. The glyphs
// themselves come out crisp, so: find each one in the amount at the start of an
// ingredient line, redraw it as plain "1/4" and read just that, digits only.
const UNIT_WORD = /^(cups?|c\.|teaspoons?|tablespoons?|tbsps?\.?|tbs\.?|tsps?\.?|pounds?|lbs?\.?|ounces?|oz\.?|grams?|kg|ml|liters?|litres?|quarts?|pints?|cans?|cloves?|heads?|sticks?|inch(es)?|stalks?|slices?|heaping|packed|scant|level)\b/i;
const NUMLIKE = /^[\d½¼¾⅓⅔⅛⅜⅝⅞\/.,\-–]+$/;
const SUS_RE = /^(?:[YVv¥%][a-z0-9%]?|LY|[“"'x×Il|]|\d[%¥]|[%¥]\d?|[^\sA-Za-z\d]{1,2}\d?|[A-Z]{2}|[A-Z][a-z])$/;
const REAL_SHORT = new Set(['A', 'As', 'An', 'Of', 'Or', 'To', 'In', 'On', 'At', 'By', 'Up', 'Do', 'No', 'So', 'It', 'Is', 'If', 'Be', 'We', 'My', 'OR', 'AND']);
const SUS = { test: (t) => !REAL_SHORT.has(t) && SUS_RE.test(t) };
const VULGAR = { '1/2': '½', '1/4': '¼', '3/4': '¾', '1/3': '⅓', '2/3': '⅔', '1/8': '⅛', '3/8': '⅜', '5/8': '⅝', '7/8': '⅞' };

function zoneBlobs(g, W, Hh, x0, y0, x1, y1) {
  x0 = Math.max(0, Math.round(x0)); y0 = Math.max(0, Math.round(y0)); x1 = Math.min(W - 1, Math.round(x1)); y1 = Math.min(Hh - 1, Math.round(y1));
  const w = x1 - x0 + 1, h = y1 - y0 + 1; if (w < 3 || h < 3) return [];
  const lab = new Int32Array(w * h); const q = new Int32Array(w * h); const out = []; let id = 0;
  const ink = (x, y) => g[(y0 + y) * W + x0 + x] < 150;
  for (let s = 0; s < w * h; s++) {
    const sx = s % w, sy = (s / w) | 0; if (lab[s] || !ink(sx, sy)) continue;
    id++; let qh = 0, qt = 0; q[qt++] = s; lab[s] = id; let a = w, b = 0, c = h, d = 0, n = 0, sxx = 0, sxy = 0, mx = 0, my = 0;
    while (qh < qt) {
      const p = q[qh++]; const x = p % w, y = (p / w) | 0; n++; mx += x; my += y; sxy += x * y; sxx += x * x;
      if (x < a) a = x; if (x > b) b = x; if (y < c) c = y; if (y > d) d = y;
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) { if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue; const np = ny * w + nx; if (!lab[np] && ink(nx, ny)) { lab[np] = id; q[qt++] = np; } }
    }
    mx /= n; my /= n;
    // slope sign: a "/" goes up to the right (x up as y down)
    const cov = sxy / n - mx * my;
    out.push({ x0: x0 + a, x1: x0 + b, y0: y0 + c, y1: y0 + d, w: b - a + 1, h: d - c + 1, n, cx: x0 + mx, cy: y0 + my, cov });
  }
  return out;
}

async function repairAmounts(canvas, lines, H) {
  const work = [];
  const typicalX = (() => { const xs = lines.filter((l) => l.bullet).map((l) => l.x0).sort((a, b) => a - b); return xs[xs.length >> 1]; })();
  for (const l of lines) {
    const ws = l.words || []; if (!ws.length) continue;
    let k = 0; while (k < ws.length && (NUMLIKE.test(ws[k].text) || SUS.test(ws[k].text))) k++;
    const rest = ws[k]; if (!rest) continue;
    const zone = ws.slice(0, k);
    const lh = Math.max(rest.y1 - rest.y0, H * 0.8);
    const unitNext = UNIT_WORD.test(rest.text);
    if (!l.bullet && !unitNext) continue;
    const suspicious = zone.some((w) => SUS.test(w.text) && !/^\d+$/.test(w.text));
    const singular = zone.length && /^\d+$/.test(zone[zone.length - 1].text) && +zone[zone.length - 1].text > 1 && /^(cup|teaspoon|tablespoon|pound|ounce)$/i.test(rest.text);
    // nothing read before the unit, but there's room (and ink) where an amount would be
    const gap = !zone.length && unitNext && (l.bulletX ? rest.x0 - l.bulletX > lh * 1.1 : typicalX && rest.x0 - typicalX > lh * 0.6);
    if (!suspicious && !singular && !gap) continue;
    const left = l.bulletX ? l.bulletX + 2 : (zone[0]?.x0 ?? (typicalX ? Math.min(typicalX, rest.x0 - lh * 2) : rest.x0 - lh * 2.2)) - lh * 0.2;
    work.push({ l, k, rest, lh, suspicious: suspicious || gap, box: [left, rest.y0 - (rest.y1 - rest.y0) * 0.3, rest.x0 - lh * 0.1, rest.y1 + (rest.y1 - rest.y0) * 0.25], band: [rest.y0, rest.y1] });
  }
  if (!work.length) return 0;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const W = canvas.width, Hh = canvas.height;
  const d = ctx.getImageData(0, 0, W, Hh).data; const g = new Uint8Array(W * Hh); for (let i = 0, j = 0; j < g.length; i += 4, j++) g[j] = d[i + 1];
  // build one sheet: each amount on its own row, every digit drawn large and well apart
  const ROW = 110, TH = 64, GAP = 70; const sheet = makeCanvas(1600, ROW * work.length + 40); const sx = sheet.getContext('2d');
  sx.fillStyle = '#fff'; sx.fillRect(0, 0, sheet.width, sheet.height);
  const draw = (b, x, y, hTarget) => { const k = Math.min(hTarget / b.h, 6); sx.drawImage(canvas, b.x0 - 1, b.y0 - 1, b.w + 2, b.h + 2, x, y + (hTarget - b.h * k) / 2, (b.w + 2) * k, (b.h + 2) * k); return x + (b.w + 2) * k; };
  const bboxOf = (list) => { const r = list.reduce((a, b) => ({ x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) }), { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9 }); return { ...r, w: r.x1 - r.x0 + 1, h: r.y1 - r.y0 + 1 }; };
  const kept = [];
  work.forEach((it, row) => {
    const [x0, y0, x1, y1] = it.box;
    const bl = zoneBlobs(g, W, Hh, x0, y0, x1, y1).filter((b) => b.n >= 6 && b.h >= it.lh * 0.15 && b.cy > it.band[0] - 2 && b.cy < it.band[1] + 2).sort((a, b) => a.x0 - b.x0);
    if (!bl.length) return;
    const clusters = []; let cur = [bl[0]]; let right = bl[0].x1;
    for (const b of bl.slice(1)) { if (b.x0 - right > it.lh * 0.22) { clusters.push(cur); cur = []; } cur.push(b); right = Math.max(right, b.x1); }
    clusters.push(cur);
    let x = 30; const top = 20 + row * ROW; const shape = [];
    for (const c of clusters) {
      const bb = bboxOf(c); const ch = bb.h;
      // a slash: tall, thin, leaning up to the right; small digits above-left and below-right of it
      const slash = c.find((b) => b.h >= ch * 0.55 && b.w < b.h * 0.95 && b.cov < 0);
      const num = slash && c.filter((b) => b !== slash && b.cy < slash.cy && b.cx < slash.cx + it.lh * 0.1);
      const den = slash && c.filter((b) => b !== slash && b.cy > slash.cy && b.cx > slash.cx - it.lh * 0.1);
      if (slash && num.length && den.length) {
        x = draw(bboxOf(num), x, top, TH) + GAP; x = draw(bboxOf(den), x, top, TH) + GAP; shape.push('f');
      } else if (ch > it.lh * 0.45 && ((it.suspicious && bb.w > ch * 0.78 && c.length <= 2) || (bb.w > ch * 0.85 && (c.length === 1 || (c.length === 2 && c[1].y0 > c[0].y0 + ch * 0.25))))) {
        // pieces of a small fraction run together: top-left is the top number, bottom-right the bottom one
        const tl = { x0: bb.x0, y0: bb.y0, w: Math.round(bb.w * 0.42), h: Math.round(ch * 0.52) };
        const br = { x0: bb.x0 + Math.round(bb.w * 0.56), y0: bb.y0 + Math.round(ch * 0.46), w: Math.round(bb.w * 0.44), h: Math.round(ch * 0.54) };
        x = draw(tl, x, top, TH) + GAP; x = draw(br, x, top, TH) + GAP; shape.push('f');
      } else if (ch > it.lh * 0.45) { x = draw(bb, x, top, TH) + GAP; shape.push('n'); }
    }
    if (shape.length) kept.push({ ...it, row, shape, fracs: shape.filter((t) => t === 'f').length });
  });
  globalThis.__fracSheet = null; if (globalThis.__ocrDebug) globalThis.__fracSheet = { img: sheet.toDataURL('image/png'), rows: kept.map((k) => [k.row, k.l.text.slice(0, 30), k.shape.join('')]), all: work.map((k) => k.l.text.slice(0, 30)) };
  if (!kept.length) return 0;
  const w = await getWorker();
  let data;
  try {
    await w.setParameters({ tessedit_char_whitelist: '0123456789/' });
    ({ data } = await w.recognize(sheet, {}, { text: true, blocks: true }));
  } finally { await w.setParameters({ tessedit_char_whitelist: '' }); }
  const rows = new Map();
  for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const ln of p.lines || []) {
    const r = Math.floor((((ln.bbox.y0 + ln.bbox.y1) / 2) - 20 + ROW * 0.3) / ROW);
    rows.set(r, ((rows.get(r) || '') + ' ' + ln.text).trim());
  }
  if (globalThis.__fracSheet) globalThis.__fracSheet.read = [...rows.entries()];
  let fixed = 0;
  for (const it of kept) {
    let toks = (rows.get(it.row) || '').replace(/\//g, ' ').split(/\s+/).filter(Boolean);
    // one token per whole number, two (top, bottom) per fraction; the reader may run them together
    const want = it.shape.reduce((n, t) => n + (t === 'f' ? 2 : 1), 0);
    if (toks.length !== want) {
      const all = toks.join(''); const nN = it.shape.filter((t) => t === 'n').length;
      if (!/^\d+$/.test(all) || nN > 1) continue;
      if (all.length === want - 1 && it.fracs === 1) { // the reader missed a fraction's top "1" (by far the most common)
        const fi = it.shape.indexOf('f'); const pos = fi === 0 ? 0 : all.length - 1; const t = all.slice(0, pos) + '1' + all.slice(pos);
        toks = t.split('');
        if (it.shape.join('') === 'nf') toks = [all.slice(0, all.length - 1), '1', all[all.length - 1]];
        else if (it.shape.join('') !== 'f') continue;
      } else if (all.length < want) continue;
      if (toks.length !== want) {
        const nLen = all.length - it.fracs * 2; if (nN === 0 && nLen !== 0) continue;
        toks = []; let i = 0;
        for (const t of it.shape) { if (t === 'f') { toks.push(all[i], all[i + 1]); i += 2; } else { toks.push(all.slice(i, i + nLen)); i += nLen; } }
      }
    }
    const amt = []; let i = 0, ok = true;
    for (const t of it.shape) {
      if (t === 'n') { if (!/^\d{1,3}$/.test(toks[i])) ok = false; amt.push(toks[i++]); }
      else { const f = VULGAR[`${toks[i]}/${toks[i + 1]}`]; i += 2; if (!f) ok = false; amt.push(f); }
    }
    if (!ok) continue;
    const amount = amt.join(' ').replace(/(\d) ([½¼¾⅓⅔⅛⅜⅝⅞])/g, '$1 $2');
    const before = it.l.words.slice(0, it.k).map((w) => w.text).join(' ');
    if (before === amount) continue;
    it.l.text = [amount, ...it.l.words.slice(it.k).map((w) => w.text)].join(' ');
    it.l.amountFixed = { from: before, to: amount };
    fixed++;
  }
  return fixed;
}

// Read one prepared canvas. onProgress(label, fraction)
export async function recognize(canvas, onProgress, marks) {
  progressCb = onProgress;
  try {
    const w = await getWorker();
    const { data } = await w.recognize(canvas, {}, { text: true, blocks: true });
    const { text, dropped, title, columns, lines, H } = layoutText(data);
    if (lines) tagBullets(lines, marks?.bullets, H);
    if (lines?.length) { try { await repairAmounts(canvas, lines, H); } catch (e) { console.warn('fraction repair', e); } }
    if (lines?.length) { try { await rereadTop(canvas, lines, H); } catch (e) { console.warn('title re-read', e); } }
    return { text, title, columns, lines: lines || [], rawText: data.text || '', confidence: data.confidence ?? 0, dropped, quality: judgeText(text, data.confidence ?? 0) };
  } finally { progressCb = null; }
}

const rank = { good: 2, fair: 1, poor: 0 };
const better = (a, b) => (rank[a.quality.level] - rank[b.quality.level]) || (a.quality.score - b.quality.score);

// Read a prepared page; if it reads badly, try it the other way up (and then
// sideways) and keep whichever reads best.
export async function readPrepared(canvasSrc, opts, onProgress, prepared) {
  const say = (label, p) => onProgress?.(label, p);
  let first = prepared || await prepareScan(canvasSrc, opts);
  let best = { ...(await recognize(first.canvas, (l, p) => say(l, p * 0.7), first.marks)), prepared: first, turnTried: [opts.turn || 0] };
  if (best.quality.level === 'good') return best;
  const tries = [180, 90, 270];
  for (const extra of tries) {
    if (best.quality.level === 'good') break;
    if (extra !== 180 && best.quality.level === 'fair') break; // fair: only worth the upside-down check
    say(extra === 180 ? 'Trying it the other way up…' : 'Trying it sideways…', 0.75);
    const prep = await prepareScan(canvasSrc, { ...opts, turn: ((opts.turn || 0) + extra) % 360, auto: extra === 180 });
    const r = { ...(await recognize(prep.canvas, () => {}, prep.marks)), prepared: prep };
    if (better(r, best) > 0) best = r;
  }
  return best;
}

// One call for tests and quick paths: photo file → best reading.
export async function readPhoto(file, { onProgress, crisp = false } = {}) {
  const src = await loadPhoto(file);
  const quad = findPage(src);
  const r = await readPrepared(src, { quad, crisp }, onProgress);
  return { text: r.text, title: r.title, confidence: r.confidence, quality: r.quality, canvas: r.prepared.canvas, info: { ...r.prepared.info, cropped: !!quad, dropped: r.dropped, columns: r.columns } };
}

export async function terminateOcr() {
  if (workerP) { const w = await workerP.catch(() => null); workerP = null; await w?.terminate(); }
}
