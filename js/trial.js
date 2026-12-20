// Trial page: the same photos through Claude and through the current on-device reader, side by side.
import { transcribe, fitForModel, MODEL } from './lib/transcribe.js';
import { loadPhoto, findPage } from './lib/scan.js';
import { readPrepared } from './lib/ocr.js';
import { parseRecipePage } from './lib/recipeparse.js';
import { drawScaled } from './lib/image.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const results = [];
const ready = () => { $('#go').disabled = !($('#key').value.trim() && $('#files').files.length); const n = $('#files').files.length; $('#estimate').textContent = n ? `About ${($('#together').checked ? 0.06 + 0.06 * n : 0.12 * n).toFixed(2)} US$ of Claude usage for ${n} photo${n > 1 ? 's' : ''}.` : ''; };
['#key', '#files', '#together'].forEach((s) => $(s).addEventListener('input', ready));

function claudeHtml(r) {
  const d = r.data;
  const status = d.continues || d.page_markers.some((m) => /continue|page\s*\d+\s*of\s*\d+/i.test(m) && !/(\d+)\s*of\s*\1\b/.test(m)) ? 'incomplete' : [...d.ingredient_groups.flatMap((g) => g.lines), ...d.steps].some((l) => l.unclear) ? 'needs review' : 'ok';
  const line = (l) => `<li class="${l.unclear ? 'unclear' : ''}">${l.bold ? esc(l.raw).replace(esc(l.bold), `<b class="bold">${esc(l.bold)}</b>`) : esc(l.raw)}</li>`;
  return `<div class="col claude"><h3>Claude (${esc(r.model)})</h3>
   <p class="meta">${(r.ms / 1000).toFixed(1)} s · ${r.usage.input.toLocaleString()} tokens in, ${r.usage.output.toLocaleString()} out · <b>US$ ${r.cost.toFixed(3)}</b></p>
   <p class="status">Status: ${status}</p>
   <h2 style="font-size:19px;margin:4px 0">${esc(d.title)}</h2>
   <p class="meta">Author: ${esc(d.author || '—')} · Serves: ${esc(d.yield || '—')} · Format: ${esc(d.source_format)}${d.footer_url ? ' · ' + esc(d.footer_url) : ''}</p>
   ${d.page_markers.length ? `<p class="flag">Page markers: ${d.page_markers.map(esc).join(', ')}${d.continues ? ' — recipe continues' : ''}</p>` : ''}
   ${d.ingredient_groups.map((g) => `${g.heading ? `<b>${esc(g.heading)}</b>` : ''}${g.column !== 'single' ? ` <span class="meta">(${g.column} column)</span>` : ''}<ul>${g.lines.map(line).join('')}</ul>`).join('')}
   <ol>${d.steps.map((s) => `<li class="${s.unclear ? 'unclear' : ''}">${esc(s.raw)}</li>`).join('')}</ol>
   ${d.notes.length ? `<b>Notes</b><ul>${d.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
   ${d.tips.length ? `<b>Tips</b><ul>${d.tips.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
   ${d.variations.length ? `<b>Variations</b><ul>${d.variations.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
   ${d.unreadable.length ? `<p class="flag">Couldn't read: ${d.unreadable.map(esc).join('; ')}</p>` : ''}</div>`;
}
function freeHtml(p, ms) {
  return `<div class="col"><h3>Current free reader (on device)</h3><p class="meta">${(ms / 1000).toFixed(1)} s · free</p>
   <h2 style="font-size:19px;margin:4px 0">${esc(p.title)}</h2><p class="meta">Author: ${esc(p.author || '—')} · Serves: ${esc(p.servings || '—')}</p>
   <ul>${p.ingredients.map((i) => `<li>${esc([i.amount, i.unit, i.item].filter(Boolean).join(' '))}</li>`).join('')}</ul>
   <ol>${p.steps.map((s) => `<li>${esc(s)}</li>`).join('')}</ol>${p.notes ? `<b>Notes</b><p>${esc(p.notes).replace(/\n/g, '<br>')}</p>` : ''}</div>`;
}

$('#go').addEventListener('click', async () => {
  const key = $('#key').value.trim(); const files = [...$('#files').files];
  $('#go').disabled = true;
  const groups = $('#together').checked ? [files] : files.map((f) => [f]);
  for (const group of groups) {
    const box = document.createElement('div'); box.className = 'card'; $('#out').appendChild(box);
    box.innerHTML = `<p>Reading ${esc(group.map((f) => f.name).join(' + '))}…</p>`;
    try {
      const photos = []; for (const f of group) photos.push(await loadPhoto(f));
      const thumb = drawScaled(photos[0], 400).toDataURL('image/jpeg', 0.7);
      const claudeP = transcribe(key, photos.map(fitForModel));
      // the free reader, one page at a time, for comparison
      const t0 = performance.now(); const lines = [];
      for (const [i, ph] of photos.entries()) { const r = await readPrepared(ph, { quad: findPage(ph) }); r.lines.forEach((l) => lines.push({ ...l, page: i })); }
      const free = parseRecipePage(lines); const freeMs = performance.now() - t0;
      let c, cErr = '';
      try { c = await claudeP; } catch (e) { cErr = e.status === 401 ? 'That API key was not accepted.' : e.status === 400 && /credit/i.test(e.message) ? 'Your Claude account has no credit left.' : (e.message || String(e)); }
      box.innerHTML = `<div class="res"><div><img src="${thumb}"><p class="meta">${esc(group.map((f) => f.name).join(' + '))}</p></div>
        ${c ? claudeHtml(c) : `<div class="col claude"><h3>Claude</h3><p class="flag bad">${esc(cErr)}</p></div>`}${freeHtml(free, freeMs)}</div>`;
      results.push({ files: group.map((f) => f.name), claude: c ? { data: c.data, usage: c.usage, cost: c.cost, ms: Math.round(c.ms), model: c.model } : { error: cErr }, free: { title: free.title, author: free.author, servings: free.servings, ingredients: free.ingredients.map((i) => [i.amount, i.unit, i.item].filter(Boolean).join(' ')), steps: free.steps, notes: free.notes, ms: Math.round(freeMs) } });
    } catch (e) { box.innerHTML = `<p class="flag bad">${esc(e.message || e)}</p>`; }
  }
  const spent = results.reduce((s, r) => s + (r.claude.cost || 0), 0);
  $('#totals').hidden = false; $('#totals').innerHTML = `<b>Total Claude usage: US$ ${spent.toFixed(3)}</b> for ${results.length} recipe${results.length > 1 ? 's' : ''} (${MODEL}).`;
  $('#copy').hidden = false; $('#go').disabled = false;
});
$('#copy').addEventListener('click', async () => {
  const t = JSON.stringify(results);
  try { await navigator.clipboard.writeText(t); $('#copy').textContent = 'Copied — paste it into your chat with Claude Code'; }
  catch { const a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select(); document.execCommand('copy'); a.remove(); $('#copy').textContent = 'Copied'; }
});
