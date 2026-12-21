// Sync between your devices, through your own Firebase project (Firestore).
//
// Offline-first: this device's own storage stays the real copy the app reads
// and writes. Changes are noted in an outbox (kept in storage, so nothing is
// lost if the app closes) and sent up whenever there's a connection; changes
// from your other devices stream in and are applied here.
//
// Conflicts: each recipe carries the time it was last changed (_mtime), and
// the newer copy wins, recipe by recipe. The database rules refuse to let an
// older copy overwrite a newer one. Deleting leaves a marker rather than
// erasing the recipe from the database, and an edit made after a delete brings
// the recipe back, so two devices disagreeing never loses a recipe.
//
// Photos are uploaded once each, compressed, and only when a saved recipe uses them.
import {
  state, setState, rawDB, syncHooks, getRecipe, recipeMtime, putRecipeFromSync, dropRecipeFromSync,
  putImageFromSync, getImageBlob, isLocalImage, saveCategories, saveCuisines, saveHistory, setOtherOpens, imageWaiters,
  uid, toast, checkWeekReset,
} from '../store.js';
import { fileToJpeg } from './image.js';
import { firebaseConfig } from '../firebase-config.js';

const KEY_EMAIL_DOMAIN = 'recipebox.example.com';
let fb = null, app = null, db = null, auth = null, user = null;
let deviceId = null;
let box = { recipes: {}, tombs: {}, meta: {} };   // the outbox
let uploaded = new Set();                           // photo ids already in the cloud
let cursor = 0;                                     // newest server time pulled so far
let unsubs = [];
let flushTimer = null, flushing = false, started = false;

// ---------- setup ----------
function override() {
  try { return JSON.parse(localStorage.getItem('rb-fb-config') || 'null'); } catch { return null; }
}
export function syncConfigured() { return !!(override()?.config || firebaseConfig); }

function setSync(patch) { setState({ sync: { ...state.sync, ...patch } }); }
const pendingCount = () => Object.keys(box.recipes).length + Object.keys(box.tombs).length + Object.keys(box.meta).length;
function refreshPending() { setSync({ pending: pendingCount() }); }

async function saveMeta(key, value) { await rawDB.put('meta', { key, value }); }
const saveBox = () => saveMeta('syncOutbox', box);
let cursorTimer = null;
const saveCursor = () => { clearTimeout(cursorTimer); cursorTimer = setTimeout(() => saveMeta('syncCursor', cursor), 500); };

async function loadSdk() {
  if (fb) return;
  fb = await import('../../vendor/firebase.js');
  const o = override();
  const config = o?.config || firebaseConfig;
  app = fb.getApps()[0] || fb.initializeApp(config);
  db = fb.initializeFirestore(app, { localCache: fb.memoryLocalCache(), ignoreUndefinedProperties: true });
  auth = fb.initializeAuth(app, { persistence: [fb.indexedDBLocalPersistence, fb.browserLocalPersistence], popupRedirectResolver: fb.browserPopupRedirectResolver });
  if (o?.emulator) {
    fb.connectFirestoreEmulator(db, o.emulator.host || 'localhost', o.emulator.firestore || 8085);
    fb.connectAuthEmulator(auth, `http://${o.emulator.host || 'localhost'}:${o.emulator.auth || 9099}`, { disableWarnings: true });
  }
}

const col = (name) => fb.collection(db, 'users', user.uid, name);
const ref = (name, id) => fb.doc(db, 'users', user.uid, name, id);

