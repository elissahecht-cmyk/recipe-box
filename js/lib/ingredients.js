// Splits one printed ingredient line into quantity / unit / item / prep / note.
// Plain code, no model: the same line always gives the same answer, and the
// printed line itself is always kept in `raw`.
//
// The word lists come first so they are easy to read and extend.

// ---------- lexicons ----------

// Canonical unit → every spelling that means it. Matched longest first.
// "T" and "t" are matched case-sensitively (tablespoon / teaspoon).
export const UNIT_ALIASES = {
  cup: ['cups', 'cup', 'c.', 'c'],
  tablespoon: ['tablespoons', 'tablespoon', 'tbsps', 'tbsp.', 'tbsp', 'tbs.', 'tbs', 'tbl.', 'tbl', 'T.', 'T'],
  teaspoon: ['teaspoons', 'teaspoon', 'tsps', 'tsp.', 'tsp', 't.', 't'],
  'fluid ounce': ['fluid ounces', 'fluid ounce', 'fl. oz.', 'fl. oz', 'fl oz.', 'fl oz'],
  ounce: ['ounces', 'ounce', 'oz.', 'oz'],
  pound: ['pounds', 'pound', 'lbs.', 'lbs', 'lb.', 'lb', '#'],
  gram: ['grams', 'gram', 'g.', 'g', 'gr'],
  kilogram: ['kilograms', 'kilogram', 'kg.', 'kg'],
  milliliter: ['milliliters', 'millilitres', 'milliliter', 'millilitre', 'ml.', 'ml', 'mL'],
  liter: ['liters', 'litres', 'liter', 'litre', 'l.', 'l', 'L'],
  pint: ['pints', 'pint', 'pts.', 'pts', 'pt.', 'pt'],
  quart: ['quarts', 'quart', 'qts.', 'qts', 'qt.', 'qt'],
  gallon: ['gallons', 'gallon', 'gal.', 'gal'],
  clove: ['cloves', 'clove'],
  can: ['cans', 'can', 'tins', 'tin'],
  jar: ['jars', 'jar'],
  package: ['packages', 'package', 'pkgs.', 'pkgs', 'pkg.', 'pkg', 'packets', 'packet', 'envelopes', 'envelope'],
  stick: ['sticks', 'stick'],
  slice: ['slices', 'slice'],
  pinch: ['pinches', 'pinch'],
  dash: ['dashes', 'dash'],
  bunch: ['bunches', 'bunch'],
  sprig: ['sprigs', 'sprig'],
  head: ['heads', 'head'],
  handful: ['handfuls', 'handful'],
  piece: ['pieces', 'piece'],
  stalk: ['stalks', 'stalk', 'ribs', 'rib'],
  sheet: ['sheets', 'sheet'],
  bag: ['bags', 'bag'],
  box: ['boxes', 'box'],
  bottle: ['bottles', 'bottle'],
  container: ['containers', 'container', 'tubs', 'tub'],
  inch: ['inches', 'inch', 'in.'],
  drop: ['drops', 'drop'],
  splash: ['splashes', 'splash'],
  scoop: ['scoops', 'scoop'],
  knob: ['knobs', 'knob'],
  leaf: ['leaves', 'leaf'],
  fillet: ['fillets', 'fillet'],
};
const CASE_SENSITIVE = new Set(['T', 'T.', 't', 't.', 'L', 'mL', 'l', 'l.']);

// Words that describe how the ingredient is prepared. A comma part (or, in
// print-outs that drop the comma, the end of the line) starting with one of
// these is prep, not part of the item's name.
export const PREP_WORDS = [
  'chopped', 'diced', 'minced', 'sliced', 'grated', 'shredded', 'peeled', 'cored', 'seeded', 'deseeded', 'pitted',
  'halved', 'quartered', 'cubed', 'julienned', 'crushed', 'smashed', 'mashed', 'pureed', 'puréed', 'zested', 'juiced',
  'trimmed', 'rinsed', 'drained', 'patted', 'thawed', 'softened', 'melted', 'cooled', 'chilled', 'beaten', 'whisked',
  'sifted', 'toasted', 'roasted', 'cooked', 'packed', 'lightly', 'firmly', 'loosely', 'finely', 'thinly', 'roughly',
  'coarsely', 'freshly', 'cut', 'torn', 'broken', 'crumbled', 'separated', 'scrubbed', 'washed', 'stemmed', 'hulled',
  'deveined', 'shelled', 'skinned', 'boned', 'deboned', 'butterflied', 'cleaned', 'ground', 'squeezed', 'snipped',
  'room-temperature', 'warmed', 'heated', 'divided', 'sorted', 'soaked', 'reserved', 'quartered', 'spiralized',
];

