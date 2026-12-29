// Starting categories and a handful of sample recipes (tagged "sample" so
// they can be removed in one tap from More → Sample recipes).

const sub = (...names) => names.map((name) => ({ id: slug(name), name }));
export function slug(s) {
  return String(s).toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'x';
}

// Bump when the built-in category layout changes and existing boxes need moving.
export const CATEGORY_VERSION = 2;

// The sections a recipe box starts with (since the 2026-12 change). "Unsorted" is permanent:
// anything without a clear home waits there, so no recipe is ever homeless.
export const UNSORTED = 'unsorted';
export const SECTIONS = [
  { id: 'soup', name: 'Soup', icon: 'soup', color: '#E0694B', subcategories: [] },
  { id: 'salads', name: 'Salads', icon: 'salad', color: '#5FA05C', subcategories: [] },
  { id: 'vegetables', name: 'Vegetables', icon: 'sides', color: '#E58A33', subcategories: [] },
  { id: 'beans', name: 'Beans', icon: 'beans', color: '#9A5878', subcategories: [] },
  { id: 'tofu', name: 'Tofu', icon: 'tofu', color: '#B98E3E', subcategories: [] },
  { id: 'pasta', name: 'Pasta', icon: 'pasta', color: '#D9A520', subcategories: [] },
  { id: 'burgers', name: 'Burgers', icon: 'burger', color: '#C2523D', subcategories: [] },
  { id: 'meat', name: 'Meat', icon: 'meat', color: '#8C4A3F', subcategories: [] },
  { id: 'fish', name: 'Fish', icon: 'fish', color: '#4A88C4', subcategories: [] },
  { id: 'sauces', name: 'Sauces', icon: 'sauces', color: '#7F9233', subcategories: [] },
  { id: UNSORTED, name: 'Unsorted', icon: 'inbox', color: '#8A8079', subcategories: [] },
];

// The layout before the change (kept so old backups and boxes can be read and moved).
export const OLD_CATEGORIES = [
  { id: 'soups', name: 'Soups', icon: 'soup', color: '#E0694B', subcategories: sub('Brothy', 'Creamy', 'Chowders') },
  { id: 'salads', name: 'Salads', icon: 'salad', color: '#5FA05C', subcategories: sub('Green', 'Grain', 'Slaws') },
  { id: 'mains', name: 'Mains', icon: 'mains', color: '#2E7F87', subcategories: sub('Chicken', 'Beef & Pork', 'Fish & Seafood', 'Vegetarian', 'Beans', 'Tofu', 'Pasta') },
  { id: 'sides', name: 'Sides', icon: 'sides', color: '#E58A33', subcategories: sub('Vegetables', 'Potatoes & Grains') },
  { id: 'breads', name: 'Breads', icon: 'breads', color: '#B98E3E', subcategories: sub('Yeast Breads', 'Quick Breads') },
  { id: 'breakfast', name: 'Breakfast', icon: 'breakfast', color: '#D9A520', subcategories: sub('Pancakes & Waffles', 'Eggs', 'Baked') },
  { id: 'desserts', name: 'Desserts', icon: 'desserts', color: '#D9668C', subcategories: sub('Cookies & Bars', 'Cakes', 'Pies & Tarts') },
  { id: 'drinks', name: 'Drinks', icon: 'drinks', color: '#4A88C4', subcategories: sub('Coffee', 'Cocktails', 'Smoothies') },
  { id: 'sauces-and-dressings', name: 'Sauces & Dressings', icon: 'sauces', color: '#7F9233', subcategories: sub('Dressings', 'Sauces', 'Condiments') },
];
export const DEFAULT_CATEGORIES = SECTIONS;

// Where the food comes from, separate from the category (what kind of dish it is).
export const DEFAULT_CUISINES = ['Italian', 'Mexican', 'Thai', 'Indian', 'Greek', 'Japanese', 'Chinese', 'French', 'Middle Eastern', 'American', 'Korean', 'Vietnamese', 'Spanish', 'Moroccan'].map((name) => ({ id: slug(name), name }));
// A recipe marked "no particular cuisine" (so it stops showing as untagged).
export const NO_CUISINE = 'none';

// Colors offered when creating a category
export const CATEGORY_COLORS = ['#E0694B', '#5FA05C', '#9A5878', '#2E7F87', '#E58A33', '#B98E3E', '#D9A520', '#D9668C', '#4A88C4', '#7F9233', '#7A6BC2', '#C2523D', '#3E9C86', '#8C6A4F'];

const I = (amount, unit, item) => ({ amount, unit, item });
const H = (item) => ({ amount: '', unit: '', item, heading: true });

const day = 86400000;
const base = Date.parse('2026-12-01T12:00:00Z');

