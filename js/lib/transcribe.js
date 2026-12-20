// Trial: transcribe a recipe page with Claude (vision), verbatim, into JSON.
// The model only READS. Splitting lines into amount / unit / item and checking
// the result is done by plain code afterwards, never by the model.
import { Anthropic } from '../../vendor/anthropic-sdk.js';

export const MODEL = 'claude-opus-5-5';
export const PRICE = { input: 4 / 1e6, output: 20 / 1e6 }; // US$ per token, Claude Opus 5.5

const LINE = { type: 'object', additionalProperties: false, required: ['raw', 'bold', 'unclear'], properties: {
  raw: { type: 'string', description: 'The printed line exactly as it appears, character for character.' },
  bold: { type: ['string', 'null'], description: 'The part of the line printed in bold, exactly, or null if none.' },
  unclear: { type: 'boolean', description: 'True if any word in this line could not be read with certainty.' },
} };

export const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['source_format', 'title', 'author', 'yield', 'times', 'footer_url', 'page_markers', 'continues', 'ingredient_groups', 'steps', 'notes', 'tips', 'variations', 'unreadable'],
  properties: {
    source_format: { type: 'string', enum: ['wprm_print', 'cookbook', 'community_cookbook', 'magazine', 'handwritten', 'other'] },
    title: { type: 'string' },
    author: { type: ['string', 'null'] },
    yield: { type: ['string', 'null'], description: 'The servings/yield text exactly as printed, e.g. "4 -6" or "makes 6 cups".' },
    times: { type: 'array', items: { type: 'string' }, description: 'Prep/cook/total time labels exactly as printed.' },
    footer_url: { type: ['string', 'null'] },
    page_markers: { type: 'array', items: { type: 'string' }, description: 'Text such as "Page 1 of 2", "recipe continues", "(continued)", exactly as printed.' },
    continues: { type: 'boolean', description: 'True if the page shows the recipe continues elsewhere (another page, overleaf).' },
    ingredient_groups: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['heading', 'column', 'lines'], properties: {
      heading: { type: ['string', 'null'] },
      column: { type: 'string', enum: ['single', 'left', 'right'] },
      lines: { type: 'array', items: LINE },
    } } },
    steps: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['number', 'raw', 'unclear'], properties: {
      number: { type: ['string', 'null'] }, raw: { type: 'string' }, unclear: { type: 'boolean' },
    } } },
    notes: { type: 'array', items: { type: 'string' } },
    tips: { type: 'array', items: { type: 'string' }, description: 'Tip boxes, margin notes, "Helpful Tip" text.' },
    variations: { type: 'array', items: { type: 'string' }, description: 'Boxes like "MAKE IT VEGAN", swaps and substitutions.' },
    unreadable: { type: 'array', items: { type: 'string' }, description: 'Where on the page text could not be read, and why (blur, glare, finger, cut off).' },
  },
};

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

export async function transcribe(apiKey, canvases) {
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });
  const images = canvases.map((c) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.9).split(',')[1] } }));
  const params = {
    model: MODEL, max_tokens: 16000,
    system: INSTRUCTIONS,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
    messages: [{ role: 'user', content: [...images, { type: 'text', text: `Transcribe this recipe (${images.length} page image${images.length > 1 ? 's' : ''}).` }] }],
  };
  const t0 = performance.now();
  let msg;
  try {
    // if the request is declined by a safety check, let the API retry it on another model
    msg = await client.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
  } catch (e) {
    if (e?.status !== 400) throw e;
    msg = await client.messages.create(params); // same request without the fallback option
  }
  const ms = performance.now() - t0;
  if (msg.stop_reason === 'refusal') throw new Error('Claude declined to read this page.');
  if (msg.stop_reason === 'max_tokens') throw new Error('The answer was cut off (too long).');
  const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  const data = JSON.parse(text);
  const u = msg.usage;
  const cost = u.input_tokens * PRICE.input + u.output_tokens * PRICE.output;
  return { data, usage: { input: u.input_tokens, output: u.output_tokens }, cost, ms, model: msg.model };
}
