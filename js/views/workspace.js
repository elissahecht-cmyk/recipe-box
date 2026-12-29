// "Add recipes": a workspace for a computer, for getting a lot of recipes in fast.
//   left   – paste links or recipe text, drop photos / PDFs / whole folders
//   middle – the import queue with live status
//   right  – an editable preview of the selected recipe, with its photo beside it
import { html, useState, useEffect, useRef, useMemo } from '../../vendor/preact-htm.js';
import { Icon } from '../icons.js';
import { state, useStore, toast } from '../store.js';
import { Img, Sheet, Spinner, confirmDialog } from '../ui.js';
import { go } from '../router.js';
import { openViewer } from '../actions.js';
import { Editor } from './editor.js';
import { PlacePicker, PlaceSelect, placeName } from './importQueue.js';
import {
  loadQueue, findUrls, addUrls, queueCounts, removeItem, retryItem, retryFailed, clearImported,
  fixWithPaste, setItemPlace, draftFor, mergeWithNext, canMerge,
} from '../lib/queue.js';
import { queueFiles, queueText, filesFromDrop, acceptsFile } from '../lib/readers.js';
import { hasLocalProxy } from '../lib/fetching.js';

const STATUS = { pending: 'Waiting', reading: 'Reading…', imported: 'Imported', review: 'Needs review', incomplete: 'Page missing', failed: 'Failed' };
const ICON = { pending: 'clock', reading: 'clock', imported: 'check', review: 'eye', failed: 'x' };
const KIND = { url: 'link', photo: 'image', pdf: 'file', text: 'pencil' };

