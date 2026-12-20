// Read a recipe out of a web page's HTML.
// 1) schema.org Recipe in JSON-LD (most recipe sites)  2) schema.org microdata
// 3) common recipe-plugin markup  4) generic "Ingredients"/"Instructions" headings.
import { parseIngredient, parseDuration, cleanText } from './format.js';

const asArray = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);
const isRecipeType = (t) => asArray(t).some((x) => String(x).toLowerCase() === 'recipe' || String(x).endsWith('/Recipe'));

function findRecipeNode(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 8) return null;
  if (Array.isArray(node)) { for (const n of node) { const r = findRecipeNode(n, depth + 1); if (r) return r; } return null; }
  if (isRecipeType(node['@type'])) return node;
  for (const k of ['@graph', 'mainEntity', 'mainEntityOfPage', 'itemListElement', 'item', 'hasPart']) {
    const r = findRecipeNode(node[k], depth + 1); if (r) return r;
  }
  return null;
}

function parseJsonLoose(text) {
  try { return JSON.parse(text); } catch {}
  try { return JSON.parse(text.replace(/[\u0000-\u001f]+/g, ' ')); } catch {}
  try { return JSON.parse(text.trim().replace(/;\s*$/, '').replace(/,\s*([}\]])/g, '$1')); } catch {}
  return null;
}

function imageFrom(img, base) {
  const list = asArray(img).map((i) => (typeof i === 'string' ? { url: i } : { url: i?.url || i?.contentUrl || i?.['@id'], w: +i?.width || 0 }));
  const good = list.filter((x) => x.url && /^(https?:)?\/\//.test(abs(x.url, base)));
  good.sort((a, b) => (b.w || 0) - (a.w || 0));
  return good[0] ? abs(good[0].url, base) : '';
}
function abs(u, base) { try { return new URL(u, base).href; } catch { return u; } }

function stepsFrom(ins) {
  const out = [];
  const walk = (x) => {
    if (x == null) return;
    if (typeof x === 'string') {
      const t = cleanText(x);
      // one big string: split on line breaks or numbered steps
      const parts = t.split(/\n+|(?:^|\s)(?=\d{1,2}[.)]\s+[A-Z])/).map((s) => s.replace(/^\d{1,2}[.)]\s+/, '').trim()).filter(Boolean);
      out.push(...parts);
      return;
    }
    if (Array.isArray(x)) { x.forEach(walk); return; }
    const type = asArray(x['@type']).join(' ');
    if (/HowToSection/i.test(type) || (x.itemListElement && !x.text)) {
      if (x.name) out.push(cleanText(x.name).replace(/:?$/, ':'));
      walk(x.itemListElement);
      return;
    }
    const t = cleanText(x.text || x.description || x.name || '');
    if (t) out.push(t);
  };
  walk(ins);
  return out.filter((s, i, a) => s && !(i > 0 && s === a[i - 1]));
}

function yieldFrom(y) {
  const vals = asArray(y).map((v) => String(v).trim()).filter(Boolean);
  // Prefer something like "4 servings" over a bare "4"
  const v = vals.find((s) => /[a-z]/i.test(s)) || vals[0] || '';
  return v.replace(/^(serves|servings?|yield|makes)[:\s]*/i, '').replace(/\s*servings?$/i, '').trim();
}

function fromLd(r, base) {
  const prep = parseDuration(r.prepTime), cook = parseDuration(r.cookTime), total = parseDuration(r.totalTime);
  const keywords = [...asArray(r.keywords).flatMap((k) => String(k).split(',')), ...asArray(r.recipeCategory), ...asArray(r.recipeCuisine)].map((s) => cleanText(s).toLowerCase()).filter((s) => s && s.length < 25);
  return {
    title: cleanText(r.name || r.headline || ''),
    hero_url: imageFrom(r.image || r.thumbnailUrl, base),
    ingredients: asArray(r.recipeIngredient || r.ingredients).map((i) => parseIngredient(cleanText(i))).filter(Boolean),
    steps: stepsFrom(r.recipeInstructions),
    servings: yieldFrom(r.recipeYield),
    prep_time: prep, cook_time: cook || (total && total > (prep || 0) ? total - (prep || 0) : null),
    notes: '',
    _keywords: [...new Set(keywords)].join(' '),
    _suggestedTags: [...new Set(keywords)].slice(0, 6),
  };
}

function textOf(el) { return cleanText(el?.textContent || ''); }

