import { html, useState, useRef, useEffect } from '../../vendor/preact-htm.js';
import { Icon } from '../icons.js';
import { toast } from '../store.js';
import { TopBar, Spinner } from '../ui.js';
import { go, useRoute } from '../router.js';
import { setDraft, drafts, clearQueue } from '../drafts.js';
import { parseRecipeHtml, printCandidates, pageLines } from '../lib/webrecipe.js';
import { fetchPage, keepImage, BlockedError, hasLocalProxy } from '../lib/fetching.js';
import { draftFromPage } from '../lib/recipeparse.js';
import { domainOf } from '../lib/format.js';
import { useStore } from '../store.js';
import { pickFiles } from './importPhoto.js';
import { BulkUrlForm } from './importQueue.js';
import { loadQueue, findUrls, queueCounts } from '../lib/queue.js';

// Bookmark you run on a recipe page in Safari. It copies a trimmed copy of the
// page (only the page you're on) so you can paste it into the app.
export const BOOKMARKLET = `javascript:(function(){var d=document.documentElement.cloneNode(true);d.querySelectorAll('script:not([type="application/ld+json"]),style,svg,noscript,iframe,link,video,canvas,template').forEach(function(e){e.remove()});var s='RECIPEBOX1 '+JSON.stringify({u:location.href,h:d.outerHTML.slice(0,1500000)});var b=document.createElement('div');b.style.cssText='position:fixed;z-index:2147483647;left:12px;right:12px;bottom:28px;padding:18px;border-radius:18px;background:#C8553D;color:#fff;font:700 17px -apple-system,system-ui,sans-serif;text-align:center;box-shadow:0 10px 40px rgba(0,0,0,.35);cursor:pointer';b.innerHTML='Tap to copy this recipe<br><span style="font-weight:400;font-size:14px;opacity:.85">then open Recipe Box and tap Paste</span>';function done(){b.innerHTML='\\u2713 Copied! Now open Recipe Box \\u2192 + \\u2192 From a website \\u2192 Paste';setTimeout(function(){b.remove()},5000)}function fb(){var t=document.createElement('textarea');t.value=s;t.style.cssText='position:fixed;top:0;opacity:0';document.body.appendChild(t);t.focus();t.select();t.setSelectionRange(0,s.length);try{document.execCommand('copy')}catch(e){}t.remove();done()}b.onclick=function(){if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(s).then(done,fb)}else fb()};document.body.appendChild(b)})();`;

// For the iPhone "Send to Recipe Box" shortcut (Run JavaScript on Web Page):
// the same trimmed copy of the page as the bookmark, handed back to the shortcut.
export const SHORTCUT_JS = `var d=document.documentElement.cloneNode(true);d.querySelectorAll('script:not([type="application/ld+json"]),style,svg,noscript,iframe,link,video,canvas,template').forEach(function(e){e.remove()});completion('RECIPEBOX1 '+JSON.stringify({u:location.href,h:d.outerHTML.slice(0,1500000)}));`;

async function finishDraft(parsed, setBusy) {
  const d = parsed.draft;
  setBusy('Saving the photo…');
  const hero = d.hero_url ? await keepImage(d.hero_url) : null;
  const { hero_url, ...rest } = d;
  setDraft({ ...rest, hero_image: hero, original_photos: [], tags: [], _key: Math.random() });
  go('/review', { replace: true });
}

// Pasted or copied recipe text: read with the same page reader as photos and
// PDFs (Ingredients / Instructions / Notes), then straight to the review screen.
// "Sort them line by line" there fixes anything that landed in the wrong place.
export function sendTextToSorter(text, extra = {}) {
  const { draft, sort } = draftFromPage(text, { source: extra.source || 'manual', source_url: extra.source_url || '' });
  if (extra.titleHint && draft.title === 'Untitled recipe') draft.title = extra.titleHint;
  drafts.sort = sort;
  setDraft({ ...draft, _key: Math.random(), _scan: { quality: null } });
  go('/review');
}

// A print page (or any page without a recipe card) read as text with the page reader.
function draftFromPageText(htmlText, sourceUrl) {
  const { draft, sort } = draftFromPage(pageLines(htmlText), { source: 'url', source_url: sourceUrl });
  if (!draft.ingredients.length || !draft.steps.length) return null;
  drafts.sort = sort;
  setDraft({ ...draft, source_url: sourceUrl, _key: Math.random(), _scan: { quality: null } });
  go('/review', { replace: true });
  return true;
}
const complete = (p) => p.found && p.draft.ingredients.length && p.draft.steps.length;

