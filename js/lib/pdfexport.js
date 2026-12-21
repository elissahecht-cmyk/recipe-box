// Typeset recipes into a print-ready PDF, entirely on the device (pdf-lib).
// Single recipe: one clean page (type shrinks a touch to fit if needed).
// Several recipes: a little cookbook — cover, contents, category dividers.
import { CAT_ICONS, UI_ICONS } from '../icons.js';
import { getImageBlob, isLocalImage } from '../store.js';
import { prettyAmount, formatMinutes, domainOf } from './format.js';
import { fileToJpeg } from './image.js';

let libP;
// Load the PDF tools and fonts ahead of time (the app does this when it's idle),
// so the first Print doesn't wait for them.
export function warmPdf() { return libs().catch(() => {}); }
async function libs() {
  if (!libP) {
    libP = (async () => {
      const base = document.baseURI;
      const lib = await import(new URL('vendor/pdf-lib/pdf-lib.esm.min.js', base).href);
      if (!window.fontkit) {
        await new Promise((res, rej) => { const s = document.createElement('script'); s.src = new URL('vendor/pdf-lib/fontkit.umd.min.js', base).href; s.onload = res; s.onerror = () => rej(new Error('Could not load the PDF fonts')); document.head.appendChild(s); });
      }
      const f = (n) => fetch(new URL('fonts/' + n, base).href).then((r) => { if (!r.ok) throw new Error('Missing font ' + n); return r.arrayBuffer(); });
      const [display, displayIt, body, bodyIt, bodyBold] = await Promise.all([
        f('Fraunces_600SemiBold.ttf'), f('Fraunces_400Regular_Italic.ttf'), f('SourceSerif4_400Regular.ttf'), f('SourceSerif4_400Regular_Italic.ttf'), f('SourceSerif4_600SemiBold.ttf'),
      ]);
      return { lib, fontBytes: { display, displayIt, body, bodyIt, bodyBold } };
    })().catch((e) => { libP = null; throw e; });
  }
  return libP;
}

const PAPER = { letter: [612, 792], a4: [595.28, 841.89] };
const INK = [0.16, 0.13, 0.11], MUTED = [0.44, 0.39, 0.35], RULE = [0.84, 0.8, 0.74];

function hexRgb(hex, darken = 0.12) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => (v / 255) * (1 - darken));
  return c;
}
const clean = (s) => String(s ?? '').replace(/\p{Extended_Pictographic}/gu, '').replace(/[\u200b-\u200d\ufe0f]/g, '').replace(/\t/g, ' ');

function wrap(text, font, size, width) {
  const out = [];
  for (const para of clean(text).split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    let line = '';
    for (let w of words) {
      const test = line ? line + ' ' + w : w;
      if (font.widthOfTextAtSize(test, size) <= width) { line = test; continue; }
      if (line) out.push(line);
      // very long word: hard-break it
      while (font.widthOfTextAtSize(w, size) > width && w.length > 1) {
        let k = w.length - 1;
        while (k > 1 && font.widthOfTextAtSize(w.slice(0, k), size) > width) k--;
        out.push(w.slice(0, k)); w = w.slice(k);
      }
      line = w;
    }
    out.push(line);
  }
  return out;
}

// Photos are shrunk for print (a 2-inch-wide photo needs ~600 px, not 1400) and the
// shrunk copy is kept, so printing the same recipe again doesn't redo the work.
const heroCache = new Map();
function heroJpeg(ref) {
  if (!heroCache.has(ref)) {
    heroCache.set(ref, (async () => {
      try {
        let blob = null;
        if (isLocalImage(ref)) blob = await getImageBlob(ref);
        else if (ref) {
          // a photo still on its website: don't let a slow site hold up printing
          const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 3000);
          try { const r = await fetch(ref, { mode: 'cors', signal: ctl.signal }); if (r.ok) blob = await r.blob(); } finally { clearTimeout(t); }
        }
        if (!blob) return null;
        const jpg = await fileToJpeg(blob, 640, 0.74);
        return new Uint8Array(await jpg.arrayBuffer());
      } catch { heroCache.delete(ref); return null; }
    })());
    if (heroCache.size > 60) heroCache.delete(heroCache.keys().next().value);
  }
  return heroCache.get(ref);
}

