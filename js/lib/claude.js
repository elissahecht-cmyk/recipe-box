// Reading photos and PDFs with Claude: settings, the key, spending, and which model reads.
//
// Claude Sonnet 5.5 reads first. Only if its reading has problems a stronger
// reader could fix (unclear words, a lost ½, columns run together, a tip box in
// the steps) or it fails, Claude Opus 5.5 reads the same pages again, and the
// reading with fewer problems is kept.
//
// The key is kept on this device only (this browser's storage). It is never
// synced, never put in a backup file and never sent anywhere except Anthropic.
import { validate, flagScore, worthEscalating, toRecipe } from './validate.js';
// the Claude library is large, so it's only loaded when a photo is actually read
const lib = () => import('./transcribe.js');

export const MODELS = {
  sonnet: { id: 'claude-sonnet-5-5', name: 'Sonnet 5.5' },
  opus: { id: 'claude-opus-5-5', name: 'Opus 5.5' },
};
const SETTINGS = 'rb-claude';
const SPEND = 'rb-claude-spend';

function load(k, d) { try { return JSON.parse(localStorage.getItem(k) || 'null') || d; } catch { return d; } }
const listeners = new Set();
export function onClaudeChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const changed = () => listeners.forEach((f) => f());

// mode: 'auto' (Sonnet, Opus when needed) | 'opus' (always Opus) | 'off' (free reader on this device)
export function claudeSettings() { return { key: '', mode: 'auto', ...load(SETTINGS, {}) }; }
export function saveClaudeSettings(patch) {
  localStorage.setItem(SETTINGS, JSON.stringify({ ...claudeSettings(), ...patch }));
  down = null;
  changed();
}
export function forgetKey() { saveClaudeSettings({ key: '' }); }
export const looksLikeKey = (k) => /^sk-ant-[A-Za-z0-9_-]{20,}$/.test(String(k || '').trim());

// Will photos be read by Claude right now?
// After the key is refused or the credit runs out, stop trying until the settings change.
let down = null;
export function markClaudeDown(reason) { down = reason; changed(); }
export const claudeDown = () => down;
export function claudeReady() {
  const s = claudeSettings();
  return !!s.key && s.mode !== 'off' && !down;
}
export function readerLabel() {
  const s = claudeSettings();
  if (!s.key || s.mode === 'off') return { claude: false, text: 'Read on this device (free)' };
  if (down) return { claude: false, text: 'Read on this device (free) — Claude is unavailable: ' + down };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { claude: false, text: 'Offline — read on this device (free)' };
  return { claude: true, text: s.mode === 'opus' ? 'Read by Claude Opus 5.5 · about 10–19¢' : 'Read by Claude Sonnet 5.5 · about 5–9¢' };
}

// ---------- spending (this device) ----------
const month = () => new Date().toISOString().slice(0, 7);
export function spend() {
  const s = load(SPEND, null);
  const fresh = { month: month(), usd: 0, recipes: 0, opus: 0, total: 0 };
  if (!s) return fresh;
  return s.month === month() ? { ...fresh, ...s } : { ...fresh, total: s.total || 0 };
}
export function addSpend(usd, { recipe = false, opus = false } = {}) {
  const s = spend();
  s.usd += usd; s.total = (s.total || 0) + usd;
  if (recipe) s.recipes += 1;
  if (opus) s.opus += 1;
  localStorage.setItem(SPEND, JSON.stringify(s));
  changed();
}
export const money = (usd) => (usd < 1 ? `${Math.round(usd * 100)}¢` : `$${usd.toFixed(2)}`);

