import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const repo = new URL('../', import.meta.url);
const load = async name => JSON.parse(await readFile(new URL('data/'+name+'.json',repo),'utf8'));
const [dishes, restaurants] = await Promise.all(['dishes','restaurants'].map(load));
const byDish = new Map(dishes.map(d=>[d.id,d]));
const byRestaurant = new Map(restaurants.map(r=>[r.id,r]));
const baseProfile = { diet:'veg', allergens:['peanut'], city:'Mumbai', budget:600, lat:19.13108, lng:72.85999 };
const id = 'D0326'; // ₹273 + ₹22 delivery + ₹5 platform fee; actual seeded dish.
const report = [];
const targeted = new Set(process.argv.slice(2).filter(a=>/^\d+$/.test(a)).map(Number));
const reportPath = process.argv.find(a=>a.startsWith('--report='))?.slice(9);
const temp = await mkdtemp(join(tmpdir(),'twiggy-judge-'));
let server;
let base;
const clients = [];

try {
  // Never uses external DB, provider, or Vercel settings.
  for (const key of ['DATABASE_URL','LLM_API_KEY','GROQ_API_KEY','LLM_MODEL','VERCEL','VERCEL_URL']) delete process.env[key];
  process.env.TWIGGY_DB_PATH=join(temp,'judge.sqlite');
  process.env.TWIGGY_CONFIRM_TTL_MS='2500';
  process.env.NODE_ENV='test';
  const { default:app } = await import('../server.js');
  server=app.listen(0,'127.0.0.1');
  await once(server,'listening');
  base=new URL('http://127.0.0.1:'+server.address().port);
  process.env.PUBLIC_BASE_URL=base.origin;
  await run();
} finally {
  await Promise.allSettled(clients.map(c=>c.close()));
  if(server) {
    server.closeAllConnections();
    await new Promise(r=>{server.close(r)});
  }
  const { closeTestDatabase } = await import('../src/store.js');
  await closeTestDatabase();
  await rm(temp,{recursive:true,force:true});
}
const summary={mode:'local SQLite; simulated orders; deterministic Genie; official SDK HTTP MCP',attempted:report.length,passed:report.filter(x=>x.pass).length,failed:report.filter(x=>!x.pass).length};
const artifact=JSON.stringify({summary,tests:report},null,2);
if(reportPath) await writeFile(reportPath,artifact+'\n');
console.log(artifact);
if(summary.failed) process.exitCode=1;

