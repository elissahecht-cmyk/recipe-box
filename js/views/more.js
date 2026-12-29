import { html, useState, useEffect, useMemo } from '../../vendor/preact-htm.js';
import { Icon, CAT_ICONS } from '../icons.js';
import { state, setState, usesNewSections, sectionOf, savedSwitchBackup, saveCategories, saveSettings, removeSamples, reassignRecipes, toast } from '../store.js';
import { TopBar, Sheet, Empty, RecipeRow, confirmDialog, Progress, catOf } from '../ui.js';
import { CATEGORY_COLORS, slug } from '../defaults.js';
import { exportBackup, readBackup, importBackup } from '../lib/backup.js';
import { shareOrDownload } from './exportSheet.js';
import { BOOKMARKLET, SHORTCUT_JS } from './importUrl.js';
import { go, useRoute } from '../router.js';
import { openExport, startSelecting, stopSelecting } from '../actions.js';
import { sortRecipes } from '../lib/format.js';
import { SubcategoryManager } from './subcats.js';
import { claudeSummary } from './claudeSettings.js';

function Item({ icon, c, title, sub, onClick, href, danger, right }) {
  const inner = html`<span class="ic" style=${c ? `--c:${c}` : ''}><${Icon} name=${icon} size=${18} /></span><span class="grow">${title}${sub && html`<small>${sub}</small>`}</span>${right ?? html`<${Icon} name="chevron" size=${18} class="chev" />`}`;
  return html`<li>${href ? html`<a class=${'menu-item' + (danger ? ' danger' : '')} href=${href}>${inner}</a>` : html`<button class=${'menu-item' + (danger ? ' danger' : '')} onClick=${onClick}>${inner}</button>`}</li>`;
}

export function More() {
  const s = state;
  const [usage, setUsage] = useState(null);
  useEffect(() => { navigator.storage?.estimate?.().then((e) => setUsage(e)).catch(() => {}); }, []);
  const samples = s.recipes.filter((r) => r.id.startsWith('sample-')).length;
  const last = s.settings.lastBackup ? new Date(s.settings.lastBackup).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : 'never';
  return html`<main class="view">
    <${TopBar} back=${false} />
    <div class="hello" style="padding-top:4px"><div><h1>More</h1><p><span class="count">${s.recipes.length}</span> recipes in your box</p></div></div>

    <div class="menu-label">Importing</div>
    <ul class="menu">
      <${Item} icon="sparkle" c="#8A5CC4" title="Reading photos & PDFs" sub=${claudeSummary()} href="#/more/claude" />
      ${(s.importQueue || []).length > 0 && html`<${Item} icon="layers" c="#4A88C4" title="Importing list" sub=${`${s.importQueue.length} item${s.importQueue.length === 1 ? '' : 's'}`} href="#/add/queue" />`}
    </ul>

    <div class="menu-label">Print & share</div>
    <ul class="menu">
      <${Item} icon="book" c="#C8553D" title="Make a cookbook" sub="A category, your favorites, or everything" href="#/more/export" />
      <${Item} icon="selectAll" c="#4A88C4" title="Hand-pick recipes" sub="Tick any recipes from anywhere, then export them" onClick=${() => { startSelecting(); go('/'); toast('Tap recipes to pick them — browse anywhere'); }} />
    </ul>

    <div class="menu-label">Organize</div>
    <ul class="menu">
      <${Item} icon="grid" c="#5FA05C" title="Sections & subcategories" sub=${`${s.categories.length} sections`} href="#/more/categories" />
      <${Item} icon="layers" c="#7A6BC2" title=${usesNewSections() ? 'Sort recipes with Claude' : 'Switch to the new sections'} sub=${usesNewSections() ? `${s.recipes.filter((r) => sectionOf(r) === 'unsorted').length} in Unsorted` : 'Backs up first · nothing is deleted'} href=${usesNewSections() ? '#/more/sections/sort' : '#/more/sections'} />
      <${Item} icon="globe" c="#8A5CC4" title="Cuisines" sub=${`${s.cuisines.length} cuisines · ${s.recipes.filter((r) => !r.cuisine).length} recipes untagged`} href="#/more/cuisines" />
    </ul>

    <div class="menu-label">Your data</div>
    <ul class="menu">
      <${Item} icon="cloud" c="#2E7F87" title="Sync between devices" sub=${s.sync?.account ? (s.sync.status === 'offline' ? 'On · offline right now' : 'On') : 'Phone and computer, same recipes'} href="#/more/sync" />
      <${Item} icon="download" c="#D9A520" title="Backup & restore" sub=${`Last backup: ${last}`} href="#/more/backup" />
      ${samples > 0 && html`<${Item} icon="sparkle" c="#9A5878" title="Remove sample recipes" sub=${`${samples} samples`} right=${html`<span />`}
        onClick=${async () => { if (await confirmDialog({ title: 'Remove sample recipes?', message: 'Your own recipes are not touched.', confirm: 'Remove' })) { const n = await removeSamples(); toast(`Removed ${n} samples`); } }} />`}
    </ul>
    ${usage && html`<p class="hint" style="margin:-8px 6px 0">Using ${(usage.usage / 1024 / 1024).toFixed(1)} MB on this device.</p>`}

    <div class="menu-label">Appearance</div>
    <div class="seg">
      ${[['auto', 'Auto', 'sparkle'], ['light', 'Light', 'sun'], ['dark', 'Dark', 'moon']].map(([v, l, ic]) => html`<button class=${s.settings.theme === v ? 'on' : ''} onClick=${() => saveSettings({ theme: v })}><${Icon} name=${ic} size=${16} /> ${l}</button>`)}
    </div>

    <div class="menu-label">Help</div>
    <ul class="menu">
      <${Item} icon="link" c="#4A88C4" title="Recipe Grabber for websites" sub="One-time setup for sites that block importing" href="#/more/about?grabber=1" />
      <${Item} icon="share" c="#5FA05C" title="Share from Safari" sub="Send recipes to the app from the Share menu" href="#/more/about?share=1" />
      <${Item} icon="lock" c="#2E7F87" title="Privacy & where your recipes live" href="#/more/about" />
    </ul>
  </main>`;
}