// Called once when the app starts.
export async function startSync() {
  if (started) return;
  started = true;
  // note every change, even before (or without) signing in, so the first sync sends it all
  syncHooks.recipe = (id) => { if (!state.sync.account) return; box.recipes[id] = 1; delete box.tombs[id]; changed(); };
  syncHooks.deleted = (id) => {
    if (!state.sync.account) return;
    const r = getRecipe(id);
    box.tombs[id] = { t: Date.now(), imgs: r ? [r.hero_image, ...(r.original_photos || [])].filter(isLocalImage) : [] };
    delete box.recipes[id]; changed();
  };
  syncHooks.meta = (kind, k) => {
    if (!state.sync.account) return;
    if (kind === 'history') box.meta['history:' + k] = 1; else box.meta[kind] = 1;
    changed();
  };
  const [b, up, cur, dev, acct, report] = await Promise.all(['syncOutbox', 'syncUploaded', 'syncCursor', 'deviceId', 'syncAccount', 'syncReport'].map((k) => rawDB.get('meta', k)));
  box = { recipes: {}, tombs: {}, meta: {}, ...(b?.value || {}) };
  uploaded = new Set(up?.value || []);
  cursor = cur?.value || 0;
  deviceId = dev?.value || uid('dev');
  if (!dev) await saveMeta('deviceId', deviceId);
  setSync({ status: syncConfigured() ? (acct?.value ? 'connecting' : 'signed-out') : 'off', account: acct?.value || null, report: report?.value || null, pending: pendingCount(), deviceId });
  addEventListener('online', () => { if (state.sync.account) { setSync({ status: 'connecting' }); flushSoon(0); } });
  addEventListener('offline', () => { if (state.sync.account) setSync({ status: 'offline' }); });
  if (acct?.value && syncConfigured()) connect().catch((e) => fail(e));
}

function fail(e) {
  console.warn('sync', e);
  const offline = !navigator.onLine || /unavailable|network|offline|timeout/i.test(e?.code + ' ' + e?.message);
  setSync({ status: offline ? 'offline' : 'error', error: offline ? null : friendly(e) });
}
function friendly(e) {
  const c = e?.code || '';
  if (/unauthorized-domain/.test(c)) return `Google sign-in isn’t allowed on this website yet. In Firebase, open Authentication → Settings → Authorized domains, click Add domain and add ${location.hostname}.`;
  if (/popup-closed-by-user|cancelled-popup-request/.test(c)) return 'Google sign-in was closed before it finished.';
  if (/popup-blocked|operation-not-supported|web-storage-unsupported|internal-error|network-request-failed/.test(c) && GOOGLE_TRY) return 'Google sign-in couldn’t open here. Inside the iPhone home-screen app it often can’t. Use the sync key instead: sign in with Google on your computer, then type the key it shows into this device.';
  if (/wrong-password|invalid-credential|user-not-found|invalid-login/.test(c)) return 'That sync key wasn’t recognised. Check it and try again.';
  if (/permission-denied/.test(c)) return 'The database refused the change. Check the security rules (see the setup steps).';
  if (/operation-not-allowed/.test(c)) return 'Email/Password sign-in isn’t turned on in your Firebase project yet (Authentication → Sign-in method).';
  if (/too-many-requests/.test(c)) return 'Too many tries — wait a minute and try again.';
  return e?.message || String(e);
}

