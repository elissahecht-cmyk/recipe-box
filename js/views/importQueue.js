import { html, useState, useEffect, useMemo } from '../../vendor/preact-htm.js';
import { Icon } from '../icons.js';
import { state, useStore, toast } from '../store.js';
import { TopBar, Empty, confirmDialog } from '../ui.js';
import { go } from '../router.js';
import { setDraft, setQueue, drafts } from '../drafts.js';
import { hasLocalProxy } from '../lib/fetching.js';
import {
  loadQueue, findUrls, addUrls, retryItem, retryFailed, removeItem, clearImported,
  fixWithPaste, setItemPlace, draftFor, queueCounts, getItem, addPageToItem, mergeWithNext, canMerge,
} from '../lib/queue.js';
import { saveImage } from '../store.js';
import { readByLabel } from '../lib/claude.js';

// ---------- choosing a category ----------
// Chips for the whole batch. value = {category, subcategory}; '' category = let the app guess.
export function PlacePicker({ value, onChange, allowGuess = true }) {
  const s = useStore();
  const cat = s.categories.find((c) => c.id === value.category);
  return html`<div class="place-pick">
    <div class="chip-pick" role="radiogroup" aria-label="Category">
      ${allowGuess && html`<button type="button" role="radio" aria-checked=${!value.category} class=${'cpick' + (!value.category ? ' on' : '')} style="--c:var(--ink-2)" onClick=${() => onChange({ category: '', subcategory: null })}><${Icon} name="wand" size=${16} /> Guess for each</button>`}
      ${s.categories.map((c, i) => html`<button type="button" role="radio" aria-checked=${value.category === c.id} class=${'cpick' + (value.category === c.id ? ' on' : '')} style=${`--c:${c.color}`} onClick=${() => onChange({ category: c.id, subcategory: null })} title=${i < 9 ? `Alt+${i + 1}` : ''}>
        <${Icon} name=${c.icon} size=${16} /> ${c.name}</button>`)}
    </div>
    ${cat?.subcategories?.length > 0 && html`<div class="chip-pick sub" role="radiogroup" aria-label="Subcategory">
      ${cat.subcategories.map((x) => html`<button type="button" role="radio" aria-checked=${value.subcategory === x.id} class=${'cpick small' + (value.subcategory === x.id ? ' on' : '')} style=${`--c:${cat.color}`} onClick=${() => onChange({ category: cat.id, subcategory: value.subcategory === x.id ? null : x.id })}>${x.name}</button>`)}
    </div>`}
  </div>`;
}

// A compact menu for one item: "Mains › Beans"
export function PlaceSelect({ category, subcategory, onChange, guess = false, label = 'Category' }) {
  const s = useStore();
  const v = category ? `${category}|${subcategory || ''}` : '|';
  return html`<select class="place-select" aria-label=${label} value=${v} onChange=${(e) => { const [c, sub] = e.target.value.split('|'); onChange(c, sub || null); }}>
    ${guess && html`<option value="|">Guess the category</option>`}
    ${s.categories.map((c) => html`<optgroup label=${c.name}>
      <option value=${`${c.id}|`}>${c.name}</option>
      ${(c.subcategories || []).map((x) => html`<option value=${`${c.id}|${x.id}`}>${c.name} › ${x.name}</option>`)}
    </optgroup>`)}
  </select>`;
}

export function placeName(categoryId, subId) {
  const c = state.categories.find((x) => x.id === categoryId);
  if (!c) return '';
  const sub = c.subcategories?.find((x) => x.id === subId);
  return sub ? `${c.name} › ${sub.name}` : c.name;
}