// ---------------- cookbook presets ----------------
export function ExportPresets() {
  const s = state;
  const [open, setOpen] = useState(null);
  const favs = s.recipes.filter((r) => r.is_favorite);
  const exp = (list, title, subtitle) => list.length ? openExport({ ids: list.map((r) => r.id), title, subtitle }) : toast('No recipes there yet');
  return html`<main class="view">
    <${TopBar} back="/more" title="Make a cookbook" />
    <p class="hint" style="margin:4px 4px 14px">Every cookbook gets a cover you can title, a table of contents, and recipes grouped by category.</p>
    <ul class="menu">
      <${Item} icon="heart" c="#E2475A" title="My favorites" sub=${`${favs.length} recipes`} onClick=${() => exp(favs, 'Our Favorites')} />
      <${Item} icon="book" c="#C8553D" title="Entire collection" sub=${`${s.recipes.length} recipes`} onClick=${() => exp(s.recipes, 'My Recipe Box')} />
      <${Item} icon="selectAll" c="#4A88C4" title="Hand-pick recipes…" sub="Choose any mix from any category" onClick=${() => { startSelecting(); go('/'); toast('Tap recipes to pick them — browse anywhere'); }} />
    </ul>
    <div class="menu-label">A category or subcategory</div>
    <ul class="menu">
      ${s.categories.map((c) => {
        const list = s.recipes.filter((r) => r.category === c.id);
        return html`<li>
          <button class="menu-item" onClick=${() => (c.subcategories.length ? setOpen(open === c.id ? null : c.id) : exp(list, c.name))}>
            <span class="ic" style=${`--c:${c.color}`}><${Icon} name=${c.icon} size=${18} /></span>
            <span class="grow">${c.name}<small>${list.length} recipes</small></span>
            <${Icon} name=${c.subcategories.length ? (open === c.id ? 'down' : 'chevron') : 'book'} size=${18} class="chev" />
          </button>
          ${open === c.id && html`<div style="padding:0 14px 14px 62px;display:flex;flex-wrap:wrap;gap:8px">
            <button class="chip on" style=${`--c:${c.color}`} onClick=${() => exp(list, c.name)}>All ${c.name} · ${list.length}</button>
            ${c.subcategories.map((sc) => { const sl = list.filter((r) => r.subcategory === sc.id); return html`<button class="chip" onClick=${() => exp(sl, sc.name, c.name)}>${sc.name} · ${sl.length}</button>`; })}
          </div>`}
        </li>`;
      })}
    </ul>
    ${s.cuisines.some((c) => s.recipes.some((r) => r.cuisine === c.id)) && html`<div class="menu-label">A cuisine</div>
    <div style="display:flex;flex-wrap:wrap;gap:8px;padding:0 4px 18px">
      ${s.cuisines.map((c) => { const l = s.recipes.filter((r) => r.cuisine === c.id); return l.length ? html`<button class="chip" onClick=${() => exp(l, c.name, 'Recipes')}>${c.name} · ${l.length}</button>` : null; })}
    </div>`}
  </main>`;
}

