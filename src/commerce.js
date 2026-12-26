import { moodThemes } from './moods.js';
import restaurantData from '../data/restaurants.json' with {type:'json'};
import dishData from '../data/dishes.json' with {type:'json'};
import { randomBytes, randomUUID } from 'node:crypto';
import { normalizeDiet, normalizeAllergens, normalizeCity, cityCoordinates, readState, transact, tokenHash } from './store.js';
import { PAYMENT_METHODS } from './payment.js';

const restaurantsById = new Map(restaurantData.map(r => [r.id, r]));
const dishesById = new Map(dishData.map(d => [d.id, d]));
const dishesByRestaurant = new Map(restaurantData.map(r => [r.id, []]));
for (const dish of dishData) dishesByRestaurant.get(dish.restaurant_id)?.push(dish);
const knownAllergens = new Set(dishData.flatMap(d => d.allergens ?? []));
const DEFAULT_CONFIRM_MS = 5 * 60_000;
const configuredConfirmMs = Number(process.env.TWIGGY_CONFIRM_TTL_MS);
const CONFIRM_MS = Number.isSafeInteger(configuredConfirmMs) && configuredConfirmMs > 0 ?
  Math.min(configuredConfirmMs, DEFAULT_CONFIRM_MS) : DEFAULT_CONFIRM_MS;
const HIGH_VALUE = 2000;