// ---------- the sync key ----------
// One private key per box. It's turned into a sign-in behind the scenes, so
// there's no email address and nothing to verify.
const ALPHA = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';
export function newKey() {
  const b = crypto.getRandomValues(new Uint8Array(20));
  const s = [...b].map((x) => ALPHA[x % ALPHA.length]).join('');
  return s.match(/.{5}/g).join('-');
}
export function normalizeKey(k) { return String(k || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1'); }
const keyEmail = (k) => `rb-${normalizeKey(k).toLowerCase()}@${KEY_EMAIL_DOMAIN}`;
const keyPassword = (k) => 'rb:' + normalizeKey(k);
export function prettyKey(k) { return normalizeKey(k).match(/.{1,5}/g)?.join('-') || ''; }

// ---------- Google sign-in ----------
// One tap where it works (computers, Safari). The box also gets a sync key, linked
// to the same account, for devices where Google sign-in can't open (often the
// iPhone home-screen app). Either way you land in the same box.
let GOOGLE_TRY = false;
export function preloadSync() { if (syncConfigured()) loadSdk().catch(() => {}); }
export async function googleSignIn() {
  GOOGLE_TRY = true;
  try {
    if (!fb) await loadSdk();
    const provider = new fb.GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    // Tests against the local emulator only: a fake Google account stands in for the popup.
    const fake = override()?.emulator && override()?.fakeGoogle;
    const cred = await (fake
      ? fb.signInWithCredential(auth, fb.GoogleAuthProvider.credential(JSON.stringify({ sub: fake.sub, email: fake.email, email_verified: true })))
      : fb.signInWithPopup(auth, provider)).catch((e) => { throw new Error(friendly(e)); });
    user = cred.user;
    const gmail = user.providerData.find((p) => p.providerId === 'google.com')?.email || 'your Google account';
    const key = await keyForAccount();
    await setAccount({ key, uid: user.uid, google: gmail, since: new Date().toISOString() });
    return firstSync();
  } finally { GOOGLE_TRY = false; }
}
async function keyForAccount() {
  const kd = await fb.getDoc(ref('meta', 'syncKey')).catch((e) => { throw new Error(friendly(e)); });
  if (kd.exists() && kd.data().key) return kd.data().key;
  const key = prettyKey(newKey());
  try { await fb.linkWithCredential(user, fb.EmailAuthProvider.credential(keyEmail(key), keyPassword(key))); } catch (e) {
    if (!/provider-already-linked/.test(e.code || '')) throw new Error(friendly(e));
  }
  await fb.setDoc(ref('meta', 'syncKey'), { key });
  return key;
}

export async function createBox() {
  await loadSdk();
  const key = newKey();
  const cred = await fb.createUserWithEmailAndPassword(auth, keyEmail(key), keyPassword(key));
  user = cred.user;
  await setAccount({ key: prettyKey(key), uid: user.uid, since: new Date().toISOString() });
  await fb.setDoc(ref('meta', 'syncKey'), { key: prettyKey(key) }).catch(() => {});
  return firstSync();
}
export async function joinBox(key) {
  if (normalizeKey(key).length < 20) throw new Error('A sync key has 20 letters and numbers.');
  await loadSdk();
  const cred = await fb.signInWithEmailAndPassword(auth, keyEmail(key), keyPassword(key)).catch((e) => { throw new Error(friendly(e)); });
  user = cred.user;
  await setAccount({ key: prettyKey(key), uid: user.uid, since: new Date().toISOString() });
  return firstSync();
}
async function setAccount(a) { await saveMeta('syncAccount', a); setSync({ account: a, error: null }); }

export async function stopSyncOnThisDevice() {
  unsubs.forEach((u) => u()); unsubs = [];
  try { await fb?.signOut(auth); } catch {}
  user = null;
  box = { recipes: {}, tombs: {}, meta: {} }; cursor = 0; uploaded = new Set();
  await Promise.all([rawDB.del('meta', 'syncAccount'), saveBox(), saveMeta('syncCursor', 0), saveMeta('syncUploaded', [])]);
  setSync({ status: 'signed-out', account: null, pending: 0 });
}

// ---------- connecting ----------
async function connect() {
  setSync({ status: 'connecting' });
  await loadSdk();
  user = await new Promise((res) => { const off = fb.onAuthStateChanged(auth, (u) => { off(); res(u); }); });
  if (!user) {
    const k = state.sync.account?.key;
    if (!k) { setSync({ status: 'signed-out' }); return; }
    user = (await fb.signInWithEmailAndPassword(auth, keyEmail(k), keyPassword(k))).user;
  }
  listen();
  flushSoon(0);
}

function listen() {
  unsubs.forEach((u) => u()); unsubs = [];
  const q = cursor ? fb.query(col('recipes'), fb.where('_srv', '>', fb.Timestamp.fromMillis(cursor))) : col('recipes');
  unsubs.push(fb.onSnapshot(q, { includeMetadataChanges: false }, async (snap) => {
    for (const ch of snap.docChanges()) {
      if (ch.type === 'removed' || ch.doc.metadata.hasPendingWrites) continue;
      const d = ch.doc.data();
      await applyRecipe(d);
      const t = d._srv?.toMillis?.() || 0;
      if (t > cursor) cursor = t;
    }
    saveCursor();
    synced();
    prefetchImages();
    checkWeekReset().then(weekNote);
  }, (e) => fail(e)));
  unsubs.push(fb.onSnapshot(col('meta'), async (snap) => {
    for (const d of snap.docs) {
      if (d.metadata.hasPendingWrites) continue;
      if (d.id === 'categories') await applyCategories(d.data());
      if (d.id === 'cuisines') await applyCuisines(d.data());
    }
  }, (e) => fail(e)));
  unsubs.push(fb.onSnapshot(col('opens'), async (snap) => {
    const other = {};
    snap.docs.forEach((d) => { if (d.id !== deviceId) other[d.id] = d.data().counts || {}; });
    await setOtherOpens(other);
  }, (e) => fail(e)));
  unsubs.push(fb.onSnapshot(col('history'), async (snap) => {
    const h = { ...state.history }; let changedHere = false; const needsPush = [];
    snap.docs.forEach((d) => {
      const r = d.data(); const mine = h[d.id];
      const ids = [...new Set([...(mine?.ids || []), ...(r.ids || [])])];
      if (!mine || ids.length !== mine.ids.length) changedHere = true;
      if (mine && ids.length !== (r.ids || []).length) needsPush.push(d.id);
      h[d.id] = { ids, titles: { ...(r.titles || {}), ...(mine?.titles || {}) }, at: mine?.at || r.at };
    });
    if (changedHere) await saveHistory(h, [], { fromSync: true });
    if (changedHere) checkWeekReset().then(weekNote);
    needsPush.forEach((k) => { box.meta['history:' + k] = 1; });
    if (needsPush.length) changed();
  }, (e) => fail(e)));
}

let weekShown = false;
function weekNote(note) {
  if (!note || weekShown) return;
  weekShown = true;
  window.dispatchEvent(new CustomEvent('rb-week-reset', { detail: note }));
}

function synced() {
  if (!navigator.onLine) return setSync({ status: 'offline' });
  setSync({ status: pendingCount() ? 'syncing' : 'idle', lastSync: new Date().toISOString(), error: null, pending: pendingCount() });
}

// ---------- applying changes from other devices ----------
function strip(d) { const { _srv, deleted, ...rest } = d; return rest; }
async function applyRecipe(remote) {
  const id = remote.id; if (!id) return;
  const local = getRecipe(id);
  const lm = recipeMtime(local), rm = remote._mtime || 0;
  const tomb = box.tombs[id];
  if (tomb) {
    if (tomb.t >= rm) return;               // our delete is newer; it'll go up
    delete box.tombs[id]; changed(false);    // edited elsewhere after we deleted: keep the recipe
  }
  if (remote.deleted) {
    if (!local) return;
    if (lm > rm) { box.recipes[id] = 1; changed(); return; } // edited here after the delete elsewhere: it comes back
    delete box.recipes[id];
    await dropRecipeFromSync(id);
    return;
  }
  if (!local || rm > lm) {
    await putRecipeFromSync(strip(remote));
    if (box.recipes[id]) { delete box.recipes[id]; changed(false); }
    for (const img of [remote.hero_image, ...(remote.original_photos || [])]) if (isLocalImage(img)) uploaded.add(img);
  } else if (lm > rm) { box.recipes[id] = 1; changed(); }
}
async function applyCategories(d) {
  if (!d?.value) return;
  if ((d._mtime || 0) > (state.categoriesMtime || 0)) await saveCategories(d.value, { fromSync: true, mtime: d._mtime });
  else if ((state.categoriesMtime || 0) > (d._mtime || 0)) { box.meta.categories = 1; changed(); }
}

async function applyCuisines(d) {
  if (!d?.value) return;
  if ((d._mtime || 0) > (state.cuisinesMtime || 0)) await saveCuisines(d.value, { fromSync: true, mtime: d._mtime });
  else if ((state.cuisinesMtime || 0) > (d._mtime || 0)) { box.meta.cuisines = 1; changed(); }
}

// ---------- photos ----------
const fetching = new Map();
imageWaiters.request = (id) => {
  if (!user || !db) return Promise.resolve(null);
  if (!fetching.has(id)) {
    fetching.set(id, (async () => {
      try {
        const snap = await fb.getDoc(ref('images', id));
        if (!snap.exists()) return null;
        const d = snap.data();
        const blob = new Blob([d.data.toUint8Array()], { type: d.type || 'image/jpeg' });
        await putImageFromSync(id, blob);
        uploaded.add(id);
        return blob;
      } catch (e) { return null; } finally { setTimeout(() => fetching.delete(id), 30000); }
    })());
  }
  return fetching.get(id);
};
// Bring every photo down in the background, so recipes open offline in the kitchen.
let prefetching = false;
async function prefetchImages() {
  if (prefetching) return; prefetching = true;
  try {
    const refs = [...new Set(state.recipes.flatMap((r) => [r.hero_image, ...(r.original_photos || [])]).filter(isLocalImage))];
    for (const id of refs) {
      if (!navigator.onLine || !user) break;
      if (await getImageBlob(id)) continue;
      await imageWaiters.request(id);
    }
  } finally { prefetching = false; }
}
async function uploadImage(id) {
  if (uploaded.has(id)) return;
  const blob = await getImageBlob(id);
  if (!blob) return; // not on this device (another device will have sent it)
  let small = blob;
  if (blob.size > 350_000 || !/jpe?g/.test(blob.type)) small = await fileToJpeg(blob, 1600, 0.76);
  if (small.size > 850_000) small = await fileToJpeg(blob, 1200, 0.66);
  const bytes = fb.Bytes.fromUint8Array(new Uint8Array(await small.arrayBuffer()));
  await withTimeout(fb.setDoc(ref('images', id), { data: bytes, type: 'image/jpeg', size: small.size, _mtime: Date.now() }));
  uploaded.add(id);
  await saveMeta('syncUploaded', [...uploaded]);
}

// ---------- sending changes up ----------
function changed(soon = true) { saveBox(); refreshPending(); if (soon) flushSoon(); }
export function flushSoon(ms = 800) {
  clearTimeout(flushTimer);
  flushTimer = setTimeout(() => flush().catch(fail), ms);
}
const withTimeout = (p, ms = 25000) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('timeout'), { code: 'unavailable' })), ms))]);

