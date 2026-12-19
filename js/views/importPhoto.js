import { html, useState, useEffect, useRef } from '../../vendor/preact-htm.js';
import { Icon } from '../icons.js';
import { saveImage, toast, discardImages } from '../store.js';
import { TopBar, Spinner, Progress, Empty, confirmDialog, goBack } from '../ui.js';
import { go } from '../router.js';
import { drafts, setDraft, setQueue, clearQueue } from '../drafts.js';
import { fileToCanvas, rotate90, cropCanvas, prepareForOcr, canvasToBlob, drawScaled } from '../lib/image.js';
import { recognize } from '../lib/ocr.js';
import { openPdf, pageText, renderPage } from '../lib/pdfimport.js';
import { classifyText, linesToRecipe } from '../lib/textparse.js';
import { openViewer } from '../actions.js';

// ---------- choosing files ----------
export function pickFiles(camera) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = camera ? 'image/*' : 'image/*,application/pdf';
    if (camera) input.capture = 'environment';
    else input.multiple = true;
    input.style.display = 'none';
    input.onchange = () => { clearQueue(); drafts.pdf = null; drafts.pendingGroup = null; drafts.files = [...input.files]; resolve(drafts.files); input.remove(); };
    input.addEventListener('cancel', () => { resolve([]); input.remove(); });
    document.body.appendChild(input);
    input.click();
  });
}

const isPdf = (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name || '');

export function PhotoImport() {
  const files = drafts.files || [];
  if (!files.length) return html`<main class="view no-tabs"><${TopBar} title="Scan a recipe" /><${Empty} icon="camera" title="No photo chosen">Go back and tap + to take or pick a photo.</${Empty}></main>`;
  const pdf = files.find(isPdf);
  if (pdf) return html`<${PdfImport} file=${pdf} key=${pdf.name + pdf.size} />`;
  return html`<${ScanPrep} files=${files.filter((f) => !isPdf(f))} key=${files.length + (files[0]?.name || '')} />`;
}

