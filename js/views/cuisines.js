// Cuisine: where the food comes from (Italian, Thai…), separate from the category
// (what kind of dish it is). Browse by it, combine it with a category, manage the
// list, and tag recipes quickly.
import { html, useState, useMemo } from '../../vendor/preact-htm.js';
import { Icon } from '../icons.js';
import { state, useStore, saveCuisines, addCuisine, setCuisine, getCuisine, toast } from '../store.js';
import { TopBar, Empty, confirmDialog, catOf } from '../ui.js';
import { sortRecipes } from '../lib/format.js';
import { SortSelect, SortedList } from './browse.js';
import { guessCuisine } from '../lib/cuisine.js';
import { NO_CUISINE } from '../defaults.js';
import { go } from '../router.js';
import { openExport, startSelecting } from '../actions.js';

export const cuisineName = (id) => (id && id !== NO_CUISINE ? getCuisine(id)?.name || '' : '');
const realCuisine = (r) => (r.cuisine && r.cuisine !== NO_CUISINE && getCuisine(r.cuisine) ? r.cuisine : null);
// what the app would suggest for a recipe with no cuisine yet
export const suggestionFor = (r) => (realCuisine(r) || r.cuisine === NO_CUISINE ? null : (getCuisine(r.cuisine_suggestion) ? r.cuisine_suggestion : guessCuisine(r, state.cuisines)));

// ---------- Home: a row of cuisines ----------
export function CuisineStrip() {
  const s = useStore();
  const counts = useMemo(() => { const m = {}; for (const r of s.recipes) { const c = realCuisine(r); if (c) m[c] = (m[c] || 0) + 1; } return m; }, [s.recipes, s.cuisines]);
  const untagged = s.recipes.filter((r) => !r.cuisine).length;
  const used = s.cuisines.filter((c) => counts[c.id]);
  if (!s.recipes.length) return null;
  return html`<div class="section-head"><h2>Cuisines</h2><a href="#/more/cuisines">Edit</a></div>
    <div class="cuisine-strip">
      ${used.map((c) => html`<a class="cuisine-chip" href=${'#/cu/' + c.id}>${c.name} <span class="n">${counts[c.id]}</span></a>`)}
      ${untagged > 0 && html`<a class="cuisine-chip todo" href="#/more/cuisines/tag"><${Icon} name="tag" size=${14} /> ${untagged} without a cuisine</a>`}
    </div>`;
}

// ---------- #/cu/<id>?cat=<category>: one cuisine, optionally narrowed to one category ----------
export function CuisineView({ id, cat }) {
  const s = useStore();
  const cu = getCuisine(id);
  const [sort, setSort] = useState('az');
  if (!cu) return html`<main class="view"><${TopBar} title="Not found" /><${Empty} title="That cuisine is gone">It may have been deleted.</${Empty}></main>`;
  const inCu = s.recipes.filter((r) => r.cuisine === id);
  const cats = s.categories.filter((c) => inCu.some((r) => r.category === c.id));
  const list = sortRecipes(cat ? inCu.filter((r) => r.category === cat) : inCu, sort);
  const catObj = s.categories.find((c) => c.id === cat);
  const title = catObj ? `${cu.name} ${catObj.name.toLowerCase()}` : cu.name;
  return html`<main class="view">
    <${TopBar} back="/" right=${state.selecting ? null : html`<button class="text-btn" onClick=${startSelecting}>Select</button>`} />
    <div class="cat-hero cuisine-hero">
      <h1><span class="cat-icon"><${Icon} name="globe" size=${26} /></span>${cu.name}</h1>
      <p>${inCu.length} recipe${inCu.length === 1 ? '' : 's'}${inCu.filter((r) => r.is_favorite).length ? ` · ${inCu.filter((r) => r.is_favorite).length} favorite${inCu.filter((r) => r.is_favorite).length === 1 ? '' : 's'}` : ''}</p>
    </div>
    ${cats.length > 1 && html`<div class="chips">
      <button class=${'chip' + (!cat ? ' on' : '')} onClick=${() => go(`/cu/${id}`, { replace: true })}>All <span class="n">${inCu.length}</span></button>
      ${cats.map((c) => html`<button class=${'chip' + (cat === c.id ? ' on' : '')} style=${`--c:${c.color}`} onClick=${() => go(`/cu/${id}?cat=${c.id}`, { replace: true })}>${c.name} <span class="n">${inCu.filter((r) => r.category === c.id).length}</span></button>`)}
    </div>`}
    <div class="toolbar"><span>${catObj ? catObj.name : 'All'} · ${list.length}</span>
      <span style="display:flex;gap:10px;align-items:center">${list.length > 0 && html`<button class="text-btn" onClick=${() => openExport({ ids: list.map((r) => r.id), title: title, subtitle: '' })}><${Icon} name="printer" size=${16} /> Print</button>`}<${SortSelect} value=${sort} onChange=${setSort} /></span></div>
    ${list.length ? html`<${SortedList} list=${list} showCat=${!cat} />` : html`<${Empty} icon="globe" title=${`No ${title} recipes yet`}>
      <p>Give a recipe this cuisine on its edit screen, or tag several at once.</p>
      <a class="btn primary" href="#/more/cuisines/tag"><${Icon} name="tag" /> Tag recipes</a></${Empty}>`}
  </main>`;
}