async function flush() {
  if (flushing || !user || !navigator.onLine) { if (!navigator.onLine && user) setSync({ status: 'offline' }); return; }
  flushing = true;
  try {
    setSync({ status: 'syncing' });
    for (const id of Object.keys(box.recipes)) {
      const r = getRecipe(id);
      if (!r) { delete box.recipes[id]; continue; }
      for (const img of [r.hero_image, ...(r.original_photos || [])]) if (isLocalImage(img)) await uploadImage(img);
      const data = { ...r, _mtime: recipeMtime(r), deleted: false, _srv: fb.serverTimestamp() };
      try { await withTimeout(fb.setDoc(ref('recipes', id), data)); } catch (e) {
        if (e.code !== 'permission-denied') throw e;
        // the cloud has a newer copy: take it instead
        const snap = await fb.getDoc(ref('recipes', id));
        if (snap.exists()) await applyRecipe(snap.data());
      }
      if (recipeMtime(getRecipe(id)) <= data._mtime) delete box.recipes[id];
      saveBox(); refreshPending();
    }
    for (const [id, tomb] of Object.entries(box.tombs)) {
      try { await withTimeout(fb.setDoc(ref('recipes', id), { id, deleted: true, _mtime: tomb.t, _srv: fb.serverTimestamp() })); } catch (e) { if (e.code !== 'permission-denied') throw e; }
      // photos nobody uses any more can go
      for (const img of tomb.imgs || []) {
        if (state.recipes.some((x) => x.hero_image === img || (x.original_photos || []).includes(img))) continue;
        try { await fb.deleteDoc(ref('images', img)); uploaded.delete(img); } catch {}
      }
      delete box.tombs[id]; saveBox(); refreshPending();
    }
    for (const k of Object.keys(box.meta)) {
      if (k === 'categories') {
        try { await withTimeout(fb.setDoc(ref('meta', 'categories'), { value: state.categories, _mtime: state.categoriesMtime || Date.now() })); } catch (e) {
          if (e.code !== 'permission-denied') throw e;
          const snap = await fb.getDoc(ref('meta', 'categories')); if (snap.exists()) await applyCategories(snap.data());
        }
      } else if (k === 'cuisines') {
        try { await withTimeout(fb.setDoc(ref('meta', 'cuisines'), { value: state.cuisines, _mtime: state.cuisinesMtime || 1 })); } catch (e) {
          if (e.code !== 'permission-denied') throw e;
          const snap = await fb.getDoc(ref('meta', 'cuisines')); if (snap.exists()) await applyCuisines(snap.data());
        }
      } else if (k === 'opens') {
        await withTimeout(fb.setDoc(ref('opens', deviceId), { counts: state.opens, _mtime: Date.now() }));
      } else if (k.startsWith('history:')) {
        const wk = k.slice(8); const h = state.history[wk];
        if (h) await withTimeout(fb.setDoc(ref('history', wk), { ids: fb.arrayUnion(...h.ids), titles: h.titles || {}, at: h.at || new Date().toISOString() }, { merge: true }));
      }
      delete box.meta[k]; saveBox(); refreshPending();
    }
    synced();
  } finally { flushing = false; }
  if (pendingCount()) flushSoon(1500);
}

