import { html, useState, useEffect, useRef } from '../../vendor/preact-htm.js';
import { Icon } from '../icons.js';
import { saveImage, toast, discardImages } from '../store.js';
import { TopBar, Spinner, Progress, Empty, confirmDialog, goBack } from '../ui.js';
import { go } from '../router.js';
import { drafts, setDraft, setQueue, clearQueue } from '../drafts.js';
import { rotate90, canvasToBlob, drawScaled } from '../lib/image.js';
import { recognize, readPrepared } from '../lib/ocr.js';
import { loadPhoto, findPage, warpColor, prepareScan } from '../lib/scan.js';
import { openPdf, pageText, renderPage } from '../lib/pdfimport.js';
import { classifyText, linesToRecipe } from '../lib/textparse.js';
import { draftFromPage, joinPages, parseRecipePage } from '../lib/recipeparse.js';
import { openViewer } from '../actions.js';
import { readerLabel, readWithClaude, claudeDraft, checkSummary, explainError, markClaudeDown, readByLabel } from '../lib/claude.js';
import { queueFiles } from '../lib/readers.js';
import { addItems } from '../lib/queue.js';

// ---------- choosing files ----------
export function pickFiles(camera) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = camera ? 'image/*' : 'image/*,application/pdf';
    if (camera) input.capture = 'environment';
    else input.multiple = true;
    input.style.display = 'none';
    input.onchange = () => { clearQueue(); drafts.pdf = null; drafts.scan = null; drafts.pendingGroup = null; drafts.asPages = false; drafts.pdfFree = false; drafts.files = [...input.files]; resolve(drafts.files); input.remove(); };
    input.addEventListener('cancel', () => { resolve([]); input.remove(); });
    document.body.appendChild(input);
    input.click();
  });
}

const isPdf = (f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name || '');

export function PhotoImport() {
  const [, force] = useState(0);
  const files = drafts.files || [];
  if (!files.length && drafts.scan?.pages) return html`<${ScanFlow} files=${[]} />`;
  if (!files.length) return html`<main class="view no-tabs"><${TopBar} title="Scan a recipe" /><${Empty} icon="camera" title="No photo chosen">Go back and tap + to take or pick a photo.</${Empty}></main>`;
  const pdf = files.find(isPdf);
  // several photos (or PDFs) at once, not pages being added to a scan: separate recipes, or one?
  if (files.length > 1 && !drafts.scan?.pages && !drafts.asPages) return html`<${ManyFiles} files=${files} onPages=${() => { drafts.asPages = true; drafts.files = files.filter((f) => !isPdf(f)); force((n) => n + 1); }} />`;
  if (pdf && files.length === 1) return html`<${PdfImport} file=${pdf} key=${pdf.name + pdf.size} />`;
  return html`<${ScanFlow} files=${files.filter((f) => !isPdf(f))} />`;
}

// ---------- several photos at once ----------
function ManyFiles({ files, onPages }) {
  const [busy, setBusy] = useState(false);
  const photos = files.filter((f) => !isPdf(f)).length;
  const pdfs = files.length - photos;
  const reader = readerLabel();
  const separate = async () => {
    setBusy(true);
    const n = await queueFiles(files, { category: '', subcategory: null });
    const rep = queueFiles.repeats || 0;
    drafts.files = [];
    if (rep) toast(`${rep} ${rep === 1 ? 'was' : 'were'} already added before, so ${rep === 1 ? 'it was' : 'they were'} skipped`);
    if (!n && !rep) toast('None of those could be opened');
    go('/add/queue', { replace: true });
  };
  return html`<main class="view no-tabs">
    <${TopBar} title=${`${files.length} ${pdfs ? 'files' : 'photos'}`} />
    <div class="menu-label">What are they?</div>
    <div class="add-options">
      <button class="add-opt" style="--c:#4A88C4" disabled=${busy} onClick=${separate}><span class="ic"><${Icon} name="layers" size=${24} /></span><span><b>Separate recipes</b>
        <small>Each ${pdfs ? 'photo or PDF page' : 'photo'} is its own recipe. ${reader.claude ? 'Several are read at once; recipes that read cleanly are saved straight to your box, the rest wait for you to check.' : 'They’re read one after another on this device, then you check each one.'}</small></span></button>
      ${photos > 1 && !pdfs && html`<button class="add-opt" style="--c:#5FA05C" disabled=${busy} onClick=${onPages}><span class="ic"><${Icon} name="file" size=${24} /></span><span><b>Pages of one recipe</b><small>Read together, in order, as one recipe</small></span></button>`}
    </div>
    <p class="hint reader-line"><${Icon} name=${reader.claude ? 'sparkle' : 'lock'} size=${13} /> ${reader.text}${reader.claude ? ' per recipe' : ''}</p>
    ${busy && html`<${Spinner} label="Adding them to the list…" />`}
  </main>`;
}