// ---------------- selection review ----------------
export function SelectionView() {
  const s = state;
  const list = sortRecipes([...s.selection].map((id) => s.recipes.find((r) => r.id === id)).filter(Boolean));
  return html`<main class="view">
    <${TopBar} back="/" title="Your selection" sub=${`${list.length} recipe${list.length === 1 ? '' : 's'}`} right=${list.length ? html`<button class="text-btn" onClick=${() => { stopSelecting(true); go('/', { replace: true }); }}>Clear</button>` : null} />
    ${list.length ? html`
      <p class="hint" style="margin:4px 4px 12px">Tap a recipe to remove it. Keep browsing to add more — your picks stay put.</p>
      <ul class="list">${list.map((r) => html`<${RecipeRow} key=${r.id} recipe=${r} showCat />`)}</ul>
      <div style="height:16px" />
      <button class="btn primary block" onClick=${() => openExport({ ids: list.map((r) => r.id), fromSelection: true })}><${Icon} name="book" /> Make a cookbook of these</button>`
    : html`<${Empty} icon="selectAll" title="Nothing picked yet">Browse any category or search, tap Select, and tick the recipes you want.</${Empty}>`}
  </main>`;
}

// ---------------- categories manager ----------------
function CategoryEditor({ cat, onClose }) {
  const s = state;
  const isNew = !cat.id;
  const [name, setName] = useState(cat.name || '');
  const [icon, setIcon] = useState(cat.icon || 'bowl');
  const [color, setColor] = useState(cat.color || CATEGORY_COLORS[s.categories.length % CATEGORY_COLORS.length]);
  const save = async () => {
    const n = name.trim();
    if (!n) return toast('Give it a name');
    let cats;
    if (isNew) {
      let id = slug(n), k = 2;
      while (s.categories.some((c) => c.id === id)) id = slug(n) + '-' + k++;
      cats = [...s.categories, { id, name: n, icon, color, subcategories: [] }];
    } else cats = s.categories.map((c) => (c.id === cat.id ? { ...c, name: n, icon, color } : c));
    await saveCategories(cats);
    onClose();
  };
  const del = async () => {
    if (cat.id === 'unsorted') return toast('Unsorted is permanent, so no recipe is ever without a section');
    const count = s.recipes.filter((r) => r.category === cat.id).length;
    const others = s.categories.filter((c) => c.id !== cat.id);
    if (!others.length) return toast('You need at least one category');
    let target = null;
    if (count) {
      target = await confirmDialog({ title: `Move ${count} recipe${count === 1 ? '' : 's'} to…`, message: `Every recipe needs a section. Where should the recipes in ${cat.name} go?`, choices: [...others.filter((c) => c.id === 'unsorted'), ...others.filter((c) => c.id !== 'unsorted')].map((c) => ({ label: c.name, value: c.id })) });
      if (!target) return;
    } else if (!(await confirmDialog({ title: `Delete ${cat.name}?`, confirm: 'Delete', danger: true }))) return;
    if (target) await reassignRecipes(cat.id, null, target, null);
    await saveCategories(others);
    onClose();
    toast(`Deleted ${cat.name}`);
  };
  return html`<div style=${`--c:${color}`}>
    <label class="field"><span class="label">Name</span><input class="input" value=${name} onInput=${(e) => setName(e.target.value)} placeholder="Pasta" /></label>
    <span class="label" style="font-weight:700;font-size:13px;letter-spacing:.04em;text-transform:uppercase;color:var(--ink-2)">Color</span>
    <div class="swatches">${CATEGORY_COLORS.map((c) => html`<button class=${c === color ? 'on' : ''} style=${`--c:${c}`} aria-label=${c} onClick=${() => setColor(c)} />`)}</div>
    <span class="label" style="font-weight:700;font-size:13px;letter-spacing:.04em;text-transform:uppercase;color:var(--ink-2)">Icon</span>
    <div class="icon-pick">${Object.keys(CAT_ICONS).map((k) => html`<button class=${k === icon ? 'on' : ''} aria-label=${k} onClick=${() => setIcon(k)}><${Icon} name=${k} size=${24} /></button>`)}</div>
    <div class="btn-row">
      ${!isNew && cat.id !== 'unsorted' && html`<button class="btn ghost" style="color:#C73E3E" onClick=${del}><${Icon} name="trash" size=${18} /> Delete</button>`}
      <button class="btn primary" onClick=${save}>${isNew ? 'Add category' : 'Save'}</button>
    </div>
  </div>`;
}

