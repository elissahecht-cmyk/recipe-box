import { html, useState, useEffect, useRef, useMemo } from '../../vendor/preact-htm.js';
import { Icon, CAT_ICONS } from '../icons.js';
import { state, setState, useStore, saveSettings, getCategory, removeSamples, toast, getCuisine, sectionOf, usesNewSections, mostCooked, hideFromMostCooked, MOST_COOKED_MIN, inThisWeek, opensOf, weeksPlanned, cookedScore } from '../store.js';
import { SyncChip } from './syncView.js';
import { RecipeRow, RecipeTile, TopBar, Empty, catOf, Sheet } from '../ui.js';
import { SubcategoryManager } from './subcats.js';
import { CuisineStrip, CuisineFilter } from './cuisines.js';
import { SectionsBanner, UnsortedPanel } from './sections.js';
import { sortRecipes, searchRecipes, matchedIngredients } from '../lib/format.js';
import { go } from '../router.js';
import { openAdd, startSelecting } from '../actions.js';

function greeting() {
  const h = new Date().getHours();
  if (h < 11) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

export function Home() {
  const s = state;
  const counts = useMemo(() => {
    const m = {};
    for (const r of s.recipes) { const c = sectionOf(r); m[c] = (m[c] || 0) + 1; }
    return m;
  }, [s.recipes, s.categories]);
  const recent = useMemo(() => [...s.recipes].sort((a, b) => (b.date_added || '').localeCompare(a.date_added || '')).slice(0, 10), [s.recipes]);
  const favs = useMemo(() => sortRecipes(s.recipes.filter((r) => r.is_favorite)).slice(0, 10), [s.recipes]);
  const hasSamples = s.recipes.some((r) => r.id.startsWith('sample-'));
  const own = s.recipes.filter((r) => !r.id.startsWith('sample-')).length;
  const lastBackup = s.settings.lastBackup ? Date.parse(s.settings.lastBackup) : 0;
  const needsBackup = own >= 5 && Date.now() - lastBackup > 30 * 86400000;

  return html`<main class="view">
    <div class="hello">
      <div>
        <p>${greeting()} —</p>
        <h1>What's cooking?</h1>
      </div>
      <${SyncChip} />
    </div>
    <button class="search-pill" onClick=${() => go('/search')}><${Icon} name="search" size=${20} /> Search ${s.recipes.length} recipes, ingredients, tags…</button>
    <button class="snap-btn" onClick=${() => go('/add/camera')}>
      <span class="snap-ic"><${Icon} name="camera" size=${30} stroke=${2} /></span>
      <span><b>Snap a recipe</b><small>Cookbook page or recipe card — one tap to the camera</small></span>
    </button>
    <${WeekCard} recipes=${s.recipes} />

    ${hasSamples && !s.settings.dismissedSampleBanner && html`<div class="banner">
      <${Icon} name="sparkle" size=${20} />
      <div><b>A few sample recipes are here so you can look around.</b> Remove them any time from More, or right now:
        <div style="margin-top:8px"><button class="btn small ghost" onClick=${async () => { const n = await removeSamples(); toast(`Removed ${n} sample recipes`); }}>Remove samples</button></div>
      </div>
      <button class="icon-btn x" aria-label="Dismiss" onClick=${() => saveSettings({ dismissedSampleBanner: true })}><${Icon} name="x" size=${18} /></button>
    </div>`}
    ${needsBackup && html`<button class="banner warn" style="width:100%;text-align:left" onClick=${() => go('/more/backup')}>
      <${Icon} name="download" size=${20} />
      <div><b>Time for a backup?</b> ${s.sync?.account ? 'Your recipes sync between your devices, but a backup file is your own copy.' : 'Your recipes only live on this phone.'} Save a backup file to iCloud Drive or email it to yourself.</div>
    </button>`}

    <${SectionsBanner} />
    <div class="section-head"><h2>${usesNewSections() ? 'Sections' : 'Categories'}</h2><a href="#/more/categories">Edit</a></div>
    <div class="cat-grid">
      ${s.categories.map((c) => html`<a class="cat-tile" href=${'#/c/' + c.id} style=${`--c:${c.color}`}>
        <${Icon} name=${c.icon} size=${84} stroke=${1.3} class="ghost-icon" />
        <span class="cat-icon"><${Icon} name=${c.icon} size=${26} stroke=${1.8} /></span>
        <span class="cat-count">${counts[c.id] || 0}</span>
        <span class="cat-name">${c.name}</span>
      </a>`)}
    </div>
    <${CuisineStrip} />

    ${favs.length > 0 && html`
      <div class="section-head"><h2>Favorites</h2><a href="#/favorites">See all</a></div>
      <div class="carousel">${favs.map((r) => html`<${RecipeTile} recipe=${r} key=${r.id} />`)}</div>`}

    ${recent.length > 0 && html`
      <div class="section-head"><h2>Recently added</h2></div>
      <div class="carousel">${recent.map((r) => html`<${RecipeTile} recipe=${r} key=${r.id} />`)}</div>`}

    ${!s.recipes.length && html`<${Empty} icon="book" title="Your recipe box is empty">
      <p>Add your first recipe from a website, a photo of a cookbook page, or type one in.</p>
      <button class="btn primary" onClick=${openAdd}><${Icon} name="plus" /> Add a recipe</button>
    </${Empty}>`}
  </main>`;
}

export function SortSelect({ value, onChange }) {
  return html`<label><span class="sr">Sort</span><select value=${value} onChange=${(e) => onChange(e.target.value)}>
    <option value="az">A–Z</option><option value="new">Newest</option><option value="quick">Quickest</option>
  </select></label>`;
}

// Favorites first, with a little divider between hearts and everything else.
export function SortedList({ list, showCat }) {
  const favs = list.filter((r) => r.is_favorite);
  const rest = list.filter((r) => !r.is_favorite);
  return html`
    ${favs.length > 0 && rest.length > 0 && html`<div class="fav-divider hearts"><${Icon} name="heart" size=${13} fill="currentColor" stroke=${0} /> Favorites</div>`}
    <ul class="list">${favs.map((r) => html`<${RecipeRow} key=${r.id} recipe=${r} showCat=${showCat} />`)}</ul>
    ${favs.length > 0 && rest.length > 0 && html`<div class="fav-divider">Everything else</div>`}
    <ul class="list">${rest.map((r) => html`<${RecipeRow} key=${r.id} recipe=${r} showCat=${showCat} />`)}</ul>`;
}

function SelectButton() {
  return state.selecting ? null : html`<button class="text-btn" onClick=${startSelecting}>Select</button>`;
}

export function CategoryView({ id, sub, cu }) {
  const s = useStore();
  const cat = getCategory(id);
  const [sort, setSort] = useState('az');
  const [manage, setManage] = useState(false);
  if (!cat) return html`<main class="view"><${TopBar} title="Not found" /><${Empty} title="That category is gone">It may have been deleted.</${Empty}></main>`;
  const inCat = s.recipes.filter((r) => sectionOf(r) === id);
  const inSub = sub ? inCat.filter((r) => r.subcategory === sub) : inCat;
  const cuObj = cu ? getCuisine(cu) : null;
  const list = sortRecipes(cuObj ? inSub.filter((r) => r.cuisine === cu) : inSub, sort);
  const here = (q) => `/c/${id}${q.sub ? '/' + q.sub : ''}${q.cu ? '?cu=' + q.cu : ''}`;
  const subCount = (sid) => inCat.filter((r) => r.subcategory === sid).length;
  const subObj = cat.subcategories.find((x) => x.id === sub);
  return html`<main class="view" style=${`--c:${cat.color}`}>
    <${TopBar} back="/" right=${html`<${SelectButton} />`} />
    <div class="cat-hero">
      <${Icon} name=${cat.icon} size=${150} stroke=${1.1} class="ghost-icon" />
      <h1><span class="cat-icon"><${Icon} name=${cat.icon} size=${26} /></span>${cat.name}</h1>
      <p>${inCat.length} recipe${inCat.length === 1 ? '' : 's'}${inCat.filter((r) => r.is_favorite).length ? ` · ${inCat.filter((r) => r.is_favorite).length} favorite${inCat.filter((r) => r.is_favorite).length === 1 ? '' : 's'}` : ''}</p>
    </div>
    <div class="chips">
      ${cat.subcategories.length > 0 && html`<button class=${'chip' + (!sub ? ' on' : '')} onClick=${() => go(here({ cu }), { replace: true })}>All <span class="n">${inCat.length}</span></button>`}
      ${cat.subcategories.map((x) => html`<button class=${'chip' + (sub === x.id ? ' on' : '')} onClick=${() => go(here({ sub: x.id, cu }), { replace: true })}>${x.name} <span class="n">${subCount(x.id)}</span></button>`)}
      <button class="chip chip-edit" onClick=${() => setManage(true)} aria-label="Edit subcategories"><${Icon} name="pencil" size=${14} /> ${cat.subcategories.length ? 'Edit' : 'Add subcategories'}</button>
    </div>
    <${Sheet} open=${manage} onClose=${() => setManage(false)} title=${`${cat.name} subcategories`}>${() => manage && html`<${SubcategoryManager} catId=${id} />`}</${Sheet}>
    ${id === 'unsorted' && usesNewSections() ? html`<${UnsortedPanel} list=${list} />` : html`
    <${CuisineFilter} recipes=${inSub} value=${cuObj ? cu : null} onChange=${(v) => go(here({ sub, cu: v }), { replace: true })} />
    <div class="toolbar"><span>${cuObj ? cuObj.name + ' ' : ''}${subObj ? subObj.name : cuObj ? cat.name.toLowerCase() : 'All'} · ${list.length}</span><${SortSelect} value=${sort} onChange=${setSort} /></div>
    ${list.length ? html`<${SortedList} list=${list} />` : cuObj ? html`<${Empty} icon="globe" title=${`No ${cuObj.name} ${(subObj || cat).name.toLowerCase()} yet`}>
      <button class="btn ghost" onClick=${() => go(here({ sub }), { replace: true })}>Show every cuisine</button></${Empty}>` : html`<${Empty} icon=${cat.icon} title="Nothing here yet">
      <p>Recipes you file under ${subObj ? subObj.name : cat.name} will show up here.</p>
      <button class="btn primary" onClick=${() => openAdd({ category: id, subcategory: sub || null })}><${Icon} name="plus" /> Add one</button>
    </${Empty}>`}`}
  </main>`;
}

export function FavoritesView() {
  const s = useStore();
  const [sort, setSort] = useState('az');
  const favs = sortRecipes(s.recipes.filter((r) => r.is_favorite), sort);
  const auto = mostCooked(s.recipes);
  const hidden = s.recipes.filter((r) => r.most_cooked_hidden && !r.is_favorite && cookedScore(r.id) >= MOST_COOKED_MIN);
  // group by category so the list is easy to scan
  const groups = s.categories.map((c) => ({ c, items: favs.filter((r) => r.category === c.id) })).filter((g) => g.items.length);
  const hide = async (r) => { await hideFromMostCooked(r.id, true); toast(`Took “${r.title}” off Most cooked`, { action: { label: 'Undo', run: () => hideFromMostCooked(r.id, false) } }); };
  return html`<main class="view">
    <${TopBar} back=${false} right=${favs.length || auto.length ? html`<${SelectButton} />` : null} />
    <div class="hello" style="padding-top:4px"><div><h1>Favorites</h1></div></div>

    <section class="fav-section">
      <div class="fav-head"><span class="fav-kind manual"><${Icon} name="heart" size=${15} fill="currentColor" stroke=${0} /> Your favorites</span><small>${favs.length ? `${favs.length} you've hearted` : 'Ones you heart'}</small></div>
      ${favs.length ? html`
        <div class="toolbar"><span /><${SortSelect} value=${sort} onChange=${setSort} /></div>
        ${groups.map((g) => html`<div class="fav-divider" style=${`color:${g.c.color}`}><${Icon} name=${g.c.icon} size=${15} /> ${g.c.name}</div>
          <ul class="list">${g.items.map((r) => html`<${RecipeRow} key=${r.id} recipe=${r} />`)}</ul>`)}`
        : html`<p class="hint fav-empty">Tap the heart on any recipe and it'll live here — and float to the top of its category.</p>`}
    </section>

    <section class="fav-section">
      <div class="fav-head"><span class="fav-kind auto"><${Icon} name="flame" size=${15} /> Most cooked</span><small>Picked automatically</small></div>
      <p class="hint" style="margin:0 2px 10px">The recipes you open most (on all your devices) and plan most often — each week in This Week’s Recipes counts like two opens. Tap <${Icon} name="heart" size=${13} style="display:inline;vertical-align:-2px" /> to make one a real favorite, or <${Icon} name="x" size=${13} style="display:inline;vertical-align:-2px" /> if it's here by accident.</p>
      ${auto.length ? html`<ul class="list">${auto.map((r, i) => html`<${RecipeRow} key=${r.id} recipe=${r} showCat
          extra=${html`<span class="cooked-count">${i < 3 ? html`<b>#${i + 1}</b> · ` : ''}${cookedLine(r)}</span>`}
          after=${html`<button class="icon-btn row-x" aria-label=${'Remove ' + r.title + ' from Most cooked'} onClick=${() => hide(r)}><${Icon} name="x" size=${18} /></button>`} />`)}</ul>`
        : html`<p class="hint fav-empty">Nothing yet. Recipes you open a couple of times will show up here on their own.</p>`}
      ${hidden.length > 0 && html`<details class="fav-hidden"><summary>${hidden.length} taken off this list</summary>
        ${hidden.map((r) => html`<div class="fh-row"><span>${r.title}</span><button class="text-btn" onClick=${() => hideFromMostCooked(r.id, false)}>Put back</button></div>`)}</details>`}
    </section>
  </main>`;
}

function ago(iso) {
  const d = (Date.now() - Date.parse(iso)) / 86400000;
  if (d < 1) return 'today'; if (d < 2) return 'yesterday'; if (d < 14) return `${Math.floor(d)} days ago`;
  if (d < 60) return `${Math.floor(d / 7)} weeks ago`; return `${Math.floor(d / 30)} months ago`;
}

export function SearchView() {
  const s = state;
  const [q, setQ] = useState(sessionStorage.getItem('q') || '');
  const ref = useRef();
  useEffect(() => { setTimeout(() => ref.current?.focus(), 250); }, []);
  useEffect(() => { sessionStorage.setItem('q', q); }, [q]);
  const results = useMemo(() => searchRecipes(s.recipes, q, s.cuisines, s.categories), [q, s.recipes, s.cuisines, s.categories]);
  const allTags = useMemo(() => {
    const m = new Map();
    s.recipes.forEach((r) => (r.tags || []).forEach((t) => t !== 'sample' && m.set(t, (m.get(t) || 0) + 1)));
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 18);
  }, [s.recipes]);
  return html`<main class="view">
    <${TopBar} back=${false} title="Search" right=${results.length ? html`<${SelectButton} />` : null} />
    <div class="search-pill" style="margin-top:4px;color:var(--ink)">
      <${Icon} name="search" size=${20} />
      <input ref=${ref} type="search" enterkeyhint="search" value=${q} onInput=${(e) => setQ(e.target.value)} placeholder="Title, ingredient, tag or cuisine" style="flex:1;border:0;outline:0;background:none;font-size:16px" />
      ${q && html`<button aria-label="Clear" onClick=${() => { setQ(''); ref.current?.focus(); }}><${Icon} name="x" size=${18} /></button>`}
    </div>
    ${!q && html`
      <div class="menu-label">Browse by tag</div>
      <div class="tags">${allTags.map(([t, n]) => html`<button class="tag" onClick=${() => setQ(t)}><${Icon} name="tag" size=${13} /> ${t} <span style="opacity:.5">${n}</span></button>`)}</div>
      <div class="menu-label">Try</div>
      <div class="tags">${['garlic', 'lemon', 'chocolate', 'beans', 'quick'].map((t) => html`<button class="tag" onClick=${() => setQ(t)}>${t}</button>`)}</div>`}
    ${q && html`<div class="toolbar"><span>${results.length} result${results.length === 1 ? '' : 's'}</span></div>
      ${results.length ? html`<ul class="list">${results.map((r) => {
        const m = matchedIngredients(r, q);
        return html`<${RecipeRow} key=${r.id} recipe=${r} showCat extra=${m.length ? html`<span class="match">has <b>${m.join(', ')}</b></span>` : null} />`;
      })}</ul>` : html`<${Empty} icon="search" title="No matches">Try a single ingredient, like “lemon”.</${Empty}>`}`}
  </main>`;
}

function cookedLine(r) {
  const o = opensOf(r.id), w = weeksPlanned(r.id);
  const bits = [];
  if (o.n) bits.push(`opened ${o.n} time${o.n === 1 ? '' : 's'}`);
  if (w) bits.push(`planned ${w} week${w === 1 ? '' : 's'}`);
  if (o.last) bits.push(`last ${ago(o.last)}`);
  return bits.join(' · ');
}

// Home: This Week's Recipes at a glance
export function WeekCard({ recipes }) {
  const list = recipes.filter(inThisWeek);
  return html`<a class=${'week-card' + (list.length ? ' has' : '')} href="#/week" onClick=${(e) => { e.preventDefault(); go('/week'); }}>
    <span class="week-ic"><${Icon} name="calendar" size=${26} stroke=${2} /></span>
    <span class="week-text">
      <b>This Week’s Recipes</b>
      <small>${list.length ? list.slice(0, 3).map((r) => r.title).join(' · ') + (list.length > 3 ? ` · +${list.length - 3} more` : '') : 'Nothing picked yet — tap “For this week” on any recipe'}</small>
    </span>
    <span class="week-count">${list.length}</span>
  </a>`;
}
