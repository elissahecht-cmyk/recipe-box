import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planSwitch, sectionForName } from '../js/lib/sections.js';
import { OLD_CATEGORIES, SAMPLE_RECIPES } from '../js/defaults.js';

const sub = (...n) => n.map((name) => ({ id: name.toLowerCase().replace(/&/g, 'and').replace(/[^a-z]+/g, '-'), name }));

test('old default layout: clear cases move, the rest wait in Unsorted', () => {
  const recipes = [
    { id: 'a', title: 'Brothy beans', category: 'soups', subcategory: 'brothy' },
    { id: 'b', title: 'Penne', category: 'mains', subcategory: 'pasta' },
    { id: 'c', title: 'Salmon', category: 'mains', subcategory: 'fish-and-seafood' },
    { id: 'd', title: 'Roast chicken', category: 'mains', subcategory: 'chicken' },
    { id: 'e', title: 'Pork chops', category: 'mains', subcategory: 'beef-and-pork' },
    { id: 'f', title: 'Frittata', category: 'mains', subcategory: 'vegetarian' },
    { id: 'g', title: 'Mystery main', category: 'mains', subcategory: null },
    { id: 'h', title: 'Roasted carrots', category: 'sides', subcategory: 'vegetables' },
    { id: 'i', title: 'Rice pilaf', category: 'sides', subcategory: 'potatoes-and-grains' },
    { id: 'j', title: 'Tahini dressing', category: 'sauces-and-dressings', subcategory: 'dressings' },
    { id: 'k', title: 'Brownies', category: 'desserts', subcategory: 'cookies-and-bars' },
    { id: 'l', title: 'Lost recipe', category: 'deleted-cat', subcategory: null },
    { id: 'm', title: 'Tofu stir fry', category: 'mains', subcategory: 'tofu' },
    { id: 'n', title: 'Chili', category: 'mains', subcategory: 'beans' },
  ];
  const { categories, moves } = planSwitch(OLD_CATEGORIES, recipes);
  const to = Object.fromEntries(moves.map((m) => [m.id, m.to + (m.toSub ? '/' + m.toSub : '')]));
  assert.deepEqual(to, { a: 'soup/brothy', b: 'pasta', c: 'fish', d: 'meat', e: 'meat', f: 'unsorted', g: 'unsorted', h: 'vegetables', i: 'unsorted', j: 'sauces/dressings', k: 'unsorted', l: 'unsorted', m: 'tofu', n: 'beans' });
  assert.equal(moves.length, recipes.length);
  assert.deepEqual(categories.map((c) => c.name), ['Soup', 'Salads', 'Vegetables', 'Beans', 'Tofu', 'Pasta', 'Burgers', 'Meat', 'Fish', 'Sauces', 'Unsorted']);
  assert.deepEqual(categories.find((c) => c.id === 'soup').subcategories.map((x) => x.name), ['Brothy', 'Creamy', 'Chowders']);
  assert.deepEqual(categories.find((c) => c.id === 'sauces').subcategories.map((x) => x.name), ['Dressings', 'Condiments']);
});

test('a renamed layout with a Protein section', () => {
  const cats = [
    { id: 'soups-and-stews', name: 'Soups & Stews', subcategories: [] },
    { id: 'protein', name: 'Protein', subcategories: sub('Chicken', 'Beef', 'Fish', 'Tofu', 'Eggs') },
    { id: 'veg', name: 'Veggies', subcategories: sub('Roasted') },
    { id: 'burgers', name: 'Burgers', subcategories: sub('Beef', 'Veggie') },
  ];
  const recipes = [
    { id: 1, category: 'protein', subcategory: 'chicken' }, { id: 2, category: 'protein', subcategory: 'fish' },
    { id: 3, category: 'protein', subcategory: 'tofu' }, { id: 4, category: 'protein', subcategory: 'eggs' },
    { id: 5, category: 'protein', subcategory: null }, { id: 6, category: 'veg', subcategory: 'roasted' },
    { id: 7, category: 'soups-and-stews', subcategory: null }, { id: 8, category: 'burgers', subcategory: 'beef' },
  ];
  const { categories, moves } = planSwitch(cats, recipes);
  assert.deepEqual(moves.map((m) => m.to + (m.toSub ? '/' + m.toSub : '')), ['meat', 'fish', 'tofu', 'unsorted', 'unsorted', 'vegetables/roasted', 'soup', 'burgers/beef']);
});

test('names', () => {
  assert.equal(sectionForName('Fish & Seafood'), 'fish');
  assert.equal(sectionForName('Sauces & Dressings'), 'sauces');
  assert.equal(sectionForName('Desserts'), null);
});

test('every sample lands somewhere', () => {
  const { moves } = planSwitch(OLD_CATEGORIES, SAMPLE_RECIPES);
  assert.equal(moves.length, SAMPLE_RECIPES.length);
});
