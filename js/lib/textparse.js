// Turning raw text (from OCR, a PDF or pasted page text) into a recipe.
import { parseIngredient, parseDuration, normalizeFractions, isHeadingLine } from './format.js';

// Fix the most common OCR mistakes in recipe text.
export function cleanOcrLine(line) {
  let s = String(line)
    .replace(/[‘’`´]/g, "'").replace(/[“”„]/g, '"')
    .replace(/\u00a0/g, ' ')
    .replace(/ﬁ/g, 'fi').replace(/ﬂ/g, 'fl')
    .replace(/^[\s•·*▪■□☐◦‣●○©®°]+/u, '') // leading bullet glyphs
    .replace(/^[eoc]\s+(?=\d)/, ''); // a bullet read as a letter, e.g. "e 2 cups"
  s = normalizeFractions(s);
  s = s.replace(/\b(tsp|tbsp|tbs)(?=[a-z]{3,})/gi, '$1 ');
  // "11/2 cups" is almost always "1 1/2 cups" with the space lost
  s = s.replace(/(^|\s)([1-9])(1\/[234]|3\/4|2\/3)(?=\s+[a-z])/gi, '$1$2 $3');
  // specks read as symbols in the middle of a line
  s = s.replace(/(\s{2,})[©®~=|_]+\s+/g, '$1');
  // "1 V2 cups" / "1 Y2" / "1 %" style mis-reads of ½ right after a number
  // ½ is often misread as "%", "¥%", "Y2", "V2"…
  s = s.replace(/^(\d+)\s+[%¥YV]{1,2}[2z]?\s+(?=[a-z])/i, '$1 1/2 ').replace(/^[%¥][%¥]?\s+(?=[a-z])/i, '1/2 ');
  s = s.replace(/^(\d+)\s*[VY¥]\s*[2z]\b/, '$1 1/2').replace(/^[VY¥][2z]\s/, '1/2 ');
  // "l cup", "I tsp" -> "1 cup"
  s = s.replace(/^[lI|](?=\s+(?:cups?|tbsp|tsp|tablespoons?|teaspoons?|lb|pound|oz|ounce|can|clove|large|medium|small|stick|pinch|dash|bunch|package)\b)/i, '1');
  // "1/ 2", "1 /2"
  s = s.replace(/(\d)\s*\/\s*(\d)/g, '$1/$2');
  // O inside numbers: "1O" -> "10"
  s = s.replace(/\b(\d+)[oO](\d*)\b/g, (m, a, b) => a + '0' + b);
  // units with stray periods/commas: "tbsp," at the start of the item
  s = s.replace(/\b(tbsp|tsp|oz|lb)s?[,.](?=\s)/gi, '$1');
  // "I N G R E D I E N T S" -> "INGREDIENTS"
  s = s.replace(/\b(?:[A-Za-z] ){3,}[A-Za-z]\b/g, (m) => m.replace(/ /g, ''));
  // collapse whitespace
  return s.replace(/\s{2,}/g, ' ').trim();
}

const H_ING = /^(ingredients?|you(?:'ll)? need|what you need)\b[:\s]*$/i;
const H_STEP = /^(directions?|instructions?|method|preparation|steps?|to (?:make|prepare)|procedure|how to make( it)?)\b[:\s]*$/i;
const H_NOTE = /^(notes?|tips?|cook'?s notes?|variations?|to serve|serving suggestions?|storage)\b[:\s]*$/i;
const META_SERVES = /^(?:serves|servings?|yield|makes)\b[:\s]*(.+)$/i;
const META_TIME = /^(prep(?:aration)?|cook(?:ing)?|total|active|bake|baking)\s*(?:time)?\b[:\s]*(.+)$/i;
const UNIT_START = /^(cups?|tbsp|tsp|tablespoons?|teaspoons?|pinch|dash|salt|pepper|kosher|freshly)/i;
const STEP_NUM = /^(?:step\s*)?\d{1,2}\s*[.):]\s+|^step\s*\d{1,2}\b[:.]?\s*/i;
const STEP_NUM_LOOSE = /^(?:step\s*)?\d{1,2}\s*[.):]?\s+(?=[A-Z])|^step\s*\d{1,2}\b[:.]?\s*/;

function looksLikeIngredient(t) {
  if (/^\d|^[½¼¾⅓⅔⅛]/.test(t) && t.length < 90 && !/\.\s+[A-Z]/.test(t)) return true;
  if (UNIT_START.test(t) && t.length < 70) return true;
  if (t.length < 42 && !/[.!?]$/.test(t) && /^[a-z]/i.test(t) && t.split(' ').length <= 7) return true;
  return false;
}
function looksLikeStep(t) {
  return STEP_NUM.test(t) || t.length > 70 || /[.!?]$/.test(t) && t.split(' ').length > 5;
}

// Returns [{ text, kind: 'title'|'ingredient'|'step'|'note'|'skip', why? }]
export function classifyText(raw, { titleHint, title: knownTitle } = {}) {
  const norm = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
  const rawLines = String(raw).replace(/\r/g, '').split('\n');
  // Mark paragraph breaks so steps that wrap across lines can be re-joined.
  const lines = [];
  let gap = true;
  for (const l of rawLines) {
    const t = cleanOcrLine(l);
    if (!t || /^[\W_]{1,3}$/.test(t)) { gap = true; continue; }
    // "Serves 6 · Cook time: 45 minutes" -> two lines
    if ((META_SERVES.test(t) || META_TIME.test(t)) && /\s[·|•–—+*«»-]\s/.test(t)) {
      t.split(/\s[·|•–—+*«»-]\s/).map((x) => x.trim()).filter(Boolean).forEach((x) => lines.push({ text: x, afterGap: gap }));
      gap = false; continue;
    }
    lines.push({ text: t, afterGap: gap });
    gap = false;
  }
  // Whole blocks (between blank lines) usually share a kind: a run of amounts is
  // ingredients; wrapped sentences are method.
  const strictIng = (t) => /^\d|^[½¼¾⅓⅔⅛]/.test(t) && t.length < 80 && !/\.\s+[A-Z]/.test(t) || UNIT_START.test(t) && t.length < 60 || (t.split(' ').length <= 4 && !/[.!?]$/.test(t) && /^[a-z]/i.test(t));
  for (let i = 0; i < lines.length;) {
    let j = i + 1; while (j < lines.length && !lines[j].afterGap) j++;
    const block = lines.slice(i, j);
    if (block.length >= 3) {
      const ing = block.filter((l) => strictIng(l.text)).length / block.length;
      const sentences = (block.map((l) => l.text).join(' ').match(/[a-z][.!?](\s|$)/g) || []).length;
      const wrapped = block.filter((l, k) => k > 0 && /^[a-z]/.test(l.text) && !/[.!?:]$/.test(block[k - 1].text)).length;
      const kind = ing >= 0.7 && sentences < 2 ? 'ingredient' : (sentences >= 2 && (wrapped >= 1 || ing < 0.5)) ? 'step' : null;
      if (kind) block.forEach((l) => { l.blockKind = kind; });
    }
    i = j;
  }
  const out = [];
  let mode = null; // null until a header is seen
  let titleDone = !!titleHint;
  const meta = { servings: '', prep_time: null, cook_time: null };
  if (titleHint) out.push({ text: titleHint, kind: 'title' });

  for (let idx = 0; idx < lines.length; idx++) {
    const { text: t, afterGap, blockKind } = lines[idx];
    // the reader told us which line was set in the biggest type
    if (knownTitle && (norm(t) === norm(knownTitle) || (norm(knownTitle).length > 8 && norm(t).startsWith(norm(knownTitle))))) {
      out.forEach((l) => { if (l.kind === 'title' || (l.text.length < 40 && !/[a-z]/.test(l.text) && l.kind !== 'skip')) { l.kind = 'skip'; l.why = 'label'; } });
      out.push({ text: t, kind: 'title' }); titleDone = true; continue;
    }
    if (H_ING.test(t)) { mode = 'ingredient'; out.push({ text: t, kind: 'skip', why: 'heading' }); continue; }
    if (H_STEP.test(t)) { mode = 'step'; out.push({ text: t, kind: 'skip', why: 'heading' }); continue; }
    if (H_NOTE.test(t)) { mode = 'note'; out.push({ text: t, kind: 'skip', why: 'heading' }); continue; }
    const ms = t.match(META_SERVES);
    if (ms && t.length < 50) { meta.servings = ms[1].replace(/\s*(people|servings|portions)\.?$/i, '').trim(); out.push({ text: t, kind: 'skip', why: 'servings' }); continue; }
    const mt = t.match(META_TIME);
    // "Bake 60 minutes, until golden" is a step, not a bake time
    if (mt && t.length < 50 && parseDuration(mt[2]) && (/time|prep|total|active/i.test(t.slice(0, 20)) || /^[\s\d\-–to½/.:]+(min(ute)?s?|hours?|hrs?)\.?\s*$/i.test(mt[2]))) {
      const mins = parseDuration(mt[2]);
      if (/^prep|^active/i.test(mt[1])) meta.prep_time = mins; else if (/^total/i.test(mt[1])) meta.total = mins; else meta.cook_time = mins;
      out.push({ text: t, kind: 'skip', why: 'time' }); continue;
    }
    if (/^(page\s*)?\d{1,3}$/i.test(t)) { out.push({ text: t, kind: 'skip', why: 'page number' }); continue; }

    if (!titleDone && / · /.test(t) && t.length < 50) { out.push({ text: t, kind: 'skip', why: 'label' }); continue; }
    if (!titleDone) {
      if (t.length <= 70 && !/^\d/.test(t) && /[a-z]/i.test(t) && !looksLikeStep(t)) {
        out.push({ text: t, kind: 'title' }); titleDone = true; continue;
      }
    }

    let kind;
    if (mode === 'ingredient') {
      // An ingredients block ends when we clearly hit a step paragraph
      kind = looksLikeStep(t) && !/^\d+(?:\s+\d\/\d|\/\d)?\s+[a-z]/i.test(t) ? 'step' : 'ingredient';
      if (kind === 'step') mode = 'step';
    } else if (mode === 'step') kind = 'step';
    else if (mode === 'note') kind = 'note';
    else if (blockKind) kind = blockKind;
    else kind = looksLikeIngredient(t) ? 'ingredient' : looksLikeStep(t) ? 'step' : (out.length < 3 ? 'note' : 'step');

    // Continuation lines: lowercase start, no amount -> join with previous of same kind
    const prev = out[out.length - 1];
    if (prev && !afterGap && prev.kind === kind) {
      const continues = (prev.text.split('(').length > prev.text.split(')').length) || /[,(\-–]$|\b(and|or|of|plus|into|cut|for|about|to)$/i.test(prev.text) || /^(\(|and |or |plus |to taste|chopped|diced|minced|sliced|cut |peeled|softened|melted|at room|finely|roughly|thinly|for |divided|optional|drained|rinsed|beaten|grated|halved|quartered)/i.test(t);
      if (kind === 'ingredient' && /^[a-z(]/.test(t) && !/^\d/.test(t) && !isHeadingLine(prev.text) && continues) { prev.text += ' ' + t; continue; }
      if (kind === 'step' && !STEP_NUM.test(t) && !/[.!?:]$/.test(prev.text)) { prev.text += ' ' + t; continue; }
      if (kind === 'step' && !STEP_NUM.test(t) && /^[a-z]/.test(t)) { prev.text += ' ' + t; continue; }
      if (kind === 'note') { prev.text += ' ' + t; continue; }
    }
    out.push({ text: t, kind });
  }
  tidySteps(out);
  if (meta.total && !meta.cook_time) meta.cook_time = Math.max(0, meta.total - (meta.prep_time || 0)) || meta.total;
  return { lines: out, meta };
}

const SMALL = new Set(['a', 'an', 'and', 'or', 'the', 'of', 'with', 'in', 'on', 'for', 'to', 'de', 'la']);
export function titleCase(s) {
  return s.toLowerCase().replace(/\S+/g, (w, i) => (i > 0 && SMALL.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)));
}

// Numbered steps: a bare "4" joins the text after it, and when steps are
// numbered, un-numbered lines belong to the step above.
function tidySteps(out) {
  for (let i = 0; i < out.length - 1; i++) {
    if (out[i].kind === 'step' && /^\d{1,2}[.)]?$/.test(out[i].text) && out[i + 1].kind === 'step') {
      out[i + 1].text = out[i].text.replace(/[.)]$/, '') + ' ' + out[i + 1].text; out.splice(i, 1); i--;
    }
  }
  const numbered = out.filter((l) => l.kind === 'step' && STEP_NUM_LOOSE.test(l.text)).length;
  if (numbered >= 2) {
    // a paragraph before the first numbered step (and before the ingredients) is an introduction
    const first = out.findIndex((l) => l.kind === 'step' && STEP_NUM_LOOSE.test(l.text));
    const firstIng = out.findIndex((l) => l.kind === 'ingredient');
    for (let i = 0; i < first; i++) if (out[i].kind === 'step' && (firstIng < 0 || i < firstIng)) out[i].kind = 'note';
    for (let i = 1; i < out.length; i++) {
      const prev = out[i - 1];
      if (out[i].kind === 'step' && prev.kind === 'step' && !STEP_NUM_LOOSE.test(out[i].text)) { prev.text += ' ' + out[i].text; out.splice(i, 1); i--; }
    }
  }
}

export function linesToRecipe(lines, meta = {}) {
  let title = lines.filter((l) => l.kind === 'title').map((l) => l.text).join(' ').trim();
  if (/[A-Z]{3}/.test(title) && title === title.toUpperCase()) title = titleCase(title);
  const ingredients = lines.filter((l) => l.kind === 'ingredient').map((l) => parseIngredient(l.text)).filter(Boolean);
  const steps = lines.filter((l) => l.kind === 'step').map((l) => l.text.replace(STEP_NUM, '').replace(STEP_NUM_LOOSE, '').trim()).filter(Boolean);
  const notes = lines.filter((l) => l.kind === 'note').map((l) => l.text).reduce((acc, t) => (acc && !/[.!?:]$/.test(acc) && /^[a-z]/.test(t) ? acc + ' ' + t : acc ? acc + '\n' + t : t), '');
  return {
    title: title || 'Untitled recipe', ingredients, steps, notes,
    author: meta.author || '', servings: meta.servings || '', prep_time: meta.prep_time || null, cook_time: meta.cook_time || null,
  };
}

// Editor helpers ---------------------------------------------------------
export function stepsFromText(text) {
  const t = String(text).replace(/\r/g, '').trim();
  if (!t) return [];
  let parts = /\n\s*\n/.test(t) ? t.split(/\n\s*\n/) : t.split('\n');
  return parts.map((p) => p.replace(/\s*\n\s*/g, ' ').replace(STEP_NUM, '').trim()).filter(Boolean);
}
export function stepsToText(steps) { return (steps || []).join('\n\n'); }

// Join hard-wrapped lines into paragraphs (sentence-aware)
export function joinWrappedLines(text) {
  const lines = String(text).replace(/\r/g, '').split('\n');
  const out = [];
  for (const raw of lines) {
    const l = raw.trim();
    if (!l) { if (out.length && out[out.length - 1] !== '') out.push(''); continue; }
    const prev = out[out.length - 1];
    if (prev && prev !== '' && !/[.!?:]$/.test(prev) && !STEP_NUM.test(l)) out[out.length - 1] = prev + ' ' + l;
    else { if (prev && prev !== '' && (STEP_NUM.test(l) || /[.!?:]$/.test(prev))) out.push(''); out.push(l); }
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function cleanIngredientText(text) {
  return String(text).split('\n').map((l) => cleanOcrLine(l)).filter((l) => l.length > 0).join('\n');
}
