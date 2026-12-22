import { z } from 'zod';

// Public domain shapes, kept separate from raw catalogue and persistence state.
// The stable result envelope remains compatible with existing MCP clients.
const money = z.number().nonnegative();
const minutes = z.number().nonnegative();
const id = z.string();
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
});
const preview = quote.extend({
  confirmation_id:z.string(), cart, expires_at:z.string(),
  high_value:z.boolean().optional(), reconfirm_required:z.literal(true).optional(),
});
const placed = z.object({order, cart});
const orderResult = z.object({order});
const outputs = {
  search_restaurants:z.object({restaurants:z.array(resultRestaurant), dishes:z.array(candidate)}),
  get_menu:z.object({restaurant,dishes:z.array(candidate)}),
  add_to_cart:cart, update_cart:cart, view_cart:cart,
  preview_order:preview, place_order:z.union([placed,preview]),
  track_order:orderResult, cancel_order:orderResult,
};
export function outputSchema(name) {
  if (!outputs[name]) throw new Error(`Missing MCP output schema: ${name}`);
  return {ok:z.boolean(),data:outputs[name].optional(),error:z.string().optional()};
}