// ---------- errors in plain words ----------
// fallback: true means the free on-device reader should take over.
export function explainError(e) {
  const status = e?.status;
  const msg = String(e?.error?.error?.message || e?.message || e || '');
  if (e?.name === 'ReadError') return { text: e.message, fallback: e.kind === 'refusal' || e.kind === 'bad_json' || e.kind === 'failed', kind: e.kind };
  if (status === 401) return { text: 'Claude didn’t accept the API key. Check it in More → Reading photos.', fallback: true, kind: 'key' };
  if (status === 403) return { text: 'This API key isn’t allowed to do that. Check it in More → Reading photos.', fallback: true, kind: 'key' };
  if (/credit|billing|balance/i.test(msg)) return { text: 'Your Claude account is out of credit. Add credit at console.anthropic.com, or keep using the free reader.', fallback: true, kind: 'credit' };
  if (status === 429) return { text: 'Claude is busy with your other photos — try again in a minute.', fallback: true, kind: 'busy' };
  if (status === 529 || status === 503 || status === 500) return { text: 'Claude is overloaded right now — try again shortly.', fallback: true, kind: 'busy' };
  if (e?.name === 'AbortError' || /abort/i.test(msg)) return { text: 'Stopped.', fallback: false, kind: 'abort' };
  if (!status) return { text: 'Couldn’t reach Claude (no internet?).', fallback: true, kind: 'offline' };
  return { text: msg || 'Something went wrong reading with Claude.', fallback: true, kind: 'other' };
}

// ---------- reading ----------
// canvases: one per page, already cropped and turned upright.
// Returns {data, verdict, models, cost, escalated, note}.
export async function readWithClaude(canvases, { onStatus = () => {}, extra = '', signal } = {}) {
  const s = claudeSettings();
  if (!s.key) throw Object.assign(new Error('No Claude API key on this device'), { status: 401 });
  const { transcribe, fitForModel, toJpeg64, ReadError } = await lib();
  const images = canvases.map((c) => { const f = fitForModel(c); const data = toJpeg64(f); f.width = 0; return { data }; });
  const pagesSent = images.length;
  const tries = [];
  let cost = 0;
  const attempt = async (which) => {
    const m = MODELS[which];
    onStatus(`Claude ${m.name} is reading ${pagesSent > 1 ? `${pagesSent} pages` : 'the page'}…`, which);
    try {
      const r = await transcribe(s.key, images, { model: m.id, extra, signal });
      cost += r.cost; addSpend(r.cost, { opus: which === 'opus' });
      const verdict = validate(r.data, { pagesSent });
      const t = { which, model: r.model, data: r.data, verdict, cost: r.cost, ms: r.ms };
      tries.push(t);
      return t;
    } catch (e) {
      if (e.cost) { cost += e.cost; addSpend(e.cost, { opus: which === 'opus' }); }
      if (e instanceof ReadError) { tries.push({ which, error: e }); return null; }
      throw e;
    }
  };

  let best = await attempt(s.mode === 'opus' ? 'opus' : 'sonnet');
  let escalated = false;
  if (s.mode !== 'opus' && (!best || worthEscalating(best.verdict))) {
    escalated = true;
    onStatus('Checking the tricky parts with Claude Opus 5.5…', 'opus');
    const second = await attempt('opus');
    if (second && (!best || flagScore(second.verdict) <= flagScore(best.verdict))) best = second;
  }
  if (!best) {
    const err = tries.find((t) => t.error)?.error;
    throw err || new ReadError('Claude couldn’t read this page.', 'failed');
  }
  addSpend(0, { recipe: true });
  return {
    data: best.data, verdict: best.verdict, models: tries.map((t) => t.model || MODELS[t.which].id), cost, escalated,
    kept: best.which,
  };
}

// A finished reading as a draft for the editor, with the checks attached.
export function claudeDraft(res, { photos = [], source = 'photo' } = {}) {
  const d = toRecipe(res.data, res.verdict, { photos, source });
  return { ...d, _check: checkSummary(res) };
}
export function checkSummary(res) {
  return { status: res.verdict.status, flags: res.verdict.flags, missing: res.verdict.missing, of: res.verdict.of, models: res.models, cost: res.cost };
}
// "Sonnet 5.5 · 6¢" / "Sonnet 5.5, checked by Opus 5.5 · 17¢"
export function readByLabel(check) {
  const names = (check?.models || []).map((m) => (/opus/.test(m) ? 'Opus 5.5' : /sonnet/.test(m) ? 'Sonnet 5.5' : m));
  if (!names.length) return '';
  return `Read by Claude ${names[0]}${names.length > 1 ? `, checked by ${names[1]}` : ''} · ${money(check.cost || 0)}`;
}
