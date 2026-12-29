// Helpers for ingredients, times, fractions, sorting and search.

const UNICODE_FRACTIONS = { '½': '1/2', '⅓': '1/3', '⅔': '2/3', '¼': '1/4', '¾': '3/4', '⅕': '1/5', '⅖': '2/5', '⅗': '3/5', '⅘': '4/5', '⅙': '1/6', '⅚': '5/6', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8' };
const PRETTY = Object.fromEntries(Object.entries(UNICODE_FRACTIONS).map(([k, v]) => [v, k]));

export function normalizeFractions(s) {
  return String(s)
    .replace(/(\d)\s*([½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])/g, (_, d, f) => `${d} ${UNICODE_FRACTIONS[f]}`)
    .replace(/[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]/g, (f) => UNICODE_FRACTIONS[f])
    .replace(/(\d)\s*⁄\s*(\d)/g, '$1/$2');
}

const UNITS = [
  'cups?', 'c\\.?', 'tablespoons?', 'tbsps?\\.?', 'tbs\\.?', 'tbl\\.?', 'T\\.?', 'teaspoons?', 'tsps?\\.?', 't\\.?',
  'ounces?', 'oz\\.?', 'fl\\.? oz\\.?', 'fluid ounces?', 'pounds?', 'lbs?\\.?', 'grams?', 'g', 'kilograms?', 'kg', 'mg',
  'milliliters?', 'millilitres?', 'ml', 'liters?', 'litres?', 'l', 'pints?', 'pts?\\.?', 'quarts?', 'qts?\\.?', 'gallons?', 'gal\\.?',
  'cloves?', 'cans?', 'jars?', 'packages?', 'pkgs?\\.?', 'packets?', 'sticks?', 'slices?', 'pinch(?:es)?', 'dash(?:es)?',
  'bunch(?:es)?', 'sprigs?', 'heads?', 'large heads?', 'handfuls?', 'pieces?', 'stalks?', 'ears?', 'shots?', 'drops?',
  'bottles?', 'boxes?', 'bags?', 'leaves', 'leaf', 'inch(?:es)?', 'scoops?', 'knobs?', 'sheets?', 'fillets?', 'strips?', 'splash(?:es)?',
];
const NUM = '(?:\\d+\\s+\\d+\\/\\d+|\\d+\\/\\d+|\\d+(?:[.,]\\d+)?)';
const AMOUNT_RE = new RegExp(`^((?:about|approx\\.?|~)?\\s*${NUM}(?:\\s*(?:-|–|—|to|or)\\s*${NUM})?)\\s*`, 'i');
const PAREN_RE = /^(\([^)]{1,30}\))\s*/;
const UNIT_RE = new RegExp(`^(${UNITS.join('|')})(?=\\s|$|\\.|,)\\.?\\s*(?:of\\s+)?`, 'i');

export function isHeadingLine(line) {
  const t = line.trim();
  if (!t) return false;
  if (/:$/.test(t) && t.length < 48 && !/^\d/.test(t)) return true;
  if (/^for the\b/i.test(t) && t.length < 48) return true;
  return false;
}

export function parseIngredient(line) {
  let s = normalizeFractions(String(line)).replace(/^[\s•·*▢□☐◦‣\-–—]+/, '').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  if (isHeadingLine(s)) return { amount: '', unit: '', item: s, heading: true };
  let amount = '', unit = '';
  const m = s.match(AMOUNT_RE);
  if (m) {
    amount = m[1].replace(/\s*(-|–|—)\s*/g, '–').replace(/\s+/g, ' ').trim();
    s = s.slice(m[0].length);
    const p = s.match(PAREN_RE);
    let paren = '';
    if (p) { paren = p[1]; s = s.slice(p[0].length); }
    const u = s.match(UNIT_RE);
    if (u) { unit = (paren ? paren + ' ' : '') + u[1]; s = s.slice(u[0].length); }
    else if (paren) s = paren + ' ' + s;
  }
  return { amount, unit, item: s.trim() };
}

export function ingredientToLine(ing) {
  if (!ing) return '';
  return [ing.amount, ing.unit, ing.item].filter(Boolean).join(' ').trim();
}

// "1 1/2" -> 1.5
export function amountToNumber(a) {
  const s = normalizeFractions(String(a || '')).trim();
  const m = s.match(/^(\d+)\s+(\d+)\/(\d+)/);
  if (m) return +m[1] + m[2] / m[3];
  const f = s.match(/^(\d+)\/(\d+)/);
  if (f) return f[1] / f[2];
  const n = s.match(/^\d+(?:[.,]\d+)?/);
  return n ? parseFloat(n[0].replace(',', '.')) : null;
}

