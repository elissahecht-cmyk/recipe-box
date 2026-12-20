// Golden tests for reading recipes: the ingredient splitter, the checks and the contract.
// Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseIngredientLine as P, toAppIngredient } from '../js/lib/ingredients.js';
import { validate, toRecipe, worthEscalating, flagScore, missingPages, detectFormat } from '../js/lib/validate.js';
import { TRANSCRIPTION, RESULT } from '../js/lib/contract.js';
import * as F from './fixtures.mjs';

const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, o[k]]));
const K = ['quantity', 'unit', 'item', 'prep', 'note'];
const codes = (v) => v.flags.map((f) => f.code);

// ---------- ingredient lines: [printed line, options, expected parts] ----------
const LINES = [
  ['1 ½ cups all-purpose flour, sifted', {}, { quantity: '1 1/2', unit: 'cup', item: 'all-purpose flour', prep: 'sifted', note: null }],
  ['½ teaspoon salt', {}, { quantity: '1/2', unit: 'teaspoon', item: 'salt', prep: null, note: null }],
  ['¾ cup sugar', {}, { quantity: '3/4', unit: 'cup', item: 'sugar', prep: null, note: null }],
  ['2 large eggs, at room temperature', {}, { quantity: '2', unit: null, item: 'large eggs', prep: null, note: 'at room temperature' }],
  ['Salt and pepper, to taste', {}, { quantity: null, unit: null, item: 'Salt and pepper', prep: null, note: 'to taste' }],
  ['2 tbsp butter (optional)', {}, { quantity: '2', unit: 'tablespoon', item: 'butter', prep: null, note: 'optional' }],
  ['1 T olive oil', {}, { quantity: '1', unit: 'tablespoon', item: 'olive oil', prep: null, note: null }],
  ['1 t baking soda', {}, { quantity: '1', unit: 'teaspoon', item: 'baking soda', prep: null, note: null }],
  ['1 tomato, diced', {}, { quantity: '1', unit: null, item: 'tomato', prep: 'diced', note: null }],
  ['2 carrots, peeled and cut into 1-inch pieces', {}, { quantity: '2', unit: null, item: 'carrots', prep: 'peeled and cut into 1-inch pieces', note: null }],
  ['1 cup butter, softened, plus more for the pan', {}, { quantity: '1', unit: 'cup', item: 'butter', prep: 'softened', note: 'plus more for the pan' }],
  ['salt, pepper', {}, { quantity: null, unit: null, item: 'salt, pepper', prep: null, note: null }],
  ['8 oz cream cheese', {}, { quantity: '8', unit: 'ounce', item: 'cream cheese', prep: null, note: null }],
  ['500 g plain flour', {}, { quantity: '500', unit: 'gram', item: 'plain flour', prep: null, note: null }],
  ['250 ml milk', {}, { quantity: '250', unit: 'milliliter', item: 'milk', prep: null, note: null }],
  ['1 lb ground beef', {}, { quantity: '1', unit: 'pound', item: 'ground beef', prep: null, note: null }],
  ['• 3 cloves garlic, minced', {}, { quantity: '3', unit: 'clove', item: 'garlic', prep: 'minced', note: null }],
  ['▢ 1 cup rice', {}, { quantity: '1', unit: 'cup', item: 'rice', prep: null, note: null }],
  ['1 onion finely chopped', {}, { quantity: '1', unit: null, item: 'onion', prep: 'finely chopped', note: null }],
  // WPRM print-outs: bold names settle where the item ends
  ['3 cloves garlic minced', { mode: 'wprm', bold: 'garlic' }, { quantity: '3', unit: 'clove', item: 'garlic', prep: 'minced', note: null }],
  ['1 cup chicken broth homemade or store-bought', { mode: 'wprm', bold: 'chicken broth' }, { quantity: '1', unit: 'cup', item: 'chicken broth', prep: null, note: 'homemade or store-bought' }],
  ['2 cups baby spinach packed', { mode: 'wprm', bold: 'baby spinach' }, { quantity: '2', unit: 'cup', item: 'baby spinach', prep: 'packed', note: null }],
  ['1 large red onion thinly sliced', { mode: 'wprm', bold: 'red onion' }, { quantity: '1', unit: null, item: 'large red onion', prep: 'thinly sliced', note: null }],
  ['1 tsp kosher salt or to taste', { mode: 'wprm', bold: 'kosher salt' }, { quantity: '1', unit: 'teaspoon', item: 'kosher salt', prep: null, note: 'or to taste' }],
  ['2 tbsp parsley chopped', { mode: 'wprm' }, { quantity: '2', unit: 'tablespoon', item: 'parsley', prep: 'chopped', note: null }],
];
for (const [line, opts, want] of LINES) {
  test(`splits “${line}”${opts.mode ? ' (print-out)' : ''}`, () => assert.deepEqual(pick(P(line, opts), K), want));
}

