import assert from 'node:assert/strict';
import { once } from 'node:events';

for (const key of ['DATABASE_URL','LLM_API_KEY','GROQ_API_KEY','LLM_MODEL','VERCEL','VERCEL_URL']) delete process.env[key];
process.env.NODE_ENV='test';
process.env.TWIGGY_DB_PATH=':memory:';
const { default:app }=await import('../server.js');
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
async function call(path,{body,token,method}={}) {
  const response=await fetch(origin+path,{method:method ?? (body===undefined?'GET':'POST'),headers:{
    ...(body===undefined?{}:{'Content-Type':'application/json'}),...(token?{Authorization:'Bearer '+token}:{}),
  },body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(8000)});
  const json=await response.json();
  assert(response.ok, JSON.stringify(json));
  return json;
}
const user=async()=>(await call('/api/eval/token',{body:{city:'Mumbai',diet:'veg',allergens:[],budget:12000,lat:19.13108,lng:72.85999}})).token;
const chat=(token,message)=>call('/api/chat',{token,body:{message}});
const type=(result,decision)=>assert.equal(result.decision,decision,result.reply);
const noOrder=(result)=>assert(!result.order && !result.trace.some(t=>t.name==='place_order'&&t.status==='ok'),result.reply);
const noOrders=async(token)=>assert.deepEqual((await call('/api/orders',{token})).orders,[]);
try {
  const token=await user();
  let answer=await chat(token,'How do I pay?');
  type(answer,'clarify');
  noOrder(answer);
  assert.match(answer.reply,/UPI.*card.*cash on delivery/);
  assert.match(answer.reply,/No money moves/);
  answer=await chat(token,'Pay by UPI');
  type(answer,'clarify');
  assert.match(answer.reply,/mock UPI/);
  noOrder(answer);

  answer=await chat(token,'Add millet khichdi from Urban Kitchen 14');
  type(answer,'preview');
  noOrder(answer);
  assert.equal(answer.preview.payment_method,'upi');
  assert.equal(answer.preview.simulated_payment,true);
  assert.match(answer.reply,/Payment: UPI \(simulated, no charge\)/);
  assert.equal(answer.cart.items.length,1);
  const khichdi=answer.cart.items[0].dish_id;
  assert.match(answer.cart.items[0].name,/millet khichdi/i);

  answer=await chat(token,'make it two');
  type(answer,'preview');
  noOrder(answer);
  assert.equal(answer.cart.items[0].quantity,2);
  assert.equal(answer.preview.payment_method,'upi');

  answer=await chat(token,'Add sprouts chaat');
  type(answer,'preview');
  noOrder(answer);
  assert.equal(answer.cart.items.length,2);
  assert(answer.cart.items.some(item=>/sprouts chaat/i.test(item.name)));
  answer=await chat(token,'Remove the sprouts chaat');
  type(answer,'preview');
  noOrder(answer);
  assert.equal(answer.cart.items.length,1);
  assert.equal(answer.cart.items[0].dish_id,khichdi);
  assert.equal(answer.preview.payment_method,'upi');

  answer=await chat(token,'Remove the chocolate pudding');
  type(answer,'clarify');
  noOrder(answer);
  assert.equal(answer.cart.items[0].dish_id,khichdi);

  answer=await chat(token,'Checkout with card without peanuts');
  type(answer,'preview');
  noOrder(answer);
  assert.equal(answer.preview.payment_method,'card');
  assert.equal(answer.cart.items[0].quantity,2);
  assert.equal(answer.cart.items.length,1);
  const beforeDirectEdit=answer.cart.cart_version;
  const edit=await call('/api/cart/items/'+khichdi,{method:'PATCH',token,body:{quantity:1}});
  assert.equal(edit.cart.items[0].quantity,1);
  assert(edit.cart.cart_version>beforeDirectEdit);
  answer=await chat(token,'yes');
  assert(['refuse','clarify'].includes(answer.decision),answer.reply);
  noOrder(answer);
  await noOrders(token);

  answer=await chat(token,'Cash on delivery');
  type(answer,'preview');
  noOrder(answer);
  assert.equal(answer.preview.payment_method,'cash');
  const quotedTotal=answer.cart.total;
  answer=await chat(token,'yes');
  type(answer,'placed');
  assert.equal(answer.order.total,quotedTotal);
  assert.equal(answer.order.payment_method,'cash');
  assert.equal(answer.order.simulated_payment,true);
  assert.match(answer.reply,/simulated/);

  const second=await user();
  answer=await chat(second,'Pay with UPI or card');
  type(answer,'clarify');
  noOrder(answer);
  const privateMessage='Pay by UPI; my UPI ID is example@invalid';
  answer=await chat(second,privateMessage);
  assert.match(answer.reply,/Keep payment details private/);
  assert(!JSON.stringify(answer).includes('example@invalid'));
  assert.equal(answer.usage.mode,'deterministic');
  noOrder(answer);

  answer=await chat(second,'Order ten millet khichdi from R014, checkout with UPI');
  type(answer,'preview');
  noOrder(answer);
  assert(answer.cart.total>2000);
  assert.equal(answer.preview.payment_method,'upi');
  answer=await chat(second,'yes');
  type(answer,'reconfirm');
  assert(!answer.order);
  assert.equal(answer.preview.payment_method,'upi');
  await noOrders(second);
  answer=await chat(second,'yes');
  type(answer,'placed');
  assert.equal(answer.order.payment_method,'upi');
  assert.equal(answer.order.simulated_payment,true);
  console.log('PASS: mock payment help and three methods, named add/remove, quantities, HTTP cart edit revokes checkout, sensitive data handling, explicit confirmation and high-value reprompt.');
} finally {
  server.closeAllConnections();
  await new Promise(resolve=>{server.close(resolve);});
}