const NICE = [[0, ''], [1 / 8, '1/8'], [1 / 4, '1/4'], [1 / 3, '1/3'], [3 / 8, '3/8'], [1 / 2, '1/2'], [5 / 8, '5/8'], [2 / 3, '2/3'], [3 / 4, '3/4'], [7 / 8, '7/8'], [1, '']];
export function numberToAmount(n) {
  if (n == null || isNaN(n)) return '';
  if (n >= 10) return String(Math.round(n));
  let whole = Math.floor(n);
  const frac = n - whole;
  let best = NICE[0], diff = 9;
  for (const c of NICE) { const d = Math.abs(c[0] - frac); if (d < diff) { diff = d; best = c; } }
  if (best[0] === 1) { whole += 1; best = NICE[0]; }
  if (diff > 0.07 && n < 10) return String(Math.round(n * 100) / 100);
  if (!best[1]) return String(whole);
  return whole ? `${whole} ${best[1]}` : best[1];
}

export function scaleAmount(amount, factor) {
  if (!amount || factor === 1) return amount;
  const parts = String(amount).split(/\s*–\s*/);
  const scaled = parts.map((p) => { const n = amountToNumber(p); return n == null ? p : numberToAmount(n * factor); });
  return scaled.join('–');
}

// "1 1/2" -> "1½" for display
export function prettyAmount(a) {
  if (!a) return '';
  return String(a).replace(/(\d+)\s+(\d\/\d)/g, (_, w, f) => (PRETTY[f] ? w + PRETTY[f] : `${w} ${f}`)).replace(/\b(\d\/\d)\b/g, (f) => PRETTY[f] || f);
}

export function servingsNumber(s) {
  const m = String(s || '').match(/\d+/);
  return m ? +m[0] : null;
}

// ISO 8601 duration (PT1H30M) or free text ("1 hr 20 min") -> minutes
export function parseDuration(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return Math.round(v);
  const s = String(v).trim();
  const iso = s.match(/^P(?:(\d+)D)?T?(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+)S)?$/i);
  if (iso && s.length > 1) return Math.round((+iso[1] || 0) * 1440 + (+iso[2] || 0) * 60 + (+iso[3] || 0) + (+iso[4] || 0) / 60) || null;
  let mins = 0, found = false;
  const h = s.match(/(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours)\b/i);
  const m = s.match(/(\d+)\s*(?:m|min|mins|minute|minutes)\b/i);
  if (h) { mins += parseFloat(h[1]) * 60; found = true; }
  if (m) { mins += +m[1]; found = true; }
  if (!found && /^\d+$/.test(s)) return +s;
  return found ? Math.round(mins) : null;
}

