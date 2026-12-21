// A Print button: one tap to the iPhone share sheet (Print / Save to Files),
// or the print dialog on a computer.
import { html, useState, useEffect } from '../../vendor/preact-htm.js';
import { Icon } from '../icons.js';
import { Sheet, Progress } from '../ui.js';
import { toast } from '../store.js';
import { preparePrint, printRecipes, readyFile, shareFile, printHtml, printsViaShare } from '../lib/print.js';

export function PrintButton({ recipes, label = 'Print', class: cls = 'btn ghost', size = 20, prepareDelay = 900 }) {
  const [waiting, setWaiting] = useState(false);
  const [ready, setReady] = useState(null);
  const [prog, setProg] = useState(null);
  const key = recipes.map((r) => r.id + (r.updated_at || '')).join(',');
  // get the PDF ready in the background so the tap can go straight to the share sheet
  useEffect(() => {
    // only one recipe is got ready in the background; a batch is made when you tap Print
    if (recipes.length !== 1 || !printsViaShare()) return;
    const t = setTimeout(() => preparePrint(recipes)?.promise.catch(() => {}), prepareDelay);
    return () => clearTimeout(t);
  }, [key]);

  const tap = async () => {
    const r = await printRecipes(recipes);
    if (r === 'retry') {
      // Safari wouldn't open the share sheet this late after the tap: offer a button instead
      const f = readyFile(recipes);
      if (f) { setReady(f); setWaiting(true); } else printHtml(recipes);
      return;
    }
    if (r !== 'waiting') return;
    const entry = preparePrint(recipes);
    setWaiting(true); setReady(null); setProg(entry.progress);
    const off = entry.listen(setProg);
    try { setReady(await entry.promise); }
    catch (e) { setWaiting(false); if (e.name !== 'AbortError') toast('Could not make the page: ' + (e.message || e)); }
    finally { off(); }
  };
  const go = async () => {
    const r = await shareFile(ready);
    setWaiting(false);
    if (r === 'retry') printHtml(recipes);
  };
  const close = () => { setWaiting(false); if (!ready) preparePrint(recipes)?.stop(); };
  return html`<button class=${cls} onClick=${tap} disabled=${!recipes.length} aria-label=${label ? null : 'Print'}><${Icon} name="printer" size=${size} />${label ? ' ' + label : ''}</button>
    <${Sheet} open=${waiting} onClose=${close} title=${ready ? 'Ready to print' : recipes.length > 1 ? `Making ${recipes.length} recipes into a PDF` : 'Getting it ready…'}>
      ${() => (ready
        ? html`<div style="text-align:center;padding:6px 0 4px">
            <button class="btn primary block print-go" onClick=${go}><${Icon} name="printer" /> Print or save</button>
            <p class="hint">Opens the share sheet: choose <b>Print</b> for AirPrint, or <b>Save to Files</b>.</p></div>`
        : html`<div style="padding:18px 4px 6px"><${Progress} value=${prog?.p || 0} label=${prog?.label || 'Getting ready…'} />
            <button class="btn ghost block" style="margin-top:14px" onClick=${close}>Stop</button></div>`)}
    </${Sheet}>`;
}
