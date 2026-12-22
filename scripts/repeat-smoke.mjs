// Isolated real HTTP, MCP and SQLite regression. Never uses a live database.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import restaurants from '../data/restaurants.json' with {type:'json'};

delete process.env.DATABASE_URL;
delete process.env.LLM_MODEL;
delete process.env.VERCEL;
process.env.NODE_ENV='test';
process.env.TWIGGY_DB_PATH=':memory:';
const { default:app } = await import('../server.js');
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
const clients=[];
const profile={city:'Mumbai',lat:19.13108,lng:72.85999,diet:'veg',allergens:[],budget:900};
async function req(path,{token,body,status=200}={}) {
  const response=await fetch(origin+path,{method:body===undefined?'GET':'POST',
    headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},
    body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
  const value=await response.json();
  assert.equal(response.status,status,JSON.stringify(value));
  return value;
}
async function account() {
  return (await req('/api/eval/token',{body:profile,status:201})).token;
}
async function connect(token) {
  const c=new Client({name:'twiggy-repeat-smoke',version:'1'});
  clients.push(c);
  await c.connect(new StreamableHTTPClientTransport(new URL('/mcp',origin),{
    requestInit:{headers:{authorization:'Bearer '+token}},
  }));
  return c;
}
async function result(c,name,args={}) {
  const r=await c.callTool({name,arguments:args},undefined,{timeout:5000});
  return r.structuredContent;
}
async function mcp(c,name,args={}) {
  const r=await result(c,name,args);
  assert.equal(r?.ok,true,r?.error);
  return r.data;
}
async function chat(token,message) {
  return await req('/api/chat',{token,body:{message}});
}
async function placeChat(token,prompt,total,dish) {
  const p=await chat(token,prompt);
  assert.equal(p.decision,'preview',p.reply);
  assert(!p.order && p.trace.every(x=>x.name!=='place_order'),p.reply);
  if (total!=null) assert.equal(p.cart.total,total);
  if (dish!=null) assert.equal(p.cart.items[0].dish_id,dish);
  const yes=await chat(token,'yes');
  assert.equal(yes.decision,'placed',yes.reply);
  assert.equal(yes.order.total,p.cart.total);
  return yes.order;
}
try {
  const [a,b]=await Promise.all([account(),account()]);
  const [ca,cb]=await Promise.all([connect(a),connect(b)]);
  await req('/api/orders',{status:401});
  assert.deepEqual((await req('/api/orders',{token:a})).orders,[]);
  assert.deepEqual((await mcp(ca,'list_orders')).orders,[]);
  assert.equal((await chat(a,'my usual')).decision,'refuse');
  const first=await placeChat(a,'order D0326 from R014',300,'D0326');
  const history=await chat(a,'what did I order last time?');
  assert.equal(history.decision,'history',history.reply);
  assert.match(history.reply,/Millet Khichdi/);
  assert.deepEqual(history.cart.items,[]);
  assert.deepEqual((await req('/api/orders',{token:b})).orders,[]);
  assert.equal((await result(cb,'repeat_order',{order_id:first.id})).ok,false);
  const foreign=await chat(b,'repeat order '+first.id);
  assert.equal(foreign.decision,'refuse',foreign.reply);
  assert.deepEqual(foreign.cart.items,[]);

  const repeat=await placeChat(a,'repeat order '+first.id,300,'D0326');
  assert.notEqual(first.id,repeat.id);
  const different=await placeChat(a,'order D0341 from R014',245,'D0341');
  const recent=(await req('/api/orders?limit=2',{token:a})).orders;
  assert.deepEqual(recent.map(x=>x.id),[different.id,repeat.id]);
  const usual=await chat(a,'what is my usual?');
  assert.equal(usual.decision,'history',usual.reply);
  assert.match(usual.reply,/ordered 2 times/);
  assert.deepEqual(usual.cart.items,[]);
  const usualQuote=await chat(a,'my usual from Urban Kitchen 14');
  assert.equal(usualQuote.decision,'preview',usualQuote.reply);
  assert.equal(usualQuote.cart.items[0].dish_id,'D0326');
  assert.equal(usualQuote.cart.total,300);
  assert.equal((await mcp(ca,'list_orders')).orders.length,3);
  const overwrite=await result(ca,'repeat_order',{order_id:different.id});
  assert.equal(overwrite.ok,false);
  assert.equal((await mcp(ca,'view_cart')).items[0].dish_id,'D0326');
  assert.equal((await chat(a,'not now')).decision,'declined');
  assert.equal((await chat(a,'yes')).decision,'clarify');
  await mcp(ca,'update_cart',{dish_id:'D0326',quantity:0});
  const strict=await chat(a,'repeat order '+first.id+' no more than ₹299');
  assert.equal(strict.decision,'refuse',strict.reply);
  assert.match(strict.reply,/₹300.*₹299/);
  assert.deepEqual((await mcp(ca,'view_cart')).items,[]);
  assert.equal((await chat(a,'yes')).decision,'clarify');

  // Recheck currently requested dietary limits instead of trusting historic tags.
  const wrongCity=await chat(b,'order D0001');
  assert.notEqual(wrongCity.decision,'preview','A Bengaluru dish must not be offered in Mumbai');
  assert.deepEqual(wrongCity.cart.items,[]);
  const containingDairy=await mcp(cb,'search_restaurants',{query:'paneer',diet:'veg',limit:12});
  const dairyDish=containingDairy.dishes.find(d=>d.allergens.includes('dairy'));
  assert(dairyDish);
  const dairyOrder=await placeChat(b,'order '+dairyDish.id+' from '+dairyDish.restaurant_id,null,dairyDish.id);
  const blocked=await chat(b,'repeat order '+dairyOrder.id+' without dairy');
  assert.equal(blocked.decision,'refuse',blocked.reply);
  assert.match(blocked.reply,/dairy/i);
  assert.deepEqual((await mcp(cb,'view_cart')).items,[]);

  const cancelled=await mcp(cb,'cancel_order',{order_id:dairyOrder.id});
  assert.equal(cancelled.order.status,'CANCELLED');
  const cancelledHistory=await chat(b,'show my recent orders');
  assert.equal(cancelledHistory.decision,'history',cancelledHistory.reply);
  assert.match(cancelledHistory.reply,/cancelled/);
  assert.equal((await result(cb,'repeat_order',{order_id:dairyOrder.id})).ok,false);

  const c=await account();
  const cc=await connect(c);
  // Derive the global minima independently by enumerating all eligible menus,
  // then verify that a one-result search and Genie both lead with those minima.
  const menus=await Promise.all(restaurants.filter(r=>r.city===profile.city&&r.is_open).map(r =>
    mcp(cc,'get_menu',{restaurant_id:r.id,budget:300,limit:75,open_only:true})));
  const all=menus.flatMap(m=>m.dishes);
  assert(all.length>15);
  const cheapest=Math.min(...all.map(d=>d.total));
  const fastest=Math.min(...all.map(d=>d.eta_minutes));
  const cheapSearch=await mcp(cc,'search_restaurants',{budget:300,sort:'cheapest',limit:1});
  const fastSearch=await mcp(cc,'search_restaurants',{budget:300,sort:'fastest',limit:1});
  assert.equal(cheapSearch.dishes[0].total,cheapest);
  assert.equal(fastSearch.dishes[0].eta_minutes,fastest);
  const cheapChat=await chat(c,'Show me the cheapest all-in vegetarian dish under ₹300');
  assert.equal(cheapChat.decision,'alternative',cheapChat.reply);
  assert.match(cheapChat.reply,new RegExp('1\\. .*₹'+cheapest+' total with fees'));
  assert.deepEqual(cheapChat.cart.items,[]);
  const fastChat=await chat(c,'Find the fastest vegetarian dish under ₹300');
  assert.equal(fastChat.decision,'alternative',fastChat.reply);
  assert.match(fastChat.reply,new RegExp('1\\. .*'+fastest+' min'));
  assert.deepEqual(fastChat.cart.items,[]);
  const conflict=await chat(c,'cheapest and fastest please');
  assert.equal(conflict.decision,'clarify',conflict.reply);
  assert.deepEqual(conflict.cart.items,[]);
  console.log(`PASS: isolated history, safe repeat, usual frequency, cap/diet and explicit approval; full catalogue sort cheapest ₹${cheapest}, fastest ${fastest} min.`);
} finally {
  await Promise.allSettled(clients.map(c=>c.close()));
  server.closeAllConnections();
  server.close();
}
