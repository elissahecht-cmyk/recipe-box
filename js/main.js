import { html, render, useEffect, useState } from '../vendor/preact-htm.js';
import { Icon } from './icons.js';
import { state, setState, init, useStore, checkWeekReset, toast, sectionOf, usesNewSections } from './store.js';
import { startSync } from './lib/sync.js';
import { useRoute, go, lastNav, savedScroll, doneRestoring } from './router.js';
import { Sheet, Dialog, Toast, Spinner, useWide } from './ui.js';
import { Home, CategoryView, FavoritesView, SearchView } from './views/browse.js';
import { RecipeView, CookMode, PhotoViewer } from './views/recipe.js';
import { EditorRoute } from './views/editor.js';
import { UrlImport } from './views/importUrl.js';
import { PhotoImport, LineSorter, pickFiles } from './views/importPhoto.js';
import { CameraView } from './views/camera.js';
import { QueueView } from './views/importQueue.js';
import { loadQueue, runQueue } from './lib/queue.js';
import './lib/readers.js';
import { Workspace } from './views/workspace.js';
import { WeekView } from './views/week.js';
import { SyncView } from './views/syncView.js';
import { ClaudeSettings } from './views/claudeSettings.js';
import { claudeReady } from './lib/claude.js';
import { More, CategoriesManager, BackupView, ExportPresets, AboutView, SelectionView } from './views/more.js';
import { ExportSheet } from './views/exportSheet.js';
import { CuisineView, CuisineManager, CuisineTagger } from './views/cuisines.js';
import { SectionsSwitch, SortWithClaude, SectionsReview } from './views/sections.js';
import { PrintButton } from './views/printButton.js';
import { stopSelecting, openExport } from './actions.js';

// Shared into the app from another app's share sheet (Android, desktop Chrome):
// the link or text arrives as ?url=…&text=… and goes to "From a website".
(() => {
  const q = new URLSearchParams(location.search);
  if (!q.has('url') && !q.has('text')) return;
  const next = new URLSearchParams();
  for (const k of ['url', 'text']) if (q.get(k)) next.set(k, q.get(k));
  history.replaceState(null, '', location.pathname);
  go('/add/url?' + next, { replace: true });
})();

