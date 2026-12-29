import { html, useState, useEffect, useRef } from '../../vendor/preact-htm.js';
import { Icon } from '../icons.js';
import { state, setState, getRecipe, deleteRecipe, saveRecipe, toast, imageURL, uid, recordOpen, getCuisine } from '../store.js';
import { TopBar, Thumb, HeartButton, Sheet, Empty, confirmDialog, catOf, subName, Img, goBack } from '../ui.js';
import { prettyAmount, scaleAmount, formatMinutes, servingsNumber, domainOf } from '../lib/format.js';
import { go } from '../router.js';
import { openExport, openViewer } from '../actions.js';
import { PrintButton } from './printButton.js';
import { UnsortedNotice } from './sections.js';
import { WeekButton } from '../ui.js';

const SCALES = [0.25, 0.5, 1, 1.5, 2, 3, 4];
function isStepHeading(s) { return /:$/.test(s.trim()) && s.length < 60; }

export function RecipeView({ id }) {
  const r = getRecipe(id);
  const [menu, setMenu] = useState(false);
  const [factor, setFactor] = useState(1);
  useEffect(() => { recordOpen(id); }, [id]);
  if (!r) return html`<main class="view"><${TopBar} /><${Empty} title="Recipe not found">It may have been deleted.</${Empty}></main>`;
  const cat = catOf(r);
  const sub = subName(r);
  const base = servingsNumber(r.servings);
  const photos = r.original_photos || [];
  const scaledServings = base ? String(r.servings).replace(/\d+/, (n) => String(Math.round(+n * factor * 10) / 10)) : null;

  const del = async () => {
    setMenu(false);
    if (await confirmDialog({ title: 'Delete this recipe?', message: `“${r.title}” and its photos will be removed from this device.`, confirm: 'Delete', danger: true })) {
      await deleteRecipe(r.id);
      goBack('/');
      toast('Recipe deleted');
    }
  };
  const duplicate = async () => {
    setMenu(false);
    const copy = await saveRecipe({ ...r, id: uid('r'), title: r.title + ' (copy)', date_added: null, is_favorite: false, open_count: 0, last_opened: null, most_cooked_hidden: false, week_of: null, _mtime: 0 });
    go(`/edit/${copy.id}`, { replace: false });
  };
  const select = () => {
    setMenu(false);
    const sel = new Set(state.selection); sel.add(r.id);
    setState({ selection: sel, selecting: true });
    toast('Added to your selection', { action: { label: 'View', run: () => go('/selection') } });
  };

  return html`<main class="view flush">
    <div class="hero" style=${`--c:${cat.color}`}>
      <${Thumb} recipe=${r} big />
      <${TopBar} transparent back="/" right=${html`
        <${PrintButton} recipes=${[r]} label="" class="icon-btn on-photo" size=${20} prepareDelay=${0} />
        <button class="icon-btn on-photo" aria-label="More" onClick=${() => setMenu(true)}><${Icon} name="more" size=${22} stroke=${3} /></button>`} />
      ${photos.length > 0 && html`<button class="btn small ghost photo-count" onClick=${() => openViewer(photos, 0)}><${Icon} name="image" size=${16} /> Original${photos.length > 1 ? ` (${photos.length})` : ''}</button>`}
    </div>
    <div class="detail">
      <div class="crumbs" style=${`color:${cat.color}`}>
        <a href=${'#/c/' + cat.id}><${Icon} name=${cat.icon} size=${15} /></a>
        <a href=${'#/c/' + cat.id}>${cat.name}</a>${sub && html`<span>·</span><a href=${`#/c/${cat.id}/${r.subcategory}`}>${sub}</a>`}${getCuisine(r.cuisine) && html`<span>·</span><a class="crumb-cuisine" href=${'#/cu/' + r.cuisine}><${Icon} name="globe" size=${14} /> ${getCuisine(r.cuisine).name}</a>`}
      </div>
      <${UnsortedNotice} recipe=${r} />
      <h1>${r.title}</h1>
      ${r.author && html`<p class="byline">By ${r.author}</p>`}
      ${r.tags?.length > 0 && html`<div class="tags" style="margin-top:12px">${r.tags.map((t) => html`<button class="tag" onClick=${() => { sessionStorage.setItem('q', t); go('/search'); }}>${t}</button>`)}</div>`}
      <div class="facts">
        ${r.servings && html`<div class="fact"><small>Serves</small><b>${r.servings}</b></div>`}
        ${r.prep_time ? html`<div class="fact"><small>Prep</small><b>${formatMinutes(r.prep_time)}</b></div>` : null}
        ${r.cook_time ? html`<div class="fact"><small>Cook</small><b>${formatMinutes(r.cook_time)}</b></div>` : null}
      </div>
      <div class="cook-cta">
        <button class="btn primary" onClick=${() => go(`/r/${r.id}/cook${factor !== 1 ? '?x=' + factor : ''}`)}><${Icon} name="flame" /> Start cooking</button>
        <${PrintButton} recipes=${[r]} class="btn ghost print-btn" prepareDelay=${0} />
        <${HeartButton} recipe=${r} size=${26} class="btn ghost" />
      </div>
      <${WeekButton} recipe=${r} big />

      <div class="recipe-cols"><section class="col-ing">
      <h2>Ingredients
        ${base ? html`<span class="scaler">
          <button aria-label="Fewer servings" onClick=${() => setFactor((f) => SCALES[Math.max(0, SCALES.indexOf(f) - 1)])}><${Icon} name="minus" size=${18} /></button>
          <span>${factor === 1 ? 'Serves ' + base : '×' + factor + ' · ' + scaledServings}</span>
          <button aria-label="More servings" onClick=${() => setFactor((f) => SCALES[Math.min(SCALES.length - 1, SCALES.indexOf(f) + 1)])}><${Icon} name="plus" size=${18} /></button>
        </span>` : null}
      </h2>
      <ul class="ing-list">
        ${(r.ingredients || []).map((i) => i.heading
          ? html`<li class="head">${i.item.replace(/:$/, '')}</li>`
          : html`<li><span class="amt">${prettyAmount(scaleAmount(i.amount, factor))} ${i.unit}</span><span>${i.item}</span></li>`)}
      </ul>

      </section><section class="col-steps">
      <h2>Method</h2>
      <ol class="steps">${(r.steps || []).map((s) => html`<li class=${isStepHeading(s) ? 'head' : ''}>${s}</li>`)}</ol>
      </section></div>

      ${r.notes && html`<h2>Notes</h2><div class="notes">${r.notes}</div>`}

      ${r.printed && html`<${AsPrinted} p=${r.printed} />`}

      ${photos.length > 0 && html`<h2>Original</h2>
        <div class="originals">${photos.map((p, i) => html`<button onClick=${() => openViewer(photos, i)} aria-label=${'View original photo ' + (i + 1)}><${Img} src=${p} /><span class="zoom"><${Icon} name="expand" size=${15} /></span></button>`)}</div>`}

      ${r.source_url && html`<a class="source-link" href=${r.source_url} target="_blank" rel="noopener noreferrer"><${Icon} name="link" size=${16} /> ${domainOf(r.source_url) || r.source_url}</a>`}
      <p class="detail-foot">Added ${new Date(r.date_added).toLocaleDateString(undefined, { month: 'long', day: 'numeric', year: 'numeric' })}${r.source === 'photo' ? ' from a photo' : r.source === 'url' ? ' from the web' : ''}</p>
    </div>

    <${Sheet} open=${menu} onClose=${() => setMenu(false)} title=${r.title}>
      <ul class="menu">
        <li><button class="menu-item" onClick=${() => { setMenu(false); go(`/edit/${r.id}`); }}><span class="ic"><${Icon} name="pencil" size=${18} /></span><span class="grow">Edit recipe</span></button></li>
        <li><button class="menu-item" onClick=${() => { setMenu(false); openExport({ ids: [r.id], single: true }); }}><span class="ic"><${Icon} name="printer" size=${18} /></span><span class="grow">PDF options<small>Paper size, photo, file name</small></span></button></li>
        <li><button class="menu-item" onClick=${select}><span class="ic"><${Icon} name="selectAll" size=${18} /></span><span class="grow">Add to a cookbook selection<small>Collect recipes from anywhere, then export them together</small></span></button></li>
        <li><button class="menu-item" onClick=${duplicate}><span class="ic"><${Icon} name="layers" size=${18} /></span><span class="grow">Duplicate</span></button></li>
        ${photos.length > 0 && html`<li><button class="menu-item" onClick=${() => { setMenu(false); openViewer(photos, 0); }}><span class="ic"><${Icon} name="image" size=${18} /></span><span class="grow">View original photo${photos.length > 1 ? 's' : ''}</span></button></li>`}
        <li><button class="menu-item danger" onClick=${del}><span class="ic" style="--c:#C73E3E"><${Icon} name="trash" size=${18} /></span><span class="grow">Delete</span></button></li>
      </ul>
    </${Sheet}>
  </main>`;
}

