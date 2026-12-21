import { html, useState, useEffect } from '../../vendor/preact-htm.js';
import { Icon } from '../icons.js';
import { state, setState, saveSettings, toast } from '../store.js';
import { Sheet, Progress, catOf } from '../ui.js';
import { sortRecipes } from '../lib/format.js';
import { makePdf } from '../lib/pdfexport.js';
import { stopSelecting } from '../actions.js';

export function fileSlug(s) { return String(s || 'recipes').replace(/[^\w\s-]/g, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'recipes'; }

// Share sheet on iPhone (Save to Files, Print, AirDrop…), download elsewhere.
export async function shareOrDownload(blob, filename) {
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: filename }); return 'shared'; }
    catch (e) { if (e.name === 'AbortError') return 'cancelled'; }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  return 'downloaded';
}

export function ExportSheet() {
  const opts = state.exportSheet;
  const s = state;
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [photos, setPhotosState] = useState(!!state.settings.exportPhotos);
  const setPhotos = (v) => { setPhotosState(v); saveSettings({ exportPhotos: v }); };
  const [dividers, setDividers] = useState(true);
  const [work, setWork] = useState(null);
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (opts) { setTitle(opts.title || 'My Recipes'); setSubtitle(opts.subtitle || ''); setResult(null); setWork(null); }
  }, [opts]);
  if (!opts) return null;

  const recipes = (opts.ids || []).map((id) => s.recipes.find((r) => r.id === id)).filter(Boolean);
  const single = recipes.length === 1;
  const ordered = s.categories.flatMap((c) => sortRecipes(recipes.filter((r) => r.category === c.id)))
    .concat(recipes.filter((r) => !s.categories.some((c) => c.id === r.category)));
  const close = () => setState({ exportSheet: null });

  const build = async () => {
    setWork({ label: 'Getting ready…', p: 0.02 });
    try {
      const blob = await makePdf({
        recipes: ordered, categories: s.categories, title: single ? ordered[0].title : title.trim() || 'My Recipes',
        subtitle: subtitle.trim(), includePhotos: photos, dividers, paper: s.settings.paper,
        onProgress: (label, p) => setWork({ label, p }),
      });
      const name = fileSlug(single ? ordered[0].title : title) + '.pdf';
      setResult({ blob, name, url: URL.createObjectURL(blob), pages: null });
      setWork(null);
    } catch (e) {
      console.error(e);
      setWork(null);
      toast('Could not make the PDF: ' + (e.message || e));
    }
  };

  return html`<${Sheet} open onClose=${close} title=${result ? 'Your PDF is ready' : single ? 'Print or save as PDF' : 'Make a cookbook'}>
    ${result ? html`<div class="pdf-ready">
        <div class="big-ic"><${Icon} name=${single ? 'file' : 'book'} size=${38} stroke=${1.5} /></div>
        <p style="font-weight:700;margin:0 0 4px">${result.name}</p>
        <p class="hint" style="margin:0 0 18px">${(result.blob.size / 1024 / 1024).toFixed(1)} MB · ${single ? '1 recipe' : `${ordered.length} recipes`}</p>
        <div style="display:flex;flex-direction:column;gap:10px">
          <button class="btn primary block" onClick=${async () => { const r = await shareOrDownload(result.blob, result.name); if (r === 'downloaded') toast('Saved to your downloads'); }}><${Icon} name="share" /> Share, save or print</button>
          <a class="btn ghost block" href=${result.url} target="_blank" rel="noopener"><${Icon} name="eye" /> Open the PDF</a>
        </div>
        <p class="hint" style="margin-top:14px">To print from iPhone: tap <b>Share</b>, then <b>Print</b>. To keep it: <b>Save to Files</b>.</p>
        ${opts.fromSelection && html`<button class="text-btn" onClick=${() => { stopSelecting(true); close(); }}>Done — clear my selection</button>`}
      </div>`
    : work ? html`<div style="padding:24px 4px"><${Progress} value=${work.p} label=${work.label} /></div>`
    : html`<div>
        ${!single && html`
          <label class="field"><span class="label">Cookbook title</span><input class="input" value=${title} onInput=${(e) => setTitle(e.target.value)} style="font-family:var(--display);font-size:19px;font-weight:600" /></label>
          <label class="field"><span class="label">Subtitle <small>optional</small></span><input class="input" value=${subtitle} onInput=${(e) => setSubtitle(e.target.value)} placeholder="Dinner party · December 2026" /></label>`}
        <div class="card" style="padding:4px 14px">
          <label class="toggle"><span>Include photos<small>Off is faster and saves ink</small></span><input type="checkbox" checked=${photos} onChange=${(e) => setPhotos(e.target.checked)} /></label>
          ${!single && html`<label class="toggle" style="border-top:1px solid var(--line)"><span>Category title pages<small>A divider page before each category</small></span><input type="checkbox" checked=${dividers} onChange=${(e) => setDividers(e.target.checked)} /></label>`}
          <div class="toggle" style="border-top:1px solid var(--line)"><span>Paper</span>
            <div class="seg" style="width:170px">${['letter', 'a4'].map((p) => html`<button class=${s.settings.paper === p ? 'on' : ''} onClick=${() => saveSettings({ paper: p })}>${p === 'a4' ? 'A4' : 'Letter'}</button>`)}</div>
          </div>
        </div>
        ${!single && html`<div class="menu-label">${ordered.length} recipes · grouped by category</div>
          <ul class="export-list">${ordered.map((r) => html`<li style=${`--c:${catOf(r).color}`}><span class="dot" /><span>${r.title}</span>${r.is_favorite && html`<${Icon} name="heart" size=${14} fill="var(--heart)" stroke=${0} />`}</li>`)}</ul>`}
        <button class="btn primary block" style="margin-top:8px" onClick=${build} disabled=${!ordered.length}><${Icon} name=${single ? 'printer' : 'book'} /> ${single ? 'Make PDF' : 'Make my cookbook'}</button>
        ${!single && html`<p class="hint" style="text-align:center">Cover page · table of contents · each recipe on its own page</p>`}
      </div>`}
  </${Sheet}>`;
}
