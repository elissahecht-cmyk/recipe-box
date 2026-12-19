// This Week's Recipes: the recipes picked for this week. They stay in their own
// categories too; being in this list is just a mark on the recipe.
import { html, useState } from '../../vendor/preact-htm.js';
import { Icon } from '../icons.js';
import { useStore, inThisWeek, weekKey, lastWeek, setThisWeek, getRecipe, toast } from '../store.js';
import { TopBar, RecipeRow, Empty } from '../ui.js';
import { useRoute } from '../router.js';
import { sortRecipes } from '../lib/format.js';

const LONG = new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric', timeZone: 'UTC' });
const dayOf = (key, add = 0) => { const d = new Date(key + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + add); return d; };
export const weekLabel = (key) => `${LONG.format(dayOf(key))} – ${LONG.format(dayOf(key, 6))}`;

export function WeekView() {
  const s = useStore();
  const route = useRoute();
  const [showOlder, setShowOlder] = useState(false);
  const cur = weekKey();
  const list = sortRecipes(s.recipes.filter(inThisWeek));
  const prev = lastWeek();
  const older = Object.keys(s.history || {}).filter((k) => k < cur && k !== prev?.key).sort().reverse();

  const addBack = async (ids) => {
    let n = 0;
    for (const id of ids) { const r = getRecipe(id); if (r && !inThisWeek(r)) { await setThisWeek(id, true); n++; } }
    toast(n ? `Added ${n} recipe${n === 1 ? '' : 's'} back to this week` : 'They’re all already on this week’s list');
  };
  const PastWeek = ({ k, h, open }) => {
    const ids = h.ids || [];
    const missing = ids.filter((id) => !getRecipe(id));
    const here = ids.filter((id) => getRecipe(id));
    const notYet = here.filter((id) => !inThisWeek(getRecipe(id)));
    return html`<details class="past-week" open=${open}>
      <summary><b>${weekLabel(k)}</b><span>${ids.length} recipe${ids.length === 1 ? '' : 's'}</span></summary>
      ${notYet.length > 1 && html`<button class="btn ghost small" style="margin:4px 0 10px" onClick=${() => addBack(notYet)}><${Icon} name="calendarPlus" size=${16} /> Add all ${notYet.length} back to this week</button>`}
      <ul class="list">${here.map((id) => html`<${RecipeRow} key=${id} recipe=${getRecipe(id)} showCat />`)}</ul>
      ${missing.length > 0 && html`<p class="hint">Since deleted: ${missing.map((id) => h.titles?.[id] || 'a recipe').join(', ')}</p>`}
    </details>`;
  };

  return html`<main class="view">
    <${TopBar} title="This Week’s Recipes" sub=${weekLabel(cur)} />
    <p class="hint week-intro"><${Icon} name="calendar" size=${14} style="display:inline;vertical-align:-2px" /> Recipes you’re planning to cook. They stay in their own categories too. The list starts fresh every Saturday (Pacific time); what was on it is kept below.</p>
    ${list.length
      ? html`<ul class="list">${list.map((r) => html`<${RecipeRow} key=${r.id} recipe=${r} showCat />`)}</ul>`
      : html`<${Empty} icon="calendar" title="Nothing picked yet">Tap <b>For this week</b> on any recipe card, or on a recipe, to add it here.</${Empty}>`}

    ${prev && html`<div class="section-head" style="margin-top:28px"><h2>Last week</h2></div>
      <${PastWeek} k=${prev.key} h=${prev} open=${route.query.get('last') === '1' || !list.length} />`}

    ${older.length > 0 && html`<div class="section-head" style="margin-top:22px"><h2>Cooking history</h2>
        <button class="text-btn" onClick=${() => setShowOlder(!showOlder)}>${showOlder ? 'Hide' : `${older.length} earlier week${older.length === 1 ? '' : 's'}`}</button></div>
      ${showOlder && older.map((k) => html`<${PastWeek} k=${k} h=${s.history[k]} open=${false} />`)}`}
  </main>`;
}