// Chips to narrow a category to one cuisine (used in the category view).
export function CuisineFilter({ recipes, value, onChange }) {
  const s = useStore();
  const present = s.cuisines.filter((c) => recipes.some((r) => r.cuisine === c.id));
  if (!present.length) return null;
  return html`<div class="chips cuisine-filter" role="group" aria-label="Cuisine">
    <span class="chips-label"><${Icon} name="globe" size=${14} /></span>
    <button class=${'chip small' + (!value ? ' on' : '')} onClick=${() => onChange(null)}>Any cuisine</button>
    ${present.map((c) => html`<button class=${'chip small' + (value === c.id ? ' on' : '')} onClick=${() => onChange(value === c.id ? null : c.id)}>${c.name} <span class="n">${recipes.filter((r) => r.cuisine === c.id).length}</span></button>`)}
  </div>`;
}

// ---------- the recipe form: pick one, or none ----------
export function CuisinePicker({ value, suggested, hint, onChange }) {
  const s = useStore();
  const add = async () => {
    const name = await confirmDialog({ title: 'New cuisine', input: true, placeholder: 'e.g. Ethiopian', confirm: 'Add' });
    if (!name) return;
    const id = await addCuisine(name);
    if (id) { onChange(id); toast(`Added ${name}`); }
  };
  const v = value === NO_CUISINE ? null : value;
  return html`<div class="field"><span class="label">Cuisine <small>${suggested && v ? html`<span class="suggested">Suggested — tap another, or None, to change</span>` : 'optional'}</small></span>
    ${hint && !v && html`<button type="button" class="cuisine-hint" onClick=${() => onChange(hint)}><${Icon} name="wand" size=${14} /> Looks ${cuisineName(hint)} — tap to use</button>`}
    <div class="chip-pick cuisine-pick" role="radiogroup" aria-label="Cuisine">
      <button type="button" role="radio" aria-checked=${!v} class=${'cpick small' + (!v ? ' on' : '')} style="--c:var(--ink-2)" onClick=${() => onChange(null)}>None</button>
      ${s.cuisines.map((c) => html`<button type="button" role="radio" aria-checked=${v === c.id} class=${'cpick small' + (v === c.id ? ' on' : '') + (v === c.id && suggested ? ' guess' : '')} style="--c:#8A5CC4" onClick=${() => onChange(c.id)}>${c.name}</button>`)}
      <button type="button" class="cpick small add" onClick=${add}><${Icon} name="plus" size=${14} /> New cuisine</button>
    </div>
  </div>`;
}