// Phrases that start a note: amounts to adjust, serving use, optional items.
export const NOTE_LEADERS = [
  'to taste', 'or to taste', 'plus more', 'or more', 'plus extra', 'for serving', 'for garnish', 'to garnish', 'to serve',
  'for the', 'for dusting', 'for frying', 'for greasing', 'optional', 'if desired', 'if needed', 'as needed', 'divided',
  'at room temperature', 'room temperature', 'about', 'approximately', 'see note', 'see notes', 'such as', 'preferably',
  'homemade or', 'store-bought', 'or use', 'or substitute', 'you can', 'i use', 'we use',
];

// Words that stay with the item even though they come before it.
export const ITEM_DESCRIPTORS = ['large', 'small', 'medium', 'extra-large', 'jumbo', 'heaping', 'level', 'scant', 'generous', 'whole', 'fresh', 'dried'];

// ---------- quantity ----------
const VULGAR = { '½': '1/2', '⅓': '1/3', '⅔': '2/3', '¼': '1/4', '¾': '3/4', '⅕': '1/5', '⅖': '2/5', '⅗': '3/5', '⅘': '4/5', '⅙': '1/6', '⅚': '5/6', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8' };
const GLYPHS = Object.keys(VULGAR).join('');

export function normalizeQuantityText(s) {
  return String(s)
    .replace(new RegExp(`(\\d)\\s*([${GLYPHS}])`, 'g'), (_, d, f) => `${d} ${VULGAR[f]}`)
    .replace(new RegExp(`[${GLYPHS}]`, 'g'), (f) => VULGAR[f])
    .replace(/(\d)\s*[⁄∕]\s*(\d)/g, '$1/$2');
}

const NUM = '(?:\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+(?:[.,]\\d+)?)';
const QTY_RE = new RegExp(`^(${NUM})(?:\\s*(?:-|–|—|to|or)\\s*(${NUM}))?(?=[\\s(]|$|[a-zA-Z])`, 'i');

export function quantityValue(q) {
  if (q == null) return null;
  const s = String(q).trim();
  let m = s.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (m) return +m[1] + m[2] / m[3];
  m = s.match(/^(\d+)\/(\d+)$/);
  if (m) return m[1] / m[2];
  m = s.match(/^\d+(?:[.,]\d+)?$/);
  return m ? parseFloat(s.replace(',', '.')) : null;
}

// ---------- unit ----------
const ALIAS_LIST = Object.entries(UNIT_ALIASES).flatMap(([canon, list]) => list.map((a) => [a, canon])).sort((a, b) => b[0].length - a[0].length);
function matchUnit(s) {
  for (const [alias, canon] of ALIAS_LIST) {
    const head = s.slice(0, alias.length);
    const same = CASE_SENSITIVE.has(alias) ? head === alias : head.toLowerCase() === alias.toLowerCase();
    if (!same) continue;
    const next = s.charAt(alias.length);
    if (next && !/[\s,.)(]/.test(next) && !alias.endsWith('.')) continue;
    // a bare "c", "t" or "T" must be followed by a space and then a word ("1 t salt", not "1 tomato")
    if (alias.length === 1 && !/^\s+\S/.test(s.slice(1))) continue;
    return { text: alias, canon, rest: s.slice(alias.length).replace(/^\s*(?:of\s+)?/i, '') };
  }
  return null;
}

// ---------- prep / note ----------
const lower = (s) => s.toLowerCase().trim();
const startsWithAny = (s, list) => { const t = lower(s); return list.some((w) => t === w || t.startsWith(w + ' ') || t.startsWith(w + ',')); };
const isPrep = (s) => startsWithAny(s.replace(/^(?:and|then)\s+/i, ''), PREP_WORDS);
const isNote = (s) => startsWithAny(s, NOTE_LEADERS);

function joinText(a, b) { return [a, b].filter((x) => x && x.trim()).join(', ') || null; }

// "onion finely chopped" (print-outs that dropped the comma): peel prep words off the end.
function suffixScan(text) {
  const words = text.split(/\s+/);
  let cut = words.length;
  // walk back over a trailing note phrase first ("... to taste")
  for (let k = 1; k < words.length; k++) {
    if (isNote(words.slice(words.length - k).join(' '))) { cut = words.length - k; break; }
  }
  const note = cut < words.length ? words.slice(cut).join(' ') : null;
  let p = cut;
  while (p > 1 && PREP_WORDS.includes(lower(words[p - 1]).replace(/[,.;]$/, ''))) p--;
  // "cut into 1-inch pieces": a prep verb followed by its object
  if (p === cut) {
    const i = words.findIndex((w, j) => j > 0 && j < cut && ['cut', 'torn', 'broken'].includes(lower(w)));
    if (i > 0) p = i;
  }
  const prep = p < cut ? words.slice(p, cut).join(' ') : null;
  return { item: words.slice(0, p).join(' '), prep, note };
}

// ---------- the parser ----------
// options.bold: the part printed in bold (from the image), which settles where the item name ends.
// options.mode: 'wprm' for WP Recipe Maker print-outs: "amount unit name notes", often without commas.
export function parseIngredientLine(raw, { bold = null, mode = 'plain' } = {}) {
  const out = { raw: String(raw ?? ''), quantity: null, quantity_max: null, unit: null, unit_text: null, size: null, item: '', prep: null, note: null };
  let s = normalizeQuantityText(out.raw).replace(/^[\s•·*▢□☐◦‣\-–—]+/, '').replace(/\s+/g, ' ').trim();
  if (!s) return out;

  // trailing "(optional)" / "(about 2 cups)" → note
  let tailNote = null;
  const tail = s.match(/\s*\(([^()]{1,60})\)\s*$/);
  if (tail && s.length - tail[0].length > 3) { tailNote = tail[1].trim(); s = s.slice(0, s.length - tail[0].length).trim(); }

  // quantity (also "1-2", "1 to 2", "about 3")
  const about = s.match(/^(?:about|approx\.?|approximately|~)\s+/i);
  if (about) s = s.slice(about[0].length);
  const q = s.match(QTY_RE);
  if (q) {
    out.quantity = q[1].replace(/\s+/g, ' ').replace(',', '.');
    if (q[2]) out.quantity_max = q[2].replace(/\s+/g, ' ').replace(',', '.');
    s = s.slice(q[0].length).trim();
    // a size in brackets right after the number: "1 (14 oz) can"
    const sz = s.match(/^\(([^()]{1,30})\)\s*/);
    if (sz) { out.size = sz[1].trim(); s = s.slice(sz[0].length); }
    // "2x" multipliers and "1 15-ounce can"
    const u = matchUnit(s);
    if (u) { out.unit = u.canon; out.unit_text = u.text; s = u.rest.trim(); }
    else if (!out.size) {
      const dashed = s.match(/^(\d+(?:\.\d+)?[-\s](?:ounce|oz|gram|g|pound|lb|inch)\.?)\s+/i);
      if (dashed) {
        const after = matchUnit(s.slice(dashed[0].length));
        if (after) { out.size = dashed[1]; out.unit = after.canon; out.unit_text = after.text; s = after.rest.trim(); }
      }
    }
  } else if (about) {
    s = about[0] + s; // "about" with no number stays in the text
  }

  // what follows the amount and unit, exactly as printed
  Object.defineProperty(out, 'rest', { value: (s + (tail ? ' ' + tail[0].trim() : '')).trim(), enumerable: false });
  let item = s, prep = null, note = tailNote;

  // bold settles the item boundary
  const b = bold && String(bold).trim() ? normalizeQuantityText(String(bold)).replace(/\s+/g, ' ').trim() : null;
  const at = b ? s.toLowerCase().indexOf(b.toLowerCase()) : -1;
  if (b && at >= 0 && !(out.quantity && b.toLowerCase() === s.toLowerCase())) {
    const before = s.slice(0, at).trim();
    let after = s.slice(at + b.length).trim().replace(/^[,;:\-–—]\s*/, '');
    item = (before && !before.endsWith(',') ? before + ' ' : '') + b;
    if (after) {
      const parts = splitParts(after);
      for (const p of parts) { if (isNote(p) || (!isPrep(p) && mode === 'wprm')) note = joinText(note, p); else prep = joinText(prep, p); }
    }
  } else {
    // " - note" or " – note"
    const dash = item.match(/\s+[–—-]\s+(.+)$/);
    if (dash) { note = joinText(dash[1].trim(), note); item = item.slice(0, dash.index).trim(); }
    const parts = splitParts(item);
    item = parts.shift() || '';
    const rest = [];
    for (const p of parts) {
      if (isNote(p)) rest.push(['note', p]);
      else if (isPrep(p)) rest.push(['prep', p]);
      else if (!rest.length) item += ', ' + p; // "salt, pepper" - still the item
      else rest.push([rest[rest.length - 1][0], p]);
    }
    for (const [k, p] of rest) { if (k === 'note') note = joinText(note, p); else prep = joinText(prep, p); }
    if (mode === 'wprm' || !parts.length) {
      const sc = suffixScan(item);
      if (sc.prep || sc.note) {
        if (sc.item) { item = sc.item; prep = joinText(sc.prep, prep); note = joinText(sc.note, note); }
      }
    }
  }
  out.item = item.replace(/[,;]\s*$/, '').trim();
  out.prep = prep;
  out.note = note;
  return out;
}

function splitParts(s) {
  // split on commas that aren't inside brackets
  const out = []; let depth = 0, cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ',' && !depth) { if (cur.trim()) out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

// The app's ingredient shape ({amount, unit, item}) with the parts kept alongside.
// item is everything after the amount and unit, as printed, so nothing is lost.
export function toAppIngredient(p, heading = false) {
  if (heading) return { amount: '', unit: '', item: p.raw.trim(), heading: true };
  const amount = p.quantity ? (p.quantity_max ? `${p.quantity}–${p.quantity_max}` : p.quantity) : '';
  const unit = [p.size ? `(${p.size})` : '', p.unit_text || ''].filter(Boolean).join(' ');
  const printed = p.rest ?? [p.item, p.prep, p.note].filter(Boolean).join(', ');
  return { amount, unit, item: printed || p.raw.trim(), raw: p.raw };
}