export const SAMPLE_RECIPES = [
  {
    id: 'sample-tomato-bean-soup', title: 'Smoky Tomato & White Bean Soup', source: 'manual',
    category: 'soups', subcategory: 'brothy', tags: ['vegetarian', 'quick', 'family favorite', 'sample'],
    servings: '4', prep_time: 10, cook_time: 30, is_favorite: true,
    ingredients: [I('2', 'tbsp', 'olive oil'), I('1', '', 'yellow onion, diced'), I('3', 'cloves', 'garlic, sliced'), I('1 1/2', 'tsp', 'smoked paprika'), I('1', '(28-oz) can', 'crushed tomatoes'), I('2', '(15-oz) cans', 'cannellini beans, drained'), I('4', 'cups', 'vegetable broth'), I('1', '', 'Parmesan rind (optional)'), I('2', 'handfuls', 'baby spinach'), I('', '', 'Salt and pepper, to taste')],
    steps: ['Warm the olive oil in a large pot over medium heat. Add the onion with a pinch of salt and cook until soft and golden at the edges, about 8 minutes.', 'Stir in the garlic and smoked paprika and cook for 1 minute, just until fragrant.', 'Add the tomatoes, beans, broth, and Parmesan rind. Bring to a simmer, then lower the heat and cook for 20 minutes so the flavors meld.', 'Mash a few beans against the side of the pot to thicken the soup. Stir in the spinach until wilted.', 'Fish out the rind, season well with salt and pepper, and serve with crusty bread.'],
    notes: 'Even better the next day. Freezes well for up to 3 months.',
  },
  {
    id: 'sample-cauliflower-soup', title: 'Creamy Roasted Cauliflower Soup', source: 'manual',
    category: 'soups', subcategory: 'creamy', tags: ['vegetarian', 'sample'], servings: '6', prep_time: 15, cook_time: 45, is_favorite: false,
    ingredients: [I('1', 'large head', 'cauliflower, cut into florets'), I('3', 'tbsp', 'olive oil'), I('1', '', 'leek, white and light green parts, sliced'), I('2', 'cloves', 'garlic'), I('5', 'cups', 'chicken or vegetable broth'), I('1/2', 'cup', 'heavy cream'), I('1/4', 'tsp', 'freshly grated nutmeg'), I('', '', 'Chives, for serving')],
    steps: ['Heat the oven to 425°F. Toss the cauliflower with 2 tablespoons of oil and a big pinch of salt, then roast until deeply browned, about 30 minutes.', 'Meanwhile, soften the leek in the remaining oil in a soup pot for 6 minutes. Add the garlic for the last minute.', 'Add the roasted cauliflower and broth and simmer for 10 minutes.', 'Blend until completely smooth, stir in the cream and nutmeg, and season to taste. Top with chives.'],
    notes: 'Save a few roasted florets to scatter on top.',
  },
  {
    id: 'sample-corn-chowder', title: 'Sweet Corn & Potato Chowder', source: 'manual',
    category: 'soups', subcategory: 'chowders', tags: ['summer', 'sample'], servings: '6', prep_time: 20, cook_time: 35, is_favorite: false,
    ingredients: [I('4', 'slices', 'thick-cut bacon, chopped'), I('1', '', 'onion, diced'), I('2', 'stalks', 'celery, diced'), I('1', 'lb', 'Yukon Gold potatoes, cubed'), I('4', 'ears', 'corn, kernels cut off (cobs reserved)'), I('4', 'cups', 'chicken broth'), I('1', 'cup', 'half-and-half'), I('2', 'sprigs', 'thyme')],
    steps: ['Crisp the bacon in a Dutch oven. Scoop it out and leave the fat behind.', 'Cook the onion and celery in the fat until soft, about 7 minutes.', 'Add the potatoes, broth, thyme, and the bare corn cobs. Simmer until the potatoes are tender, about 15 minutes.', 'Remove the cobs and thyme. Add the corn kernels and half-and-half and simmer 5 minutes more.', 'Blend one third of the chowder and stir it back in. Serve topped with the bacon.'],
    notes: '',
  },
  {
    id: 'sample-farro-salad', title: 'Lemony Farro Salad with Herbs', source: 'manual',
    category: 'salads', subcategory: 'grain', tags: ['vegetarian', 'make-ahead', 'potluck', 'sample'], servings: '4', prep_time: 15, cook_time: 25, is_favorite: true,
    ingredients: [I('1', 'cup', 'farro'), I('1', '', 'English cucumber, diced'), I('1', 'cup', 'cherry tomatoes, halved'), I('1/2', 'cup', 'crumbled feta'), I('1', 'cup', 'mixed parsley, mint, and dill'), I('1/4', 'cup', 'toasted pistachios'), H('For the dressing:'), I('1', '', 'lemon, zested and juiced'), I('1/4', 'cup', 'olive oil'), I('1', 'tsp', 'honey'), I('1/2', 'tsp', 'kosher salt')],
    steps: ['Cook the farro in plenty of salted boiling water until tender but still chewy, 20 to 25 minutes. Drain and spread on a tray to cool.', 'Whisk the dressing ingredients together in a large bowl.', 'Add the farro and toss while it is still a little warm so it drinks up the dressing.', 'Fold in the cucumber, tomatoes, feta, and herbs. Scatter the pistachios over the top just before serving.'],
    notes: 'Keeps 3 days in the fridge; add the herbs and nuts the day you serve it.',
  },
  {
    id: 'sample-lime-slaw', title: 'Crunchy Cabbage Slaw with Lime', source: 'manual',
    category: 'salads', subcategory: 'slaws', tags: ['vegetarian', 'quick', 'sample'], servings: '6', prep_time: 15, cook_time: 0, is_favorite: false,
    ingredients: [I('1/2', 'head', 'green cabbage, thinly sliced'), I('1/4', 'head', 'red cabbage, thinly sliced'), I('2', '', 'carrots, grated'), I('3', '', 'scallions, sliced'), I('1/2', 'cup', 'cilantro leaves'), I('2', '', 'limes, juiced'), I('3', 'tbsp', 'neutral oil'), I('1', 'tsp', 'sugar')],
    steps: ['Toss the cabbages and carrots with a big pinch of salt and let sit for 10 minutes to soften slightly.', 'Whisk the lime juice, oil, and sugar. Pour over the vegetables and toss with the scallions and cilantro.'],
    notes: 'Perfect with tacos or anything off the grill.',
  },
  {
    id: 'sample-chickpeas-greens', title: 'Braised Chickpeas with Greens & Garlic', source: 'manual',
    category: 'mains', subcategory: 'beans', tags: ['vegetarian', 'vegan', 'quick', 'braised', 'sample'], servings: '4', prep_time: 10, cook_time: 25, is_favorite: true,
    ingredients: [I('1/4', 'cup', 'olive oil'), I('6', 'cloves', 'garlic, thinly sliced'), I('1/2', 'tsp', 'red pepper flakes'), I('2', '(15-oz) cans', 'chickpeas, drained'), I('1', 'bunch', 'kale or chard, chopped'), I('1', 'cup', 'vegetable broth'), I('1', '', 'lemon')],
    steps: ['Warm the oil and garlic together in a wide skillet over medium-low heat until the garlic turns pale gold.', 'Add the pepper flakes and chickpeas and fry, stirring now and then, until the chickpeas blister, about 8 minutes.', 'Add the greens and broth, cover, and braise for 10 minutes.', 'Uncover, simmer until saucy, and finish with lemon juice and plenty of black pepper.'],
    notes: 'Spoon over toast or polenta. A fried egg on top never hurts.',
  },
  {
    id: 'sample-sheet-pan-chicken', title: 'Sheet-Pan Chicken with Lemon & Olives', source: 'manual',
    category: 'mains', subcategory: 'chicken', tags: ['weeknight', 'one pan', 'sample'], servings: '4', prep_time: 15, cook_time: 40, is_favorite: false,
    ingredients: [I('2', 'lb', 'bone-in chicken thighs'), I('1', 'lb', 'baby potatoes, halved'), I('1', '', 'lemon, thinly sliced'), I('1/2', 'cup', 'Castelvetrano olives'), I('1', '', 'red onion, cut into wedges'), I('3', 'tbsp', 'olive oil'), I('2', 'tsp', 'dried oregano')],
    steps: ['Heat the oven to 425°F.', 'Toss everything except the chicken on a sheet pan with half the oil, the oregano, salt, and pepper.', 'Nestle the chicken in skin-side up, rub with the remaining oil, and season well.', 'Roast until the skin is crisp and the potatoes are golden, 35 to 40 minutes.'],
    notes: '',
  },
  {
    id: 'sample-focaccia', title: 'Weeknight Rosemary Focaccia', source: 'manual',
    category: 'breads', subcategory: 'yeast-breads', tags: ['vegetarian', 'sample'], servings: '8', prep_time: 15, cook_time: 25, is_favorite: false,
    ingredients: [I('4', 'cups', 'all-purpose flour'), I('2', 'tsp', 'kosher salt'), I('2 1/4', 'tsp', 'instant yeast'), I('2', 'cups', 'warm water'), I('6', 'tbsp', 'olive oil, divided'), I('2', 'sprigs', 'rosemary'), I('', '', 'Flaky salt')],
    steps: ['Stir the flour, salt, yeast, and water into a shaggy dough. Cover and let rise until doubled, about 2 hours.', 'Pour 4 tablespoons of oil into a 9×13 pan. Turn the dough into the pan and let it relax for 30 minutes.', 'Dimple the dough all over with oiled fingers. Drizzle with the remaining oil and scatter with rosemary and flaky salt.', 'Bake at 450°F until deep golden, 22 to 25 minutes.'],
    notes: 'Rise time is mostly hands-off.',
  },
  {
    id: 'sample-pancakes', title: 'Fluffy Buttermilk Pancakes', source: 'manual',
    category: 'breakfast', subcategory: 'pancakes-and-waffles', tags: ['vegetarian', 'weekend', 'family favorite', 'sample'], servings: '4', prep_time: 10, cook_time: 15, is_favorite: false,
    ingredients: [I('2', 'cups', 'all-purpose flour'), I('2', 'tbsp', 'sugar'), I('1 1/2', 'tsp', 'baking powder'), I('1/2', 'tsp', 'baking soda'), I('1/2', 'tsp', 'salt'), I('2', 'cups', 'buttermilk'), I('2', '', 'eggs'), I('3', 'tbsp', 'melted butter')],
    steps: ['Whisk the dry ingredients in one bowl and the wet ingredients in another.', 'Pour wet into dry and stir just until combined. A few lumps are good.', 'Cook 1/4-cup scoops on a buttered griddle over medium heat until bubbles pop on top, then flip and cook 1 minute more.'],
    notes: '',
  },
  {
    id: 'sample-brown-butter-cookies', title: 'Brown Butter Chocolate Chip Cookies', source: 'manual',
    category: 'desserts', subcategory: 'cookies-and-bars', tags: ['vegetarian', 'holiday', 'sample'], servings: '24 cookies', prep_time: 20, cook_time: 12, is_favorite: true,
    ingredients: [I('1', 'cup', 'unsalted butter'), I('1', 'cup', 'dark brown sugar'), I('1/2', 'cup', 'granulated sugar'), I('2', '', 'eggs'), I('2', 'tsp', 'vanilla'), I('2 1/4', 'cups', 'all-purpose flour'), I('1', 'tsp', 'baking soda'), I('1', 'tsp', 'kosher salt'), I('10', 'oz', 'dark chocolate, chopped')],
    steps: ['Brown the butter in a light-colored pan, swirling, until it smells nutty and flecks turn amber. Pour into a bowl and cool 10 minutes.', 'Whisk in both sugars, then the eggs and vanilla until glossy.', 'Fold in the flour, baking soda, and salt, then the chocolate. Chill the dough for at least 1 hour.', 'Scoop 2-tablespoon balls onto lined sheets and bake at 350°F for 11 to 12 minutes, until the edges are set.'],
    notes: 'A sprinkle of flaky salt before baking is a must.',
  },
  {
    id: 'sample-oat-latte', title: 'Iced Brown Sugar Oat Latte', source: 'manual',
    category: 'drinks', subcategory: 'coffee', tags: ['vegan', 'quick', 'sample'], servings: '1', prep_time: 5, cook_time: 0, is_favorite: false,
    ingredients: [I('2', 'shots', 'espresso (or 1/2 cup strong coffee)'), I('1', 'tbsp', 'brown sugar syrup'), I('1/8', 'tsp', 'cinnamon'), I('3/4', 'cup', 'oat milk'), I('', '', 'Ice')],
    steps: ['Shake the hot espresso, syrup, and cinnamon with ice until frothy.', 'Pour into a glass of ice and top with oat milk.'],
    notes: 'Syrup: simmer equal parts brown sugar and water until dissolved. Keeps 2 weeks.',
  },
  {
    id: 'sample-tahini-dressing', title: 'Lemon Tahini Dressing', source: 'manual',
    category: 'sauces-and-dressings', subcategory: 'dressings', tags: ['vegan', 'quick', 'sample'], servings: '1 cup', prep_time: 5, cook_time: 0, is_favorite: false,
    ingredients: [I('1/2', 'cup', 'tahini'), I('1/4', 'cup', 'lemon juice'), I('1', 'clove', 'garlic, grated'), I('1', 'tsp', 'maple syrup'), I('1/2', 'tsp', 'salt'), I('4–6', 'tbsp', 'ice water')],
    steps: ['Whisk the tahini, lemon, garlic, maple, and salt. It will seize up — that is normal.', 'Whisk in ice water a tablespoon at a time until creamy and pourable.'],
    notes: '',
  },
].map((r, i) => ({
  source_url: '', hero_image: null, original_photos: [],
  date_added: new Date(base + i * day).toISOString(),
  updated_at: new Date(base + i * day).toISOString(),
  ...r,
}));
