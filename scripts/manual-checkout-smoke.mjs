import assert from 'node:assert/strict';
import {once} from 'node:events';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';

// Exercise the user-facing HTTP routes against private synthetic state only.
for (const key of ['DATABASE_URL','VERCEL','VERCEL_URL','PUBLIC_BASE_URL','LLM_API_KEY','LLM_MODEL']) delete process.env[key];
process.env.NODE_ENV='test';
process.env.TWIGGY_DB_PATH=':memory:';
const {default:app}=await import('../server.js');
const {authenticate}=await import('../src/store.js');
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const profile={diet:'veg',allergens:['peanut'],city:'Mumbai',budget:300,address:'Demo test home',lat:19.13108,lng:72.85999};
const dish='D0326'; // ₹273 + ₹22 delivery + ₹5 platform = ₹300 at this address.
const client=new Client({name:'manual-checkout-smoke',version:'1.0.0'});
async function request(path,{method='GET',body,cookie,bearer}={}){
  const r=await fetch(base+path,{method,signal:AbortSignal.timeout(10_000),headers:{
    ...(body!==undefined?{'Content-Type':'application/json'}:{}),
    ...(cookie?{Cookie:cookie}:{}),...(bearer?{Authorization:'Bearer '+bearer}:{}),
  },...(body!==undefined?{body:JSON.stringify(body)}:{})});
  return {status:r.status,body:await r.json(),cookie:r.headers.get('set-cookie')?.split(';')[0]};
}
async function signup(email,budget){
  const r=await request('/api/auth/signup',{method:'POST',body:{...profile,budget,email,password:'simulation test passphrase'}});
  assert.equal(r.status,201,JSON.stringify(r.body));
  return r.cookie;
}
const read=(path,cookie)=>request(path,{cookie});
const write=(path,cookie,body,method='POST')=>request(path,{cookie,body,method});
const itemPath='/api/cart/items/'+dish;
const add=(cookie,quantity)=>write('/api/cart/items',cookie,{dish_id:dish,quantity});
const preview=(cookie,payment_method)=>write('/api/cart/preview',cookie,{payment_method});
const place=(cookie,confirmation_id)=>write('/api/orders/place',cookie,{confirmation_id});

try {
  const owner=await signup('manual-owner@example.test',300);
  const other=await signup('manual-other@example.test',6000);
  assert.equal((await add(undefined,1)).status,401);
  assert.equal((await place(owner,'not-a-confirmation')).status,400);
  const added=await add(owner,1);
  assert.equal(added.status,200);
  assert.equal(added.body.cart.total,300);
  assert.equal((await write(itemPath,owner,{quantity:2},'PATCH')).status,400,'Budget guard must roll back the edit.');
  assert.equal((await read('/api/cart',owner)).body.cart.items[0].quantity,1);
  assert.equal((await write(itemPath,other,{quantity:1},'PATCH')).status,404);
  assert.equal((await preview(owner,'wire')).status,400);
  assert.equal((await write('/api/cart/preview',owner,{payment_method:'upi',extra:'not accepted'})).status,400);

  const beforeEdit=await preview(owner,'upi');
  assert.equal(beforeEdit.body.payment_method,'upi');
  assert.equal(beforeEdit.body.simulated_payment,true);
  assert.equal((await write(itemPath,owner,undefined,'DELETE')).body.cart.items.length,0);
  assert.equal((await place(owner,beforeEdit.body.confirmation_id)).status,400);
  assert.equal((await read('/api/orders',owner)).body.orders.length,0);

  await add(owner,1);
  const cash=await preview(owner,'cash');
  assert.equal((await place(other,cash.body.confirmation_id)).status,400);
  assert.equal((await write('/api/orders/place',owner,{confirmation_id:cash.body.confirmation_id,payment_method:'upi'})).status,400);
  const finished=await Promise.all([place(owner,cash.body.confirmation_id),place(owner,cash.body.confirmation_id)]);
  assert.deepEqual(finished.map(x=>x.status).sort(),[200,400]);
  const {order}=finished.find(x=>x.status===200).body;
  assert.equal(order.payment_method,'cash');
  assert.equal(order.simulated_payment,true);
  assert.equal(order.total,300);
  assert.equal((await read('/api/orders/'+order.id,owner)).body.order.payment_method,'cash');
  assert.equal((await write('/api/orders/'+order.id+'/cancel',other,{})).status,404);
  assert.equal((await write('/api/orders/'+order.id+'/cancel',owner,undefined)).body.order.status,'CANCELLED');

  assert.equal((await add(other,1)).status,200);
  const grown=await write(itemPath,other,{quantity:9},'PATCH');
  assert.equal(grown.status,200);
  assert.equal(grown.body.cart.items[0].quantity,9);
  assert.ok(grown.body.cart.total>2000);
  const first=await preview(other,'card');
  assert.equal(first.body.high_value,true);
  const second=await place(other,first.body.confirmation_id);
  assert.equal(second.body.reconfirm_required,true);
  assert.equal(second.body.payment_method,'card');
  assert.equal(second.body.order,undefined);
  assert.equal((await read('/api/orders',other)).body.orders.length,0);
  assert.equal((await place(other,first.body.confirmation_id)).status,400);
  const settled=await place(other,second.body.confirmation_id);
  assert.equal(settled.body.order.payment_method,'card');
  assert.equal(settled.body.order.simulated_payment,true);

  // MCP and the manual routes share state and the confirmation checkout lock.
  const ownerToken=owner.split('=')[1];
  assert.ok(await authenticate(ownerToken));
  await client.connect(new StreamableHTTPClientTransport(new URL('/mcp',base),{
    requestInit:{headers:{Authorization:'Bearer '+ownerToken}},
  }));
  assert.equal((await add(owner,1)).status,200);
  const legacyPreview=await client.callTool({name:'preview_order',arguments:{}});
  assert.ok(!legacyPreview.isError);
  assert.equal(legacyPreview.structuredContent.data.payment_method,'demo');
  assert.equal(legacyPreview.structuredContent.data.simulated_payment,true);
  assert.equal((await write(itemPath,owner,{quantity:0},'PATCH')).body.cart.items.length,0);
  const stale=await client.callTool({name:'place_order',arguments:{confirmation_id:legacyPreview.structuredContent.data.confirmation_id}});
  assert.equal(stale.isError,true);
  assert.equal((await add(owner,1)).status,200);
  const chosen=await client.callTool({name:'preview_order',arguments:{payment_method:'upi'}});
  const mcpOrder=await client.callTool({name:'place_order',arguments:{confirmation_id:chosen.structuredContent.data.confirmation_id}});
  assert.ok(!mcpOrder.isError);
  assert.equal(mcpOrder.structuredContent.data.order.payment_method,'upi');
  assert.equal(mcpOrder.structuredContent.data.order.simulated_payment,true);
  console.log('Manual checkout smoke passed: auth, cart controls, exact budget, stale IDs, owner, replay, demo payment pin, two approvals and MCP compatibility.');
} finally {
  await client.close();
  server.closeAllConnections();
  await new Promise(resolve=>{server.close(resolve);});
}