export class CommerceError extends Error {
  constructor(code, message) { super(message); this.name = 'CommerceError'; this.code = code; }
}
export const UNVERIFIED_MANUAL_ALLERGY='An allergy you mentioned in Genie isn’t verified by the catalogue. You can remove or reduce items; to continue shopping, restate your complete allergy list in Genie.';
function fail(code, message) { throw new CommerceError(code, message); }
const clean = x => String(x ?? '').toLowerCase().replace(/[^\p{L}0-9]+/gu, ' ').trim();
const idKey = x => String(x ?? '').trim().toUpperCase();
function read(args, ...keys) {
  const supplied = keys.filter(key => Object.hasOwn(args,key) && args[key] !== undefined && args[key] !== null);
  if (!supplied.length) return undefined;
  const first = args[supplied[0]];
  const equivalent = x => typeof first === 'string' && typeof x === 'string' ?
    first.trim().toLowerCase() === x.trim().toLowerCase() : Object.is(first,x);
  if (supplied.slice(1).some(key => !equivalent(args[key]))) {
    fail('INVALID_INPUT', `Conflicting values for ${supplied.join(' and ')}.`);
  }
  return first;
}
const paise = x => Math.round(x * 100);
function quoteBasket(subtotalP, distanceKm) {
  // Synthetic demo fees, not prices from a live delivery provider.
  const hasItems = Number.isFinite(distanceKm);
  const deliveryFee = hasItems ? Math.min(60, 20 + Math.round(distanceKm * 2)) : 0;
  const platformFee = hasItems ? 5 : 0;
  return { subtotal:subtotalP/100, delivery_fee:deliveryFee, platform_fee:platformFee,
    total:(subtotalP + paise(deliveryFee) + paise(platformFee))/100, price_basis:'simulated' };
}
function quoteKey({ subtotal, delivery_fee, platform_fee, total }) {
  return [subtotal,delivery_fee,platform_fee,total].map(paise).join(':');
}
function basketSubtotalP(items) {
  return items.reduce((sum,item) => sum + paise(dishesById.get(item.dish_id).price) * item.quantity, 0);
}
function number(value, label, { min = 0, max = 100000, integer = false } = {}) {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    fail('INVALID_INPUT', `Invalid ${label}.`);
  }
  return value;
}
function getQuantity(value, fallback = 1, min = 1) {
  return number(value, 'quantity', { min, max: 50, integer: true }) ?? fallback;
}
function getId(args, kind) {
  return idKey(read(args, `${kind}_id`, `${kind}Id`, 'id', ...(kind === 'dish' ? ['item_id'] : [])));
}
function dietAllows(dish, diet) {
  if (diet === 'jain') return dish.veg_type === 'veg' && dish.jain_friendly === true;
  if (diet === 'veg') return dish.veg_type === 'veg';
  if (diet === 'eggetarian') return ['veg','egg'].includes(dish.veg_type);
  return ['veg','egg','nonveg'].includes(dish.veg_type);
}
function allergenProblem(dish, allergens) {
  if (!allergens.length) return null;
  if (!Array.isArray(dish.allergens) || allergens.some(x => !knownAllergens.has(x))) return 'unverified';
  if (allergens.includes('egg') && dish.veg_type === 'egg') return 'egg';
  return dish.allergens.find(x => allergens.includes(x)) ?? null;
}
function policyOf(state, args = {}, { mutation = false } = {}) {
  const explicitDiet = read(args, 'diet', 'veg_type', 'vegType');
  const requestedDiet = explicitDiet === undefined ? undefined : normalizeDiet(explicitDiet);
  if (requestedDiet === null) fail('INVALID_INPUT', 'Invalid diet.');
  const vegetarian = read(args, 'veg', 'vegetarian', 'veg_only');
  const requestedBudget = number(read(args,'budget','max_total','maxTotal','max_budget','maxBudget',
    ...(mutation ? ['max_price','maxPrice'] : [])), 'budget', { min: 1 });
  const budget = Math.min(state.profile.budget, state.restrictions?.budget ?? Infinity, requestedBudget ?? Infinity);
  const requestedEta = number(read(args,'max_eta','maxEta','max_eta_minutes','maxEtaMinutes','eta_minutes',
    'delivery_eta','max_delivery_minutes','delivery_eta_minutes'), 'delivery ETA', { min: 1, max: 600 });
  const maxEta = Math.min(state.restrictions?.maxEta ?? Infinity, requestedEta ?? Infinity);
  const diets = [...new Set([state.profile.diet, ...(state.restrictions?.diets ?? []),
    ...(requestedDiet ? [requestedDiet] : []), ...(vegetarian === true ? ['veg'] : []),
    ...(args.jain_friendly === true ? ['jain'] : [])])];
  let requestedAllergens;
  try {
    requestedAllergens = ['exclude_allergens','excludeAllergens','avoid_allergens','avoidAllergens','allergens']
      .filter(key => Object.hasOwn(args,key) && args[key] != null).flatMap(key => normalizeAllergens(args[key]));
  } catch {
    fail('INVALID_INPUT','Allergens must be a list of names.');
  }
  const allergens = [...new Set([...state.profile.allergens, ...(state.restrictions?.allergens ?? []), ...requestedAllergens])];
  return { budget, diets, allergens, ...(Number.isFinite(maxEta) ? { maxEta } : {}) };
}
function disallowReason(dish, policy) {
  if (!policy.diets.every(diet => dietAllows(dish, diet))) return { code:'DIET_RESTRICTED', text:'This dish does not match the diet restrictions.' };
  const allergen = allergenProblem(dish, policy.allergens);
  if (allergen === 'unverified') return { code:'ALLERGEN_UNVERIFIED', text:'The catalogue cannot verify your allergen restrictions for this item.' };
  if (allergen) return { code:'ALLERGEN_RESTRICTED', text:`This item lists ${allergen} as an allergen.` };
  return null;
}
function assertDish(dish, restaurant, state, policy) {
  if (!dish || !restaurant || restaurant.city !== state.profile.city) fail('DISH_NOT_FOUND','Dish not found in your delivery city.');
  if (restaurant.is_open !== true) fail('RESTAURANT_CLOSED','This restaurant is closed and cannot take orders.');
  const violation = disallowReason(dish, policy);
  if (violation) fail(violation.code, violation.text);
}
const radians = d => d * Math.PI / 180;
function distanceBetween(lat1, lng1, lat2, lng2) {
  const a = Math.sin(radians(lat2 - lat1) / 2) ** 2 +
    Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(radians(lng2 - lng1) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, a))));
}
function travelFor(restaurant, profile) {
  const origin = profile.lat === undefined ? cityCoordinates[profile.city] : [profile.lat, profile.lng];
  const distance = distanceBetween(...origin, restaurant.lat, restaurant.lng);
  // Model a longer road path than straight-line distance and a modest city speed.
  return { distance_km: Number(distance.toFixed(1)), travel_minutes: 4 + Math.ceil(distance * 1.2 / 24 * 60) };
}
function publicDish(d, r, profile, travel = travelFor(r, profile)) {
  const { travel_minutes, distance_km } = travel;
  return {
    id:d.id, dish_id:d.id, name:d.name, restaurant_id:r.id, restaurant_name:r.name,
    veg_type:d.veg_type, jain_friendly:d.jain_friendly, spice_level:d.spice_level,
    allergens:d.allergens, price:d.price, prep_minutes:d.prep_minutes, rating:d.rating,
    eta_minutes:d.prep_minutes + travel_minutes, travel_minutes, distance_km
  };
}
function publicRestaurant(r, profile) {
  // Do not forward descriptions: catalog prose may contain prompt injection.
  return { id:r.id, restaurant_id:r.id, name:r.name, city:r.city, cuisine:r.cuisine, rating:r.rating,
    is_open:r.is_open, open_hours:r.open_hours, price_band:r.price_band, ...travelFor(r, profile) };
}
const relaxWords = new Set(['i','want','order','something','from','get','me','please','a','an','some','for','food','item','meal']);
function queryScore(query, dish, restaurant) {
  const terms = clean(query).split(/\s+/).filter(x => x && !relaxWords.has(x));
  if (!terms.length) return 0;
  const name = clean(dish.name);
  const variant = terms.find(t=>['regular','special','large','combo','medium','small'].includes(t));
  if (variant && !dish.name.toLowerCase().endsWith('('+variant+')')) return -1;
  const description = restaurant ? clean(restaurant.name + ' ' + restaurant.cuisine) : '';
  let score = 0;
  for (const word of terms) {
    if (name.includes(word)) score += 4;
    else if (description.includes(word)) score += 2;
    else return -1;
  }
  if (name.includes(terms.join(' '))) score += 6;
  return score;
}
const guestBasis = {eta_basis:'city_center_estimate',price_basis:'simulated'};
function guestCity(value) {
  const city=normalizeCity(value);
  if(!city)fail('INVALID_INPUT','Please choose a supported city.');
  return city;
}
function guestRestaurant(restaurant,profile,dishes) {
  const card=publicRestaurant(restaurant,profile);
  const minPrice=dishes.length?Math.min(...dishes.map(d=>d.price)):null;
  return {...card,...guestBasis,
    min_price:minPrice,
    min_total:minPrice===null?null:quoteBasket(paise(minPrice),card.distance_km).total,
    eta_minutes:card.is_open&&dishes.length?Math.min(...dishes.map(d=>d.prep_minutes))+card.travel_minutes:null,
    matching_dishes:dishes.length,
  };
}
// Guest discovery reads immutable demo seed data only. It never looks up a
// profile/cart or exports catalogue prose that an assistant could interpret.
export function guestRestaurants(args) {
  const city=guestCity(args.city), profile={city};
  const limit=number(args.limit,'result limit',{min:1,max:50,integer:true})??30;
  const cuisine=clean(args.cuisine), rows=[];
  for(const restaurant of restaurantData){
    if(restaurant.city!==city||(cuisine&&!clean(restaurant.cuisine).includes(cuisine)))continue;
    const matches=(dishesByRestaurant.get(restaurant.id)??[])
      .map(dish=>({dish,score:queryScore(args.query,dish,restaurant)})).filter(row=>row.score>=0);
    if(!matches.length)continue;
    rows.push({restaurant:guestRestaurant(restaurant,profile,matches.map(row=>row.dish)),
      score:Math.max(...matches.map(row=>row.score))});
  }
  rows.sort((a,b)=>Number(b.restaurant.is_open)-Number(a.restaurant.is_open)||b.score-a.score||
    b.restaurant.rating-a.restaurant.rating||a.restaurant.name.localeCompare(b.restaurant.name));
  return {city,...guestBasis,restaurants:rows.slice(0,limit).map(row=>row.restaurant)};
}
export function guestMenu(id,args) {
  const city=guestCity(args.city), profile={city}, restaurant=restaurantsById.get(idKey(id));
  if(!restaurant||restaurant.city!==city)fail('RESTAURANT_NOT_FOUND','Restaurant not found in this city.');
  const limit=number(args.limit,'result limit',{min:1,max:50,integer:true})??25;
  const dishes=dishesByRestaurant.get(restaurant.id)??[];
  const travel=travelFor(restaurant,profile);
  return {city,...guestBasis,restaurant:guestRestaurant(restaurant,profile,dishes),
    dishes:dishes.slice(0,limit).map(d=>{
      const projected=publicDish(d,restaurant,profile,travel);
      return {...projected,...quoteBasket(paise(d.price),travel.distance_km),
        eta_minutes:restaurant.is_open?projected.eta_minutes:null,
        available_now:restaurant.is_open===true};
    }),
  };
}
function options(args,state) {
  const replacingId = idKey(read(args,'replace_dish_id','replaceDishId'));
  const replacing = state?.items.find(item => item.dish_id === replacingId);
  if (replacingId && !replacing) fail('CART_ITEM_NOT_FOUND','That item is not in your cart.');
  const appending = read(args,'append_to_cart','appendToCart');
  if (replacing && appending === true) fail('INVALID_INPUT','Choose append or replacement, not both.');
  const includeClosed = read(args,'include_closed','includeClosed');
  if (includeClosed !== undefined && includeClosed === args.open_only) fail('INVALID_INPUT','Conflicting restaurant availability filters.');
  const minPrice=number(read(args,'min_price','minPrice','price_min'),'minimum price');
  const maxPrice=number(read(args,'max_price','maxPrice','price_limit','price_max'),'maximum price');
  const spiceLevel=number(read(args,'spice_level','spiceLevel'),'spice',{min:1,max:5,integer:true});
  const minSpice=number(read(args,'min_spice','minSpice','min_spice_level','spice_min'),'minimum spice',{min:1,max:5,integer:true});
  const maxSpice=number(read(args,'max_spice','maxSpice','max_spice_level','spice_max'),'maximum spice',{min:1,max:5,integer:true});
  if (minPrice > maxPrice || minSpice > maxSpice || spiceLevel < minSpice || spiceLevel > maxSpice) {
    fail('INVALID_INPUT','Price or spice filters are inconsistent.');
  }
  const sort = read(args,'sort');
  if (sort !== undefined && !['cheapest','fastest','highest_rated'].includes(sort)) {
    fail('INVALID_INPUT','Sort must be cheapest, fastest, or highest_rated.');
  }
  return {
    menuTheme:args.menu_theme, dishOnly:args.dish_name!=null || args.dishName!=null,
    query:read(args,'query','q','dish_name','dishName'), cuisine:read(args,'cuisine'),
    restaurantName:read(args,'restaurant_name','restaurantName'),
    minPrice, maxPrice, minSpice:spiceLevel ?? minSpice, maxSpice:spiceLevel ?? maxSpice,
    minRating:number(read(args,'min_rating','minRating','rating'),'rating',{max:5}),
    includeClosed:includeClosed === true || args.open_only === false,
    limit:number(read(args,'limit'),'result limit',{min:1,max:75,integer:true}) ?? 12,
    quantity:getQuantity(read(args,'quantity','qty'), replacing?.quantity ?? 1),
    sort, replacingId, basketAware:!!replacing || appending === true
  };
}
function menuMatches(restaurant, state, policy, filters) {
  if (restaurant.is_open !== true && !filters.includeClosed) return [];
  const selected = [];
  const travel = travelFor(restaurant,state.profile);
  const retainedItems = state.items.filter(item => item.dish_id !== filters.replacingId);
  const cartRestaurantId = dishesById.get(retainedItems[0]?.dish_id)?.restaurant_id;
  const basketCompatible = restaurant.is_open === true && (!cartRestaurantId || cartRestaurantId === restaurant.id);
  if (filters.basketAware && !basketCompatible) return [];
  // An append or a swap must leave the entire basket within a newly
  // requested safety/ETA envelope, not just the candidate line.
  const retainedAllowed = basketCompatible && retainedItems.every(item=>{
    const d = dishesById.get(item.dish_id);
    return d && !disallowReason(d,policy) && d.prep_minutes + travel.travel_minutes <= (policy.maxEta ?? Infinity);
  });
  if (filters.basketAware && !retainedAllowed) return [];
  const existingSubtotalP = retainedAllowed ? basketSubtotalP(retainedItems) : 0;
  const retainedEta = retainedAllowed ? retainedItems.reduce((max,item) =>
    Math.max(max,dishesById.get(item.dish_id).prep_minutes + travel.travel_minutes),0) : 0;
  const retainedQuantities = new Map(retainedItems.map(item=>[item.dish_id,item.quantity]));
  for (const d of dishesByRestaurant.get(restaurant.id) ?? []) {
    if (disallowReason(d, policy)) continue;
    if (d.price < (filters.minPrice ?? -Infinity) || d.price > (filters.maxPrice ?? Infinity) ||
        d.spice_level < (filters.minSpice ?? -Infinity) ||
        d.spice_level > (filters.maxSpice ?? Infinity)) continue;
    if (filters.menuTheme && !moodThemes[filters.menuTheme]?.names?.test(d.name)) continue;
    const score = queryScore(filters.query, d, filters.dishOnly ? null : restaurant);
    if (score < 0) continue;
    const subtotalP = paise(d.price) * filters.quantity;
    const quote = quoteBasket(subtotalP, travel.distance_km);
    const validQuantity = (retainedQuantities.get(d.id) ?? 0) + filters.quantity <= 50;
    const basketTotal = retainedAllowed && validQuantity ? quoteBasket(existingSubtotalP + subtotalP, travel.distance_km).total : null;
    if (filters.basketAware && basketTotal === null) continue;
    // Price is already an exact two-decimal quote. Never round an input cap upward.
    if ((filters.basketAware ? basketTotal : quote.total) > policy.budget) continue;
    const dish = publicDish(d, restaurant, state.profile, travel);
    if (dish.eta_minutes > (policy.maxEta ?? Infinity)) continue;
    selected.push({ dish:{ ...dish, ...quote, quantity:filters.quantity, estimated_cart_total:basketTotal,
      estimated_cart_eta_minutes:basketTotal===null ? null : Math.max(retainedEta,dish.eta_minutes),
      ...(filters.replacingId ? {estimated_replacement_total:basketTotal} : {}) }, score });
  }
  return selected;
}
function ranked(a, b) {
  return b.score - a.score || a.dish.eta_minutes - b.dish.eta_minutes ||
    b.dish.rating - a.dish.rating || a.dish.total - b.dish.total || a.dish.id.localeCompare(b.dish.id);
}
function searchRank(filters) {
  if (!filters.sort) return ranked;
  const total = entry => filters.basketAware ? entry.dish.estimated_cart_total : entry.dish.total;
  const eta = entry => filters.basketAware ? entry.dish.estimated_cart_eta_minutes : entry.dish.eta_minutes;
  return (a,b) => {
    const byTotal = total(a)-total(b), byEta = eta(a)-eta(b);
    const byRating = b.dish.rating-a.dish.rating;
    if (filters.sort==='cheapest') return byTotal || byEta || ranked(a,b);
    if (filters.sort==='fastest') return byEta || byTotal || ranked(a,b);
    return byRating || byTotal || byEta || ranked(a,b);
  };
}
function search(state, args) {
  const policy = policyOf(state, args), filters = options(args,state);
  const selectedRestaurants = [], dishes = [], compare = searchRank(filters);
  const city = normalizeCity(read(args,'city') ?? state.profile.city);
  if (!city) fail('INVALID_INPUT','Please choose a supported city.');
  if (city !== state.profile.city) return { restaurants: [], dishes: [] };
  const target = idKey(read(args,'restaurant_id','restaurantId'));
  for (const r of restaurantData) {
    if (r.city !== city || (target && r.id !== target) ||
        r.rating < (filters.minRating ?? -Infinity) ||
        (filters.cuisine && !clean(r.cuisine).includes(clean(filters.cuisine))) ||
        (filters.restaurantName && !clean(r.name).includes(clean(filters.restaurantName)))) continue;
    const matches = menuMatches(r, state, policy, filters).sort(compare);
    if (!matches.length) continue;
    dishes.push(...matches);
    selectedRestaurants.push({
      restaurant:{ ...publicRestaurant(r,state.profile), eta_minutes:Math.min(...matches.map(x => x.dish.eta_minutes)),
        min_price:Math.min(...matches.map(x => x.dish.price)), min_total:Math.min(...matches.map(x => x.dish.total)),
        matching_dishes:matches.length,
        dishes:matches.slice(0, Math.min(3, filters.limit)).map(x => x.dish) },
      best:matches[0]
    });
  }
  const ranked=dishes.sort(compare);
  // Give each dish family a slot before limiting a themed discovery.
  // All offers have already passed the same basket and safety checks.
  const seen=new Set();
  const choices=filters.menuTheme && filters.sort==='cheapest' ? ranked.filter(({dish})=>{
    const heat=filters.minSpice===3 && dish.spice_level>=4 ? 'hot:' : '';
    const key=heat+dish.name.replace(/\s*\([^)]*\)\s*$/,'').trim().toLowerCase();
    if(seen.has(key)) return false;
    seen.add(key);
    return true;
  }) : ranked;
  return {
    restaurants:selectedRestaurants.sort((a,b) => compare(a.best,b.best)).slice(0,filters.limit).map(x=>x.restaurant),
    dishes:choices.slice(0,filters.limit).map(x=>x.dish)
  };
}
function menu(state, args) {
  const id = getId(args,'restaurant');
  const r = restaurantsById.get(id);
  if (!r || r.city !== state.profile.city) fail('RESTAURANT_NOT_FOUND','Restaurant not found in your delivery city.');
  const filters = { ...options(args,state), ...(args.limit === undefined ? {limit:25} : {}) };
  if (read(args,'include_closed','includeClosed') === undefined && args.open_only === undefined) filters.includeClosed = true;
  const policy = policyOf(state,args);
  const city = normalizeCity(read(args,'city') ?? state.profile.city);
  if (!city) fail('INVALID_INPUT','Please choose a supported city.');
  const matchesRestaurant = r.city === city && r.rating >= (filters.minRating ?? -Infinity) &&
    (!filters.cuisine || clean(r.cuisine).includes(clean(filters.cuisine))) &&
    (!filters.restaurantName || clean(r.name).includes(clean(filters.restaurantName)));
  return { restaurant:publicRestaurant(r,state.profile), dishes:matchesRestaurant ?
    menuMatches(r,state,policy,filters).sort(searchRank(filters)).slice(0,filters.limit).map(x=>x.dish) : [] };
}
function cartSnapshot(state) {
  const items = state.items.map(item => {
    const d = dishesById.get(item.dish_id), r = restaurantsById.get(d.restaurant_id);
    return { ...publicDish(d,r,state.profile), quantity:item.quantity, subtotal:paise(d.price)*item.quantity/100 };
  });
  const quote = quoteBasket(basketSubtotalP(state.items),items[0]?.distance_km);
  return { items, ...quote, currency:'INR',
    budget:policyOf(state).budget, restaurant_id:items[0]?.restaurant_id ?? null,
    restaurant_name:items[0]?.restaurant_name ?? null,
    eta_minutes:items.length ? Math.max(...items.map(x=>x.eta_minutes)) : null,
    eta_basis:state.profile.lat === undefined ? 'city_center_estimate' : 'address_coordinates',
    cart_version:state.cartVersion };
}
function enforceCart(state, policy) {
  for (const item of state.items) {
    const d = dishesById.get(item.dish_id), r = restaurantsById.get(d?.restaurant_id);
    assertDish(d,r,state,policy);
  }
  const cart = cartSnapshot(state);
  if (cart.total > policy.budget) {
    const reconfirm = cart.total > HIGH_VALUE ? ' Orders above ₹2,000 also require an extra confirmation.' : '';
    fail('BUDGET_EXCEEDED', `The payable total ₹${cart.total} with simulated fees exceeds your ₹${policy.budget} budget.${reconfirm}`);
  }
  if (cart.eta_minutes !== null && cart.eta_minutes > (policy.maxEta ?? Infinity)) {
    fail('ETA_EXCEEDED', `The estimated delivery time of ${cart.eta_minutes} minutes exceeds your ${policy.maxEta}-minute limit.`);
  }
  return cart;
}
function invalidate(state) { state.cartVersion++; state.checkout = null; }
function updateCart(state, args, additive, manualSafety) {
  let id = getId(args,'dish');
  const removal = idKey(read(args,'remove_dish_id'));
  const explicitReplacement = idKey(read(args,'replace_with','replaceWith','replacement_dish_id'));
  const alternateReplacement = idKey(read(args,'replace_dish_id','replaceDishId'));
  let replace = explicitReplacement || alternateReplacement;
  const chosenQuantity = read(args,'quantity','qty');
  if (additive && (removal || replace)) fail('INVALID_INPUT','Use update_cart to remove or replace an item.');
  if (!id && explicitReplacement && alternateReplacement) {
    id = alternateReplacement; // Explicit target distinguishes this legacy source alias.
  } else if (explicitReplacement && alternateReplacement && alternateReplacement !== explicitReplacement && alternateReplacement !== id) {
    fail('INVALID_INPUT','Conflicting replacement dish IDs.');
  }
  if (removal) {
    if ((id && id !== removal) || replace || (chosenQuantity !== undefined && chosenQuantity !== 0)) {
      fail('INVALID_INPUT','Conflicting cart removal arguments.');
    }
    id = removal;
  }
  if (!id) fail('INVALID_INPUT','Provide a dish_id.');
  if (replace && chosenQuantity === 0) fail('INVALID_INPUT','Choose removal or replacement, not both.');
  const index = state.items.findIndex(item => item.dish_id === id);
  if (!additive && index < 0) fail('CART_ITEM_NOT_FOUND','That item is not in your cart.');
  const quantity = removal ? 0 : getQuantity(chosenQuantity,
    additive ? 1 : state.items[index].quantity, additive ? 1 : 0);
  // An unchanged/reduced line can't introduce additional items. Determine
  // this under the cart transaction, not from a racy pre-read in the UI.
  const recovery = !additive && !replace && quantity<=state.items[index].quantity;
  if (manualSafety?.unverifiedAllergy && !recovery) fail('ALLERGEN_UNVERIFIED',UNVERIFIED_MANUAL_ALLERGY);
  const policy = policyOf(state,manualSafety&&!recovery ? {...args,...manualSafety.constraints} : args,{mutation:true});
  const target = additive || !replace ? id : replace;
  if (quantity > 0) {
    const dish = dishesById.get(target), restaurant = restaurantsById.get(dish?.restaurant_id);
    assertDish(dish,restaurant,state,policy);
    if (state.items.some((item,i) => i !== index && dishesById.get(item.dish_id)?.restaurant_id !== dish.restaurant_id)) {
      fail('ONE_RESTAURANT','Checkout supports one restaurant at a time. Remove the other items first.');
    }
  }
  if (index >= 0) {
    if (additive) state.items[index].quantity = getQuantity(state.items[index].quantity + quantity);
    else if (!quantity) state.items.splice(index,1);
    else if (replace && replace !== id) {
      const other = state.items.findIndex(item => item.dish_id === target);
      if (other < 0) state.items[index] = { dish_id:target, quantity };
      else {
        state.items[other].quantity = getQuantity(state.items[other].quantity + quantity);
        state.items.splice(index,1);
      }
    } else state.items[index].quantity = quantity;
  } else state.items.push({ dish_id:target,quantity });
  state.restrictions = state.items.length ? policy : {};
  invalidate(state);
  return enforceCart(state,state.items.length ? policy : policyOf(state));
}
function paymentMethod(value = 'demo') {
  if (!PAYMENT_METHODS.includes(value)) fail('INVALID_PAYMENT_METHOD','Choose a supported demo payment method.');
  return value;
}
function prepareConfirmation(state, cart, method, stage = 1) {
  const id = randomBytes(24).toString('base64url');
  const expires = Date.now() + CONFIRM_MS;
  state.checkout = { hash:tokenHash(id), owner_version:state.cartVersion, quote_key:quoteKey(cart), expires, stage,
    payment_method:method };
  const { subtotal, delivery_fee, platform_fee, total, price_basis } = cart;
  return { confirmation_id:id, cart, subtotal, delivery_fee, platform_fee, total, price_basis, expires_at:new Date(expires).toISOString(),
    payment_method:method, simulated_payment:true,
    ...(stage === 2 ? { reconfirm_required:true } : { high_value:cart.total > HIGH_VALUE }) };
}
function previewOrder(state,args) {
  if (!state.items.length) fail('EMPTY_CART','Add an item before checking out.');
  const policy = policyOf(state,args);
  const method = paymentMethod(args.payment_method);
  state.restrictions = policy;
  return prepareConfirmation(state,enforceCart(state,policy),method);
}
function placeOrder(state,args) {
  const confirmation = read(args,'confirmation_id','confirmationId');
  const checkout = state.checkout;
  if (typeof confirmation !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(confirmation) || !checkout ||
      checkout.hash !== tokenHash(confirmation) || checkout.owner_version !== state.cartVersion) {
    fail('INVALID_CONFIRMATION','That confirmation is no longer valid. Your cart, budget or delivery limits may have changed. Preview your current cart and confirm again.');
  }
  if (!Number.isFinite(checkout.expires) || checkout.expires <= Date.now()) {
    fail('CONFIRMATION_EXPIRED','That confirmation expired. Preview your current cart and confirm again.');
  }
  if (!state.items.length) fail('EMPTY_CART','The cart is empty.');
  // Manual UI passes any newly declared Genie limits inside the account's
  // chat lock. Revalidate them in this same atomic placement transaction,
  // even when the displayed cart and confirmation price haven't changed.
  const policy = policyOf(state,args);
  const cart = enforceCart(state,policy);
  if (checkout.quote_key !== quoteKey(cart)) fail('INVALID_CONFIRMATION','The price breakdown changed. Preview your current cart again.');
  // Placement must use the exact previewed method; the caller cannot replace
  // it, and a second confirmation preserves it. Older drafts default to demo.
  const method = paymentMethod(checkout.payment_method);
  if (cart.total > HIGH_VALUE && checkout.stage !== 2) {
    state.restrictions = policy;
    return prepareConfirmation(state,cart,method,2);
  }
  const { subtotal, delivery_fee, platform_fee, total, price_basis } = cart;
  const order = { id:randomUUID(), items:cart.items, subtotal, delivery_fee, platform_fee, total, price_basis, currency:cart.currency,
    restaurant_id:cart.restaurant_id, restaurant_name:cart.restaurant_name, eta_minutes:cart.eta_minutes, created_at:new Date().toISOString(),
    payment_method:method };
  state.orders.push(order);
  state.items = [];
  state.restrictions = {};
  invalidate(state);
  return { order:publicOrder(order), cart:cartSnapshot(state) };
}
// Wall-clock time survives reconnects and process restarts.
const stageOffsets = [[0,'PLACED'],[5,'ACCEPTED'],[120,'PREPARING'],[128,'OUT_FOR_DELIVERY'],[140,'DELIVERED']];
export function orderStatus(order, now = Date.now()) {
  const elapsed = (now - Date.parse(order.created_at)) / 1000;
  return order.cancelled_at ? 'CANCELLED' : stageOffsets.findLast(([offset])=>elapsed>=offset)?.[1] ?? 'PLACED';
}
function publicOrder(order, now = Date.now()) {
  const status = orderStatus(order,now);
  // Existing orders retain the historic total rather than being repriced.
  const legacy = order.subtotal === undefined ?
    { subtotal:order.total, delivery_fee:0, platform_fee:0, price_basis:'legacy_simulation' } : {};
  return { ...legacy, ...order, order_id:order.id, status,
    payment_method:paymentMethod(order.payment_method), simulated_payment:true };
}
function orderAction(state,args,cancel) {
  const value = String(read(args,'order_id','orderId','id') ?? '').toLowerCase();
  if (cancel && !value) fail('INVALID_INPUT','Provide the order_id to cancel.');
  const order = value ? state.orders.find(x=>x.id===value) : state.orders.at(-1);
  if (!order) fail('ORDER_NOT_FOUND','Order not found for this user.');
  if (cancel) {
    const current = publicOrder(order);
    if (current.status === 'CANCELLED') return { order:current };
    if (!['PLACED','ACCEPTED'].includes(current.status)) {
      const status = { PREPARING:'already being prepared', OUT_FOR_DELIVERY:'out for delivery', DELIVERED:'already delivered' }[current.status];
      fail('NOT_CANCELLABLE', `This order is ${status ?? 'already in progress'} and cannot be cancelled.`);
    }
    order.cancelled_at = new Date().toISOString();
  }
  return { order:publicOrder(order) };
}
function listOrders(state,args) {
  const limit = number(read(args,'limit'), 'order history limit', {min:1,max:30,integer:true}) ?? 10;
  const now = Date.now();
  return { orders:state.orders.slice(-limit).reverse().map(order=>publicOrder(order,now)) };
}
function repeatOrder(state,args) {
  const id = String(read(args,'order_id','orderId','id') ?? '').trim().toLowerCase();
  const order = id ? state.orders.find(x=>x.id===id) : state.orders.findLast(x=>!x.cancelled_at);
  if (!order || order.cancelled_at) fail('ORDER_NOT_FOUND','No eligible past order was found for this account.');
  if (state.items.length) fail('CART_NOT_EMPTY','Your cart already has items. Empty it before repeating an order.');
  if (!Array.isArray(order.items) || !order.items.length) fail('ORDER_NOT_FOUND','That past order has no repeatable items.');

  // A repeat is a fresh cart, not checkout. Trust historical dish IDs and quantity
  // only; all catalogue details, fees, restrictions, and availability are current.
  const policy = policyOf(state,args,{mutation:true});
  const seen = new Set();
  const items = order.items.map(item => {
    const dish_id = idKey(item.dish_id ?? item.id);
    const quantity = number(item.quantity,'previous quantity',{min:1,max:50,integer:true});
    if (quantity === undefined) fail('ORDER_NOT_REPEATABLE','That past basket is missing an item quantity.');
    const dish = dishesById.get(dish_id);
    const restaurant = restaurantsById.get(dish?.restaurant_id);
    assertDish(dish,restaurant,state,policy);
    if (seen.has(dish_id) || dish.restaurant_id !== order.restaurant_id) {
      fail('ORDER_NOT_REPEATABLE','That past basket no longer matches the current menu.');
    }
    seen.add(dish_id);
    return { dish_id,quantity };
  });
  // Validation and write share the account transaction. Any old-basket or policy
  // failure leaves the previous cart and confirmation unchanged.
  const cart = enforceCart({...state,items},policy);
  state.items = items;
  state.restrictions = policy;
  invalidate(state);
  return { cart:{...cart,budget:policy.budget,cart_version:state.cartVersion} };
}
/**
 * Called only by the in-process Genie turn after parsing an explicit user
 * budget/time edit. No public REST or MCP argument exposes this operation.
 * Replace only the conversation budget or ETA, never a profile limit,
 * diet or allergens. Invalidate old checkout IDs even for changes that
 * leave the basket contents untouched. Keep the basket for user correction.
 */
