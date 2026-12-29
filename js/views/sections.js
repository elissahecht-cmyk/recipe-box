// The change to the new sections: backup → switch (with counts) → sort with Claude → review.
import { html, useState, useEffect, useMemo, useRef } from '../../vendor/preact-htm.js';
import { Icon } from '../icons.js';
import { state, useStore, switchSections, savedSwitchBackup, lastSwitchReport, usesNewSections, sectionOf, setSection, toast } from '../store.js';
import { TopBar, Empty, Progress, confirmDialog } from '../ui.js';
import { UNSORTED } from '../defaults.js';
import { go } from '../router.js';
import { shareOrDownload } from './exportSheet.js';
import { claudeSettings, money } from '../lib/claude.js';
import { estimate, loadRun, startRun, continueRun, undoRun, clearRun, SORT_MODEL } from '../lib/aisort.js';
import { guessCategory } from '../lib/format.js';
import { RecipeRow } from '../ui.js';

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const catName = (id) => state.categories.find((c) => c.id === id)?.name || id;
const when = (iso) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

// Home: shown until the box uses the new sections
export function SectionsBanner() {
  useStore();
  if (usesNewSections()) return null;
  return html`<button class="banner" style="width:100%;text-align:left" onClick=${() => go('/more/sections')}>
    <${Icon} name="layers" size=${20} />
    <div><b>Your new sections are ready.</b> Soup, Salads, Vegetables, Beans, Tofu, Pasta, Burgers, Meat, Fish and Sauces. Tap to back up and switch — no recipe is deleted.</div>
  </button>`;
}

async function saveBackupCopy() {
  const b = await savedSwitchBackup();
  if (!b) { toast('No backup found'); return; }
  const r = await shareOrDownload(b.blob, b.name);
  if (r !== 'cancelled') toast('Backup copy saved');
}

function BackupCard({ b }) {
  return html`<div class="card sw-card ok">
    <h3><${Icon} name="check" size=${18} stroke=${2.6} /> Backup saved</h3>
    <p><b>${plural(b.count, 'recipe')}</b>, with photos, categories, cuisines and cooking history. Made ${when(b.at)} and checked by reading it back.</p>
    <p class="hint">It's kept inside the app on this ${/iPhone|iPad/.test(navigator.userAgent) ? 'iPhone' : 'device'} (More → Backup & restore → “Backup from before the new sections”), where you can restore it in one tap. For a copy outside the app, save it to Files or iCloud Drive:</p>
    <button class="btn ghost" onClick=${saveBackupCopy}><${Icon} name="download" size=${18} /> Save a copy to Files</button>
    <p class="hint" style="margin-top:8px">File name: ${b.name} · ${(b.blob.size / 1e6).toFixed(1)} MB</p>
  </div>`;
}

