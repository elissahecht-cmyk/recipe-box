// Local-only storage. Everything lives in this browser's IndexedDB on your device.
//   recipes  – one record per recipe (images referenced by id)
//   images   – photo blobs (hero images, original scans)
//   meta     – categories, settings
import { useEffect, useReducer } from '../vendor/preact-htm.js';
import { DEFAULT_CATEGORIES, DEFAULT_CUISINES, NO_CUISINE, SAMPLE_RECIPES, CATEGORY_VERSION, UNSORTED, OLD_CATEGORIES, slug } from './defaults.js';
import { planSwitch, isNewLayout } from './lib/sections.js';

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
  cuisines: [],
  settings: { theme: 'auto', paper: 'letter', samplesLoaded: false, lastBackup: null, dismissedSampleBanner: false },
  selecting: false,
  selection: new Set(),
  importQueue: [],
  opens: {},        // this device: { recipeId: { n, last } }
  otherOpens: {},   // other devices (from sync): { deviceId: { recipeId: { n, last } } }
  history: {},      // cooking history: { '2026-12-12': { ids: [], titles: {}, at } }
  sync: { status: 'off' },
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

// Sync listens here (store.js doesn't depend on it, so the app works without it).
export const syncHooks = { recipe: null, deleted: null, meta: null };
export function now() { return Date.now(); }
// Every change to a recipe goes through here, stamped with when it changed,
// so two devices can agree on which copy is newest.
async function putRecipe(rec) {
  rec._mtime = Math.max(Date.now(), (rec._mtime || 0) + 1);
  await idb.put('recipes', rec);
  syncHooks.recipe?.(rec.id);
  return rec;
}
export function recipeMtime(r) { return r?._mtime || Date.parse(r?.updated_at || r?.date_added || 0) || 0; }

export function uid(prefix = 'r') {
  return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
}

export async function init() {
  const [recipes, cats, settings, opens, history, cuis] = await Promise.all([idb.all('recipes'), idb.get('meta', 'categories'), idb.get('meta', 'settings'), idb.get('meta', 'opens'), idb.get('meta', 'history'), idb.get('meta', 'cuisines')]);
  // cuisines start from the built-in list; a synced or edited list replaces it (its _mtime is newer than 0)
  state.cuisines = cuis?.value || DEFAULT_CUISINES;
  state.cuisinesMtime = cuis?._mtime || 0;
  let categories = cats?.value;
  state.categoriesMtime = cats?._mtime || 0;
  // open counts used to live on each recipe; now each device keeps its own tally
  let openMap = opens?.value;
  if (!openMap) {
    openMap = {};
    for (const r of recipes) if (r.open_count) openMap[r.id] = { n: r.open_count, last: r.last_opened || null };
    await idb.put('meta', { key: 'opens', value: openMap });
  }
  state.opens = openMap;
  state.otherOpens = (await idb.get('meta', 'otherOpens'))?.value || {};
  state.history = history?.value || {};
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
    let samples = SAMPLE_RECIPES;
    if (isNewLayout(categories)) {
      const plan = new Map(planSwitch(OLD_CATEGORIES, samples).moves.map((m) => [m.id, m]));
      samples = samples.map((r) => ({ ...r, category: plan.get(r.id).to, subcategory: null }));
    }
    for (const r of samples) await idb.put('recipes', r);
    list = [...list, ...samples];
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
    await putRecipe(rec);
    out.push(rec); moved.push(rec.title);
  }
  cats = cats.filter((c) => !isBeans(c));
  state.categoriesMtime = Date.now();
  await idb.put('meta', { key: 'categories', value: cats, _mtime: state.categoriesMtime });
  syncHooks.meta?.('categories');
  return { categories: cats, recipes: out, report: { at: new Date().toISOString(), moved, removed: beanCats.map((c) => c.name) } };
}
export async function runCategoryMigration() {
  const m = await migrateCategories(state.categories, state.recipes);
  setState({ categories: m.categories, recipes: m.recipes });
  return m.report;
}

// ---------- the new sections (Soup, Salads, Vegetables … Unsorted) ----------
export const BACKUP_KEY = 'backup-before-sections';
export const usesNewSections = () => isNewLayout(state.categories);
// A recipe whose section no longer exists counts as Unsorted, so nothing is ever homeless.
export const sectionOf = (r) => (getCategory(r.category) ? r.category : UNSORTED);
export async function savedSwitchBackup() { return idb.get('meta', BACKUP_KEY); }

