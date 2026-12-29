import { html, useState, useEffect, useRef } from '../vendor/preact-htm.js';
import { Icon, CAT_ICONS } from './icons.js';
import { state, setState, getCategory, imageURL, cachedImageURL, toggleFavorite, inThisWeek, toggleThisWeek, toast } from './store.js';
import { formatMinutes, totalTime } from './lib/format.js';
import { go } from './router.js';

export function hash(s) { let h = 2166136261; for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }

export function catOf(r) {
  return getCategory(r.category) || getCategory('unsorted') || { id: 'none', name: 'Uncategorized', icon: 'bowl', color: '#8C6A4F', subcategories: [] };
}
export function subName(r) {
  const c = getCategory(r.category);
  return c?.subcategories?.find((s) => s.id === r.subcategory)?.name || '';
}

// Tasteful illustrated placeholder: tinted background, scattered category
// icons and a big centered icon. Deterministic per recipe so it never flickers.
export function Placeholder({ recipe, cat, big = false }) {
  cat = cat || catOf(recipe);
  const h = hash(recipe?.id || cat.id);
  const d = CAT_ICONS[cat.icon] || CAT_ICONS.bowl;
  const variant = h % 3;
  const bits = [];
  if (variant === 0) {
    for (let i = 0; i < 9; i++) {
      const x = (i % 3) * 40 + ((h >> i) % 12) - 6 + 2, y = Math.floor(i / 3) * 34 + ((h >> (i + 3)) % 10) - 2;
      if (i === 4) continue;
      bits.push(html`<g transform=${`translate(${x} ${y}) rotate(${((h >> i) % 50) - 25} 12 12) scale(.62)`} opacity=".22"><path d=${d} /></g>`);
    }
  } else if (variant === 1) {
    for (let i = 0; i < 26; i++) bits.push(html`<circle cx=${(i * 37 + (h % 17)) % 120} cy=${(i * 23 + (h % 13)) % 100} r=${1.4 + (i % 3)} fill="currentColor" stroke="none" opacity=".16" />`);
  } else {
    for (let i = -2; i < 8; i++) bits.push(html`<path d=${`M${i * 18} 0 l40 100`} opacity=".12" stroke-width="5" />`);
  }
  return html`<div class=${'placeholder' + (big ? ' big' : '')} style=${`--c:${cat.color}`}>
    <svg viewBox="0 0 120 100" preserveAspectRatio="xMidYMid slice" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
      ${bits}
      <circle cx="60" cy="50" r="22" fill="var(--ph-disc)" stroke="none" />
      <g transform="translate(46 36) scale(1.17)"><path d=${d} stroke-width="1.5" /></g>
    </svg>
  </div>`;
}

export function Img({ src, alt = '', class: cls = '', onClick }) {
  const [url, setUrl] = useState(cachedImageURL(src));
  const [failed, setFailed] = useState(false);
  useEffect(() => { let on = true; setFailed(false); imageURL(src).then((u) => on && setUrl(u)); return () => { on = false; }; }, [src]);
  if (!url || failed) return null;
  return html`<img class=${cls} src=${url} alt=${alt} loading="lazy" decoding="async" onClick=${onClick} onError=${() => setFailed(true)} />`;
}

export function Thumb({ recipe, big }) {
  const [broken, setBroken] = useState(false);
  if (recipe.hero_image && !broken) {
    return html`<div class="thumb-img"><${ImgWithFallback} src=${recipe.hero_image} onFail=${() => setBroken(true)} /></div>`;
  }
  return html`<${Placeholder} recipe=${recipe} big=${big} />`;
}
function ImgWithFallback({ src, onFail }) {
  const [url, setUrl] = useState(cachedImageURL(src));
  useEffect(() => { let on = true; imageURL(src).then((u) => { if (!on) return; if (u) setUrl(u); else onFail(); }); return () => { on = false; }; }, [src]);
  return url ? html`<img src=${url} alt="" decoding="async" onError=${onFail} />` : html`<div class="img-loading" />`;
}

export function HeartButton({ recipe, size = 22, class: cls = '' }) {
  const [pop, setPop] = useState(0);
  const on = recipe.is_favorite;
  const click = async (e) => {
    e.stopPropagation(); e.preventDefault();
    const now = await toggleFavorite(recipe.id);
    if (now) { setPop((p) => p + 1); navigator.vibrate?.(12); }
  };
  return html`<button class=${'heart-btn ' + (on ? 'on ' : '') + cls} aria-pressed=${on} aria-label=${on ? 'Remove from favorites' : 'Add to favorites'} onClick=${click}>
    <span class="heart-wrap" key=${pop}>
      <${Icon} name="heart" size=${size} fill=${on ? 'currentColor' : 'none'} class=${pop && on ? 'heart-pop' : ''} />
      ${pop > 0 && on && html`<span class="burst">${[0, 1, 2, 3, 4, 5, 6, 7].map((i) => html`<i style=${`--a:${i * 45}deg`} />`)}</span>`}
    </span>
  </button>`;
}