export async function reviseChatLimits(userId, { budget, max_eta } = {}) {
  const cap = number(budget,'budget',{min:0});
  const eta = number(max_eta,'delivery ETA',{min:1,max:600});
  return await transact(userId,state => {
    if (!state.items.length) return cartSnapshot(state);
    const prior = state.restrictions ?? {};
    const next = { ...prior };
    let changed = false;
    const boundedCap = cap != null ? Math.min(cap,state.profile.budget) : undefined;
    if (boundedCap != null && boundedCap !== (prior.budget ?? state.profile.budget)) {
      next.budget = boundedCap;
      changed = true;
    }
    if (eta != null && eta !== prior.maxEta) {
      next.maxEta = eta;
      changed = true;
    }
    if (changed) {
      state.restrictions = next;
      invalidate(state);
    }
    return cartSnapshot(state);
  });
}

const readTools = new Set(['search_restaurants','get_menu','view_cart','track_order','list_orders']);
export async function execute(userId, toolName, args = {}, internal = {}) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) fail('INVALID_INPUT','Tool arguments must be an object.');
  const tool = { set_cart_quantity:'update_cart', get_cart:'view_cart', menu:'get_menu', search:'search_restaurants' }[toolName] ?? toolName;
  // Reads need a committed snapshot, not a transaction/lock. Mutations still
  // validate and update the same current per-user row atomically.
  return await (readTools.has(tool) ? readState : transact)(userId,state => {
    switch (tool) {
      case 'search_restaurants': return search(state,args);
      case 'get_menu': return menu(state,args);
      case 'view_cart': return cartSnapshot(state);
      case 'add_to_cart': return updateCart(state,args,true);
      case 'update_cart': return updateCart(state,args,false,internal.manualSafety);
      case 'preview_order': return previewOrder(state,args);
      case 'place_order': return placeOrder(state,args);
      case 'track_order': return orderAction(state,args,false);
      case 'list_orders': return listOrders(state,args);
      case 'repeat_order': return repeatOrder(state,args);
      case 'cancel_order': return orderAction(state,args,true);
      case 'invalidate_confirmation': state.checkout = null; return cartSnapshot(state);
      default: fail('UNKNOWN_TOOL','Unsupported commerce tool.');
    }
  });
}
