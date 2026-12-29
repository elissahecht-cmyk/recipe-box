// Sorting existing recipes into sections with Claude.
//
// Claude Sonnet 5.5 reads each recipe's title, ingredients and the start of its
// method, ten recipes per request, and answers which section the dish is built
// around, whether it's sure, and any second section it clearly also belongs in.
// Only a sure answer moves a recipe; anything else goes to Unsorted, with
// Claude's best guess kept as a one-tap suggestion. The only thing that ever
// changes on a recipe is its section.
import { claudeSettings, addSpend, explainError } from './claude.js';
import { state, rawDB, setSection, getCategory } from '../store.js';
import { UNSORTED } from '../defaults.js';

export const SORT_MODEL = 'claude-sonnet-5-5';
const PRICE = { input: 2 / 1e6, output: 10 / 1e6 }; // US$ per token
const BATCH = 10;
const PARALLEL = 2;

const HELP = {
  soup: 'soups, stews, chowders, chili, broths, bisques',
  salads: 'salads and slaws, including grain, bean and pasta salads',
  vegetables: 'dishes built around vegetables, whether a main or a side (roasted vegetables, gratins, potatoes, stuffed peppers, vegetable curries)',
  beans: 'dishes built around beans, lentils or chickpeas',
  tofu: 'dishes built around tofu, tempeh or seitan',
  pasta: 'pasta and noodle dishes',
  burgers: 'burgers of any kind (beef, turkey, salmon, veggie, bean)',
  meat: 'dishes built around meat or poultry: chicken, beef, pork, lamb, turkey, sausage',
  fish: 'dishes built around fish or shellfish',
  sauces: 'sauces, dressings, dips, condiments, marinades, spice blends',
};
export const sortSections = (categories = state.categories) => categories.filter((c) => c.id !== UNSORTED);

export function systemPrompt(categories = state.categories) {
  const list = sortSections(categories).map((c) => `- ${c.id}: ${c.name}${HELP[c.id] ? ` (${HELP[c.id]})` : ''}`).join('\n');
  return `You file a home cook's recipes into the sections of their recipe box.

Sections (answer with the id before the colon):
${list}

For each recipe:
1. section: the ONE section the dish is built around. A soup or stew goes in the soup section and a salad in salads, whatever is in them. A burger goes in burgers and a pasta or noodle dish in pasta. Otherwise judge by the main ingredient the dish is built around, not by garnishes or small amounts. If no section fits (desserts, baking, breakfast, drinks and the like), answer "none".
2. sure: true only if any cook would immediately agree. If the dish could reasonably go in two sections as its home, or the text is too thin to tell, answer false and still give your best guess as section.
3. also: other sections the recipe clearly ALSO belongs in, e.g. a carrot and avocado salad is salads, also vegetables; a white bean and kale soup is soup, also beans. Usually empty. At most two. Never repeat the section.
4. why: three to eight words.
Recipes are numbered; answer once for every number.`;
}

function schema(categories) {
  const ids = sortSections(categories).map((c) => c.id);
  return {
    type: 'object', additionalProperties: false, required: ['results'],
    properties: { results: { type: 'array', items: {
      type: 'object', additionalProperties: false, required: ['n', 'section', 'sure', 'also', 'why'],
      properties: {
        n: { type: 'integer' },
        section: { type: 'string', enum: [...ids, 'none'] },
        sure: { type: 'boolean' },
        also: { type: 'array', items: { type: 'string', enum: ids } },
        why: { type: 'string' },
      },
    } } },
  };
}

const clip = (s, n) => (s.length > n ? s.slice(0, n) + '…' : s);
export function recipeText(r, n) {
  const ings = (r.ingredients || []).filter((i) => i.item).map((i) => (i.heading ? `[${i.item}]` : [i.amount, i.unit, i.item].filter(Boolean).join(' '))).slice(0, 40).join('; ');
  const steps = (r.steps || []).map((x) => (typeof x === 'string' ? x : x?.text || '')).join(' ');
  return `#${n} ${r.title}\nIngredients: ${clip(ings, 900) || '(none)'}\nMethod: ${clip(steps, 600) || '(none)'}`;
}

// Rough cost before running: tokens ≈ characters ÷ 3.5; answers ≈ 70 tokens a recipe plus a little thinking.
export function estimate(recipes) {
  const batches = Math.ceil(recipes.length / BATCH);
  const sys = systemPrompt().length / 3.5 + 120;
  const inTok = batches * sys + recipes.reduce((t, r, i) => t + recipeText(r, i + 1).length / 3.5, 0);
  const outTok = recipes.length * 70 + batches * 250;
  const usd = inTok * PRICE.input + outTok * PRICE.output;
  return { usd, low: usd * 0.7, high: usd * 1.8, batches, perRecipe: recipes.length ? usd / recipes.length : 0 };
}

let sdk = null;
async function client(key) {
  sdk = sdk || (await import('../../vendor/anthropic-sdk.js'));
  return new sdk.Anthropic({ apiKey: key, dangerouslyAllowBrowser: true, maxRetries: 3, timeout: 120000 });
}

