// The import queue: many links (and later photos and PDFs) read one at a time.
// It lives in this device's storage, so nothing is lost if you close the app
// halfway through. An item is never dropped on its own: anything that fails
// stays on the list, marked, until you fix it or remove it yourself.
//
// status: pending → reading → imported | review | incomplete | failed
//   imported   – a complete recipe was found and saved to your box
//   review     – something was found but it needs a look before it's saved
//   incomplete – part of the recipe is on a page that wasn't added (photos/PDFs);
//                kept as a draft, never saved as a finished recipe
//   failed     – nothing could be read; the item says why and how to fix it
import { state, setState, rawDB, uid, saveRecipe, getRecipe, toast, discardImages } from '../store.js';
import { parseRecipeHtml } from './webrecipe.js';
import { fetchPage, keepImage, BlockedError } from './fetching.js';
import { classifyText, linesToRecipe } from './textparse.js';
import { guessCategory, guessSubcategory, domainOf } from './format.js';
import { guessCuisine } from './cuisine.js';

const KEY = 'importQueue';
let loaded = false;

export async function loadQueue() {
  if (loaded) return state.importQueue || [];
  loaded = true;
  const rec = await rawDB.get('meta', KEY);
  // anything that was mid-read when the app closed goes back to waiting
  const items = (rec?.value || []).map((it) => (it.status === 'reading' ? { ...it, status: 'pending' } : it));
  setState({ importQueue: items });
  return items;
}

function persist() { return rawDB.put('meta', { key: KEY, value: state.importQueue || [] }); }

function patchItem(id, patch) {
  setState({ importQueue: (state.importQueue || []).map((it) => (it.id === id ? { ...it, ...patch } : it)) });
  return persist();
}
export function getItem(id) { return (state.importQueue || []).find((it) => it.id === id); }