function applyTheme(pref) {
  const dark = pref === 'dark' || (pref === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#1A1512' : '#F6EFE4');
}

const TABS = [
  { path: '/', icon: 'home', label: 'Home', match: (p) => p === '/' || p.startsWith('/c/') },
  { path: '/search', icon: 'search', label: 'Search', match: (p) => p.startsWith('/search') },
  { add: true },
  { path: '/favorites', icon: 'heart', label: 'Favorites', match: (p) => p.startsWith('/favorites') },
  { path: '/more', icon: 'settings', label: 'More', match: (p) => p.startsWith('/more') || p === '/selection' },
];

function TabBar({ path }) {
  return html`<nav class="tabbar" aria-label="Main">
    ${TABS.map((t) => t.add
      ? html`<button class="tab-add" aria-label="Add a recipe" onClick=${() => setState({ addSheet: { defaults: {} } })}><${Icon} name="plus" size=${28} stroke=${2.4} /></button>`
      : html`<a class=${'tab' + (t.match(path) ? ' on' : '')} href=${'#' + t.path} onClick=${(e) => { e.preventDefault(); if (!t.match(path) || path !== t.path) go(t.path, { replace: path !== '/' && TABS.some((x) => x.path === path) }); else scrollTo({ top: 0, behavior: 'smooth' }); }}>
          <${Icon} name=${t.icon} size=${24} fill=${t.icon === 'heart' && t.match(path) ? 'currentColor' : 'none'} />${t.label}</a>`)}
  </nav>`;
}

// On a computer: a sidebar in place of the tab bar.
function SideNav({ path }) {
  const s = useStore();
  const counts = {};
  s.recipes.forEach((r) => { const c = sectionOf(r); counts[c] = (counts[c] || 0) + 1; });
  const link = (to, icon, label, on) => html`<a class=${'side-link' + (on ? ' on' : '')} href=${'#' + to} onClick=${(e) => { e.preventDefault(); go(to); }}><${Icon} name=${icon} size=${20} fill=${icon === 'heart' && on ? 'currentColor' : 'none'} /><span class="lbl">${label}</span></a>`;
  return html`<nav class="sidenav" aria-label="Main">
    <a class="side-brand" href="#/" onClick=${(e) => { e.preventDefault(); go('/'); }}><span class="side-logo"><${Icon} name="book" size=${20} /></span><span class="lbl">Recipe Box</span></a>
    <button class=${'btn primary block side-add' + (path.startsWith('/desk') ? ' on' : '')} onClick=${() => go('/desk')} title="Add recipes"><${Icon} name="layers" size=${18} /><span class="lbl"> Add recipes</span></button>
    <button class="btn ghost block side-add2" onClick=${() => setState({ addSheet: { defaults: {} } })} title="Add one recipe"><${Icon} name="plus" size=${18} /><span class="lbl"> Add one</span></button>
    ${link('/', 'home', 'Home', path === '/')}
    ${link('/search', 'search', 'Search', path.startsWith('/search'))}
    ${link('/week', 'calendar', 'This Week’s Recipes', path.startsWith('/week'))}
    ${link('/favorites', 'heart', 'Favorites', path.startsWith('/favorites'))}
    ${link('/more', 'settings', 'More', path.startsWith('/more'))}
    ${!usesNewSections() && html`<a class="side-cat side-switch" href="#/more/sections" onClick=${(e) => { e.preventDefault(); go('/more/sections'); }}><span class="dot"><${Icon} name="layers" size=${15} /></span><span class="grow lbl">Switch to the new sections</span></a>`}
    <div class="side-label lbl">${usesNewSections() ? 'Sections' : 'Categories'}</div>
    ${s.categories.map((c) => html`<a class=${'side-cat' + (path.startsWith('/c/' + c.id) ? ' on' : '')} style=${`--c:${c.color}`} href=${'#/c/' + c.id} onClick=${(e) => { e.preventDefault(); go('/c/' + c.id); }}>
      <span class="dot"><${Icon} name=${c.icon} size=${15} /></span><span class="grow lbl">${c.name}</span><small class="lbl">${counts[c.id] || ''}</small></a>`)}
  </nav>`;
}

function SelectionBar() {
  const n = state.selection.size;
  // in category order, the way they'd be printed
  const picked = state.categories.flatMap((c) => state.recipes.filter((r) => r.category === c.id && state.selection.has(r.id)))
    .concat(state.recipes.filter((r) => state.selection.has(r.id) && !state.categories.some((c) => c.id === r.category)));
  return html`<div class="selbar" role="toolbar" aria-label="Selection">
    <button class="icon-btn" aria-label="Done selecting" onClick=${() => stopSelecting(true)}><${Icon} name="x" /></button>
    <div class="count">${n ? `${n} picked` : 'Tap to pick'}<small>Browse anywhere</small></div>
    ${n > 0 && html`<button class="icon-btn" aria-label="Review selection" onClick=${() => go('/selection')}><${Icon} name="eye" /></button>`}
    <${PrintButton} recipes=${picked} label="" class="icon-btn" size=${21} prepareDelay=${1500} />
    <button class="btn primary small" disabled=${!n} onClick=${() => openExport({ ids: [...state.selection], fromSelection: true })}><${Icon} name="book" size=${18} /> Cookbook</button>
  </div>`;
}

const ADD_OPTIONS = [
  { key: 'url', icon: 'link', c: '#4A88C4', title: 'From a website', sub: 'Paste one link or a whole list — title, photo, ingredients and steps come in for you' },
  { key: 'camera', icon: 'camera', c: '#E0694B', title: 'Snap a photo', sub: 'Cookbook page, index card or clipping — read right on your phone' },
  { key: 'library', icon: 'image', c: '#5FA05C', title: 'From photos or a PDF', sub: 'Pick one or many pictures from your camera roll, or a PDF of recipes' },
  { key: 'manual', icon: 'pencil', c: '#D9A520', title: 'Type it in', sub: 'A simple form, from scratch' },
];

function AddSheet() {
  const a = state.addSheet;
  const choose = async (key, close) => {
    const defaults = a?.defaults || {};
    close();
    if (key === 'url') go('/add/url');
    else if (key === 'camera') go('/add/camera');
    else if (key === 'manual') go('/new' + (defaults.category ? `?cat=${defaults.category}${defaults.subcategory ? '&sub=' + defaults.subcategory : ''}` : ''));
    else {
      const files = await pickFiles(key === 'camera');
      if (files?.length) go('/add/photo');
    }
  };
  return html`<${Sheet} open=${!!a} onClose=${() => setState({ addSheet: null })} title="Add a recipe">
    ${(close) => html`<div class="add-options">
      ${ADD_OPTIONS.map((o) => html`<button class="add-opt" style=${`--c:${o.c}`} onClick=${() => choose(o.key, close)}>
        <span class="ic"><${Icon} name=${o.icon} size=${26} /></span><span><b>${o.title}</b><small>${o.sub}</small></span>
      </button>`)}
    </div>
    <div class="privacy-note"><${Icon} name="lock" size=${14} /> ${claudeReady() ? 'Photos and PDFs are read by Claude; links and text are read on this device' : 'Photos and text are read on this device'}${state.sync?.account ? ', then saved recipes sync to your own database' : claudeReady() ? '' : ' — nothing is uploaded'}.</div>`}
  </${Sheet}>`;
}

function Screen({ route }) {
  const [a, b, c] = route.parts;
  if (!a) return html`<${Home} />`;
  switch (a) {
    case 'c': return html`<${CategoryView} id=${b} sub=${c} cu=${route.query.get('cu')} key=${b} />`;
    case 'cu': return html`<${CuisineView} id=${b} cat=${route.query.get('cat')} key=${b} />`;
    case 'r': return c === 'cook' ? html`<${CookMode} id=${b} factor=${+route.query.get('x') || 1} />` : html`<${RecipeView} id=${b} key=${b} />`;
    case 'edit': return html`<${EditorRoute} id=${b} />`;
    case 'new': return html`<${EditorRoute} isNew defaults=${{ category: route.query.get('cat') || '', subcategory: route.query.get('sub') || null }} />`;
    case 'review': return html`<${EditorRoute} isReview />`;
    case 'favorites': return html`<${FavoritesView} />`;
    case 'search': return html`<${SearchView} />`;
    case 'selection': return html`<${SelectionView} />`;
    case 'desk': return html`<${Workspace} />`;
    case 'week': return html`<${WeekView} />`;
    case 'add': return b === 'url' ? html`<${UrlImport} />` : b === 'sort' ? html`<${LineSorter} />` : b === 'camera' ? html`<${CameraView} />` : b === 'queue' ? html`<${QueueView} />` : html`<${PhotoImport} />`;
    case 'more':
      if (b === 'cuisines') return c === 'tag' ? html`<${CuisineTagger} />` : html`<${CuisineManager} />`;
      if (b === 'sections') return c === 'sort' ? html`<${SortWithClaude} only=${route.query.get('only')} />` : c === 'review' ? html`<${SectionsReview} />` : html`<${SectionsSwitch} />`;
      if (b === 'categories') return html`<${CategoriesManager} />`;
      if (b === 'backup') return html`<${BackupView} />`;
      if (b === 'export') return html`<${ExportPresets} />`;
      if (b === 'about') return html`<${AboutView} />`;
      if (b === 'sync') return html`<${SyncView} />`;
      if (b === 'claude') return html`<${ClaudeSettings} />`;
      return html`<${More} />`;
    default: return html`<${Home} />`;
  }
}

const NO_TABS = ['edit', 'new', 'review', 'add'];

function App() {
  const s = useStore();
  const route = useRoute();
  const wide = useWide();
  useEffect(() => { document.body.classList.toggle('wide', wide); document.body.classList.toggle('on-desk', route.parts[0] === 'desk'); }, [wide, route.parts[0]]);
  useEffect(() => applyTheme(s.settings.theme), [s.settings.theme]);
  useEffect(() => {
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const f = () => applyTheme(state.settings.theme);
    mq.addEventListener?.('change', f);
    return () => mq.removeEventListener?.('change', f);
  }, []);
  useEffect(() => {
    const y = lastNav === 'pop' ? savedScroll(route.path) : 0;
    requestAnimationFrame(() => { scrollTo(0, y); requestAnimationFrame(doneRestoring); });
  }, [route.path]);
  if (!s.ready) return html`<${Spinner} label="Opening your recipe box…" />`;
  const top = route.parts[0];
  const cook = top === 'r' && route.parts[2] === 'cook';
  const hideTabs = cook || NO_TABS.includes(top) || s.selecting || wide;
  return html`
    ${wide && !cook && html`<${SideNav} path=${route.path} />`}
    <div key=${route.path} class=${(lastNav === 'pop' ? 'nav-pop' : '') + (top === 'desk' ? ' desk-wrap' : '')}><${Screen} route=${route} /></div>
    ${!hideTabs && html`<${TabBar} path=${route.path} />`}
    ${s.selecting && !NO_TABS.includes(top) && !cook && html`<${SelectionBar} />`}
    <${AddSheet} />
    <${ExportSheet} />
    <${PhotoViewer} />
    <${Dialog} />
    <${Toast} />`;
}

applyTheme('auto');
render(html`<${App} />`, document.getElementById('app'));

// Load the print tools while the app is idle, so the first Print is quick.
setTimeout(() => import('./lib/print.js').then((m) => { if (m.printsViaShare()) m.warmPdf(); }), 2500);
// This Week's Recipes resets on Saturdays. There's no timer: the app checks
// whenever it opens or comes back to the front.
function weekCheck() { checkWeekReset().then(showWeekNote).catch((e) => console.warn(e)); }
let weekNoteShown = false;
function showWeekNote(note) {
  if (!note || weekNoteShown) return;
  weekNoteShown = true;
  toast('This Week’s Recipes was cleared for the new week', { duration: 8000, action: { label: 'See last week', run: () => go('/week?last=1') } });
}
addEventListener('rb-week-reset', (e) => showWeekNote(e.detail));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') weekCheck(); });

init().then(async () => { await startSync().catch((e) => console.warn('sync', e)); weekCheck(); return loadQueue(); }).then((q) => { if (q.some((it) => it.status === 'pending')) runQueue(); }).catch((e) => {
  console.error(e);
  document.getElementById('app').innerHTML = `<div style="padding:40px;font-family:sans-serif"><h2>Couldn't open storage</h2><p>${e.message}</p><p>If you're in a private browsing window, open the app in a normal window.</p></div>`;
});

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  // A new version takes over as soon as it's downloaded. The page then reloads once, so you
  // see it right away — unless you're in the middle of editing a recipe, where you get a button instead.
  let controlled = !!navigator.serviceWorker.controller;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!controlled) { controlled = true; return; } // the very first install needs no reload
    if (reloading) return;
    const editing = /^#\/(edit|new|review|add|desk)/.test(location.hash);
    if (editing) { toast('A new version of the app is ready', { duration: 600000, action: { label: 'Reload', run: () => location.reload() } }); return; }
    reloading = true;
    location.reload();
  });
  addEventListener('load', () => navigator.serviceWorker.register('./sw.js').then((reg) => {
    // a home-screen app on iPhone is usually resumed, not restarted, so check for a new version each time it comes back
    const check = () => reg.update().catch(() => {});
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') check(); });
    setInterval(check, 30 * 60000);
  }).catch((e) => console.warn('SW', e)));
}
