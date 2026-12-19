// Subcategories of one category: add, rename, reorder and delete, in one place.
import { html, useState } from '../../vendor/preact-htm.js';
import { Icon } from '../icons.js';
import { useStore, saveCategories, reassignRecipes, addSubcategory, toast } from '../store.js';
import { confirmDialog } from '../ui.js';

export function SubcategoryManager({ catId }) {
  const s = useStore();
  const cat = s.categories.find((c) => c.id === catId);
  const [draft, setDraft] = useState('');
  const [editing, setEditing] = useState(null); // sub id being renamed
  const [name, setName] = useState('');
  if (!cat) return null;
  const subs = cat.subcategories || [];
  const count = (sid) => s.recipes.filter((r) => r.category === catId && r.subcategory === sid).length;
  const put = (next) => saveCategories(s.categories.map((c) => (c.id === catId ? { ...c, subcategories: next } : c)));

  const add = async (e) => {
    e?.preventDefault();
    const n = draft.trim(); if (!n) return;
    if (subs.some((x) => x.name.toLowerCase() === n.toLowerCase())) { toast(`${n} is already here`); return; }
    await addSubcategory(catId, n); setDraft('');
  };
  const move = (i, d) => { const j = i + d; if (j < 0 || j >= subs.length) return; const next = [...subs]; [next[i], next[j]] = [next[j], next[i]]; put(next); };
  const rename = async (sc) => {
    const n = name.trim(); setEditing(null);
    if (!n || n === sc.name) return;
    await put(subs.map((x) => (x.id === sc.id ? { ...x, name: n } : x))); // the id stays, so recipes stay filed
  };
  const del = async (sc) => {
    const n = count(sc.id);
    let target = null;
    if (n) {
      target = await confirmDialog({
        title: `Delete ${sc.name}?`, message: `It has ${n} recipe${n === 1 ? '' : 's'}. Where should ${n === 1 ? 'it' : 'they'} go?`,
        choices: [...subs.filter((x) => x.id !== sc.id).map((x) => ({ label: `Move to ${x.name}`, value: x.id })), { label: `Keep in ${cat.name}, no subcategory`, value: '__none' }],
      });
      if (!target) return;
    } else if (!(await confirmDialog({ title: `Delete ${sc.name}?`, confirm: 'Delete', danger: true }))) return;
    if (target) await reassignRecipes(catId, sc.id, catId, target === '__none' ? null : target);
    await put(subs.filter((x) => x.id !== sc.id));
    toast(`Deleted ${sc.name}`);
  };

  return html`<div class="subman" style=${`--c:${cat.color}`}>
    ${!subs.length && html`<p class="hint">No subcategories yet — add one below.</p>`}
    <ul class="subman-list">
      ${subs.map((sc, i) => html`<li key=${sc.id}>
        ${editing === sc.id
          ? html`<form class="grow" onSubmit=${(e) => { e.preventDefault(); rename(sc); }}><input class="input" value=${name} onInput=${(e) => setName(e.target.value)} onBlur=${() => rename(sc)} ref=${(el) => el && !el.dataset.f && (el.dataset.f = 1, el.focus(), el.select())} aria-label="New name" /></form>`
          : html`<button class="grow subman-name" onClick=${() => { setEditing(sc.id); setName(sc.name); }} aria-label=${'Rename ' + sc.name}>${sc.name} <small>${count(sc.id)}</small> <${Icon} name="pencil" size=${13} /></button>`}
        <button class="icon-btn" aria-label="Move up" disabled=${i === 0} onClick=${() => move(i, -1)}><${Icon} name="down" size=${18} style="transform:rotate(180deg)" /></button>
        <button class="icon-btn" aria-label="Move down" disabled=${i === subs.length - 1} onClick=${() => move(i, 1)}><${Icon} name="down" size=${18} /></button>
        <button class="icon-btn danger" aria-label=${'Delete ' + sc.name} onClick=${() => del(sc)}><${Icon} name="trash" size=${18} /></button>
      </li>`)}
    </ul>
    <form class="subman-add" onSubmit=${add}>
      <input class="input" value=${draft} onInput=${(e) => setDraft(e.target.value)} placeholder=${`New subcategory in ${cat.name}`} enterkeyhint="done" />
      <button class="btn primary small" type="submit" disabled=${!draft.trim()}><${Icon} name="plus" size=${16} /> Add</button>
    </form>
  </div>`;
}
