// Moving a recipe box from its old categories to the new sections.
// Pure functions (no storage), so they can be tested on their own.
//
// A recipe moves straight across only when its old category or subcategory
// clearly names a new section (Soups → Soup, Mains › Pasta → Pasta,
// Sides › Vegetables → Vegetables). Everything else waits in Unsorted.
// Nothing about the recipe changes except its section (and its subcategory,
// which only stays when the whole old category moved across with it).
import { SECTIONS, UNSORTED, slug } from '../defaults.js';

const norm = (s) => String(s || '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();
const NAMES = {
  soup: ['soup', 'soups', 'stew', 'stews', 'soups and stews', 'chowder', 'chowders', 'chili'],
  salads: ['salad', 'salads', 'slaw', 'slaws'],
  vegetables: ['vegetable', 'vegetables', 'veggie', 'veggies', 'vegetable dishes', 'veg'],
  beans: ['bean', 'beans', 'bean dishes', 'legumes', 'lentils', 'beans and lentils'],
  tofu: ['tofu', 'tempeh', 'tofu and tempeh'],
  pasta: ['pasta', 'noodles', 'pasta and noodles'],
  burgers: ['burger', 'burgers'],
  meat: ['meat', 'meats', 'chicken', 'beef', 'pork', 'beef and pork', 'poultry', 'lamb', 'turkey', 'chicken and poultry'],
  fish: ['fish', 'seafood', 'fish and seafood', 'shellfish'],
  sauces: ['sauce', 'sauces', 'sauces and dressings', 'dressings', 'dressing', 'condiments', 'sauces and condiments'],
};
const BY_NAME = new Map(Object.entries(NAMES).flatMap(([id, names]) => names.map((n) => [n, id])));
export const sectionForName = (name) => BY_NAME.get(norm(name)) || null;

export const isNewLayout = (categories) => (categories || []).some((c) => c.id === UNSORTED);

// Plan the move. Returns {categories, moves: [{id, title, from, fromSub, to, toSub}]}.
export function planSwitch(oldCats, recipes) {
  const cats = SECTIONS.map((c) => ({ ...c, subcategories: [] }));
  const byId = new Map(cats.map((c) => [c.id, c]));
  // a whole old category that is a new section brings its subcategories along (Soups › Brothy → Soup › Brothy)
  const carried = new Map(); // old cat id -> {to, subs: Map(oldSubId -> newSubId)}
  for (const oc of oldCats || []) {
    const to = sectionForName(oc.name) || sectionForName(oc.id);
    if (!to) continue;
    const target = byId.get(to);
    const subs = new Map();
    for (const sc of oc.subcategories || []) {
      // all its subcategories come along (Burgers › Beef stays Burgers › Beef), except one that just
      // repeats the section's own name ("Sauces & Dressings › Sauces" under Sauces)
      if (norm(sc.name).replace(/s$/, '') === norm(target.name).replace(/s$/, '')) continue;
      let have = target.subcategories.find((x) => norm(x.name) === norm(sc.name));
      if (!have) {
        let id = sc.id || slug(sc.name);
        while (target.subcategories.some((x) => x.id === id)) id += '-2';
        have = { id, name: sc.name };
        target.subcategories.push(have);
      }
      subs.set(sc.id, have.id);
    }
    carried.set(oc.id, { to, subs });
  }
  const oldById = new Map((oldCats || []).map((c) => [c.id, c]));
  const moves = [];
  for (const r of recipes) {
    const oc = oldById.get(r.category);
    const osub = oc?.subcategories?.find((x) => x.id === r.subcategory);
    let to = UNSORTED, toSub = null;
    if (byId.has(r.category) && !oc) { to = r.category; toSub = r.subcategory || null; } // already a new section
    else if (oc && carried.has(oc.id)) {
      // the whole old category is a section, so it wins: Burgers › Beef stays a burger, Soups › Beans stays a soup
      const c = carried.get(oc.id);
      to = c.to; toSub = osub ? c.subs.get(osub.id) || null : null;
    } else if (osub) {
      to = sectionForName(osub.name) || UNSORTED; // Mains › Pasta → Pasta
    }
    moves.push({ id: r.id, title: r.title, from: oc?.name || r.category || '', fromSub: osub?.name || '', to, toSub });
  }
  return { categories: cats, moves };
}
