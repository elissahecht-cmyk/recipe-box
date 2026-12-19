// Tiny hash router: #/path/segments
import { useEffect, useReducer } from '../vendor/preact-htm.js';

const subs = new Set();
const scrolls = new Map();
let current = location.hash.slice(1) || '/';
export let lastNav = 'push';
let restoring = false;

function notify(e) {
  lastNav = e && (e.type === 'popstate' || e.type === 'hashchange') ? 'pop' : 'push';
  const next = location.hash.slice(1) || '/';
  if (next === current) { restoring = false; return; }
  restoring = true;
  current = next;
  subs.forEach((f) => f());
}
addEventListener('popstate', notify);
addEventListener('hashchange', notify);

export function go(path, { replace = false } = {}) {
  scrolls.set(current, scrollY);
  restoring = true;
  if (replace) history.replaceState({ inApp: history.state?.inApp }, '', '#' + path);
  else history.pushState({ inApp: true }, '', '#' + path);
  notify();
}

export function savedScroll(path) { return scrolls.get(path) || 0; }
export function doneRestoring() { restoring = false; }
export function rememberScroll() { scrolls.set(current, scrollY); }

export function useRoute() {
  const [, force] = useReducer((x) => x + 1, 0);
  useEffect(() => {
    const f = () => force();
    subs.add(f);
    return () => subs.delete(f);
  }, []);
  const path = current;
  const parts = path.split('?')[0].split('/').filter(Boolean).map(decodeURIComponent);
  const query = new URLSearchParams(path.split('?')[1] || '');
  return { path, parts, query };
}

// Keep the last scroll position for each screen
addEventListener('scroll', () => { if (!restoring) scrolls.set(current, scrollY); }, { passive: true });