// ---------- photo prep: rotate, crop, straighten, clean up ----------
function ScanPrep({ files }) {
  const [pages, setPages] = useState(null); // [{ src: canvas, prepared: {canvas, angle} }]
  const [cur, setCur] = useState(0);
  const [view, setView] = useState('clean');
  const [bw, setBw] = useState(false);
  const [cropping, setCropping] = useState(false);
  const [busy, setBusy] = useState('Opening photo…');
  const [ocr, setOcr] = useState(null);
  const addRef = useRef();

  const prep = (src, crisp = bw) => prepareForOcr(src, { bw: crisp });
  const loadFiles = async (list, existing = []) => {
    setBusy('Straightening and sharpening…');
    await new Promise((r) => setTimeout(r, 30));
    const out = [...existing];
    for (const f of list) {
      try {
        const src = await fileToCanvas(f, 2400);
        out.push({ src, prepared: prep(src) });
      } catch (e) { toast(e.message); }
    }
    setPages(out); setBusy(null);
    return out;
  };
  useEffect(() => { loadFiles(files); }, []);

  const update = async (fn) => {
    setBusy('Updating…');
    await new Promise((r) => setTimeout(r, 30));
    const next = [...pages];
    const src = fn(next[cur].src);
    next[cur] = { src, prepared: prep(src) };
    setPages(next); setBusy(null);
  };
  const toggleBw = async () => {
    const v = !bw; setBw(v); setBusy('Updating…');
    await new Promise((r) => setTimeout(r, 30));
    setPages(pages.map((p) => ({ ...p, prepared: prep(p.src, v) }))); setBusy(null);
  };
  const addPage = async (e) => {
    const list = [...(e.target.files || [])]; e.target.value = '';
    if (!list.length) return;
    const out = await loadFiles(list, pages);
    setCur(out.length - 1);
  };
  const removePage = async () => {
    if (pages.length === 1) return;
    const next = pages.filter((_, i) => i !== cur);
    setPages(next); setCur(Math.max(0, cur - 1));
  };

  const readText = async () => {
    try {
      const photos = [];
      let text = '';
      for (let i = 0; i < pages.length; i++) {
        setOcr({ label: 'Saving original photo…', p: 0, page: i });
        const orig = drawScaled(pages[i].src, 2000);
        photos.push(await saveImage(await canvasToBlob(orig, 'image/jpeg', 0.85)));
        orig.width = 0;
        const { text: t } = await recognize(pages[i].prepared.canvas, (label, p) => setOcr({ label, p, page: i }));
        text += (text ? '\n\n' : '') + t;
      }
      const { lines, meta } = classifyText(text);
      drafts.sort = { lines, meta, photos, source: 'photo' };
      setOcr(null);
      go('/add/sort', { replace: true });
    } catch (e) {
      console.error(e);
      setOcr(null);
      toast(e.message || 'Something went wrong reading the photo');
    }
  };

  if (ocr) {
    const overall = (ocr.page + (ocr.p || 0)) / pages.length;
    return html`<main class="view no-tabs"><${TopBar} title="Reading your recipe" back=${false} />
      <div style="padding:30px 10px;text-align:center">
        <div class="empty-icon" style="animation:spin 3s linear infinite"><${Icon} name="sparkle" size=${40} stroke=${1.4} /></div>
        <${Progress} value=${overall} label=${`${ocr.label}${pages.length > 1 ? ` (page ${ocr.page + 1} of ${pages.length})` : ''}`} />
        <p class="hint" style="margin-top:20px"><${Icon} name="lock" size=${13} style="display:inline;vertical-align:-2px" /> Reading happens right here on your phone. The first time takes a little longer while the reader loads.</p>
      </div></main>`;
  }
  if (!pages) return html`<main class="view no-tabs"><${TopBar} title="Scan a recipe" /><${Spinner} label=${busy} /></main>`;
  const page = pages[cur];
  const shown = view === 'clean' ? page.prepared.canvas : page.src;

  return html`<main class="view no-tabs">
    <${TopBar} title="Get the page ready" sub=${pages.length > 1 ? `Page ${cur + 1} of ${pages.length}` : null} />
    ${cropping
      ? html`<${Cropper} canvas=${page.src} onDone=${(rect) => { setCropping(false); if (rect) update((c) => cropCanvas(c, rect)); }} />`
      : html`<div class="scan-stage" onClick=${() => setView(view === 'clean' ? 'orig' : 'clean')}>
          <${CanvasView} canvas=${shown} />
          ${busy && html`<div style="position:absolute;inset:0;display:grid;place-items:center;background:rgba(0,0,0,.35)"><div class="spinner" /></div>`}
        </div>
        <div class="compare"><div class="seg" style="width:100%">
          <button class=${view === 'orig' ? 'on' : ''} onClick=${() => setView('orig')}>Original</button>
          <button class=${view === 'clean' ? 'on' : ''} onClick=${() => setView('clean')}><${Icon} name="wand" size=${15} /> Cleaned up</button>
        </div></div>
        <p class="hint" style="text-align:center">${page.prepared.angle ? `Straightened by ${Math.abs(page.prepared.angle).toFixed(1)}° · ` : ''}Lighting and contrast evened out for reading</p>
        <div class="tools" style="justify-content:center;margin:10px 0">
          <button onClick=${() => update((c) => rotate90(c, -1))}><${Icon} name="rotate" size=${16} /> Rotate</button>
          <button onClick=${() => update((c) => rotate90(c, 1))}><${Icon} name="rotateR" size=${16} /> Rotate</button>
          <button onClick=${() => setCropping(true)}><${Icon} name="crop" size=${16} /> Crop</button>
          <button onClick=${toggleBw} style=${bw ? 'background:var(--accent);color:#fff' : ''}><${Icon} name="sun" size=${16} /> Extra crisp</button>
          ${pages.length > 1 && html`<button onClick=${removePage}><${Icon} name="trash" size=${16} /> Remove page</button>`}
        </div>
        <div class="page-strip">
          ${pages.map((p, i) => html`<button class=${i === cur ? 'on' : ''} onClick=${() => setCur(i)} aria-label=${'Page ' + (i + 1)}><${CanvasView} canvas=${p.src} thumb /></button>`)}
          <label class="add-page" style="flex:none;width:62px;height:80px;border-radius:10px;display:grid;place-items:center;border:2px dashed var(--line);color:var(--ink-3)" aria-label="Add another page">
            <${Icon} name="plus" /><input ref=${addRef} type="file" accept="image/*" multiple hidden onChange=${addPage} />
          </label>
        </div>
        <p class="hint">Recipe continues on another page or card? Tap <b>+</b> to add it — the pages are read together.</p>
        <div class="editor-actions">
          <button class="btn primary" onClick=${readText} disabled=${!!busy}><${Icon} name="sparkle" /> Read the text</button>
        </div>`}
  </main>`;
}