// One request for up to ten recipes. Returns {answers: Map(id -> answer), cost}.
export async function sortBatch(key, recipes, { signal } = {}) {
  const c = await client(key);
  const cats = state.categories;
  const params = {
    model: SORT_MODEL, max_tokens: 6000,
    system: systemPrompt(cats),
    output_config: { effort: 'low', format: { type: 'json_schema', schema: schema(cats) } },
    messages: [{ role: 'user', content: recipes.map((r, i) => recipeText(r, i + 1)).join('\n\n') }],
  };
  let msg;
  try {
    // if a safety check declines the request, the API retries it on another model
    msg = await c.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }, { signal });
  } catch (e) {
    if (e?.status !== 400 || /credit|billing/i.test(e?.message || '')) throw e;
    msg = await c.messages.create(params, { signal });
  }
  const cost = msg.usage.input_tokens * PRICE.input + msg.usage.output_tokens * PRICE.output;
  addSpend(cost);
  const answers = new Map();
  if (msg.stop_reason === 'refusal' || msg.stop_reason === 'max_tokens') return { answers, cost, problem: msg.stop_reason };
  let data;
  try { data = JSON.parse(msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('')); } catch { return { answers, cost, problem: 'bad_json' }; }
  for (const a of data.results || []) {
    const r = recipes[a.n - 1];
    if (r && !answers.has(r.id)) answers.set(r.id, a);
  }
  return { answers, cost };
}

// ---------- the run (resumable: what's done is saved after every request) ----------
export async function loadRun() { return (await rawDB.get('meta', 'sortRun'))?.value || null; }
async function saveRun(run) { await rawDB.put('meta', { key: 'sortRun', value: run }); }
export async function clearRun() { await rawDB.del('meta', 'sortRun'); }

// What a finished answer does to a recipe.
export function decide(a) {
  const valid = a && a.section !== 'none' && getCategory(a.section);
  const to = valid && a.sure ? a.section : UNSORTED;
  return {
    to,
    guess: valid && !a.sure ? a.section : null,
    also: (a?.also || []).filter((x) => x !== to && x !== a.section && getCategory(x)),
    why: a?.why || '',
    sure: !!(valid && a.sure),
  };
}

export async function startRun(ids) {
  const run = { at: new Date().toISOString(), model: SORT_MODEL, ids, done: {}, failed: [], cost: 0, finished: false };
  await saveRun(run);
  return run;
}

export async function continueRun(run, { onProgress = () => {}, signal } = {}) {
  const key = claudeSettings().key;
  if (!key) throw Object.assign(new Error('No Claude API key on this device'), { status: 401 });
  const todo = run.ids.filter((id) => !run.done[id] && state.recipes.some((r) => r.id === id));
  run.failed = [];
  const batches = [];
  for (let i = 0; i < todo.length; i += BATCH) batches.push(todo.slice(i, i + BATCH));
  let next = 0, stopError = null;
  const report = () => onProgress({ done: Object.keys(run.done).length, total: run.ids.length, cost: run.cost });
  report();
  const worker = async () => {
    while (next < batches.length && !stopError && !signal?.aborted) {
      const ids = batches[next++];
      const recipes = ids.map((id) => state.recipes.find((r) => r.id === id)).filter(Boolean);
      try {
        const { answers, cost } = await sortBatch(key, recipes, { signal });
        run.cost += cost;
        const moves = {};
        for (const r of recipes) {
          const a = answers.get(r.id);
          if (!a) { run.failed.push(r.id); continue; } // no answer: left where it is, can be tried again
          const d = decide(a);
          run.done[r.id] = { ...d, from: r.category, fromSub: r.subcategory || null, title: r.title };
          if (r.category !== d.to) (moves[d.to] = moves[d.to] || []).push(r.id);
        }
        for (const [to, list] of Object.entries(moves)) await setSection(list, to);
        await saveRun(run);
        report();
      } catch (e) {
        const ex = explainError(e);
        if (ex.kind === 'abort') return;
        if (['key', 'credit', 'offline'].includes(ex.kind)) { stopError = ex; return; }
        run.failed.push(...ids);
        await saveRun(run);
      }
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  run.finished = !stopError && !signal?.aborted;
  await saveRun(run);
  report();
  if (stopError) throw Object.assign(new Error(stopError.text), { explained: stopError });
  return run;
}

// Put every recipe from the run back where it was before the run.
export async function undoRun(run) {
  const back = {};
  for (const [id, d] of Object.entries(run.done)) {
    if (!getCategory(d.from)) continue;
    const k = d.from + '\n' + (d.fromSub || '');
    (back[k] = back[k] || []).push(id);
  }
  let n = 0;
  for (const [k, ids] of Object.entries(back)) { const [cat, sub] = k.split('\n'); n += await setSection(ids, cat, sub || null); }
  return n;
}