export function CategoriesManager() {
  const s = state;
  const [editing, setEditing] = useState(null);
  const [subsOf, setSubsOf] = useState(null);
  const counts = useMemo(() => { const m = {}; s.recipes.forEach((r) => { m[r.category] = (m[r.category] || 0) + 1; m[r.category + '/' + r.subcategory] = (m[r.category + '/' + r.subcategory] || 0) + 1; }); return m; }, [s.recipes]);

  const move = async (i, d) => {
    const cats = [...s.categories];
    const j = i + d; if (j < 0 || j >= cats.length) return;
    [cats[i], cats[j]] = [cats[j], cats[i]];
    await saveCategories(cats);
  };
  return html`<main class="view">
    <${TopBar} back="/more" title=${usesNewSections() ? 'Sections' : 'Categories'} right=${html`<button class="text-btn" onClick=${() => setEditing({})}>+ New</button>`} />
    <p class="hint" style="margin:4px 4px 14px">Tap a category to rename it or change its icon and color. Tap its subcategories to add, rename, reorder or delete them.</p>
    ${s.categories.map((c, i) => html`<div class="cm-cat" style=${`--c:${c.color}`} key=${c.id}>
      <div class="cm-head">
        <button style="display:flex;align-items:center;gap:12px;flex:1;text-align:left" onClick=${() => setEditing(c)}>
          <span class="cat-icon"><${Icon} name=${c.icon} size=${22} /></span>
          <b>${c.name} <small style="color:var(--ink-3);font-weight:600">${counts[c.id] || 0}</small></b>
        </button>
        <button class="icon-btn" aria-label="Move up" onClick=${() => move(i, -1)} disabled=${i === 0} style=${i === 0 ? 'opacity:.25' : ''}><${Icon} name="down" size=${18} style="transform:rotate(180deg)" /></button>
        <button class="icon-btn" aria-label="Move down" onClick=${() => move(i, 1)} disabled=${i === s.categories.length - 1} style=${i === s.categories.length - 1 ? 'opacity:.25' : ''}><${Icon} name="down" size=${18} /></button>
      </div>
      <div class="cm-subs">
        ${c.subcategories.map((sc) => html`<button class="tag" onClick=${() => setSubsOf(c.id)}>${sc.name} <span style="opacity:.5">${counts[c.id + '/' + sc.id] || 0}</span></button>`)}
        <button class="tag" style="background:none;border:1.5px dashed var(--line)" onClick=${() => setSubsOf(c.id)}><${Icon} name="pencil" size=${13} /> ${c.subcategories.length ? 'Edit' : 'Add'}</button>
      </div>
    </div>`)}
    <${Sheet} open=${!!subsOf} onClose=${() => setSubsOf(null)} title=${`${s.categories.find((c) => c.id === subsOf)?.name || ''} subcategories`}>
      ${() => subsOf && html`<${SubcategoryManager} catId=${subsOf} />`}
    </${Sheet}>
    <${Sheet} open=${!!editing} onClose=${() => setEditing(null)} title=${editing?.id ? 'Edit category' : 'New category'}>
      ${(close) => editing && html`<${CategoryEditor} cat=${editing} onClose=${close} />`}
    </${Sheet}>
  </main>`;
}

