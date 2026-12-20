// Readers that let the import queue take photos, PDFs and pasted text, not just links.
// Photos and PDFs are read by Claude when a key is set up (More → Reading photos),
// otherwise on this device (the same scan pipeline as the camera).
import { state, saveImage, getImageBlob, discardImages, rawDB } from '../store.js';
import { registerReader, addItems, setProgress, onRelease, fileDraft, setConcurrency } from './queue.js';
import { claudeReady, readWithClaude, claudeDraft, checkSummary, explainError, readByLabel, markClaudeDown } from './claude.js';
import { loadPhoto, findPage, warpColor } from './scan.js';
import { readPrepared } from './ocr.js';
import { rotate90, canvasToBlob, drawScaled } from './image.js';
import { openPdf, pageText, renderPage } from './pdfimport.js';
import { draftFromPage, joinPages } from './recipeparse.js';

const isPdf = (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name || '');
const isImage = (f) => /^image\//.test(f.type) || /\.(jpe?g|png|heic|heif|webp|gif|bmp|tiff?)$/i.test(f.name || '');
export const acceptsFile = (f) => isPdf(f) || isImage(f);

// Read one photo the way the camera flow does: find the page, straighten, clean, read.
export async function scanPhoto(blob, onProgress) {
  let full = await loadPhoto(blob);
  const quad = findPage(full);
  const r = await readPrepared(full, { quad }, onProgress);
  const photos = [];
  let flat = quad ? warpColor(full, quad, 2000) : drawScaled(full, 2000);
  const quarter = ((Math.round((r.prepared.info.rot || 0) / 90) % 4) + 4) % 4;
  for (let k = 0; k < quarter; k++) { const t = rotate90(flat, 1); flat.width = 0; flat = t; }
  photos.push(await saveImage(await canvasToBlob(flat, 'image/jpeg', 0.85)));
  if (quad) { const o = drawScaled(full, 2000); photos.push(await saveImage(await canvasToBlob(o, 'image/jpeg', 0.82))); o.width = 0; }
  flat.width = 0; full.width = 0; r.prepared.canvas.width = 0;
  return { text: r.text, title: r.title, lines: r.lines, quality: r.quality, photos };
}

// The same page reader as the camera and the paste box: title, labels, Ingredients / Instructions / Notes.
function draft(input, opts) {
  const { draft: d, sort } = draftFromPage(input, opts);
  return { ...d, _sort: sort };
}

const say = (item, label) => setProgress(item.id, label);

// Claude's reading → what the queue does with it:
// ok → saved straight to your box; needs review → waits for you; incomplete → kept as a draft.
async function fromClaude(item, res, photos) {
  const d = claudeDraft(res, { photos, source: 'photo' });
  const check = checkSummary(res);
  const by = readByLabel(check);
  if (check.status === 'ok') return { ...(await fileDraft(item, d, by)), check };
  const first = check.flags.find((f) => f.level === (check.status === 'incomplete' ? 'incomplete' : 'review'));
  if (check.status === 'incomplete') {
    const next = check.missing?.[0];
    return { status: 'incomplete', draft: d, check, title: d.title || item.name, note: next ? `Page ${next} of ${check.of} is missing — add it` : first?.message || 'Part of the recipe is missing' };
  }
  const more = check.flags.filter((f) => f.level === 'review').length;
  return { status: 'review', draft: d, check, title: d.title || item.name, note: `${first?.message || 'Check it over'}${more > 1 ? ` (+${more - 1} more)` : ''}` };
}

// Turn the photo into a straight, cropped page for Claude, and keep copies for the recipe.
async function pageForClaude(blob) {
  const full = await loadPhoto(blob, 3000);
  const quad = findPage(full);
  const flat = quad ? warpColor(full, quad, 2576) : drawScaled(full, 2576);
  const photos = [];
  const keep = drawScaled(flat, 2000);
  photos.push(await saveImage(await canvasToBlob(keep, 'image/jpeg', 0.85)));
  keep.width = 0;
  if (quad) { const o = drawScaled(full, 2000); photos.push(await saveImage(await canvasToBlob(o, 'image/jpeg', 0.82))); o.width = 0; }
  full.width = 0;
  return { canvas: flat, photos };
}

// The free reader is heavy, so even when several items are being read, it reads one at a time.
let freeLock = Promise.resolve();
function oneAtATime(fn) { const run = freeLock.then(fn, fn); freeLock = run.catch(() => {}); return run; }