function fromMicrodata(doc, base) {
  const root = doc.querySelector('[itemtype*="schema.org/Recipe" i]');
  if (!root) return null;
  const prop = (p) => root.querySelector(`[itemprop="${p}"]`);
  const all = (p) => [...root.querySelectorAll(`[itemprop="${p}"]`)];
  const img = prop('image');
  return {
    title: textOf(prop('name')) || prop('name')?.getAttribute('content') || '',
    hero_url: img ? abs(img.getAttribute('src') || img.getAttribute('content') || img.getAttribute('href') || '', base) : '',
    ingredients: [...all('recipeIngredient'), ...all('ingredients')].map((e) => parseIngredient(textOf(e))).filter(Boolean),
    steps: all('recipeInstructions').flatMap((e) => { const lis = e.querySelectorAll('li'); return lis.length ? [...lis].map(textOf) : textOf(e).split(/\n+/); }).filter(Boolean),
    servings: yieldFrom(textOf(prop('recipeYield')) || prop('recipeYield')?.getAttribute('content')),
    prep_time: parseDuration(prop('prepTime')?.getAttribute('content') || prop('prepTime')?.getAttribute('datetime')),
    cook_time: parseDuration(prop('cookTime')?.getAttribute('content') || prop('cookTime')?.getAttribute('datetime')),
  };
}

// Recipe plugins (WP Recipe Maker, Tasty, Mediavine Create…) and generic headings.
function fromHeuristics(doc) {
  const pick = (sels) => { for (const s of sels) { const els = [...doc.querySelectorAll(s)]; if (els.length) return els; } return []; };
  let ings = pick(['.wprm-recipe-ingredient', '.tasty-recipes-ingredients li', '.mv-create-ingredients li', '.recipe-ingredients li', '[class*="ingredient" i] li', '[id*="ingredient" i] li']).map(textOf);
  let steps = pick(['.wprm-recipe-instruction-text', '.tasty-recipes-instructions li', '.mv-create-instructions li', '.recipe-instructions li', '.recipe-directions li', '[class*="instruction" i] li', '[class*="direction" i] li', '[class*="method" i] li']).map(textOf);
  if (!ings.length || !steps.length) {
    const heads = [...doc.querySelectorAll('h1,h2,h3,h4,h5,strong,b,p')];
    const after = (re) => {
      const h = heads.find((e) => re.test(textOf(e)) && textOf(e).length < 40);
      if (!h) return [];
      let el = h.closest('h1,h2,h3,h4,h5,p') || h;
      for (let i = 0; i < 6 && el; i++) {
        el = el.nextElementSibling;
        if (!el) break;
        const lis = el.matches('ul,ol') ? el.querySelectorAll('li') : el.querySelectorAll('li');
        if (lis.length) return [...lis].map(textOf);
      }
      return [];
    };
    if (!ings.length) ings = after(/^ingredients?\b/i);
    if (!steps.length) steps = after(/^(instructions|directions|method|preparation|steps)\b/i);
  }
  return {
    ingredients: ings.filter(Boolean).map(parseIngredient).filter(Boolean),
    steps: steps.filter(Boolean),
  };
}

function meta(doc, name) {
  return doc.querySelector(`meta[property="${name}"], meta[name="${name}"]`)?.getAttribute('content') || '';
}

// Main entry. Returns a draft recipe, plus a `quality` hint.
export function parseRecipeHtml(htmlText, url) {
  const doc = new DOMParser().parseFromString(htmlText, 'text/html');
  const base = url || doc.querySelector('link[rel=canonical]')?.href || meta(doc, 'og:url') || undefined;
  let r = null, how = '';
  for (const s of doc.querySelectorAll('script[type="application/ld+json" i]')) {
    const data = parseJsonLoose(s.textContent || '');
    const node = findRecipeNode(data);
    if (node) { r = fromLd(node, base); how = 'structured'; break; }
  }
  if (!r || !r.ingredients.length) {
    const md = fromMicrodata(doc, base);
    if (md && md.ingredients.length) { r = { ...(r || {}), ...Object.fromEntries(Object.entries(md).filter(([, v]) => v && (!Array.isArray(v) || v.length))) }; how = 'microdata'; }
  }
  if (!r || !r.ingredients?.length || !r.steps?.length) {
    const h = fromHeuristics(doc);
    r = { ...(r || {}) };
    if (!r.ingredients?.length) r.ingredients = h.ingredients;
    if (!r.steps?.length) r.steps = h.steps;
    if (!how) how = 'guessed';
  }
  if (!r.title) {
    const t = cleanText(doc.querySelector('h1')?.textContent) || cleanText(meta(doc, 'og:title')) || cleanText(doc.title) || '';
    r.title = t.replace(/\s+[|–—]\s+[^|–—]{2,40}$/, '').trim() || t; // drop " | Site Name"
  }
  r.hero_url = r.hero_url || (meta(doc, 'og:image') ? abs(meta(doc, 'og:image'), base) : '');
  const found = (r.ingredients?.length || 0) + (r.steps?.length || 0);
  return {
    draft: {
      title: r.title, source: 'url', source_url: url || '', hero_url: r.hero_url || '',
      ingredients: r.ingredients || [], steps: r.steps || [], servings: r.servings || '',
      prep_time: r.prep_time || null, cook_time: r.cook_time || null, notes: r.notes || '',
      tags: [], _keywords: r._keywords || '', _suggestedTags: r._suggestedTags || [],
    },
    how, found,
    pageText: found ? '' : cleanText(doc.body?.innerText || doc.body?.textContent || '').slice(0, 20000),
  };
}

