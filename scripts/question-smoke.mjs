import assert from 'node:assert/strict';
import { once } from 'node:events';

for (const key of ['DATABASE_URL','LLM_API_KEY','GROQ_API_KEY','LLM_MODEL','VERCEL','VERCEL_URL']) delete process.env[key];
process.env.NODE_ENV='test';
process.env.TWIGGY_DB_PATH=':memory:';
const { default:app }=await import('../server.js');
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
async function post(path,body,token) {
  const response=await fetch(origin+path,{method:'POST',
    headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},
    body:JSON.stringify(body),signal:AbortSignal.timeout(8000)});
  const json=await response.json();
  assert(response.ok, JSON.stringify(json));
  return json;
}
const fresh=async(city,fields={})=>(await post('/api/eval/token',{city,diet:'veg',allergens:['peanut'],budget:500,...fields})).token;
const chat=(token,message)=>post('/api/chat',{message},token);
function readOnly(result,allowed) {
  assert(!result.order && !result.preview && !result.cart.items.length,result.reply);
  assert(result.trace.every(t=>['view_cart','search_restaurants'].includes(t.name)),JSON.stringify(result.trace));
  assert(result.trace.length<=allowed,JSON.stringify(result.trace));
}
function reviewNutrition(result,max) {
  readOnly(result,2);
  assert.match(result.reply,/doesn’t list nutrition values/);
  assert.doesNotMatch(result.reply,/\b\d+\s*(?:kcal|calories|grams? of protein|g of protein)\b/i);
  for(const choice of result.suggestions??[]) {
    assert(choice.total<=max,JSON.stringify(choice));
    assert.equal(choice.veg_type,'veg');
  }
}
try {
  for(const city of ['Mumbai','Bengaluru','Delhi','Hyderabad','Chennai','Pune']) {
    const token=await fresh(city);
    const reply=await chat(token,'i need something under 400 with high protien and low caloeries');
    reviewNutrition(reply,400);
    assert(reply.suggestions?.length,city+': '+reply.reply);
    const approval=await chat(token,'yes');
    assert.equal(approval.decision,'clarify',approval.reply);
    assert(!approval.order&&!approval.cart.items.length);
  }
  const streamed=await fetch(origin+'/api/chat',{
    method:'POST',headers:{'Content-Type':'application/json',Accept:'text/event-stream',
      Authorization:'Bearer '+await fresh('Mumbai')},
    body:JSON.stringify({message:'i need something under 400 with high protien and low caloeries'}),
    signal:AbortSignal.timeout(8000),
  });
  assert(streamed.ok);
  assert.match(streamed.headers.get('content-type')??'',/text\/event-stream/);
  const events=await streamed.text();
  const final=events.match(/event: final\ndata: ([^\n]+)/);
  assert(final,'Streaming chat must return a terminal reply');
  const streamReply=JSON.parse(final[1]);
  reviewNutrition(streamReply,400);
  assert(streamReply.suggestions?.length,streamReply.reply);

  const token=await fresh('Mumbai',{lat:19.13108,lng:72.85999,diet:'jain'});
  const variant=await chat(token,'Find a high-protein low-cal Jain meal under ₹400 and within 25 mins');
  reviewNutrition(variant,400);
  assert(variant.suggestions?.length,variant.reply);
  assert(variant.suggestions.every(d=>d.eta_minutes<=25));
  const quote=await chat(token,'option 1');
  assert.equal(quote.decision,'preview',quote.reply);
  assert(quote.cart.total<=400 && quote.cart.items.every(item=>item.jain_friendly));
  assert(!quote.order && !quote.trace.some(t=>t.name==='place_order'));

  const other=await fresh('Mumbai');
  const nutritionQuestion=await chat(other,'How many calories and how much protein are in Millet Khichdi?');
  assert.equal(nutritionQuestion.decision,'clarify');
  reviewNutrition(nutritionQuestion,500);
  assert.equal(nutritionQuestion.trace.length,1);
  const impossible=await chat(other,'find low calorie food under 10 rupees with delivery');
  reviewNutrition(impossible,10);
  assert(!impossible.suggestions?.length);

  const general=await fresh('Mumbai');
  for(const prompt of ['help','what can you do?','flrblrg qzx??','what is the weather?', 'something nice']) {
    const reply=await chat(general,prompt);
    assert.equal(reply.decision,'clarify',reply.reply);
    assert(reply.reply.length>25);
    readOnly(reply,1);
  }
  const cuisine=await chat(general,'What cuisines do you have?');
  readOnly(cuisine,2);
  assert.match(cuisine.reply,/cuisine categories.*Mumbai/i);
  const price=await chat(general,'How much is millet khichdi?');
  readOnly(price,2);
  assert(price.suggestions?.some(d=>/millet khichdi/i.test(d.name)),price.reply);
  const needsRestriction=await fresh('Mumbai',{diet:'nonveg'});
  for (const question of ['I need vegan food under 300','Order halal chicken under ₹400','kosher meals?']) {
    const unverified=await chat(needsRestriction,question);
    readOnly(unverified,1);
    assert.match(unverified.reply,/can’t verify that diet or sourcing requirement/i);
  }
  console.log('PASS: exact nutrition misspelling across all six cities, strict budget/ETA/Jain, factual clarification and alternatives, bounded tools, and no checkout without a new explicit preview.');
} finally {
  server.closeAllConnections();
  await new Promise(resolve=>{ server.close(resolve); });
}
