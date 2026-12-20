// Reading a printed or copied recipe page into a recipe.
//
// Recipe printouts (and the print versions of recipe sites) share a layout:
// the title in the biggest type, a few labels (Servings, Author, Course…),
// then "Ingredients", "Instructions" and "Notes" sections. This uses that
// layout, and strips what the browser and the site add to the page: the
// header line with the page name, the date and time, the web address along
// the bottom, "Page 1 of 2", star ratings and "5 from 3 votes".
//
// Input is either plain text, or lines from the text reader that also carry
// where they sat on the page, how big the type was, and whether they started
// at a bullet dot: [{ text, x0, y0, x1, y1, h, bullet, gapBefore, title }].
import { parseIngredient, parseDuration, isHeadingLine } from './format.js';
import { cleanOcrLine, classifyText, linesToRecipe, titleCase } from './textparse.js';

// ---------- page junk ----------
const DATE_TIME = /\b\d{1,2}\s*[\/.-]\s*\d{1,2}\s*[\/.-]\s*\d{2,4},?\s*(?:\d{1,2}\s*[:.;]\s*\d{2}(?:\s*[AaPp]\.?\s*[Mm]\.?)?)?/g;
const TIME_ONLY = /^\s*\d{1,2}\s*[:.;]\s*\d{2}\s*[AaPp]\.?\s*[Mm]\.?\s*$/;
const URL_RE = /(?:https?\s*:\s*\/\s*\/|www\.)\S+|\b[\w-]+(?:\.[\w-]+)*\.(?:com|net|org|co\.uk|co|ca|com\.au|blog|recipes|kitchen|food)\/\S*/i;
const PAGE_OF = /\b(?:page\s*)?(\d{1,2})\s*(?:of|\/)\s*(\d{1,2})\b/i;
const VOTES = /(?:\b\d(?:[.,]\d+)?\s*)?\b(?:f?rom|out of)\s*\d+\s*(?:votes?|ratings?|reviews?)\b/i;
const UI_TEXT = /^(?:print(?: recipe)?|pin(?: recipe)?|rate(?: this)?(?: recipe)?|save(?: recipe)?|saved!?|jump to recipe|cook mode|prevent your screen from going dark|scale|[123]x(?:\s*[123]x)*|us customary|metric|did you make this recipe\??.*|tried this recipe\??.*|mention @.*|tag @.*|share on .*|leave a (?:comment|review).*)$/i;
const RECIPE_BY = /^(?:recipe|recipes?\s+by)\b.*\bat\b/i;

const normWord = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
function lev(a, b) {
  if (!a.length || !b.length) return Math.max(a.length, b.length);
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) { const cur = [i]; for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
  return prev[b.length];
}
const similar = (a, b) => 1 - lev(a, b) / Math.max(a.length, b.length, 1);