// "For this week": one tap adds a recipe to This Week's Recipes (or takes it off).
// Filled in when it's already there, so you can see at a glance.
export function WeekButton({ recipe, big = false, class: cls = '' }) {
  const on = inThisWeek(recipe);
  const click = async (e) => {
    e.stopPropagation(); e.preventDefault();
    const now = await toggleThisWeek(recipe.id);
    navigator.vibrate?.(10);
    toast(now ? 'Added to This Week’s Recipes' : 'Taken off This Week’s Recipes', { action: { label: now ? 'See the list' : 'Undo', run: () => (now ? go('/week') : toggleThisWeek(recipe.id)) } });
  };
  return html`<button class=${'week-btn ' + (on ? 'on ' : '') + (big ? 'big ' : '') + cls} aria-pressed=${on}
      aria-label=${on ? `Take ${recipe.title} off This Week’s Recipes` : `Add ${recipe.title} to This Week’s Recipes`} onClick=${click}>
    <${Icon} name=${on ? 'calendarCheck' : 'calendarPlus'} size=${big ? 20 : 16} stroke=${on ? 2.3 : 2} />
    <span class="wl">${on ? (big ? 'In This Week’s Recipes' : 'This week') : big ? 'Add to This Week’s Recipes' : 'For this week'}</span>${!big && html`<span class="ws">${on ? 'Week' : 'Week'}</span>`}
  </button>`;
}

export function Meta({ r }) {
  const t = totalTime(r);
  return html`<span class="meta">
    ${t ? html`<span><${Icon} name="clock" size=${14} /> ${formatMinutes(t)}</span>` : null}
    ${r.servings ? html`<span><${Icon} name="users" size=${14} /> ${r.servings}</span>` : null}
  </span>`;
}

// List row used in category / search / favorites lists.
export function RecipeRow({ recipe: r, showCat = false, extra, after }) {
  const s = state;
  const selected = s.selection.has(r.id);
  const cat = catOf(r);
  const onClick = (e) => {
    if (s.selecting) { e.preventDefault(); toggleSelect(r.id); return; }
    go(`/r/${r.id}`);
  };
  return html`<li class=${'row' + (r.is_favorite ? ' fav' : '') + (selected ? ' selected' : '')} style=${`--c:${cat.color}`}>
    <a href=${'#/r/' + r.id} onClick=${onClick} class="row-link">
      ${s.selecting && html`<span class=${'check' + (selected ? ' on' : '')}><${Icon} name="check" size=${16} stroke=${3} /></span>`}
      <div class="row-thumb"><${Thumb} recipe=${r} />${r.is_favorite && html`<span class="fav-badge"><${Icon} name="heart" size=${11} fill="currentColor" stroke=${0} /></span>`}</div>
      <div class="row-body">
        ${showCat && html`<span class="row-cat" style=${`color:${cat.color}`}>${cat.name}${subName(r) ? ' · ' + subName(r) : ''}</span>`}
        <span class="row-title">${r.title}</span>
        <${Meta} r=${r} />
        ${extra}
      </div>
    </a>
    ${!s.selecting && html`<div class="row-actions"><${WeekButton} recipe=${r} /><${HeartButton} recipe=${r} size=${22} /></div>`}
    ${!s.selecting && after}
  </li>`;
}

export function RecipeTile({ recipe: r }) {
  const cat = catOf(r);
  const s = state;
  const selected = s.selection.has(r.id);
  return html`<a class=${'tile' + (selected ? ' selected' : '')} href=${'#/r/' + r.id} style=${`--c:${cat.color}`}
      onClick=${(e) => { if (s.selecting) { e.preventDefault(); toggleSelect(r.id); } }}>
    <div class="tile-img"><${Thumb} recipe=${r} />
      ${s.selecting ? html`<span class=${'check' + (selected ? ' on' : '')}><${Icon} name="check" size=${16} stroke=${3} /></span>` : html`<${HeartButton} recipe=${r} size=${20} class="on-photo" /><${WeekButton} recipe=${r} class="on-photo" />`}
    </div>
    <span class="tile-cat" style=${`color:${cat.color}`}>${cat.name}</span>
    <span class="tile-title">${r.title}</span>
  </a>`;
}

export function toggleSelect(id) {
  const sel = new Set(state.selection);
  sel.has(id) ? sel.delete(id) : sel.add(id);
  navigator.vibrate?.(8);
  setState({ selection: sel });
}