// ---------------- Cook mode ----------------
function useWakeLock() {
  const [status, setStatus] = useState('pending');
  useEffect(() => {
    let lock = null, alive = true;
    const req = async () => {
      if (!('wakeLock' in navigator)) { setStatus('unsupported'); return; }
      try {
        lock = await navigator.wakeLock.request('screen');
        if (!alive) { lock.release(); return; }
        setStatus('on');
        lock.addEventListener('release', () => alive && setStatus('off'));
      } catch { setStatus('off'); }
    };
    req();
    const vis = () => { if (document.visibilityState === 'visible' && alive) req(); };
    document.addEventListener('visibilitychange', vis);
    return () => { alive = false; document.removeEventListener('visibilitychange', vis); lock?.release().catch(() => {}); };
  }, []);
  return status;
}

export function CookMode({ id, factor = 1 }) {
  const r = getRecipe(id);
  const key = 'cook:' + id;
  const [done, setDone] = useState(() => { try { return JSON.parse(sessionStorage.getItem(key)) || {}; } catch { return {}; } });
  const wake = useWakeLock();
  const refs = useRef({});
  useEffect(() => { sessionStorage.setItem(key, JSON.stringify(done)); }, [done]);
  if (!r) return html`<main class="view"><${TopBar} /><${Empty} title="Recipe not found" /></main>`;

  const steps = (r.steps || []).map((s, i) => ({ s, i, head: isStepHeading(s) }));
  const realSteps = steps.filter((x) => !x.head);
  const ings = (r.ingredients || []).map((g, i) => ({ g, i }));
  const total = realSteps.length + ings.filter((x) => !x.g.heading).length;
  const count = Object.values(done).filter(Boolean).length;
  const currentStep = realSteps.find((x) => !done['s' + x.i]);
  const allStepsDone = realSteps.length > 0 && !currentStep;

  const toggle = (k, nextKey) => {
    const now = !done[k];
    setDone({ ...done, [k]: now });
    navigator.vibrate?.(now ? 15 : 5);
    if (now && nextKey) setTimeout(() => refs.current[nextKey]?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 250);
  };

  let n = 0;
  return html`<div class="cook">
    <${TopBar} back=${`/r/${id}`} title=${r.title} right=${html`<button class="text-btn" onClick=${() => setDone({})}>Reset</button>`} />
    <h1>${r.title}</h1>
    <span class=${'awake' + (wake === 'on' ? '' : ' off')}>
      <${Icon} name=${wake === 'on' ? 'sun' : 'moon'} size=${15} />
      ${wake === 'on' ? 'Screen will stay on' : wake === 'unsupported' ? 'This browser can’t keep the screen on — try Settings › Display › Auto-Lock' : wake === 'pending' ? 'Keeping screen on…' : 'Screen may dim'}
    </span>
    <div class="cook-progress"><i style=${`width:${total ? (count / total) * 100 : 0}%`} /></div>

    <h2>Ingredients${factor !== 1 ? html` <small style="font-size:15px;color:var(--ink-3)">×${factor}</small>` : ''}</h2>
    ${ings.map(({ g, i }) => g.heading
      ? html`<div class="cook-item head">${g.item.replace(/:$/, '')}</div>`
      : html`<button class=${'cook-item' + (done['i' + i] ? ' done' : '')} onClick=${() => toggle('i' + i)}>
          <span class="tick"><${Icon} name="check" size=${20} stroke=${3} /></span>
          <span class="txt"><span class="amt">${prettyAmount(scaleAmount(g.amount, factor))} ${g.unit}</span> ${g.item}</span>
        </button>`)}

    <h2>Method</h2>
    ${steps.map(({ s, i, head }, idx) => {
      if (head) return html`<div class="cook-item head">${s.replace(/:$/, '')}</div>`;
      n++;
      const next = steps.slice(idx + 1).find((x) => !x.head);
      return html`<button ref=${(el) => (refs.current['s' + i] = el)} class=${'cook-item' + (done['s' + i] ? ' done' : '') + (currentStep?.i === i ? ' current' : '')} onClick=${() => toggle('s' + i, next ? 's' + next.i : 'end')}>
        <span class="tick"><${Icon} name="check" size=${20} stroke=${3} /></span>
        <span class="txt"><span class="num">${n}.</span> ${s}</span>
      </button>`;
    })}
    <div ref=${(el) => (refs.current.end = el)}>
      ${allStepsDone && html`<div class="cook-done"><div class="big">🎉</div><h3>Dinner's served!</h3><p style="color:var(--ink-2)">Enjoy every bite.</p>
        ${!r.is_favorite && html`<${HeartButton} recipe=${r} size=${30} class="btn ghost" />`}</div>`}
    </div>
    ${r.notes && html`<h2>Notes</h2><div class="notes" style="font-size:18px">${r.notes}</div>`}
  </div>`;
}

