import { html, render, useEffect, useState } from '../vendor/preact-htm.js';
import { Icon } from './icons.js';
import { state, setState, init, useStore } from './store.js';
import { useRoute, go, lastNav, savedScroll, doneRestoring } from './router.js';
import { Sheet, Dialog, Toast, Spinner } from './ui.js';
import { Home, CategoryView, FavoritesView, SearchView } from './views/browse.js';
import { RecipeView, CookMode, PhotoViewer } from './views/recipe.js';
import { EditorRoute } from './views/editor.js';
import { UrlImport } from './views/importUrl.js';
import { PhotoImport, LineSorter, pickFiles } from './views/importPhoto.js';
import { CameraView } from './views/camera.js';
import { QueueView } from './views/importQueue.js';
import { loadQueue, runQueue } from './lib/queue.js';
import { More, CategoriesManager, BackupView, ExportPresets, AboutView, SelectionView } from './views/more.js';
import { ExportSheet } from './views/exportSheet.js';
import { PrintButton } from './views/printButton.js';
import { stopSelecting, openExport } from './actions.js';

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
  { key: 'library', icon: 'image', c: '#5FA05C', title: 'From photos or a PDF', sub: 'Pick pictures from your camera roll, or a PDF of recipes' },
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
    <div class="privacy-note"><${Icon} name="lock" size=${14} /> Photos and text are read on this phone — nothing is uploaded.</div>`}
  </${Sheet}>`;
}

function Screen({ route }) {
  const [a, b, c] = route.parts;
  if (!a) return html`<${Home} />`;
  switch (a) {
    case 'c': return html`<${CategoryView} id=${b} sub=${c} key=${b} />`;
    case 'r': return c === 'cook' ? html`<${CookMode} id=${b} factor=${+route.query.get('x') || 1} />` : html`<${RecipeView} id=${b} key=${b} />`;
    case 'edit': return html`<${EditorRoute} id=${b} />`;
    case 'new': return html`<${EditorRoute} isNew defaults=${{ category: route.query.get('cat') || '', subcategory: route.query.get('sub') || null }} />`;
    case 'review': return html`<${EditorRoute} isReview />`;
    case 'favorites': return html`<${FavoritesView} />`;
    case 'search': return html`<${SearchView} />`;
    case 'selection': return html`<${SelectionView} />`;
    case 'add': return b === 'url' ? html`<${UrlImport} />` : b === 'sort' ? html`<${LineSorter} />` : b === 'camera' ? html`<${CameraView} />` : b === 'queue' ? html`<${QueueView} />` : html`<${PhotoImport} />`;
    case 'more':
      if (b === 'categories') return html`<${CategoriesManager} />`;
      if (b === 'backup') return html`<${BackupView} />`;
      if (b === 'export') return html`<${ExportPresets} />`;
      if (b === 'about') return html`<${AboutView} />`;
      return html`<${More} />`;
    default: return html`<${Home} />`;
  }
}

const NO_TABS = ['edit', 'new', 'review', 'add'];

function App() {
  const s = useStore();
  const route = useRoute();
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
  const hideTabs = cook || NO_TABS.includes(top) || s.selecting;
  return html`
    <div key=${route.path} class=${lastNav === 'pop' ? 'nav-pop' : ''}><${Screen} route=${route} /></div>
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
init().then(() => loadQueue()).then((q) => { if (q.some((it) => it.status === 'pending')) runQueue(); }).catch((e) => {
  console.error(e);
  document.getElementById('app').innerHTML = `<div style="padding:40px;font-family:sans-serif"><h2>Couldn't open storage</h2><p>${e.message}</p><p>If you're in a private browsing window, open the app in a normal window.</p></div>`;
});

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('SW', e)));
}