test('ranges keep both ends', () => { const p = P('1-2 tbsp honey'); assert.equal(p.quantity, '1'); assert.equal(p.quantity_max, '2'); });
test('"1 to 2" is a range too', () => { const p = P('1 to 2 cups water'); assert.equal(p.quantity_max, '2'); assert.equal(p.unit, 'cup'); });
test('a can size in brackets is kept as size', () => { const p = P('1 (14 oz) can diced tomatoes, drained'); assert.equal(p.size, '14 oz'); assert.equal(p.unit, 'can'); assert.equal(p.item, 'diced tomatoes'); assert.equal(p.prep, 'drained'); });
test('"1 15-ounce can" is size + unit', () => { const p = P('1 15-ounce can black beans, rinsed and drained'); assert.equal(p.size, '15-ounce'); assert.equal(p.unit, 'can'); assert.equal(p.item, 'black beans'); });
test('the printed line is always kept', () => { for (const [line, o] of LINES) assert.equal(P(line, o).raw, line); });
test('the app gets the item as printed, nothing dropped', () => assert.deepEqual(toAppIngredient(P('1 ½ cups flour, sifted')), { amount: '1 1/2', unit: 'cups', item: 'flour, sifted', raw: '1 ½ cups flour, sifted' }));
test('"1 tomato" is not read as 1 teaspoon', () => assert.equal(P('1 tomato').unit, null));

// ---------- checks ----------
test('a clean page is ok', () => { const v = validate(F.clean); assert.equal(v.status, 'ok', JSON.stringify(v.flags)); });
test('(c) "Page 1 of 2" alone is incomplete and names page 2', () => { const v = validate(F.wprmPage1); assert.equal(v.status, 'incomplete'); assert.deepEqual(v.missing, [2]); });
test('(c) a step cut off mid-sentence is flagged', () => assert.ok(codes(validate(F.wprmPage1)).includes('cut_off')));
test('(c) both pages together are not incomplete', () => assert.notEqual(validate(F.wprmBoth, { pagesSent: 2 }).status, 'incomplete'));
test('(c) "Page 1 of 2" printed on both of two photos counts as complete', () => assert.deepEqual(missingPages({ page_markers: ['Page 1 of 2'] }, 2).missing, []));
test('(c) "recipe continues" is incomplete', () => { const v = validate(F.continues); assert.equal(v.status, 'incomplete'); assert.ok(codes(v).includes('continues')); });
test('(c) no steps at all is incomplete', () => assert.equal(validate({ ...F.clean, steps: [] }).status, 'incomplete'));
test('(a) two ingredients in one line are flagged', () => { const v = validate(F.bleed); assert.equal(v.status, 'needs_review'); assert.equal(codes(v).filter((c) => c === 'column_bleed').length, 1); });
test('(a) "plus" and brackets are not bleed', () => assert.ok(!codes(validate({ ...F.clean, ingredient_groups: [{ heading: null, column: 'single', lines: [{ raw: '1 cup flour plus 2 tbsp', bold: null, unclear: false }, { raw: '1 can (14 oz) tomatoes', bold: null, unclear: false }] }] })).includes('column_bleed')));
test('(d) lost fraction glyphs are flagged: 12 cup, 34 tsp, 112 cups', () => { const v = validate(F.fractions); assert.equal(codes(v).filter((c) => c === 'fraction').length, 3); });
test('(d) "12 ounces" is a real amount, not flagged', () => assert.ok(!validate(F.fractions).flags.some((f) => f.message.includes('ounces'))));
test('(e) a tip box in the steps is flagged', () => assert.ok(codes(validate(F.sidebar)).includes('sidebar_in_steps')));
test('(e) and moved to the notes, out of the steps', () => { const r = toRecipe(F.sidebar, validate(F.sidebar)); assert.equal(r.steps.length, 2); assert.match(r.notes, /Helpful Tip/); });
test('(b) print-outs are detected from the footer address', () => assert.equal(detectFormat(F.wprmPage1), 'wprm'));
test('(b) print-out lines use the bold to split', () => { const r = toRecipe(F.wprmBoth, validate(F.wprmBoth, { pagesSent: 2 })); assert.deepEqual(r.ingredients[0], { amount: '3', unit: 'cloves', item: 'garlic minced' }); });
test('unclear words and skipped step numbers need review', () => { const v = validate(F.unclear); assert.equal(v.status, 'needs_review'); for (const c of ['unclear', 'unreadable', 'step_gap']) assert.ok(codes(v).includes(c), c); });

