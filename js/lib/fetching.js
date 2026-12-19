// Getting a page or an image from the recipe's own website.
// The app only ever contacts the site you asked for.
import { saveImage } from '../store.js';
import { fileToJpeg } from './image.js';

let proxyP;
// When the app is served by the included server.mjs, it can fetch pages for us.
export function hasLocalProxy() {
  if (!proxyP) {
    proxyP = fetch('api/ping', { cache: 'no-store' })
      .then((r) => r.ok && r.text())
      .then((t) => t === 'recipe-box')
      .catch(() => false);
  }
  return proxyP;
}

export class BlockedError extends Error {}

export async function fetchPage(url) {
  if (await hasLocalProxy()) {
    const r = await fetch('api/fetch?url=' + encodeURIComponent(url));
    if (!r.ok) throw new Error((await r.text()) || `The site answered ${r.status}`);
    return { html: await r.text(), finalUrl: r.headers.get('x-final-url') || url };
  }
  let r;
  try {
    r = await fetch(url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' });
  } catch {
    // Network error here almost always means the site doesn't allow other apps to read it (CORS).
    throw new BlockedError('blocked');
  }
  if (!r.ok) throw new Error(`The site answered ${r.status}`);
  return { html: await r.text(), finalUrl: r.url || url };
}

// Try to keep a local copy of the recipe photo so it works offline.
// Returns a local image id, or the original URL if the site won't share it.
export async function keepImage(url) {
  if (!url) return null;
  try {
    const src = (await hasLocalProxy()) ? 'api/fetch?url=' + encodeURIComponent(url) : url;
    const r = await fetch(src, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!r.ok) throw 0;
    const blob = await r.blob();
    if (!/^image\//.test(blob.type) && blob.size < 2000) throw 0;
    const jpg = await fileToJpeg(blob, 1400, 0.85);
    return await saveImage(jpg);
  } catch {
    return url; // shows while online; you can swap in your own photo any time
  }
}
