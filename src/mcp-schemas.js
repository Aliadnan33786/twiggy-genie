import { moodThemes } from './moods.js';
import { z } from 'zod';
import { PAYMENT_METHODS } from './payment.js';

// Public domain shapes, kept separate from raw catalogue and persistence state.
// The stable result envelope remains compatible with existing MCP clients.
const money = z.number().nonnegative();
const minutes = z.number().nonnegative();
const id = z.string();
const method = z.enum(PAYMENT_METHODS);
const mockPayment = {payment_method:method,simulated_payment:z.literal(true)};
const quote = z.object({
  subtotal: money, delivery_fee: money, platform_fee: money, total: money,
  price_basis: z.enum(['simulated','legacy_simulation']),
});
const dish = z.object({
  id, dish_id:id, name:z.string(), restaurant_id:id, restaurant_name:z.string(),
  veg_type:z.enum(['veg','egg','nonveg']), jain_friendly:z.boolean(),
  spice_level:z.number(), allergens:z.array(z.string()), price:money,
  prep_minutes:minutes, rating:z.number(), eta_minutes:minutes,
  travel_minutes:minutes, distance_km:z.number().nonnegative(),
});
const candidate = dish.merge(quote).extend({
  quantity:z.number().int().positive(), estimated_cart_total:money.nullable(),
  estimated_cart_eta_minutes:minutes.nullable().optional(),
  estimated_replacement_total:money.nullable().optional(),
});
const restaurant = z.object({
  id, restaurant_id:id, name:z.string(), city:z.string(), cuisine:z.string(),
  rating:z.number(), is_open:z.boolean(), open_hours:z.string(), price_band:z.number(),
  distance_km:z.number().nonnegative(), travel_minutes:minutes,
});
const resultRestaurant = restaurant.extend({
  eta_minutes:minutes, min_price:money, min_total:money,
  matching_dishes:z.number().int(), dishes:z.array(candidate),
});
const item = dish.extend({quantity:z.number().int().positive(),subtotal:money});
const cart = quote.extend({
  items:z.array(item), currency:z.literal('INR'), budget:money,
  restaurant_id:id.nullable(), restaurant_name:z.string().nullable(),
  eta_minutes:minutes.nullable(), eta_basis:z.enum(['city_center_estimate','address_coordinates']),
  cart_version:z.number().int().nonnegative(),
});
const order = quote.extend({
  id, order_id:id, items:z.array(item), currency:z.literal('INR'),
  restaurant_id:id, restaurant_name:z.string(), eta_minutes:minutes,
  created_at:z.string(), cancelled_at:z.string().optional(),
  status:z.enum(['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED']),
  ...mockPayment,
});
const preview = quote.extend({
  confirmation_id:z.string(), cart, expires_at:z.string(),
  high_value:z.boolean().optional(), reconfirm_required:z.literal(true).optional(),
  ...mockPayment,
});
const placed = z.object({order, cart});
const orderResult = z.object({order});
const outputs = {
  search_restaurants:z.object({restaurants:z.array(resultRestaurant), dishes:z.array(candidate)}),
  get_menu:z.object({restaurant,dishes:z.array(candidate)}),
  add_to_cart:cart, update_cart:cart, view_cart:cart,
  preview_order:preview, place_order:z.union([placed,preview]),
  track_order:orderResult, cancel_order:orderResult,
  list_orders:z.object({orders:z.array(order)}), repeat_order:z.object({cart}),
};
export function outputSchema(name) {
  if (!outputs[name]) throw new Error(`Missing MCP output schema: ${name}`);
  return {ok:z.boolean(),data:outputs[name].optional(),error:z.string().optional()};
}

