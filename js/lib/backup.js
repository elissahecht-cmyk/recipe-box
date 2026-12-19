// Whole-collection backup as a single JSON file (photos included as data URLs).
import { state, setState, rawDB, saveImage, getImageBlob, isLocalImage, saveCategories, saveSettings, uid, runCategoryMigration } from '../store.js';
import { CATEGORY_VERSION } from '../defaults.js';

const blobToDataURL = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); });
const dataURLToBlob = async (u) => (await fetch(u)).blob();

async function packImage(ref) {
  if (!ref) return null;
  if (!isLocalImage(ref)) return ref; // remote URL – keep as is
  const b = await getImageBlob(ref);
  return b ? blobToDataURL(b) : null;
}
async function unpackImage(v) {
  if (!v) return null;
  if (typeof v === 'string' && v.startsWith('data:')) return saveImage(await dataURLToBlob(v));
  return v;
}

export async function exportBackup(onProgress) {
  const recipes = [];
  for (let i = 0; i < state.recipes.length; i++) {
    const r = state.recipes[i];
    onProgress?.(i / state.recipes.length);
    recipes.push({
      ...r,
      hero_image: await packImage(r.hero_image),
      original_photos: (await Promise.all((r.original_photos || []).map(packImage))).filter(Boolean),
    });
  }
  const data = { app: 'recipe-box', version: 1, categoryVersion: CATEGORY_VERSION, exported_at: new Date().toISOString(), categories: state.categories, settings: { paper: state.settings.paper, theme: state.settings.theme }, recipes };
  return new Blob([JSON.stringify(data)], { type: 'application/json' });
}

export async function readBackup(file) {
  const text = await file.text();
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('That file isn’t a Recipe Box backup (it isn’t valid JSON).'); }
  if (data?.app !== 'recipe-box' || !Array.isArray(data.recipes)) throw new Error('That file isn’t a Recipe Box backup.');
  return data;
}

// mode: 'merge' (add new, update older copies) or 'replace' (wipe first)
export async function importBackup(data, mode, onProgress) {
  let added = 0, updated = 0, skipped = 0;
  if (mode === 'replace') {
    await rawDB.clear('recipes'); await rawDB.clear('images');
    state.recipes = [];
    if (data.categories?.length) await saveCategories(data.categories);
  } else if (data.categories?.length) {
    const cats = state.categories.map((c) => ({ ...c, subcategories: [...c.subcategories] }));
    for (const bc of data.categories) {
      const mine = cats.find((c) => c.id === bc.id);
      if (!mine) cats.push(bc);
      else for (const s of bc.subcategories || []) if (!mine.subcategories.some((x) => x.id === s.id)) mine.subcategories.push(s);
    }
    await saveCategories(cats);
  }
  const byId = new Map(state.recipes.map((r) => [r.id, r]));
  const out = [...state.recipes];
  for (let i = 0; i < data.recipes.length; i++) {
    onProgress?.(i / data.recipes.length);
    const br = data.recipes[i];
    if (!br?.title) { skipped++; continue; }
    const existing = byId.get(br.id);
    if (existing && (existing.updated_at || '') >= (br.updated_at || '')) { skipped++; continue; }
    const rec = {
      ...br,
      id: br.id || uid('r'),
      tags: br.tags || [], ingredients: br.ingredients || [], steps: br.steps || [],
      hero_image: await unpackImage(br.hero_image),
      original_photos: (await Promise.all((br.original_photos || []).map(unpackImage))).filter(Boolean),
    };
    await rawDB.put('recipes', rec);
    if (existing) { out[out.indexOf(existing)] = rec; updated++; } else { out.push(rec); added++; }
  }
  setState({ recipes: out });
  // a backup from before Bean Dishes moved under Mains gets the same move
  if ((data.categoryVersion || 1) < CATEGORY_VERSION) await runCategoryMigration();
  await saveSettings({ samplesLoaded: true });
  return { added, updated, skipped };
}