// ---------- print versions ----------
// Most food blogs use one of a few recipe-card plugins, and each has a plain
// print page: just the recipe, set out as title / Ingredients / Instructions /
// Notes. Links found on the page come first, then a guess from the address.
export function printCandidates(url, htmlText) {
  const out = [];
  const add = (u) => { try { const a = new URL(u, url).href; if (a !== url && !out.includes(a)) out.push(a); } catch {} };
  if (htmlText) {
    const doc = new DOMParser().parseFromString(htmlText, 'text/html');
    const sel = [
      'a.wprm-recipe-print', 'a[href*="/wprm_print/"]', // WP Recipe Maker
      'a.tasty-recipes-print-button', 'a[href*="/tasty-recipes/print"]', 'a.tasty-recipes-print-link', // Tasty Recipes
      'a.mv-create-print-button', 'a[href*="/mv-create/print"]', 'a[href*="mv_create_print"]', // Mediavine Create
      'a[href*="easyrecipe-print"]', 'a.zip-recipe-print', 'a[href*="print-recipe"]', 'a[href*="/print/"]',
    ].join(',');
    for (const a of doc.querySelectorAll(sel)) { const h = a.getAttribute('href'); if (h && !/^javascript:|^#/i.test(h)) add(h); }
    // WP Recipe Maker also writes the print link into a data attribute or script
    const m = htmlText.match(/https?:\\?\/\\?\/[^"'\s]+?\\?\/wprm_print\\?\/[^"'\s<]+/);
    if (m) add(m[0].replace(/\\\//g, '/'));
  }
  try {
    const u = new URL(url);
    const slug = u.pathname.split('/').filter(Boolean).pop();
    if (slug && !/wprm_print|print/i.test(u.pathname)) add(`${u.origin}/wprm_print/${slug}`);
  } catch {}
  return out;
}

// A page's readable text with its line breaks (headings, list items, paragraphs
// on their own lines), so the page reader can find the sections.
export function pageLines(htmlText) {
  const doc = new DOMParser().parseFromString(htmlText, 'text/html');
  doc.querySelectorAll('script,style,noscript,svg,iframe,template,nav,footer,header:not(.wprm-recipe-header),form,button,.wprm-recipe-rating,.tasty-recipes-ratings,.wprm-recipe-image,.wprm-call-to-action').forEach((e) => e.remove());
  const lines = []; let cur = '';
  const BLOCK = /^(P|DIV|LI|H[1-6]|TR|BR|SECTION|ARTICLE|UL|OL|DT|DD|TABLE|BLOCKQUOTE|HEADER|MAIN|FIGCAPTION)$/;
  const flush = () => { const t = cur.replace(/\s+/g, ' ').trim(); if (t) lines.push(t); cur = ''; };
  const walk = (n) => {
    if (n.nodeType === 3) { cur += n.nodeValue; return; }
    if (n.nodeType !== 1) return;
    const block = BLOCK.test(n.tagName);
    if (block) flush();
    if (n.tagName === 'LI') cur += '• ';
    if (/^H[1-6]$/.test(n.tagName) && lines.length) lines.push('');
    for (const c of n.childNodes) walk(c);
    if (block) flush();
  };
  walk(doc.body || doc.documentElement);
  return lines.join('\n').replace(/\n{3,}/g, '\n\n');
}