// share of a line that reads as words (OCR specks don't)
function wordy(t) {
  const toks = t.split(/\s+/).filter(Boolean); if (!toks.length) return 0;
  let good = 0, all = 0;
  for (const raw of toks) {
    const w = raw.replace(/^[("'[]+|[)"'\].,;:!?*]+$/g, ''); all += raw.length;
    if (/^\d+([\/.,:-]\d+)*%?$|^[½¼¾⅓⅔⅛⅜⅝⅞]$|^\d+[½¼¾⅓⅔⅛]$/.test(w)) { good += raw.length; continue; }
    if (/^[A-Za-z][a-z'’-]*$|^[A-Z][A-Z'’-]*$/.test(w) && (w.length === 1 ? /^[aAI]$/.test(w) : /[aeiouyAEIOUY]/.test(w)) && !/[^aeiouy\W\d]{5,}/i.test(w)) good += raw.length;
  }
  return good / all;
}

// ---------- section headings ----------
const SECTIONS = [
  ['ingredients', /^(?:ingredients?(?: list)?|you(?:'ll)? need|what you(?:'ll)? need)$/, ['ingredients']],
  ['steps', /^(?:instructions?|directions?|method|preparation|steps?|how to make(?: it)?|procedure)$/, ['instructions', 'directions']],
  ['notes', /^(?:notes?|recipe notes?|cook'?s notes?|chef'?s notes?|tips?|recipe tips|notes? (?:&|and) tips)$/, ['notes']],
  ['nutrition', /^(?:nutrition(?: facts| information| info)?(?: per serving)?)$/, ['nutrition']],
  ['equipment', /^equipment$/, ['equipment']],
  ['skip', /^(?:video|recipe video|watch (?:the|how to make it).*|reviews?|comments?)$/, []],
];
function sectionOf(t) {
  const s = t.toLowerCase().replace(/[’']/g, "'").replace(/[^a-z' &]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s || s.length > 30) return null;
  for (const [kind, re] of SECTIONS) if (re.test(s)) return kind;
  // a heading misread a little ("gredients", "Instructons")
  const first = s.split(' ')[0];
  if (s.split(' ').length <= 3 && first.length >= 5) for (const [kind, , words] of SECTIONS) for (const w of words) if (similar(first, w) >= 0.75) return kind;
  return null;
}

// ---------- labels: Servings, Author, Course, times ----------
const LABELS = 'course|cuisine|keywords?|servings|serves|yield|makes|author|prep(?:aration)? time|cook(?:ing)? time|total time|active time|resting time|inactive time|additional time|chill(?:ing)? time|calories|cost|diet|difficulty';
const LABEL_RE = new RegExp(`\\b(${LABELS})\\s*[:;]\\s*`, 'gi');
const TIME_NOCOLON = /^(prep(?:aration)?|cook(?:ing)?|total|active)\s+time\s+(\d.*)$/i;
const LABEL_NOCOLON = /^(author|serves|servings|yield|course|cuisine)[.,;]?\s+(.{1,60})$/i;
function labelsIn(t, loose) {
  const hits = [...t.matchAll(LABEL_RE)];
  if (!hits.length) {
    const m = t.match(TIME_NOCOLON); if (m) return [{ key: m[1].toLowerCase() + ' time', value: m[2] }];
    // the colon lost in a blurry photo: "Author Pamela", "Serves makes 6 cups"
    const n = loose && t.match(LABEL_NOCOLON); return n ? [{ key: n[1].toLowerCase(), value: n[2] }] : null;
  }
  if (hits[0].index > 2) return null; // "Optional: avocado" style text isn't a label line
  return hits.map((h, i) => ({ key: h[1].toLowerCase(), value: t.slice(h.index + h[0].length, i + 1 < hits.length ? hits[i + 1].index : undefined).trim().replace(/[|·•,]\s*$/, '').trim() }));
}

// ---------- OCR clean-ups for ingredient lines ----------
// bullets the reader turned into letters, when they weren't caught as dots
const BULLET_WORD = /^(?:[eo°«»•*+·©®]|poe|vo|po|ve|eo|oe|ee|ce|co|eg|e«|«e)\s+(?=[\d½¼¾⅓⅔⅛A-Za-z(])/;
const TEXT_BULLET = /^\s*[•·▪■□☐▢◦‣●○*➤►]\s*|^\s*[-–]\s+(?=\S)/;

function joinText(a, b) {
  if (!a) return b; if (!b) return a;
  if (/[a-z]-$/.test(a) && /^[a-z]/.test(b)) return a + b; // "well-" + "coated"
  return a + ' ' + b;
}

const STEP_START = (n) => new RegExp(`^\\W{0,2}[a-z]?\\s*(?:step\\s*)?${n}\\s*[.):]?\\s+(?=\\S)`, 'i');
const STEP_ANY = /^\W{0,2}(?:step\s*)?(\d{1,2})\s*[.):]\s+(?=\S)/i;

// The main entry. input: string, or array of reader lines. opts.title: the line
// set in the biggest type (from the reader), if known.
export function parseRecipePage(input, { title: bigTitle = null, source_url = '' } = {}) {
  const fromReader = Array.isArray(input);
  let lines = fromReader
    ? input.map((l) => ({ ...l, raw: l.text }))
    : String(input || '').replace(/\r/g, '').split('\n').reduce((acc, raw) => { if (!raw.trim()) { if (acc.length) acc[acc.length - 1]._gapAfter = true; return acc; } acc.push({ raw, text: raw, gapBefore: !!acc[acc.length - 1]?._gapAfter }); return acc; }, []);
  const out = { title: '', author: '', servings: '', prep_time: null, cook_time: null, total: null, source_url, pages: null, tags: [], ingredients: [], steps: [], notes: '' };
  const kinds = []; // for the line sorter: [{ text, kind }]
  const skip = (text, why) => kinds.push({ text, kind: 'skip', why });
  const urls = [];

  // 1. page junk -------------------------------------------------------------
  const H = (() => { const hs = lines.map((l) => l.h).filter(Boolean).sort((a, b) => a - b); return hs[hs.length >> 1] || 0; })();
  // each photographed page has its own top and bottom (lines carry .page when pages are joined)
  const span = {};
  for (const l of lines) { const k = l.page || 0; const s = span[k] || (span[k] = { top: Infinity, bottom: -Infinity }); s.top = Math.min(s.top, l.y0 ?? Infinity); s.bottom = Math.max(s.bottom, l.y1 ?? -Infinity); }
  const kept = [];
  for (const l of lines) {
    // pieces of a line set far apart (a rating beside the title, a date in the corner)
    if (l.parts?.length > 1) {
      const ps = l.parts.filter((p, i) => !(VOTES.test(p.text) || DATE_TIME.test(p.text) || (i > 0 && p.x0 - l.parts[i - 1].x1 > (l.h || 20) * 2.5 && p.text.split(' ').length <= 2 && (wordy(p.text) < 0.8 || p.text.trim().length <= 2))));
      DATE_TIME.lastIndex = 0;
      if (ps.length && ps.length < l.parts.length) { l.text = ps.map((p) => p.text).join(' '); l.title = false; }
    }
    let t = String(l.text).replace(/\u00a0/g, ' ').replace(VOTES, ' ').replace(/\s+/g, ' ').trim();
    if (!t) { skip(l.text, 'rating'); continue; }
    const u = t.match(URL_RE);
    if (u) { urls.push({ url: u[0], recipeBy: RECIPE_BY.test(t) || /recipe by/i.test(t) }); const p = t.match(PAGE_OF); if (p && /page/i.test(t)) out.pages = { n: +p[1], of: +p[2] }; skip(t, 'web address'); continue; }
    const p = t.match(PAGE_OF);
    if (p && (/page/i.test(t) || /^\s*\d{1,2}\s*\/\s*\d{1,2}\s*$/.test(t)) && t.replace(PAGE_OF, '').replace(/[^a-z]/gi, '').length < 4) { out.pages = { n: +p[1], of: +p[2] }; skip(t, 'page number'); continue; }
    if (VOTES.test(t)) { skip(t, 'rating'); continue; }
    if (/^[★☆✩✭✮⭐*\s]+$/.test(t)) { skip(t, 'rating'); continue; }
    if (TIME_ONLY.test(t)) { skip(t, 'date'); continue; }
    const noDate = t.replace(DATE_TIME, ' ').replace(/\s+/g, ' ').trim();
    if (noDate !== t) {
      if (noDate.replace(/[^a-z]/gi, '').length < 4) { skip(t, 'date'); continue; }
      const pg = noDate.match(PAGE_OF);
      if (pg && /page/i.test(noDate) && noDate.replace(PAGE_OF, '').replace(/[^a-z]/gi, '').length < 4) { out.pages = { n: +pg[1], of: +pg[2] }; skip(t, 'page number'); continue; }
      t = noDate; l.hadDate = true;
    }
    if (UI_TEXT.test(t)) { skip(t, 'page button'); continue; }
    if (fromReader) {
      const { top, bottom } = span[l.page || 0];
      // small type at the very top or bottom of the sheet: the browser's header and footer
      const small = H && l.h < H * 0.82;
      if (small && (l.y1 < top + (bottom - top) * 0.06 || l.y0 > bottom - (bottom - top) * 0.06)) { skip(t, 'header/footer'); continue; }
      // specks and shadows the reader turned into letters
      const edge = l.y0 > bottom - (bottom - top) * 0.1;
      if (!sectionOf(t) && ((wordy(t) < 0.5 && (l.conf ?? 100) < 75) || ((l.conf ?? 100) < 45 && (wordy(t) < 0.75 || edge)))) { skip(t, 'unreadable'); continue; }
    }
    if (wordy(t) === 0 || (t.length <= 2 && !/^[1-9]\.?$/.test(t))) { skip(t, 'unreadable'); continue; }
    kept.push({ ...l, text: t });
  }
  lines = kept;

  // 2. the title: the biggest type near the top; anything above it is the page header
  let ti = -1;
  if (bigTitle && sectionOf(bigTitle)) { bigTitle = null; lines.forEach((l) => { l.title = false; }); }
  if (bigTitle) {
    const nb = normWord(bigTitle);
    ti = lines.findIndex((l) => l.title || normWord(l.text) === nb || (nb.length > 8 && normWord(l.text).includes(nb)));
  }
  if (ti < 0 && fromReader && H) {
    // biggest type among the first lines
    const firstSec = lines.findIndex((l) => sectionOf(l.text));
    const cand = lines.slice(0, firstSec > 0 ? firstSec : 8).map((l, i) => ({ l, i })).filter(({ l }) => /[A-Za-z]{3}/.test(l.text) && !labelsIn(l.text));
    const big = cand.sort((a, b) => b.l.h - a.l.h)[0];
    if (big && big.l.h > H * 1.25) ti = big.i;
  }
  if (ti < 0) {
    // plain text: the first line that isn't a label, a section or the page's own header
    ti = lines.findIndex((l) => !sectionOf(l.text) && !labelsIn(l.text) && /[A-Za-z]{3}/.test(l.text) && l.text.length <= 90);
    // a browser header ("Wedge Salad Recipe - Pamela Salzman") followed by the real title
    const next = lines[ti + 1];
    if (ti >= 0 && next && !sectionOf(next.text) && normWord(next.text).length > 5 && normWord(lines[ti].text).includes(normWord(next.text)) && normWord(lines[ti].text) !== normWord(next.text)) { skip(lines[ti].text, 'page header'); ti++; }
    if (ti >= 0 && lines[ti].hadDate && lines[ti + 1] && !sectionOf(lines[ti + 1].text)) { skip(lines[ti].text, 'page header'); ti++; }
  }
  if (ti >= 0) {
    for (let i = 0; i < ti; i++) skip(lines[i].text, 'page header');
    let t = lines[ti].text.replace(/\s+(?:print|pin|jump to recipe)\s*$/i, '').trim();
    // star ratings read as made-up words after the title (the reader is unsure of them)
    const tw = lines[ti].words;
    if (tw?.length > 1) { let k = tw.length; while (k > 1 && (tw[k - 1].conf ?? 100) < 70 && !/^(recipe|soup|salad|cake|bread)$/i.test(tw[k - 1].text)) k--; if (k < tw.length) t = tw.slice(0, k).map((w) => w.text).join(' '); }
    // stars read as letters, sitting to the right of the title
    t = t.replace(/(\s+\S{1,4}){1,3}$/, (m) => (wordy(m.trim()) < 0.5 ? '' : m)).trim();
    out.title = t;
    kinds.push({ text: t, kind: 'title' });
    lines = lines.slice(ti + 1);
  }

  // 3. walk the sections ------------------------------------------------------
  let mode = 'intro';
  const sec = { intro: [], ingredients: [], steps: [], notes: [], nutrition: [], equipment: [], skip: [] };
  for (const l of lines) {
    const t = l.text;
    const s = sectionOf(t);
    if (s && !(s === 'notes' && mode === 'notes' && !/^notes?$/i.test(t.trim()))) { mode = s; skip(t, 'heading'); continue; }
    const labels = (mode === 'intro' || mode === 'notes' || mode === 'nutrition') && t.length < 200 ? labelsIn(t, mode === 'intro') : null;
    if (labels && mode !== 'nutrition') {
      for (const { key, value } of labels) {
        if (!value) continue;
        if (key === 'author') out.author = value.replace(/^by\s+/i, '');
        else if (/^(servings|serves|yield|makes)$/.test(key)) { if (!out.servings) out.servings = value.replace(/\s*(people|servings|portions)\.?$/i, '').replace(/^(\d+)\s*-\s*(\d+)/, '$1-$2').trim(); }
        else if (/time$/.test(key)) { const m = parseDuration(value); if (m) { if (/^prep|^active/.test(key)) out.prep_time = m; else if (/^cook/.test(key)) out.cook_time = m; else if (/^total/.test(key)) out.total = m; } }
        else if (/^(course|cuisine|keywords?|diet)$/.test(key)) out.tags.push(...value.split(/[,;]/).map((x) => x.trim().toLowerCase()).filter((x) => x && x.length < 25));
      }
      skip(t, 'label'); continue;
    }
    if (mode === 'skip') { skip(t, 'skipped section'); continue; }
    sec[mode].push(l);
  }
  out.tags = [...new Set(out.tags)].slice(0, 6);
  if (out.total && !out.cook_time) out.cook_time = Math.max(0, out.total - (out.prep_time || 0)) || out.total;

  // No "Ingredients"/"Instructions" headings at all? Then this isn't laid out like a
  // printout - fall back to sorting the lines one by one.
  if (!sec.ingredients.length && !sec.steps.length) {
    const text = [out.title, ...sec.intro.map((l) => l.text), ...sec.notes.map((l) => l.text)].filter(Boolean).join('\n');
    const { lines: cl, meta } = classifyText(text, { title: out.title || undefined });
    const r = linesToRecipe(cl, meta);
    return finish({ ...out, ...r, title: out.title || r.title, servings: out.servings || r.servings, prep_time: out.prep_time || r.prep_time, cook_time: out.cook_time || r.cook_time }, kinds.concat(cl), urls, sec);
  }

  // ingredients: one per bullet
  const ingLines = sec.ingredients;
  const hasBullets = ingLines.some((l) => l.bullet || TEXT_BULLET.test(l.raw));
  const items = [];
  for (const l of ingLines) {
    const isBullet = l.bullet || TEXT_BULLET.test(l.raw);
    let t = cleanOcrLine(l.text.replace(TEXT_BULLET, '')).replace(BULLET_WORD, '');
    t = fixFractionWords(t);
    if (!t) continue;
    const prev = items[items.length - 1];
    const amountStart = /^(\d|[½¼¾⅓⅔⅛⅜⅝⅞])/.test(t);
    const prevOpen = prev && (/[,(+\-–]$|\b(and|or|of|plus|with|into|for|to|a|the)$/i.test(prev) || prev.split('(').length > prev.split(')').length);
    let starts;
    if (!prev) starts = true;
    else if (isHeadingLine(t)) starts = true;
    else if (hasBullets) starts = isBullet || (amountStart && !prevOpen && (!fromReader || /^[\d½¼¾⅓⅔⅛\/]+(?:\s+[\d½¼¾⅓⅔⅛\/]+)?\s+[A-Za-z]/.test(t)));
    else starts = !(/^[a-z(]/.test(t) && prevOpen) && !(/^[a-z]/.test(t) && fromReader && !amountStart && prevOpen !== false && !/[.)]$/.test(prev) && prev.length > 45);
    if (starts) items.push(t); else items[items.length - 1] = joinText(prev, t);
  }
  out.ingredients = items.map((t) => parseIngredient(t)).filter(Boolean);
  items.forEach((t) => kinds.push({ text: t, kind: 'ingredient' }));

  // steps: numbered 1, 2, 3… (or one per bullet / paragraph)
  const stepLines = sec.steps;
  const numbered = stepLines.filter((l) => STEP_ANY.test(cleanOcrLine(l.text))).length >= 1 || stepLines.some((l) => STEP_START(1).test(l.text));
  const steps = []; let expect = 1;
  for (const l of stepLines) {
    let t = cleanOcrLine(l.text.replace(TEXT_BULLET, '')).replace(BULLET_WORD, '');
    if (!t) continue;
    const parts = [];
    if (numbered) {
      // a step number the reader ran into the line above ("…in a bowl. 2 In a jar…")
      let rest = t;
      for (;;) {
        const m = rest.match(new RegExp(`([.!?])\\s+${expect + (STEP_START(expect).test(rest) ? 1 : 0)}\\s*[.)]?\\s+(?=[A-Z])`));
        if (!m || m.index < 10) break;
        parts.push(rest.slice(0, m.index + 1)); rest = rest.slice(m.index + 1).trim();
      }
      parts.push(rest);
    } else parts.push(t);
    for (const part of parts) {
      let starts;
      if (numbered) {
        if (STEP_START(expect).test(part)) { starts = true; expect++; }
        else if (STEP_ANY.test(part) && +part.match(STEP_ANY)[1] > expect && +part.match(STEP_ANY)[1] <= expect + 2) { starts = true; expect = +part.match(STEP_ANY)[1] + 1; }
        else starts = !steps.length;
      } else {
        const prev = steps[steps.length - 1];
        starts = !prev || l.bullet || TEXT_BULLET.test(l.raw) || (fromReader ? l.gapBefore : !(/^[a-z]/.test(part) && !/[.!?:]$/.test(prev)));
      }
      const clean = part.replace(STEP_ANY, '').replace(starts && numbered ? STEP_START(expect - 1) : /^$/, '').trim();
      if (starts) steps.push(clean); else steps[steps.length - 1] = joinText(steps[steps.length - 1], clean);
    }
  }
  out.steps = steps.filter(Boolean);
  out.steps.forEach((t) => kinds.push({ text: t, kind: 'step' }));

  // notes (and the description under the title, first)
  const paras = (list) => {
    const ps = []; const maxX = Math.max(...list.map((l) => l.x1 ?? 0));
    let prevL = null;
    for (const l of list) {
      const t = cleanOcrLine(l.text.replace(TEXT_BULLET, '')).replace(BULLET_WORD, '');
      if (!t) continue;
      const prev = ps[ps.length - 1];
      let newPara;
      if (!prev) newPara = true;
      else if (l.bullet || TEXT_BULLET.test(l.raw) || l.gapBefore) newPara = true;
      else if (fromReader) newPara = /[.!?:]$/.test(prev) && prevL && prevL.x1 < maxX - Math.max(H, prevL.h) * 4;
      else newPara = !(/^[a-z]/.test(t) || (!/[.!?:"”)]$/.test(prev) && prev.length > 60));
      if (newPara) ps.push(t); else ps[ps.length - 1] = joinText(prev, t);
      prevL = l;
    }
    return ps;
  };
  const intro = paras(sec.intro).filter((p) => wordy(p) > 0.6 && p.length > 25);
  const notes = paras(sec.notes);
  const extra = [];
  if (sec.equipment.length) extra.push('Equipment: ' + sec.equipment.map((l) => cleanOcrLine(l.text.replace(TEXT_BULLET, ''))).filter(Boolean).join(', '));
  if (sec.nutrition.length) extra.push('Nutrition: ' + sec.nutrition.map((l) => l.text).join(' ').replace(/\s+/g, ' '));
  out.notes = [...intro, ...notes, ...extra].join('\n');
  intro.concat(notes).forEach((t) => kinds.push({ text: t, kind: 'note' }));
  return finish(out, kinds, urls, sec);
}

function finish(out, kinds, urls) {
  // where it came from: "Recipe by … at <address>" beats the print page's own address
  if (!out.source_url && urls.length) {
    const pick = urls.find((u) => u.recipeBy) || urls.find((u) => !/print/i.test(u.url)) || urls[0];
    let u = pick.url.replace(/\s+/g, '').replace(/^(https?):\/*/i, '$1://').replace(/[.,;)]+$/, '');
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u.replace(/^\/+/, '');
    // a cut-off address (the printout ran out of room) isn't worth keeping
    if (!/(\.\.\.|…|%2F$)/.test(u)) out.source_url = u;
  }
  if (/[A-Z]{3}/.test(out.title) && out.title === out.title.toUpperCase()) out.title = titleCase(out.title);
  out.title = out.title || 'Untitled recipe';
  delete out.total;
  return { ...out, lines: kinds };
}

// The reader often turns fraction characters into letters: "Ya cup", "V2 teaspoon".
// Only at the start of an ingredient, and only where it can't be a real word.
const FRAC_WORDS = [
  [/^(?:V2|Y2|%2|¥2|Vz|Yz|1\/2|%)\s+/, '½ '],
  [/^(?:Ya|Y4|V4|%4|¥4|Yi|Ys4|ya)\s+/, '¼ '],
  [/^(?:Vs|V3|Y3|%3|¥3|Ys|ys)\s+/, '⅓ '],
  [/^(?:3\/4|%4|3%|¾)\s+/, '¾ '],
];
export function fixFractionWords(t) {
  for (const [re, rep] of FRAC_WORDS) if (re.test(t)) return t.replace(re, rep);
  // "1 Y2 cups" / "1V2 cups"
  return t.replace(/^(\d)\s*(?:V2|Y2|%2|¥2)\b/, '$1 ½').replace(/^(\d)\s*(?:Ya|Y4|V4)\b/, '$1 ¼');
}

// A recipe draft (for the editor) plus the lines it came from (for "Sort them
// line by line"), from reader lines or plain text.
export function draftFromPage(input, { title = null, source = 'photo', source_url = '', photos = [], quality = null } = {}) {
  const p = parseRecipePage(input, { title, source_url });
  const draft = {
    title: p.title, author: p.author || '', servings: p.servings || '', prep_time: p.prep_time, cook_time: p.cook_time,
    ingredients: p.ingredients, steps: p.steps, notes: p.notes, tags: p.tags || [],
    source, source_url: p.source_url || source_url || '', original_photos: photos, hero_image: null,
    _scan: quality ? { quality: quality.level } : undefined, _pages: p.pages,
  };
  const sort = { lines: p.lines, meta: { servings: p.servings, prep_time: p.prep_time, cook_time: p.cook_time, author: p.author }, photos, source, source_url: draft.source_url };
  return { draft, sort, pages: p.pages };
}

// Several photographed pages read one after another: keep each page's lines
// (marked with .page) in order, so the parser can join them into one recipe.
export function joinPages(pages) {
  const out = [];
  pages.forEach((pg, i) => (pg.lines || []).forEach((l, j) => out.push({ ...l, page: i, gapBefore: j === 0 ? i > 0 || l.gapBefore : l.gapBefore })));
  return out;
}