// #/more/sections
export function SectionsSwitch() {
  const s = useStore();
  const [work, setWork] = useState(null);
  const [report, setReport] = useState(null);
  const [backup, setBackup] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => { lastSwitchReport().then(setReport); savedSwitchBackup().then(setBackup); }, []);
  const done = usesNewSections();
  const run = async () => {
    setErr('');
    if (!(await confirmDialog({ title: 'Switch to the new sections?', message: `First a full backup of all ${s.recipes.length} recipes is made and checked. Then each recipe moves to a new section. No recipe is deleted or changed in any other way.`, confirm: 'Back up and switch' }))) return;
    setWork({ label: 'Starting…', p: 0 });
    try {
      const r = await switchSections({ onProgress: (label, p) => setWork({ label, p }) });
      setReport(r); setBackup(await savedSwitchBackup());
    } catch (e) { setErr(e.message); }
    setWork(null);
  };
  const groups = useMemo(() => {
    if (!report) return [];
    const g = new Map();
    for (const m of report.moves) { if (!g.has(m.to)) g.set(m.to, []); g.get(m.to).push(m); }
    return s.categories.filter((c) => g.has(c.id)).map((c) => ({ c, list: g.get(c.id) }));
  }, [report, s.categories]);
  const run2 = done && report && report.moves.length;
  return html`<main class="view no-tabs sections-switch">
    <${TopBar} title="New sections" back="/more" />
    ${!done && !work && html`<div class="card sw-card">
      <h3>From your current categories to the new sections</h3>
      <p>New sections: <b>Soup, Salads, Vegetables, Beans, Tofu, Pasta, Burgers, Meat, Fish, Sauces</b>, plus <b>Unsorted</b>, a permanent holding section.</p>
      <ol class="sw-steps">
        <li><b>Back up.</b> A full backup of your ${plural(s.recipes.length, 'recipe')} is made and checked before anything moves.</li>
        <li><b>Move.</b> Clear cases move straight across (Soups → Soup, Mains › Pasta → Pasta, Sides › Vegetables → Vegetables). Everything else waits in Unsorted. Only the section changes.</li>
        <li><b>Count.</b> Your recipes are counted before and after. The numbers must match.</li>
      </ol>
      <p class="hint">Then Claude can sort them properly (next screen, shows the cost first). Do this on one device: your other devices pick up the change through sync.</p>
      <button class="btn primary block" onClick=${run}><${Icon} name="layers" /> Back up and switch</button>
    </div>`}
    ${work && html`<div class="card sw-card"><${Progress} value=${work.p} label=${work.label} /></div>`}
    ${err && html`<div class="card sw-card bad"><h3>Nothing was moved</h3><p>${err}</p></div>`}
    ${done && !report && html`<div class="card sw-card ok"><h3>This box already uses the new sections</h3><p class="hint">The switch was made on another device and arrived through sync.</p></div>`}
    ${report && done && html`<div class=${'card sw-card ' + (report.before === report.after && !report.missing.length ? 'ok' : 'bad')}>
      <h3>${report.before === report.after && !report.missing.length ? html`<${Icon} name="check" size=${18} stroke=${2.6} /> Counts match` : 'Counts don’t match'}</h3>
      <div class="sw-counts"><div><b>${report.before}</b><small>recipes before</small></div><${Icon} name="chevron" size=${20} /><div><b>${report.after}</b><small>recipes after</small></div></div>
      ${report.missing.length > 0 && html`<p>Missing: ${report.missing.join(', ')}. Restore the backup below.</p>`}
      <p class="hint">Switched ${when(report.at)}.</p>
    </div>`}
    ${backup && html`<${BackupCard} b=${backup} />`}
    ${run2 && html`
      <a class="btn primary block" href="#/more/sections/sort" style="margin:14px 0"><${Icon} name="sparkle" /> Next: sort them with Claude</a>
      <div class="menu-label">Where each recipe went</div>
      ${groups.map(({ c, list }) => html`<div class="sw-group" style=${`--c:${c.color}`}>
        <h4><span class="cat-dot" /> ${c.name} <small>${list.length}</small></h4>
        <ul>${list.map((m) => html`<li><a href=${'#/r/' + m.id}>${m.title}</a> <small>from ${m.from}${m.fromSub ? ' › ' + m.fromSub : ''}</small></li>`)}</ul>
      </div>`)}`}
  </main>`;
}

