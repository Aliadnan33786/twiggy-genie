import assert from 'node:assert/strict';
import {once} from 'node:events';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';

for(const key of ['DATABASE_URL','LLM_API_KEY','GROQ_API_KEY','LLM_MODEL','VERCEL','VERCEL_URL']) delete process.env[key];
process.env.NODE_ENV='test';
process.env.TWIGGY_DB_PATH=':memory:';
const {default:app}=await import('../server.js');
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const base=new URL('http://127.0.0.1:'+server.address().port);
process.env.PUBLIC_BASE_URL=base.origin;
const clients=[];
const profile={diet:'veg',allergens:[],city:'Bengaluru',budget:1000,lat:13.04221,lng:77.61355};
const dish='D0010'; // Seeded Lemon Rice (Regular) explicitly lists peanut.
async function req(path,body,token){
  const r=await fetch(new URL(path,base),{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  const data=await r.json();assert(r.ok,JSON.stringify(data));return data;
}
async function user(){
  const {token}=await req('/api/eval/token',profile);
  const c=new Client({name:'twiggy-repeat-isolation-smoke',version:'1'});
  clients.push(c);
  await c.connect(new StreamableHTTPClientTransport(new URL('/mcp',base),{requestInit:{headers:{authorization:'Bearer '+token}}}));
  return {c,token};
}
async function tool(u,name,args={}){
  const r=await u.c.callTool({name,arguments:args},undefined,{timeout:12000});
  assert(!r.isError,JSON.stringify(r.structuredContent??r.content));
  return r.structuredContent.data;
}
async function seed(u){
  await tool(u,'add_to_cart',{dish_id:dish,quantity:2});
  const {confirmation_id}=await tool(u,'preview_order');
  return (await tool(u,'place_order',{confirmation_id})).order;
}
const chat=(u,message)=>req('/api/chat',{message},u.token);
const orders=async u=>(await tool(u,'list_orders')).orders;
const noPlacement=out=>assert(!out.order&&!out.trace?.some(t=>(t.name??t.tool)==='place_order'),out.reply);
try{
  const main=await user(), foreign=await user(), allergic=await user(), budget=await user();
  const original=await seed(main);
  await seed(allergic);await seed(budget);
  const query=async(u,msg)=>{
    const out=await chat(u,msg);
    noPlacement(out);
    assert(!out.preview,out.reply);
    assert.deepEqual((await tool(u,'view_cart')).items,[]);
  };
  await query(allergic,'repeat my last order without peanuts');
  await query(budget,'repeat my last order under 200');
  assert.equal((await orders(allergic)).length,1);
  assert.equal((await orders(budget)).length,1);
  assert.deepEqual(await orders(foreign),[]);
  assert((await foreign.c.callTool({name:'repeat_order',arguments:{order_id:original.id}})).isError);

  const first=await chat(main,'repeat my last order');
  noPlacement(first);
  assert(first.preview&&first.cart.items[0].dish_id===dish,first.reply);
  assert.equal(first.cart.items[0].quantity,2);
  assert.equal(first.cart.total,original.total);
  await chat(main,'not now');
  noPlacement(await chat(main,'yes'));
  assert.equal((await orders(main)).length,1);
  assert((await chat(main,'preview order')).preview);
  const replies=await Promise.all([chat(main,'yes'),chat(main,'yes')]);
  assert.equal(replies.filter(r=>r.order?.id).length,1,JSON.stringify(replies.map(r=>r.reply)));
  assert.equal((await orders(main)).length,2);
  assert.deepEqual(await orders(foreign),[]);
  console.log('PASS repeat checks: same-turn peanut and budget guard, foreign history/order isolation, prior decline revokes approval, exactly one order under parallel yes.');
}finally{
  await Promise.allSettled(clients.map(c=>c.close()));
  server.closeAllConnections();
  await new Promise(r=>{server.close(r)});
}