// Step 1 + 2 of the switch: a full backup first (kept in the app, checked by reading it back),
// then every recipe moves to its new section. Recipes are counted in storage before and after.
export async function switchSections({ onProgress = () => {} } = {}) {
  const stored = await idb.all('recipes');
  const before = stored.length;
  const beforeIds = new Set(stored.map((r) => r.id));
  const { exportBackup } = await import('./lib/backup.js');
  const blob = await exportBackup((p) => onProgress('Backing up your recipes and photos…', p * 0.6));
  const at = new Date().toISOString();
  const name = `recipe-box-backup-before-new-sections-${at.slice(0, 10)}.json`;
  await idb.put('meta', { key: BACKUP_KEY, blob, at, name, count: before, categories: state.categories });
  // read it back: the backup must hold every recipe before anything moves
  const check = await idb.get('meta', BACKUP_KEY);
  const inBackup = JSON.parse(await check.blob.text()).recipes.length;
  if (inBackup !== before) throw new Error(`The backup holds ${inBackup} recipes but you have ${before}, so nothing was moved.`);
  onProgress('Moving recipes to their new sections…', 0.62);
  const plan = planSwitch(state.categories, stored);
  const byId = new Map(stored.map((r) => [r.id, r]));
  const updated = new Map();
  for (let i = 0; i < plan.moves.length; i++) {
    const m = plan.moves[i];
    const r = byId.get(m.id);
    if (r.category === m.to && (r.subcategory || null) === m.toSub) continue;
    updated.set(r.id, await putRecipe({ ...r, category: m.to, subcategory: m.toSub }));
    if (i % 20 === 0) onProgress('Moving recipes to their new sections…', 0.62 + 0.33 * (i / plan.moves.length));
  }
  await saveCategories(plan.categories);
  const after = await idb.all('recipes');
  const missing = [...beforeIds].filter((id) => !after.some((r) => r.id === id));
  const report = { at, before, after: after.length, missing, moves: plan.moves, backupName: name };
  await idb.put('meta', { key: 'sectionSwitch', value: report });
  setState({ recipes: state.recipes.map((r) => updated.get(r.id) || r) });
  await saveSettings({ lastBackup: at });
  onProgress('Done', 1);
  return report;
}
export async function lastSwitchReport() { return (await idb.get('meta', 'sectionSwitch'))?.value || null; }

// Move recipes to a section. Only the section changes (the subcategory is cleared,
// since it belonged to the old section). Each moved recipe syncs.
export async function setSection(ids, catId, sub = null) {
  if (!getCategory(catId)) return 0;
  const want = new Set(ids);
  const changed = new Map();
  for (const r of state.recipes) {
    if (!want.has(r.id) || (r.category === catId && (!sub || r.subcategory === sub))) continue;
    changed.set(r.id, await putRecipe({ ...r, category: catId, subcategory: sub }));
  }
  if (changed.size) setState({ recipes: state.recipes.map((r) => changed.get(r.id) || r) });
  return changed.size;
}

// ---------- recipes ----------
export function getRecipe(id) { return state.recipes.find((r) => r.id === id); }

export async function saveRecipe(r) {
  const now = new Date().toISOString();
  const rec = { ...r, updated_at: now, date_added: r.date_added || now };
  if (!rec.id) rec.id = uid('r');
  await putRecipe(rec);
  const others = state.recipes.filter((x) => x.id !== rec.id);
  setState({ recipes: [...others, rec] });
  return rec;
}

export async function deleteRecipe(id) {
  const r = getRecipe(id);
  await idb.del('recipes', id);
  syncHooks.deleted?.(id);
  if (r) for (const img of [r.hero_image, ...(r.original_photos || [])]) if (isLocalImage(img) && !imageInUse(img, id)) await deleteImage(img);
  state.selection.delete(id);
  setState({ recipes: state.recipes.filter((x) => x.id !== id) });
}

function imageInUse(imgId, exceptRecipeId) {
  return state.recipes.some((r) => r.id !== exceptRecipeId && (r.hero_image === imgId || (r.original_photos || []).includes(imgId)));
}