// ---------- photos: crop → read → check → editor ----------
// Pages are kept small in memory (a preview + the file); the full-size photo is
// only decoded while that page is being read.
async function makePage(file) {
  const full = await loadPhoto(file, 1600);
  const preview = drawScaled(full, 1400);
  const q = findPage(preview);
  return { file, preview, turn: 0, quad: q ? q.map((p) => ({ x: p.x / preview.width, y: p.y / preview.height })) : null, auto: !!q };
}
const WHOLE = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }];

function ScanFlow({ files }) {
  const st = drafts.scan || (drafts.scan = { pages: null, cur: 0, crisp: false });
  const [, force] = useState(0);
  const rerender = () => force((n) => n + 1);
  const [stage, setStage] = useState(st.pages ? 'crop' : 'load'); // load | crop | reading | poor
  const [prog, setProg] = useState(null);
  const [result, setResult] = useState(null);

  useEffect(() => {
    if (st.pages && !files.length) return;
    (async () => {
      const add = [];
      for (const f of files) { try { add.push(await makePage(f)); } catch (e) { toast(e.message); } }
      st.pages = [...(st.pages || []), ...add];
      if (add.length && st.pages.length > add.length) st.cur = st.pages.length - add.length;
      drafts.files = [];
      if (!st.pages.length) { drafts.scan = null; goBack('/'); return; }
      setStage('crop'); rerender();
    })();
  }, []);

  const pages = st.pages || [];
  const page = pages[st.cur];

  const rotate = () => {
    const p = page; p.preview = rotate90(p.preview, 1); p.turn = (p.turn + 90) % 360;
    const q = findPage(p.preview);
    p.quad = q ? q.map((c) => ({ x: c.x / p.preview.width, y: c.y / p.preview.height })) : null; p.auto = !!q;
    rerender();
  };
  const removePage = () => { pages.splice(st.cur, 1); st.cur = Math.max(0, st.cur - 1); if (!pages.length) { drafts.scan = null; goBack('/'); } else rerender(); };
  const addPage = () => { st.adding = true; go('/add/camera'); };
  const cancel = async () => {
    if (await confirmDialog({ title: 'Stop scanning?', message: 'These photos won’t be saved.', confirm: 'Stop', danger: true })) { drafts.scan = null; goBack('/'); }
  };

  const reader = readerLabel();
  const read = async () => {
    if (reader.claude && !st.free) return readClaude();
    setStage('reading');
    const photos = []; const reads = []; let worst = null;
    try {
      for (let i = 0; i < pages.length; i++) {
        const p = pages[i];
        const say = (label, f) => setProg({ label, p: (i + (f || 0)) / pages.length, page: i });
        say('Opening the photo…', 0);
        let full = await loadPhoto(p.file);
        for (let t = 0; t < p.turn; t += 90) { const r = rotate90(full, 1); full.width = 0; full = r; }
        let quad = (p.quad || WHOLE).map((c) => ({ x: c.x * full.width, y: c.y * full.height }));
        // corners found automatically are found again on the full-size photo, where the edges are sharper
        if (p.auto && p.quad) { const fine = findPage(full); if (fine) quad = fine; }
        // a page already read with the same crop isn't read again (adding page 2 keeps page 1)
        const key = JSON.stringify([p.quad, p.turn, st.crisp]);
        let r = p.read?.key === key ? p.read : null;
        if (!r) {
          say('Straightening and sharpening…', 0.05);
          await new Promise((res) => setTimeout(res, 30));
          const got = await readPrepared(full, { quad, crisp: st.crisp }, (label, f) => say(label, 0.05 + f * 0.9));
          r = p.read = { key, lines: got.lines, title: got.title, text: got.text, quality: got.quality, rot: got.prepared.info.rot || 0, cleaned: got.prepared.canvas };
        }
        // keep the photo: the cropped page turned the way the reader found upright, and the untouched original
        say('Saving the photo…', 0.97);
        let flat = p.quad ? warpColor(full, quad, 2000) : drawScaled(full, 2000);
        const quarter = ((Math.round(r.rot / 90) % 4) + 4) % 4;
        for (let k = 0; k < quarter; k++) { const t = rotate90(flat, 1); flat.width = 0; flat = t; }
        photos.push(await saveImage(await canvasToBlob(flat, 'image/jpeg', 0.85)));
        if (p.quad) { const o = drawScaled(full, 2000); photos.push(await saveImage(await canvasToBlob(o, 'image/jpeg', 0.82))); o.width = 0; }
        flat.width = 0;
        full.width = 0;
        reads.push(r);
        if (!worst || r.quality.score < worst.score) worst = { ...r.quality, page: i };
      }
    } catch (e) {
      console.error(e); await discardImages(photos); setStage('crop'); toast(e.message || 'Something went wrong reading the photo'); return;
    }
    // "Page 2 of 2" photographed first? put the pages in the order they say
    const nums = reads.map((r) => parseRecipePage(r.lines).pages);
    let order = reads.map((_, i) => i);
    if (nums.every((n) => n) && new Set(nums.map((n) => n.n)).size === nums.length) order.sort((a, b) => nums[a].n - nums[b].n);
    const res = { reads: order.map((i) => reads[i]), photos, quality: worst, cleaned: reads.map((r) => r.cleaned), title: order.map((i) => reads[i].title).find(Boolean) || null };
    setResult(res);
    // the printout says there are more pages than were photographed
    const of = Math.max(0, ...nums.filter(Boolean).map((n) => n.of));
    const missing = of > pages.length && of <= 6 ? Array.from({ length: of }, (_, k) => k + 1).filter((n) => !nums.some((x) => x?.n === n)) : [];
    if (missing.length && !st.skipMore) { setStage('more'); res.missing = missing; res.of = of; res.seen = nums.find(Boolean).n; return; }
    if (worst.level === 'poor') setStage('poor'); else finish(res);
  };

  // Claude reads the cropped pages; the code checks what it read.
  const readClaude = async () => {
    setStage('reading');
    const photos = []; const canvases = [];
    const t0 = Date.now();
    const tick = setInterval(() => setProg((p) => p && { ...p, secs: Math.round((Date.now() - t0) / 1000) }), 1000);
    try {
      for (let i = 0; i < pages.length; i++) {
        const p = pages[i];
        setProg({ label: `Preparing ${pages.length > 1 ? `page ${i + 1}` : 'the photo'}…`, secs: 0, claude: true });
        let full = await loadPhoto(p.file, 3000);
        for (let t = 0; t < p.turn; t += 90) { const r = rotate90(full, 1); full.width = 0; full = r; }
        let quad = (p.quad || WHOLE).map((c) => ({ x: c.x * full.width, y: c.y * full.height }));
        if (p.auto && p.quad) { const fine = findPage(full); if (fine) quad = fine; }
        const flat = p.quad ? warpColor(full, quad, 2576) : drawScaled(full, 2576);
        const keep = drawScaled(flat, 2000);
        photos.push(await saveImage(await canvasToBlob(keep, 'image/jpeg', 0.85))); keep.width = 0;
        if (p.quad) { const o = drawScaled(full, 2000); photos.push(await saveImage(await canvasToBlob(o, 'image/jpeg', 0.82))); o.width = 0; }
        full.width = 0;
        canvases.push(flat);
      }
      const res = await readWithClaude(canvases, { onStatus: (label) => setProg((p) => ({ ...p, label })) });
      const draft = claudeDraft(res, { photos });
      const check = checkSummary(res);
      setResult({ claude: true, draft, check, photos });
      if (check.status === 'incomplete' && !st.skipMore) { setStage('missing'); return; }
      finishClaude(draft);
    } catch (e) {
      console.error(e);
      await discardImages(photos);
      const why = explainError(e);
      if (why.kind === 'abort') { setStage('crop'); return; }
      if (why.fallback) {
        if (['key', 'credit'].includes(why.kind)) markClaudeDown(why.text);
        toast(`${why.text} Reading it on this device instead.`, { duration: 6000 });
        st.free = true; clearInterval(tick); return read();
      }
      setStage('crop'); toast(why.text);
    } finally { clearInterval(tick); canvases.forEach((c) => { c.width = 0; }); }
  };
  const finishClaude = (draft) => {
    drafts.sort = null;
    setDraft({ ...draft, _key: Math.random() });
    drafts.scan = null; drafts.asPages = false;
    go('/review', { replace: true });
  };
  // keep an incomplete recipe as a draft on the import list, with its photos, to finish later
  const keepDraft = async () => {
    const files = [];
    for (const p of pages) files.push(await saveImage(p.file));
    await addItems([{ kind: 'photo', files, name: result.draft.title || 'Scanned recipe', status: 'incomplete', title: result.draft.title, draft: result.draft, check: result.check,
      note: result.check.missing?.length ? `Page ${result.check.missing[0]} of ${result.check.of} is missing — add it` : 'Part of the recipe is missing' }]);
    drafts.scan = null; drafts.asPages = false;
    toast('Kept on the Importing list as a draft');
    go('/add/queue', { replace: true });
  };

  const finish = (res, { blank = false } = {}) => {
    const { draft, sort } = draftFromPage(blank ? '' : joinPages(res.reads), { title: res.title, photos: res.photos, quality: blank ? null : res.quality });
    drafts.sort = sort;
    setDraft({ ...draft, title: blank ? '' : draft.title, ingredients: blank ? [] : draft.ingredients, _key: Math.random(),
      _scan: { quality: blank ? null : res.quality.level, typed: blank } });
    drafts.scan = null;
    go('/review', { replace: true });
  };
  const morePage = async () => { await discardImages(result.photos); setResult(null); setStage('crop'); addPage(); };
  const retry = async () => { await discardImages(result.photos); setResult(null); setStage('crop'); };

  if (stage === 'load') return html`<main class="view no-tabs"><${TopBar} title="Scan a recipe" /><${Spinner} label="Finding the page…" /></main>`;

  if (stage === 'reading' && prog?.claude) {
    const secs = prog.secs || 0;
    return html`<main class="view no-tabs"><${TopBar} title="Reading your recipe" back=${false} />
      <div style="padding:30px 10px;text-align:center">
        <div class="empty-icon" style="animation:spin 3s linear infinite"><${Icon} name="sparkle" size=${40} stroke=${1.4} /></div>
        <${Progress} value=${Math.min(0.92, secs / 60)} label=${`${prog.label}${secs > 2 ? ` ${secs} s` : ''}`} />
        <p class="hint" style="margin-top:20px">Usually 20–60 seconds. ${pages.length > 1 ? 'The pages are' : 'The photo is'} sent to Anthropic’s Claude to be read, and the app checks the result.</p>
      </div></main>`;
  }

  if (stage === 'missing') {
    const c = result.check;
    const next = c.missing?.[0];
    return html`<main class="view no-tabs">
      <${TopBar} title="Part of the recipe is missing" back=${false} />
      <div class="card poor-read">
        <div class="pr-icon"><${Icon} name="layers" size=${28} /></div>
        <h3>${next ? `This says “Page ${c.of - c.missing.length} of ${c.of}”` : 'The recipe continues on another page'}</h3>
        <p>${c.flags.filter((f) => f.level === 'incomplete').map((f) => f.message).join('. ')}. Nothing was made up to fill the gap.</p>
        <p>${next ? `Photograph page ${next} and it'll be read together with this one.` : 'Photograph the next page and it’ll be read together with this one.'}</p>
      </div>
      <div class="pr-actions">
        <button class="btn primary block" onClick=${morePage}><${Icon} name="camera" /> Photograph ${next ? `page ${next}` : 'the next page'}</button>
        <button class="btn ghost block" onClick=${keepDraft}><${Icon} name="clock" /> Keep it as a draft for later</button>
        <button class="text-btn" style="margin:6px auto;display:block" onClick=${() => { st.skipMore = true; finishClaude(result.draft); }}>Nothing’s missing — check it now</button>
      </div>
      <p class="hint" style="text-align:center">${readByLabel(c)}</p>
    </main>`;
  }

  if (stage === 'reading') {
    return html`<main class="view no-tabs"><${TopBar} title="Reading your recipe" back=${false} />
      <div style="padding:30px 10px;text-align:center">
        <div class="empty-icon" style="animation:spin 3s linear infinite"><${Icon} name="sparkle" size=${40} stroke=${1.4} /></div>
        <${Progress} value=${prog?.p || 0} label=${`${prog?.label || 'Getting ready…'}${pages.length > 1 && prog ? ` (page ${prog.page + 1} of ${pages.length})` : ''}`} />
        <p class="hint" style="margin-top:20px"><${Icon} name="lock" size=${13} style="display:inline;vertical-align:-2px" /> Reading happens right here on your device. The first time takes a little longer while the reader loads.</p>
      </div></main>`;
  }

  if (stage === 'more') {
    const next = result.missing[0];
    return html`<main class="view no-tabs">
      <${TopBar} title="There's another page" back=${false} />
      <div class="card poor-read">
        <div class="pr-icon"><${Icon} name="layers" size=${28} /></div>
        <h3>This says “Page ${result.seen} of ${result.of}”</h3>
        <p>The rest of the recipe is on ${result.missing.length > 1 ? `pages ${result.missing.join(' and ')}` : `page ${next}`}. Photograph it now and I'll join the text onto this recipe in order.</p>
      </div>
      <div class="pr-actions">
        <button class="btn primary block" onClick=${morePage}><${Icon} name="camera" /> Photograph page ${next}</button>
        <button class="btn ghost block" onClick=${() => { st.skipMore = true; if (result.quality.level === 'poor') setStage('poor'); else finish(result); }}>Continue without it</button>
      </div>
    </main>`;
  }

  if (stage === 'poor') {
    const q = result.quality;
    return html`<main class="view no-tabs">
      <${TopBar} title="Hmm, that didn’t read well" back=${false} />
      <div class="card poor-read">
        <div class="pr-icon"><${Icon} name="eye" size=${28} /></div>
        <h3>This photo didn't read well${pages.length > 1 ? ` (page ${q.page + 1})` : ''}</h3>
        <p>Rather than fill your recipe with jumbled text, I've stopped here. ${q.reasons.length ? `The reader says ${q.reasons.join(', and ')}.` : ''}</p>
        <ul class="pr-tips">
          <li>Fill the frame with the recipe and hold the phone flat above it</li>
          <li>More light, no shadow from your phone — near a window is best</li>
          <li>Hold steady a second so it's sharp; tap the text to focus</li>
          <li>Handwriting can't be read on the device — type those in</li>
        </ul>
        <details><summary>What the reader saw</summary><${CanvasView} canvas=${result.cleaned[q.page]} /></details>
      </div>
      <div class="pr-actions">
        <button class="btn primary block" onClick=${async () => { await discardImages(result.photos); drafts.scan = null; st.pages = null; go('/add/camera', { replace: true }); }}><${Icon} name="camera" /> Retake the photo</button>
        <button class="btn ghost block" onClick=${retry}><${Icon} name="crop" /> Adjust the crop and try again</button>
        <button class="btn ghost block" onClick=${() => finish(result, { blank: true })}><${Icon} name="pencil" /> Type it in, with the photo alongside</button>
        <button class="text-btn" style="margin:6px auto;display:block" onClick=${() => finish(result)}>Use what it found anyway</button>
      </div>
    </main>`;
  }

  // crop & confirm
  return html`<main class="view no-tabs scan-crop">
    <${TopBar} left=${html`<button class="text-btn" onClick=${cancel}>Cancel</button>`} title=${pages.length > 1 ? `Page ${st.cur + 1} of ${pages.length}` : 'Crop to the recipe'} />
    <${QuadCropper} key=${st.cur + ':' + page.turn} canvas=${page.preview} quad=${page.quad || WHOLE} onChange=${(q) => { page.quad = q; page.auto = false; }} />
    <p class="hint" style="text-align:center;margin:6px 0">${page.auto ? 'I found the page — drag the corners if it’s not quite right.' : 'Drag the corners to the edges of the recipe.'}</p>
    <div class="tools" style="justify-content:center;margin:6px 0 10px">
      <button onClick=${rotate}><${Icon} name="rotateR" size=${16} /> Rotate</button>
      <button onClick=${() => { page.quad = null; page.auto = false; rerender(); }}><${Icon} name="expand" size=${16} /> Whole photo</button>
      <button onClick=${() => { st.crisp = !st.crisp; rerender(); }} class=${st.crisp ? 'on' : ''}><${Icon} name="sun" size=${16} /> Extra crisp</button>
      ${pages.length > 1 && html`<button onClick=${removePage}><${Icon} name="trash" size=${16} /> Remove</button>`}
    </div>
    <div class="page-strip">
      ${pages.map((p, i) => html`<button class=${i === st.cur ? 'on' : ''} onClick=${() => { st.cur = i; rerender(); }} aria-label=${'Page ' + (i + 1)}><${CanvasView} canvas=${p.preview} thumb /></button>`)}
      <button class="add-page" onClick=${addPage} aria-label="Add another page"><${Icon} name="plus" /><small>Page</small></button>
    </div>
    <p class="hint reader-line"><${Icon} name=${reader.claude && !st.free ? 'sparkle' : 'lock'} size=${13} /> ${st.free ? 'Read on this device (free)' : reader.text}</p>
    <div class="editor-actions">
      <button class="btn primary" onClick=${read}><${Icon} name="sparkle" /> ${pages.length > 1 ? `Read all ${pages.length} pages` : 'Read the recipe'}</button>
    </div>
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

// Four free corners, so a page photographed at an angle comes out square.
function QuadCropper({ canvas, quad, onChange }) {
  const [q, setQ] = useState(quad);
  const [url] = useState(() => canvas.toDataURL('image/jpeg', 0.82));
  const box = useRef(); const drag = useRef(-1);
  const down = (i) => (e) => { e.preventDefault(); drag.current = i; box.current.setPointerCapture?.(e.pointerId); };
  const move = (e) => {
    if (drag.current < 0) return;
    const rc = box.current.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - rc.left) / rc.width)), y = Math.min(1, Math.max(0, (e.clientY - rc.top) / rc.height));
    setQ((old) => { const n = old.map((p, j) => (j === drag.current ? { x, y } : p)); onChange(n); return n; });
  };
  const up = () => { drag.current = -1; };
  const pts = q.map((p) => `${p.x * 100},${p.y * 100}`).join(' ');
  return html`<div class="quad-stage">
    <div class="quad-box" ref=${box} onPointerMove=${move} onPointerUp=${up} onPointerCancel=${up} style=${`aspect-ratio:${canvas.width}/${canvas.height};--ar:${canvas.width / canvas.height}`}>
      <img src=${url} draggable="false" alt="Your photo" />
      <svg viewBox="0 0 100 100" preserveAspectRatio="none">
        <path d=${`M0,0H100V100H0Z M${pts.split(' ').join(' L')}Z`} fill="rgba(0,0,0,.5)" fill-rule="evenodd" />
        <polygon points=${pts} fill="none" stroke="#fff" stroke-width="0.6" vector-effect="non-scaling-stroke" style="stroke-width:2.5px" />
      </svg>
      ${q.map((p, i) => html`<i class="qh" style=${`left:${p.x * 100}%;top:${p.y * 100}%`} onPointerDown=${down(i)} />`)}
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
    if (readerLabel().claude && !drafts.pdfFree) return runGroupClaude(d, pagesNums);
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
          t = (await readPrepared(c, {}, (label, p) => setWork({ label: `Page ${n}: ${label}`, p: (k + p) / pagesNums.length }))).text;
        }
        c.width = 0;
        text += (text ? '\n\n' : '') + t;
      }
      const { draft, sort } = draftFromPage(text, { photos, source: 'photo', quality: { level: 'good' } });
      drafts.sort = sort;
      setDraft({ ...draft, _key: Math.random() });
      go('/review', { replace: true });
    } catch (e) { setWork(null); setErr(e.message || String(e)); }
  };

  // Claude reads the page images, with the PDF's own text (if it has any) so numbers come out exact.
  const runGroupClaude = async (d, pagesNums) => {
    const photos = []; const canvases = []; let text = '';
    try {
      for (let k = 0; k < pagesNums.length; k++) {
        const n = pagesNums[k];
        setWork({ label: `Preparing page ${n}…`, p: 0.05 });
        const c = await renderPage(d, n, 2576);
        const small = drawScaled(c, 1800);
        photos.push(await saveImage(await canvasToBlob(small, 'image/jpeg', 0.82)));
        small.width = 0;
        canvases.push(c);
        const t = await pageText(d, n);
        if (t) text += (text ? '\n\n' : '') + `[page ${n}]\n` + t;
      }
      const t0 = Date.now();
      let label = 'Claude is reading it…';
      const tick = setInterval(() => { const secs = Math.round((Date.now() - t0) / 1000); setWork({ label: `${label} ${secs} s`, p: Math.min(0.92, secs / 60) }); }, 1000);
      let res;
      try { res = await readWithClaude(canvases, { extra: text, onStatus: (l) => { label = l; } }); } finally { clearInterval(tick); }
      const draft = claudeDraft(res, { photos, source: 'photo' });
      drafts.sort = null;
      setDraft({ ...draft, _key: Math.random() });
      go('/review', { replace: true });
    } catch (e) {
      console.error(e);
      await discardImages(photos);
      const why = explainError(e);
      if (why.fallback) {
        if (['key', 'credit'].includes(why.kind)) markClaudeDown(why.text);
        toast(`${why.text} Reading it on this device instead.`, { duration: 6000 });
        drafts.pdfFree = true;
        return runGroup(d, pagesNums);
      }
      setWork(null); setErr(why.text);
    } finally { canvases.forEach((c) => { c.width = 0; }); }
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
      <p>${info.pages} page${info.pages === 1 ? '' : 's'} · ${readerLabel().claude ? (info.hasText ? 'has real text, sent along with the pages' : 'scanned pages') : info.hasText ? 'has real text — no scanning needed' : 'scanned pages — will be read with on-device OCR'}</p>
      <p class="hint reader-line"><${Icon} name=${readerLabel().claude ? 'sparkle' : 'lock'} size=${13} /> ${readerLabel().text}${readerLabel().claude && info.pages > 1 ? ' per recipe' : ''}</p>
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