async function claudeOrFree(item, readClaude, readFree) {
  if (claudeReady() && navigator.onLine !== false) {
    try { return await readClaude(); } catch (e) {
      const why = explainError(e);
      if (!why.fallback || why.kind === 'busy') throw new Error(why.text); // "Try again" later rather than the weaker reader
      if (['key', 'credit'].includes(why.kind)) markClaudeDown(why.text);
      const r = await oneAtATime(readFree);
      return { ...r, note: [`Claude couldn’t read it (${why.text.replace(/\.$/, '')}), so it was read on this device`, r.note].filter(Boolean).join(' · ') };
    }
  }
  return oneAtATime(readFree);
}

registerReader('photo', (item) => claudeOrFree(item, async () => {
  const canvases = []; const photos = [];
  for (let i = 0; i < item.files.length; i++) {
    const blob = await getImageBlob(item.files[i]);
    if (!blob) return { status: 'failed', reason: 'error', note: 'The photo is no longer stored — add it again' };
    say(item, `Preparing ${item.files.length > 1 ? `photo ${i + 1}` : 'the photo'}…`);
    const pg = await pageForClaude(blob);
    canvases.push(pg.canvas); photos.push(...pg.photos);
  }
  try {
    const res = await readWithClaude(canvases, { onStatus: (label) => say(item, label) });
    return await fromClaude(item, res, photos);
  } catch (e) { await discardImages(photos); throw e; }
  finally { canvases.forEach((c) => { c.width = 0; }); }
}, () => readPhotoFree(item)));

async function readPhotoFree(item) {
  const pages = []; const photos = []; let worst = null; let title = null;
  for (let i = 0; i < item.files.length; i++) {
    const blob = await getImageBlob(item.files[i]);
    if (!blob) return { status: 'failed', reason: 'error', note: 'The photo is no longer stored — add it again' };
    const r = await scanPhoto(blob, (label) => say(item, `${item.files.length > 1 ? `Photo ${i + 1}: ` : ''}${label}`));
    pages.push(r); photos.push(...r.photos);
    if (!title && r.title) title = r.title;
    if (!worst || r.quality.score < worst.score) worst = r.quality;
  }
  const d = draft(joinPages(pages), { title, photos, quality: worst });
  const poor = worst.level === 'poor';
  return {
    status: 'review', draft: d, title: d.title || item.name, quality: worst.level,
    note: poor ? 'This photo didn’t read well — check it closely or type it in' : worst.level === 'fair' ? 'Some words may be off' : '',
  };
}

const pdfCache = new Map();
async function pdfDoc(fileId) {
  if (!pdfCache.has(fileId)) {
    pdfCache.set(fileId, (async () => { const b = await getImageBlob(fileId); if (!b) throw new Error('The PDF is no longer stored — add it again'); return openPdf(new File([b], 'recipe.pdf', { type: 'application/pdf' })); })());
  }
  return pdfCache.get(fileId);
}

registerReader('pdf', (item) => claudeOrFree(item, async () => {
  const doc = await pdfDoc(item.pdf);
  const canvases = []; const photos = []; let text = '';
  for (const n of item.pages) {
    say(item, `Preparing page ${n}…`);
    const c = await renderPage(doc, n, 2576);
    const small = drawScaled(c, 1800);
    photos.push(await saveImage(await canvasToBlob(small, 'image/jpeg', 0.82)));
    small.width = 0;
    canvases.push(c);
    const t = await pageText(doc, n); // a PDF with real text: send it too, so numbers come out exact
    if (t) text += (text ? '\n\n' : '') + `[page ${n}]\n` + t;
  }
  try {
    const res = await readWithClaude(canvases, { extra: text, onStatus: (label) => say(item, label) });
    return await fromClaude(item, res, photos);
  } catch (e) { await discardImages(photos); throw e; }
  finally { canvases.forEach((c) => { c.width = 0; }); }
}, () => readPdfFree(item)));