export function Workspace() {
  const s = useStore();
  const [sel, setSel] = useState(null);
  const [place, setPlace] = useState({ category: '', subcategory: null });
  const [paste, setPaste] = useState('');
  const [dragging, setDragging] = useState(false);
  const [help, setHelp] = useState(false);
  const [proxy, setProxy] = useState(true);
  const items = s.importQueue || [];
  const c = queueCounts(items);
  const selected = items.find((it) => it.id === sel);
  const pasteRef = useRef();
  const listRef = useRef();

  useEffect(() => { loadQueue(); hasLocalProxy().then(setProxy); }, []);

  // keep something sensible selected: the first one waiting for a check
  useEffect(() => {
    if (selected) return;
    const next = items.find((it) => it.status === 'review') || items.find((it) => it.status === 'failed');
    if (next) setSel(next.id);
  }, [items.map((it) => it.id + it.status).join()]);

  const nextAfter = (id) => {
    const i = items.findIndex((it) => it.id === id);
    const after = [...items.slice(i + 1), ...items.slice(0, i)];
    return after.find((it) => it.status === 'review') || after.find((it) => it.status === 'pending' || it.status === 'reading');
  };
  const moveSel = (d) => {
    if (!items.length) return;
    const i = Math.max(0, items.findIndex((it) => it.id === sel));
    const n = items[Math.min(items.length - 1, Math.max(0, i + d))];
    setSel(n.id);
    listRef.current?.querySelector(`[data-id="${n.id}"]`)?.scrollIntoView({ block: 'nearest' });
  };

  // workspace-wide keys
  useEffect(() => {
    const k = (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      if (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); moveSel(e.key === 'ArrowDown' ? 1 : -1); }
      else if (!typing && (e.key === 'j' || e.key === 'k')) { e.preventDefault(); moveSel(e.key === 'j' ? 1 : -1); }
      else if (!typing && e.key === '?') { e.preventDefault(); setHelp(true); }
      else if (!typing && e.key === '/') { e.preventDefault(); pasteRef.current?.focus(); }
      else if (!typing && e.key === 'Enter' && selected?.status === 'review') { e.preventDefault(); document.querySelector('.desk-preview [data-autofocus]')?.focus(); }
    };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  });

  const addPasted = async () => {
    const t = paste.trim();
    if (!t) return;
    setPaste('');
    const urls = findUrls(t);
    const words = t.split(/[\s,;]+/).filter(Boolean);
    if (urls.length && urls.length >= words.length * 0.8) {
      const { added, repeats } = await addUrls(urls, place);
      toast(`${added} link${added === 1 ? '' : 's'} added${repeats ? ` · ${repeats} already on the list` : ''}`);
    } else {
      await queueText(t, place);
      toast('Recipe text added');
    }
  };

  const addFiles = async (files) => {
    const list = [...files];
    const ok = list.filter(acceptsFile);
    const skipped = list.length - ok.length;
    if (!ok.length) { toast(skipped ? 'Only photos and PDFs can be added' : 'Nothing to add'); return; }
    toast(`Adding ${ok.length} file${ok.length === 1 ? '' : 's'}…`);
    const n = await queueFiles(ok, place);
    toast(`${n} recipe${n === 1 ? '' : 's'} queued${skipped ? ` · ${skipped} other file${skipped === 1 ? '' : 's'} skipped` : ''}`, { duration: 4000 });
  };

  // drop anywhere on the workspace
  const onDrop = async (e) => {
    e.preventDefault(); setDragging(false);
    if (e.dataTransfer.files?.length || e.dataTransfer.items?.length) {
      const files = await filesFromDrop(e.dataTransfer);
      if (files.length) return addFiles(files);
    }
    const t = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
    if (t) { setPaste((p) => (p ? p + '\n' : '') + t); pasteRef.current?.focus(); }
  };
  const pick = (folder) => {
    const i = document.createElement('input');
    i.type = 'file'; i.multiple = true;
    if (folder) i.webkitdirectory = true; else i.accept = 'image/*,application/pdf,.pdf';
    i.onchange = () => { const f = [...i.files]; f.forEach((x) => { x._path = x.webkitRelativePath || x.name; }); addFiles(f); };
    i.click();
  };

  return html`<main class=${'desk' + (dragging ? ' dragging' : '')}
      onDragOver=${(e) => { e.preventDefault(); if (!dragging) setDragging(true); }}
      onDragLeave=${(e) => { if (!e.relatedTarget || !e.currentTarget.contains(e.relatedTarget)) setDragging(false); }}
      onDrop=${onDrop}>
    <header class="desk-head">
      <h1>Add recipes</h1>
      <div class="desk-stats" aria-live="polite">
        ${c.total ? html`<span class="n-imported"><b>${c.imported}</b> imported</span><span class="n-review"><b>${c.review}</b> to check</span><span class="n-failed"><b>${c.failed}</b> failed</span>${c.pending + c.reading ? html`<span><b>${c.pending + c.reading}</b> to read</span>` : ''}` : html`<span>Nothing queued yet</span>`}
      </div>
      <button class="btn ghost small" onClick=${() => setHelp(true)}><${Icon} name="grid" size=${16} /> Shortcuts <kbd>?</kbd></button>
    </header>

    <div class="desk-left">
    <section class="desk-col desk-in" aria-label="Add">
      <h2><span class="step">1</span> Add</h2>
      <label class="field"><span class="label">Paste links or a recipe <small>⌘⏎ to add</small></span>
        <textarea ref=${pasteRef} class="textarea desk-paste" value=${paste} placeholder=${'https://…  (one per line, or separated by commas or spaces)\n\nor the text of a recipe'}
          spellcheck=${false} onInput=${(e) => setPaste(e.target.value)}
          onKeyDown=${(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); addPasted(); } }} />
      </label>
      <div class="btn-row"><button class="btn primary" disabled=${!paste.trim()} onClick=${addPasted}>
        ${(() => { const n = findUrls(paste).length; return n ? `Add ${n} link${n === 1 ? '' : 's'}` : paste.trim() ? 'Add this recipe' : 'Add to the queue'; })()}</button></div>

      <div class="dropzone" onClick=${() => pick(false)} role="button" tabindex="0" onKeyDown=${(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(false); } }}>
        <${Icon} name="upload" size=${30} stroke=${1.6} />
        <b>Drop photos, PDFs or a whole folder</b>
        <small>Each photo becomes a recipe, and each PDF page too. Join pages that belong together in the queue.</small>
      </div>
      <div class="btn-row"><button class="btn ghost small" onClick=${() => pick(false)}><${Icon} name="image" size=${16} /> Choose files</button><button class="btn ghost small" onClick=${() => pick(true)}><${Icon} name="layers" size=${16} /> Choose a folder</button></div>

      <div class="field" style="margin-top:18px"><span class="label">New recipes go to</span>
        <${PlacePicker} value=${place} onChange=${setPlace} />
      </div>
      <p class="hint"><${Icon} name="lock" size=${13} style="display:inline;vertical-align:-2px" /> Photos and PDFs are read on this computer. Links are read from their own site only${proxy ? '' : html` — <b>most sites refuse apps running in a browser</b>; run the app with <code>server.mjs</code> to read them`}.</p>
    </section>

    <section class="desk-col desk-queue" aria-label="Queue">
      <h2><span class="step">2</span> Queue
        <span class="q-tools">
          ${c.failed > 1 && html`<button class="text-btn" onClick=${retryFailed}>Retry failed</button>`}
          ${c.imported > 0 && html`<button class="text-btn" onClick=${clearImported}>Clear imported</button>`}
        </span>
      </h2>
      ${c.total > 0 && html`<div class="q-bar"><span style=${`width:${(100 * (c.imported + c.review + c.failed)) / c.total}%`} /></div>`}
      <ul class="dq-list" ref=${listRef} role="listbox" aria-label="Queued recipes">
        ${items.map((it) => html`<li key=${it.id} data-id=${it.id} role="option" aria-selected=${it.id === sel} class=${'dq s-' + it.status + (it.id === sel ? ' on' : '')} onClick=${() => setSel(it.id)}>
          <span class="q-ic">${it.status === 'reading' ? html`<span class="mini-spin" />` : html`<${Icon} name=${ICON[it.status]} size=${14} stroke=${2.6} />`}</span>
          <span class="dq-text">
            <b>${it.title || it.name || it.url}</b>
            <small><${Icon} name=${KIND[it.kind] || 'link'} size=${12} /> <span class="q-badge">${STATUS[it.status]}</span>${it.status === 'reading' && it.progress ? ' · ' + it.progress : it.note ? ' · ' + it.note : ''}</small>
          </span>
        </li>`)}
      </ul>
      ${!items.length && html`<div class="desk-empty"><${Icon} name="layers" size=${34} stroke=${1.4} /><p>Paste links or drop files. They’re read one at a time and show up here.</p></div>`}
    </section>
    </div>

    <section class="desk-col desk-preview" aria-label="Check and save">
      ${selected ? html`<${Preview} key=${selected.id + selected.status} item=${selected} onNext=${() => { const n = nextAfter(selected.id); setSel(n ? n.id : null); }} />`
        : html`<div class="desk-empty big"><${Icon} name="eye" size=${40} stroke=${1.3} /><h3>Nothing to check yet</h3><p>Pick a recipe in the queue to see it here.</p></div>`}
    </section>

    ${dragging && html`<div class="drop-overlay"><div><${Icon} name="upload" size=${44} stroke=${1.5} /><b>Drop to add</b><small>Photos, PDFs, folders — or links</small></div></div>`}
    <${Sheet} open=${help} onClose=${() => setHelp(false)} title="Keyboard shortcuts">${() => html`<${Shortcuts} />`}</${Sheet}>
  </main>`;
}