// ---------- More → Cuisines: add, rename, reorder, delete ----------
export function CuisineManager() {
  const s = useStore();
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(null);
  const [name, setName] = useState('');
  const list = s.cuisines;
  const count = (id) => s.recipes.filter((r) => r.cuisine === id).length;
  const untagged = s.recipes.filter((r) => !r.cuisine).length;
  const add = async (e) => {
    e?.preventDefault();
    const n = draft.trim(); if (!n) return;
    if (list.some((x) => x.name.toLowerCase() === n.toLowerCase())) { toast(`${n} is already here`); return; }
    await addCuisine(n); setDraft('');
  };
  const move = (i, d) => { const j = i + d; if (j < 0 || j >= list.length) return; const next = [...list]; [next[i], next[j]] = [next[j], next[i]]; saveCuisines(next); };
  const rename = async (c) => {
    const n = name.trim(); setEditing(null);
    if (!n || n === c.name) return;
    if (list.some((x) => x.id !== c.id && x.name.toLowerCase() === n.toLowerCase())) { toast(`${n} is already here`); return; }
    await saveCuisines(list.map((x) => (x.id === c.id ? { ...x, name: n } : x))); // the id stays, so recipes keep it
  };
  const del = async (c) => {
    const n = count(c.id);
    let target = null;
    if (n) {
      target = await confirmDialog({
        title: `Delete ${c.name}?`, message: `${n} recipe${n === 1 ? ' has' : 's have'} this cuisine. What should ${n === 1 ? 'it' : 'they'} have instead?`,
        choices: [{ label: 'No cuisine (tag again later)', value: '__none' }, ...list.filter((x) => x.id !== c.id).map((x) => ({ label: `Change to ${x.name}`, value: x.id }))],
      });
      if (!target) return;
    } else if (!(await confirmDialog({ title: `Delete ${c.name}?`, confirm: 'Delete', danger: true }))) return;
    if (target) await setCuisine(s.recipes.filter((r) => r.cuisine === c.id).map((r) => r.id), target === '__none' ? null : target);
    await saveCuisines(list.filter((x) => x.id !== c.id));
    toast(`Deleted ${c.name}`);
  };
  return html`<main class="view no-tabs">
    <${TopBar} title="Cuisines" back="/more" />
    <p class="hint" style="margin:2px 4px 12px">Cuisine is where a dish comes from. It's separate from the category, so a recipe can be <b>Mains</b> and <b>Italian</b>, or <b>Soups</b> and <b>Thai</b>.</p>
    <a class="btn primary block" href="#/more/cuisines/tag" style="margin-bottom:16px"><${Icon} name="tag" /> Tag recipes without a cuisine${untagged ? ` (${untagged})` : ''}</a>
    <div class="subman" style="--c:#8A5CC4">
      <ul class="subman-list">
        ${list.map((c, i) => html`<li key=${c.id}>
          ${editing === c.id
            ? html`<form class="grow" onSubmit=${(e) => { e.preventDefault(); rename(c); }}><input class="input" value=${name} onInput=${(e) => setName(e.target.value)} onBlur=${() => rename(c)} ref=${(el) => el && !el.dataset.f && (el.dataset.f = 1, el.focus(), el.select())} aria-label="New name" /></form>`
            : html`<button class="grow subman-name" onClick=${() => { setEditing(c.id); setName(c.name); }} aria-label=${'Rename ' + c.name}>${c.name} <small>${count(c.id)}</small> <${Icon} name="pencil" size=${13} /></button>`}
          <button class="icon-btn" aria-label="Move up" disabled=${i === 0} onClick=${() => move(i, -1)}><${Icon} name="down" size=${18} style="transform:rotate(180deg)" /></button>
          <button class="icon-btn" aria-label="Move down" disabled=${i === list.length - 1} onClick=${() => move(i, 1)}><${Icon} name="down" size=${18} /></button>
          <button class="icon-btn danger" aria-label=${'Delete ' + c.name} onClick=${() => del(c)}><${Icon} name="trash" size=${18} /></button>
        </li>`)}
      </ul>
      <form class="subman-add" onSubmit=${add}>
        <input class="input" value=${draft} onInput=${(e) => setDraft(e.target.value)} placeholder="New cuisine, e.g. Ethiopian" enterkeyhint="done" />
        <button class="btn primary small" type="submit" disabled=${!draft.trim()}><${Icon} name="plus" size=${16} /> Add</button>
      </form>
    </div>
  </main>`;
}

