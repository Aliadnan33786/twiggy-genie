import assert from 'node:assert/strict';
import { once } from 'node:events';

for (const key of ['DATABASE_URL','LLM_API_KEY','GROQ_API_KEY','LLM_MODEL','VERCEL','VERCEL_URL']) delete process.env[key];
process.env.NODE_ENV='test';
process.env.TWIGGY_DB_PATH=':memory:';
const {default:app}=await import('../server.js');
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
async function request(path,{token,body}={}) {
  const res=await fetch(origin+path,{method:body===undefined?'GET':'POST',
    headers:{...(body===undefined?{}:{'Content-Type':'application/json'}),...(token?{Authorization:'Bearer '+token}:{})},
    body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(8000)});
  const x=await res.json();
  assert(res.ok,JSON.stringify(x));
  return x;
}
const mumbai={city:'Mumbai',lat:19.13108,lng:72.85999};
const bangalore={city:'Bengaluru',lat:13.04221,lng:77.61355};
const fresh=async (location=mumbai,overrides={})=>(await request('/api/eval/token',{
  body:{...location,diet:'veg',allergens:['peanut'],budget:1500,...overrides},
})).token;
const chat=(token,message)=>request('/api/chat',{token,body:{message}});
function readOnly(result,limit=2) {
  assert(!result.order && !result.preview && result.cart.items.length===0,result.reply);
  assert(result.trace.length<=limit && result.trace.every(x=>['view_cart','search_restaurants'].includes(x.name)),JSON.stringify(result.trace));
}
function moodPicks(result,{quantity,budget,name}){
  readOnly(result);
  assert.equal(result.decision,'alternative',result.reply);
  assert.match(result.reply,/Mood Match/);
  assert(result.suggestions?.length,result.reply);
  assert(result.suggestions.every(x=>x.quantity===quantity && x.total<=budget &&
    x.mood_label===name && x.veg_type==='veg' && x.explanation),JSON.stringify(result.suggestions));
}
try {
  const movie=await fresh(bangalore);
  const planned=await chat(movie,'three of us watching a movie, spicy snacks under ₹600 total');
  moodPicks(planned,{quantity:3,budget:600,name:'Movie snacks'});
  assert(planned.suggestions.every(x=>x.spice_level>=4));
  const quote=await chat(movie,'option 1');
  assert.equal(quote.decision,'preview',quote.reply);
  assert(quote.cart.items.length===1&&quote.cart.items[0].quantity===3);
  assert.equal(quote.cart.total,planned.suggestions[0].total);
  assert.equal(quote.cart.subtotal+quote.cart.delivery_fee+quote.cart.platform_fee,quote.cart.total);
  assert(!quote.cart.items[0].allergens.includes('peanut'));
  assert(!quote.order && quote.trace.every(x=>x.name!=='place_order'));
  assert.deepEqual((await request('/api/orders',{token:movie})).orders,[]);

  const comfort=await fresh(mumbai);
  moodPicks(await chat(comfort,'Find me some comforting vegetarian food under ₹350 including fees.'),
    {quantity:1,budget:350,name:'Comfort food'});
  const date=await fresh(mumbai);
  moodPicks(await chat(date,'Suggest food for a date night for two under ₹900 including fees.'),
    {quantity:2,budget:900,name:'Date night'});
  const friends=await fresh(bangalore);
  moodPicks(await chat(friends,'Suggest a vegetarian movie-night order for 4 friends under ₹1,200 including fees.'),
    {quantity:4,budget:1200,name:'Movie snacks'});

  const party=await fresh(mumbai);
  const unclear=await chat(party,'Party with friends under ₹600');
  assert.equal(unclear.decision,'clarify',unclear.reply);
  assert.match(unclear.reply,/How many people/);
  assert.match(unclear.reply,/total.*per person/);
  readOnly(unclear,1);
  const continued=await chat(party,'three people, ₹200 each');
  moodPicks(continued,{quantity:3,budget:600,name:'Food for friends'});
  assert.match(continued.reply,/per-person budget/);
  const refused=await chat(await fresh(),'Movie night for 3 people under ₹5 total');
  readOnly(refused);
  assert(!refused.suggestions?.length);
  assert.match(refused.reply,/couldn’t find/i);

  const exact=await fresh();
  const ordinary=await chat(exact,'Order millet khichdi from Urban Kitchen 14 for movie night');
  assert.equal(ordinary.decision,'preview',ordinary.reply);
  assert.equal(ordinary.cart.restaurant_id,'R014');
  assert.match(ordinary.cart.items[0].name,/millet khichdi/i);
  assert(!ordinary.reply.includes('Mood Match'));
  assert(!ordinary.order);
  console.log('PASS: Mood Match quotes an actual spicy movie basket for three, handles comfort/date/friends, resolves one group-budget question, respects fees/constraints, and does not override a named order.');
} finally {
  server.closeAllConnections();
  await new Promise(resolve=>{server.close(resolve);});
}