function Shortcuts() {
  const row = (k, t) => html`<tr><td>${k.split(' ').map((x) => html`<kbd>${x}</kbd> `)}</td><td>${t}</td></tr>`;
  return html`<table class="shortcuts"><tbody>
    ${row('Enter', 'Save the recipe and go to the next one (from any one-line box, or the title)')}
    ${row('⌘ Enter', 'Save and next, from anywhere — also adds what you pasted on the left')}
    ${row('Tab', 'Move through the fields; Shift+Tab goes back')}
    ${row('Alt 1…9, Alt 0', 'Pick the section, 1st to 10th, in the order shown')}
    ${row('Alt U', 'Put it in Unsorted')}
    ${row('Alt ⇧ 1…9', 'Pick the subcategory')}
    ${row('Alt ↑ Alt ↓', 'Previous / next item in the queue (or J and K)')}
    ${row('Enter', 'With nothing selected: start editing the selected recipe')}
    ${row('/', 'Jump to the paste box')}
    ${row('?', 'This list')}
  </tbody></table>
  <p class="hint">On a Mac, Alt is the ⌥ Option key.</p>`;
}

function Preview({ item, onNext }) {
  const [draft, setDraftState] = useState(null);
  useEffect(() => { if (item.status === 'review' || item.status === 'incomplete') draftFor(item.id).then(setDraftState); }, []);

  const remove = async () => {
    if (item.status !== 'imported' && !(await confirmDialog({ title: 'Take this off the list?', message: 'It hasn’t been saved to your box.', confirm: 'Remove', danger: true }))) return;
    onNext(); removeItem(item.id);
  };
  const head = html`<div class="pv-head">
    <div class="pv-title"><small class=${'q-badge s-' + item.status}>${STATUS[item.status]}</small><b>${item.title || item.name || item.url}</b>
      ${item.url && html`<a href=${item.url} target="_blank" rel="noopener noreferrer" class="pv-url">${item.url.replace(/^https?:\/\/(www\.)?/, '')}</a>`}</div>
    <div class="pv-actions">
      ${canMerge(item.id) && html`<button class="btn ghost small" title="This and the next one are the same recipe" onClick=${() => mergeWithNext(item.id)}><${Icon} name="merge" size=${16} /> Join with next</button>`}
      <button class="btn ghost small" onClick=${remove}><${Icon} name="trash" size=${16} /> Remove</button>
    </div>
  </div>`;

  if (item.status === 'pending' || item.status === 'reading') return html`${head}<${Spinner} label=${item.progress || (item.status === 'pending' ? 'Waiting its turn…' : 'Reading…')} />`;

  if (item.status === 'imported') return html`${head}
    <div class="card pv-done">
      <p><${Icon} name="check" size=${18} /> Saved to <b>${placeName(item.category, item.subcategory) || 'your box'}</b>${item.note ? html` · ${item.note}` : ''}</p>
      <div class="field"><span class="label">Move it</span><${PlaceSelect} category=${item.category} subcategory=${item.subcategory} onChange=${(c, sub) => { setItemPlace(item.id, c, sub); toast(`Moved to ${placeName(c, sub)}`); }} /></div>
      <div class="btn-row"><button class="btn ghost" onClick=${() => go('/r/' + item.recipeId)}>Open</button><button class="btn ghost" onClick=${() => go('/edit/' + item.recipeId)}>Edit</button><button class="btn primary" onClick=${onNext}>Next</button></div>
    </div>`;

  if (item.status === 'failed') return html`${head}<${DeskFix} item=${item} />`;

  if (!draft) return html`${head}<${Spinner} label="Opening…" />`;
  const photos = draft.original_photos || [];
  return html`${head}
    ${item.note && html`<div class=${'banner' + (item.quality === 'poor' ? ' warn' : '')} style="margin:0 0 12px"><${Icon} name=${item.quality === 'poor' ? 'x' : 'eye'} size=${18} /><div>${item.note}${item.quality === 'poor' ? html` <button class="text-btn" style="padding:0 4px" onClick=${() => setDraftState({ ...draft, ingredients: [], steps: [], notes: '', _scan: { typed: true }, _key: Math.random() })}>Clear it and type it in</button>` : ''}</div></div>`}
    <div class=${'pv-body' + (photos.length ? ' with-photo' : '')}>
      ${photos.length > 0 && html`<div class="pv-photo">
        <button class="pv-img" onClick=${() => openViewer(photos, 0)} aria-label="Zoom the photo"><${Img} src=${photos[0]} /></button>
        ${photos.length > 1 && html`<div class="pv-thumbs">${photos.map((p, i) => html`<button onClick=${() => openViewer(photos, i)} aria-label=${'Photo ' + (i + 1)}><${Img} src=${p} class="cover" /></button>`)}</div>`}
      </div>`}
      <div class="pv-form"><${Editor} key=${draft._key} initial=${draft} review embedded saveLabel="Save & next"
        onDone=${(saved) => { toast(`Saved “${saved.title}” to ${placeName(saved.category, saved.subcategory)}`); onNext(); }}
        onCancel=${onNext} /></div>
    </div>`;
}

