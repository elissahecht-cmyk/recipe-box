import { html, useState, useEffect, useMemo, useRef } from '../../vendor/preact-htm.js';
import { Icon } from '../icons.js';
import { state, getRecipe, saveRecipe, saveImage, deleteRecipe, toast, discardImages, addSubcategory, useStore, getCuisine } from '../store.js';
import { guessCuisine } from '../lib/cuisine.js';
import { CuisinePicker } from './cuisines.js';
import { TopBar, Img, Empty, confirmDialog, goBack } from '../ui.js';
import { parseIngredient, ingredientToLine, parseDuration, prettyAmount, guessCategory, guessSubcategory } from '../lib/format.js';
import { stepsFromText, stepsToText, joinWrappedLines, cleanIngredientText, cleanOcrLine } from '../lib/textparse.js';
import { fileToJpeg } from '../lib/image.js';
import { go } from '../router.js';
import { drafts, takeDraft, setDraft } from '../drafts.js';
import { openViewer } from '../actions.js';
import { autoRows } from './importPhoto.js';
import { markSaved } from '../lib/queue.js';
import { readByLabel } from '../lib/claude.js';

const blank = () => ({
  title: '', author: '', source: 'manual', source_url: '', hero_image: null, original_photos: [], category: '', subcategory: null,
  tags: [], servings: '', prep_time: null, cook_time: null, ingredients: [], steps: [], notes: '', is_favorite: false,
});

export function EditorRoute({ id, isNew, isReview, defaults }) {
  if (isReview) {
    const d = takeDraft();
    if (!d) return html`<main class="view"><${TopBar} /><${Empty} title="Nothing to review">Start again from the + button.</${Empty}></main>`;
    return html`<${Editor} initial=${d} key=${d._key || 'review'} review />`;
  }
  if (isNew) return html`<${Editor} initial=${{ ...blank(), ...defaults }} key="new" />`;
  const r = getRecipe(id);
  if (!r) return html`<main class="view"><${TopBar} /><${Empty} title="Recipe not found" /></main>`;
  return html`<${Editor} initial=${r} key=${id} />`;
}

const finePointer = () => matchMedia('(hover: hover) and (pointer: fine)').matches;