// ---------------- Full-screen photo viewer with pinch-zoom ----------------
export function PhotoViewer() {
  const v = state.viewer;
  const [idx, setIdx] = useState(0);
  const [url, setUrl] = useState(null);
  const imgRef = useRef(), boxRef = useRef();
  const t = useRef({ x: 0, y: 0, s: 1, min: 1 });
  const pointers = useRef(new Map());
  const gesture = useRef(null);

  useEffect(() => { if (v) setIdx(v.index || 0); }, [v]);
  useEffect(() => { if (v) imageURL(v.images[idx]).then(setUrl); }, [v, idx]);
  useEffect(() => {
    if (!v) return;
    const onKey = (e) => { if (e.key === 'Escape') close(); };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [v]);
  if (!v) return null;
  const close = () => setState({ viewer: null });

  const apply = () => { if (imgRef.current) imgRef.current.style.transform = `translate(${t.current.x}px,${t.current.y}px) scale(${t.current.s})`; };
  const fit = () => {
    const img = imgRef.current, box = boxRef.current;
    if (!img || !box) return;
    const W = box.clientWidth, H = box.clientHeight, w = img.naturalWidth, h = img.naturalHeight;
    const s = Math.min(W / w, H / h);
    t.current = { s, min: s, x: (W - w * s) / 2, y: (H - h * s) / 2 };
    apply();
  };
  const zoomAt = (cx, cy, ns) => {
    const T = t.current;
    ns = Math.max(T.min, Math.min(T.min * 8, ns));
    T.x = cx - ((cx - T.x) * ns) / T.s; T.y = cy - ((cy - T.y) * ns) / T.s; T.s = ns;
    apply();
  };
  let lastTap = 0;
  const down = (e) => {
    boxRef.current.setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const now = Date.now();
    if (pointers.current.size === 1 && now - (boxRef.current._lastTap || 0) < 280) {
      const T = t.current;
      if (T.s > T.min * 1.05) fit(); else zoomAt(e.clientX, e.clientY, T.min * 2.6);
    }
    boxRef.current._lastTap = now;
    startGesture();
  };
  const startGesture = () => {
    const pts = [...pointers.current.values()];
    const T = t.current;
    if (pts.length === 1) gesture.current = { type: 'pan', sx: pts[0].x, sy: pts[0].y, x: T.x, y: T.y };
    else if (pts.length >= 2) {
      const [a, b] = pts;
      gesture.current = { type: 'pinch', d: Math.hypot(a.x - b.x, a.y - b.y), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, s: T.s, x: T.x, y: T.y };
    }
  };
  const move = (e) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current, T = t.current;
    const pts = [...pointers.current.values()];
    if (!g) return;
    if (g.type === 'pan' && pts.length === 1) {
      T.x = g.x + pts[0].x - g.sx; T.y = g.y + pts[0].y - g.sy; apply();
    } else if (g.type === 'pinch' && pts.length >= 2) {
      const [a, b] = pts;
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      const ns = Math.max(T.min * 0.8, Math.min(T.min * 8, (g.s * d) / g.d));
      T.s = ns;
      T.x = cx - ((g.cx - g.x) * ns) / g.s; T.y = cy - ((g.cy - g.y) * ns) / g.s;
      apply();
    }
  };
  const up = (e) => {
    pointers.current.delete(e.pointerId);
    const T = t.current, g = gesture.current;
    // swipe to change photo when not zoomed
    if (g?.type === 'pan' && T.s <= T.min * 1.02 && v.images.length > 1) {
      const dx = e.clientX - g.sx;
      if (Math.abs(dx) > 70) { setIdx((i) => (i + (dx < 0 ? 1 : -1) + v.images.length) % v.images.length); gesture.current = null; return; }
    }
    if (T.s < T.min) fit();
    startGesture();
  };
  const wheel = (e) => { e.preventDefault(); zoomAt(e.clientX, e.clientY, t.current.s * (e.deltaY < 0 ? 1.15 : 0.87)); };

  return html`<div class="viewer" ref=${boxRef} onPointerDown=${down} onPointerMove=${move} onPointerUp=${up} onPointerCancel=${up} onWheel=${wheel}>
    <div class="vbar" onPointerDown=${(e) => e.stopPropagation()}>
      <button class="icon-btn" aria-label="Close" onClick=${close}><${Icon} name="x" /></button>
      <span style="font-weight:700">${v.images.length > 1 ? `${idx + 1} / ${v.images.length}` : 'Original'}</span>
      <span class="spacer" />
    </div>
    ${url && html`<img ref=${imgRef} src=${url} alt="Original recipe photo" onLoad=${fit} draggable="false" />`}
    <div class="vhint">Pinch or double-tap to zoom${v.images.length > 1 ? ' · swipe for next' : ''}</div>
  </div>`;
}

// The recipe word for word as it was read from the page, before anything was split or tidied.
function AsPrinted({ p }) {
  return html`<details class="as-printed">
    <summary><${Icon} name="file" size=${16} /> As printed</summary>
    ${p.title && html`<h3>${p.title}</h3>`}
    ${[p.author, p.yield, ...(p.times || [])].filter(Boolean).length > 0 && html`<p class="ap-meta">${[p.author, p.yield, ...(p.times || [])].filter(Boolean).join(' · ')}</p>`}
    ${(p.ingredient_groups || []).map((g) => html`${g.heading && html`<h4>${g.heading}</h4>`}<ul>${g.lines.map((l) => html`<li>${l}</li>`)}</ul>`)}
    ${(p.steps || []).map((t) => html`<p>${t}</p>`)}
    ${(p.notes || []).map((t) => html`<p class="ap-side">${t}</p>`)}
    ${(p.tips || []).map((t) => html`<p class="ap-side">${t}</p>`)}
    ${(p.variations || []).map((t) => html`<p class="ap-side">${t}</p>`)}
    ${p.footer_url && html`<p class="ap-meta">${p.footer_url}</p>`}
  </details>`;
}
