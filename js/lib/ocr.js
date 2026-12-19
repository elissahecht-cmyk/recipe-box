// On-device OCR with Tesseract.js. Every file it needs (engine, WebAssembly
// core, English language data) is served from this app's own folder — no CDN,
// no cloud service. After the first use it works offline.
import { makeCanvas } from './image.js';
import { loadPhoto, findPage, prepareScan } from './scan.js';

let workerP = null;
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
  await w.setParameters({ preserve_interword_spaces: '1', user_defined_dpi: '300' });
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
  const out = [];
  const emit = (list) => {
    let prev = null;
    for (const sg of list) {
      if (prev && Math.abs(yc(sg) - yc(prev)) < H * 0.5 && out.length) { out[out.length - 1] += ' ' + sg.text; prev = sg; continue; }
      if (prev && sg.y0 - prev.y1 > Math.max(prev.h, sg.h) * 1.15) out.push('');
      out.push(sg.text); prev = sg;
    }
  };
  if (!bounds.length) emit(good);
  else {
    let band = [];
    const flushBand = () => {
      const cols = bounds.length + 1;
      for (let c = 0; c < cols; c++) { const col = band.filter((sg) => colOf(sg) === c); if (col.length) { if (out.length && out[out.length - 1] !== '') out.push(''); emit(col); } }
      band = [];
    };
    let run = [];
    const flushRun = () => { if (run.length) { if (out.length && out[out.length - 1] !== '') out.push(''); emit(run); run = []; } };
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
  return { text: out.join('\n').replace(/\n{3,}/g, '\n\n').trim(), dropped, title, columns: bounds.length + 1 };
}

// Read one prepared canvas. onProgress(label, fraction)
export async function recognize(canvas, onProgress) {
  progressCb = onProgress;
  try {
    const w = await getWorker();
    const { data } = await w.recognize(canvas, {}, { text: true, blocks: true });
    const { text, dropped, title, columns } = layoutText(data);
    return { text, title, columns, rawText: data.text || '', confidence: data.confidence ?? 0, dropped, quality: judgeText(text, data.confidence ?? 0) };
  } finally { progressCb = null; }
}

const rank = { good: 2, fair: 1, poor: 0 };
const better = (a, b) => (rank[a.quality.level] - rank[b.quality.level]) || (a.quality.score - b.quality.score);

// Read a prepared page; if it reads badly, try it the other way up (and then
// sideways) and keep whichever reads best.
export async function readPrepared(canvasSrc, opts, onProgress, prepared) {
  const say = (label, p) => onProgress?.(label, p);
  let first = prepared || await prepareScan(canvasSrc, opts);
  let best = { ...(await recognize(first.canvas, (l, p) => say(l, p * 0.7))), prepared: first, turnTried: [opts.turn || 0] };
  if (best.quality.level === 'good') return best;
  const tries = [180, 90, 270];
  for (const extra of tries) {
    if (best.quality.level === 'good') break;
    if (extra !== 180 && best.quality.level === 'fair') break; // fair: only worth the upside-down check
    say(extra === 180 ? 'Trying it the other way up…' : 'Trying it sideways…', 0.75);
    const prep = await prepareScan(canvasSrc, { ...opts, turn: ((opts.turn || 0) + extra) % 360, auto: extra === 180 });
    const r = { ...(await recognize(prep.canvas, () => {})), prepared: prep };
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
