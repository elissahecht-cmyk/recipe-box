// The output contract for reading a recipe photo with Claude.
// TRANSCRIPTION is what the model must return (verbatim text, nothing split or fixed).
// RESULT is what the app keeps after its own code has split and checked it.
// schema/recipe-reading.schema.json is generated from this file (JSON Schema 2020-12).

const LINE = { type: 'object', additionalProperties: false, required: ['raw', 'bold', 'unclear'], properties: {
  raw: { type: 'string', description: 'The printed line exactly as it appears, character for character.' },
  bold: { type: ['string', 'null'], description: 'The part of the line printed in bold, exactly, or null if none.' },
  unclear: { type: 'boolean', description: 'True if any word in this line could not be read with certainty.' },
} };

export const TRANSCRIPTION = {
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

const ING = { type: 'object', additionalProperties: false, required: ['raw', 'quantity', 'quantity_max', 'unit', 'unit_text', 'size', 'item', 'prep', 'note'], properties: {
  raw: { type: 'string', description: 'The printed line, unchanged.' },
  quantity: { type: ['string', 'null'], description: 'e.g. "1 1/2" (fraction glyphs written out)' },
  quantity_max: { type: ['string', 'null'], description: 'Upper end of a range such as "1-2"' },
  unit: { type: ['string', 'null'], description: 'Canonical unit, e.g. "tablespoon"' },
  unit_text: { type: ['string', 'null'], description: 'The unit as printed, e.g. "tbsp"' },
  size: { type: ['string', 'null'], description: 'Package size, e.g. "14 oz"' },
  item: { type: 'string' },
  prep: { type: ['string', 'null'], description: 'e.g. "finely chopped"' },
  note: { type: ['string', 'null'], description: 'e.g. "to taste", "optional"' },
} };

export const RESULT = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  $id: 'https://elissahecht-cmyk.github.io/recipe-box/schema/recipe-reading.schema.json',
  title: 'Recipe Box: a recipe read from photos or a PDF',
  type: 'object', additionalProperties: false,
  required: ['status', 'flags', 'models', 'transcription', 'ingredients'],
  properties: {
    status: { enum: ['ok', 'needs_review', 'incomplete'] },
    flags: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['level', 'code', 'message', 'where'], properties: {
      level: { enum: ['incomplete', 'review', 'info'] }, code: { type: 'string' }, message: { type: 'string' }, where: { type: ['object', 'null'] },
    } } },
    models: { type: 'array', items: { type: 'string' }, description: 'Every model that read it, in order' },
    transcription: { $ref: '#/$defs/transcription' },
    ingredients: { type: 'array', items: { type: 'array', items: { $ref: '#/$defs/ingredient' } }, description: 'Parsed lines, one array per ingredient group' },
  },
  $defs: { transcription: TRANSCRIPTION, ingredient: ING },
};
