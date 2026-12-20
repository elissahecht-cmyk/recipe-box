// More → Reading photos: the Claude API key (this device only), which model reads, and what it has cost.
import { html, useState, useEffect } from '../../vendor/preact-htm.js';
import { Icon } from '../icons.js';
import { toast } from '../store.js';
import { TopBar, confirmDialog } from '../ui.js';
import { claudeSettings, saveClaudeSettings, forgetKey, looksLikeKey, spend, money, onClaudeChange, claudeDown, explainError } from '../lib/claude.js';

export function claudeSummary() {
  const s = claudeSettings();
  if (!s.key) return 'Free on this device · Claude not set up';
  if (s.mode === 'off') return 'Claude is off · free on this device';
  return s.mode === 'opus' ? 'Claude Opus 5.5' : 'Claude Sonnet 5.5, Opus when needed';
}

export function ClaudeSettings() {
  const [, force] = useState(0);
  useEffect(() => onClaudeChange(() => force((n) => n + 1)), []);
  const s = claudeSettings();
  const sp = spend();
  const [key, setKey] = useState('');
  const [checking, setChecking] = useState(false);
  const host = location.host;

  const saveKey = async () => {
    const k = key.trim();
    if (!looksLikeKey(k)) { toast('That doesn’t look like a Claude API key (they start with sk-ant-)'); return; }
    saveClaudeSettings({ key: k, mode: s.mode === 'off' ? 'auto' : s.mode });
    setKey('');
    await check(k);
  };
  // Listing models costs nothing, and proves the key works.
  const check = async (k = claudeSettings().key) => {
    setChecking(true);
    try {
      const { Anthropic } = await import('../../vendor/anthropic-sdk.js');
      const client = new Anthropic({ apiKey: k, dangerouslyAllowBrowser: true, maxRetries: 1 });
      await client.models.list({ limit: 1 });
      toast('The key works — photos will be read by Claude');
    } catch (e) { toast(explainError(e).text, { duration: 6000 }); } finally { setChecking(false); }
  };
  const remove = async () => {
    if (!(await confirmDialog({ title: 'Remove the key from this device?', message: 'Photos will be read on this device for free until you add a key again. The key itself still works — delete it at console.anthropic.com if you want it gone for good.', confirm: 'Remove', danger: true }))) return;
    forgetKey(); toast('Key removed from this device');
  };
  const Mode = ({ value, title, sub }) => html`<label class=${'radio-card' + (s.mode === value ? ' on' : '')}>
    <input type="radio" name="claude-mode" checked=${s.mode === value} onChange=${() => saveClaudeSettings({ mode: value })} />
    <span><b>${title}</b><small>${sub}</small></span></label>`;

  return html`<main class="view no-tabs claude-settings">
    <${TopBar} title="Reading photos" back="/more" />
    <div class=${'banner' + (s.key && s.mode !== 'off' && !claudeDown() ? '' : ' warn')} style="margin:0 0 14px">
      <${Icon} name=${s.key && s.mode !== 'off' ? 'sparkle' : 'lock'} size=${20} />
      <div>${claudeDown() ? html`<b>Claude is paused:</b> ${claudeDown()} Photos are read on this device until you fix it here.`
        : s.key && s.mode !== 'off' ? html`<b>Photos and PDFs are read by Claude.</b> Links, pasted text and typing never use Claude and stay free.`
        : html`<b>Photos are read on this device, for free.</b> Add a Claude API key to have Claude read them instead — much better with columns, fractions, bold print and handwriting.`}</div>
    </div>

    <div class="card">
      <h3>Your Claude API key</h3>
      ${s.key ? html`<p>Saved on this device: <code>sk-ant-…${s.key.slice(-4)}</code></p>
        <div class="btn-row wrap">
          <button class="btn ghost small" disabled=${checking} onClick=${() => check()}><${Icon} name="check" size=${16} /> ${checking ? 'Checking…' : 'Check it works'}</button>
          <button class="btn ghost small danger" onClick=${remove}><${Icon} name="trash" size=${16} /> Remove</button>
        </div>`
      : html`<label class="field"><span class="label">Paste your key</span>
          <input class="input" type="password" autocomplete="off" autocapitalize="off" spellcheck=${false} placeholder="sk-ant-…" value=${key} onInput=${(e) => setKey(e.target.value)} onKeyDown=${(e) => { if (e.key === 'Enter') saveKey(); }} /></label>
        <button class="btn primary block" disabled=${!key.trim() || checking} onClick=${saveKey}>${checking ? 'Checking…' : 'Save key'}</button>`}
      <p class="hint" style="margin-top:10px"><${Icon} name="lock" size=${13} style="display:inline;vertical-align:-2px" /> The key stays in this browser on this device. It isn’t synced, isn’t in backups, and is only ever sent to Anthropic. Add it separately on your computer if you want Claude there too.</p>
      <p class="hint">Any other web page you publish at <b>${host}</b> could read it, so only put pages there that you trust.</p>
    </div>

    <div class="menu-label">Which Claude reads</div>
    <div class="radio-cards">
      <${Mode} value="auto" title="Sonnet 5.5, Opus 5.5 only when needed (recommended)" sub="Sonnet reads every photo. If what it read has problems a stronger reader could fix — words it couldn’t read, a lost ½, columns run together — Opus reads it again and the better reading is kept. About 5–9¢ a recipe, more when Opus checks." />
      <${Mode} value="opus" title="Always Opus 5.5" sub="The strongest reader every time. About 10–19¢ a recipe." />
      <${Mode} value="off" title="Off — free reader on this device" sub="Keeps the key but doesn’t use it." />
    </div>

    <div class="menu-label">Spending on this device</div>
    <div class="card spend">
      <p><b class="big">${money(sp.usd)}</b> this month · ${sp.recipes} recipe${sp.recipes === 1 ? '' : 's'}${sp.opus ? ` · Opus checked ${sp.opus}` : ''}</p>
      <p class="hint">${money(sp.total || 0)} in total on this device. Your exact balance is at console.anthropic.com → Billing. Set a monthly spend limit there (Settings → Limits) so it can never run away.</p>
    </div>

    <details class="card how">
      <summary><b>How to get a key</b></summary>
      <ol>
        <li>Go to <b>console.anthropic.com</b> and sign in (it’s separate from a Claude.ai subscription).</li>
        <li><b>Billing</b> → buy credits. $10 reads roughly 100–150 recipes.</li>
        <li><b>Settings → Limits</b> → set a monthly limit, e.g. $10.</li>
        <li><b>API keys</b> → <b>Create key</b> → copy it, and paste it above. Don’t paste it anywhere else.</li>
      </ol>
      <p class="hint">Photos and PDFs you import are sent to Anthropic to be read. By default Anthropic doesn’t use what’s sent through the API to train its models.</p>
    </details>
  </main>`;
}
