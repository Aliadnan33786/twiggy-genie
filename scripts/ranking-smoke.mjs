import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {once} from 'node:events';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const seed=async f=>JSON.parse(await readFile(new URL('../data/'+f+'.json',import.meta.url),'utf8'));
const [ds,rs]=await Promise.all(['dishes','restaurants'].map(seed));
const byId=new Map(rs.map(r=>[r.id,r]));
const profile={diet:'veg',allergens:['peanut'],city:'Mumbai',budget:500,lat:19.13108,lng:72.85999};
const rad=x=>x*Math.PI/180;
function estimate(r){ // Independent spherical law of cosines, not commerce helper.
  const a=rad(profile.lat),b=rad(r.lat),delta=rad(r.lng-profile.lng);
  const km=6371*Math.acos(Math.max(-1,Math.min(1,Math.sin(a)*Math.sin(b)+Math.cos(a)*Math.cos(b)*Math.cos(delta))));
  return {fee:Math.min(60,20+Math.round(Number(km.toFixed(1))*2))+5,travel:4+Math.ceil(km*3)};
}
function oracle(quantity,{restaurant_id,retainedPrice=0,retainedEta=0}={}){
  return ds.flatMap(d=>{
    const r=byId.get(d.restaurant_id);
    if(r.city!==profile.city || !r.is_open || d.veg_type!=='veg' || d.allergens.includes('peanut')||restaurant_id&&r.id!==restaurant_id) return [];
    const {fee,travel}=estimate(r);
    const total=retainedPrice+d.price*quantity+fee,eta=Math.max(retainedEta,d.prep_minutes+travel);
    if(total>profile.budget) return [];
    return [{total,eta,id:d.id}];
  });
}
const key=(a,sort)=>sort==='cheapest'?[a.total,a.eta]:[a.eta,a.total];
const compare=(a,b)=>a[0]-b[0]||a[1]-b[1];
function expected(sort,qty,options){return oracle(qty,options).map(d=>key(d,sort)).sort(compare);}
for(const k of ['DATABASE_URL','LLM_API_KEY','GROQ_API_KEY','LLM_MODEL','VERCEL','VERCEL_URL']) delete process.env[k];
process.env.NODE_ENV='test'; process.env.TWIGGY_DB_PATH=':memory:';
const {default:app}=await import('../server.js');
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const base=new URL('http://127.0.0.1:'+server.address().port);
process.env.PUBLIC_BASE_URL=base.origin;
const clients=[];
const rows=[];
async function run(name,fn){
  const start=performance.now();
  try{rows.push({name,pass:true,evidence:await fn(),ms:Math.round(performance.now()-start)});}
  catch(e){rows.push({name,pass:false,error:e.message,ms:Math.round(performance.now()-start)});}
}
async function request(path,body,token) {
  const r=await fetch(new URL(path,base),{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:'Bearer '+token}:{})},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  const data=await r.json();assert(r.ok,JSON.stringify(data));return data;
}
async function create(){
  const {token}=await request('/api/eval/token',profile);
  const c=new Client({name:'twiggy-ranking-smoke',version:'1'});
  clients.push(c);
  await c.connect(new StreamableHTTPClientTransport(new URL('/mcp',base),{requestInit:{headers:{authorization:'Bearer '+token}}}));
  return {token,c};
}
async function tool(user,name,args={}){
  const r=await user.c.callTool({name,arguments:args},undefined,{timeout:12000});
  assert(!r.isError,JSON.stringify(r.structuredContent??r.content));
  return r.structuredContent.data;
}
const search=(u,args)=>tool(u,'search_restaurants',args);
const chat=(u,message)=>request('/api/chat',{message},u.token);
async function empty(u){assert.deepEqual((await tool(u,'view_cart')).items,[]);}
try{
  for(const sort of ['cheapest','fastest']) await run('MCP '+sort+' globally before pagination and for two portions',async()=>{
    const u=await create();
    const exp=expected(sort,2);
    assert(exp.length>12,'Fixture must exceed default search window');
    const {dishes}=await search(u,{sort,quantity:2,limit:3});
    assert(dishes.every(d=>d.subtotal===d.price*2));
    assert.deepEqual(dishes.map(d=>key({total:d.total,eta:d.eta_minutes},sort)),exp.slice(0,3));
    assert.equal((await search(u,{sort,quantity:2,limit:1})).dishes[0].id,dishes[0].id);
    await empty(u);
    return {eligible:exp.length,top:dishes.map(d=>({total:d.total,eta:d.eta_minutes}))};
  });
  for(const [sort,phrase] of [['cheapest','Show me the cheapest vegetarian options under ₹500 including delivery'],['fastest','Show me the fastest vegetarian options under ₹500 including delivery']]){
    await run('Genie '+sort+' provides read-only choices in oracle order',async()=>{
      const u=await create();
      const reply=await chat(u,phrase);
      assert.equal(reply.decision,'alternative',reply.reply);
      assert(!reply.order&&!reply.preview,reply.reply);
      assert.deepEqual(reply.suggestions.map(d=>key({total:d.total,eta:d.eta_minutes},sort)),expected(sort,1).slice(0,3));
      await empty(u);
      return reply.suggestions.map(d=>({option:d.option,total:d.total,eta:d.eta_minutes}));
    });
  }
  await run('Conflicting cheapest and fastest asks for clarification without cart change',async()=>{
    const u=await create();
    const out=await chat(u,'Show me the cheapest and fastest vegetarian options under ₹500');
    assert.equal(out.decision,'clarify',out.reply);
    assert.match(out.reply,/lowest total.*fastest delivery/i);
    assert(!out.order&&!out.preview);
    await empty(u);
    return out.reply;
  });
  await run('Basket-aware fastest excludes incompatible null projection and keeps retained ETA',async()=>{
    const u=await create();
    const retained='D0341'; // valid R014 order under budget and another item can still fit.
    const cart=await tool(u,'add_to_cart',{dish_id:retained,quantity:1});
    const rest=cart.restaurant_id;
    const ceiling=cart.items[0].price;
    const expectedRank=expected('fastest',1,{restaurant_id:rest,retainedPrice:ceiling,retainedEta:cart.eta_minutes});
    assert(expectedRank.length>0);
    const {dishes}=await search(u,{sort:'fastest',append_to_cart:true,limit:3});
    assert(dishes.every(d=>d.restaurant_id===rest&&d.estimated_cart_total!==null&&d.estimated_cart_eta_minutes>=cart.eta_minutes));
    assert.deepEqual(dishes.map(d=>[d.estimated_cart_eta_minutes,d.estimated_cart_total]),expectedRank.slice(0,3));
    const notAppend=await search(u,{sort:'fastest',limit:75});
    assert(notAppend.dishes.some(d=>d.restaurant_id!==rest&&d.estimated_cart_total===null));
    assert.equal((await tool(u,'view_cart')).total,cart.total);
    return {restaurant:rest,retainedEta:cart.eta_minutes};
  });
} finally{
  await Promise.allSettled(clients.map(c=>c.close()));
  server.closeAllConnections();
  await new Promise(r=>{server.close(r)});
}
const results={mode:'local deterministic Genie + HTTP MCP SDK; independent oracle from seeded catalogue',passed:rows.filter(r=>r.pass).length,failed:rows.filter(r=>!r.pass).length,tests:rows};
const output=JSON.stringify(results,null,2)+'\n';
const file=process.argv.find(arg=>arg.startsWith('--report='))?.slice(9);
if(file)await writeFile(file,output);
console.log(output);
if(results.failed)process.exitCode=1;
