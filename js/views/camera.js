// In-app camera: opens straight to the back camera with a guide frame, and
// takes several shots in a row for a recipe that runs over pages or cards.
// Falls back to the iPhone's own camera if the browser won't share the camera.
import { html, useState, useEffect, useRef } from '../../vendor/preact-htm.js';
import { Icon } from '../icons.js';
import { toast } from '../store.js';
import { go } from '../router.js';
import { goBack } from '../ui.js';
import { drafts, clearQueue } from '../drafts.js';
import { canvasToBlob, makeCanvas } from '../lib/image.js';

export function nativeCamera() {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/*'; input.capture = 'environment'; input.style.display = 'none';
    input.onchange = () => { resolve([...input.files]); input.remove(); };
    input.addEventListener('cancel', () => { resolve([]); input.remove(); });
    document.body.appendChild(input); input.click();
  });
}

// Hand finished shots to the scan screens (adding to pages already there, if any).
function handOff(files) {
  const adding = drafts.scan?.adding;
  if (drafts.scan) drafts.scan.adding = false;
  if (!adding) { clearQueue(); drafts.pdf = null; drafts.pendingGroup = null; drafts.scan = null; }
  drafts.files = files;
  go('/add/photo', { replace: true });
}

export function CameraView() {
  const video = useRef();
  const streamRef = useRef(null);
  const [shots, setShots] = useState([]); // [{ blob, url }]
  const [err, setErr] = useState('');
  const [flash, setFlash] = useState(false);
  const [ready, setReady] = useState(false);
  const [res, setRes] = useState('');

  useEffect(() => {
    let stopped = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) { setErr('unsupported'); return; }
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 4032 }, height: { ideal: 3024 } },
        });
        if (stopped) { s.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = s;
        const v = video.current; v.srcObject = s; v.setAttribute('playsinline', ''); v.muted = true;
        await v.play().catch(() => {});
        const track = s.getVideoTracks()[0];
        // ask for continuous focus where it's offered
        try { await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }); } catch { /* not offered */ }
        const done = () => { setReady(true); setRes(`${v.videoWidth}×${v.videoHeight}`); };
        if (v.videoWidth) done(); else v.onloadedmetadata = done;
      } catch (e) { setErr(e.name === 'NotAllowedError' ? 'denied' : 'failed'); }
    })();
    return () => { stopped = true; streamRef.current?.getTracks().forEach((t) => t.stop()); };
  }, []);
  useEffect(() => () => shots.forEach((s) => URL.revokeObjectURL(s.url)), []);

  const snap = async () => {
    const v = video.current; if (!v?.videoWidth) return;
    setFlash(true); setTimeout(() => setFlash(false), 140);
    navigator.vibrate?.(15);
    let blob = null;
    const track = streamRef.current?.getVideoTracks()[0];
    // a real still photo (full sensor resolution) where the browser can take one (not Safari)
    if (window.ImageCapture && track) {
      try { blob = await Promise.race([new ImageCapture(track).takePhoto(), new Promise((r) => setTimeout(() => r(null), 2500))]); } catch { blob = null; }
    }
    if (!blob) {
      const c = makeCanvas(v.videoWidth, v.videoHeight);
      c.getContext('2d').drawImage(v, 0, 0);
      blob = await canvasToBlob(c, 'image/jpeg', 0.92); c.width = 0;
    }
    setShots((s) => [...s, { blob, url: URL.createObjectURL(blob) }]);
  };
  const finish = () => { if (!shots.length) return; const files = shots.map((s, i) => new File([s.blob], `page-${i + 1}.jpg`, { type: 'image/jpeg' })); streamRef.current?.getTracks().forEach((t) => t.stop()); handOff(files); };
  const useNative = async () => { streamRef.current?.getTracks().forEach((t) => t.stop()); const files = await nativeCamera(); if (files.length) handOff([...shots.map((s, i) => new File([s.blob], `page-${i + 1}.jpg`, { type: 'image/jpeg' })), ...files]); };
  const close = () => { if (drafts.scan?.adding) { drafts.scan.adding = false; go('/add/photo', { replace: true }); } else goBack('/'); };

  if (err) {
    return html`<main class="camera camera-msg">
      <button class="cam-close" onClick=${close} aria-label="Close"><${Icon} name="x" size=${26} /></button>
      <div class="cam-msg-body">
        <${Icon} name="camera" size=${44} stroke=${1.4} />
        <h2>${err === 'denied' ? 'Camera access is off' : 'Couldn’t open the camera here'}</h2>
        <p>${err === 'denied'
          ? html`To use the camera with the guide frame, allow it in <b>Settings › Safari › Camera</b> (or tap <b>aA</b> › Website Settings). Or use the iPhone camera:`
          : 'This browser won’t share its camera with web pages. Use the regular camera instead:'}</p>
        <button class="btn primary" onClick=${useNative}><${Icon} name="camera" /> Use iPhone camera</button>
      </div>
    </main>`;
  }

  return html`<main class="camera">
    <video ref=${video} autoplay playsinline muted />
    <div class="cam-guide" aria-hidden="true"><i class="tl" /><i class="tr" /><i class="bl" /><i class="br" />
      <span>${shots.length ? `Page ${shots.length + 1} — or tap Done` : 'Fit the recipe inside the frame'}</span></div>
    ${flash && html`<div class="cam-flash" />`}
    <div class="cam-top">
      <button class="cam-close" onClick=${close} aria-label="Close"><${Icon} name="x" size=${26} /></button>
      <button class="cam-native" onClick=${useNative}>iPhone camera</button>
    </div>
    <div class="cam-bottom">
      <div class="cam-shots">
        ${shots.slice(-3).map((s) => html`<img src=${s.url} alt="" />`)}
        ${shots.length > 0 && html`<b>${shots.length}</b>`}
      </div>
      <button class="cam-shutter" onClick=${snap} disabled=${!ready} aria-label="Take photo"><span /></button>
      <button class="cam-done" onClick=${finish} disabled=${!shots.length}>${shots.length ? 'Done' : ''}</button>
    </div>
    ${res && html`<div class="cam-res">${res}</div>`}
  </main>`;
}
