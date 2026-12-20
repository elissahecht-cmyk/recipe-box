// Transcribe a recipe page with Claude (vision), verbatim, into JSON.
// The model only READS. Splitting lines into amount / unit / item and checking
// the result is done by plain code afterwards, never by the model.
import { Anthropic } from '../../vendor/anthropic-sdk.js';

export const MODEL = 'claude-opus-5-5';
export const PRICE = { input: 4 / 1e6, output: 20 / 1e6 }; // US$ per token, Claude Opus 5.5

export { TRANSCRIPTION as SCHEMA } from './contract.js';
import { TRANSCRIPTION as SCHEMA } from './contract.js';

export const INSTRUCTIONS = `You are transcribing a photographed or scanned recipe page. You are a careful copy typist, not a cook or an editor.

Rules:
1. Transcribe VERBATIM. Copy every word, number, fraction and punctuation mark exactly as printed. Do not fix spelling, units, capitalisation or grammar. Do not convert fractions: write ½ if the page shows ½, and 1/2 if it shows 1/2.
2. Never fill gaps. If a word cannot be read with certainty, write [?] in its place and set unclear: true for that line. Never guess a number. Never write a step, ingredient or amount that is not visibly printed on these pages, even if the recipe obviously needs it.
3. Two-column layouts: read the LEFT column completely from top to bottom, then the RIGHT column. Never join text across the gutter into one line. Record which column each ingredient group came from.
4. One ingredient line in the output = one printed ingredient line (or one bullet). If one bullet wraps onto a second printed line, join the wrapped text into that one line with a single space.
5. Bold: if part of an ingredient line is printed in bold (often the ingredient name), copy exactly that bold part into "bold". Judge this from the image itself.
6. Steps: one entry per numbered or separately printed step, with its printed number in "number".
7. Text next to the recipe that is not part of the method - tip boxes, "Helpful Tip", margin notes, sidebars, "MAKE IT VEGAN" or other variation boxes - goes in tips or variations, never in steps. The recipe's own "Notes" section goes in notes, with any introduction paragraph first.
8. Leave out what a web browser or website adds when printing: the header line with the page name, the date and time stamp, star ratings, "5 from 3 votes", Print/Pin buttons. But copy the web address printed at the bottom into footer_url, and any "Page 1 of 2", "recipe continues", "(continued)" text into page_markers.
9. If the page shows the recipe continues on another page or overleaf, set continues: true. Do not write the missing part.
10. If several images are given, they are pages of ONE recipe in order; transcribe them as one recipe.`;

// Fit within the model's image limit (about 4,784 28-pixel tiles, long edge ≤ 2,576 px) so nothing is wasted.
export function fitForModel(canvas) {
  let w = canvas.width, h = canvas.height;
  let s = Math.min(1, 2576 / Math.max(w, h));
  while (Math.ceil((w * s) / 28) * Math.ceil((h * s) / 28) > 4784) s *= 0.98;
  const c = document.createElement('canvas'); c.width = Math.round(w * s); c.height = Math.round(h * s);
  const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(canvas, 0, 0, c.width, c.height);
  return c;
}

export class ReadError extends Error {
  constructor(message, kind) { super(message); this.kind = kind; this.name = 'ReadError'; }
}

const PRICES = { 'claude-opus-5-5': { input: 4 / 1e6, output: 20 / 1e6 }, 'claude-sonnet-5-5': { input: 2 / 1e6, output: 10 / 1e6 }, 'claude-sonnet-5': { input: 2 / 1e6, output: 10 / 1e6 }, 'claude-opus-5': { input: 5 / 1e6, output: 25 / 1e6 }, 'claude-opus-4-8': { input: 5 / 1e6, output: 25 / 1e6 } };
export const priceOf = (model) => PRICES[Object.keys(PRICES).find((k) => String(model || '').startsWith(k))] || PRICE;

export function toJpeg64(canvas) { return canvas.toDataURL('image/jpeg', 0.9).split(',')[1]; }

// images: canvases (or {data: base64 jpeg}). extra: text sent after the images (e.g. a PDF's own text).
export async function transcribe(apiKey, canvases, { model = MODEL, extra = '', signal } = {}) {
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 2, timeout: 180000 });
  const images = canvases.map((c) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: c.data || toJpeg64(c) } }));
  const ask = `Transcribe this recipe (${images.length} page image${images.length > 1 ? 's' : ''}).` + (extra ? `\n\nThe PDF's own text for these pages is below. Use it to get words and numbers exactly right, but take the order, columns and bold from the images.\n\n${extra}` : '');
  const params = {
    model, max_tokens: 16000,
    system: INSTRUCTIONS,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
    messages: [{ role: 'user', content: [...images, { type: 'text', text: ask }] }],
  };
  const t0 = performance.now();
  let msg;
  try {
    // if the request is declined by a safety check, let the API retry it on another model
    msg = await client.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }, { signal });
  } catch (e) {
    if (e?.status !== 400 || /credit|billing/i.test(e?.message || '')) throw e;
    msg = await client.messages.create(params, { signal }); // same request without the fallback option
  }
  const ms = performance.now() - t0;
  const u = msg.usage;
  const p = priceOf(msg.model || model);
  const cost = u.input_tokens * p.input + u.output_tokens * p.output;
  const meta = { usage: { input: u.input_tokens, output: u.output_tokens }, cost, ms, model: msg.model || model };
  if (msg.stop_reason === 'refusal') throw Object.assign(new ReadError('Claude declined to read this page.', 'refusal'), meta);
  if (msg.stop_reason === 'max_tokens') throw Object.assign(new ReadError('The answer was cut off (too long).', 'cut_off'), meta);
  const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let data;
  try { data = JSON.parse(text); } catch { throw Object.assign(new ReadError('Claude’s answer wasn’t in the expected form.', 'bad_json'), meta); }
  return { data, ...meta };
}
