import assert from 'node:assert/strict';
import {once} from 'node:events';
import dishes from '../data/dishes.json' with {type:'json'};
import restaurants from '../data/restaurants.json' with {type:'json'};

for(const key of ['DATABASE_URL','VERCEL','VERCEL_URL','PUBLIC_BASE_URL','LLM_API_KEY','LLM_MODEL'])delete process.env[key];
process.env.NODE_ENV='test';
process.env.TWIGGY_DB_PATH=':memory:';
const {default:app}=await import('../server.js');
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const profile={diet:'nonveg',allergens:[],city:'Mumbai',budget:5000,lat:19.13108,lng:72.85999};
const openMumbai=new Set(restaurants.filter(r=>r.city==='Mumbai'&&r.is_open).map(r=>r.id));
const peanut=dishes.find(d=>openMumbai.has(d.restaurant_id)&&d.veg_type==='veg'&&d.allergens.includes('peanut')).id;
const nonveg=dishes.find(d=>openMumbai.has(d.restaurant_id)&&d.veg_type==='nonveg').id;
const safe='D0326';
const call=async(path,token,body,method=body===undefined?'GET':'POST')=>{
  const r=await fetch(base+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),
    ...(body===undefined?{}:{'Content-Type':'application/json'})},
  ...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(15_000)});
  return {status:r.status,data:await r.json()};
};
const user=async()=>{
  const r=await call('/api/eval/token',null,profile);
  assert.equal(r.status,201);
  return r.data.token;
};
const chat=(token,message)=>call('/api/chat',token,{message});
const add=(token,dish_id,quantity=1)=>call('/api/cart/items',token,{dish_id,quantity});
const edit=(token,id,quantity)=>call('/api/cart/items/'+id,token,{quantity},'PATCH');
const remove=(token,id)=>call('/api/cart/items/'+id,token,undefined,'DELETE');
const preview=(token)=>call('/api/cart/preview',token,{payment_method:'cash'});
const place=(token,confirmation_id)=>call('/api/orders/place',token,{confirmation_id});
const cart=(token)=>call('/api/cart',token);
const orders=(token)=>call('/api/orders',token);
function banned(result,reason){
  assert.equal(result.status,400,JSON.stringify(result.data));
  assert.match(result.data.error,reason);
}
try {
  const a=await user();
  const browse=await chat(a,'Show me vegetarian dishes, no peanuts.');
  assert.equal(browse.status,200);
  assert.equal(browse.data.cart.items.length,0,'Discovery must not mutate the cart.');
  banned(await add(a,peanut),/peanut/i);
  banned(await add(a,nonveg),/diet/i);
  assert.equal((await add(a,safe)).status,200,'A compliant manual choice should still work.');

  const b=await user();
  assert.equal((await add(b,peanut,2)).status,200);
  const staleQuote=await preview(b);
  assert.equal(staleQuote.status,200);
  assert.equal((await chat(b,'Show me vegetarian options without peanuts.')).data.cart.items[0].quantity,2);
  banned(await place(b,staleQuote.data.confirmation_id),/peanut/i);
  assert.equal((await orders(b)).data.orders.length,0);
  banned(await edit(b,peanut,3),/peanut/i);
  assert.equal((await edit(b,peanut,1)).data.cart.items[0].quantity,1,'Recovery must permit lowering quantity.');
  assert.equal((await remove(b,peanut)).data.cart.items.length,0);
  banned(await add(b,peanut),/peanut/i);

  const c=await user();
  assert.equal((await add(c,safe,2)).status,200);
  const initial=await preview(c);
  assert.equal(initial.status,200);
  const unresolved=await chat(c,'I am allergic to sesame. Show me some food.');
  assert.equal(unresolved.data.decision,'refuse');
  banned(await add(c,safe),/isn.t verified/i);
  banned(await edit(c,safe,3),/isn.t verified/i);
  banned(await preview(c),/isn.t verified/i);
  banned(await place(c,initial.data.confirmation_id),/isn.t verified/i);
  assert.equal((await cart(c)).data.cart.items[0].quantity,2);
  assert.equal((await edit(c,safe,1)).data.cart.items[0].quantity,1);
  assert.equal((await remove(c,safe)).data.cart.items.length,0);
  banned(await add(c,safe),/isn.t verified/i);
  assert.equal((await chat(c,'Allergens: peanuts')).status,200);
  assert.equal((await add(c,safe)).status,200,'An explicit supported correction can resolve the hold.');
  assert.equal((await orders(c)).data.orders.length,0);

  const d=await user();
  assert.equal((await add(d,safe)).data.cart.total,300);
  const previous=await preview(d);
  await chat(d,'Find vegetarian options under ₹250.');
  banned(await place(d,previous.data.confirmation_id),/budget/i);
  assert.equal((await cart(d)).data.cart.total,300);
  assert.equal((await orders(d)).data.orders.length,0);
  console.log('Mixed-mode smoke passed: browse-only diet/allergy/budget, stale preview recheck, unverified hold, non-increasing recovery and correction.');
} finally {
  server.closeAllConnections();
  await new Promise(resolve=>{server.close(resolve);});
}