function CanvasView({ canvas, thumb }) {
  const ref = useRef();
  useEffect(() => {
    const host = ref.current; if (!host || !canvas) return;
    host.innerHTML = '';
    const img = document.createElement('img');
    const c = thumb ? drawScaled(canvas, 200) : canvas;
    img.src = c.toDataURL('image/jpeg', thumb ? 0.6 : 0.8);
    img.style.cssText = thumb ? 'width:100%;height:100%;object-fit:cover' : 'max-width:100%;max-height:60vh;display:block';
    host.appendChild(img);
  }, [canvas]);
  return html`<div ref=${ref} style=${thumb ? 'width:100%;height:100%' : 'display:grid;place-items:center'} />`;
}

// Simple rectangular crop with four draggable corners.
function Cropper({ canvas, onDone }) {
  const imgRef = useRef();
  const [box, setBox] = useState({ l: 0.04, t: 0.04, r: 0.96, b: 0.96 });
  const [url] = useState(() => drawScaled(canvas, 1400).toDataURL('image/jpeg', 0.8));
  const drag = useRef(null);
  const down = (corner) => (e) => { e.preventDefault(); e.stopPropagation(); drag.current = corner; e.target.setPointerCapture?.(e.pointerId); };
  const move = (e) => {
    if (!drag.current) return;
    const rc = imgRef.current.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - rc.left) / rc.width)), y = Math.min(1, Math.max(0, (e.clientY - rc.top) / rc.height));
    setBox((b) => {
      const n = { ...b };
      if (drag.current.includes('l')) n.l = Math.min(x, b.r - 0.08); else n.r = Math.max(x, b.l + 0.08);
      if (drag.current.includes('t')) n.t = Math.min(y, b.b - 0.08); else n.b = Math.max(y, b.t + 0.08);
      return n;
    });
  };
  const up = () => { drag.current = null; };
  const apply = () => onDone({ x: box.l * canvas.width, y: box.t * canvas.height, w: (box.r - box.l) * canvas.width, h: (box.b - box.t) * canvas.height });
  return html`<div>
    <div class="scan-stage" style="padding:18px" onPointerMove=${move} onPointerUp=${up} onPointerCancel=${up}>
      <div style="position:relative;display:inline-block">
        <img ref=${imgRef} src=${url} style="max-width:100%;max-height:56vh;display:block" draggable="false" />
        <div class="crop-box" style=${`left:${box.l * 100}%;top:${box.t * 100}%;width:${(box.r - box.l) * 100}%;height:${(box.b - box.t) * 100}%`}>
          ${['tl', 'tr', 'bl', 'br'].map((c) => html`<i class=${c} onPointerDown=${down(c)} style="touch-action:none" />`)}
        </div>
      </div>
    </div>
    <p class="hint" style="text-align:center">Drag the corners to just the recipe.</p>
    <div class="btn-row" style="margin-top:10px">
      <button class="btn ghost" onClick=${() => onDone(null)}>Cancel</button>
      <button class="btn primary" onClick=${apply}><${Icon} name="crop" size=${18} /> Crop</button>
    </div>
  </div>`;
}