export function Editor({ initial, review, embedded = false, onDone, onCancel, saveLabel }) {
  const s = useStore();
  const start = useMemo(() => {
    const r = { ...blank(), ...initial };
    if (!r.category) {
      r.category = guessCategory(r, s.categories) || s.categories[0]?.id || '';
      if (!r.subcategory) r.subcategory = guessSubcategory(r, s.categories.find((c) => c.id === r.category));
    }
    // A cuisine guess is only ever a visible suggestion: pre-picked (and labelled) for a new or imported
    // recipe, offered as a one-tap hint when editing an old one. Nothing is guessed when it's unclear.
    if (!r.cuisine) {
      const g = (getCuisine(r.cuisine_suggestion) && r.cuisine_suggestion) || guessCuisine(r, s.cuisines);
      if (g && (review || !initial?.id)) { r.cuisine = g; r._cuisineSuggested = true; }
      else if (g) r._cuisineHint = g;
    }
    return r;
  }, []);
  const [r, setR] = useState(start);
  const [ingText, setIngText] = useState(() => (start.ingredients || []).map(ingredientToLine).join('\n'));
  const [stepText, setStepText] = useState(() => stepsToText(start.steps));
  const [photoOpen, setPhotoOpen] = useState(!!review && (start.original_photos || []).length > 0);
  const [showParsed, setShowParsed] = useState(false);
  const [tagDraft, setTagDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const dirty = useRef(false);
  const set = (patch) => { dirty.current = true; setR((x) => ({ ...x, ...patch })); };

  const cat = s.categories.find((c) => c.id === r.category);
  const parsed = useMemo(() => ingText.split('\n').map((l) => l.trim()).filter(Boolean).map(parseIngredient).filter(Boolean), [ingText]);
  const steps = useMemo(() => stepsFromText(stepText), [stepText]);
  const allTags = useMemo(() => {
    const m = new Map();
    s.recipes.forEach((x) => (x.tags || []).forEach((t) => t !== 'sample' && m.set(t, (m.get(t) || 0) + 1)));
    ['vegetarian', 'vegan', 'quick', 'holiday', 'family favorite', 'make-ahead', 'weeknight'].forEach((t) => m.set(t, (m.get(t) || 0)));
    const site = (initial._suggestedTags || []).filter((t) => !m.has(t));
    return [...site, ...[...m.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t)];
  }, []);
  const suggestions = allTags.filter((t) => !r.tags.includes(t) && (!tagDraft || t.includes(tagDraft.toLowerCase()))).slice(0, 8);
  const photos = r.original_photos || [];
  const queueLeft = review && drafts.queueTotal > 1 ? drafts.queue.length : 0;

  const newSub = async () => {
    const name = await confirmDialog({ title: `New subcategory in ${cat?.name || 'this category'}`, input: true, placeholder: 'e.g. Tofu', confirm: 'Add' });
    if (!name) return;
    const id = await addSubcategory(r.category, name);
    if (id) { set({ subcategory: id }); toast(`Added “${name}” to ${cat.name}`); }
  };
  const addTag = (t) => {
    t = t.trim().toLowerCase().replace(/^#/, '');
    if (t && !r.tags.includes(t)) set({ tags: [...r.tags, t] });
    setTagDraft('');
  };

  const pickHero = async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    const blob = await fileToJpeg(f, 1400, 0.85);
    set({ hero_image: await saveImage(blob) });
  };

  const save = async () => {
    if (!r.title.trim()) { toast('Give it a title first'); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    // never save a recipe with a missing page as if it were finished, unless you say it's complete
    if (r._check?.status === 'incomplete') {
      const what = r._check.flags.filter((f) => f.level === 'incomplete').map((f) => f.message).join('; ');
      const ok = await confirmDialog({ title: 'Part of this recipe may be missing', message: `${what}. Save it only if you've added the missing part yourself.`, confirm: 'It’s complete — save' });
      if (!ok) return;
    }
    setSaving(true);
    try {
      const rec = {
        ...r,
        title: r.title.trim(),
        tags: tagDraft.trim() ? [...new Set([...r.tags, tagDraft.trim().toLowerCase()])] : r.tags,
        ingredients: parsed,
        steps,
        prep_time: parseDuration(r.prep_time),
        cook_time: parseDuration(r.cook_time),
      };
      const queueId = rec._queueId;
      delete rec._check; delete rec._key; delete rec._suggestedTags; delete rec._keywords; delete rec._scan; delete rec._pages; delete rec._sort; delete rec._queueId; delete rec._cuisineSuggested; delete rec._cuisineHint;
      if (rec.cuisine) delete rec.cuisine_suggestion; else rec.cuisine = null;
      const saved = await saveRecipe(rec);
      dirty.current = false;
      if (queueId) await markSaved(queueId, saved);
      if (onDone) { setDraft(null); onDone(saved); return; }
      if (review && drafts.queue.length && drafts.onNext) {
        toast(`Saved “${saved.title}”`);
        drafts.onNext();
        return;
      }
      setDraft(null);
      toast(review ? 'Saved to your recipe box' : 'Saved');
      if (queueId && drafts.queueBack) { go(drafts.queueBack, { replace: true }); return; }
      go(`/r/${saved.id}`, { replace: true });
    } finally { setSaving(false); }
  };

  const cancel = async () => {
    if (onCancel) { onCancel(); return; }
    if (dirty.current || review) {
      const ok = await confirmDialog(r._queueId
        ? { title: 'Leave without saving?', message: 'It stays on the import list as “needs review”.', confirm: 'Leave' }
        : { title: review ? 'Discard this recipe?' : 'Discard changes?', message: review ? 'Nothing has been saved yet.' : 'Your edits will be lost.', confirm: 'Discard', danger: true });
      if (!ok) return;
    }
    if (review && r._queueId) { setDraft(null); goBack(drafts.queueBack || '/add/queue'); return; }
    if (review) await discardImages([r.hero_image, ...(r.original_photos || [])]);
    if (review && drafts.queue.length && drafts.onNext) { drafts.onNext(); return; }
    setDraft(null);
    goBack('/');
  };
  // Keyboard, for a computer: Enter (in a one-line box) or ⌘/Ctrl+Enter saves;
  // Alt+1…9 and Alt+0 pick the section (1st…10th), Alt+U Unsorted; Alt+Shift+1…9 the subcategory.
  const onKey = (e) => {
    if (!finePointer() || e.defaultPrevented) return;
    const t = e.target;
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); return; }
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey && ((t.tagName === 'INPUT' && t.type !== 'file' && !t.closest('.tag-input')) || t.dataset.enterSaves)) { e.preventDefault(); save(); return; }
    if (e.altKey && !e.shiftKey && e.code === 'KeyU' && !e.metaKey && !e.ctrlKey && s.categories.some((c) => c.id === 'unsorted')) { e.preventDefault(); set({ category: 'unsorted', subcategory: null }); return; }
    const d = /^Digit([0-9])$/.exec(e.code);
    if (e.altKey && d && !e.metaKey && !e.ctrlKey) {
      e.preventDefault();
      const i = d[1] === '0' ? 9 : +d[1] - 1;
      if (e.shiftKey) { const sub = cat?.subcategories?.[i]; if (sub) set({ subcategory: r.subcategory === sub.id ? null : sub.id }); }
      else { const c = s.categories[i]; if (c) set({ category: c.id, subcategory: c.id === r.category ? r.subcategory : null }); }
    }
  };

  const skipRecipe = async () => { if (r._queueId) { if (drafts.onNext) drafts.onNext(); return; } await discardImages([r.hero_image, ...(r.original_photos || [])]); if (drafts.onNext) drafts.onNext(); };

  const Root = embedded ? 'div' : 'main';
  return html`<${Root} class=${embedded ? 'editor-embedded' : 'view no-tabs'} onKeyDown=${onKey}>
    ${!embedded && html`<${TopBar} left=${html`<button class="text-btn" onClick=${cancel}>Cancel</button>`} title=${review ? 'Review recipe' : initial.id ? 'Edit recipe' : 'New recipe'}
      sub=${queueLeft ? `${drafts.queueTotal - drafts.queue.length} of ${drafts.queueTotal}` : null}
      right=${html`<button class="text-btn" onClick=${save} disabled=${saving}>Save</button>`} />`}

    ${!embedded && photos.length > 0 && html`<div class=${'editor-photo ' + (photoOpen ? 'open' : 'collapsed')} onClick=${() => setPhotoOpen(!photoOpen)}>
      <${Img} src=${photos[0]} alt="Original" />
      <div class="ep-bar">
        <button onClick=${(e) => { e.stopPropagation(); openViewer(photos, 0); }}><${Icon} name="expand" size=${14} /> Full screen</button>
        <button onClick=${(e) => { e.stopPropagation(); setPhotoOpen(!photoOpen); }}><${Icon} name=${photoOpen ? 'minus' : 'eye'} size=${14} /> ${photoOpen ? 'Shrink' : 'Compare'}</button>
      </div>
    </div>`}

    ${initial._scan?.quality === 'fair' && html`<div class="banner warn" style="margin:0 0 12px"><${Icon} name="eye" size=${20} /><div><b>Some words may be off.</b> The photo was only partly clear — check the text against it before saving.</div></div>`}
    ${initial._check && html`<${CheckBanner} check=${initial._check} />`}
    ${initial._scan?.typed && html`<div class="banner" style="margin:0 0 12px"><${Icon} name="pencil" size=${20} /><div>Type the recipe in while looking at the photo above. Tap it to make it bigger.</div></div>`}
    ${initial._scan && !initial._scan.typed && drafts.sort?.lines?.length > 0 && html`<p class="hint" style="margin:0 2px 10px">Lines landed in the wrong places? <button class="text-btn" style="padding:2px" onClick=${() => go('/add/sort')}>Sort them line by line</button></p>`}
    ${review && !embedded && html`<p class="hint" style="margin:0 2px 14px">Check everything against the original, fix anything that came through wrong, then save.${queueLeft ? html` <button class="text-btn" style="padding:4px" onClick=${skipRecipe}>Skip this one</button>` : ''}</p>`}

    <label class="field"><span class="label">Title</span>
      <textarea class="input" rows=${autoRows(r.title, 26)} style="font-family:var(--display);font-size:21px;font-weight:600;resize:none;field-sizing:content" value=${r.title} onInput=${(e) => set({ title: e.target.value })} placeholder="Grandma's apple cake" data-enter-saves="1" data-autofocus="1" />
    </label>

    <div class="field"><span class="label">${s.categories.some((c) => c.id === 'unsorted') ? 'Section' : 'Category'} <small class="kbd-hint">Alt+1…9, 0${s.categories.some((c) => c.id === 'unsorted') ? ', U for Unsorted' : ''} · subcategory Alt+Shift+1…9</small></span>
      <div class="chip-pick" role="radiogroup" aria-label="Category">
        ${s.categories.map((c, i) => html`<button type="button" role="radio" aria-checked=${r.category === c.id} class=${'cpick' + (r.category === c.id ? ' on' : '')} style=${`--c:${c.color}`} onClick=${() => set({ category: c.id, subcategory: null })}>
          <${Icon} name=${c.icon} size=${16} /> ${c.name}${c.id === 'unsorted' ? html`<kbd class="kbd-hint">U</kbd>` : i < 10 && html`<kbd class="kbd-hint">${(i + 1) % 10}</kbd>`}</button>`)}
      </div>
      <div class="chip-pick sub" role="radiogroup" aria-label="Subcategory">
        ${(cat?.subcategories || []).map((x, i) => html`<button type="button" role="radio" aria-checked=${r.subcategory === x.id} class=${'cpick small' + (r.subcategory === x.id ? ' on' : '')} style=${`--c:${cat.color}`} onClick=${() => set({ subcategory: r.subcategory === x.id ? null : x.id })}>${x.name}${i < 9 && html`<kbd class="kbd-hint">⇧${i + 1}</kbd>`}</button>`)}
        <button type="button" class="cpick small add" onClick=${newSub}><${Icon} name="plus" size=${14} /> New subcategory</button>
      </div>
    </div>

    <${CuisinePicker} value=${r.cuisine} suggested=${!!r._cuisineSuggested} hint=${r.cuisine ? null : r._cuisineHint} onChange=${(v) => set({ cuisine: v, _cuisineSuggested: false })} />

    <div class="field"><span class="label">Tags</span>
      <div class="tag-input">
        ${r.tags.map((t) => html`<span class="tag removable">${t}<button aria-label=${'Remove ' + t} onClick=${() => set({ tags: r.tags.filter((x) => x !== t) })}><${Icon} name="x" size=${14} /></button></span>`)}
        <input value=${tagDraft} placeholder=${r.tags.length ? 'Add…' : 'vegetarian, quick, holiday…'} enterkeyhint="done"
          onInput=${(e) => { const v = e.target.value; if (/,/.test(v)) { v.split(',').slice(0, -1).forEach(addTag); setTagDraft(v.split(',').pop()); } else setTagDraft(v); }}
          onKeyDown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(tagDraft); } if (e.key === 'Backspace' && !tagDraft && r.tags.length) set({ tags: r.tags.slice(0, -1) }); }} />
      </div>
      ${suggestions.length > 0 && html`<div class="tag-suggest">${suggestions.map((t) => html`<button onClick=${() => addTag(t)}>+ ${t}</button>`)}</div>`}
    </div>

    <label class="field"><span class="label">Author <small>optional</small></span><input class="input" value=${r.author || ''} onInput=${(e) => set({ author: e.target.value })} placeholder="Who wrote it" autocapitalize="words" /></label>

    <div class="grid-3">
      <label class="field"><span class="label">Serves</span><input class="input" value=${r.servings} onInput=${(e) => set({ servings: e.target.value })} placeholder="4" /></label>
      <label class="field"><span class="label">Prep <small>min</small></span><input class="input" inputmode="text" value=${r.prep_time ?? ''} onInput=${(e) => set({ prep_time: e.target.value })} placeholder="15" /></label>
      <label class="field"><span class="label">Cook <small>min</small></span><input class="input" inputmode="text" value=${r.cook_time ?? ''} onInput=${(e) => set({ cook_time: e.target.value })} placeholder="1 hr 10 min" /></label>
    </div>

    <div class="field"><span class="label">Ingredients <small>one per line · end a line with “:” for a section</small></span>
      <textarea class="textarea" style="min-height:180px" value=${ingText} onInput=${(e) => { dirty.current = true; setIngText(e.target.value); }} placeholder=${'2 cups flour\n1 tsp baking soda\n3 ripe bananas, mashed'} autocapitalize="off" />
      <div class="tools">
        <button onClick=${() => setShowParsed(!showParsed)}><${Icon} name="eye" size=${14} /> ${showParsed ? 'Hide' : 'Check'} how amounts were read</button>
        <button onClick=${() => { setIngText(cleanIngredientText(ingText)); toast('Tidied fractions, bullets and common scan errors'); }}><${Icon} name="wand" size=${14} /> Tidy up</button>
      </div>
      ${showParsed && html`<div class="ing-preview card" style="margin-top:8px;padding:12px">${parsed.map((p) => p.heading
        ? html`<div><span class="h">${p.item}</span></div>`
        : html`<div><span class="a">${prettyAmount(p.amount) || '—'}</span><span class="u">${p.unit || ''}</span><span class="i">${p.item}</span></div>`)}</div>`}
    </div>

    <div class="field"><span class="label">Steps <small>blank line between steps</small></span>
      <textarea class="textarea" style="min-height:220px" value=${stepText} onInput=${(e) => { dirty.current = true; setStepText(e.target.value); }} placeholder=${'Heat the oven to 350°F.\n\nMix the dry ingredients…'} />
      <div class="tools">
        <button onClick=${() => { setStepText(joinWrappedLines(stepText)); toast('Joined broken lines into steps'); }}><${Icon} name="merge" size=${14} /> Join broken lines</button>
        <button onClick=${() => setStepText(stepText.split('\n').map(cleanOcrLine).join('\n'))}><${Icon} name="wand" size=${14} /> Tidy up</button>
        <span class="hint" style="margin:6px 0 0">${steps.length} step${steps.length === 1 ? '' : 's'}</span>
      </div>
    </div>

    <label class="field"><span class="label">Notes</span>
      <textarea class="textarea" style="min-height:80px" value=${r.notes} onInput=${(e) => set({ notes: e.target.value })} placeholder="Substitutions, who loved it, what to try next time…" />
    </label>

    <div class="field"><span class="label">Photo</span>
      <div style="display:flex;gap:12px;align-items:center">
        <div style="width:92px;height:92px;border-radius:16px;overflow:hidden;background:var(--bg-2);flex:none">${r.hero_image && html`<${Img} src=${r.hero_image} class="cover" />`}</div>
        <div style="display:flex;flex-direction:column;gap:8px;flex:1">
          <label class="btn small ghost"><${Icon} name="image" size=${16} /> ${r.hero_image ? 'Change photo' : 'Add a photo'}<input type="file" accept="image/*" hidden onChange=${pickHero} /></label>
          ${r.hero_image && html`<button class="btn small ghost" onClick=${() => set({ hero_image: null })}>Remove</button>`}
          ${!r.hero_image && photos.length > 0 && html`<button class="btn small ghost" onClick=${() => set({ hero_image: photos[0] })}>Use the scan</button>`}
        </div>
      </div>
      ${!r.hero_image && html`<p class="hint">No photo? A little illustration will stand in.</p>`}
    </div>

    <label class="field"><span class="label">Source link <small>optional</small></span>
      <input class="input" type="url" value=${r.source_url} onInput=${(e) => set({ source_url: e.target.value })} placeholder="https://…" autocapitalize="off" />
    </label>

    <div class="editor-actions">
      <button class="btn ghost" onClick=${cancel}>Cancel</button>
      <button class="btn primary" onClick=${save} disabled=${saving}><${Icon} name="check" /> ${saveLabel || (queueLeft ? 'Save & next' : 'Save recipe')}<kbd class="kbd-hint">⏎</kbd></button>
    </div>
  </${Root}>`;
}

