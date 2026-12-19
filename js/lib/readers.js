// Readers that let the import queue take photos, PDFs and pasted text, not just links.
// Everything is read on this device (the same scan pipeline as the camera).
import { state, saveImage, getImageBlob, discardImages } from '../store.js';
import { registerReader, addItems, setProgress, onRelease } from './queue.js';
import { loadPhoto, findPage, warpColor } from './scan.js';
import { readPrepared } from './ocr.js';
import { rotate90, canvasToBlob, drawScaled } from './image.js';
import { openPdf, pageText, renderPage } from './pdfimport.js';
import { classifyText, linesToRecipe } from './textparse.js';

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
  return { text: r.text, title: r.title, quality: r.quality, photos };
}

function draftFromText(text, { title, photos = [], source = 'photo', quality = null } = {}) {
  const { lines, meta } = classifyText(text, { title });
  const recipe = linesToRecipe(lines, { ...meta });
  return { ...recipe, title: recipe.title || title || '', source, source_url: '', original_photos: photos, hero_image: null, tags: [], _scan: quality ? { quality: quality.level } : undefined };
}

const say = (item, label) => setProgress(item.id, label);

registerReader('photo', async (item) => {
  const texts = []; const photos = []; let worst = null; let title = null;
  for (let i = 0; i < item.files.length; i++) {
    const blob = await getImageBlob(item.files[i]);
    if (!blob) return { status: 'failed', reason: 'error', note: 'The photo is no longer stored — add it again' };
    const r = await scanPhoto(blob, (label) => say(item, `${item.files.length > 1 ? `Photo ${i + 1}: ` : ''}${label}`));
    texts.push(r.text); photos.push(...r.photos);
    if (!title && r.title) title = r.title;
    if (!worst || r.quality.score < worst.score) worst = r.quality;
  }
  const draft = draftFromText(texts.join('\n\n'), { title, photos, quality: worst });
  const poor = worst.level === 'poor';
  return {
    status: 'review', draft, title: draft.title || item.name, quality: worst.level,
    note: poor ? 'This photo didn’t read well — check it closely or type it in' : worst.level === 'fair' ? 'Some words may be off' : '',
  };
});

const pdfCache = new Map();
async function pdfDoc(fileId) {
  if (!pdfCache.has(fileId)) {
    pdfCache.set(fileId, (async () => { const b = await getImageBlob(fileId); if (!b) throw new Error('The PDF is no longer stored — add it again'); return openPdf(new File([b], 'recipe.pdf', { type: 'application/pdf' })); })());
  }
  return pdfCache.get(fileId);
}

registerReader('pdf', async (item) => {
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
  const draft = draftFromText(text, { photos, quality: worst });
  if (!draft.ingredients.length && !draft.steps.length && !draft.title) return { status: 'failed', reason: 'norecipe', note: 'No text found on this page', draft };
  return { status: 'review', draft, title: draft.title || item.name, note: worst?.level === 'poor' ? 'This page didn’t read well — check it closely' : '' };
});

registerReader('text', async (item) => {
  const draft = draftFromText(item.text, { source: 'manual' });
  return { status: 'review', draft, title: draft.title || item.name };
});

// ---------- adding files ----------
// Photos become one recipe each, PDFs one recipe per page; "Join with next" combines them.
export async function queueFiles(files, place) {
  files = [...files].filter(acceptsFile).sort((a, b) => (a._path || a.name).localeCompare(b._path || b.name, undefined, { numeric: true }));
  const items = [];
  for (const f of files) {
    if (isPdf(f)) {
      const id = await saveImage(f);
      let pages = 1;
      try { pages = (await pdfDoc(id)).numPages; } catch { items.push({ kind: 'pdf', pdf: id, pages: [1], name: f.name }); continue; }
      for (let n = 1; n <= pages; n++) items.push({ kind: 'pdf', pdf: id, pages: [n], name: pages > 1 ? `${f.name} · page ${n}` : f.name });
    } else {
      items.push({ kind: 'photo', files: [await saveImage(f)], name: f.name });
    }
  }
  if (items.length) await addItems(items, place);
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
