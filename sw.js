// Recipe Box service worker: makes the app work offline.
// Only this app's own files are cached. Requests to other sites (a recipe page
// you asked to import) pass straight through and are never stored.
const VERSION = 'rb-v12';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'css/app.css',
  'js/main.js', 'js/store.js', 'js/router.js', 'js/ui.js', 'js/icons.js', 'js/defaults.js', 'js/actions.js', 'js/drafts.js',
  'js/views/browse.js', 'js/views/recipe.js', 'js/views/editor.js', 'js/views/importUrl.js', 'js/views/importPhoto.js', 'js/views/more.js', 'js/views/exportSheet.js',
  'js/views/camera.js', 'js/views/subcats.js', 'js/views/printButton.js', 'js/views/importQueue.js', 'js/views/workspace.js', 'js/views/week.js', 'js/views/syncView.js', 'js/views/claudeSettings.js', 'js/views/cuisines.js', 'js/lib/cuisine.js', 'js/views/sections.js', 'js/lib/sections.js', 'js/lib/aisort.js', 'js/firebase-config.js',
  'js/lib/format.js', 'js/lib/textparse.js', 'js/lib/image.js', 'js/lib/ocr.js', 'js/lib/pdfimport.js', 'js/lib/pdfexport.js', 'js/lib/webrecipe.js', 'js/lib/fetching.js', 'js/lib/backup.js',
  'js/lib/scan.js', 'js/lib/marks.js', 'js/lib/recipeparse.js', 'js/lib/framecheck.js', 'js/lib/print.js', 'js/lib/queue.js', 'js/lib/readers.js', 'js/lib/sync.js', 'js/lib/claude.js', 'js/lib/validate.js', 'js/lib/ingredients.js', 'js/lib/transcribe.js', 'js/lib/contract.js', 'vendor/firebase.js',
  'vendor/preact-htm.js',
  'fonts/fraunces-latin-full-normal.woff2', 'fonts/fraunces-latin-full-italic.woff2', 'fonts/figtree-latin-wght-normal.woff2', 'fonts/figtree-latin-wght-italic.woff2',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png',
];
// Bigger pieces (OCR engine, PDF tools, print fonts) are fetched in the background
const EXTRAS = [
  'vendor/tesseract/tesseract.min.js', 'vendor/tesseract/worker.min.js',
  'vendor/tesseract/core/tesseract-core-lstm.wasm.js', 'vendor/tesseract/core/tesseract-core-simd-lstm.wasm.js', 'vendor/tesseract/core/tesseract-core-relaxedsimd-lstm.wasm.js',
  'vendor/tesseract/lang/eng.traineddata.gz',
  'vendor/pdfjs/pdf.min.mjs', 'vendor/pdfjs/pdf.worker.min.mjs',
  'vendor/anthropic-sdk.js',
  'vendor/pdf-lib/pdf-lib.esm.min.js', 'vendor/pdf-lib/fontkit.umd.min.js',
  'fonts/Fraunces_600SemiBold.ttf', 'fonts/Fraunces_400Regular_Italic.ttf', 'fonts/SourceSerif4_400Regular.ttf', 'fonts/SourceSerif4_400Regular_Italic.ttf', 'fonts/SourceSerif4_600SemiBold.ttf',
];

self.addEventListener('install', (e) => {
  // cache: 'reload' skips the browser's own short-term cache, so a new version never mixes in old files
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== VERSION) await caches.delete(k);
    await self.clients.claim();
    const c = await caches.open(VERSION);
    for (const url of EXTRAS) {
      if (!(await c.match(url))) { try { await c.add(url); } catch {} }
    }
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return; // other sites: untouched
  const heavy = url.pathname.includes('/vendor/') || url.pathname.includes('/fonts/');
  e.respondWith((async () => {
    const cache = await caches.open(VERSION);
    // the app's own page (any address ending in / or index.html); other pages, such as trial.html, are themselves
    const key = req.mode === 'navigate' && /(\/|index\.html)$/.test(url.pathname) ? 'index.html' : req;
    const hit = await cache.match(key, { ignoreSearch: true });
    if (hit && heavy) return hit; // big, versioned files: cache first
    const network = fetch(req).then((res) => {
      if (res.ok && res.type === 'basic') cache.put(key, res.clone());
      return res;
    }).catch(() => null);
    // app files: serve the cached copy instantly, refresh it in the background
    return hit || (await network) || new Response('Offline', { status: 503 });
  })());
});