// ---------------- the backup made before the new sections ----------------
function SwitchBackupCard() {
  const [b, setB] = useState(null);
  const [busy, setBusy] = useState(null);
  useEffect(() => { savedSwitchBackup().then(setB); }, []);
  if (!b) return null;
  const save = async () => { const r = await shareOrDownload(b.blob, b.name); if (r !== 'cancelled') toast('Backup copy saved'); };
  const restore = async () => {
    if (!(await confirmDialog({ title: 'Go back to before the new sections?', message: `Everything is replaced by this backup: your ${b.count} recipes in your old categories, as they were on ${new Date(b.at).toLocaleString()}. Changes made since then are lost.`, confirm: 'Restore it', danger: true }))) return;
    setBusy({ label: 'Restoring…', p: 0 });
    try {
      const data = JSON.parse(await b.blob.text());
      const r = await importBackup(data, 'replace', (p) => setBusy({ label: 'Restoring…', p }));
      toast(`Restored ${r.added + r.updated} recipes`, { duration: 4000 });
    } catch (e) { toast('Restore failed: ' + e.message); }
    setBusy(null);
  };
  return html`<div class="card">
    <h3>Backup from before the new sections</h3>
    <p>${b.count} recipes, made ${new Date(b.at).toLocaleString()}. Kept inside the app.</p>
    ${busy ? html`<${Progress} value=${busy.p} label=${busy.label} />` : html`<div style="display:flex;gap:8px;flex-wrap:wrap">
      <button class="btn ghost" onClick=${save}><${Icon} name="download" size=${18} /> Save a copy to Files</button>
      <button class="btn ghost" onClick=${restore}><${Icon} name="upload" size=${18} /> Restore it</button>
    </div>`}
  </div>`;
}

// ---------------- backup ----------------
export function BackupView() {
  const s = state;
  const [work, setWork] = useState(null);
  const doExport = async () => {
    setWork({ label: 'Packing up your recipes…', p: 0 });
    try {
      const blob = await exportBackup((p) => setWork({ label: 'Packing up your recipes…', p }));
      setWork(null);
      const name = `recipe-box-backup-${new Date().toISOString().slice(0, 10)}.json`;
      // Needs a fresh tap on iPhone, so offer the share button now that it's ready
      setWork({ ready: { blob, name } });
    } catch (e) { setWork(null); toast('Backup failed: ' + e.message); }
  };
  const share = async () => {
    const r = await shareOrDownload(work.ready.blob, work.ready.name);
    if (r !== 'cancelled') { await saveSettings({ lastBackup: new Date().toISOString() }); toast('Backup saved'); setWork(null); }
  };
  const doImport = async (e) => {
    const f = e.target.files?.[0]; e.target.value = '';
    if (!f) return;
    try {
      const data = await readBackup(f);
      const mode = await confirmDialog({
        title: `Restore ${data.recipes.length} recipes?`,
        message: `Backup from ${new Date(data.exported_at).toLocaleDateString()}.`,
        choices: [
          { label: 'Add to my recipes (keep both, newer copy wins)', value: 'merge' },
          { label: 'Replace everything with this backup', value: 'replace' },
        ],
      });
      if (!mode) return;
      if (mode === 'replace' && !(await confirmDialog({ title: 'Replace everything?', message: `All ${s.recipes.length} recipes on this phone will be swapped for the ${data.recipes.length} in the backup.`, confirm: 'Replace', danger: true }))) return;
      setWork({ label: 'Restoring…', p: 0 });
      const r = await importBackup(data, mode, (p) => setWork({ label: 'Restoring…', p }));
      setWork(null);
      toast(`Restored: ${r.added} added, ${r.updated} updated${r.skipped ? `, ${r.skipped} already up to date` : ''}`, { duration: 4000 });
    } catch (err) { setWork(null); toast(err.message); }
  };
  return html`<main class="view">
    <${TopBar} back="/more" title="Backup & restore" />
    <div class="card">
      <h3>Save a backup</h3>
      <p>One file with every recipe, photo, category and favorite. Save it to iCloud Drive or Files, or email it to yourself.</p>
      ${work?.ready ? html`<button class="btn primary block" onClick=${share}><${Icon} name="share" /> Save backup file (${(work.ready.blob.size / 1024 / 1024).toFixed(1)} MB)</button>`
        : work ? html`<${Progress} value=${work.p} label=${work.label} />`
        : html`<button class="btn primary block" onClick=${doExport}><${Icon} name="download" /> Create backup</button>`}
      <p class="hint" style="margin:10px 0 0">Last backup: ${s.settings.lastBackup ? new Date(s.settings.lastBackup).toLocaleString() : 'never'}</p>
    </div>
    <${SwitchBackupCard} />
    <div class="card">
      <h3>Restore from a backup</h3>
      <p>Choose a <code>recipe-box-backup-….json</code> file. You can add it to what's here, or replace everything.</p>
      <label class="btn ghost block"><${Icon} name="upload" /> Choose backup file<input type="file" accept="application/json,.json" hidden onChange=${doImport} /></label>
    </div>
    <div class="banner"><${Icon} name="lock" size=${20} /><div>Backups are plain files you control. The app never uploads them anywhere.</div></div>
  </main>`;
}

