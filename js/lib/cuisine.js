// A careful guess at a recipe's cuisine, from its title and ingredients.
// It only answers when the signs clearly point one way; otherwise it says
// nothing (null). A blank cuisine is better than a wrong one.
//
// Each cuisine has dish names (strong: they're in the title) and telling
// ingredients (weaker: one point each, and only a few together count). Everyday
// ingredients that turn up everywhere (lemon, dill, cilantro, cumin, basil…)
// are left out on purpose. Lists are plain so they're easy to extend.

export const CUISINE_SIGNS = {
  italian: {
    dishes: ['lasagna', 'lasagne', 'risotto', 'carbonara', 'bolognese', 'cacio e pepe', 'gnocchi', 'tiramisu', 'panna cotta', 'minestrone', 'osso buco', 'piccata', 'marsala', 'parmigiana', 'parmesan chicken', 'chicken parm', 'eggplant parm', 'focaccia', 'bruschetta', 'pesto', 'arancini', 'ravioli', 'tortellini', 'cannoli', 'biscotti', 'caprese', 'puttanesca', 'amatriciana', 'cacciatore', 'ribollita', 'polenta', 'frittata', 'gelato', 'affogato', 'saltimbocca', 'ziti', 'alfredo', 'pizza', 'calzone', 'panzanella', 'pasta e fagioli', 'italian'],
    ingredients: ['parmigiano', 'pecorino', 'pancetta', 'prosciutto', 'mascarpone', 'ricotta', 'arborio', 'cannellini', 'spaghetti', 'penne', 'rigatoni', 'fettuccine', 'linguine'],
  },
  mexican: {
    dishes: ['taco', 'tacos', 'enchilada', 'burrito', 'quesadilla', 'tamale', 'pozole', 'posole', 'mole', 'guacamole', 'salsa verde', 'pico de gallo', 'carnitas', 'barbacoa', 'al pastor', 'chilaquiles', 'tostada', 'elote', 'churro', 'tres leches', 'horchata', 'fajita', 'huevos rancheros', 'sopa de lima', 'tortilla soup', 'chile relleno', 'mexican'],
    ingredients: ['tortilla', 'tortillas', 'chipotle', 'adobo', 'jalapeño', 'jalapeno', 'poblano', 'ancho', 'guajillo', 'cotija', 'queso fresco', 'masa', 'tomatillo', 'pepitas'],
  },
  thai: {
    dishes: ['pad thai', 'green curry', 'red curry', 'yellow curry', 'massaman', 'panang', 'tom yum', 'tom kha', 'larb', 'laab', 'som tam', 'pad see ew', 'pad kra pao', 'drunken noodles', 'khao soi', 'satay', 'thai'],
    ingredients: ['fish sauce', 'lemongrass', 'galangal', 'kaffir lime', 'makrut', 'thai basil', 'thai chili', 'bird\'s eye', 'curry paste', 'palm sugar', 'rice noodles'],
  },
  indian: {
    dishes: ['tikka', 'masala', 'korma', 'vindaloo', 'biryani', 'dal', 'dahl', 'daal', 'saag', 'palak', 'paneer', 'chana', 'aloo', 'gobi', 'samosa', 'pakora', 'raita', 'naan', 'chapati', 'roti', 'paratha', 'dosa', 'idli', 'butter chicken', 'rogan josh', 'jalfrezi', 'kheer', 'lassi', 'chai', 'pulao', 'indian'],
    ingredients: ['garam masala', 'turmeric', 'cardamom', 'fenugreek', 'asafoetida', 'hing', 'curry leaves', 'ghee', 'mustard seeds', 'paneer', 'basmati', 'chana dal', 'toor dal', 'urad', 'kasuri methi', 'amchur', 'coriander seeds', 'cumin seeds'],
  },
  greek: {
    dishes: ['moussaka', 'spanakopita', 'tzatziki', 'souvlaki', 'gyro', 'gyros', 'pastitsio', 'avgolemono', 'dolmades', 'baklava', 'horiatiki', 'greek salad', 'keftedes', 'galaktoboureko', 'gigantes', 'greek'],
    ingredients: ['feta', 'kalamata', 'phyllo', 'filo', 'greek yogurt'],
  },
  japanese: {
    dishes: ['sushi', 'ramen', 'udon', 'soba', 'teriyaki', 'tempura', 'miso soup', 'katsu', 'tonkatsu', 'donburi', 'gyoza', 'onigiri', 'okonomiyaki', 'yakitori', 'sukiyaki', 'shabu', 'karaage', 'matcha', 'mochi', 'miso', 'japanese'],
    ingredients: ['miso', 'mirin', 'dashi', 'sake', 'nori', 'kombu', 'bonito', 'shichimi', 'togarashi', 'furikake', 'sushi rice', 'yuzu', 'wasabi'],
  },
  chinese: {
    dishes: ['kung pao', 'mapo', 'chow mein', 'lo mein', 'fried rice', 'dumpling', 'dumplings', 'wonton', 'bao', 'char siu', 'sweet and sour', 'general tso', 'orange chicken', 'egg foo young', 'hot and sour', 'dan dan', 'congee', 'scallion pancake', 'potsticker', 'chinese'],
    ingredients: ['shaoxing', 'hoisin', 'oyster sauce', 'five spice', 'five-spice', 'sichuan', 'szechuan', 'doubanjiang', 'black bean sauce', 'bok choy', 'chinkiang', 'dark soy', 'light soy'],
  },
  french: {
    dishes: ['coq au vin', 'boeuf bourguignon', 'bourguignon', 'ratatouille', 'quiche', 'soufflé', 'souffle', 'crêpe', 'crepe', 'croissant', 'gratin dauphinois', 'cassoulet', 'bouillabaisse', 'niçoise', 'nicoise', 'tarte tatin', 'crème brûlée', 'creme brulee', 'madeleine', 'clafoutis', 'béarnaise', 'bearnaise', 'hollandaise', 'beurre blanc', 'vichyssoise', 'french onion', 'croque', 'pot-au-feu', 'blanquette', 'provençal', 'provencal', 'french'],
    ingredients: ['gruyère', 'gruyere', 'herbes de provence', 'crème fraîche', 'creme fraiche', 'cognac', 'chervil'],
  },
  'middle-eastern': {
    dishes: ['hummus', 'falafel', 'shawarma', 'tabbouleh', 'tabouli', 'fattoush', 'baba ganoush', 'baba ghanoush', 'shakshuka', 'kofta', 'kebab', 'kibbeh', 'mujadara', 'labneh', 'muhammara', 'manakish', 'za\'atar', 'zaatar', 'freekeh', 'maqluba', 'fatteh', 'halva', 'middle eastern', 'lebanese', 'persian', 'israeli', 'turkish'],
    ingredients: ['tahini', 'sumac', 'za\'atar', 'zaatar', 'pomegranate molasses', 'aleppo', 'urfa', 'baharat', 'bulgur', 'labneh', 'pita'],
  },
  american: {
    dishes: ['mac and cheese', 'mac & cheese', 'macaroni and cheese', 'meatloaf', 'pot roast', 'sloppy joe', 'buffalo', 'cornbread', 'biscuits and gravy', 'clam chowder', 'chowder', 'cobbler', 'brownie', 'brownies', 'chocolate chip cookies', 'pancakes', 'burger', 'hamburger', 'hot dog', 'pulled pork', 'barbecue', 'bbq', 'coleslaw', 'potato salad', 'deviled eggs', 'chicken and dumplings', 'jambalaya', 'gumbo', 'grits', 'apple pie', 'pumpkin pie', 'pecan pie', 'banana bread', 'blondies', 'casserole', 'american'],
    ingredients: ['ranch', 'graham cracker', 'marshmallow', 'cornmeal', 'american cheese'],
  },
  korean: {
    dishes: ['bibimbap', 'bulgogi', 'kimchi', 'japchae', 'tteokbokki', 'galbi', 'kalbi', 'sundubu', 'jjigae', 'kimbap', 'gimbap', 'bossam', 'pajeon', 'dakgalbi', 'korean'],
    ingredients: ['gochujang', 'gochugaru', 'doenjang', 'kimchi', 'korean chili', 'asian pear', 'perilla', 'rice cakes'],
  },
  vietnamese: {
    dishes: ['pho', 'phở', 'banh mi', 'bánh mì', 'bun cha', 'bún', 'goi cuon', 'spring rolls', 'summer rolls', 'nuoc cham', 'nước chấm', 'bo luc lac', 'com tam', 'cao lau', 'bun bo hue', 'vietnamese'],
    ingredients: ['fish sauce', 'rice paper', 'vermicelli', 'lemongrass'],
  },
  spanish: {
    dishes: ['paella', 'gazpacho', 'tortilla española', 'tortilla espanola', 'spanish tortilla', 'patatas bravas', 'croquetas', 'churros con chocolate', 'albondigas', 'albóndigas', 'gambas al ajillo', 'pisto', 'romesco', 'salmorejo', 'crema catalana', 'fabada', 'tapas', 'spanish'],
    ingredients: ['chorizo', 'pimentón', 'pimenton', 'manchego', 'sherry vinegar', 'serrano ham', 'jamón', 'jamon', 'bomba rice', 'piquillo'],
  },
  moroccan: {
    dishes: ['tagine', 'tajine', 'couscous', 'harira', 'chermoula', 'pastilla', 'bastilla', 'zaalouk', 'msemen', 'rfissa', 'kefta', 'moroccan'],
    ingredients: ['ras el hanout', 'preserved lemon', 'harissa'],
  },
};