// ---------- first sync on a device ----------
// Device with the collection: everything goes up. Device joining an existing
// box: what's in the cloud comes down, and anything added here that isn't
// there goes up. Counts before and after are kept so you can check nothing dropped.
async function firstSync() {
  setSync({ status: 'syncing', error: null, first: { stage: 'Counting what’s here…' } });
  const before = { recipes: state.recipes.length, photos: localPhotoRefs().length, categories: state.categories.length };
  const remoteBefore = await liveCount().catch((e) => { setSync({ first: null }); throw new Error(friendly(e)); });
  const joining = remoteBefore > 0;
  if (joining) {
    // sample recipes nobody has touched don't get mixed into an existing box
    for (const r of state.recipes.filter((x) => x.id.startsWith('sample-') && !x._mtime)) await dropRecipeFromSync(r.id);
  }
  setSync({ first: { stage: joining ? 'Bringing your recipes to this device…' : 'Sending your recipes up…' } });
  // pull everything that's there
  const remoteM = new Map();
  const all = await fb.getDocs(col('recipes'));
  for (const d of all.docs) {
    const v = d.data(); remoteM.set(d.id, v);
    await applyRecipe(v);
    const t = v._srv?.toMillis?.() || 0; if (t > cursor) cursor = t;
  }
  await saveMeta('syncCursor', cursor);
  const cats = await fb.getDoc(ref('meta', 'categories'));
  if (cats.exists() && (joining && !state.categoriesMtime || (cats.data()._mtime || 0) > (state.categoriesMtime || 0))) await saveCategories(cats.data().value, { fromSync: true, mtime: cats.data()._mtime });
  else box.meta.categories = 1;
  const cuis = await fb.getDoc(ref('meta', 'cuisines'));
  if (cuis.exists() && (joining && !state.cuisinesMtime || (cuis.data()._mtime || 0) > (state.cuisinesMtime || 0))) await saveCuisines(cuis.data().value, { fromSync: true, mtime: cuis.data()._mtime });
  else box.meta.cuisines = 1;
  // anything here that's new or newer goes up
  for (const r of state.recipes) {
    const rv = remoteM.get(r.id);
    if (!rv || (!rv.deleted && recipeMtime(r) > (rv._mtime || 0))) box.recipes[r.id] = 1;
  }
  box.meta.opens = 1;
  Object.keys(state.history || {}).forEach((k) => { box.meta['history:' + k] = 1; });
  saveBox(); refreshPending();
  setSync({ first: { stage: `Sending ${Object.keys(box.recipes).length} recipes and their photos…` } });
  await flush();
  if (pendingCount()) await flush();
  const after = await liveCount();
  const report = { at: new Date().toISOString(), joining, before, cloudBefore: remoteBefore, cloudAfter: after, here: state.recipes.length, photosUp: uploaded.size };
  await saveMeta('syncReport', report);
  setSync({ report, first: null });
  listen();
  prefetchImages();
  return report;
}
function localPhotoRefs() { return [...new Set(state.recipes.flatMap((r) => [r.hero_image, ...(r.original_photos || [])]).filter(isLocalImage))]; }
async function liveCount() {
  const c = await fb.getCountFromServer(fb.query(col('recipes'), fb.where('deleted', '==', false)));
  return c.data().count;
}
export async function checkCounts() {
  if (!user) return null;
  return { cloud: await liveCount(), here: state.recipes.length };
}
export function syncNow() { flushSoon(0); }