// ---------- choosing a model ----------
test('Opus is asked only for problems re-reading can fix', () => {
  assert.equal(worthEscalating(validate(F.clean)), false);
  assert.equal(worthEscalating(validate(F.continues)), false);
  assert.equal(worthEscalating(validate(F.fractions)), true);
  assert.equal(worthEscalating(validate(F.bleed)), true);
});
test('fewer problems scores lower', () => assert.ok(flagScore(validate(F.clean)) < flagScore(validate(F.unclear))));

// ---------- recipe shape ----------
test('headings become heading lines', () => { const r = toRecipe(F.bleed, validate(F.bleed)); assert.deepEqual(r.ingredients[0], { amount: '', unit: '', item: 'Dressing', heading: true }); });
test('the verbatim transcription is kept with the recipe', () => { const r = toRecipe(F.clean, validate(F.clean)); assert.equal(r.printed.ingredient_groups[0].lines[2], '1 ½ lb carrots, peeled and sliced'); assert.equal(r.printed.steps[0], '1. Heat the oil in a large pot over medium heat.'); });
test('"Serves 4" keeps just the 4', () => assert.equal(toRecipe(F.clean, validate(F.clean)).servings, '4'));
test('times are picked out of the printed labels', () => { const r = toRecipe(F.clean, validate(F.clean)); assert.equal(r.prep_time, '15 min'); assert.equal(r.cook_time, '30 min'); });

// ---------- the contract (JSON Schema 2020-12) ----------
function check(schema, v, path = '$', root = schema) {
  if (schema.$ref) return check(root.$defs[schema.$ref.split('/').pop()], v, path, root);
  const errs = [];
  if (schema.enum && !schema.enum.includes(v)) errs.push(`${path}: ${JSON.stringify(v)} not in enum`);
  const types = [].concat(schema.type || []);
  const tOf = (x) => (x === null ? 'null' : Array.isArray(x) ? 'array' : Number.isInteger(x) ? 'integer' : typeof x);
  if (types.length && !types.some((t) => t === tOf(v) || (t === 'number' && typeof v === 'number'))) errs.push(`${path}: is ${tOf(v)}, wants ${types}`);
  if (tOf(v) === 'object') {
    for (const r of schema.required || []) if (!(r in v)) errs.push(`${path}.${r} missing`);
    for (const [k, x] of Object.entries(v)) {
      if (schema.properties?.[k]) errs.push(...check(schema.properties[k], x, `${path}.${k}`, root));
      else if (schema.additionalProperties === false) errs.push(`${path}.${k} not allowed`);
    }
  }
  if (tOf(v) === 'array' && schema.items) v.forEach((x, i) => errs.push(...check(schema.items, x, `${path}[${i}]`, root)));
  return errs;
}
test('every fixture fits the transcription schema', () => { for (const [n, f] of Object.entries(F)) assert.deepEqual(check(TRANSCRIPTION, f), [], n); });
test('a full result fits the result schema', () => {
  const v = validate(F.wprmBoth, { pagesSent: 2 });
  const result = { status: v.status, flags: v.flags, models: ['claude-sonnet-5-5'], transcription: F.wprmBoth,
    ingredients: F.wprmBoth.ingredient_groups.map((g) => g.lines.map((l) => ({ ...P(l.raw, { bold: l.bold, mode: v.mode }) }))) };
  assert.deepEqual(check(RESULT, result), []);
});
test('the schema file matches the code', () => assert.deepEqual(JSON.parse(readFileSync(new URL('../schema/recipe-reading.schema.json', import.meta.url))), RESULT));
test('the schema stays within structured-output limits', () => {
  let unions = 0;
  const walk = (s) => { if (!s || typeof s !== 'object') return; if (Array.isArray(s.type) && s.type.length > 1) unions++; Object.values(s).forEach(walk); };
  walk(TRANSCRIPTION);
  assert.ok(unions <= 16, `${unions} union types`);
});
