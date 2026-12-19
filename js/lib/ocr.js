// On-device OCR with Tesseract.js. Every file it needs (engine, WebAssembly
// core, English language data) is served from this app's own folder — no CDN,
// no cloud service. After the first use it works offline.
let workerP = null;
let progressCb = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    if (document.querySelector(`script[data-src="${src}"]`)) return resolve();
    const s = document.createElement('script');
    s.src = src; s.dataset.src = src; s.onload = resolve;
    s.onerror = () => reject(new Error('Could not load the text reader. If you are offline, open the app once while online first.'));
    document.head.appendChild(s);
  });
}

const STATUS = {
  'loading tesseract core': 'Warming up the text reader…',
  'initializing tesseract': 'Warming up the text reader…',
  'loading language traineddata': 'Loading English…',
  'loading language traineddata (from cache)': 'Loading English…',
  'initializing api': 'Getting ready…',
  'recognizing text': 'Reading the page…',
};

async function getWorker() {
  if (!workerP) {
    workerP = (async () => {
      await loadScript(new URL('vendor/tesseract/tesseract.min.js', document.baseURI).href);
      const base = new URL('vendor/tesseract/', document.baseURI).href;
      const w = await window.Tesseract.createWorker('eng', 1, {
        workerPath: base + 'worker.min.js',
        corePath: base + 'core',
        langPath: base + 'lang',
        gzip: true,
        workerBlobURL: false,
        logger: (m) => progressCb?.(STATUS[m.status] || 'Working…', m.progress || 0, m.status),
      });
      await w.setParameters({ preserve_interword_spaces: '1', user_defined_dpi: '300' });
      return w;
    })().catch((e) => { workerP = null; throw e; });
  }
  return workerP;
}

// Read one canvas. onProgress(label, fraction)
export async function recognize(canvas, onProgress) {
  progressCb = onProgress;
  const w = await getWorker();
  const { data } = await w.recognize(canvas);
  progressCb = null;
  return { text: data.text || '', confidence: data.confidence };
}

export async function terminateOcr() {
  if (workerP) { const w = await workerP.catch(() => null); workerP = null; await w?.terminate(); }
}