export function UrlImport() {
  const st = useStore();
  const route = useRoute();
  const [mode, setMode] = useState(() => (location.hash.includes('many') ? 'many' : 'one'));
  const [url, setUrl] = useState(() => route.query.get('url') || '');
  const [paste, setPaste] = useState(() => (route.query.get('url') ? '' : route.query.get('text') || ''));
  const [busy, setBusy] = useState(null);
  const [blocked, setBlocked] = useState(null); // { url, print, why }
  const [error, setError] = useState('');
  const [proxy, setProxy] = useState(false);
  const inputRef = useRef();
  const pasteRef = useRef();
  useEffect(() => {
    clearQueue();
    loadQueue();
    hasLocalProxy().then(setProxy);
    // shared into the app (Android / desktop Chrome share sheet), or a link straight to the paste box
    const shared = route.query.get('url') || (route.query.get('text') || '').match(/https?:\/\/\S+/)?.[0];
    if (shared) fetchUrl(shared);
    else if (route.query.get('paste') || route.query.get('text')) setTimeout(() => goPaste(), 300);
    else setTimeout(() => inputRef.current?.focus(), 300);
  }, []);

  const goPaste = () => { const el = pasteRef.current; if (!el) return; el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.focus({ preventScroll: true }); };

  const handleHtml = async (htmlText, pageUrl) => {
    const parsed = parseRecipeHtml(htmlText, pageUrl);
    if (complete(parsed)) { await finishDraft(parsed, setBusy); return; }
    if (draftFromPageText(htmlText, pageUrl)) return;
    if (parsed.found) { await finishDraft(parsed, setBusy); return; }
    throw new Error('I couldn’t find a recipe on that page.');
  };

  // 1. the page itself (if it has a full recipe card), 2. its print version,
  // 3. the page's text, 4. tell you which fallback to use.
  const fetchUrl = async (u) => {
    u = u.trim();
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    setUrl(u); setError(''); setBlocked(null);
    setBusy(`Reading ${domainOf(u) || 'the page'}…`);
    let page = null, why = 'blocked';
    try { page = await fetchPage(u); }
    catch (e) {
      if (!(e instanceof BlockedError)) why = /\b(401|403|429|451|503)\b/.test(e.message || '') ? 'blocked' : 'error';
      if (why === 'error') { setError(e.message || String(e)); setBusy(null); return; }
    }
    let parsed = null;
    if (page) {
      parsed = parseRecipeHtml(page.html, page.finalUrl);
      if (complete(parsed)) { await finishDraft(parsed, setBusy); return; }
    }
    const prints = printCandidates(page?.finalUrl || u, page?.html);
    for (const p of prints.slice(0, 3)) {
      setBusy('Trying the print version…');
      try {
        const pr = await fetchPage(p);
        // print pages are laid out like a printout: read them with the page reader
        if (draftFromPageText(pr.html, u)) return;
        const pp = parseRecipeHtml(pr.html, u);
        if (complete(pp)) { pp.draft.source_url = u; await finishDraft(pp, setBusy); return; }
      } catch {}
    }
    if (page) {
      if (draftFromPageText(page.html, page.finalUrl)) return;
      if (parsed?.found) { await finishDraft(parsed, setBusy); return; }
      why = 'norecipe';
    }
    setBlocked({ url: u, print: prints[0] || null, why });
    setBusy(null);
    setTimeout(() => document.getElementById('blocked')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  };

  // Accepts: a link, a "Recipe Grabber" copy, raw page HTML, or plain recipe text.
  const usePasted = async (text) => {
    const t = (text ?? paste).trim();
    if (!t) return;
    setError('');
    try {
      if (t.startsWith('RECIPEBOX1 ')) {
        const { u, h } = JSON.parse(t.slice(11));
        setBusy('Reading the recipe…');
        await handleHtml(h, u);
      } else if (findUrls(t).length > 1 && t.split(/\s+/).every((w) => !w || findUrls(w).length || /^[,;]$/.test(w))) {
        setPasteForMany(t); setMode('many'); return;
      } else if (/^https?:\/\/\S+$/i.test(t)) {
        setUrl(t); await fetchUrl(t);
      } else if (/<(html|body|script|div)[\s>]/i.test(t)) {
        setBusy('Reading the recipe…');
        await handleHtml(t, url || '');
      } else {
        sendTextToSorter(t, { source: url ? 'url' : 'manual', source_url: url || '' });
      }
    } catch (e) { setError(e.message || String(e)); setBusy(null); }
  };

  const fromClipboard = async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (!t) { toast('Clipboard is empty'); return; }
      setPaste(t.length > 4000 ? `(${Math.round(t.length / 1000)} KB copied from a page)` : t);
      usePasted(t);
    } catch { toast('Long-press the box below and choose Paste'); }
  };

  const [pasteForMany, setPasteForMany] = useState('');
  if (busy) return html`<main class="view no-tabs"><${TopBar} title="From a website" /><${Spinner} label=${busy} /></main>`;
  const q = st.importQueue || [];
  const qc = queueCounts(q);

  const tabs = html`<div class="seg" role="tablist" style="margin-bottom:16px">
    <button role="tab" aria-selected=${mode === 'one'} class=${mode === 'one' ? 'on' : ''} onClick=${() => setMode('one')}><${Icon} name="link" size=${16} /> One link</button>
    <button role="tab" aria-selected=${mode === 'many'} class=${mode === 'many' ? 'on' : ''} onClick=${() => setMode('many')}><${Icon} name="layers" size=${16} /> Several links</button>
  </div>`;

  if (mode === 'many') return html`<main class="view no-tabs">
    <${TopBar} title="From websites" />
    ${tabs}
    <${BulkUrlForm} key=${pasteForMany} initial=${pasteForMany} onStarted=${() => go('/add/queue')} />
    ${q.length > 0 && html`<div class="menu-label" style="margin-top:22px">Import list</div>
      <button class="btn ghost block" onClick=${() => go('/add/queue')}><${Icon} name="layers" size=${18} /> ${qc.total} link${qc.total === 1 ? '' : 's'} · ${qc.imported} imported · ${qc.review} to review · ${qc.failed} failed</button>`}
    <p class="hint" style="text-align:center;margin-top:12px"><${Icon} name="lock" size=${13} style="display:inline;vertical-align:-2px" /> Each link is read from its own website, one at a time.</p>
  </main>`;

  return html`<main class="view no-tabs">
    <${TopBar} title="From a website" />
    ${tabs}
    <form onSubmit=${(e) => { e.preventDefault(); fetchUrl(url); }}>
      <label class="field"><span class="label">Recipe link</span>
        <input ref=${inputRef} class="input" type="url" inputmode="url" autocapitalize="off" autocorrect="off" placeholder="https://…" value=${url} onInput=${(e) => setUrl(e.target.value)} />
      </label>
      <div class="btn-row">
        <button type="button" class="btn ghost" onClick=${fromClipboard}><${Icon} name="clipboard" size=${18} /> Paste</button>
        <button type="submit" class="btn primary" disabled=${!url.trim()}><${Icon} name="download" size=${18} /> Get recipe</button>
      </div>
    </form>
    <p class="hint" style="text-align:center;margin-top:10px"><${Icon} name="lock" size=${13} style="display:inline;vertical-align:-2px" /> The app only contacts that website (and its print page).</p>
    ${error && html`<div class="banner warn"><${Icon} name="x" size=${20} /><div>${error}</div></div>`}

    ${blocked && html`<div class="card blocked-card" id="blocked">
      <h3>${blocked.why === 'norecipe' ? 'I couldn’t find the recipe on that page.' : 'This site blocked us.'}</h3>
      <p>Try the print version, or copy and paste the recipe text.</p>
      ${blocked.print && html`<a class="btn primary block" href=${blocked.print} target="_blank" rel="noopener noreferrer"><${Icon} name="printer" size=${18} /> Open the print version</a>
        <p class="hint" style="margin:6px 2px 12px">On the print page, press and hold the text, choose <b>Select All</b>, then <b>Copy</b>. Come back here and paste it in the box below. If it says “page not found”, <a class="text-btn" style="padding:0" href=${blocked.url} target="_blank" rel="noopener noreferrer">open the recipe</a> and tap its own <b>Print</b> button instead.</p>`}
      <button class="btn ${blocked.print ? 'ghost' : 'primary'} block" onClick=${goPaste}><${Icon} name="clipboard" size=${18} /> Paste recipe text</button>
      <details class="more-ways" style="margin-top:12px"><summary>Other ways</summary>
        <p><b>Share from Safari</b> — with the one-time “Send to Recipe Box” shortcut, tap Share on the recipe page, then the shortcut. <a class="text-btn" style="padding:0" href="#/more/about?share=1">Set it up</a></p>
        <p><b>Save it as a PDF</b> — in Safari tap Share → <b>Print</b> (or <b>Options → PDF</b>) → Save to Files, then import the PDF here.</p>
        <button class="btn ghost block" onClick=${async () => { const f = await pickFiles(false); if (f?.length) go('/add/photo'); }}><${Icon} name="file" size=${18} /> Import a PDF</button>
        <p style="margin-top:10px"><b>Recipe Grabber bookmark</b> — copies the recipe card from the page. <a class="text-btn" style="padding:0" href="#/more/about?grabber=1">Set it up</a></p>
      </details>
    </div>`}

    <div class="paste-section">
      <h3 class="paste-title"><${Icon} name="clipboard" size=${20} /> Paste recipe text</h3>
      <p class="hint" style="margin:0 2px 8px">Copy the recipe from any page or email, paste it here. Headings like Ingredients, Instructions and Notes are used to sort it.</p>
      <textarea ref=${pasteRef} class="textarea paste-box big" placeholder=${'Easy Super Green Soup\n\nIngredients\n• 2 tablespoons olive oil\n• 1 onion, chopped\n…\n\nInstructions\n1. Warm the oil…\n\nNotes\n…'} value=${paste} onInput=${(e) => setPaste(e.target.value)} />
      <div class="btn-row" style="margin-top:10px">
        <button type="button" class="btn ghost" onClick=${fromClipboard}><${Icon} name="clipboard" size=${18} /> Paste from clipboard</button>
        <button class="btn primary" disabled=${!paste.trim()} onClick=${() => usePasted()}><${Icon} name="sparkle" size=${18} /> Read it</button>
      </div>
    </div>
    ${proxy && html`<p class="hint">Running from the Recipe Box server on your computer, so links are fetched directly.</p>`}
  </main>`;
}