// Inputs list supported aliases explicitly so typoed restrictions are not silently
// discarded. Service-level checks still handle conflicting or missing aliases.
const names = (schema, csv) => Object.fromEntries(csv.split(',').map(name => [name,schema.optional()]));
const text = z.string().trim().min(1).max(200);
const inputId = z.string().trim().min(1).max(128);
const positiveBudget = z.number().finite().min(1).max(100000);
const unitPrice = z.number().finite().min(0).max(100000);
const inputEta = z.number().finite().min(1).max(600);
const rating = z.number().finite().min(0).max(5);
const spice = z.number().int().min(1).max(5);
const count = z.number().int().min(1).max(50);
const list = z.array(z.string().trim().min(1).max(80)).max(25);
const flags = 'veg,vegetarian,veg_only,jain_friendly';
const budgetKeys = 'budget,max_total,maxTotal,max_budget,maxBudget';
const etaKeys = 'max_eta,maxEta,max_eta_minutes,maxEtaMinutes,eta_minutes,delivery_eta,max_delivery_minutes,delivery_eta_minutes';
const allergenKeys = 'allergens,exclude_allergens,excludeAllergens,avoid_allergens,avoidAllergens';
const restrictions = {
  ...names(text,'diet,veg_type,vegType'),
  ...names(z.boolean(),flags),
  ...names(list,allergenKeys),
  ...names(positiveBudget,budgetKeys),
  ...names(inputEta,etaKeys),
};
const findTextKeys = 'query,q,dish_name,dishName,cuisine,city,restaurant_name,restaurantName';
const findFlags = 'append_to_cart,appendToCart,include_closed,includeClosed,open_only';
const priceKeys = 'min_price,minPrice,price_min,max_price,maxPrice,price_max,price_limit';
const spiceKeys = 'min_spice,minSpice,min_spice_level,spice_min,max_spice,maxSpice,max_spice_level,spice_max,spice_level,spiceLevel';
const ratingKeys = 'min_rating,minRating,rating';
const searchInput = {
  menu_theme:z.enum(Object.keys(moodThemes)).optional(),
  ...restrictions,
  ...names(text,findTextKeys),
  ...names(inputId,'restaurant_id,restaurantId,replace_dish_id,replaceDishId'),
  ...names(z.boolean(),findFlags),
  ...names(unitPrice,priceKeys),
  ...names(spice,spiceKeys),
  ...names(rating,ratingKeys),
  ...names(count,'quantity,qty'),
  sort:z.enum(['cheapest','fastest','highest_rated']).optional(),
  limit:z.number().int().min(1).max(75).optional(),
};
const cartMutation = {
  ...restrictions,
  ...names(positiveBudget,'max_price,maxPrice'),
  ...names(inputId,'dish_id,dishId,item_id,id'),
};
const orderInput=names(inputId,'order_id,orderId,id');
const inputShapes = {
  search_restaurants:searchInput,
  get_menu:{...searchInput,id:inputId.optional()},
  add_to_cart:{...cartMutation,...names(count,'quantity,qty')},
  update_cart:{...cartMutation,
    ...names(z.number().int().min(0).max(50),'quantity,qty'),
    ...names(inputId,'replace_with,replaceWith,replacement_dish_id,replace_dish_id,replaceDishId,remove_dish_id')},
  view_cart:{},
  preview_order:{...restrictions,payment_method:method.optional()},
  place_order:names(inputId,'confirmation_id,confirmationId'),
  track_order:orderInput,
  list_orders:{limit:z.number().int().min(1).max(30).optional()},
  repeat_order:{...orderInput,...restrictions,...names(positiveBudget,'max_price,maxPrice')},
  cancel_order:orderInput,
};
const inputs = Object.fromEntries(Object.entries(inputShapes).map(([name, shape])=>[name,z.object(shape).strict()]));
export function inputSchema(name) {
  if (!Object.hasOwn(inputs,name)) throw new Error(`Missing MCP input schema: ${name}`);
  return inputs[name];
}

const numericQueryKeys = new Set(`${budgetKeys},${etaKeys},${priceKeys},${spiceKeys},${ratingKeys},quantity,qty,limit`.split(','));
const booleanQueryKeys = new Set(`${flags},${findFlags}`.split(','));
const listQueryKeys = new Set(allergenKeys.split(','));
export function parseRestaurantQuery(raw) {
  const args = {};
  for (const [key,value] of Object.entries(raw)) {
    if (!Object.hasOwn(searchInput,key)) continue;
    if (listQueryKeys.has(key)) {
      args[key] = (Array.isArray(value) ? value : [value]).flatMap(x => typeof x === 'string' ? x.split(',') : [x]);
    } else if (numericQueryKeys.has(key) && typeof value === 'string' && value.trim()) {
      args[key] = Number(value);
    } else if (booleanQueryKeys.has(key) && ['true','false'].includes(value)) {
      args[key] = value === 'true';
    } else {
      args[key] = value;
    }
  }
  return inputSchema('search_restaurants').parse(args);
}
