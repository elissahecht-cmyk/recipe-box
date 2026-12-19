// Local-only storage. Everything lives in this browser's IndexedDB on your device.
//   recipes  – one record per recipe (images referenced by id)
//   images   – photo blobs (hero images, original scans)
//   meta     – categories, settings
import { useEffect, useReducer } from '../vendor/preact-htm.js';
import { DEFAULT_CATEGORIES, SAMPLE_RECIPES, CATEGORY_VERSION, slug } from './defaults.js';

const DB_NAME = 'recipe-box';
let dbp;
function db() {
  if (!dbp) {
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const d = req.result;
        d.createObjectStore('recipes', { keyPath: 'id' });
        d.createObjectStore('images', { keyPath: 'id' });
        d.createObjectStore('meta', { keyPath: 'key' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbp;
}
function tx(storeName, mode, fn) {
  return db().then((d) => new Promise((resolve, reject) => {
    const t = d.transaction(storeName, mode);
    const s = t.objectStore(storeName);
    let result;
    const r = fn(s);
    if (r && 'onsuccess' in r) r.onsuccess = () => { result = r.result; };
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Transaction aborted'));
  }));
}
const idb = {
  all: (s) => tx(s, 'readonly', (st) => st.getAll()),
  get: (s, k) => tx(s, 'readonly', (st) => st.get(k)),
  put: (s, v) => tx(s, 'readwrite', (st) => st.put(v)),
  del: (s, k) => tx(s, 'readwrite', (st) => st.delete(k)),
  clear: (s) => tx(s, 'readwrite', (st) => st.clear()),
};

// ---------- reactive state ----------
export const state = {
  ready: false,
  recipes: [],
  categories: [],
  settings: { theme: 'auto', paper: 'letter', samplesLoaded: false, lastBackup: null, dismissedSampleBanner: false },
  selecting: false,
  selection: new Set(),
  importQueue: [],
  toast: null,
};
const listeners = new Set();
export function emit() { listeners.forEach((l) => l()); }
export function setState(patch) { Object.assign(state, patch); emit(); }
export function useStore() {
  const [, force] = useReducer((x) => x + 1, 0);
  useEffect(() => {
    listeners.add(force);
    force(); // catch any change that happened before we subscribed
    return () => listeners.delete(force);
  }, []);
  return state;
}

export function uid(prefix = 'r') {
  return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

export async function init() {
  const [recipes, cats, settings] = await Promise.all([idb.all('recipes'), idb.get('meta', 'categories'), idb.get('meta', 'settings')]);
  let categories = cats?.value;
  let s = { ...state.settings, ...(settings?.value || {}) };
  if (!categories) {
    categories = DEFAULT_CATEGORIES;
    s.categoryVersion = CATEGORY_VERSION; // a new box starts with the current layout
    await idb.put('meta', { key: 'categories', value: categories });
  }
  let list = recipes;
  if ((s.categoryVersion || 1) < CATEGORY_VERSION) {
    const m = await migrateCategories(categories, list);
    categories = m.categories; list = m.recipes;
    s.categoryVersion = CATEGORY_VERSION; s.lastMigration = m.report;
    await idb.put('meta', { key: 'settings', value: s });
  }
  if (!s.samplesLoaded) {
    for (const r of SAMPLE_RECIPES) await idb.put('recipes', r);
    list = [...recipes, ...SAMPLE_RECIPES];
    s.samplesLoaded = true;
    await idb.put('meta', { key: 'settings', value: s });
  }
  setState({ recipes: list, categories, settings: s, ready: true });
  if (s.lastMigration && !s.lastMigration.shown && s.lastMigration.removed?.length) {
    const n = s.lastMigration.moved.length;
    setTimeout(() => toast(n ? `Bean Dishes is now Mains › Beans — moved ${n} recipe${n === 1 ? '' : 's'}` : 'Mains now has Beans and Tofu subcategories', { duration: 6000 }), 600);
    s.lastMigration.shown = true; idb.put('meta', { key: 'settings', value: s });
  }
  // Ask the browser to keep our storage even when space runs low.
  try { navigator.storage?.persist?.(); } catch {}
}

// ---------- category layout changes ----------
// v2: "Bean Dishes" stops being its own category and becomes Mains › Beans;
// Mains also gets Tofu. Every Bean Dishes recipe moves (its old subcategory is
// kept as a tag, e.g. "braised"), so nothing is left without a home.
export async function migrateCategories(categories, recipes) {
  let cats = categories.map((c) => ({ ...c, subcategories: [...(c.subcategories || [])] }));
  const isBeans = (c) => c.id === 'bean-dishes' || /^bean dishes$/i.test(c.name.trim());
  const beanCats = cats.filter(isBeans);
  let mains = cats.find((c) => c.id === 'mains') || cats.find((c) => /^mains?$/i.test(c.name.trim()));
  if (!mains) { mains = { id: 'mains', name: 'Mains', icon: 'mains', color: '#2E7F87', subcategories: [] }; cats.push(mains); }
  const ensureSub = (name, before) => {
    const found = mains.subcategories.find((x) => x.name.toLowerCase() === name.toLowerCase());
    if (found) return found.id;
    let id = slug(name); while (mains.subcategories.some((x) => x.id === id)) id += '-2';
    const at = mains.subcategories.findIndex((x) => x.id === before);
    mains.subcategories.splice(at < 0 ? mains.subcategories.length : at, 0, { id, name });
    return id;
  };
  const beansId = ensureSub('Beans', 'pasta');
  ensureSub('Tofu', 'pasta');
  const moved = [];
  const out = [];
  for (const r of recipes) {
    const from = beanCats.find((c) => c.id === r.category);
    if (!from) { out.push(r); continue; }
    const oldSub = from.subcategories.find((x) => x.id === r.subcategory);
    const tag = oldSub ? oldSub.name.toLowerCase() : null;
    const rec = { ...r, category: mains.id, subcategory: beansId, tags: tag && !(r.tags || []).includes(tag) ? [...(r.tags || []), tag] : (r.tags || []) };
    await idb.put('recipes', rec);
    out.push(rec); moved.push(rec.title);
  }
  cats = cats.filter((c) => !isBeans(c));
  await idb.put('meta', { key: 'categories', value: cats });
  return { categories: cats, recipes: out, report: { at: new Date().toISOString(), moved, removed: beanCats.map((c) => c.name) } };
}
export async function runCategoryMigration() {
  const m = await migrateCategories(state.categories, state.recipes);
  setState({ categories: m.categories, recipes: m.recipes });
  return m.report;
}

// ---------- recipes ----------
export function getRecipe(id) { return state.recipes.find((r) => r.id === id); }

export async function saveRecipe(r) {
  const now = new Date().toISOString();
  const rec = { ...r, updated_at: now, date_added: r.date_added || now };
  if (!rec.id) rec.id = uid('r');
  await idb.put('recipes', rec);
  const others = state.recipes.filter((x) => x.id !== rec.id);
  setState({ recipes: [...others, rec] });
  return rec;
}

export async function deleteRecipe(id) {
  const r = getRecipe(id);
  await idb.del('recipes', id);
  if (r) for (const img of [r.hero_image, ...(r.original_photos || [])]) if (isLocalImage(img) && !imageInUse(img, id)) await deleteImage(img);
  state.selection.delete(id);
  setState({ recipes: state.recipes.filter((x) => x.id !== id) });
}

function imageInUse(imgId, exceptRecipeId) {
  return state.recipes.some((r) => r.id !== exceptRecipeId && (r.hero_image === imgId || (r.original_photos || []).includes(imgId)));
}

// "Most cooked": count how often a recipe is opened (once per ~2 minutes, so
// flipping back and forth doesn't count twice). Not an edit, so updated_at stays.
export async function recordOpen(id) {
  const r = getRecipe(id); if (!r) return;
  const now = Date.now();
  if (r.last_opened && now - Date.parse(r.last_opened) < 120000) return;
  const rec = { ...r, open_count: (r.open_count || 0) + 1, last_opened: new Date(now).toISOString() };
  await idb.put('recipes', rec);
  setState({ recipes: state.recipes.map((x) => (x.id === id ? rec : x)) });
}
// Take a recipe off the automatic list (an accidental open) — or put it back.
export async function hideFromMostCooked(id, hidden = true) {
  const r = getRecipe(id); if (!r) return;
  const rec = { ...r, most_cooked_hidden: hidden };
  await idb.put('recipes', rec);
  setState({ recipes: state.recipes.map((x) => (x.id === id ? rec : x)) });
}
export const MOST_COOKED_MIN = 2;
export function mostCooked(recipes, limit = 20) {
  return recipes.filter((r) => !r.is_favorite && !r.most_cooked_hidden && (r.open_count || 0) >= MOST_COOKED_MIN)
    .sort((a, b) => (b.open_count || 0) - (a.open_count || 0) || (b.last_opened || '').localeCompare(a.last_opened || ''))
    .slice(0, limit);
}

export async function toggleFavorite(id) {
  const r = getRecipe(id);
  if (!r) return;
  const rec = { ...r, is_favorite: !r.is_favorite };
  await idb.put('recipes', rec);
  setState({ recipes: state.recipes.map((x) => (x.id === id ? rec : x)) });
  return rec.is_favorite;
}

export async function removeSamples() {
  const ids = state.recipes.filter((r) => r.id.startsWith('sample-')).map((r) => r.id);
  for (const id of ids) await idb.del('recipes', id);
  ids.forEach((id) => state.selection.delete(id));
  setState({ recipes: state.recipes.filter((r) => !ids.includes(r.id)) });
  return ids.length;
}

// ---------- categories & settings ----------
export async function saveCategories(categories) {
  await idb.put('meta', { key: 'categories', value: categories });
  setState({ categories });
}
export async function saveSettings(patch) {
  const settings = { ...state.settings, ...patch };
  await idb.put('meta', { key: 'settings', value: settings });
  setState({ settings });
}
export function getCategory(id) { return state.categories.find((c) => c.id === id); }

// Add a subcategory (or find an existing one with the same name). Returns its id.
export async function addSubcategory(catId, name) {
  name = String(name || '').trim(); if (!name) return null;
  const cat = getCategory(catId); if (!cat) return null;
  const subs = cat.subcategories || [];
  const same = subs.find((x) => x.name.toLowerCase() === name.toLowerCase());
  if (same) return same.id;
  let id = slug(name); while (subs.some((x) => x.id === id)) id += '-2';
  await saveCategories(state.categories.map((c) => (c.id === catId ? { ...c, subcategories: [...subs, { id, name }] } : c)));
  return id;
}

// Move every recipe in a category (or subcategory) somewhere else.
export async function reassignRecipes(fromCat, fromSub, toCat, toSub) {
  const changed = [];
  for (const r of state.recipes) {
    if (r.category === fromCat && (fromSub == null || r.subcategory === fromSub)) {
      const rec = { ...r, category: toCat, subcategory: toSub ?? null };
      await idb.put('recipes', rec);
      changed.push(rec);
    }
  }
  const map = new Map(changed.map((r) => [r.id, r]));
  setState({ recipes: state.recipes.map((r) => map.get(r.id) || r) });
}

// ---------- images ----------
const urlCache = new Map();
export function isLocalImage(ref) { return typeof ref === 'string' && ref.startsWith('img-'); }
export async function saveImage(blob) {
  const id = uid('img');
  await idb.put('images', { id, blob, type: blob.type });
  return id;
}
// Delete photos from a draft that was thrown away (if no saved recipe uses them).
export async function discardImages(refs) {
  for (const id of refs || []) if (isLocalImage(id) && !imageInUse(id, null)) await deleteImage(id);
}
export async function getImageBlob(id) { return (await idb.get('images', id))?.blob || null; }
export async function deleteImage(id) {
  await idb.del('images', id);
  const u = urlCache.get(id);
  if (u) { URL.revokeObjectURL(u); urlCache.delete(id); }
}
export async function imageURL(ref) {
  if (!ref) return null;
  if (!isLocalImage(ref)) return ref; // remote URL or data: URL
  if (urlCache.has(ref)) return urlCache.get(ref);
  const blob = await getImageBlob(ref);
  if (!blob) return null;
  const u = URL.createObjectURL(blob);
  urlCache.set(ref, u);
  return u;
}
export function cachedImageURL(ref) {
  if (!ref) return null;
  if (!isLocalImage(ref)) return ref;
  return urlCache.get(ref) || null;
}

// ---------- backup ----------
export async function wipeAll() {
  await idb.clear('recipes'); await idb.clear('images');
  setState({ recipes: [] });
}
export const rawDB = idb;

// ---------- toasts ----------
let toastTimer;
export function toast(message, opts = {}) {
  clearTimeout(toastTimer);
  setState({ toast: { message, ...opts, key: Math.random() } });
  toastTimer = setTimeout(() => setState({ toast: null }), opts.duration || 2600);
}