// ---------- More → Cuisines → Tag: everything without a cuisine, tagged a tap at a time or in bulk ----------
export function CuisineTagger() {
  const s = useStore();
  const [picked, setPicked] = useState(new Set());
  const [showSkipped, setShowSkipped] = useState(false);
  const [bulk, setBulk] = useState('');
  const todo = useMemo(() => sortRecipes(s.recipes.filter((r) => !r.cuisine || (showSkipped && r.cuisine === NO_CUISINE))).map((r) => ({ r, guess: suggestionFor(r) })), [s.recipes, s.cuisines, showSkipped]);
  const skipped = s.recipes.filter((r) => r.cuisine === NO_CUISINE).length;
  const withGuess = todo.filter((x) => x.guess);
  const toggle = (id) => { const n = new Set(picked); n.has(id) ? n.delete(id) : n.add(id); setPicked(n); };
  const assign = async (ids, cu) => {
    const n = await setCuisine(ids, cu);
    const nm = cu === NO_CUISINE ? 'No particular cuisine' : cuisineName(cu);
    setPicked(new Set([...picked].filter((id) => !ids.includes(id))));
    toast(`${nm}: ${n} recipe${n === 1 ? '' : 's'}`, { action: { label: 'Undo', run: () => setCuisine(ids, null) } });
  };
  const acceptAll = async () => {
    if (!(await confirmDialog({ title: `Use all ${withGuess.length} suggestions?`, message: withGuess.map((x) => `${x.r.title} → ${cuisineName(x.guess)}`).slice(0, 12).join('\n') + (withGuess.length > 12 ? `\n…and ${withGuess.length - 12} more` : ''), confirm: 'Use them' }))) return;
    for (const cu of new Set(withGuess.map((x) => x.guess))) await setCuisine(withGuess.filter((x) => x.guess === cu).map((x) => x.r.id), cu);
    toast(`Tagged ${withGuess.length} recipes`);
  };
  const options = html`${s.cuisines.map((c) => html`<option value=${c.id}>${c.name}</option>`)}<option value=${NO_CUISINE}>No particular cuisine</option>`;
  return html`<main class="view no-tabs cuisine-tagger">
    <${TopBar} title="Tag cuisines" back="/more/cuisines" />
    ${!todo.length ? html`<${Empty} icon="check" title="Every recipe has a cuisine">
        ${skipped ? html`<p>${skipped} ${skipped === 1 ? 'is' : 'are'} marked “no particular cuisine”. <button class="text-btn" onClick=${() => setShowSkipped(true)}>Show ${skipped === 1 ? 'it' : 'them'}</button></p>` : ''}</${Empty}>`
    : html`
      <p class="hint" style="margin:2px 4px 10px">${todo.length} recipe${todo.length === 1 ? '' : 's'} without a cuisine. Tap a suggestion to use it, pick one from the list, or tick several and set them all at once. Nothing is tagged until you tap.</p>
      ${withGuess.length > 1 && html`<button class="btn ghost block" style="margin-bottom:10px" onClick=${acceptAll}><${Icon} name="wand" size=${18} /> Review and use all ${withGuess.length} suggestions</button>`}
      <ul class="tag-list">${todo.map(({ r, guess }) => html`<li key=${r.id} class=${picked.has(r.id) ? 'on' : ''}>
        <button class=${'check' + (picked.has(r.id) ? ' on' : '')} role="checkbox" aria-checked=${picked.has(r.id)} aria-label=${'Select ' + r.title} onClick=${() => toggle(r.id)}><${Icon} name="check" size=${15} stroke=${3} /></button>
        <div class="grow"><a class="tl-title" href=${'#/r/' + r.id}>${r.title}</a><small style=${`color:${catOf(r).color}`}>${catOf(r).name}${r.cuisine === NO_CUISINE ? ' · no particular cuisine' : ''}</small></div>
        <div class="tl-actions">
          ${guess && html`<button class="btn small guess-btn" onClick=${() => assign([r.id], guess)} title="Suggested from the title and ingredients">${cuisineName(guess)}?</button>`}
          <select class="tl-select" aria-label=${'Cuisine for ' + r.title} value="" onChange=${(e) => { const v = e.target.value; e.target.value = ''; if (v) assign([r.id], v); }}><option value="">${guess ? 'Other…' : 'Choose…'}</option>${options}</select>
        </div>
      </li>`)}</ul>
      ${skipped > 0 && !showSkipped && html`<p class="hint" style="text-align:center"><button class="text-btn" onClick=${() => setShowSkipped(true)}>Also show ${skipped} marked “no particular cuisine”</button></p>`}
      <div style="height:80px" />
      ${picked.size > 0 && html`<div class="bulk-bar">
        <b>${picked.size} selected</b>
        <select value=${bulk} onChange=${(e) => setBulk(e.target.value)} aria-label="Cuisine for the selected recipes"><option value="">Set cuisine…</option>${options}</select>
        <button class="btn primary small" disabled=${!bulk} onClick=${() => { assign([...picked], bulk); setBulk(''); }}>Apply</button>
        <button class="text-btn" onClick=${() => setPicked(new Set())}>Clear</button>
      </div>`}`}
  </main>`;
}