// "Most cooked": count how often a recipe is opened (once per ~2 minutes, so
// flipping back and forth doesn't count twice). Each device keeps its own tally,
// and sync adds them up — so two devices never overwrite each other's counts.
export async function recordOpen(id) {
  const r = getRecipe(id); if (!r) return;
  const t = Date.now();
  const mine = state.opens[id];
  if (mine?.last && t - Date.parse(mine.last) < 120000) return;
  const opens = { ...state.opens, [id]: { n: (mine?.n || 0) + 1, last: new Date(t).toISOString() } };
  await idb.put('meta', { key: 'opens', value: opens });
  setState({ opens });
  syncHooks.meta?.('opens');
}
// All devices together
export function opensOf(id) {
  let n = state.opens[id]?.n || 0, last = state.opens[id]?.last || '';
  for (const dev of Object.values(state.otherOpens || {})) {
    const o = dev?.[id]; if (!o) continue;
    n += o.n || 0; if ((o.last || '') > last) last = o.last;
  }
  return { n, last: last || null };
}
// Weeks a recipe was in This Week's Recipes (from the cooking history)
export function weeksPlanned(id) {
  return Object.values(state.history || {}).filter((h) => (h.ids || []).includes(id)).length;
}
// Planning a recipe for a week counts like cooking it twice.
export const WEEK_WEIGHT = 2;
export function cookedScore(id) { return opensOf(id).n + WEEK_WEIGHT * weeksPlanned(id); }
// Take a recipe off the automatic list (an accidental open) — or put it back.
export async function hideFromMostCooked(id, hidden = true) {
  const r = getRecipe(id); if (!r) return;
  const rec = { ...r, most_cooked_hidden: hidden };
  await putRecipe(rec);
  setState({ recipes: state.recipes.map((x) => (x.id === id ? rec : x)) });
}
export const MOST_COOKED_MIN = 2;
export function mostCooked(recipes, limit = 20) {
  return recipes.map((r) => ({ r, score: cookedScore(r.id), last: opensOf(r.id).last || '' }))
    .filter((x) => !x.r.is_favorite && !x.r.most_cooked_hidden && x.score >= MOST_COOKED_MIN)
    .sort((a, b) => b.score - a.score || b.last.localeCompare(a.last))
    .slice(0, limit).map((x) => x.r);
}

export async function toggleFavorite(id) {
  const r = getRecipe(id);
  if (!r) return;
  const rec = { ...r, is_favorite: !r.is_favorite };
  await putRecipe(rec);
  setState({ recipes: state.recipes.map((x) => (x.id === id ? rec : x)) });
  return rec.is_favorite;
}

export async function removeSamples() {
  const ids = state.recipes.filter((r) => r.id.startsWith('sample-')).map((r) => r.id);
  for (const id of ids) { await idb.del('recipes', id); syncHooks.deleted?.(id); }
  ids.forEach((id) => state.selection.delete(id));
  setState({ recipes: state.recipes.filter((r) => !ids.includes(r.id)) });
  return ids.length;
}

// ---------- for sync: apply a copy that came from another device ----------
export async function putRecipeFromSync(rec) {
  await idb.put('recipes', rec);
  const i = state.recipes.findIndex((x) => x.id === rec.id);
  setState({ recipes: i < 0 ? [...state.recipes, rec] : state.recipes.map((x) => (x.id === rec.id ? rec : x)) });
}
export async function dropRecipeFromSync(id) {
  const r = getRecipe(id); if (!r) return;
  await idb.del('recipes', id);
  for (const img of [r.hero_image, ...(r.original_photos || [])]) if (isLocalImage(img) && !imageInUse(img, id)) await deleteImage(img);
  state.selection.delete(id);
  setState({ recipes: state.recipes.filter((x) => x.id !== id) });
}
export async function putImageFromSync(id, blob) {
  await idb.put('images', { id, blob, type: blob.type });
  const u = urlCache.get(id); if (u) { URL.revokeObjectURL(u); urlCache.delete(id); }
}
export async function hasImage(id) { return !!(await idb.get('images', id)); }
export async function setOtherOpens(otherOpens) {
  await idb.put('meta', { key: 'otherOpens', value: otherOpens });
  setState({ otherOpens });
}
// A photo that's on another device but not here yet: sync fetches it on request.
export const imageWaiters = { request: null };

// ---------- This Week's Recipes ----------
// A recipe is "in this week" when its week_of is the current week. Weeks start
// at midnight at the start of Saturday, Pacific time; the key is that Saturday's date.
const LA = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short' });
const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
export function weekKey(d = new Date()) {
  const p = Object.fromEntries(LA.formatToParts(d).map((x) => [x.type, x.value]));
  const back = (WD[p.weekday] + 1) % 7; // days since Saturday
  return new Date(Date.UTC(+p.year, +p.month - 1, +p.day - back)).toISOString().slice(0, 10);
}
export function inThisWeek(r) { return !!r && r.week_of === weekKey(); }
export async function setThisWeek(id, on) {
  const r = getRecipe(id); if (!r) return;
  const rec = { ...r, week_of: on ? weekKey() : null };
  await putRecipe(rec);
  setState({ recipes: state.recipes.map((x) => (x.id === id ? rec : x)) });
  return on;
}
export function toggleThisWeek(id) { return setThisWeek(id, !inThisWeek(getRecipe(id))); }

