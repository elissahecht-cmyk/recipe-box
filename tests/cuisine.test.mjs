// The cuisine guess: right when the signs are clear, blank when they aren't.
// Run: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guessCuisine } from '../js/lib/cuisine.js';
import { DEFAULT_CUISINES, SAMPLE_RECIPES } from '../js/defaults.js';

const C = DEFAULT_CUISINES;
const R = (title, items = []) => ({ title, ingredients: items.map((item) => ({ amount: '', unit: '', item })) });
const CASES = [
  ['Pad Thai', [], 'thai'],
  ['Weeknight Green Curry with Chicken', ['coconut milk', 'green curry paste', 'fish sauce'], 'thai'],
  ['Classic Lasagna', ['ricotta', 'mozzarella', 'lasagna noodles'], 'italian'],
  ['Mushroom Risotto', ['arborio rice', 'parmesan', 'white wine'], 'italian'],
  ['Chicken Tikka Masala', ['garam masala', 'yogurt', 'tomato'], 'indian'],
  ['Red Lentil Dal', ['red lentils', 'turmeric', 'cumin seeds', 'ghee'], 'indian'],
  ['Carnitas Tacos', ['pork shoulder', 'corn tortillas', 'lime'], 'mexican'],
  ['Spanakopita', ['spinach', 'feta', 'phyllo'], 'greek'],
  ['Miso Glazed Salmon', ['salmon', 'white miso', 'mirin'], 'japanese'],
  ['Kung Pao Chicken', ['chicken thighs', 'peanuts', 'sichuan peppercorns'], 'chinese'],
  ['Coq au Vin', ['chicken', 'red wine', 'lardons'], 'french'],
  ['Shakshuka', ['eggs', 'tomatoes', 'cumin'], 'middle-eastern'],
  ['Mom’s Meatloaf', ['ground beef', 'ketchup', 'breadcrumbs'], 'american'],
  ['Kimchi Fried Rice', ['kimchi', 'gochujang', 'rice'], 'korean'],
  ['Beef Pho', ['rice noodles', 'star anise', 'beef bones'], 'vietnamese'],
  ['Seafood Paella', ['bomba rice', 'saffron', 'shrimp'], 'spanish'],
  ['Chicken Tagine with Apricots', ['ras el hanout', 'preserved lemon', 'apricots'], 'moroccan'],
  ['Avgolemono', ['chicken', 'orzo', 'lemon', 'eggs'], 'greek'],
  ['Lemon Chicken Orzo Soup', ['chicken', 'orzo', 'lemon', 'dill'], null], // could be anything
  ['Thai Fried Rice', ['jasmine rice', 'fish sauce'], 'thai'], // the name in the title wins over "fried rice"
  ['Feta and Farro Salad', ['farro', 'feta', 'lemon', 'dill'], null],
  // no clear signs: stay blank
  ['Roasted Vegetables', ['carrots', 'olive oil', 'salt'], null],
  ['Green Smoothie', ['spinach', 'banana', 'almond milk'], null],
  ['Simple Vinaigrette', ['olive oil', 'vinegar', 'mustard'], null],
  ['Chicken Soup', ['chicken', 'carrots', 'celery', 'noodles'], null],
  ['Coconut Curry Noodle Soup', ['coconut milk', 'lemongrass', 'fish sauce', 'rice noodles'], null], // Thai or Vietnamese: unsure
  ['Garlic Bread', ['butter', 'garlic', 'parsley'], null],
];
for (const [title, items, want] of CASES) test(`${title} → ${want || 'blank'}`, () => assert.equal(guessCuisine(R(title, items), C), want));

test('a cuisine you added is found by its name in the title', () => assert.equal(guessCuisine(R('Ethiopian Red Lentil Stew'), [...C, { id: 'ethiopian', name: 'Ethiopian' }]), 'ethiopian'));
test('a cuisine you deleted is never guessed', () => assert.equal(guessCuisine(R('Pad Thai'), C.filter((c) => c.id !== 'thai')), null));
test('sample recipes', () => { for (const r of SAMPLE_RECIPES) console.log('   ', r.title, '→', guessCuisine(r, C)); });
