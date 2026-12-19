// More → Sync: set up sync with a private key, see that it's working, check counts.
import { html, useState, useEffect } from '../../vendor/preact-htm.js';
import { Icon } from '../icons.js';
import { useStore, toast } from '../store.js';
import { TopBar, confirmDialog, Spinner } from '../ui.js';
import { go } from '../router.js';
import { syncConfigured, createBox, joinBox, stopSyncOnThisDevice, checkCounts, syncNow, prettyKey, googleSignIn, preloadSync } from '../lib/sync.js';

const AGO = (iso) => {
  if (!iso) return 'not yet';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 50) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} hr ago`;
  return new Date(iso).toLocaleDateString();
};

// Small status on Home: never blocks anything.
export function SyncChip() {
  const s = useStore();
  const sy = s.sync || {};
  if (!sy.account) return null;
  const map = {
    idle: ['cloud', 'Synced'], syncing: ['cloud', 'Syncing…'], connecting: ['cloud', 'Connecting…'],
    offline: ['cloudOff', sy.pending ? `Offline · ${sy.pending} to send` : 'Offline'], error: ['cloudOff', 'Sync problem'],
  };
  const [icon, label] = map[sy.status] || map.idle;
  return html`<button class=${'sync-chip s-' + sy.status} onClick=${() => go('/more/sync')} aria-label=${'Sync: ' + label}><${Icon} name=${icon} size=${16} /> ${label}</button>`;
}

export function SyncView() {
  const s = useStore();
  const sy = s.sync || {};
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(null);
  const [err, setErr] = useState('');
  const [counts, setCounts] = useState(null);
  const [showKey, setShowKey] = useState(false);
  const [useKey, setUseKey] = useState(false);
  // load sign-in ahead, so tapping Google opens its window straight away (Safari blocks late pop-ups)
  useEffect(() => { if (!sy.account) preloadSync(); }, []);
  const google = () => run('Signing in with Google…', async () => { await googleSignIn(); toast('Signed in — sync is on'); });

  const run = async (label, fn) => {
    setErr(''); setBusy(label);
    try { await fn(); } catch (e) { console.error(e); setErr(e.message || String(e)); } finally { setBusy(null); }
  };
  const start = () => run('Setting up sync…', async () => { await createBox(); setShowKey(true); toast('Sync is on'); });
  const join = () => run('Connecting…', async () => { await joinBox(key); toast('This device is now syncing'); });
  const stop = async () => {
    if (!(await confirmDialog({ title: 'Stop syncing on this device?', message: 'Your recipes stay on this device, and on your other devices. Changes here stop syncing until you enter the key again.', confirm: 'Stop syncing', danger: true }))) return;
    await stopSyncOnThisDevice();
  };
  const copyKey = () => navigator.clipboard?.writeText(sy.account.key).then(() => toast('Sync key copied'), () => toast('Couldn’t copy — select it instead'));

  if (!syncConfigured()) return html`<main class="view"><${TopBar} title="Sync" back="/more" />
    <div class="card"><h3>Sync isn’t connected to a database yet</h3>
    <p>Sync uses your own free Firebase project (a Google service). Setting it up takes about 10 minutes, once. The steps are in the README under “Sync between your phone and computer”. When the project exists, its settings go in <code>js/firebase-config.js</code>.</p>
    <p>Until then, everything keeps working on this device, as before.</p></div></main>`;

  if (busy || sy.first) return html`<main class="view"><${TopBar} title="Sync" back="/more" /><${Spinner} label=${sy.first?.stage || busy} /></main>`;

  if (!sy.account) return html`<main class="view">
    <${TopBar} title="Sync" back="/more" />
    <p class="lead">Keep the same recipes on your phone and your computer. Each device keeps its own full copy, so the app works with no connection; changes go across when there’s one.</p>
    <div class="card sync-card">
      <button class="btn google-btn block" onClick=${google}><svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34.1 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34.1 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg> Continue with Google</button>
      <p class="hint" style="margin:10px 2px 0">Use the same Google account on every device. The first time, everything on this device — <b>${s.recipes.length}</b> recipes with their photos, categories, favorites, counts and history — is copied into your synced box.</p>
    </div>
    ${err && html`<div class="banner warn"><${Icon} name="x" size=${20} /><div>${err}</div></div>`}
    <button class="text-btn" style="margin:6px auto;display:block" onClick=${() => setUseKey(!useKey)}>${useKey ? 'Hide' : 'Use a sync key instead'}</button>
    ${useKey && html`<div class="card sync-card">
      <h3><${Icon} name="key" size=${20} /> Enter your sync key</h3>
      <p>For a device where Google sign-in won’t open (often the iPhone home-screen app). Find the key on a device that’s already syncing: More → Sync between devices.</p>
      <input class="input key-input" value=${key} onInput=${(e) => setKey(e.target.value)} placeholder="XXXXX-XXXXX-XXXXX-XXXXX" autocapitalize="characters" autocorrect="off" spellcheck=${false}
        onKeyDown=${(e) => { if (e.key === 'Enter') join(); }} />
      <button class="btn primary block" style="margin-top:10px" disabled=${key.replace(/[^a-z0-9]/gi, '').length < 20} onClick=${join}>Connect this device</button>
      <p class="hint" style="margin-top:14px">No Google at all? <button class="text-btn" style="padding:0" onClick=${start}>Start a box with just a sync key</button></p>
    </div>`}
  </main>`;

  const r = sy.report;
  return html`<main class="view">
    <${TopBar} title="Sync" back="/more" />
    <div class=${'card sync-status s-' + sy.status}>
      <div class="sync-line"><${Icon} name=${sy.status === 'offline' || sy.status === 'error' ? 'cloudOff' : 'cloud'} size=${24} />
        <div><b>${{ idle: 'Synced', syncing: 'Syncing…', connecting: 'Connecting…', offline: 'Offline', error: 'Sync problem' }[sy.status] || 'Synced'}</b>
        <small>${sy.status === 'offline' ? `Everything works here. ${sy.pending ? `${sy.pending} change${sy.pending === 1 ? '' : 's'} will go across` : 'Changes will go across'} when you’re back online.` : `Last synced ${AGO(sy.lastSync)}${sy.pending ? ` · ${sy.pending} waiting` : ''}`}</small></div></div>
      ${sy.error && html`<p class="banner warn" style="margin:10px 0 0">${sy.error}</p>`}
      <div class="btn-row" style="margin-top:12px"><button class="btn ghost small" onClick=${syncNow}>Sync now</button>
        <button class="btn ghost small" onClick=${async () => setCounts(await checkCounts().catch(() => null))}>Check counts</button></div>
      ${counts && html`<p class="hint">${counts.here} recipes on this device · ${counts.cloud} in your synced box${counts.here === counts.cloud ? ' ✓ they match' : ' — still catching up'}</p>`}
    </div>

    ${r && html`<div class="card"><h3>${r.joining ? 'When this device joined' : 'Your first sync'}</h3>
      <table class="count-table"><tbody>
        <tr><td>On this device before</td><td><b>${r.before.recipes}</b> recipes · ${r.before.photos} photos · ${r.before.categories} categories</td></tr>
        <tr><td>In the synced box before</td><td><b>${r.cloudBefore}</b> recipes</td></tr>
        <tr><td>In the synced box after</td><td><b>${r.cloudAfter}</b> recipes</td></tr>
        <tr><td>On this device after</td><td><b>${r.here}</b> recipes</td></tr>
      </tbody></table>
      <p class="hint">${!r.joining ? (r.cloudAfter >= r.before.recipes ? `✓ All ${r.before.recipes} recipes made it up — nothing dropped.` : `⚠ ${r.before.recipes - r.cloudAfter} recipes didn’t go up yet. Keep the app open while online; they’ll retry.`) : (r.here === r.cloudAfter ? `✓ This device and your synced box both have ${r.here} recipes — nothing dropped.` : `Still catching up: ${r.here} here, ${r.cloudAfter} in the box. Keep the app open while online.`)}</p></div>`}

    <div class="card">
      ${sy.account.google && html`<p style="margin-top:0"><b>Signed in with Google</b> as ${sy.account.google}. On another device, just tap Continue with Google with the same account.</p>`}
      <h3><${Icon} name="key" size=${20} /> Your sync key</h3>
      <p>${sy.account.google ? 'If Google sign-in won’t open on a device (often the iPhone home-screen app), enter this key there instead.' : 'Enter this once on each device you want to sync.'} Anyone with it can see and change your recipes, so keep it private — save it in Notes or your password manager.</p>
      ${showKey ? html`<div class="key-show">${prettyKey(sy.account.key)}</div>` : html`<button class="btn ghost small" onClick=${() => setShowKey(true)}>Show key</button>`}
      ${showKey && html`<button class="btn ghost small" style="margin-top:8px" onClick=${copyKey}><${Icon} name="clipboard" size=${16} /> Copy</button>`}
    </div>
    <button class="btn ghost block" style="margin-top:14px" onClick=${stop}>Stop syncing on this device</button>
  </main>`;
}