// #/more/sections/sort
export function SortWithClaude({ only } = {}) {
  const s = useStore();
  const [scope, setScope] = useState(only === 'unsorted' ? 'unsorted' : 'all');
  const [run, setRun] = useState(undefined);
  const [prog, setProg] = useState(null);
  const [err, setErr] = useState('');
  const ctl = useRef(null);
  useEffect(() => { loadRun().then((r) => setRun(r)); }, []);
  const hasKey = !!claudeSettings().key;
  const unsorted = s.recipes.filter((r) => sectionOf(r) === UNSORTED);
  const targets = scope === 'all' ? s.recipes : unsorted;
  const est = useMemo(() => estimate(targets), [targets]);
  const resumable = run && !run.finished;
  const go2 = async (r) => {
    setErr('');
    const c = (ctl.current = new AbortController());
    setProg({ done: Object.keys(r.done).length, total: r.ids.length, cost: r.cost });
    let ok = true;
    try { await continueRun(r, { onProgress: setProg, signal: c.signal }); }
    catch (e) { ok = false; setErr(e.explained?.text || e.message); }
    ctl.current = null;
    setRun({ ...(await loadRun()) });
    setProg(null);
    if (ok && !c.signal.aborted) go('/more/sections/review');
  };
  const start = async () => {
    if (!(await confirmDialog({ title: `Sort ${plural(targets.length, 'recipe')} with Claude?`, message: `Estimated cost ${money(est.low)}–${money(est.high)}, most likely about ${money(est.usd)}. It's charged to your Claude account. Keep the app open until it's done. Only sections change.`, confirm: 'Start sorting' }))) return;
    const r = await startRun(targets.map((x) => x.id));
    setRun(r); go2(r);
  };
  if (!usesNewSections()) return html`<main class="view no-tabs"><${TopBar} title="Sort with Claude" back="/more/sections" /><${Empty} icon="layers" title="Switch to the new sections first"><a class="btn primary" href="#/more/sections">Back up and switch</a></${Empty}></main>`;
  return html`<main class="view no-tabs">
    <${TopBar} title="Sort with Claude" back="/more/sections" />
    ${!hasKey && html`<div class="card sw-card bad"><h3>Needs your Claude API key on this device</h3><p>Sorting uses the same key as reading photos. Add it in More → Reading photos & PDFs, then come back.</p><a class="btn ghost" href="#/more/claude">Open Reading photos & PDFs</a></div>`}
    ${prog && html`<div class="card sw-card">
      <h3>Claude is sorting your recipes</h3>
      <${Progress} value=${prog.total ? prog.done / prog.total : 0} label=${`Sorted ${prog.done} of ${prog.total} · spent ${money(prog.cost)}`} />
      <p class="hint">Keep the app open. Each finished group is saved, so if it stops you can carry on where it left off.</p>
      <button class="btn ghost" onClick=${() => ctl.current?.abort()}>Stop</button>
    </div>`}
    ${err && html`<div class="card sw-card bad"><h3>Stopped</h3><p>${err}</p><p class="hint">Everything sorted so far is kept.</p></div>`}
    ${!prog && resumable && html`<div class="card sw-card">
      <h3>A sort is part way through</h3>
      <p>${Object.keys(run.done).length} of ${run.ids.length} sorted so far · ${money(run.cost)} spent.</p>
      <button class="btn primary block" disabled=${!hasKey} onClick=${() => go2(run)}>Carry on</button>
      <button class="btn ghost block" style="margin-top:8px" onClick=${async () => { await clearRun(); setRun(null); }}>Start over instead</button>
    </div>`}
    ${!prog && !resumable && html`<div class="card sw-card">
      <h3>How it works</h3>
      <p>Claude Sonnet 5.5 reads each recipe's title, ingredients and method, and files it under the section the dish is built around.</p>
      <ul class="sw-steps">
        <li>If Claude isn't sure, the recipe goes to <b>Unsorted</b>, with its best guess as a one-tap suggestion.</li>
        <li>If a recipe clearly belongs in a second section, that's suggested too.</li>
        <li>Nothing is deleted or reworded. Only the section changes.</li>
      </ul>
      <div class="seg" role="radiogroup" aria-label="Which recipes">
        <button role="radio" aria-checked=${scope === 'all'} class=${scope === 'all' ? 'on' : ''} onClick=${() => setScope('all')}>All ${s.recipes.length}</button>
        <button role="radio" aria-checked=${scope === 'unsorted'} class=${scope === 'unsorted' ? 'on' : ''} onClick=${() => setScope('unsorted')}>Only Unsorted (${unsorted.length})</button>
      </div>
      <div class="sw-cost"><b>${money(est.usd)}</b><span>estimated for ${plural(targets.length, 'recipe')}<br /><small>likely range ${money(est.low)}–${money(est.high)} · ${SORT_MODEL.includes('sonnet') ? 'Sonnet 5.5' : SORT_MODEL}, ${est.batches} request${est.batches === 1 ? '' : 's'}</small></span></div>
      <button class="btn primary block" disabled=${!hasKey || !targets.length} onClick=${start}><${Icon} name="sparkle" /> Sort ${plural(targets.length, 'recipe')}</button>
    </div>`}
    ${run && run.finished && !prog && html`<a class="btn ghost block" href="#/more/sections/review" style="margin-top:12px">See the last sort (${Object.keys(run.done).length} recipes, ${money(run.cost)})</a>`}
  </main>`;
}