// ---------- the "several links" form ----------
export function BulkUrlForm({ onStarted, initial = '' }) {
  const [text, setText] = useState(initial);
  const [place, setPlace] = useState({ category: '', subcategory: null });
  const urls = useMemo(() => findUrls(text), [text]);
  const start = async () => {
    if (!urls.length) return;
    const { added, repeats } = await addUrls(urls, place);
    setText('');
    if (repeats) toast(`${repeats} link${repeats === 1 ? ' was' : 's were'} already on the list`);
    onStarted?.(added);
  };
  return html`<div class="bulk-form">
    <label class="field"><span class="label">Recipe links</span>
      <textarea class="textarea bulk-box" placeholder=${'Paste as many links as you like — one per line, or separated by commas or spaces'} value=${text}
        autocapitalize="off" autocorrect="off" spellcheck=${false}
        onInput=${(e) => setText(e.target.value)}
        onKeyDown=${(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); start(); } }} />
    </label>
    <p class="hint bulk-count">${urls.length ? html`<b>${urls.length} link${urls.length === 1 ? '' : 's'}</b> found${text.trim() && findUrls(text).length < text.trim().split(/[\s,;]+/).filter(Boolean).length ? ' (anything that isn’t a link is ignored)' : ''}` : 'No links yet'}</p>
    <div class="field"><span class="label">Put them in</span>
      <${PlacePicker} value=${place} onChange=${setPlace} />
      <p class="hint" style="margin-top:6px">You can change any single recipe afterwards.</p>
    </div>
    <button class="btn primary block" disabled=${!urls.length} onClick=${start}><${Icon} name="download" size=${18} /> Import ${urls.length || ''} link${urls.length === 1 ? '' : 's'}</button>
  </div>`;
}

// ---------- the live list ----------
const STATUS = {
  pending: { label: 'Waiting', icon: 'clock' },
  reading: { label: 'Reading…', icon: 'clock' },
  imported: { label: 'Imported', icon: 'check' },
  review: { label: 'Needs review', icon: 'eye' },
  incomplete: { label: 'Page missing', icon: 'layers' },
  failed: { label: 'Failed', icon: 'x' },
};

export async function openReview(id, { back = '/add/queue' } = {}) {
  const d = await draftFor(id);
  if (!d) return;
  // the other items waiting for review come next, so "Save & next" walks through them
  const rest = (state.importQueue || []).filter((it) => it.status === 'review' && it.id !== id).map((it) => it.id);
  setQueue(rest, async () => {
    const next = drafts.queue.shift();
    const nd = next && getItem(next)?.status === 'review' ? await draftFor(next) : null;
    if (nd) { setDraft(nd); go('/review?q=' + next, { replace: true }); } else { setDraft(null); go(back, { replace: true }); }
  });
  drafts.queueTotal = rest.length + 1;
  drafts.queueBack = back;
  setDraft(d);
  go('/review?q=' + id);
}

function FixPanel({ item }) {
  const [paste, setPaste] = useState('');
  const fromClipboard = async () => {
    try { const t = await navigator.clipboard.readText(); if (t) { setPaste(t); } else toast('Clipboard is empty'); } catch { toast('Long-press the box and choose Paste'); }
  };
  const typeIt = async () => {
    const d = await draftFor(item.id);
    setDraft({ ...d, title: d.title || '' });
    setQueue([], null);
    drafts.queueBack = '/add/queue';
    go('/review?q=' + item.id);
  };
  return html`<div class="fix-panel">
    ${item.reason === 'blocked' && html`<p>The site turned the app away (most recipe sites do this to apps running in a browser). To fix it: open the link in Safari, tap your <b>Recipe Grabber</b> bookmark, then paste here. <a class="text-btn" style="padding:0" href="#/more/about?grabber=1">Set up the bookmark</a></p>`}
    ${item.reason === 'norecipe' && html`<p>The page had no recipe the app could see. Copy the recipe text from the page and paste it here, or type it in.</p>`}
    ${item.reason === 'error' && html`<p>Try again — if it keeps failing, open the link to check it still works.</p>`}
    <textarea class="textarea" rows="3" placeholder="Paste a Recipe Grabber copy, or the recipe text" value=${paste} onInput=${(e) => setPaste(e.target.value)} />
    <div class="btn-row wrap">
      <button class="btn ghost small" onClick=${fromClipboard}><${Icon} name="clipboard" size=${16} /> Paste</button>
      <button class="btn primary small" disabled=${!paste.trim()} onClick=${() => fixWithPaste(item.id, paste)}>Use this</button>
      <button class="btn ghost small" onClick=${() => retryItem(item.id)}><${Icon} name="rotate" size=${16} /> Try again</button>
      <button class="btn ghost small" onClick=${typeIt}><${Icon} name="pencil" size=${16} /> Type it in</button>
      ${item.url && html`<a class="btn ghost small" href=${item.url} target="_blank" rel="noopener noreferrer"><${Icon} name="link" size=${16} /> Open link</a>`}
    </div>
  </div>`;
}