// ---------- PDF ----------
function PdfImport({ file }) {
  const [doc, setDoc] = useState(drafts.pdf?.file === file ? drafts.pdf.doc : null);
  const [info, setInfo] = useState(null);
  const [err, setErr] = useState('');
  const [work, setWork] = useState(null);

  const runGroup = async (d, pagesNums) => {
    try {
      const photos = [];
      let text = '';
      for (let k = 0; k < pagesNums.length; k++) {
        const n = pagesNums[k];
        setWork({ label: `Reading page ${n}…`, p: k / pagesNums.length });
        const c = await renderPage(d, n, 2200);
        const small = drawScaled(c, 1800);
        photos.push(await saveImage(await canvasToBlob(small, 'image/jpeg', 0.82)));
        small.width = 0;
        let t = await pageText(d, n);
        if (!t) {
          const prepared = prepareForOcr(c).canvas;
          t = (await recognize(prepared, (label, p) => setWork({ label: `Page ${n}: ${label}`, p: (k + p) / pagesNums.length }))).text;
        }
        c.width = 0;
        text += (text ? '\n\n' : '') + t;
      }
      const { lines, meta } = classifyText(text);
      drafts.sort = { lines, meta, photos, source: 'photo' };
      go('/add/sort', { replace: true });
    } catch (e) { setWork(null); setErr(e.message || String(e)); }
  };

  useEffect(() => {
    (async () => {
      try {
        let d = doc;
        if (!d) { d = await openPdf(file); drafts.pdf = { file, doc: d }; setDoc(d); }
        if (drafts.pendingGroup) { const g = drafts.pendingGroup; drafts.pendingGroup = null; runGroup(d, g); return; }
        const t = await pageText(d, 1);
        setInfo({ pages: d.numPages, hasText: !!t });
      } catch (e) { setErr(e.message || 'Could not open that PDF'); }
    })();
  }, []);

  const start = (mode) => {
    const n = doc.numPages;
    const groups = mode === 'each' ? Array.from({ length: n }, (_, i) => [i + 1]) : [Array.from({ length: n }, (_, i) => i + 1)];
    setQueue(groups.slice(1), () => {
      const next = drafts.queue.shift();
      if (next) { drafts.pendingGroup = next; go('/add/photo', { replace: true }); }
      else { clearQueue(); drafts.pdf = null; toast('All done!'); go('/', { replace: true }); }
    });
    drafts.queueTotal = groups.length;
    runGroup(doc, groups[0]);
  };

  if (err) return html`<main class="view no-tabs"><${TopBar} title="Import a PDF" /><${Empty} icon="file" title="Couldn't read that PDF">${err}</${Empty}></main>`;
  if (work) return html`<main class="view no-tabs"><${TopBar} title="Reading your PDF" back=${false} sub=${drafts.queueTotal > 1 ? `Recipe ${drafts.queueTotal - drafts.queue.length} of ${drafts.queueTotal}` : null} />
    <div style="padding:30px 10px"><${Progress} value=${work.p} label=${work.label} /></div></main>`;
  if (!info) return html`<main class="view no-tabs"><${TopBar} title="Import a PDF" /><${Spinner} label="Opening PDF…" /></main>`;
  return html`<main class="view no-tabs">
    <${TopBar} title="Import a PDF" />
    <div class="card" style="text-align:center;padding:24px 16px">
      <div class="empty-icon" style="margin-bottom:10px"><${Icon} name="file" size=${38} stroke=${1.4} /></div>
      <h3>${file.name}</h3>
      <p>${info.pages} page${info.pages === 1 ? '' : 's'} · ${info.hasText ? 'has real text — no scanning needed' : 'scanned pages — will be read with on-device OCR'}</p>
    </div>
    ${info.pages > 1 ? html`
      <div class="menu-label">How is it laid out?</div>
      <div class="add-options">
        <button class="add-opt" style="--c:#4A88C4" onClick=${() => start('each')}><span class="ic"><${Icon} name="layers" size=${24} /></span><span><b>One recipe per page</b><small>You'll review each recipe in turn (${info.pages} in all). Skip any you don't want.</small></span></button>
        <button class="add-opt" style="--c:#5FA05C" onClick=${() => start('one')}><span class="ic"><${Icon} name="file" size=${24} /></span><span><b>It's all one recipe</b><small>Read every page together</small></span></button>
      </div>` : html`<button class="btn primary block" onClick=${() => start('one')}><${Icon} name="sparkle" /> Read the recipe</button>`}
  </main>`;
}