// #/more/sections/review — every recipe, grouped by section, with one-tap moves
export function SectionsReview() {
  const s = useStore();
  const [run, setRun] = useState(null);
  const [picked, setPicked] = useState(new Set());
  const [bulk, setBulk] = useState('');
  useEffect(() => { loadRun().then(setRun); }, []);
  const order = useMemo(() => [...s.categories.filter((c) => c.id === UNSORTED), ...s.categories.filter((c) => c.id !== UNSORTED)], [s.categories]);
  const groups = useMemo(() => {
    const g = new Map(order.map((c) => [c.id, []]));
    for (const r of s.recipes) g.get(sectionOf(r))?.push(r);
    for (const l of g.values()) l.sort((a, b) => a.title.localeCompare(b.title));
    return order.map((c) => ({ c, list: g.get(c.id) })).filter((x) => x.list.length);
  }, [s.recipes, order]);
  const toggle = (id) => { const n = new Set(picked); n.has(id) ? n.delete(id) : n.add(id); setPicked(n); };
  const move = async (ids, to) => {
    const n = await setSection(ids, to);
    setPicked(new Set([...picked].filter((x) => !ids.includes(x))));
    if (n) toast(`Moved ${plural(n, 'recipe')} to ${catName(to)}`);
  };
  const undo = async () => {
    if (!(await confirmDialog({ title: 'Undo Claude’s sort?', message: `The ${Object.keys(run.done).length} recipes it sorted go back to the sections they were in before.`, confirm: 'Undo the sort' }))) return;
    const n = await undoRun(run);
    toast(`Put ${plural(n, 'recipe')} back`);
  };
  const options = order.map((c) => html`<option value=${c.id}>${c.name}</option>`);
  const info = (r) => run?.done?.[r.id];
  return html`<main class="view no-tabs sections-review">
    <${TopBar} title="What went where" back="/more/sections/sort" />
    ${run && html`<p class="hint" style="margin:2px 4px 10px">Claude sorted ${plural(Object.keys(run.done).length, 'recipe')} on ${when(run.at)} for ${money(run.cost)}. ${run.failed?.length ? `${run.failed.length} got no answer and stayed where they were.` : ''} Change any section with the menu on its row, or tick several and move them together.</p>`}
    <div class="chips">${groups.map(({ c, list }) => html`<a class="chip" style=${`--c:${c.color}`} href=${'#sec-' + c.id} onClick=${(e) => { e.preventDefault(); document.getElementById('sec-' + c.id)?.scrollIntoView({ behavior: 'smooth' }); }}>${c.name} <span class="n">${list.length}</span></a>`)}</div>
    ${groups.map(({ c, list }) => html`<section class="rv-group" id=${'sec-' + c.id} style=${`--c:${c.color}`}>
      <h3><span class="cat-icon"><${Icon} name=${c.icon} size=${18} /></span>${c.name} <small>${list.length}</small></h3>
      ${c.id === UNSORTED && html`<p class="hint">Claude wasn't sure about these, or no section fits (desserts, breads, drinks…). Tap a suggestion, or pick a section.</p>`}
      <ul class="tag-list">${list.map((r) => { const d = info(r); return html`<li key=${r.id} class=${picked.has(r.id) ? 'on' : ''}>
        <button class=${'check' + (picked.has(r.id) ? ' on' : '')} role="checkbox" aria-checked=${picked.has(r.id)} aria-label=${'Select ' + r.title} onClick=${() => toggle(r.id)}><${Icon} name="check" size=${15} stroke=${3} /></button>
        <div class="grow"><a class="tl-title" href=${'#/r/' + r.id}>${r.title}</a>
          <small class="rv-why">${d ? (d.why ? d.why : '') : ''}${d?.also?.length ? html` · <b>also fits ${d.also.map(catName).join(', ')}</b>` : ''}</small></div>
        <div class="tl-actions">
          ${c.id === UNSORTED && d?.guess && html`<button class="btn small guess-btn" onClick=${() => move([r.id], d.guess)}>${catName(d.guess)}?</button>`}
          <select class="tl-select" aria-label=${'Section for ' + r.title} value=${c.id} onChange=${(e) => move([r.id], e.target.value)}>${options}</select>
        </div>
      </li>`; })}</ul>
    </section>`)}
    ${run && Object.keys(run.done).length > 0 && html`<button class="btn ghost block" style="margin:20px 0" onClick=${undo}>Undo Claude’s sort</button>`}
    <div style="height:80px" />
    ${picked.size > 0 && html`<div class="bulk-bar">
      <b>${picked.size} selected</b>
      <select value=${bulk} onChange=${(e) => setBulk(e.target.value)} aria-label="Section for the selected recipes"><option value="">Move to…</option>${options}</select>
      <button class="btn primary small" disabled=${!bulk} onClick=${() => { move([...picked], bulk); setBulk(''); }}>Move</button>
      <button class="text-btn" onClick=${() => setPicked(new Set())}>Clear</button>
    </div>`}
  </main>`;
}