// Pick (or take) the missing page for an incomplete item.
function pickPage(camera) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/*'; input.multiple = !camera; if (camera) input.capture = 'environment';
    input.style.display = 'none';
    input.onchange = () => { resolve([...input.files]); input.remove(); };
    input.addEventListener('cancel', () => { resolve([]); input.remove(); });
    document.body.appendChild(input); input.click();
  });
}
async function addPage(item, camera) {
  const files = await pickPage(camera);
  if (!files.length) return;
  const ids = [];
  for (const f of files) ids.push(await saveImage(f));
  await addPageToItem(item.id, ids);
  toast('Reading it again with the new page…');
}

function QueueRow({ item, open, onToggle }) {
  const st = STATUS[item.status] || STATUS.pending;
  const remove = async () => {
    if (['failed', 'review', 'incomplete'].includes(item.status)) {
      const ok = await confirmDialog({ title: 'Take this off the list?', message: item.status === 'failed' ? 'It hasn’t been imported. The link will be forgotten.' : 'It hasn’t been saved to your box yet.', confirm: 'Remove', danger: true });
      if (!ok) return;
    }
    removeItem(item.id);
  };
  const title = item.title || item.name || item.url;
  return html`<li class=${'q-row s-' + item.status + (open ? ' open' : '')} data-status=${item.status}>
    <div class="q-main">
      <span class="q-ic" title=${st.label}>${item.status === 'reading' ? html`<span class="mini-spin" />` : html`<${Icon} name=${item.kind === 'url' || !item.kind ? st.icon : st.icon} size=${16} stroke=${2.4} />`}</span>
      <div class="q-text">
        <b class="q-title">${title}</b>
        <small class="q-sub">${item.url ? html`<span class="q-url">${item.url.replace(/^https?:\/\/(www\.)?/, '')}</span>` : item.name}</small>
        <small class="q-status"><span class="q-badge">${st.label}</span>${item.note ? ' · ' + item.note : ''}</small>
      </div>
      <div class="q-actions">
        ${item.status === 'imported' && item.recipeId && html`<button class="btn ghost small" onClick=${() => go('/r/' + item.recipeId)}>Open</button>`}
        ${item.status === 'review' && html`<button class="btn primary small" onClick=${() => openReview(item.id)}>Review</button>`}
        ${item.status === 'failed' && html`<button class="btn primary small" onClick=${onToggle} aria-expanded=${open}>Fix</button>`}
        ${item.status === 'incomplete' && html`<button class="btn primary small" onClick=${onToggle} aria-expanded=${open}>Finish</button>`}
        ${item.status !== 'reading' && html`<button class="icon-btn small" aria-label="Remove from list" onClick=${remove}><${Icon} name="x" size=${16} /></button>`}
      </div>
    </div>
    ${item.status !== 'failed' && item.status !== 'reading' && html`<div class="q-place">
      <${Icon} name="layers" size=${14} />
      <${PlaceSelect} category=${item.category} subcategory=${item.subcategory} guess=${item.status === 'pending'} label=${'Category for ' + title}
        onChange=${(c, sub) => { setItemPlace(item.id, c, sub); if (item.status === 'imported') toast(`Moved to ${placeName(c, sub)}`); }} />
    </div>`}
    ${item.status === 'failed' && open && html`<${FixPanel} item=${item} />`}
    ${item.status === 'incomplete' && open && html`<div class="fix-panel">
      <p>${(item.check?.flags || []).filter((f) => f.level === 'incomplete').map((f) => f.message).join('. ') || 'Part of the recipe is missing'}. Add the missing page and the whole recipe is read again together.</p>
      <div class="btn-row wrap">
        ${item.kind === 'photo' && html`<button class="btn primary small" onClick=${() => addPage(item, true)}><${Icon} name="camera" size=${16} /> Photograph it</button>
        <button class="btn ghost small" onClick=${() => addPage(item, false)}><${Icon} name="image" size=${16} /> Pick a photo</button>`}
        ${canMerge(item.id) && html`<button class="btn ghost small" onClick=${() => mergeWithNext(item.id)}><${Icon} name="merge" size=${16} /> It’s the next one on the list</button>`}
        <button class="btn ghost small" onClick=${() => openReview(item.id)}><${Icon} name="pencil" size=${16} /> Open it anyway</button>
      </div>
    </div>`}
    ${item.check && item.status !== 'imported' && !open && item.status !== 'reading' && html`<small class="q-by">${readByLabel(item.check)}</small>`}
  </li>`;
}

export function QueueList({ items, emptyText = 'Nothing waiting.' }) {
  const [open, setOpen] = useState(null);
  const s = useStore();
  const list = items || s.importQueue || [];
  const c = queueCounts(list);
  if (!list.length) return html`<p class="hint" style="text-align:center;padding:18px 0">${emptyText}</p>`;
  const finished = c.imported + c.review + c.incomplete + c.failed;
  return html`<div class="queue">
    <div class="q-summary" aria-live="polite">
      <div class="q-bar"><span style=${`width:${(100 * finished) / c.total}%`} /></div>
      <div class="q-counts">
        <span class="n-imported"><b>${c.imported}</b> imported</span>
        <span class="n-review"><b>${c.review}</b> need${c.review === 1 ? 's' : ''} review</span>
        ${c.incomplete > 0 && html`<span class="n-incomplete"><b>${c.incomplete}</b> missing a page</span>`}
        <span class="n-failed"><b>${c.failed}</b> failed</span>
        ${c.pending + c.reading > 0 && html`<span class="n-pending"><b>${c.pending + c.reading}</b> to go</span>`}
      </div>
      <div class="btn-row wrap">
        ${c.review > 0 && html`<button class="btn primary small" onClick=${() => openReview(list.find((it) => it.status === 'review').id)}><${Icon} name="eye" size=${16} /> Review ${c.review}</button>`}
        ${c.failed > 1 && html`<button class="btn ghost small" onClick=${retryFailed}><${Icon} name="rotate" size=${16} /> Try failed again</button>`}
        ${c.failed > 0 && html`<button class="btn ghost small" onClick=${() => copyFailed(list)}><${Icon} name="clipboard" size=${16} /> Copy failed links</button>`}
        ${c.imported > 0 && html`<button class="btn ghost small" onClick=${clearImported}><${Icon} name="check" size=${16} /> Clear imported</button>`}
      </div>
    </div>
    <ul class="q-list">${list.map((it) => html`<${QueueRow} key=${it.id} item=${it} open=${open === it.id} onToggle=${() => setOpen(open === it.id ? null : it.id)} />`)}</ul>
  </div>`;
}

function copyFailed(list) {
  const t = list.filter((it) => it.status === 'failed' && it.url).map((it) => it.url).join('\n');
  navigator.clipboard?.writeText(t).then(() => toast('Failed links copied'), () => toast('Couldn’t copy'));
}

export function BlockedNote() {
  const s = useStore();
  const [proxy, setProxy] = useState(true);
  useEffect(() => { hasLocalProxy().then(setProxy); }, []);
  const blocked = (s.importQueue || []).filter((it) => it.reason === 'blocked' && it.status === 'failed').length;
  if (proxy || !blocked) return null;
  return html`<div class="card blocked-note">
    <h3>${blocked} site${blocked === 1 ? '' : 's'} turned the app away</h3>
    <p>Most recipe sites don’t let apps running in a web browser read their pages. That’s a browser rule the app can’t get around from your phone without sending your links through someone else’s server — which you asked it never to do.</p>
    <p><b>Fix one at a time:</b> tap <b>Fix</b>, then use the Recipe Grabber bookmark in Safari and paste.</p>
    <p><b>Fix a big batch:</b> run Recipe Box on your computer with the included <code>server.mjs</code>. There, links are fetched straight from each site by your own computer. Tap <b>Copy failed links</b>, paste them there, then move the recipes to your phone with a backup file (More → Backup).</p>
  </div>`;
}

// ---------- screen: #/add/queue ----------
export function QueueView() {
  const s = useStore();
  const [adding, setAdding] = useState(false);
  useEffect(() => { loadQueue(); }, []);
  const items = s.importQueue || [];
  return html`<main class="view no-tabs">
    <${TopBar} title="Importing" back="/" right=${html`<button class="text-btn" onClick=${() => setAdding(!adding)}>${adding ? 'Close' : 'Add links'}</button>`} />
    ${(adding || !items.length) && html`<div class="card" style="margin-bottom:16px"><${BulkUrlForm} onStarted=${() => setAdding(false)} /></div>`}
    <${BlockedNote} />
    <${QueueList} items=${items} emptyText="Nothing here yet. Paste some links above, or pick several photos from the + button." />
    <p class="hint" style="text-align:center;margin-top:14px"><${Icon} name="lock" size=${13} style="display:inline;vertical-align:-2px" /> Each link is read from its own website only${items.some((it) => it.check) ? '; photos and PDFs are read by Claude' : ''}. Anything that needs you stays here until you finish or remove it.</p>
  </main>`;
}
