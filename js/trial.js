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

// Plain words for what went wrong, plus the exact message from Anthropic so nothing is hidden.
function explain(e) {
  const m = e?.error?.error?.message || e?.message || String(e);
  const st = e?.status;
  let why = '';
  if (st === 401) why = 'The API key was not accepted. Check it was copied completely (it starts with sk-ant-).';
  else if (st === 403) why = 'This key is not allowed to use this model.';
  else if (/credit|balance|billing/i.test(m)) why = 'Your Claude account has no credit. Add some under Billing at platform.claude.com.';
  else if (st === 429) why = 'Too many requests at once. Wait a minute and try again.';
  else if (st === 529 || st === 503) why = 'Claude is busy right now. Try again in a minute.';
  else if (!st) why = 'The request did not reach Anthropic (no internet, or something blocked it).';
  return `${why}<br><span class="meta">Details from Anthropic${st ? ` (error ${st})` : ''}: ${esc(m)}</span>`;
}

$('#go').addEventListener('click', async () => {
  const key = $('#key').value.trim(); const files = [...$('#files').files];
  $('#go').disabled = true;
  const groups = $('#together').checked ? [files] : files.map((f) => [f]);
  for (const group of groups) {
    const box = document.createElement('div'); box.className = 'card'; $('#out').appendChild(box);
    const name = group.map((f) => f.name).join(' + ');
    box.innerHTML = `<p><b>${esc(name)}</b></p><div class="steps"></div><div class="res" hidden></div>`;
    const steps = box.querySelector('.steps');
    const step = (text) => { steps.querySelectorAll('.now').forEach((x) => x.className = 'step done'); const d = document.createElement('div'); d.className = 'step now'; d.textContent = text; steps.appendChild(d); return d; };
    const fail = (d, html) => { d.className = 'step fail'; d.innerHTML = html; };
    const result = { files: group.map((f) => f.name) };
    results.push(result);
    let photos, sent;
    let s = step('Opening the photo…');
    try {
      photos = []; for (const f of group) photos.push(await loadPhoto(f));
      sent = photos.map(fitForModel);
      s.textContent = `Opened: ${photos.map((p) => `${p.width}×${p.height}`).join(', ')} px. Sending ${sent.map((c) => `${c.width}×${c.height}`).join(', ')} px to Claude.`;
    } catch (e) { fail(s, 'Could not open the photo: ' + esc(e.message || e)); result.error = 'open: ' + (e.message || e); continue; }
    const res = box.querySelector('.res'); res.hidden = false;
    res.innerHTML = `<div><img src="${sent[0].toDataURL('image/jpeg', 0.6)}"><p class="meta">What Claude is sent${sent.length > 1 ? ` (page 1 of ${sent.length})` : ''}</p></div><div class="col claude"></div><div class="col free"></div>`;
    s = step('Claude is reading it… (usually 20–90 seconds)');
    const t0 = Date.now(); const tick = setInterval(() => { s.textContent = `Claude is reading it… ${Math.round((Date.now() - t0) / 1000)} s (usually 20–90 seconds)`; }, 1000);
    try {
      const c = await transcribe(key, sent);
      clearInterval(tick); s.textContent = `Claude finished in ${(c.ms / 1000).toFixed(0)} s.`;
      res.querySelector('.claude').outerHTML = claudeHtml(c);
      result.claude = { data: c.data, usage: c.usage, cost: c.cost, ms: Math.round(c.ms), model: c.model };
    } catch (e) {
      clearInterval(tick); console.error(e); fail(s, 'Claude could not read it. ' + explain(e));
      result.claude = { error: `${e?.status || ''} ${e?.error?.error?.message || e?.message || e}` };
    }
    if ($('#compare').checked) {
      s = step('Current free reader is reading it…');
      try {
        const t1 = performance.now(); const lines = [];
        for (const [i, ph] of photos.entries()) { const r = await readPrepared(ph, { quad: findPage(ph) }); r.lines.forEach((l) => lines.push({ ...l, page: i })); }
        const free = parseRecipePage(lines); const freeMs = performance.now() - t1;
        res.querySelector('.free').outerHTML = freeHtml(free, freeMs); s.textContent = `Current free reader finished in ${(freeMs / 1000).toFixed(0)} s.`;
        result.free = { title: free.title, author: free.author, servings: free.servings, ingredients: free.ingredients.map((i) => [i.amount, i.unit, i.item].filter(Boolean).join(' ')), steps: free.steps, notes: free.notes, ms: Math.round(freeMs) };
      } catch (e) { fail(s, 'The free reader failed: ' + esc(e.message || e)); }
    }
    steps.querySelectorAll('.now').forEach((x) => x.className = 'step done');
  }
  const spent = results.reduce((t, r) => t + (r.claude?.cost || 0), 0);
  $('#totals').hidden = false; $('#totals').innerHTML = `<b>Total Claude usage: US$ ${spent.toFixed(3)}</b> for ${results.length} photo set${results.length > 1 ? 's' : ''} (${MODEL}).`;
  $('#copy').hidden = false; $('#go').disabled = false;
});
$('#copy').addEventListener('click', async () => {
  const t = JSON.stringify(results);
  try { await navigator.clipboard.writeText(t); $('#copy').textContent = 'Copied — paste it into your chat with Claude Code'; }
  catch { const a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select(); document.execCommand('copy'); a.remove(); $('#copy').textContent = 'Copied'; }
});
