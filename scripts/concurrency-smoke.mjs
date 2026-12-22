import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const base = new URL(process.env.BASE_URL || 'http://localhost:3000');
const profile = { diet:'veg', allergens:['peanut'], city:'Mumbai', budget:300, lat:19.13108, lng:72.85999 };
const dish = 'D0326'; // Millet Khichdi: ₹273 + ₹22 delivery + ₹5 fee at this address.
const clients = [];

async function newToken() {
  const r = await fetch(new URL('/api/eval/token', base), {
    method:'POST', headers:{'content-type':'application/json'},
    body:JSON.stringify(profile), signal:AbortSignal.timeout(15000)
  });
  assert(r.ok, `Eval token status ${r.status}`);
  const {token} = await r.json();
  assert.equal(typeof token,'string');
  assert(token.length > 0);
  return token;
}
async function connect(token) {
  const c = new Client({name:'twiggy-concurrency-smoke',version:'1.0.0'});
  clients.push(c);
  await c.connect(new StreamableHTTPClientTransport(new URL('/mcp',base), {
    requestInit:{headers:{authorization:'Bearer '+token}}
  }));
  return c;
}
async function call(c,name,args={}) {
  const r = await c.callTool({name,arguments:args}, undefined, {timeout:15000});
  assert.equal(typeof r.structuredContent?.ok,'boolean', `${name} missing result envelope`);
  return r.structuredContent;
}
async function ok(c,name,args={}) {
  const r = await call(c,name,args);
  assert(r.ok, `${name} rejected: ${r.error}`);
  return r.data;
}
try {
  const [ta,tb] = await Promise.all([newToken(),newToken()]);
  assert.notEqual(ta,tb);
  const [a,a2,b] = await Promise.all([connect(ta),connect(ta),connect(tb)]);
  await Promise.all([
    ok(a,'add_to_cart',{dish_id:dish,quantity:1}),
    ok(b,'add_to_cart',{dish_id:dish,quantity:1})
  ]);
  const aPreview = await ok(a,'preview_order');
  const bPreview = await ok(b,'preview_order');
  assert.equal(aPreview.total,300);
  assert.equal(bPreview.total,300);
  assert.notEqual(aPreview.confirmation_id,bPreview.confirmation_id);
  // Two concurrent, legitimate requests from one account must settle into one order.
  // A different test account's own concurrent checkout must still be independent.
  const [r1,r2,r3] = await Promise.all([
    call(a,'place_order',{confirmation_id:aPreview.confirmation_id}),
    call(a2,'place_order',{confirmation_id:aPreview.confirmation_id}),
    call(b,'place_order',{confirmation_id:bPreview.confirmation_id})
  ]);
  const accepted = [r1,r2].filter(r=>r.ok && r.data?.order?.id);
  assert.equal(accepted.length,1,'Concurrent same-account checkout placed other than exactly one order');
  assert.equal([r1,r2].filter(r=>r.ok===false).length,1);
  assert(r3.ok && r3.data?.order?.id, 'Independent account checkout was not accepted');
  const aOrder = accepted[0].data.order, bOrder = r3.data.order;
  assert.notEqual(aOrder.id,bOrder.id);
  const [aOwn,bOwn,aOther,bOther,rReplay] = await Promise.all([
    ok(a,'track_order',{order_id:aOrder.id}),
    ok(b,'track_order',{order_id:bOrder.id}),
    call(a,'track_order',{order_id:bOrder.id}),
    call(b,'track_order',{order_id:aOrder.id}),
    call(a,'place_order',{confirmation_id:aPreview.confirmation_id})
  ]);
  assert.equal(aOwn.order.id,aOrder.id);
  assert.equal(bOwn.order.id,bOrder.id);
  assert.equal(aOther.ok,false);
  assert.equal(bOther.ok,false);
  assert.equal(rReplay.ok,false);
  console.log('PASS: one same-account placement, independent simultaneous checkout, cross-account isolation, replay rejected.');
} finally {
  await Promise.allSettled(clients.map(c=>c.close()));
}