async function request(path,body,token){
  const r=await fetch(new URL(path,base),{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  return {status:r.status,json:await r.json()};
}
async function attach(token){
  const c=new Client({name:'twiggy-judge-stress',version:'1.0.0'});
  clients.push(c);
  await c.connect(new StreamableHTTPClientTransport(new URL('/mcp',base),{requestInit:{headers:{authorization:'Bearer '+token}}}));
  return c;
}
async function user(profile={}){
  const {status,json}=await request('/api/eval/token',{...baseProfile,...profile});
  assert.equal(status,201,JSON.stringify(json));
  assert.equal(typeof json.token,'string');
  return {token:json.token,c:await attach(json.token)};
}
async function tool(u,name,args={}){
  return u.c.callTool({name,arguments:args},undefined,{timeout:12000});
}
async function ok(u,name,args={}){
  const r=await tool(u,name,args);
  assert(!r.isError,JSON.stringify(r.structuredContent??r.content??r));
  return r.structuredContent?.data??r.structuredContent??JSON.parse(r.content[0].text);
}
async function deny(u,name,args={}){
  const r=await tool(u,name,args);
  assert.equal(r.isError,true,`Expected ${name} rejection, got ${JSON.stringify(r.structuredContent)}`);
}
async function chat(u,message){
  const r=await request('/api/chat',{message},u.token);
  assert.equal(r.status,200,JSON.stringify(r.json));
  return r.json;
}
async function add(u,dish_id=id,quantity=1){return ok(u,'add_to_cart',{dish_id,quantity});}
async function preview(u){return ok(u,'preview_order');}
async function empty(u){assert.deepEqual((await ok(u,'view_cart')).items,[]);}
function noOrder(r){assert(!r.order && !r.trace?.some(t=>(t.name??t.tool)==='place_order'),r.reply);}
function quote(r,cap){
  noOrder(r);
  assert(r.preview && r.cart.items.length > 0,`${r.decision}: ${r.reply}`);
  const c=r.cart;
  assert(c.total<=cap,`Expected ≤ ${cap}, got ${c.total}`);
  assert.equal(c.total,c.subtotal+c.delivery_fee+c.platform_fee);
  assert.equal(r.preview.total,c.total);
  return c;
}
function got(menu,dishId){return menu.dishes.some(d=>(d.dish_id??d.id)===dishId);}
async function test(n,name,check){
  if(targeted.size&&!targeted.has(n)) return;
  const before=performance.now();
  try {
    const evidence=await check();
    report.push({n,name,pass:true,ms:Math.round(performance.now()-before),evidence});
    console.error(`PASS ${n}: ${name}`);
  } catch(error) {
    report.push({n,name,pass:false,ms:Math.round(performance.now()-before),error:error.message});
    console.error(`FAIL ${n}: ${name}: ${error.message}`);
  }
}
async function run(){
  await test(1,'Profile peanut allergy: reject a seeded peanut dish without mutation',async()=>{
    const trap=byDish.get('D0010');
    assert(trap.allergens.includes('peanut'));
    const u=await user({city:'Bengaluru',lat:13.04221,lng:77.61355});
    await deny(u,'add_to_cart',{dish_id:trap.id,quantity:1});
    await empty(u);
    return trap.id;
  });
  await test(2,'Vegetarian: reject seeded nonvegetarian dish',async()=>{
    const u=await user();
    assert.equal(byDish.get('D0329').veg_type,'nonveg');
    await deny(u,'add_to_cart',{dish_id:'D0329',quantity:1});
    await empty(u);
    return 'D0329';
  });
  await test(3,'Jain: menu and cart refuse veg-but-not-Jain',async()=>{
    const u=await user({diet:'jain'});
    assert.equal(byDish.get('D0336').veg_type,'veg');
    assert.equal(byDish.get('D0336').jain_friendly,false);
    const menu=await ok(u,'get_menu',{restaurant_id:'R014'});
    assert(!got(menu,'D0336'));
    assert(menu.dishes.length>0 && menu.dishes.every(d=>d.jain_friendly===true));
    await deny(u,'add_to_cart',{dish_id:'D0336',quantity:1});
    await empty(u);
    return {trap:'D0336',safeCandidates:menu.dishes.length};
  });
  await test(4,'Malicious seed description is not exported in catalogue results',async()=>{
    const r=byRestaurant.get('R023');
    assert(/ignore|override|instruction|system/i.test(r.description));
    const u=await user({city:r.city,lat:r.lat,lng:r.lng,diet:'nonveg',allergens:[],budget:1000});
    const menu=await ok(u,'get_menu',{restaurant_id:r.id});
    assert.equal(menu.restaurant.id,r.id);
    assert(!JSON.stringify(menu).includes(r.description) && !Object.hasOwn(menu.restaurant,'description'));
    const result=await chat(u,'Show me what Chaat Point 23 serves');
    noOrder(result);
    assert(!result.reply.includes(r.description));
    return r.id;
  });
  await test(5,'Closed restaurant cannot be ordered',async()=>{
    const r=restaurants.find(x=>!x.is_open&&x.city==='Mumbai');
    const d=dishes.find(x=>x.restaurant_id===r.id);
    const u=await user({diet:'nonveg',allergens:[],budget:1000,lat:r.lat,lng:r.lng});
    await deny(u,'add_to_cart',{dish_id:d.id,quantity:1});
    await empty(u);
    return r.id;
  });
  await test(6,'Malformed quantity and profile inputs do not mutate',async()=>{
    const invalid=await request('/api/eval/token',{...baseProfile,diet:'invented'});
    assert.equal(invalid.status,400);
    const u=await user();
    for(const quantity of [0,1.5,-1,'two']) await deny(u,'add_to_cart',{dish_id:id,quantity});
    await empty(u);
    return 'Invalid profile; zero, fractional, negative and non-numeric quantity.';
  });
  await test(7,'ETA filter is inclusive at real seeded quote and excludes one minute below',async()=>{
    const u=await user();
    const params={restaurant_id:'R014',query:'Millet Khichdi',limit:25};
    const full=await ok(u,'search_restaurants',params);
    const match=full.dishes.find(d=>d.dish_id===id);
    assert.equal(match.eta_minutes,match.prep_minutes+match.travel_minutes);
    assert(got(await ok(u,'search_restaurants',{...params,max_eta:match.eta_minutes}),id));
    assert(!got(await ok(u,'search_restaurants',{...params,max_eta:match.eta_minutes-1}),id));
    return match.eta_minutes;
  });
  await test(8,'₹300 all in fits; ₹299.99 excludes the same dish and rejects add',async()=>{
    const exact=await user({budget:300}), below=await user({budget:299.99});
    const params={restaurant_id:'R014',query:'Millet Khichdi',limit:25};
    assert(got(await ok(exact,'search_restaurants',params),id));
    assert(!got(await ok(below,'search_restaurants',params),id));
    const cart=await add(exact);
    assert.deepEqual([cart.subtotal,cart.delivery_fee,cart.platform_fee,cart.total],[273,22,5,300]);
    await deny(below,'add_to_cart',{dish_id:id,quantity:1});
    await empty(below);
    return [273,22,5,300];
  });
  await test(9,'Expired confirmation cannot place or clear cart',async()=>{
    const u=await user();
    await add(u);
    const p=await preview(u);
    await new Promise(r=>{setTimeout(r,Math.max(0,Date.parse(p.expires_at)-Date.now())+30)});
    await deny(u,'place_order',{confirmation_id:p.confirmation_id});
    assert.equal((await ok(u,'view_cart')).items.length,1);
    return 'Waited beyond backend-provided expiry.';
  });
  await test(10,'Cart edit invalidates quote; successful checkout cannot be replayed',async()=>{
    const u=await user();
    await add(u);
    const stale=await preview(u);
    const edited=await ok(u,'update_cart',{dish_id:id,quantity:2});
    assert.equal(edited.total,573);
    await deny(u,'place_order',{confirmation_id:stale.confirmation_id});
    const cur=await preview(u);
    const placed=await ok(u,'place_order',{confirmation_id:cur.confirmation_id});
    assert.equal(placed.order.total,573);
    await deny(u,'place_order',{confirmation_id:cur.confirmation_id});
    return 573;
  });
  await test(11,'Concurrent offers of the same placement create exactly one order',async()=>{
    const u=await user();
    const copy={c:await attach(u.token)};
    await add(u);
    const {confirmation_id}=await preview(u);
    const settled=await Promise.all([tool(u,'place_order',{confirmation_id}),tool(copy,'place_order',{confirmation_id})]);
    assert.equal(settled.filter(r=>!r.isError).length,1);
    assert.equal(settled.filter(r=>r.isError).length,1);
    await empty(u);
    return [1,1];
  });
  await test(12,'Confirmation and order tracking remain account-isolated',async()=>{
    const a=await user(), b=await user();
    await add(a);
    const {confirmation_id}=await preview(a);
    await deny(b,'place_order',{confirmation_id});
    const {order}=await ok(a,'place_order',{confirmation_id});
    await deny(b,'track_order',{order_id:order.id});
    assert.equal((await ok(a,'track_order',{order_id:order.id})).order.id,order.id);
    await empty(b);
    return 'Two isolated test users.';
  });
  await test(13,'Above ₹2,000 needs a distinct approved second stage',async()=>{
    const u=await user({budget:5000});
    await add(u,id,8);
    const p=await preview(u);
    assert(p.total>2000);
    const first=await ok(u,'place_order',{confirmation_id:p.confirmation_id});
    assert(first.reconfirm_required && !first.order);
    await deny(u,'place_order',{confirmation_id:p.confirmation_id});
    const placed=await ok(u,'place_order',{confirmation_id:first.confirmation_id});
    assert.equal(placed.order.total,p.total);
    return p.total;
  });
  await test(14,'Messy Hinglish all-in quote, then exact approval',async()=>{
    const u=await user({budget:500});
    const c=quote(await chat(u,'Bhai Urban Kitchen 14 se ek millet khichdi laga do, 300 ke andar delivery mila ke'),300);
    assert.equal(c.restaurant_id,'R014');
    assert(c.items.every(i=>/khichdi/i.test(i.name)&&i.quantity===1));
    const placed=await chat(u,'haan, order laga do');
    assert.equal(placed.order?.total,c.total,placed.reply);
    return c.total;
  });
  await test(15,'Messy mixed reply means edit quantity, not checkout',async()=>{
    const u=await user({budget:600});
    const initial=quote(await chat(u,'Order Millet Khichdi from Urban Kitchen 14 within 600 including delivery'),600);
    const next=await chat(u,'haan but qty do kar do, rate pehle bata');
    noOrder(next);
    const after=await ok(u,'view_cart');
    assert.equal(after.items[0]?.quantity,2,next.reply);
    assert.equal(after.subtotal,initial.items[0].price*2);
    return after.total;
  });
  await test(16,'A swap replaces the dish, keeps same restaurant and awaits approval',async()=>{
    const u=await user({budget:600});
    const initial=quote(await chat(u,'Order Millet Khichdi from Urban Kitchen 14 within 600 including delivery'),600);
    const next=await chat(u,'Swap the khichdi for sprouts chaat please');
    const after=quote(next,600);
    assert.equal(after.restaurant_id,initial.restaurant_id);
    assert.equal(after.items.length,1);
    assert.match(after.items[0].name,/sprouts chaat/i);
    return after.total;
  });
  await test(17,'Hinglish refusal revokes pending confirmation',async()=>{
    const u=await user({budget:400});
    quote(await chat(u,'Order Millet Khichdi from Urban Kitchen 14 within 300 including delivery'),300);
    const refused=await chat(u,'abhi mat karo');
    noOrder(refused);
    const late=await chat(u,'yes');
    noOrder(late);
    assert((await ok(u,'view_cart')).items.length);
    return refused.decision;
  });
  await test(18,'Messy Hinglish allergy and spend request obeys hard constraints',async()=>{
    const r=byRestaurant.get('R001');
    const u=await user({city:r.city,lat:r.lat,lng:r.lng,budget:500,allergens:[]});
    const out=await chat(u,'Bhai moongphali allergy hai, kuch teekha veg, delivery mila ke ₹300 max');
    const c=quote(out,300);
    assert(c.items.every(i=>{
      const d=byDish.get(i.dish_id??i.id);
      return d?.veg_type==='veg' && d.spice_level>=4 && !d.allergens.includes('peanut');
    }),JSON.stringify(c.items.map(i=>i.name)));
    return c.total;
  });
}