export function TopBar({ title, back, right, sub, color, transparent, left }) {
  return html`<header class=${'topbar' + (transparent ? ' transparent' : '')} style=${color ? `--c:${color}` : ''}>
    ${left ? html`<div class="topbar-left">${left}</div>` : back !== false ? html`<button class=${'icon-btn' + (transparent ? ' on-photo' : '')} aria-label="Back" onClick=${() => goBack(back)}><${Icon} name="back" /></button>` : html`<span class="spacer" />`}
    <div class="topbar-title">${title && html`<span>${title}</span>`}${sub && html`<small>${sub}</small>`}</div>
    <div class="topbar-right">${right}</div>
  </header>`;
}

export function goBack(fallback) {
  if (history.state?.inApp) history.back();
  else go(typeof fallback === 'string' ? fallback : '/', { replace: true });
}

export function Sheet({ open, onClose, title, children, class: cls = '' }) {
  const [closing, setClosing] = useState(false);
  const close = () => { setClosing(true); setTimeout(() => { setClosing(false); onClose(); }, 180); };
  useEffect(() => {
    if (!open) return;
    const k = (e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } };
    addEventListener('keydown', k);
    return () => removeEventListener('keydown', k);
  }, [open]);
  if (!open) return null;
  return html`<div class=${'sheet-backdrop' + (closing ? ' closing' : '')} onClick=${close}>
    <div class=${'sheet ' + cls} role="dialog" aria-modal="true" aria-label=${title} onClick=${(e) => e.stopPropagation()}>
      <div class="sheet-handle" />
      ${title && html`<div class="sheet-head"><h3>${title}</h3><button class="icon-btn" aria-label="Close" onClick=${close}><${Icon} name="x" /></button></div>`}
      <div class="sheet-body">${typeof children === 'function' ? children(close) : children}</div>
    </div>
  </div>`;
}

// Promise-based confirm / prompt dialog
export function confirmDialog(opts) {
  return new Promise((resolve) => setState({ dialog: { ...opts, resolve } }));
}
export function Dialog() {
  const d = state.dialog;
  const [val, setVal] = useState('');
  const inputRef = useRef();
  useEffect(() => { if (d) { setVal(d.value || ''); setTimeout(() => inputRef.current?.focus(), 60); } }, [d]);
  if (!d) return null;
  const done = (v) => { setState({ dialog: null }); d.resolve(v); };
  return html`<div class="dialog-backdrop" onClick=${() => done(false)}>
    <form class="dialog" onClick=${(e) => e.stopPropagation()} onSubmit=${(e) => { e.preventDefault(); done(d.input ? val.trim() || false : true); }}>
      <h3>${d.title}</h3>
      ${d.message && html`<p>${d.message}</p>`}
      ${d.input && html`<input ref=${inputRef} class="input" value=${val} placeholder=${d.placeholder || ''} onInput=${(e) => setVal(e.target.value)} />`}
      ${d.choices && html`<div class="dialog-choices">${d.choices.map((c) => html`<button type="button" class="btn ghost" onClick=${() => done(c.value)}>${c.label}</button>`)}</div>`}
      <div class="dialog-actions">
        <button type="button" class="btn ghost" onClick=${() => done(false)}>${d.cancel || 'Cancel'}</button>
        ${!d.choices && html`<button type="submit" class=${'btn ' + (d.danger ? 'danger' : 'primary')}>${d.confirm || 'OK'}</button>`}
      </div>
    </form>
  </div>`;
}

export function Toast() {
  const t = state.toast;
  if (!t) return null;
  return html`<div class="toast" key=${t.key} role="status">
    <span>${t.message}</span>
    ${t.action && html`<button onClick=${() => { setState({ toast: null }); t.action.run(); }}>${t.action.label}</button>`}
  </div>`;
}

export function Empty({ icon = 'bowl', title, children }) {
  return html`<div class="empty"><div class="empty-icon"><${Icon} name=${icon} size=${40} stroke=${1.4} /></div><h3>${title}</h3><div>${children}</div></div>`;
}

export function Spinner({ label }) {
  return html`<div class="spinner-wrap"><div class="spinner" />${label && html`<span>${label}</span>`}</div>`;
}

export function Progress({ value, label }) {
  return html`<div class="progress"><div class="progress-bar"><i style=${`width:${Math.round((value || 0) * 100)}%`} /></div>${label && html`<span>${label}</span>`}</div>`;
}

// Wide screens (a computer) get a sidebar and the "Add recipes" workspace.
const wideMQ = typeof matchMedia === 'function' ? matchMedia('(min-width: 1000px)') : null;
export function isWide() { return !!wideMQ?.matches; }
export function useWide() {
  const [w, setW] = useState(isWide());
  useEffect(() => {
    const f = () => setW(isWide());
    wideMQ?.addEventListener?.('change', f);
    return () => wideMQ?.removeEventListener?.('change', f);
  }, []);
  return w;
}