const norm = (s) => String(s || '').toLowerCase().normalize('NFC');
// whole words or phrases only ("pita" not "pitas"? allow a plural s)
const has = (text, phrase) => new RegExp(`(^|[^a-z\\u00c0-\\u024f])${phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}s?(?![a-z\\u00c0-\\u024f])`, 'i').test(text);

// cuisines: the box's list ({id, name}). Custom cuisines are found by their name in the title.
// Returns {id, score, why} or null.
export function guessCuisineDetail(recipe, cuisines) {
  const title = norm(recipe.title);
  const ings = norm((recipe.ingredients || []).filter((i) => !i.heading).map((i) => i.item).join(' · '));
  const scores = [];
  for (const c of cuisines) {
    const signs = CUISINE_SIGNS[c.id] || { dishes: [], ingredients: [] };
    let score = 0; const why = []; let strong = false;
    // the cuisine's own name in the title ("Thai Peanut Noodles", "Ethiopian Lentils")
    if (has(title, norm(c.name))) { score += 10; why.push(c.name); strong = true; }
    for (const d of signs.dishes) if (has(title, d) && !why.includes(d)) { score += 5; why.push(d); strong = true; }
    let fromIngredients = 0;
    for (const i of signs.ingredients) if (has(ings, i)) { fromIngredients += 1; why.push(i); }
    score += Math.min(fromIngredients, 4); // ingredients alone can tip it, but only together
    if (score) scores.push({ id: c.id, score, why, strong });
  }
  scores.sort((a, b) => b.score - a.score);
  const [best, next] = scores;
  if (!best) return null;
  // sure enough: a dish name or the cuisine's name, or at least 3 telling ingredients,
  // and clearly ahead of the runner-up
  if (best.score < 3) return null;
  // from ingredients alone, the lead has to be wide (fish sauce + lemongrass could be Thai or Vietnamese)
  if (next && next.score > best.score * (best.strong ? 0.75 : 0.5)) return null;
  return best;
}
export function guessCuisine(recipe, cuisines) { return guessCuisineDetail(recipe, cuisines)?.id || null; }
