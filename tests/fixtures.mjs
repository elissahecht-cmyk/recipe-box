// Transcriptions shaped like Claude's answers, for the golden tests.
const L = (raw, bold = null, unclear = false) => ({ raw, bold, unclear });
const S = (number, raw, unclear = false) => ({ number, raw, unclear });
const base = { source_format: 'cookbook', title: 'Recipe', author: null, yield: null, times: [], footer_url: null, page_markers: [], continues: false, notes: [], tips: [], variations: [], unreadable: [] };

// A clean single-column cookbook page.
export const clean = { ...base, title: 'Carrot Ginger Soup', yield: 'Serves 4', times: ['Prep: 15 min', 'Cook: 30 min'],
  ingredient_groups: [{ heading: null, column: 'single', lines: [L('2 tbsp olive oil'), L('1 onion, chopped'), L('1 ½ lb carrots, peeled and sliced'), L('1 tbsp grated fresh ginger'), L('4 cups vegetable broth'), L('Salt and pepper, to taste')] }],
  steps: [S('1', 'Heat the oil in a large pot over medium heat.'), S('2', 'Add the onion and cook until soft, about 5 minutes.'), S('3', 'Add the carrots, ginger and broth. Simmer 25 minutes, then blend until smooth.')] };

// WP Recipe Maker print-out, page 1 of 2 only: bold names, no commas before notes.
export const wprmPage1 = { ...base, source_format: 'wprm_print', title: 'Green Soup', footer_url: 'https://example.com/wprm_print/green-soup', page_markers: ['Page 1 of 2'],
  ingredient_groups: [{ heading: null, column: 'single', lines: [L('3 cloves garlic minced', 'garlic'), L('1 onion finely chopped', 'onion'), L('1 cup chicken broth homemade or store-bought', 'chicken broth'), L('2 cups spinach packed', 'spinach')] }],
  steps: [S('1', 'Sauté the garlic and onion in a little oil until soft.'), S('2', 'Add the broth and bring to a simmer, then')] };

// Both pages of the same print-out.
export const wprmBoth = { ...wprmPage1, page_markers: ['Page 1 of 2', 'Page 2 of 2'],
  steps: [S('1', 'Sauté the garlic and onion in a little oil until soft.'), S('2', 'Add the broth and bring to a simmer, then add the spinach.'), S('3', 'Blend until smooth and serve hot.')] };

// Two-column cookbook where the columns got run together.
export const bleed = { ...base, title: 'Iceberg Wedge',
  ingredient_groups: [{ heading: 'Dressing', column: 'left', lines: [L('1 cup mayonnaise 2 tbsp lemon juice'), L('½ cup buttermilk')] }, { heading: 'Salad', column: 'right', lines: [L('1 head iceberg lettuce, quartered'), L('4 slices bacon, cooked and crumbled')] }],
  steps: [S('1', 'Whisk the dressing ingredients together.'), S('2', 'Spoon over the lettuce wedges and top with bacon.')] };

// Fraction glyphs lost: ½ → 12, ¾ → 34, 1½ → 112.
export const fractions = { ...base, title: 'Applesauce Cake',
  ingredient_groups: [{ heading: null, column: 'single', lines: [L('12 cup sugar'), L('34 teaspoon cinnamon'), L('112 cups flour'), L('12 ounces applesauce'), L('2 eggs')] }],
  steps: [S('1', 'Mix everything and bake at 350°F for 40 minutes.')] };

// A tip box read as a step.
export const sidebar = { ...base, title: 'Pancakes',
  ingredient_groups: [{ heading: null, column: 'single', lines: [L('1 cup flour'), L('1 cup milk'), L('1 egg')] }],
  steps: [S('1', 'Whisk everything together.'), S('2', 'Cook on a hot griddle until golden.'), S(null, 'Helpful Tip: add blueberries for a summer treat.')] };

// "Recipe continues" with no page numbers.
export const continues = { ...base, title: 'Lasagna', page_markers: ['recipe continues'], continues: true,
  ingredient_groups: [{ heading: null, column: 'single', lines: [L('1 lb ground beef'), L('9 lasagna noodles')] }],
  steps: [S('1', 'Brown the beef.')] };

// Smudged handwriting.
export const unclear = { ...base, source_format: 'handwritten', title: 'Grandma’s Rolls', unreadable: ['bottom right corner — coffee stain'],
  ingredient_groups: [{ heading: null, column: 'single', lines: [L('2 cups flour'), L('1 [?] yeast', null, true)] }],
  steps: [S('1', 'Mix and knead 10 minutes.'), S('3', 'Bake at 375°F for 15 minutes.')] };