function DeskFix({ item }) {
  const [paste, setPaste] = useState('');
  return html`<div class="card pv-fix">
    <p><b>${item.note || 'This one couldn’t be read.'}</b></p>
    ${item.reason === 'blocked' && html`<p>The site turned the app away. Open the link, copy the recipe (or use the Recipe Grabber bookmark), and paste it below. Or run the app with <code>server.mjs</code>, which reads links for you.</p>`}
    <textarea class="textarea" rows="6" value=${paste} onInput=${(e) => setPaste(e.target.value)} placeholder="Paste the recipe text, the page, or a Recipe Grabber copy"
      onKeyDown=${(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && paste.trim()) { e.preventDefault(); fixWithPaste(item.id, paste); } }} />
    <div class="btn-row wrap">
      <button class="btn primary small" disabled=${!paste.trim()} onClick=${() => fixWithPaste(item.id, paste)}>Use this</button>
      <button class="btn ghost small" onClick=${() => retryItem(item.id)}><${Icon} name="rotate" size=${16} /> Try again</button>
      <button class="btn ghost small" onClick=${() => fixWithPaste(item.id, item.title || ' ')}><${Icon} name="pencil" size=${16} /> Type it in</button>
      ${item.url && html`<a class="btn ghost small" href=${item.url} target="_blank" rel="noopener noreferrer"><${Icon} name="link" size=${16} /> Open link</a>`}
    </div>
  </div>`;
}
