// Printing. On a phone the quickest path to AirPrint or "Save to Files" is the
// share sheet with a ready-made PDF, so the PDF is made in the background ahead
// of time and handed over the moment Print is tapped. On a computer (or if the
// share sheet isn't available) the browser's own print dialog is used, with a
// clean print-only copy of the recipes.
import { state } from '../store.js';
import { makePdf, warmPdf } from './pdfexport.js';
export { warmPdf };
import { prettyAmount, formatMinutes } from './format.js';

const cache = new Map(); // key -> { promise, file, error }
const keyOf = (recipes) => recipes.map((r) => r.id + ':' + (r.updated_at || r.date_added || '')).join('|') + '|' + state.settings.paper;
const slugify = (s) => String(s || 'recipes').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'recipes';

export const isPhone = () => matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 820;
const canShareFiles = () => {
  try { return !!navigator.canShare?.({ files: [new File(['x'], 'x.pdf', { type: 'application/pdf' })] }); } catch { return false; }
};
export const printsViaShare = () => isPhone() && canShareFiles();

// Start making the PDF (once per version of these recipes).
// Quick printing leaves photos out: it's what makes it fast, and saves ink.
// (Make a cookbook / PDF options can still include them.)
// entry: { promise, file, error, progress: {label, p}, listen(fn), stop() }
export function preparePrint(recipes) {
  if (!recipes.length || !printsViaShare()) return null;
  const key = keyOf(recipes);
  let entry = cache.get(key);
  if (!entry) {
    const subs = new Set();
    const ctl = new AbortController();
    entry = { progress: { label: 'Getting ready…', p: 0 }, listen: (fn) => { subs.add(fn); return () => subs.delete(fn); }, stop: () => ctl.abort() };
    const title = recipes.length === 1 ? recipes[0].title : `${recipes.length} recipes`;
    entry.promise = makePdf({ recipes, categories: state.categories, title, includePhotos: false, dividers: false, plain: true, paper: state.settings.paper, signal: ctl.signal,
      onProgress: (label, p) => { entry.progress = { label, p }; subs.forEach((f) => f(entry.progress)); } })
      .then((blob) => { entry.file = new File([blob], slugify(title) + '.pdf', { type: 'application/pdf' }); entry.progress = { label: 'Ready', p: 1 }; subs.forEach((f) => f(entry.progress)); return entry.file; })
      .catch((e) => { entry.error = e; cache.delete(key); throw e; });
    cache.set(key, entry);
    if (cache.size > 6) cache.delete(cache.keys().next().value);
  }
  return entry;
}
export function readyFile(recipes) { return cache.get(keyOf(recipes))?.file || null; }

// Call straight from the tap. Returns 'shared' | 'cancelled' | 'printed' | 'waiting' | 'retry'.
// If the PDF is ready within about a second, the share sheet opens straight away
// (Safari only allows that shortly after a tap). Otherwise 'waiting': the caller
// shows progress and a "Print or save" button.
export async function printRecipes(recipes) {
  if (!printsViaShare()) { printHtml(recipes); return 'printed'; }
  let file = readyFile(recipes);
  if (!file) {
    const entry = preparePrint(recipes);
    file = await Promise.race([entry.promise.catch(() => null), new Promise((r) => setTimeout(() => r(null), 900))]);
    if (!file) return 'waiting';
  }
  return shareFile(file);
}
export async function shareFile(file) {
  try { await navigator.share({ files: [file], title: file.name.replace(/\.pdf$/, '') }); return 'shared'; }
  catch (e) {
    if (e.name === 'AbortError') return 'cancelled';
    // share refused (e.g. the tap "expired" while waiting): fall back to the print dialog
    return 'retry';
  }
}

// ---------- print-only HTML, for the browser's print dialog ----------
const esc = (t) => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
function recipeHtml(r) {
  const cat = state.categories.find((c) => c.id === r.category);
  const sub = cat?.subcategories?.find((x) => x.id === r.subcategory);
  const facts = [r.servings && `Serves ${esc(r.servings)}`, r.prep_time && `Prep ${formatMinutes(r.prep_time)}`, r.cook_time && `Cook ${formatMinutes(r.cook_time)}`].filter(Boolean).join('  ·  ');
  const ings = (r.ingredients || []).map((i) => (i.heading ? `<li class="h">${esc(i.item.replace(/:$/, ''))}</li>` : `<li><b>${esc([prettyAmount(i.amount), i.unit].filter(Boolean).join(' '))}</b> ${esc(i.item)}</li>`)).join('');
  const steps = (r.steps || []).map((s) => `<li>${esc(s)}</li>`).join('');
  let src = '';
  try { if (r.source_url) src = new URL(r.source_url).hostname.replace(/^www\./, ''); } catch { /* not a URL */ }
  return `<article class="pr-recipe">
    <div class="pr-cat">${esc(cat?.name || '')}${sub ? ' · ' + esc(sub.name) : ''}</div>
    <h1>${esc(r.title)}</h1>
    ${facts ? `<div class="pr-facts">${facts}</div>` : ''}
    <div class="pr-cols">
      <section class="pr-ing"><h2>Ingredients</h2><ul>${ings}</ul></section>
      <section class="pr-steps"><h2>Method</h2><ol>${steps}</ol>
        ${r.notes ? `<h2>Notes</h2><p class="pr-notes">${esc(r.notes)}</p>` : ''}</section>
    </div>
    ${src ? `<div class="pr-src">From ${esc(src)}</div>` : ''}
  </article>`;
}
export function printHtml(recipes) {
  document.getElementById('print-root')?.remove();
  const root = document.createElement('div');
  root.id = 'print-root';
  root.innerHTML = recipes.map(recipeHtml).join('');
  document.body.appendChild(root);
  document.body.classList.add('printing');
  const done = () => { document.body.classList.remove('printing'); root.remove(); removeEventListener('afterprint', done); };
  addEventListener('afterprint', done);
  setTimeout(() => window.print(), 30);
  setTimeout(() => { if (document.body.classList.contains('printing') && !matchMedia('print').matches) done(); }, 60000);
}
