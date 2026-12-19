// Reading PDFs on the device with pdf.js (served from this app's own folder).
let pdfjsP;
async function pdfjs() {
  if (!pdfjsP) {
    pdfjsP = import(new URL('vendor/pdfjs/pdf.min.mjs', document.baseURI).href).then((m) => {
      m.GlobalWorkerOptions.workerSrc = new URL('vendor/pdfjs/pdf.worker.min.mjs', document.baseURI).href;
      return m;
    });
  }
  return pdfjsP;
}

export async function openPdf(file) {
  const lib = await pdfjs();
  const data = new Uint8Array(await file.arrayBuffer());
  return lib.getDocument({ data, isEvalSupported: false, disableFontFace: false }).promise;
}

// Text layer of a page, rebuilt into lines (null if the page is a scan).
export async function pageText(doc, n) {
  const page = await doc.getPage(n);
  const tc = await page.getTextContent();
  const items = tc.items.filter((i) => 'str' in i);
  if (items.map((i) => i.str).join('').replace(/\s/g, '').length < 40) return null;
  // 1) group text pieces into rows by baseline
  const rows = [];
  for (const it of items) {
    if (!it.str.trim()) continue;
    const x = it.transform[4], y = it.transform[5], h = Math.abs(it.transform[3]) || 10;
    let row = rows.find((r) => Math.abs(r.y - y) < h * 0.5);
    if (!row) { row = { y, h, items: [] }; rows.push(row); }
    row.items.push({ x, w: it.width, s: it.str });
  }
  rows.sort((a, b) => b.y - a.y);
  // 2) split rows into fragments wherever there's a wide horizontal gap
  const frags = [];
  let gapStarts = [];
  for (const r of rows) {
    r.items.sort((a, b) => a.x - b.x);
    let cur = null;
    for (const it of r.items) {
      if (cur && it.x - cur.end > r.h * 1.6) { frags.push(cur); gapStarts.push(it.x); cur = null; }
      if (!cur) cur = { x: it.x, y: r.y, h: r.h, end: it.x + it.w, t: it.s };
      else { if (it.x - cur.end > r.h * 0.22 && !cur.t.endsWith(' ') && !it.s.startsWith(' ')) cur.t += ' '; cur.t += it.s; cur.end = it.x + it.w; }
    }
    if (cur) frags.push(cur);
  }
  // 3) two-column page? (many rows share a gap at a similar x) -> read left column, then right
  let split = null;
  if (gapStarts.length >= Math.max(3, rows.length * 0.2)) {
    gapStarts.sort((a, b) => a - b);
    split = gapStarts[Math.floor(gapStarts.length * 0.2)] - 4;
  }
  const cols = split == null ? [frags] : [frags.filter((f) => f.x < split), frags.filter((f) => f.x >= split)];
  const out = [];
  for (const col of cols) {
    col.sort((a, b) => b.y - a.y || a.x - b.x);
    let lastY = null, lastH = 10;
    for (const f of col) {
      if (lastY != null && lastY - f.y > lastH * 1.9) out.push(''); // paragraph gap
      out.push(f.t.trim());
      lastY = f.y; lastH = f.h;
    }
    out.push('');
  }
  return out.join('\n').trim();
}

// Render a page to a canvas (for OCR and for the "original photo")
export async function renderPage(doc, n, longSide = 2200) {
  const page = await doc.getPage(n);
  const vp1 = page.getViewport({ scale: 1 });
  const scale = Math.min(4, longSide / Math.max(vp1.width, vp1.height));
  const vp = page.getViewport({ scale });
  const c = document.createElement('canvas');
  c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return c;
}
