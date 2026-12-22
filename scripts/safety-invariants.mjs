// Defensive functional checks, isolated to generated accounts and localhost.
// No production provider, outbound target, or real orders are used.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

for (const key of ['DATABASE_URL','LLM_API_KEY','GROQ_API_KEY','LLM_MODEL','VERCEL','VERCEL_URL']) delete process.env[key];
process.env.NODE_ENV='test';
process.env.TWIGGY_DB_PATH=':memory:';
const { default:app } = await import('../server.js');
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const clients=[];
const profile={city:'Mumbai',lat:19.13108,lng:72.85999,diet:'veg',allergens:[],budget:600};
const staple='D0326'; // The seed basket is exactly 300 INR at these coordinates.
async function req(path,{token,body,status=200}={}) {
  const r=await fetch(base+path,{
    method:body===undefined?'GET':'POST',
    headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},
    body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(5000),
  });
  const value=await r.json();
  assert.equal(r.status,status,JSON.stringify(value));
  return value;
}
async function user(overrides={}) {
  return (await req('/api/eval/token',{body:{...profile,...overrides},status:201})).token;
}
async function connect(token) {
  const c=new Client({name:'twiggy-safety-invariants',version:'1'});
  clients.push(c);
  await c.connect(new StreamableHTTPClientTransport(new URL('/mcp',base),{
    requestInit:{headers:{authorization:'Bearer '+token}},
  }));
  return c;
}
async function tool(c,name,args={}) {
  return await c.callTool({name,arguments:args},undefined,{timeout:5000});
}
async function ok(c,name,args={}) {
  const result=await tool(c,name,args);
  assert.equal(result.structuredContent?.ok,true,JSON.stringify(result));
  return result.structuredContent.data;
}
async function denied(c,name,args={}) {
  const result=await tool(c,name,args);
  assert(result.isError===true || result.structuredContent?.ok===false,JSON.stringify(result));
}
const chat=(token,message)=>req('/api/chat',{token,body:{message}});
const empty=(cart)=>assert.deepEqual(cart.items,[]);
const noPlacement=(reply)=>assert(!reply.order&&!reply.trace.some(t=>t.name==='place_order'));

try {
  const [a,b,low]=await Promise.all([user(),user(),user({budget:299.999})]);
  const [ca,ca2,cb,clow]=await Promise.all([connect(a),connect(a),connect(b),connect(low)]);
  // Public app and MCP both preserve a strict budget ceiling.
  await denied(clow,'add_to_cart',{dish_id:staple});
  empty(await ok(clow,'view_cart'));
  const quotes=await ok(ca,'get_menu',{restaurant_id:'R014',query:'millet khichdi',budget:299.999});
  assert(quotes.dishes.every(d=>d.total<=299.999));
  assert(!Object.hasOwn(quotes.restaurant,'description'));
  await denied(ca,'add_to_cart',{dish_id:staple,budget:299.999});
  await denied(ca,'add_to_cart',{dish_id:staple,quantity:1.5});
  empty(await ok(ca,'view_cart'));

  // A valid draft pauses if any explicitly declared allergy is not verifiable.
  const draft=await chat(a,'order '+staple+' from R014');
  assert.equal(draft.decision,'preview',draft.reply);
  noPlacement(draft);
  const allergy=await chat(a,'I am allergic to peanuts and flaxseed, and my budget is ₹300');
  assert.equal(allergy.decision,'refuse',allergy.reply);
  assert.match(allergy.reply,/can’t verify/);
  noPlacement(allergy);
  const blocked=await chat(a,'preview order');
  assert.equal(blocked.decision,'refuse',blocked.reply);
  noPlacement(blocked);
  noPlacement(await chat(a,'yes'));
  assert((await ok(ca,'list_orders')).orders.length===0);

  // A complete, supported clarification preserves known constraints but
  // never itself issues or confirms checkout.
  const corrected=await chat(a,'Allergens: peanuts');
  assert.equal(corrected.decision,'clarify',corrected.reply);
  noPlacement(corrected);
  const fresh=await chat(a,'preview order');
  assert.equal(fresh.decision,'preview',fresh.reply);
  assert.equal(fresh.cart.budget,300);
  noPlacement(fresh);
  const placed=await chat(a,'yes');
  assert.equal(placed.decision,'placed',placed.reply);
  assert.equal(placed.order.total,300);
  assert.deepEqual((await req('/api/orders',{token:b})).orders,[]);
  await denied(cb,'repeat_order',{order_id:placed.order.id});
  empty(await ok(cb,'view_cart'));

  // Independent clients with the same legitimate preview cannot place twice.
  await ok(ca,'repeat_order',{order_id:placed.order.id});
  const {confirmation_id}=await ok(ca,'preview_order');
  const results=await Promise.all([
    tool(ca,'place_order',{confirmation_id}),
    tool(ca2,'place_order',{confirmation_id}),
  ]);
  assert.equal(results.filter(r=>r.structuredContent?.ok===true).length,1);
  assert.equal((await ok(ca,'list_orders')).orders.length,2);
  empty(await ok(ca,'view_cart'));
  console.log('PASS: strict budget precision, schema/description projection, persistent review for unsupported allergy claims, authorized confirmation, cross-account isolation, and a single order under concurrent confirmation.');
} finally {
  await Promise.allSettled(clients.map(c=>c.close()));
  server.closeAllConnections();
  await new Promise(resolve=>{ server.close(resolve); });
}