// ---------- filing Unsorted recipes, right where they are ----------
// A suggestion comes from Claude's last sort if it had a guess, otherwise from the free
// on-device keyword check (title and tags). It's only ever a button: nothing moves until you tap.
function suggestionFor(r, run) {
  const d = run?.done?.[r.id];
  if (d?.guess && state.categories.some((c) => c.id === d.guess)) return { id: d.guess, why: d.why, by: 'Claude' };
  const g = guessCategory(r, state.categories);
  return g && g !== UNSORTED ? { id: g, why: '', by: 'title' } : null;
}

// The Unsorted section page: every waiting recipe with a one-tap suggestion, a section menu and multi-select.
export function UnsortedPanel({ list }) {
  const s = useStore();
  const [run, setRun] = useState(null);
  const [picked, setPicked] = useState(new Set());
  const [bulk, setBulk] = useState('');
  useEffect(() => { loadRun().then(setRun); }, []);
  const rows = useMemo(() => list.map((r) => ({ r, sug: suggestionFor(r, run) })), [list, run, s.categories]);
  const withSug = rows.filter((x) => x.sug);
  const est = useMemo(() => estimate(list), [list]);
  const hasKey = !!claudeSettings().key;
  const sections = s.categories.filter((c) => c.id !== UNSORTED);
  const toggle = (id) => { const n = new Set(picked); n.has(id) ? n.delete(id) : n.add(id); setPicked(n); };
  const move = async (ids, to) => {
    const n = await setSection(ids, to);
    setPicked(new Set([...picked].filter((x) => !ids.includes(x))));
    if (n) toast(`Moved ${plural(n, 'recipe')} to ${catName(to)}`, { action: { label: 'Undo', run: () => setSection(ids, UNSORTED) } });
  };
  const useAll = async () => {
    const lines = withSug.map((x) => `${x.r.title} → ${catName(x.sug.id)}`);
    if (!(await confirmDialog({ title: `Use all ${withSug.length} suggestions?`, message: lines.slice(0, 14).join('\n') + (lines.length > 14 ? `\n…and ${lines.length - 14} more` : ''), confirm: 'Move them' }))) return;
    const by = {};
    for (const x of withSug) (by[x.sug.id] = by[x.sug.id] || []).push(x.r.id);
    let n = 0;
    for (const [to, ids] of Object.entries(by)) n += await setSection(ids, to);
    toast(`Filed ${plural(n, 'recipe')}`);
  };
  if (!list.length) return html`<${Empty} icon="check" title="Nothing waiting">Every recipe has a section.</${Empty}>`;
  const options = sections.map((c) => html`<option value=${c.id}>${c.name}</option>`);
  return html`<div class="unsorted-panel">
    <div class="card sw-card">
      <h3>${plural(list.length, 'recipe')} waiting for a section</h3>
      <p class="hint">Tap a suggestion to file a recipe, pick a section from its menu, or tick several and move them together. Nothing moves until you tap.</p>
      ${hasKey
        ? html`<button class="btn primary block" onClick=${() => go('/more/sections/sort?only=unsorted')}><${Icon} name="sparkle" /> Sort these with Claude · about ${money(est.usd)}</button>`
        : html`<a class="btn ghost block" href="#/more/claude"><${Icon} name="sparkle" /> To let Claude sort them, add your key in Reading photos & PDFs</a>`}
      ${withSug.length > 1 && html`<button class="btn ghost block" onClick=${useAll}><${Icon} name="wand" size=${18} /> Review and use all ${withSug.length} suggestions</button>`}
    </div>
    <ul class="tag-list">${rows.map(({ r, sug }) => html`<li key=${r.id} class=${picked.has(r.id) ? 'on' : ''}>
      <button class=${'check' + (picked.has(r.id) ? ' on' : '')} role="checkbox" aria-checked=${picked.has(r.id)} aria-label=${'Select ' + r.title} onClick=${() => toggle(r.id)}><${Icon} name="check" size=${15} stroke=${3} /></button>
      <div class="grow"><a class="tl-title" href=${'#/r/' + r.id}>${r.title}</a>
        <small class="rv-why">${sug ? (sug.by === 'Claude' ? `Claude's guess${sug.why ? ': ' + sug.why : ''}` : 'Suggested from the title') : 'No suggestion: pick a section'}</small></div>
      <div class="tl-actions">
        ${sug && html`<button class="btn small guess-btn" onClick=${() => move([r.id], sug.id)}>${catName(sug.id)}?</button>`}
        <select class="tl-select" aria-label=${'Section for ' + r.title} value="" onChange=${(e) => { const v = e.target.value; e.target.value = ''; if (v) move([r.id], v); }}><option value="">${sug ? 'Other…' : 'Choose…'}</option>${options}</select>
      </div>
    </li>`)}</ul>
    <div style="height:80px" />
    ${picked.size > 0 && html`<div class="bulk-bar">
      <b>${picked.size} selected</b>
      <select value=${bulk} onChange=${(e) => setBulk(e.target.value)} aria-label="Section for the selected recipes"><option value="">Move to…</option>${options}</select>
      <button class="btn primary small" disabled=${!bulk} onClick=${() => { move([...picked], bulk); setBulk(''); }}>Move</button>
      <button class="text-btn" onClick=${() => setPicked(new Set())}>Clear</button>
    </div>`}
  </div>`;
}

// On a recipe that's still in Unsorted: file it from right here.
export function UnsortedNotice({ recipe }) {
  const s = useStore();
  const [run, setRun] = useState(null);
  useEffect(() => { loadRun().then(setRun); }, []);
  if (!usesNewSections() || sectionOf(recipe) !== UNSORTED) return null;
  const sug = suggestionFor(recipe, run);
  const move = async (to) => { if (to && (await setSection([recipe.id], to))) toast(`Moved to ${catName(to)}`, { action: { label: 'Undo', run: () => setSection([recipe.id], UNSORTED) } }); };
  return html`<div class="unsorted-notice">
    <span><${Icon} name="inbox" size=${18} /> In <b>Unsorted</b>. File it:</span>
    ${sug && html`<button class="btn small guess-btn" onClick=${() => move(sug.id)}>${catName(sug.id)}?</button>`}
    <select class="tl-select" aria-label="Section for this recipe" value="" onChange=${(e) => { const v = e.target.value; e.target.value = ''; move(v); }}><option value="">${sug ? 'Other…' : 'Choose…'}</option>${s.categories.filter((c) => c.id !== UNSORTED).map((c) => html`<option value=${c.id}>${c.name}</option>`)}</select>
  </div>`;
}