// What the checks found in Claude's reading: missing pages, lines to look at, or all clear.
function CheckBanner({ check }) {
  const by = readByLabel(check);
  const missing = check.flags.filter((f) => f.level === 'incomplete');
  const review = check.flags.filter((f) => f.level === 'review');
  if (check.status === 'incomplete') return html`<div class="banner warn check-banner" style="margin:0 0 12px"><${Icon} name="layers" size=${20} /><div>
    <b>Part of this recipe is missing.</b><ul>${missing.map((f) => html`<li>${f.message}</li>`)}${review.map((f) => html`<li>${f.message}</li>`)}</ul>
    <small>Nothing was made up to fill the gap. Add the missing part before saving.${by ? ` ${by}.` : ''}</small></div></div>`;
  if (check.status === 'needs_review') return html`<div class="banner warn check-banner" style="margin:0 0 12px"><${Icon} name="eye" size=${20} /><div>
    <b>Check ${review.length === 1 ? 'this' : `these ${review.length}`} against the photo:</b><ul>${review.map((f) => html`<li>${f.message}</li>`)}</ul>
    ${by && html`<small>${by}</small>`}</div></div>`;
  return html`<div class="banner check-banner" style="margin:0 0 12px"><${Icon} name="check" size=${20} /><div><b>Nothing looked wrong.</b> Still worth a quick look before saving.${by ? html`<br /><small>${by}</small>` : ''}</div></div>`;
}