// Safari has no auto-growing textareas yet, so estimate the rows needed.
export function autoRows(t, perLine = 36) {
  return Math.max(1, String(t || '').split('\n').reduce((n, l) => n + Math.max(1, Math.ceil(l.length / perLine)), 0));
}

// ---------- line sorter: the quick OCR cleanup step ----------
const KINDS = [
  { k: 'title', label: 'Title' },
  { k: 'ingredient', label: 'Ingredient' },
  { k: 'step', label: 'Step' },
  { k: 'note', label: 'Note' },
  { k: 'skip', label: 'Skip' },
];

export function LineSorter() {
  const src = drafts.sort;
  const [lines, setLines] = useState(() => (src?.lines || []).map((l, i) => ({ ...l, id: i })));
  const [photoOpen, setPhotoOpen] = useState(true);
  const [history, setHistory] = useState([]);
  const editRefs = useRef({});
  if (!src) return html`<main class="view no-tabs"><${TopBar} title="Sort the text" /><${Empty} title="Nothing to sort">Start again from the + button.</${Empty}></main>`;
  const photos = src.photos || [];

  const commit = (next) => { setHistory((h) => [...h.slice(-30), lines]); setLines(next); };
  const setKind = (i, kind) => {
    let next = lines.map((l, j) => (j === i ? { ...l, kind } : l));
    // Only one title line makes sense: demote any other title to a note
    if (kind === 'title') next = next.map((l, j) => (j !== i && l.kind === 'title' ? { ...l, kind: 'note' } : l));
    commit(next);
  };
  const setRestBelow = (i, kind) => commit(lines.map((l, j) => (j >= i && l.kind !== 'skip' && l.kind !== 'title' ? { ...l, kind } : l)));
  const setText = (i, text) => setLines(lines.map((l, j) => (j === i ? { ...l, text } : l)));
  const mergeUp = (i) => { if (i === 0) return; const next = [...lines]; next[i - 1] = { ...next[i - 1], text: next[i - 1].text + ' ' + next[i].text }; next.splice(i, 1); commit(next); };
  const remove = (i) => commit(lines.filter((_, j) => j !== i));
  const split = (i, el) => {
    const pos = el?.selectionStart; const t = lines[i].text;
    if (!pos || pos >= t.length) { toast('Put the cursor where the line should split'); return; }
    const next = [...lines]; next.splice(i, 1, { ...lines[i], text: t.slice(0, pos).trim() }, { ...lines[i], id: Math.random(), text: t.slice(pos).trim() }); commit(next);
  };
  const counts = Object.fromEntries(KINDS.map(({ k }) => [k, lines.filter((l) => l.kind === k).length]));

  const done = () => {
    const recipe = linesToRecipe(lines, { ...src.meta });
    setDraft({
      ...recipe, source: src.source || 'photo', source_url: src.source_url || '',
      original_photos: photos, hero_image: null, tags: [], _key: Math.random(),
    });
    go('/review', { replace: true });
  };
  const cancel = async () => {
    if (await confirmDialog({ title: 'Stop importing?', message: 'The text you scanned will be discarded.', confirm: 'Discard', danger: true })) {
      await discardImages(photos);
      if (drafts.queue.length && drafts.onNext) drafts.onNext(); else { clearQueue(); goBack('/'); }
    }
  };
  return html`<main class="view no-tabs">
    <${TopBar} left=${html`<button class="text-btn" onClick=${cancel}>Cancel</button>`} title="Sort the text"
      sub=${drafts.queueTotal > 1 ? `Recipe ${drafts.queueTotal - drafts.queue.length} of ${drafts.queueTotal}` : null}
      right=${html`<button class="text-btn" onClick=${done}>Next</button>`} />
    ${photos.length > 0 && html`<div class=${'editor-photo ' + (photoOpen ? 'open' : 'collapsed')} style="height:${photoOpen ? '32vh' : '64px'}" onClick=${() => setPhotoOpen(!photoOpen)}>
      <${PhotoImg} id=${photos[0]} />
      <div class="ep-bar">
        <button onClick=${(e) => { e.stopPropagation(); openViewer(photos, 0); }}><${Icon} name="expand" size=${14} /> Full screen</button>
        <button onClick=${(e) => { e.stopPropagation(); setPhotoOpen(!photoOpen); }}><${Icon} name=${photoOpen ? 'minus' : 'eye'} size=${14} /> ${photoOpen ? 'Shrink' : 'Show'}</button>
      </div>
    </div>`}
    <p class="hint" style="margin:0 2px 8px">I've guessed what each line is. Tap a label to fix it, edit text right in place, and use <${Icon} name="merge" size=${13} style="display:inline;vertical-align:-2px" /> to join a line onto the one above.</p>
    <div class="sorter-legend">
      ${KINDS.map(({ k, label }) => html`<span class=${'tag k-' + k} style="background:color-mix(in srgb, var(--k) 16%, var(--card));color:var(--ink)">${label} <b>${counts[k]}</b></span>`)}
      ${history.length > 0 && html`<button class="tag" onClick=${() => { setLines(history[history.length - 1]); setHistory(history.slice(0, -1)); }}><${Icon} name="rotate" size=${13} /> Undo</button>`}
    </div>
    ${!lines.length && html`<${Empty} icon="search" title="No text found">The photo may be too blurry or dark. Go back and try again, or tap Next to type it in.</${Empty}>`}
    <ul class="sorter">
      ${lines.map((l, i) => html`<li class=${`sline k-${l.kind} ${l.kind}`} key=${l.id}>
        <textarea rows=${autoRows(l.text)} ref=${(el) => (editRefs.current[i] = el)} value=${l.text} onInput=${(e) => setText(i, e.target.value)} />
        ${l.kind === 'skip' && l.why && html`<div class="sline-why">${{ servings: 'Used for servings', time: 'Used for the time', heading: 'Section heading', 'page number': 'Page number', label: 'Label' }[l.why] || ''}</div>`}
        <div class="sline-bar">
          ${KINDS.map(({ k, label }) => html`<button class=${`kind k-${k}` + (l.kind === k ? ' on' : '')} onClick=${() => setKind(i, k)}>${label}</button>`)}
          <span class="grow" />
          <button class="mini" aria-label="More" onClick=${async () => {
            const v = await confirmDialog({ title: 'This line', choices: [
              { label: 'Join onto the line above', value: 'merge' },
              { label: 'Split at the cursor', value: 'split' },
              { label: 'Everything from here down is Steps', value: 'steps' },
              { label: 'Everything from here down is Ingredients', value: 'ings' },
              { label: 'Delete this line', value: 'del' },
            ] });
            if (v === 'merge') mergeUp(i); else if (v === 'split') split(i, editRefs.current[i]); else if (v === 'steps') setRestBelow(i, 'step'); else if (v === 'ings') setRestBelow(i, 'ingredient'); else if (v === 'del') remove(i);
          }}><${Icon} name="more" size=${18} stroke=${3} /></button>
          ${i > 0 && html`<button class="mini" aria-label="Join onto line above" onClick=${() => mergeUp(i)}><${Icon} name="merge" size=${17} /></button>`}
        </div>
      </li>`)}
    </ul>
    <div class="editor-actions">
      <button class="btn primary" onClick=${done}>Looks right — review recipe <${Icon} name="chevron" size=${18} /></button>
    </div>
  </main>`;
}

function PhotoImg({ id }) {
  const [u, setU] = useState(null);
  useEffect(() => { import('../store.js').then((m) => m.imageURL(id)).then(setU); }, [id]);
  return u ? html`<img src=${u} alt="Original" />` : null;
}
