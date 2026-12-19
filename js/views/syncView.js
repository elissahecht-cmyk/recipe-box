// More → Sync: set up sync with a private key, see that it's working, check counts.
import { html, useState } from '../../vendor/preact-htm.js';
import { Icon } from '../icons.js';
import { useStore, toast } from '../store.js';
import { TopBar, confirmDialog, Spinner } from '../ui.js';
import { go } from '../router.js';
import { syncConfigured, createBox, joinBox, stopSyncOnThisDevice, checkCounts, syncNow, prettyKey } from '../lib/sync.js';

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
      <h3><${Icon} name="key" size=${20} /> On another device already?</h3>
      <p>Enter the sync key shown there (More → Sync).</p>
      <input class="input key-input" value=${key} onInput=${(e) => setKey(e.target.value)} placeholder="XXXXX-XXXXX-XXXXX-XXXXX" autocapitalize="characters" autocorrect="off" spellcheck=${false}
        onKeyDown=${(e) => { if (e.key === 'Enter') join(); }} />
      <button class="btn primary block" style="margin-top:10px" disabled=${key.replace(/[^a-z0-9]/gi, '').length < 20} onClick=${join}>Connect this device</button>
    </div>
    <div class="card sync-card">
      <h3><${Icon} name="cloud" size=${20} /> First device</h3>
      <p>Start syncing from here. Your <b>${s.recipes.length}</b> recipes, photos, categories, favorites, counts and history are copied up, and you get a key to enter on your other devices.</p>
      <button class="btn ghost block" onClick=${start}>Start syncing from this device</button>
    </div>
    ${err && html`<div class="banner warn"><${Icon} name="x" size=${20} /><div>${err}</div></div>`}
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
      <p class="hint">${!r.joining ? (r.cloudAfter >= r.before.recipes ? `✓ All ${r.before.recipes} recipes made it up — nothing dropped.` : `⚠ ${r.before.recipes - r.cloudAfter} recipes didn’t go up yet. Keep the app open while online; they’ll retry.`) : (r.here >= r.cloudAfter ? `✓ All ${r.cloudAfter} recipes are on this device.` : 'Still bringing recipes down…')}</p></div>`}

    <div class="card">
      <h3><${Icon} name="key" size=${20} /> Your sync key</h3>
      <p>Enter this once on each device you want to sync. Anyone with it can see and change your recipes, so keep it private — save it in Notes or your password manager.</p>
      ${showKey ? html`<div class="key-show">${prettyKey(sy.account.key)}</div>` : html`<button class="btn ghost small" onClick=${() => setShowKey(true)}>Show key</button>`}
      ${showKey && html`<button class="btn ghost small" style="margin-top:8px" onClick=${copyKey}><${Icon} name="clipboard" size=${16} /> Copy</button>`}
    </div>
    <button class="btn ghost block" style="margin-top:14px" onClick=${stop}>Stop syncing on this device</button>
  </main>`;
}