async function readPdfFree(item) {
  const doc = await pdfDoc(item.pdf);
  const photos = []; let text = ''; let worst = null;
  for (const n of item.pages) {
    say(item, `Reading page ${n}…`);
    const c = await renderPage(doc, n, 2200);
    const small = drawScaled(c, 1800);
    photos.push(await saveImage(await canvasToBlob(small, 'image/jpeg', 0.82)));
    small.width = 0;
    let t = await pageText(doc, n);
    if (!t) { const r = await readPrepared(c, {}); t = r.text; if (!worst || r.quality.score < worst.score) worst = r.quality; }
    c.width = 0;
    text += (text ? '\n\n' : '') + t;
  }
  const d = draft(text, { photos, quality: worst, source: 'photo' });
  if (!d.ingredients.length && !d.steps.length && d.title === 'Untitled recipe') return { status: 'failed', reason: 'norecipe', note: 'No text found on this page', draft: d };
  return { status: 'review', draft: d, title: d.title || item.name, note: worst?.level === 'poor' ? 'This page didn’t read well — check it closely' : '' };
}

registerReader('text', async (item) => {
  const d = draft(item.text, { source: 'manual' });
  return { status: 'review', draft: d, title: d.title || item.name };
});

// ---------- adding files ----------
// Photos become one recipe each, PDFs one recipe per page; "Join with next" combines them.
// The same photo added twice (or already imported) is skipped: files are compared by their SHA-256.
async function fileHash(f) {
  try { const h = await crypto.subtle.digest('SHA-256', await f.arrayBuffer()); return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join(''); } catch { return null; }
}
// already on the list, or already imported from this device
async function seenHashes() {
  const imported = (await rawDB.get('meta', 'importedHashes'))?.value || [];
  const listed = (state.importQueue || []).filter((it) => it.status !== 'failed').flatMap((it) => it.hashes || []);
  return new Set([...imported, ...listed]);
}

export async function queueFiles(files, place) {
  files = [...files].filter(acceptsFile).sort((a, b) => (a._path || a.name).localeCompare(b._path || b.name, undefined, { numeric: true }));
  const items = [];
  const seen = await seenHashes();
  let repeats = 0;
  for (const f of files) {
    const hash = await fileHash(f);
    if (hash && seen.has(hash)) { repeats++; continue; }
    if (hash) seen.add(hash);
    if (isPdf(f)) {
      const id = await saveImage(f);
      let pages = 1;
      const hashes = hash ? [hash] : [];
      try { pages = (await pdfDoc(id)).numPages; } catch { items.push({ kind: 'pdf', pdf: id, pages: [1], name: f.name, hashes }); continue; }
      for (let n = 1; n <= pages; n++) items.push({ kind: 'pdf', pdf: id, pages: [n], name: pages > 1 ? `${f.name} · page ${n}` : f.name, hashes: n === 1 ? hashes : [] });
    } else {
      items.push({ kind: 'photo', files: [await saveImage(f)], name: f.name || 'Photo', hashes: hash ? [hash] : [] });
    }
  }
  if (items.length) await addItems(items, place);
  queueFiles.repeats = repeats;
  return items.length;
}

export function queueText(text, place) {
  const first = text.trim().split('\n')[0].slice(0, 80);
  return addItems([{ kind: 'text', text, name: first || 'Pasted recipe' }], place);
}

// A dropped folder: walk it (and folders inside it) for photos and PDFs.
export async function filesFromDrop(dataTransfer) {
  const entries = [...(dataTransfer.items || [])].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  if (!entries.length) return [...(dataTransfer.files || [])];
  const out = [];
  const walk = async (entry, path) => {
    if (entry.isFile) {
      const f = await new Promise((res, rej) => entry.file(res, rej));
      f._path = path + f.name; out.push(f);
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const e of batch) if (!e.name.startsWith('.')) await walk(e, path + entry.name + '/');
      }
    }
  };
  for (const e of entries) await walk(e, '');
  return out;
}

// Files a queue item owns, so they can be let go once it's done with.
export function itemFiles(item) {
  return [...(item.files || []), ...(item.pdf ? [item.pdf] : [])];
}
export async function releaseFiles(item) {
  const others = (state.importQueue || []).filter((x) => x.id !== item.id).flatMap(itemFiles);
  const mine = itemFiles(item).filter((f) => !others.includes(f));
  mine.forEach((f) => pdfCache.delete(f));
  if (mine.length) await discardImages(mine);
}

onRelease(releaseFiles);

// Claude does the reading, so several photos can be read at once; the free reader works one at a time.
setConcurrency(() => (claudeReady() && navigator.onLine !== false ? 3 : 1));