export function formatMinutes(m) {
  if (!m && m !== 0) return '';
  m = +m;
  if (!m) return '';
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h} hr ${r} min` : `${h} hr`;
}

export function totalTime(r) { return (+r.prep_time || 0) + (+r.cook_time || 0); }

// Favorites always first, then alphabetical.
export function sortRecipes(list, mode = 'az') {
  const by = {
    az: (a, b) => a.title.localeCompare(b.title),
    new: (a, b) => (b.date_added || '').localeCompare(a.date_added || ''),
    quick: (a, b) => (totalTime(a) || 9999) - (totalTime(b) || 9999),
  }[mode] || ((a, b) => a.title.localeCompare(b.title));
  return [...list].sort((a, b) => (b.is_favorite ? 1 : 0) - (a.is_favorite ? 1 : 0) || by(a, b));
}

export function searchRecipes(recipes, q, cuisines = [], categories = []) {
  const cuName = new Map(cuisines.map((c) => [c.id, c.name.toLowerCase()]));
  const catName = new Map(categories.map((c) => [c.id, c.name.toLowerCase()]));
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const scored = [];
  for (const r of recipes) {
    const title = r.title.toLowerCase();
    const tags = (r.tags || []).join(' ').toLowerCase();
    const ings = (r.ingredients || []).map((i) => i.item).join(' ').toLowerCase();
    const cu = cuName.get(r.cuisine) || '';
    const cat = catName.get(r.category) || '';
    let score = 0, ok = true;
    for (const t of terms) {
      let s = 0;
      if (title.includes(t)) s += title.startsWith(t) ? 12 : 8;
      if (tags.includes(t)) s += 5;
      if (cu && cu.includes(t)) s += 6;
      if (t.length > 2 && cat && cat.includes(t)) s += 2;
      if (ings.includes(t)) s += 3;
      if (!s) { ok = false; break; }
      score += s;
    }
    if (ok) scored.push({ r, score: score + (r.is_favorite ? 2 : 0) });
  }
  return scored.sort((a, b) => b.score - a.score || a.r.title.localeCompare(b.r.title)).map((x) => x.r);
}

// Which ingredients matched? Used to show "matches: garlic" in search results.
export function matchedIngredients(r, q) {
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  return (r.ingredients || []).filter((i) => !i.heading && terms.some((t) => i.item.toLowerCase().includes(t))).map((i) => i.item).slice(0, 2);
}

const CAT_HINTS = [
  // the new sections (checked first; a box only uses the ones it has)
  ['soup', /\b(soup|chowder|bisque|stew|broth|gazpacho|minestrone|pho|ramen soup|chili|pozole|gumbo)\b/i],
  ['salads', /\b(salad|slaw)\b/i],
  ['burgers', /\b(burgers?|sliders?)\b/i],
  ['pasta', /\b(pasta|spaghetti|linguine|penne|rigatoni|fettuccine|lasagna|macaroni|mac and cheese|orzo|gnocchi|noodles?|ramen|udon|soba|lo mein|pad thai|ziti|tortellini|ravioli|bucatini|orecchiette|pappardelle)\b/i],
  ['sauces', /\b(dressing|vinaigrette|sauce|salsa|pesto|aioli|gravy|marinade|chutney|relish|dip|hummus|condiment)\b/i],
  ['tofu', /\b(tofu|tempeh|seitan)\b/i],
  ['fish', /\b(salmon|tuna|cod|halibut|shrimp|prawns?|scallops?|fish|tilapia|trout|mussels|clams|crab|lobster|seafood|sea bass|snapper|mahi)\b/i],
  ['meat', /\b(chicken|beef|pork|lamb|steak|turkey|sausages?|bacon|meatballs?|meatloaf|brisket|ribs|carnitas|ham|chops?|duck)\b/i],
  ['beans', /\b(beans?|lentils?|chickpeas?|dal|dhal|black-eyed|cannellini|pinto|edamame)\b/i],
  ['vegetables', /\b(vegetables?|veggies?|cauliflower|broccoli|carrots?|potato(es)?|squash|eggplant|zucchini|greens|brussels|asparagus|mushrooms?|cabbage|beets?|kale|green beans|sweet potato(es)?|corn|peppers?|spinach)\b/i],
  ['soups', /\b(soup|chowder|bisque|stew|broth|gazpacho|minestrone|pho|ramen|chili)\b/i],
  ['salads', /\b(salad|slaw|vinaigrette salad)\b/i],
  ['drinks', /\b(latte|coffee|espresso|cocktail|smoothie|lemonade|tea|punch|spritz|margarita|martini|negroni|drink|shake|cider)\b/i],
  ['sauces-and-dressings', /\b(dressing|vinaigrette|sauce|salsa|pesto|aioli|gravy|marinade|chutney|relish|dip)\b/i],
  ['desserts', /\b(cake|cookie|brownie|pie|tart|pudding|ice cream|cobbler|crisp|crumble|cupcake|frosting|fudge|dessert|cheesecake|blondie|bars?)\b/i],
  ['breakfast', /\b(pancake|waffle|omelet|omelette|frittata|granola|oatmeal|breakfast|french toast|muffin|scone|hash)\b/i],
  ['breads', /\b(bread|focaccia|loaf|rolls?|buns?|biscuits?|bagel|sourdough|brioche|naan|pita|tortillas?)\b/i],
  ['sides', /\b(roasted|mashed|gratin|side|fries|pilaf|slaw|glazed carrots|green beans)\b/i],
];
export function guessCategory(r, categories) {
  const text = [r.title, ...(r.tags || []), r._keywords || ''].join(' ');
  const ids = new Set(categories.map((c) => c.id));
  for (const [id, re] of CAT_HINTS) if (ids.has(id) && re.test(text)) return id;
  if (ids.has('unsorted')) return 'unsorted'; // no clear section: it waits in Unsorted
  // old layout: beans, lentils and tofu main dishes live under Mains (Beans / Tofu)
  return ids.has('mains') ? 'mains' : categories[0]?.id;
}
export function guessSubcategory(r, cat) {
  if (!cat) return null;
  const text = [r.title, ...(r.tags || [])].join(' ').toLowerCase();
  const has = (id) => (cat.subcategories || []).some((x) => x.id === id);
  if (/\b(tofu|tempeh)\b/.test(text) && has('tofu')) return 'tofu';
  if (/\b(beans?|lentils?|chickpeas?|dal|dhal|black-eyed|cannellini|pinto)\b/.test(text) && has('beans')) return 'beans';
  for (const s of cat.subcategories || []) {
    const words = s.name.toLowerCase().split(/[\s&,]+/).filter((w) => w.length > 2).map((w) => w.replace(/s$/, ''));
    if (words.some((w) => text.includes(w))) return s.id;
  }
  return null;
}

export function domainOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

export function cleanText(s) {
  if (s == null) return '';
  const el = document.createElement('textarea');
  el.innerHTML = String(s).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, ' ');
  return el.value.replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').trim();
}
