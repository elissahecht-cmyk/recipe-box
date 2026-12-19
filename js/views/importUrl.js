import { html, useState, useRef, useEffect } from '../../vendor/preact-htm.js';
import { Icon } from '../icons.js';
import { toast } from '../store.js';
import { TopBar, Spinner } from '../ui.js';
import { go } from '../router.js';
import { setDraft, drafts, clearQueue } from '../drafts.js';
import { parseRecipeHtml } from '../lib/webrecipe.js';
import { fetchPage, keepImage, BlockedError, hasLocalProxy } from '../lib/fetching.js';
import { classifyText } from '../lib/textparse.js';
import { domainOf } from '../lib/format.js';
import { useStore } from '../store.js';
import { BulkUrlForm } from './importQueue.js';
import { loadQueue, findUrls, queueCounts } from '../lib/queue.js';

// Bookmark you run on a recipe page in Safari. It copies a trimmed copy of the
// page (only the page you're on) so you can paste it into the app.
export const BOOKMARKLET = `javascript:(function(){var d=document.documentElement.cloneNode(true);d.querySelectorAll('script:not([type="application/ld+json"]),style,svg,noscript,iframe,link,video,canvas,template').forEach(function(e){e.remove()});var s='RECIPEBOX1 '+JSON.stringify({u:location.href,h:d.outerHTML.slice(0,1500000)});var b=document.createElement('div');b.style.cssText='position:fixed;z-index:2147483647;left:12px;right:12px;bottom:28px;padding:18px;border-radius:18px;background:#C8553D;color:#fff;font:700 17px -apple-system,system-ui,sans-serif;text-align:center;box-shadow:0 10px 40px rgba(0,0,0,.35);cursor:pointer';b.innerHTML='Tap to copy this recipe<br><span style="font-weight:400;font-size:14px;opacity:.85">then open Recipe Box and tap Paste</span>';function done(){b.innerHTML='\\u2713 Copied! Now open Recipe Box \\u2192 + \\u2192 From a website \\u2192 Paste';setTimeout(function(){b.remove()},5000)}function fb(){var t=document.createElement('textarea');t.value=s;t.style.cssText='position:fixed;top:0;opacity:0';document.body.appendChild(t);t.focus();t.select();t.setSelectionRange(0,s.length);try{document.execCommand('copy')}catch(e){}t.remove();done()}b.onclick=function(){if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(s).then(done,fb)}else fb()};document.body.appendChild(b)})();`;

async function finishDraft(parsed, setBusy) {
  const d = parsed.draft;
  setBusy('Saving the photo…');
  const hero = d.hero_url ? await keepImage(d.hero_url) : null;
  const { hero_url, ...rest } = d;
  setDraft({ ...rest, hero_image: hero, original_photos: [], tags: [], _key: Math.random() });
  go('/review', { replace: true });
}

export function sendTextToSorter(text, extra = {}) {
  const { lines, meta } = classifyText(text);
  drafts.sort = { lines, meta, photos: [], source: 'manual', ...extra };
  go('/add/sort');
}

export function UrlImport() {
  const st = useStore();
  const [mode, setMode] = useState(() => (location.hash.includes('many') ? 'many' : 'one'));
  const [url, setUrl] = useState('');
  const [paste, setPaste] = useState('');
  const [busy, setBusy] = useState(null);
  const [blocked, setBlocked] = useState(false);
  const [error, setError] = useState('');
  const [proxy, setProxy] = useState(false);
  const inputRef = useRef();
  useEffect(() => {
    clearQueue();
    loadQueue();
    hasLocalProxy().then(setProxy);
    setTimeout(() => inputRef.current?.focus(), 300);
  }, []);

  const handleHtml = async (htmlText, pageUrl) => {
    const parsed = parseRecipeHtml(htmlText, pageUrl);
    if (!parsed.found) {
      if (parsed.pageText) {
        toast('No recipe card found — sort the page text instead');
        sendTextToSorter(parsed.pageText, { source: 'url', source_url: pageUrl, titleHint: parsed.draft.title });
        return;
      }
      throw new Error('I couldn’t find a recipe on that page.');
    }
    await finishDraft(parsed, setBusy);
  };

  const fetchUrl = async (u) => {
    u = u.trim();
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    setError(''); setBlocked(false);
    setBusy(`Reading ${domainOf(u) || 'the page'}…`);
    try {
      const { html: h, finalUrl } = await fetchPage(u);
      await handleHtml(h, finalUrl);
    } catch (e) {
      if (e instanceof BlockedError) setBlocked(true);
      else setError(e.message || String(e));
      setBusy(null);
    }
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
    <p class="hint" style="text-align:center;margin-top:10px"><${Icon} name="lock" size=${13} style="display:inline;vertical-align:-2px" /> The app only contacts that one website.</p>
    ${error && html`<div class="banner warn"><${Icon} name="x" size=${20} /><div>${error}</div></div>`}

    ${blocked && html`<div class="card" style="margin-top:16px;border:2px solid var(--accent-soft)">
      <h3>This site won't let apps read it directly</h3>
      <p>Most recipe sites block other apps from reading their pages (it's a browser safety rule, not your phone). Two private ways around it — neither uses any outside service:</p>
      <b>Option 1 · Recipe Grabber bookmark (best)</b>
      <ol class="how">
        <li>Open the recipe in Safari.</li>
        <li>Tap your <b>Recipe Grabber</b> bookmark, then the orange “Tap to copy” bar.</li>
        <li>Come back here and tap <b>Paste</b>.</li>
      </ol>
      <a class="text-btn" href="#/more/about?grabber=1" style="padding-left:0">Set up the bookmark (one time) →</a>
      <div style="height:12px" />
      <b>Option 2 · Copy the page text</b>
      <ol class="how">
        <li>In Safari, tap <span class="kbd">ᴀA</span> → <b>Show Reader</b>.</li>
        <li>Select all of the text and copy it.</li>
        <li>Paste it below — you'll sort the lines into ingredients and steps.</li>
      </ol>
    </div>`}

    <div class="menu-label">Or paste here</div>
    <textarea class="textarea paste-box" placeholder="Paste a link, a Recipe Grabber copy, or the recipe text itself" value=${paste} onInput=${(e) => setPaste(e.target.value)} />
    <button class="btn ghost block" style="margin-top:10px" disabled=${!paste.trim()} onClick=${() => usePasted()}>Use what I pasted</button>
    ${proxy && html`<p class="hint">Running from the Recipe Box server on your computer, so links are fetched directly.</p>`}
  </main>`;
}
