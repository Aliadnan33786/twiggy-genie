import assert from 'node:assert/strict';
import {once} from 'node:events';
import restaurantSeed from '../data/restaurants.json' with {type:'json'};
import dishSeed from '../data/dishes.json' with {type:'json'};

// Production policy without a database: public seed browsing must still
// work, while private/cart actions cannot work for a guest.
delete process.env.DATABASE_URL;
delete process.env.VERCEL;
process.env.NODE_ENV='production';
const {default:app}=await import('../server.js');
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const get=async(path,options={})=>{
  const response=await fetch(base+path,{...options,signal:AbortSignal.timeout(10_000)});
  return {status:response.status,cache:response.headers.get('cache-control'),body:await response.json()};
};
const route='/api/catalog/restaurants';
try {
  const city='Bengaluru';
  const seeded=restaurantSeed.filter(row=>row.city===city);
  const response=await get(route+'?city=Bengaluru&limit=50');
  assert.equal(response.status,200,JSON.stringify(response.body));
  assert.match(response.cache,/public.*s-maxage/);
  assert.equal(response.body.city,city);
  assert.equal(response.body.eta_basis,'city_center_estimate');
  assert.equal(response.body.price_basis,'simulated');
  assert.equal(response.body.restaurants.length,seeded.length);
  assert.equal(new Set(response.body.restaurants.map(row=>row.id)).size,seeded.length);
  assert.ok(response.body.restaurants.every(row=>row.city===city&&!Object.hasOwn(row,'description')));
  assert.ok(response.body.restaurants.every(row=>Number.isFinite(row.rating)&&typeof row.is_open==='boolean'));
  assert.ok(response.body.restaurants.every(row=>row.min_total>row.min_price));
  const opened=response.body.restaurants.find(row=>row.is_open);
  const closed=response.body.restaurants.find(row=>!row.is_open);
  assert.ok(opened.eta_minutes>0);
  assert.equal(closed.eta_minutes,null);
  const compact=await get(route+'?city=Bangalore&limit=2&query=&cuisine=');
  assert.equal(compact.body.city,city);
  assert.equal(compact.body.restaurants.length,2);
  const cuisine=await get(route+'?city=Bengaluru&cuisine='+encodeURIComponent(opened.cuisine));
  assert.ok(cuisine.body.restaurants.length>0);
  assert.ok(cuisine.body.restaurants.every(row=>row.cuisine.toLowerCase().includes(opened.cuisine.toLowerCase())));
  const found=await get(route+'?city=Bengaluru&query='+encodeURIComponent(opened.name));
  assert.ok(found.body.restaurants.some(row=>row.id===opened.id));
  for(const params of ['limit=1000','city=Atlantis','city=Bengaluru&limit=0','city=Bengaluru&limit=51','city=Bengaluru&limit=2&limit=3','city=Bengaluru&extra=1']){
    const rejected=await get(route+'?'+params);
    assert.equal(rejected.status,400,params);
    assert.match(rejected.cache,/no-store/);
  }

  const menu=(id,loc=city,limit=25)=>get(route+'/'+id+'/menu?city='+loc+'&limit='+limit);
  const openMenu=await menu(opened.id,city,3);
  assert.equal(openMenu.status,200);
  assert.equal(openMenu.body.dishes.length,3);
  assert.equal(openMenu.body.eta_basis,'city_center_estimate');
  const ordered=openMenu.body.dishes[0];
  assert.equal(ordered.restaurant_id,opened.id);
  assert.ok(ordered.available_now);
  assert.equal(ordered.eta_minutes,ordered.prep_minutes+ordered.travel_minutes);
  assert.equal(ordered.total,ordered.subtotal+ordered.delivery_fee+ordered.platform_fee);
  assert.equal(ordered.price,dishSeed.find(row=>row.id===ordered.dish_id).price);
  const closedMenu=await menu(closed.id);
  assert.ok(closedMenu.body.dishes.length>0);
  assert.ok(closedMenu.body.dishes.every(d=>d.available_now===false&&d.eta_minutes===null));
  assert.equal((await menu(opened.id,'Mumbai')).status,404);
  assert.equal((await get('/api/restaurants?limit=30')).status,401);
  assert.equal((await get('/api/cart/items',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({dish_id:ordered.dish_id,quantity:1})})).status,401);
  console.log('Guest catalogue smoke passed: DB-free discovery, filters, bounds, sanitized and estimated quotes, open flags, city scope, and private add protection.');
} finally {
  server.closeAllConnections();
  await new Promise(resolve=>{server.close(resolve);});
}