// Measuring text is the slow part of laying out a page (every word, every line).
// Widths are summed from a per-letter table instead: within about 1% (kerning
// is left out), so lines are allowed 1% less room to be safe.
function fastWidths(font) {
  const orig = font.widthOfTextAtSize.bind(font);
  const table = new Map();
  font.widthOfTextAtSize = (text, size) => {
    let w = 0;
    for (const ch of String(text)) {
      let c = table.get(ch);
      if (c === undefined) { c = orig(ch, 1000) / 1000; table.set(ch, c); }
      w += c;
    }
    return w * size * 1.01;
  };
  return font;
}
const breathe = () => new Promise((r) => setTimeout(r, 0)); // let the screen update between recipes

// ---------------------------------------------------------------------------
// plain: just the recipes, each starting on a fresh page (for printing) — no cover, contents or dividers
export async function makePdf({ recipes, categories, title = 'My Recipes', subtitle = '', includePhotos = true, paper = 'letter', dividers = true, plain = false, onProgress, signal }) {
  const stop = () => { if (signal?.aborted) throw Object.assign(new Error('Stopped'), { name: 'AbortError' }); };
  onProgress?.('Loading the print tools…', 0.02);
  const { lib, fontBytes } = await libs();
  stop();
  const { PDFDocument, rgb, LineCapStyle } = lib;
  const doc = await PDFDocument.create();
  doc.registerFontkit(window.fontkit);
  const F = {
    display: fastWidths(await doc.embedFont(fontBytes.display, { subset: true })),
    displayIt: fastWidths(await doc.embedFont(fontBytes.displayIt, { subset: true })),
    body: fastWidths(await doc.embedFont(fontBytes.body, { subset: true })),
    bodyIt: fastWidths(await doc.embedFont(fontBytes.bodyIt, { subset: true })),
    bold: fastWidths(await doc.embedFont(fontBytes.bodyBold, { subset: true })),
  };
  const [PW, PH] = PAPER[paper] || PAPER.letter;
  const M = { l: 62, r: 62, t: 64, b: 66 };
  const CW = PW - M.l - M.r;
  const col = (c) => rgb(c[0], c[1], c[2]);
  const catById = Object.fromEntries(categories.map((c) => [c.id, c]));
  const catFor = (r) => catById[r.category] || { id: 'none', name: 'Other', icon: 'bowl', color: '#8C6A4F', subcategories: [] };
  const single = recipes.length === 1;

  // Embed photos up front
  const heroes = {};
  const withPhoto = includePhotos ? recipes.filter((r) => r.hero_image) : [];
  for (let i = 0; i < withPhoto.length; i++) {
    const r = withPhoto[i];
    stop();
    onProgress?.(`Shrinking photo ${i + 1} of ${withPhoto.length} for print…`, 0.05 + (i / withPhoto.length) * 0.3);
    const bytes = await heroJpeg(r.hero_image);
    if (bytes) { try { heroes[r.id] = await doc.embedJpg(bytes); } catch {} }
  }
  const base = withPhoto.length ? 0.35 : 0.05;

  // ---- drawing helpers working on "ops" so we can measure before drawing ----
  const tracked = (page, text, x, y, size, font, color, track = 1.4) => {
    let cx = x;
    const c = Array.isArray(color) ? col(color) : color;
    for (const ch of clean(text)) { page.drawText(ch, { x: cx, y, size, font, color: c }); cx += font.widthOfTextAtSize(ch, size) + track; }
    return cx - x;
  };
  const trackedWidth = (text, size, font, track = 1.4) => [...clean(text)].reduce((w, ch) => w + font.widthOfTextAtSize(ch, size) + track, 0);
  const icon = (page, name, x, yTop, sizePt, color, width = 1.5) => {
    const d = CAT_ICONS[name] || UI_ICONS[name] || CAT_ICONS.bowl;
    const s = sizePt / 24;
    page.drawSvgPath(d, { x, y: yTop, scale: s, borderColor: col(color), borderWidth: width / s, borderLineCap: LineCapStyle?.Round });
  };

  // Lay out one recipe; returns an array of pages, each an array of draw functions.
  function layoutRecipe(r, k = 1) {
    const cat = catFor(r);
    const accent = hexRgb(cat.color);
    const sub = cat.subcategories?.find((s) => s.id === r.subcategory)?.name;
    const pages = [[]];
    const at = (pi) => { while (pages.length <= pi) pages.push([]); return pages[pi]; };
    const top = PH - M.t;
    let y = top;
    const ops0 = pages[0];

    // Header
    const label = (cat.name + (sub ? '  ·  ' + sub : '')).toUpperCase();
    ops0.push((p) => { icon(p, cat.icon, M.l, y0Label + 10, 12, accent, 1.3); tracked(p, label, M.l + 17, y0Label, 8.2, F.bold, accent, 1.3); });
    const y0Label = y - 8;
    y -= 22;
    let tSize = 25 * k;
    let tLines = wrap(r.title, F.display, tSize, CW);
    if (tLines.length > 2) { tSize = 21 * k; tLines = wrap(r.title, F.display, tSize, CW); }
    for (const line of tLines) { y -= tSize * 1.05; const yy = y; ops0.push((p) => p.drawText(line, { x: M.l, y: yy, size: tSize, font: F.display, color: col(INK) })); }
    const meta = [r.servings && `Serves ${r.servings}`, r.prep_time && `Prep ${formatMinutes(r.prep_time)}`, r.cook_time && `Cook ${formatMinutes(r.cook_time)}`].filter(Boolean).join('   ·   ');
    if (meta) { y -= 17 * k; const yy = y; ops0.push((p) => p.drawText(meta, { x: M.l, y: yy, size: 10 * k, font: F.bodyIt, color: col(MUTED) })); }
    y -= 12;
    const ruleY = y;
    ops0.push((p) => p.drawLine({ start: { x: M.l, y: ruleY }, end: { x: PW - M.r, y: ruleY }, thickness: 0.8, color: col(RULE) }));
    y -= 20;
    const bodyTop = y;

    // Column flow helpers
    const leftW = Math.round(CW * 0.34), gut = 24, rightX = M.l + leftW + gut, rightW = CW - leftW - gut;
    const contTop = top - 26;
    const contHeader = new Set();
    const ensureCont = (pi) => {
      if (pi === 0 || contHeader.has(pi)) return;
      contHeader.add(pi);
      at(pi).push((p) => p.drawText(clean(r.title) + ' (continued)', { x: M.l, y: top - 8, size: 10, font: F.displayIt, color: col(MUTED) }));
    };
    function flow(x, w) {
      const st = { pi: 0, y: bodyTop };
      return {
        st,
        need(h) { if (st.y - h < M.b + 8) { st.pi++; st.y = contTop; ensureCont(st.pi); } },
        push(fn) { const pi = st.pi; at(pi).push(fn); },
        x, w,
      };
    }
    const L = flow(M.l, leftW), R = flow(rightX, rightW);
    const sectionLabel = (fl, text) => {
      fl.need(26);
      const yy = fl.st.y - 9;
      fl.push((p) => tracked(p, text, fl.x, yy, 8.4, F.bold, accent, 1.5));
      fl.st.y -= 22;
    };

    // Photo (left column)
    const hero = heroes[r.id];
    if (hero) {
      const h = Math.min(leftW * 0.82, (hero.height / hero.width) * leftW);
      L.need(h + 16);
      const yy = L.st.y - h;
      const imgH = h, scale = Math.max(leftW / hero.width, imgH / hero.height);
      L.push((p) => {
        // crop to box by drawing scaled image centered and masking via a clip rectangle
        p.pushOperators(lib.pushGraphicsState(), lib.rectangle(M.l, yy, leftW, imgH), lib.clip(), lib.endPath());
        p.drawImage(hero, { x: M.l + (leftW - hero.width * scale) / 2, y: yy + (imgH - hero.height * scale) / 2, width: hero.width * scale, height: hero.height * scale });
        p.pushOperators(lib.popGraphicsState());
      });
      L.st.y -= h + 18;
    }

    // Ingredients
    const iSize = 10 * k, iLead = iSize * 1.36;
    sectionLabel(L, 'INGREDIENTS');
    for (const ing of r.ingredients || []) {
      if (ing.heading) {
        const lines = wrap(ing.item.replace(/:$/, ''), F.displayIt, iSize + 1, leftW);
        L.need(lines.length * iLead + 8);
        L.st.y -= 4;
        for (const line of lines) { L.st.y -= iLead; const yy = L.st.y; L.push((p) => p.drawText(line, { x: L.x, y: yy, size: iSize + 1, font: F.displayIt, color: col(MUTED) })); }
        L.st.y -= 3;
        continue;
      }
      const amt = [prettyAmount(ing.amount), ing.unit].filter(Boolean).join(' ');
      const amtW = amt ? F.bold.widthOfTextAtSize(amt + ' ', iSize) : 0;
      // first line shares space with the bold amount
      const words = clean(ing.item);
      const firstLines = wrap(words, F.body, iSize, leftW - amtW);
      const first = firstLines[0] || '';
      const rest = wrap(words.slice(first.length).trim(), F.body, iSize, leftW - 8).filter(Boolean);
      const h = (1 + rest.length) * iLead + 4;
      L.need(h);
      L.st.y -= iLead; let yy = L.st.y;
      L.push((p) => { if (amt) p.drawText(amt, { x: L.x, y: yy, size: iSize, font: F.bold, color: col(accent) }); p.drawText(first, { x: L.x + amtW, y: yy, size: iSize, font: F.body, color: col(INK) }); });
      for (const line of rest) { L.st.y -= iLead; const y2 = L.st.y; L.push((p) => p.drawText(line, { x: L.x + 8, y: y2, size: iSize, font: F.body, color: col(INK) })); }
      L.st.y -= 4;
    }

    // Method
    const sSize = 10.6 * k, sLead = sSize * 1.42, numW = 20;
    sectionLabel(R, 'METHOD');
    let n = 0;
    for (const step of r.steps || []) {
      const head = /:$/.test(step.trim()) && step.length < 60;
      if (head) {
        R.need(sLead + 10); R.st.y -= sLead + 2; const yy = R.st.y;
        R.push((p) => p.drawText(clean(step.replace(/:$/, '')), { x: R.x, y: yy, size: sSize + 1.5, font: F.displayIt, color: col(MUTED) }));
        R.st.y -= 4; continue;
      }
      n++;
      const lines = wrap(step, F.body, sSize, rightW - numW);
      // allow a long step to break across pages line by line
      R.need(sLead * Math.min(lines.length, 3));
      const num = String(n);
      lines.forEach((line, li) => {
        R.need(sLead);
        R.st.y -= sLead; const yy = R.st.y;
        R.push((p) => {
          if (li === 0) p.drawText(num, { x: R.x, y: yy, size: sSize + 2, font: F.display, color: col(accent) });
          p.drawText(line, { x: R.x + numW, y: yy, size: sSize, font: F.body, color: col(INK) });
        });
      });
      R.st.y -= 7 * k;
    }

    // Notes (right column, under the steps)
    if (r.notes?.trim()) {
      R.st.y -= 6;
      sectionLabel(R, 'NOTES');
      for (const line of wrap(r.notes, F.bodyIt, sSize - 0.5, rightW)) {
        R.need(sLead); R.st.y -= sLead; const yy = R.st.y;
        R.push((p) => p.drawText(line, { x: R.x, y: yy, size: sSize - 0.5, font: F.bodyIt, color: col(INK) }));
      }
    }
    return { pages, source: r.source_url ? domainOf(r.source_url) : r.source === 'photo' ? 'From a scanned page' : '' };
  }

  const footer = (p, left, num) => {
    p.drawLine({ start: { x: M.l, y: M.b - 22 }, end: { x: PW - M.r, y: M.b - 22 }, thickness: 0.5, color: col(RULE) });
    if (left) p.drawText(clean(left).slice(0, 90), { x: M.l, y: M.b - 36, size: 8, font: F.bodyIt, color: col(MUTED) });
    if (num != null) { const s = String(num); p.drawText(s, { x: PW - M.r - F.body.widthOfTextAtSize(s, 9), y: M.b - 36, size: 9, font: F.body, color: col(MUTED) }); }
  };

  // ---- single recipe: shrink to fit one page if we can ----
  if (single || plain) {
    for (let n = 0; n < recipes.length; n++) {
      const r = recipes[n];
      stop();
      onProgress?.(recipes.length > 1 ? `Laying out recipe ${n + 1} of ${recipes.length}…` : 'Laying out the page…', base + (n / recipes.length) * (0.92 - base));
      if (n) await breathe();
      let lay = layoutRecipe(r, 1);
      for (let k = 0.96; lay.pages.length > 1 && k >= 0.8; k -= 0.04) lay = layoutRecipe(r, k);
      lay.pages.forEach((ops, i) => {
        const p = doc.addPage([PW, PH]);
        ops.forEach((fn) => fn(p));
        footer(p, lay.source, lay.pages.length > 1 ? `${i + 1} / ${lay.pages.length}` : null);
      });
    }
    doc.setTitle(clean(single ? recipes[0].title : title));
  } else {
    // ---- cookbook ----
    onProgress?.('Laying out pages…', base);
    const groups = categories.map((c) => ({ c, items: recipes.filter((r) => r.category === c.id) })).filter((g) => g.items.length);
    const orphans = recipes.filter((r) => !catById[r.category]);
    if (orphans.length) groups.push({ c: catFor(orphans[0]), items: orphans });
    const layouts = new Map();
    for (let n = 0; n < recipes.length; n++) {
      stop();
      if (n % 4 === 0) { onProgress?.(`Measuring recipe ${n + 1} of ${recipes.length}…`, base + (n / recipes.length) * 0.25); await breathe(); }
      layouts.set(recipes[n].id, layoutRecipe(recipes[n], 1));
    }
    const base2 = base + 0.25;

    // contents pages needed
    const tocLineH = 18, tocGroupH = 34, tocStart = PH - M.t - 70, tocBottom = M.b + 10;
    let tocPages = 1, ty = tocStart;
    for (const g of groups) {
      if (ty - tocGroupH - tocLineH < tocBottom) { tocPages++; ty = PH - M.t; }
      ty -= tocGroupH;
      for (const _ of g.items) { if (ty - tocLineH < tocBottom) { tocPages++; ty = PH - M.t; } ty -= tocLineH; }
    }
    // assign page numbers (cover = no number; contents start at 2)
    let pageNo = 1 + tocPages + 1;
    const startPage = new Map(), dividerPage = new Map();
    const useDividers = dividers && groups.length > 1;
    for (const g of groups) {
      if (useDividers) { dividerPage.set(g.c.id, pageNo); pageNo++; }
      for (const r of g.items) { startPage.set(r.id, pageNo); pageNo += layouts.get(r.id).pages.length; }
    }

    // Cover
    const cover = doc.addPage([PW, PH]);
    const cats = groups.map((g) => g.c).slice(0, 7);
    const iconSize = 26, gap = 16, rowW = cats.length * iconSize + (cats.length - 1) * gap;
    cats.forEach((c, i) => icon(cover, c.icon, (PW - rowW) / 2 + i * (iconSize + gap), PH * 0.66, iconSize, hexRgb(c.color), 1.6));
    let cy = PH * 0.58;
    cover.drawLine({ start: { x: PW / 2 - 40, y: cy + 14 }, end: { x: PW / 2 + 40, y: cy + 14 }, thickness: 1, color: col(hexRgb('#C8553D')) });
    const tLines = wrap(title || 'My Recipes', F.display, 40, CW - 40);
    for (const line of tLines) {
      cy -= 46;
      cover.drawText(line, { x: (PW - F.display.widthOfTextAtSize(line, 40)) / 2, y: cy, size: 40, font: F.display, color: col(INK) });
    }
    if (subtitle) for (const line of wrap(subtitle, F.displayIt, 15, CW - 60)) { cy -= 24; cover.drawText(line, { x: (PW - F.displayIt.widthOfTextAtSize(line, 15)) / 2, y: cy, size: 15, font: F.displayIt, color: col(MUTED) }); }
    cy -= 26;
    cover.drawLine({ start: { x: PW / 2 - 40, y: cy }, end: { x: PW / 2 + 40, y: cy }, thickness: 1, color: col(hexRgb('#C8553D')) });
    const foot = `${recipes.length} recipes  ·  ${new Date().toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}`;
    cover.drawText(foot, { x: (PW - F.bodyIt.widthOfTextAtSize(foot, 11)) / 2, y: M.b + 10, size: 11, font: F.bodyIt, color: col(MUTED) });

    // Contents
    let toc = doc.addPage([PW, PH]), tocNo = 2;
    toc.drawText('Contents', { x: M.l, y: PH - M.t - 30, size: 30, font: F.display, color: col(INK) });
    ty = tocStart;
    const newToc = () => { footer(toc, title, tocNo); toc = doc.addPage([PW, PH]); tocNo++; ty = PH - M.t; };
    for (const g of groups) {
      if (ty - tocGroupH - tocLineH < tocBottom) newToc();
      ty -= tocGroupH;
      const ac = hexRgb(g.c.color);
      icon(toc, g.c.icon, M.l, ty + 15, 15, ac, 1.4);
      toc.drawText(clean(g.c.name), { x: M.l + 22, y: ty + 2, size: 14, font: F.display, color: col(ac) });
      for (const r of g.items) {
        if (ty - tocLineH < tocBottom) newToc();
        ty -= tocLineH;
        const num = String(startPage.get(r.id));
        const numW = F.body.widthOfTextAtSize(num, 10.5);
        let t = clean(r.title);
        const maxW = CW - 22 - numW - 40;
        while (F.body.widthOfTextAtSize(t, 10.5) > maxW && t.length > 4) t = t.slice(0, -2).trimEnd() + '…';
        const tx = M.l + 22;
        toc.drawText(t, { x: tx, y: ty, size: 10.5, font: F.body, color: col(INK) });
        if (r.is_favorite) toc.drawSvgPath(UI_ICONS.heart, { x: tx + F.body.widthOfTextAtSize(t, 10.5) + 4, y: ty + 8.5, scale: 0.36, color: col(hexRgb('#E2475A', 0)), borderWidth: 0 });
        // dotted leader
        const start = tx + F.body.widthOfTextAtSize(t, 10.5) + (r.is_favorite ? 16 : 6), end = PW - M.r - numW - 6;
        for (let x = start; x < end; x += 4.5) toc.drawCircle({ x, y: ty + 2.5, size: 0.45, color: col(RULE) });
        toc.drawText(num, { x: PW - M.r - numW, y: ty, size: 10.5, font: F.body, color: col(MUTED) });
      }
    }
    footer(toc, title, tocNo);

    // Dividers and recipes
    let done = 0;
    for (const g of groups) {
      if (useDividers) {
        const p = doc.addPage([PW, PH]);
        const ac = hexRgb(g.c.color);
        icon(p, g.c.icon, PW / 2 - 36, PH * 0.6 + 100, 72, ac, 1.8);
        const name = clean(g.c.name);
        p.drawText(name, { x: (PW - F.display.widthOfTextAtSize(name, 38)) / 2, y: PH * 0.6 - 30, size: 38, font: F.display, color: col(INK) });
        const cnt = `${g.items.length} recipe${g.items.length === 1 ? '' : 's'}`;
        p.drawText(cnt, { x: (PW - F.bodyIt.widthOfTextAtSize(cnt, 12)) / 2, y: PH * 0.6 - 56, size: 12, font: F.bodyIt, color: col(MUTED) });
        p.drawLine({ start: { x: PW / 2 - 30, y: PH * 0.6 - 72 }, end: { x: PW / 2 + 30, y: PH * 0.6 - 72 }, thickness: 1, color: col(ac) });
        footer(p, title, dividerPage.get(g.c.id));
      }
      for (const r of g.items) {
        stop();
        onProgress?.(`Laying out recipe ${++done} of ${recipes.length}…`, base2 + (done / recipes.length) * (0.92 - base2));
        if (done % 2 === 0) await breathe();
        const lay = layouts.get(r.id);
        const first = startPage.get(r.id);
        lay.pages.forEach((ops, i) => {
          const p = doc.addPage([PW, PH]);
          ops.forEach((fn) => fn(p));
          footer(p, `${title}${lay.source ? '  ·  ' + lay.source : ''}`, first + i);
        });
      }
    }
    doc.setTitle(clean(title));
    if (subtitle) doc.setSubject(clean(subtitle));
  }
  doc.setCreator('Recipe Box');
  doc.setProducer('Recipe Box (on-device)');
  onProgress?.('Finishing the PDF…', 0.94);
  await breathe();
  const bytes = await doc.save({ objectsPerTick: 25 });
  return new Blob([bytes], { type: 'application/pdf' });
}