export async function saveHistory(history, changedKeys = [], { fromSync = false } = {}) {
  await idb.put('meta', { key: 'history', value: history });
  setState({ history });
  if (!fromSync) changedKeys.forEach((k) => syncHooks.meta?.('history', k));
}

// Run when the app opens (or comes back to the front): no timers, no background
// jobs. Anything picked for an earlier week goes into the cooking history first,
// then comes off the list.
let resetting = false;
export async function checkWeekReset() {
  if (resetting || !state.ready) return null;
  resetting = true;
  try {
    const cur = weekKey();
    const stale = state.recipes.filter((r) => r.week_of && r.week_of < cur);
    if (stale.length) {
      const history = { ...state.history };
      const keys = new Set();
      for (const r of stale) {
        const h = history[r.week_of] ? { ...history[r.week_of], ids: [...history[r.week_of].ids], titles: { ...history[r.week_of].titles } } : { ids: [], titles: {}, at: new Date().toISOString() };
        if (!h.ids.includes(r.id)) h.ids.push(r.id);
        h.titles[r.id] = r.title;
        history[r.week_of] = h; keys.add(r.week_of);
      }
      await saveHistory(history, [...keys]);
      const cleared = new Map();
      for (const r of stale) { const rec = { ...r, week_of: null }; await putRecipe(rec); cleared.set(r.id, rec); }
      setState({ recipes: state.recipes.map((x) => cleared.get(x.id) || x) });
    }
    // The note is due once per device per new week (not on a brand-new device).
    // It waits until last week's list is here, which on a synced device may
    // arrive a moment after the app opens.
    const seen = state.settings.weekSeen;
    if (seen !== cur) await saveSettings({ weekSeen: cur, weekNoteDue: seen ? cur : null });
    let note = null;
    if (state.settings.weekNoteDue === cur) {
      const prevKey = new Date(Date.parse(cur + 'T12:00:00Z') - 7 * 864e5).toISOString().slice(0, 10);
      const h = state.history?.[prevKey];
      if (h?.ids?.length) { note = { key: prevKey, ...h }; await saveSettings({ weekNoteDue: null }); }
    }
    return note;
  } finally { resetting = false; }
}
// The most recent finished week in the history
export function lastWeek() {
  const cur = weekKey();
  const k = Object.keys(state.history || {}).filter((x) => x < cur).sort().pop();
  return k ? { key: k, ...state.history[k] } : null;
}

// ---------- cuisines ----------
export async function saveCuisines(cuisines, { fromSync = false, mtime } = {}) {
  state.cuisinesMtime = mtime || Date.now();
  await idb.put('meta', { key: 'cuisines', value: cuisines, _mtime: state.cuisinesMtime });
  setState({ cuisines });
  if (!fromSync) syncHooks.meta?.('cuisines');
}
export const getCuisine = (id) => state.cuisines.find((c) => c.id === id) || null;
export async function addCuisine(name) {
  const n = String(name).trim(); if (!n) return null;
  const have = state.cuisines.find((c) => c.name.toLowerCase() === n.toLowerCase());
  if (have) return have.id;
  let id = slugCuisine(n); while (id === NO_CUISINE || state.cuisines.some((c) => c.id === id)) id += '-2';
  await saveCuisines([...state.cuisines, { id, name: n }]);
  return id;
}
const slugCuisine = (s) => String(s).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'cuisine';
// Give several recipes the same cuisine (null clears it). Each recipe is saved, so it syncs.
export async function setCuisine(ids, cuisine) {
  const want = new Set(ids);
  const now = new Date().toISOString();
  const changed = [];
  for (const r of state.recipes) {
    if (!want.has(r.id) || (r.cuisine || null) === (cuisine || null)) continue;
    const rec = { ...r, cuisine: cuisine || null, updated_at: now };
    delete rec.cuisine_suggestion;
    await putRecipe(rec);
    changed.push(rec);
  }
  if (changed.length) {
    const byId = new Map(changed.map((r) => [r.id, r]));
    setState({ recipes: state.recipes.map((r) => byId.get(r.id) || r) });
  }
  return changed.length;
}

// ---------- categories & settings ----------
export async function saveCategories(categories, { fromSync = false, mtime } = {}) {
  state.categoriesMtime = mtime || Date.now();
  await idb.put('meta', { key: 'categories', value: categories, _mtime: state.categoriesMtime });
  setState({ categories });
  if (!fromSync) syncHooks.meta?.('categories');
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
      await putRecipe(rec);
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
  let blob = await getImageBlob(ref);
  if (!blob && imageWaiters.request) blob = await imageWaiters.request(ref);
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