// "Links one per line, or separated by commas or spaces." Anything that looks
// like a web address counts, with or without https://.
export function findUrls(text) {
  const out = [];
  for (let t of String(text || '').split(/[\s,;]+/)) {
    t = t.trim().replace(/^[<("'[]+|[>)"'\].]+$/g, '');
    if (!t) continue;
    if (!/^https?:\/\//i.test(t)) {
      if (!/^(www\.)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/\S*)?$/i.test(t) || !/\.[a-z]{2,}(\/|$)/i.test(t)) continue;
      t = 'https://' + t;
    }
    try { const u = new URL(t); if (!/^https?:$/.test(u.protocol)) continue; t = u.href; } catch { continue; }
    if (!out.includes(t)) out.push(t);
  }
  return out;
}

const sameUrl = (a, b) => a && b && a.replace(/[#?].*$/, '').replace(/\/$/, '').replace(/^https?:\/\/(www\.)?/, '') === b.replace(/[#?].*$/, '').replace(/\/$/, '').replace(/^https?:\/\/(www\.)?/, '');

export async function addUrls(urls, { category = '', subcategory = null } = {}) {
  await loadQueue();
  const batch = uid('b');
  const now = Date.now();
  const have = state.importQueue || [];
  const fresh = [];
  let repeats = 0;
  for (const url of urls) {
    if (have.some((it) => it.kind === 'url' && sameUrl(it.url, url) && it.status !== 'failed')) { repeats++; continue; }
    fresh.push({ id: uid('q'), kind: 'url', url, name: domainOf(url), status: 'pending', category, subcategory, batch, added: now });
  }
  setState({ importQueue: [...have, ...fresh] });
  await persist();
  runQueue();
  return { added: fresh.length, repeats };
}

export async function addItems(items, { category = '', subcategory = null } = {}) {
  await loadQueue();
  const batch = uid('b');
  const fresh = items.map((it) => ({ id: uid('q'), status: 'pending', category, subcategory, batch, added: Date.now(), ...it }));
  setState({ importQueue: [...(state.importQueue || []), ...fresh] });
  await persist();
  runQueue();
  return fresh;
}

// Pick the category: the one you chose for this batch, or the app's guess.
function placeFor(item, draft) {
  const cats = state.categories;
  let category = item.category && cats.some((c) => c.id === item.category) ? item.category : '';
  let subcategory = category ? item.subcategory : null;
  let guessed = false;
  if (!category) { category = guessCategory(draft, cats) || cats[0]?.id || ''; guessed = true; }
  if (!subcategory) subcategory = guessSubcategory(draft, cats.find((c) => c.id === category)) || null;
  return { category, subcategory, guessed };
}

// Is it complete enough to file straight away?
function complete(parsed) {
  const d = parsed.draft;
  return (parsed.how === 'structured' || parsed.how === 'microdata') && d.title && d.ingredients.length >= 2 && d.steps.length >= 1;
}

// Readers for each kind of item. Each returns {status, draft?, recipeId?, note?}
const readers = {
  async url(item) {
    const existing = state.recipes.find((r) => sameUrl(r.source_url, item.url));
    if (existing) return { status: 'imported', recipeId: existing.id, title: existing.title, note: 'Already in your box, so it wasn’t added again' };
    let page;
    try { page = await fetchPage(item.url); } catch (e) {
      if (e instanceof BlockedError) return { status: 'failed', reason: 'blocked', note: 'This site doesn’t let apps read its pages' };
      return { status: 'failed', reason: 'error', note: e.message || 'Couldn’t reach the site' };
    }
    return fromHtml(item, page.html, page.finalUrl);
  },
};
export function registerReader(kind, fn) { readers[kind] = fn; }
let releaser = null; // readers.js lets go of stored photos/PDFs an item no longer needs
export function onRelease(fn) { releaser = fn; }
async function release(item, { draftPhotos = false } = {}) {
  try {
    await releaser?.(item);
    if (draftPhotos && item.draft) await discardImages([item.draft.hero_image, ...(item.draft.original_photos || [])].filter(Boolean));
  } catch (e) { console.warn(e); }
}

// Live "what's happening" text for an item; not saved.
export function setProgress(id, progress) {
  setState({ importQueue: (state.importQueue || []).map((it) => (it.id === id ? { ...it, progress } : it)) });
}

export async function fromHtml(item, htmlText, pageUrl) {
  const parsed = parseRecipeHtml(htmlText, pageUrl || item.url);
  if (!parsed.found) {
    if (!parsed.pageText) return { status: 'failed', reason: 'norecipe', note: 'No recipe found on that page' };
    const { lines, meta } = classifyText(parsed.pageText, { titleHint: parsed.draft.title });
    const recipe = linesToRecipe(lines, { ...meta });
    if (!recipe.ingredients?.length) return { status: 'failed', reason: 'norecipe', title: parsed.draft.title || '', note: 'No recipe found on that page' };
    const draft = { ...recipe, title: parsed.draft.title || recipe.title || '', source: 'url', source_url: pageUrl || item.url, tags: [], hero_url: parsed.draft.hero_url };
    return { status: 'review', draft, title: draft.title, note: 'No recipe card on the page — the text was sorted as best it could be' };
  }
  const draft = parsed.draft;
  if (complete(parsed)) {
    const place = placeFor(item, draft);
    const hero = draft.hero_url ? await keepImage(draft.hero_url) : null;
    const { hero_url, _keywords, _suggestedTags, ...rest } = draft;
    const saved = await saveRecipe({ ...rest, hero_image: hero, original_photos: [], tags: (_suggestedTags || []).slice(0, 3), category: place.category, subcategory: place.subcategory, is_favorite: false, cuisine: null, cuisine_suggestion: guessCuisine(rest, state.cuisines) });
    return { status: 'imported', recipeId: saved.id, title: saved.title, category: place.category, subcategory: place.subcategory, note: place.guessed ? 'Category guessed' : '' };
  }
  const missing = [!draft.title && 'title', !draft.ingredients.length && 'ingredients', !draft.steps.length && 'steps'].filter(Boolean);
  return { status: 'review', draft, title: draft.title, note: missing.length ? `Missing ${missing.join(' and ')}` : 'The recipe wasn’t marked up clearly — check it over' };
}

// Several items can be read at once when photos go to Claude (it does the work);
// the free reader on this device reads one at a time.
let active = 0;
let concurrency = () => 1;
export function setConcurrency(fn) { concurrency = fn; }
export async function runQueue() {
  await loadQueue();
  while (active < Math.max(1, concurrency())) {
    const item = (state.importQueue || []).find((it) => it.status === 'pending');
    if (!item) break;
    active++;
    patchItem(item.id, { status: 'reading', note: '' });
    readOne(item).finally(() => { active--; runQueue(); });
  }
}
async function readOne(item) {
  let res;
  try {
    const read = readers[item.kind];
    res = read ? await read(item) : { status: 'failed', note: 'Unknown item' };
  } catch (e) {
    console.error(e);
    res = { status: 'failed', reason: 'error', note: e.message || String(e) };
  }
  if (!getItem(item.id)) { await release(item); if (res.draft) await discardImages(res.draft.original_photos || []); return; } // removed while it was being read
  await patchItem(item.id, { ...res, progress: '', done: Date.now() });
  if (res.status === 'imported') await rememberImported(item);
}
// Photos and PDFs that became recipes, so adding the same file again is skipped.
async function rememberImported(item) {
  if (!item.hashes?.length) return;
  const have = (await rawDB.get('meta', 'importedHashes'))?.value || [];
  await rawDB.put('meta', { key: 'importedHashes', value: [...new Set([...have, ...item.hashes])].slice(-5000) });
}
export const queueRunning = () => active > 0;

// A complete draft from a photo or PDF: file it straight into the box.
export async function fileDraft(item, draft, note = '') {
  const place = placeFor(item, draft);
  const { _keywords, _suggestedTags, _check, _sort, _pages, _scan, hero_url, ...rest } = draft;
  const saved = await saveRecipe({ ...rest, hero_image: rest.hero_image || null, tags: rest.tags || [], category: place.category, subcategory: place.subcategory, is_favorite: false, cuisine: null, cuisine_suggestion: guessCuisine(rest, state.cuisines) });
  return { status: 'imported', recipeId: saved.id, title: saved.title, category: place.category, subcategory: place.subcategory, draft: null, note: [note, place.guessed && 'category guessed'].filter(Boolean).join(' · ') };
}

// Add another photo to an item (the missing page), then read it again with all its pages.
export async function addPageToItem(id, fileIds) {
  const item = getItem(id);
  if (!item || item.kind !== 'photo') return;
  const throwAway = item.draft?.original_photos || [];
  await patchItem(id, { files: [...item.files, ...fileIds], status: 'pending', draft: null, check: null, note: '', name: `${item.name} + page ${item.files.length + 1}` });
  await discardImages(throwAway);
  runQueue();
}

export function retryItem(id) { patchItem(id, { status: 'pending', note: '', reason: '' }).then(runQueue); }
export function retryFailed() {
  setState({ importQueue: (state.importQueue || []).map((it) => (it.status === 'failed' ? { ...it, status: 'pending', note: '', reason: '' } : it)) });
  persist().then(runQueue);
}

export async function removeItem(id) {
  const item = getItem(id);
  setState({ importQueue: (state.importQueue || []).filter((it) => it.id !== id) });
  await persist();
  if (item && item.status !== 'reading') await release(item, { draftPhotos: item.status !== 'imported' });
}
export async function clearImported() {
  const done = (state.importQueue || []).filter((it) => it.status === 'imported');
  setState({ importQueue: (state.importQueue || []).filter((it) => it.status !== 'imported') });
  await persist();
  for (const it of done) await release(it);
}

// Two photos (or PDF pages) that are really one recipe: read them together.
export async function mergeWithNext(id) {
  const list = state.importQueue || [];
  const i = list.findIndex((it) => it.id === id);
  const a = list[i], b = list[i + 1];
  if (!a || !b || a.kind !== b.kind || !['photo', 'pdf'].includes(a.kind) || [a.status, b.status].includes('reading')) return false;
  if (a.kind === 'pdf' && a.pdf !== b.pdf) return false;
  const throwAway = [a, b].flatMap((it) => (it.draft?.original_photos || []));
  const merged = { ...a, status: 'pending', draft: null, check: null, title: '', note: '', progress: '',
    files: a.kind === 'photo' ? [...a.files, ...b.files] : undefined,
    pages: a.kind === 'pdf' ? [...a.pages, ...b.pages] : undefined,
    hashes: [...(a.hashes || []), ...(b.hashes || [])],
    name: a.kind === 'pdf' ? a.name.replace(/ · page.*$/, '') + ` · pages ${[...a.pages, ...b.pages].join(', ')}` : `${a.name} + ${b.name}` };
  setState({ importQueue: [...list.slice(0, i), merged, ...list.slice(i + 2)] });
  await persist();
  await discardImages(throwAway);
  runQueue();
  return true;
}
export function canMerge(id) {
  const list = state.importQueue || [];
  const i = list.findIndex((it) => it.id === id);
  const a = list[i], b = list[i + 1];
  return !!(a && b && a.kind === b.kind && ['photo', 'pdf'].includes(a.kind) && a.status !== 'reading' && b.status !== 'reading' && a.status !== 'imported' && b.status !== 'imported' && (a.kind !== 'pdf' || a.pdf === b.pdf));
}

// Fix a failed link by pasting the page (Recipe Grabber copy, page HTML or text).
export async function fixWithPaste(id, text) {
  const item = getItem(id);
  if (!item) return;
  const t = String(text || '').trim();
  await patchItem(id, { status: 'reading', note: '' });
  let res;
  if (t.startsWith('RECIPEBOX1 ')) { const { u, h } = JSON.parse(t.slice(11)); res = await fromHtml(item, h, u); }
  else if (/<(html|body|script|div)[\s>]/i.test(t)) res = await fromHtml(item, t, item.url);
  else {
    const { lines, meta } = classifyText(t);
    const recipe = linesToRecipe(lines, { ...meta });
    res = { status: 'review', draft: { ...recipe, source: 'url', source_url: item.url || '', tags: [] }, title: recipe.title, note: 'From pasted text — check it over' };
  }
  await patchItem(id, { ...res, done: Date.now() });
}

// Change where one item goes. A recipe that's already saved moves right away.
export async function setItemPlace(id, category, subcategory = null) {
  const item = getItem(id);
  if (!item) return;
  await patchItem(id, { category, subcategory, note: item.note === 'Category guessed' ? '' : item.note });
  if (item.status === 'imported' && item.recipeId) {
    const r = getRecipe(item.recipeId);
    if (r) await saveRecipe({ ...r, category, subcategory });
  }
}

// Called by the editor when a reviewed queue item is saved.
export async function markSaved(id, recipe) {
  const item = getItem(id);
  if (!item) return;
  await patchItem(id, { status: 'imported', recipeId: recipe.id, title: recipe.title, category: recipe.category, subcategory: recipe.subcategory, draft: null, check: null, note: 'Checked and saved' });
  await rememberImported(item);
  // the recipe keeps its own copies of the photos; the dropped file isn't needed any more
  await release(item);
  setState({ importQueue: state.importQueue.map((it) => (it.id === id ? { ...it, files: [], pdf: null } : it)) });
  await persist();
}

// Draft for the editor, with the item's category applied.
export async function draftFor(id) {
  const item = getItem(id);
  if (!item) return null;
  let d = item.draft;
  if (!d) d = { title: item.title || '', source: item.kind === 'url' ? 'url' : 'photo', source_url: item.url || '', ingredients: [], steps: [], tags: [], original_photos: item.photos || [] };
  const place = placeFor(item, d);
  let hero = d.hero_image || null;
  if (!hero && d.hero_url) hero = await keepImage(d.hero_url);
  const { hero_url, ...rest } = d;
  return { ...rest, hero_image: hero, original_photos: d.original_photos || item.photos || [], category: place.category, subcategory: place.subcategory, tags: d.tags || [], _check: item.check || d._check, _queueId: id, _key: Math.random() };
}

export function queueCounts(items = state.importQueue || []) {
  const c = { pending: 0, reading: 0, imported: 0, review: 0, incomplete: 0, failed: 0, total: items.length };
  items.forEach((it) => { c[it.status] = (c[it.status] || 0) + 1; });
  return c;
}
