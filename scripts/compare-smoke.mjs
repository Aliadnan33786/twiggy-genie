import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import restaurants from '../data/restaurants.json' with {type:'json'};

for(const key of ['DATABASE_URL','LLM_API_KEY','GROQ_API_KEY','LLM_MODEL','VERCEL','VERCEL_URL']) delete process.env[key];
process.env.NODE_ENV='test';
process.env.TWIGGY_DB_PATH=':memory:';
const {default:app}=await import('../server.js');
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const clients=[];
const profile={city:'Mumbai',diet:'veg',allergens:['peanut'],budget:500,lat:19.13108,lng:72.85999};
async function request(path,{token,body}={}) {
  const res=await fetch(base+path,{method:body===undefined?'GET':'POST',
    headers:{...(body===undefined?{}:{'content-type':'application/json'}),...(token?{Authorization:'Bearer '+token}:{})},
    body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(8000)});
  const x=await res.json();
  assert(res.ok,JSON.stringify(x));
  return x;
}
const fresh=async(fields={})=>(await request('/api/eval/token',{body:{...profile,...fields}})).token;
const chat=(token,message)=>request('/api/chat',{token,body:{message}});
async function mcp(token) {
  const client=new Client({name:'compare-regression',version:'1.0.0'});
  clients.push(client);
  await client.connect(new StreamableHTTPClientTransport(new URL('/mcp',base),{
    requestInit:{headers:{authorization:'Bearer '+token}},
  }));
  return async (name,args={})=>{
    const result=await client.callTool({name,arguments:args},undefined,{timeout:6000});
    assert(result.structuredContent?.ok===true,JSON.stringify(result));
    return result.structuredContent.data;
  };
}
const choose=(suggestions,label)=>suggestions.find(x=>x.comparison_label?.includes(label));
function readOnly(x,max=4) {
  assert(!x.order && !x.preview && x.cart.items.length===0,x.reply);
  assert(x.trace.length<=max,JSON.stringify(x.trace));
  assert(x.trace.every(t=>['view_cart','search_restaurants'].includes(t.name)));
}
try {
  const account=await fresh();
  const tool=await mcp(account);
  const budget=300;
  // Independent reference: enumerate all eligibility-filtered menus and
  // compare scalar extrema, rather than using search's ordering as an oracle.
  const menus=await Promise.all(restaurants.filter(r=>r.city===profile.city&&r.is_open).map(r=>
    tool('get_menu',{restaurant_id:r.id,budget,open_only:true,limit:75})));
  const eligible=menus.flatMap(m=>m.dishes);
  assert(eligible.length>20);
  const lowest=Math.min(...eligible.map(d=>d.total));
  const fastest=Math.min(...eligible.map(d=>d.eta_minutes));
  const rated=Math.max(...eligible.map(d=>d.rating));
  const bestOne=await tool('search_restaurants',{budget,sort:'highest_rated',limit:1});
  assert.equal(bestOne.dishes[0].rating,rated);

  const compare=await chat(account,'Compare cheapest, fastest and best rated vegetarian options within ₹300');
  assert.equal(compare.decision,'alternative',compare.reply);
  readOnly(compare);
  assert.equal(compare.trace.filter(t=>t.name==='search_restaurants').length,3);
  assert.equal(compare.usage.mode,'deterministic');
  assert.match(compare.reply,/seeded (?:dish rating|menu)/);
  assert.match(compare.reply,/include simulated fees/);
  assert.match(compare.reply,/estimates/);
  assert.equal(choose(compare.suggestions,'Lowest total')?.total,lowest,compare.reply);
  assert.equal(choose(compare.suggestions,'Fastest')?.eta_minutes,fastest,compare.reply);
  assert.equal(choose(compare.suggestions,'Highest rated')?.rating,rated,compare.reply);
  assert.equal(compare.suggestions.length,3);
  const signatures=compare.suggestions.map(x=>[x.restaurant_name,x.name,x.total,x.eta_minutes,x.rating].join(':'));
  assert.equal(new Set(signatures).size,signatures.length);
  for(const s of compare.suggestions) {
    assert(s.total<=budget && s.veg_type==='veg' && Number.isFinite(s.rating));
    assert.equal(s.budget_headroom,budget-s.total);
    assert.match(s.explanation,/Why:/);
    assert(eligible.some(d=>d.name===s.name && d.restaurant_name===s.restaurant_name &&
      d.rating===s.rating && d.eta_minutes===s.eta_minutes && d.total===s.total),JSON.stringify(s));
  }
  const unknownYes=await chat(account,'yes');
  assert.equal(unknownYes.decision,'clarify',unknownYes.reply);
  readOnly(unknownYes,1);
  const chosen=await chat(account,'1');
  assert.equal(chosen.decision,'preview',chosen.reply);
  assert.equal(chosen.cart.total,compare.suggestions[0].total);
  assert(!chosen.order && chosen.trace.every(t=>t.name!=='place_order'));

  const grouped=await fresh();
  const single=await chat(grouped,'Compare cheapest, fastest and best rated D0326 from R014 within ₹300');
  readOnly(single);
  assert.equal(single.suggestions?.length,1,single.reply);
  assert.equal(single.suggestions[0].comparison_label,'Lowest total + Fastest + Highest rated');
  assert.equal(single.suggestions[0].total,300);
  assert.equal(single.suggestions[0].budget_headroom,0);

  const scoped=await fresh();
  const shortlist=await chat(scoped,'Show me millet khichdi from Urban Kitchen 14 under ₹300');
  readOnly(shortlist,2);
  assert(shortlist.suggestions?.length,shortlist.reply);
  const carry=await chat(scoped,'Compare options');
  readOnly(carry);
  assert(carry.suggestions?.length,carry.reply);
  assert(carry.suggestions.every(x=>/millet khichdi/i.test(x.name)&&x.restaurant_name==='Urban Kitchen 14'));
  const ambiguous=await chat(scoped,'cheapest and fastest please');
  assert.equal(ambiguous.decision,'clarify',ambiguous.reply);
  assert.match(ambiguous.reply,/lowest total or fastest delivery/);
  readOnly(ambiguous,1);
  console.log(`PASS: explainable compare uses true eligible extrema (₹${lowest}, ${fastest} min, ${rated}/5), labels shared winners, scopes previous filters and never mutates cart.`);
} finally {
  await Promise.allSettled(clients.map(c=>c.close()));
  server.closeAllConnections();
  await new Promise(resolve=>{server.close(resolve);});
}