// ---------------- about / privacy / grabber ----------------
export function AboutView() {
  const route = useRoute();
  const grabber = route.query.get('grabber');
  const share = route.query.get('share');
  const [persisted, setPersisted] = useState(null);
  useEffect(() => { navigator.storage?.persisted?.().then(setPersisted).catch(() => {}); }, []);
  const copy = async () => {
    try { await navigator.clipboard.writeText(BOOKMARKLET); toast('Copied the bookmark code'); }
    catch { toast('Long-press the code below and copy it'); }
  };
  const grab = html`<div class="card" id="grabber">
    <h3>Recipe Grabber bookmark</h3>
    <p>Most recipe websites stop other apps from reading their pages. This bookmark runs on the recipe page in Safari and copies the recipe so you can paste it here. It only reads the page you're on and sends nothing anywhere.</p>
    <ol class="how">
      <li>Tap <b>Copy bookmark code</b> below.</li>
      <li>In Safari, open any page and tap <span class="kbd">Share</span> → <b>Add Bookmark</b>. Name it <b>Recipe Grabber</b> and save.</li>
      <li>Open your Bookmarks, tap <b>Edit</b>, tap <b>Recipe Grabber</b>, clear the address and paste the code. Tap Done.</li>
      <li>On any recipe page: tap the address bar, choose <b>Recipe Grabber</b> from Favorites/Bookmarks, then tap the orange bar.</li>
      <li>Back in Recipe Box: <b>+ → From a website → Paste</b>.</li>
    </ol>
    <button class="btn primary block" onClick=${copy}><${Icon} name="clipboard" /> Copy bookmark code</button>
    <details style="margin-top:10px"><summary class="hint">Show the code</summary><textarea class="textarea mono" readonly style="min-height:120px;font-size:11px;margin-top:6px" onFocus=${(e) => e.target.select()}>${BOOKMARKLET}</textarea></details>
    <p class="hint">On a computer you can just drag this link to your bookmarks bar: <a class="bookmarklet" href=${BOOKMARKLET} onClick=${(e) => { e.preventDefault(); toast('Drag it to your bookmarks bar instead'); }}>Recipe Grabber</a></p>
  </div>`;
  const copyJs = async () => {
    try { await navigator.clipboard.writeText(SHORTCUT_JS); toast('Copied the shortcut script'); }
    catch { toast('Long-press the script below and copy it'); }
  };
  const shortcut = html`<div class="card" id="shortcut">
    <h3>“Send to Recipe Box” in Safari's Share menu</h3>
    <p><b>Why a shortcut:</b> iPhone doesn't let web apps (apps added to the Home Screen from Safari) appear in the Share menu — only App Store apps can. A Shortcut is the closest thing: it shows up in Safari's Share menu, copies the recipe from the page you're on, and you paste it in Recipe Box. It runs on your phone and sends nothing anywhere.</p>
    <b>Set it up once (about 2 minutes)</b>
    <ol class="how">
      <li>Tap <b>Copy shortcut script</b> below.</li>
      <li>Open the <b>Shortcuts</b> app → <b>+</b>. Name it <b>Send to Recipe Box</b>.</li>
      <li>Tap the <span class="kbd">ⓘ</span> (or the name at the top) → turn on <b>Show in Share Sheet</b>. Set it to receive <b>Safari web pages</b> only.</li>
      <li>Add the action <b>Run JavaScript on Web Page</b>. Delete the sample code in it and paste the script.</li>
      <li>Add the action <b>Copy to Clipboard</b>.</li>
      <li>Add <b>Show Notification</b> with the text: <i>Copied — open Recipe Box and tap Paste</i>. Tap Done.</li>
    </ol>
    <b>Using it</b>
    <ol class="how">
      <li>On a recipe page in Safari, tap <span class="kbd">Share</span> → <b>Send to Recipe Box</b>. The first time, tap <b>Allow</b>.</li>
      <li>Open Recipe Box → <b>+ → From a website → Paste from clipboard</b>.</li>
    </ol>
    <button class="btn primary block" onClick=${copyJs}><${Icon} name="clipboard" /> Copy shortcut script</button>
    <details style="margin-top:10px"><summary class="hint">Show the script</summary><textarea class="textarea mono" readonly style="min-height:100px;font-size:11px;margin-top:6px" onFocus=${(e) => e.target.select()}>${SHORTCUT_JS}</textarea></details>
    <p class="hint">On Android, add Recipe Box to your home screen from Chrome and it appears in the Share menu by itself.</p>
  </div>`;
  const methods = html`<div class="card" id="methods">
    <h3>Which way to add a recipe from a website</h3>
    <ul class="how">
      <li><b>Food blogs with a “Print” or “Jump to recipe” button</b> (most of them): paste the link. If the site blocks the app, tap <b>Open the print version</b>, copy the text there and paste it. Print pages are clean: no ads, no life story.</li>
      <li><b>Big recipe sites and magazines</b> (NYT Cooking, Bon Appétit, Serious Eats, Allrecipes…): these almost always block apps. Use the <b>Share → Send to Recipe Box</b> shortcut, or the Recipe Grabber bookmark — they keep the photo, times and servings.</li>
      <li><b>Paywalled sites</b> (NYT Cooking, Cook's Illustrated): sign in in Safari first, then use the shortcut or copy the text. The app can't sign in for you.</li>
      <li><b>Anything else — emails, Facebook posts, Instagram captions, notes</b>: copy the text and use <b>Paste recipe text</b>.</li>
      <li><b>Pages that won't let you select text</b>: Share → Print → save as PDF, then import the PDF. Or take a screenshot and import it as a photo.</li>
      <li><b>Printed pages and cookbooks</b>: Scan with the camera.</li>
    </ul>
  </div>`;
  return html`<main class="view">
    <${TopBar} back="/more" title=${grabber ? 'Recipe Grabber' : share ? 'Share from Safari' : 'Privacy & storage'} />
    ${share && shortcut}
    ${(share || grabber) && methods}
    ${grabber && grab}
    <div class="card">
      ${state.sync?.account ? html`<h3>On this device, and synced to your own database</h3>
      <p>Every device keeps a full copy in this app's private storage (the browser's IndexedDB), so it all works offline. With sync on, your recipes, photos (compressed), categories, favorites, counts, cooking history and This Week’s Recipes are also stored in <b>your own Firebase project</b> (Google Cloud), readable only with your sync key. There's still no analytics.</p>`
      : html`<h3>Everything stays on this device</h3>
      <p>Your recipes, photos, categories and favorites are stored in this app's private storage on this device (the browser's IndexedDB). Sync is off, so there's no account and no server. Turn it on in More → Sync to share recipes between your phone and computer.</p>`}
      <p><b>Photo and PDF reading</b> runs on your phone with an engine that's bundled inside the app. Nothing is uploaded.</p>
      <p><b>Adding from a website</b> contacts only the website you give it. If the site blocks that, use the Recipe Grabber or paste the text.</p>
      <p style="margin:0"><b>PDFs</b> are made on the phone too.</p>
    </div>
    <div class="card">
      <h3>Keep it safe</h3>
      <p>${state.sync?.account ? 'Your synced devices back each other up, but a backup file is a copy that’s entirely yours.' : 'Because there’s no cloud copy, deleting the app from your home screen (or clearing Safari website data) deletes your recipes.'} Make a backup now and then from <a class="text-btn" style="padding:0" href="#/more/backup">Backup & restore</a>.</p>
      <p style="margin:0" class="hint">Storage protection: ${persisted == null ? 'unknown' : persisted ? 'on — the browser won’t clear it to save space' : 'not granted yet (home-screen apps on iPhone are protected automatically)'}.</p>
    </div>
    ${!grabber && grab}
    ${!share && shortcut}
    ${!share && !grabber && methods}
  </main>`;
}
