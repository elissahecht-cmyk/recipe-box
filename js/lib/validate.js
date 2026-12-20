// Turns Claude's verbatim transcription into a recipe, and checks it.
// "The model reads; the code splits and checks."
//
//   ok            – nothing looks wrong
//   needs_review  – something should be looked at by you before saving (each flag says what)
//   incomplete    – part of the recipe isn't on these pages; never saved as a finished recipe
import { parseIngredientLine, toAppIngredient, quantityValue, UNIT_ALIASES } from './ingredients.js';

// Fractions whose glyph got lost: ½ → "12", ¾ → "34", 1½ → "112".
const LOST_FRACTIONS = ['12', '14', '34', '13', '23', '18', '38', '58', '78'];
// Units where "12" or "34" of them is almost never meant.
const SMALL_UNITS = new Set(['cup', 'tablespoon', 'teaspoon', 'pinch', 'dash', 'stick', 'clove']);

const SIDEBAR_RE = /^(?:helpful\s+)?(?:tips?|notes?|cook'?s note|make it [a-z]+|variations?|swaps?|substitutions?|serving suggestions?|did you know|chef'?s tip|storage)\b\s*[:!.-]?/i;
const MARKER_RE = /\b(?:page\s+(\d+)\s+of\s+(\d+)|recipe continues|continued on|continues on|see (?:next page|over|page \d+)|\(continued\)|cont(?:inued|'d)\.?\s*$|turn over|overleaf)/i;

export function detectFormat(data) {
  const url = data.footer_url || '';
  if (/wprm_print|\/wprm|recipe\/print|\/print\/\d+/i.test(url) || data.source_format === 'wprm_print') return 'wprm';
  return 'plain';
}

// Page markers say what's missing, e.g. "Page 1 of 2" with only page 1 seen.
export function missingPages(data, pagesSent = 1) {
  const seen = new Set(); let of = 0; let continues = false;
  for (const m of data.page_markers || []) {
    const p = String(m).match(/page\s+(\d+)\s+of\s+(\d+)/i);
    if (p) { seen.add(+p[1]); of = Math.max(of, +p[2]); } else if (MARKER_RE.test(m)) continues = true;
  }
  const missing = of && of <= 12 ? Array.from({ length: of }, (_, i) => i + 1).filter((n) => !seen.has(n)) : [];
  // "Page 1 of 2" printed on every page but only seen once, while two photos were sent: trust the photos
  if (missing.length && seen.size + missing.length <= pagesSent && seen.size < pagesSent) return { missing: [], of, continues: false };
  return { missing, of, continues: continues || !!data.continues };
}

function flag(level, code, message, where = null) { return { level, code, message, where }; }

// The checks. Each flag is {level: 'incomplete'|'review'|'info', code, message, where}.
export function validate(data, { pagesSent = 1 } = {}) {
  const flags = [];
  const mode = detectFormat(data);
  const groups = data.ingredient_groups || [];
  const lines = groups.flatMap((g, gi) => (g.lines || []).map((l, li) => ({ ...l, gi, li })));
  const steps = data.steps || [];

  // (c) truncation
  const pg = missingPages(data, pagesSent);
  if (pg.missing.length) flags.push(flag('incomplete', 'missing_page', `Page ${pg.missing.join(' and ')} of ${pg.of} is missing`, { pages: pg.missing }));
  else if (pg.continues) flags.push(flag('incomplete', 'continues', 'The page says the recipe continues on another page'));
  if (!lines.length) flags.push(flag('incomplete', 'no_ingredients', 'No ingredients were found'));
  if (!steps.length) flags.push(flag('incomplete', 'no_steps', 'No method steps were found'));
  // a step that stops mid-sentence at the end of the last page
  const last = steps[steps.length - 1];
  if (last && /(?:[,;:]|\b(?:the|a|an|and|or|to|of|with|until|into|in|on|for|then|about))$/i.test(last.raw.trim())) {
    flags.push(flag('incomplete', 'cut_off', `The last step stops mid-sentence: “…${last.raw.trim().split(/\s+/).slice(-5).join(' ')}”`, { step: steps.length - 1 }));
  }
  // step numbers that skip (1, 2, 4)
  const nums = steps.map((s) => parseInt(String(s.number || ''), 10)).filter((n) => !isNaN(n));
  for (let i = 1; i < nums.length; i++) {
    if (nums[i] > nums[i - 1] + 1) flags.push(flag('review', 'step_gap', `Step ${nums[i - 1] + 1} seems to be missing (goes from ${nums[i - 1]} to ${nums[i]})`, { step: i }));
  }

  // (d) lost fraction glyphs: "12 cup" is really "½ cup"
  for (const l of lines) {
    const p = parseIngredientLine(l.raw, { bold: l.bold, mode });
    if (!p.quantity || !p.unit || !SMALL_UNITS.has(p.unit)) continue;
    const q = p.quantity.replace(/\s/g, '');
    const lost = LOST_FRACTIONS.includes(q) || (/^\d{3}$/.test(q) && LOST_FRACTIONS.includes(q.slice(1)));
    if (lost) flags.push(flag('review', 'fraction', `“${l.raw}” — is ${q} really ${q.length === 3 ? `${q[0]} ${q[1]}/${q[2]}` : `${q[0]}/${q[1]}`}?`, { group: l.gi, line: l.li }));
  }

  // (a) two-column bleed: two amounts with units in one line
  const unitWords = Object.values(UNIT_ALIASES).flat().filter((u) => u.length > 1 && /^[a-z]/i.test(u)).map((u) => u.replace(/\./g, '\\.'));
  const second = new RegExp(`\\S\\s+(\\d+(?:\\s+\\d+/\\d+|/\\d+|[½⅓⅔¼¾⅛⅜⅝⅞])?)\\s*(?:${unitWords.join('|')})\\b`, 'i');
  for (const l of lines) {
    const m = l.raw.match(second);
    if (!m) continue;
    const before = l.raw.slice(0, m.index + 1);
    if (/(?:\(|\bor|\bplus|\+|\bto|\bx|\band|\bof|\babout|\bplus about|-)\s*$/i.test(before.trim() + ' ') || /\([^)]*$/.test(before)) continue;
    if (!/^\s*[\d½⅓⅔¼¾⅛⅜⅝⅞]/.test(l.raw)) continue;
    flags.push(flag('review', 'column_bleed', `“${l.raw}” looks like two ingredients run together (the two columns may have been mixed)`, { group: l.gi, line: l.li }));
  }
  // an ingredient line far longer than the rest is also a sign of joined columns
  if (groups.some((g) => g.column === 'left') && !groups.some((g) => g.column === 'right') && lines.length > 12) {
    flags.push(flag('info', 'one_column', 'Only the left column was found'));
  }

  // (e) sidebars that ended up as steps
  for (let i = 0; i < steps.length; i++) {
    if (SIDEBAR_RE.test(steps[i].raw.trim())) flags.push(flag('review', 'sidebar_in_steps', `Step ${i + 1} looks like a tip or side box, not a step: “${steps[i].raw.slice(0, 60)}”`, { step: i }));
  }

  // (b) bold on WPRM print-outs: the bold name should be in the line
  if (mode === 'wprm') {
    for (const l of lines) if (l.bold && !l.raw.toLowerCase().includes(String(l.bold).toLowerCase())) flags.push(flag('review', 'bold_mismatch', `The bold name “${l.bold}” isn't in “${l.raw}”`, { group: l.gi, line: l.li }));
  }

  // anything Claude couldn't read
  for (const l of lines) if (l.unclear || /\[\?\]/.test(l.raw)) flags.push(flag('review', 'unclear', `Couldn't read all of “${l.raw}”`, { group: l.gi, line: l.li }));
  steps.forEach((s, i) => { if (s.unclear || /\[\?\]/.test(s.raw)) flags.push(flag('review', 'unclear', `Couldn't read all of step ${i + 1}`, { step: i })); });
  if (!data.title || /\[\?\]/.test(data.title)) flags.push(flag('review', 'title', 'The title couldn’t be read'));
  for (const u of data.unreadable || []) flags.push(flag('review', 'unreadable', `Hard to read: ${u}`));

  // quantities that make no sense (a lost fraction with no unit, "0 eggs")
  for (const l of lines) {
    const p = parseIngredientLine(l.raw, { mode });
    const v = quantityValue(p.quantity);
    if (v === 0) flags.push(flag('review', 'zero', `“${l.raw}” has an amount of 0`, { group: l.gi, line: l.li }));
  }

  const status = flags.some((f) => f.level === 'incomplete') ? 'incomplete' : flags.some((f) => f.level === 'review') ? 'needs_review' : 'ok';
  return { status, flags, mode, missing: pg.missing, of: pg.of };
}

// How many things a reader got wrong, for choosing between two readings.
export function flagScore(v) {
  return v.flags.reduce((n, f) => n + (f.level === 'incomplete' ? 0 : f.level === 'review' ? (f.code === 'unreadable' ? 0.5 : 1) : 0), 0);
}

// Should a cheaper model's reading be checked by a stronger one? Only for
// problems a better reader could fix — a missing page can't be fixed by re-reading.
const FIXABLE = new Set(['fraction', 'column_bleed', 'unclear', 'unreadable', 'sidebar_in_steps', 'bold_mismatch', 'step_gap', 'title']);
export function worthEscalating(v) {
  return v.flags.some((f) => FIXABLE.has(f.code));
}

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

// Sidebars move out of the steps; everything becomes the app's recipe shape.
// The transcription itself is kept as `printed`, so the original wording is never lost.
export function toRecipe(data, verdict, { photos = [], source = 'photo', pdfText = false } = {}) {
  const mode = verdict?.mode || detectFormat(data);
  const ingredients = [];
  for (const g of data.ingredient_groups || []) {
    if (g.heading && clean(g.heading)) ingredients.push({ amount: '', unit: '', item: clean(g.heading).replace(/:$/, ''), heading: true });
    for (const l of g.lines || []) {
      const p = parseIngredientLine(l.raw, { bold: l.bold, mode });
      const a = toAppIngredient(p);
      ingredients.push({ amount: a.amount, unit: a.unit, item: a.item });
    }
  }
  const steps = []; const moved = [];
  (data.steps || []).forEach((s) => {
    const t = clean(s.raw);
    if (SIDEBAR_RE.test(t)) moved.push(t); else if (t) steps.push(t.replace(/^\d+[.)]\s+/, ''));
  });
  const tips = [...(data.tips || []), ...moved].map(clean).filter(Boolean);
  const variations = (data.variations || []).map(clean).filter(Boolean);
  const notes = [
    ...(data.notes || []).map(clean).filter(Boolean),
    ...(tips.length ? ['Tips:\n' + tips.map((t) => '• ' + t).join('\n')] : []),
    ...(variations.length ? ['Variations:\n' + variations.map((t) => '• ' + t).join('\n')] : []),
  ].join('\n\n');
  const times = (data.times || []).join(' · ');
  const prep = times.match(/prep(?:aration)?(?: time)?\s*:?\s*([^·|]+)/i)?.[1]?.trim() || null;
  const cook = times.match(/(?:cook|bake|baking|cooking)(?: time)?\s*:?\s*([^·|]+)/i)?.[1]?.trim() || null;
  return {
    title: clean(data.title).replace(/\s*\[\?\]\s*/g, ' ').trim() || '',
    author: clean(data.author) || '',
    servings: clean(data.yield).replace(/^(?:serves|servings|serving|yield|yields|makes)\s*:?\s*/i, '') || '',
    prep_time: prep, cook_time: cook,
    ingredients, steps, notes,
    tags: [], source, source_url: data.footer_url || '', original_photos: photos, hero_image: null,
    printed: printedCopy(data),
  };
}

// The verbatim transcription, trimmed to what's worth keeping with the recipe.
export function printedCopy(d) {
  return {
    title: d.title || '', author: d.author || null, yield: d.yield || null, times: d.times || [],
    ingredient_groups: (d.ingredient_groups || []).map((g) => ({ heading: g.heading || null, lines: (g.lines || []).map((l) => l.raw) })),
    steps: (d.steps || []).map((s) => (s.number ? `${s.number}. ` : '') + s.raw),
    notes: d.notes || [], tips: d.tips || [], variations: d.variations || [], footer_url: d.footer_url || null,
  };
}
