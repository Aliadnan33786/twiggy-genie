import assert from 'node:assert/strict';
import {inputSchema,parseRestaurantQuery} from '../src/mcp-schemas.js';
import {createUser,transact} from '../src/store.js';
import {execute} from '../src/commerce.js';

delete process.env.DATABASE_URL;
delete process.env.VERCEL;
process.env.NODE_ENV='test';
process.env.TWIGGY_DB_PATH=':memory:';
const {id}=await createUser({diet:'nonveg',allergens:[],city:'Bengaluru',budget:3500});
const run=(tool,args={})=>execute(id,tool,inputSchema(tool).parse(args));
const failWith=(code)=>({name:'CommerceError',code});
const search=await run('search_restaurants',{spice_min:4,spice_max:4,limit:75});
assert.ok(search.dishes.length && search.dishes.every(d=>d.spice_level===4));
assert.throws(()=>inputSchema('search_restaurants').parse({exclude_allergen:['peanut']}));
assert.throws(()=>inputSchema('add_to_cart').parse({dish_id:'D0001',quantity:'2'}));
assert.throws(()=>parseRestaurantQuery({open_only:'maybe'}));
assert.deepEqual(parseRestaurantQuery({spice_min:'3',allergens:['peanut','soy,gluten']}),{spice_min:3,allergens:['peanut','soy','gluten']});
await assert.rejects(()=>run('search_restaurants',{spice_min:3,min_spice:4}),failWith('INVALID_INPUT'));

const opened=await run('search_restaurants',{limit:75});
let choice;
for(const restaurant of opened.restaurants){
  const {dishes}=await run('get_menu',{restaurantId:restaurant.id});
  const incumbent=dishes.find(d=>d.allergens.includes('dairy')&&d.veg_type==='nonveg'&&d.prep_minutes>=22);
  const candidate=dishes.find(d=>incumbent&&!d.allergens.includes('dairy')&&d.veg_type==='veg'&&d.eta_minutes<incumbent.eta_minutes);
  if(incumbent&&candidate){choice={restaurant,incumbent,candidate};break;}
}
assert.ok(choice,'Expected a same-restaurant retained-line fixture.');
const {restaurant,incumbent,candidate}=choice;
await assert.rejects(()=>run('add_to_cart',{item_id:incumbent.id,max_price:incumbent.total-1}),failWith('BUDGET_EXCEEDED'));
await run('add_to_cart',{item_id:incumbent.id,max_price:3500});
for(const restriction of [{excludeAllergens:['dairy']},{veg_only:true},{max_delivery_minutes:candidate.eta_minutes}]){
  const base={restaurantId:restaurant.id,...restriction};
  assert.ok((await run('get_menu',base)).dishes.some(d=>d.id===candidate.id),'Standalone still browsable.');
  assert.equal((await run('get_menu',{...base,appendToCart:true})).dishes.length,0,'Retained item must block append.');
  assert.ok((await run('get_menu',{...base,replaceDishId:incumbent.id})).dishes.some(d=>d.id===candidate.id),'Replacing blocker is allowed.');
}
await run('update_cart',{item_id:incumbent.id,replace_dish_id:candidate.id});
const preview=await run('preview_order');
await assert.rejects(()=>run('cancel_order'),failWith('INVALID_INPUT'));
await transact(id,state=>{state.checkout.expires=Date.now()-1;});
await assert.rejects(()=>run('place_order',{confirmationId:preview.confirmation_id}),failWith('CONFIRMATION_EXPIRED'));
await assert.rejects(()=>run('track_order'),failWith('ORDER_NOT_FOUND'));
await run('update_cart',{remove_dish_id:candidate.id});
assert.equal((await run('view_cart')).items.length,0);
const closed=(await run('search_restaurants',{includeClosed:true,limit:75})).restaurants.find(r=>!r.is_open);
assert.ok(closed,'Expected a closed fixture.');
assert.equal((await run('search_restaurants',{restaurantId:closed.id})).restaurants.length,0);
const closedMenu=await run('get_menu',{id:closed.id});
assert.equal(closedMenu.restaurant.is_open,false);
assert.ok(closedMenu.dishes.length && closedMenu.dishes.every(d=>d.estimated_cart_total===null));
assert.equal((await run('get_menu',{id:closed.id,open_only:true})).dishes.length,0);
await assert.rejects(()=>run('add_to_cart',{dishId:closedMenu.dishes[0].id}),failWith('RESTAURANT_CLOSED'));
console.log('Projection smoke passed: strict input, supported aliases, retained basket constraints, expiry, and closed restaurant.');
