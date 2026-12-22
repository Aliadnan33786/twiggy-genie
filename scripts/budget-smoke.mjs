import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const base=new URL(process.env.BASE_URL||'http://localhost:3000');
const profile={diet:'veg',allergens:['peanut'],city:'Mumbai',budget:300,lat:19.13108,lng:72.85999};
const clients=[];
async function request(path,body,token){
  const headers={'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})};
  const response=await fetch(new URL(path,base),{method:'POST',headers,body:JSON.stringify(body)});
  const parsed=await response.json();
  assert(response.ok,JSON.stringify(parsed));
  return parsed;
}
async function create(overrides={}){
  const {token}=await request('/api/eval/token',{...profile,...overrides});
  assert(token);return token;
}
async function connect(token){
  const client=new Client({name:'twiggy-budget-test',version:'1.0.0'});
  const transport=new StreamableHTTPClientTransport(new URL('/mcp',base),{requestInit:{headers:{Authorization:'Bearer '+token}}});
  await client.connect(transport);clients.push(client);return client;
}
const fees=x=>[x.subtotal,x.delivery_fee,x.platform_fee,x.total];
const call=(client,name,args={})=>client.callTool({name,arguments:args});
async function success(client,name,args){
  const r=await call(client,name,args);
  assert(!r.isError, JSON.stringify(r));
  return r.structuredContent.data;
}
async function reject(client,name,args){
  const r=await call(client,name,args);
  assert(r.isError,JSON.stringify(r));
}
async function pick(client){
  const found=await success(client,'search_restaurants',{restaurant_id:'R014',query:'Millet Khichdi',limit:25});
  return found.dishes.find(d=>(d.dish_id??d.id)==='D0326');
}
const genie=(message,token)=>request('/api/chat',{message},token);
try {
  const a=await connect(await create());
  const b=await connect(await create({budget:299.99}));
  const c=await connect(await create({budget:600}));
  assert.deepEqual(fees(await pick(a)),[273,22,5,300]);
  assert.equal(await pick(b),undefined);
  await reject(b,'add_to_cart',{dish_id:'D0326',quantity:1});
  assert.deepEqual(fees(await success(b,'view_cart')),[0,0,0,0]);
  await reject(a,'add_to_cart',{dish_id:'D0329',quantity:1});
  await success(a,'add_to_cart',{dish_id:'D0326',quantity:1});
  const p=await success(a,'preview_order');
  assert.deepEqual(fees(p.cart),[273,22,5,300]);
  await reject(a,'update_cart',{dish_id:'D0326',quantity:2});
  assert.deepEqual(fees(await success(a,'view_cart')),[273,22,5,300]);
  const placed=await success(a,'place_order',{confirmation_id:p.confirmation_id});
  assert.deepEqual(fees(placed.order),[273,22,5,300]);
  assert.deepEqual(fees(placed.cart),[0,0,0,0]);

  await success(c,'add_to_cart',{dish_id:'D0326',quantity:1});
  const pc=await success(c,'preview_order');
  const edited=await success(c,'update_cart',{dish_id:'D0326',quantity:2});
  assert.deepEqual(fees(edited),[546,22,5,573]);
  await reject(c,'place_order',{confirmation_id:pc.confirmation_id});
  assert.deepEqual(fees((await success(c,'preview_order')).cart),[546,22,5,573]);

  const exactToken=await create();
  const exact=await genie('Order Millet Khichdi from Urban Kitchen 14 within 300 including delivery',exactToken);
  assert(exact.preview&&!exact.order,JSON.stringify(exact));
  assert(exact.cart.total<=300 && exact.cart.restaurant_id==='R014');
  assert.equal(exact.cart.total,exact.cart.subtotal+exact.cart.delivery_fee+exact.cart.platform_fee);

  const paraphraseToken=await create({budget:500});
  const paraphrase=await genie('Can you get me one millet khichdi from Urban Kitchen 14 for no more than ₹300 delivered?',paraphraseToken);
  assert(paraphrase.preview&&!paraphrase.order&&paraphrase.cart.total<=300&&paraphrase.cart.restaurant_id==='R014',JSON.stringify(paraphrase));
  assert(paraphrase.cart.items.some(item=>/millet khichdi/i.test(item.name)));
  const approvedParaphrase=await genie('yes',paraphraseToken);
  assert(approvedParaphrase.order&&approvedParaphrase.order.total===paraphrase.cart.total);

  const token=await create({budget:1000});
  const tooMany=await genie('order 2 millet khichdi from Urban Kitchen 14 within 300 including delivery',token);
  assert(!tooMany.order&&!tooMany.cart.items.length,JSON.stringify(tooMany));
  const requestText='I have 300 rupees. Order me anything vegetarian including delivery and all';
  const quote=await genie(requestText,token);
  assert(!quote.order&&quote.preview&&quote.cart.total<=300&&quote.cart.items.length>0,JSON.stringify(quote));
  const no=await genie('no',token);
  assert(!no.order);
  const staleYes=await genie('yes',token);
  assert(!staleYes.order);
  const again=await genie('preview order',token);
  assert(again.preview&&!again.order&&again.cart.total===quote.cart.total);
  const yes=await genie('yes',token);
  assert(yes.order&&yes.order.total===quote.cart.total&&yes.cart.total===0,JSON.stringify(yes));
  console.log('All-in budget checks passed: exact ₹300, one paisa below cap excluded, no empty-cart fees, fees once after edit, stale preview blocked, diet enforced, plain-language hard cap, and one confirmed placement.');
}finally{
  await Promise.all(clients.map(c=>c.close().catch(()=>{})));
}
