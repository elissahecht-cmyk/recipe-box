// A Print button: one tap to the iPhone share sheet (Print / Save to Files),
// or the print dialog on a computer.
import { html, useState, useEffect } from '../../vendor/preact-htm.js';
import { Icon } from '../icons.js';
import { Sheet, Spinner } from '../ui.js';
import { toast } from '../store.js';
import { preparePrint, printRecipes, readyFile, shareFile, printHtml, printsViaShare } from '../lib/print.js';

export function PrintButton({ recipes, label = 'Print', class: cls = 'btn ghost', size = 20, prepareDelay = 900 }) {
  const [waiting, setWaiting] = useState(false);
  const [ready, setReady] = useState(null);
  const key = recipes.map((r) => r.id + (r.updated_at || '')).join(',');
  // get the PDF ready in the background so the tap can go straight to the share sheet
  useEffect(() => {
    if (!recipes.length || !printsViaShare()) return;
    const t = setTimeout(() => preparePrint(recipes)?.promise.catch(() => {}), prepareDelay);
    return () => clearTimeout(t);
  }, [key]);

  const tap = async () => {
    const r = await printRecipes(recipes);
    if (r === 'retry') printHtml(recipes);
    if (r !== 'waiting') return;
    setWaiting(true); setReady(null);
    try { await preparePrint(recipes).promise; setReady(readyFile(recipes)); }
    catch (e) { setWaiting(false); toast('Could not make the page: ' + (e.message || e)); }
  };
  const go = async () => {
    const r = await shareFile(ready);
    setWaiting(false);
    if (r === 'retry') printHtml(recipes);
  };
  return html`<button class=${cls} onClick=${tap} disabled=${!recipes.length} aria-label=${label ? null : 'Print'}><${Icon} name="printer" size=${size} />${label ? ' ' + label : ''}</button>
    <${Sheet} open=${waiting} onClose=${() => setWaiting(false)} title=${ready ? 'Ready to print' : 'Getting it ready…'}>
      ${() => (ready
        ? html`<div style="text-align:center;padding:6px 0 4px">
            <button class="btn primary block print-go" onClick=${go}><${Icon} name="printer" /> Print or save</button>
            <p class="hint">Opens the share sheet: choose <b>Print</b> for AirPrint, or <b>Save to Files</b>.</p></div>`
        : html`<${Spinner} label=${recipes.length > 1 ? `Laying out ${recipes.length} recipes…` : 'Laying out the page…'} />`)}
    </${Sheet}>`;
}
