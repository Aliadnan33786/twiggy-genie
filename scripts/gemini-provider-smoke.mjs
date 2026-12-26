// Real local app/MCP with the provider request mocked. No real key or
// outbound network is needed, even if the caller has configured one.
import assert from 'node:assert/strict';
import {once} from 'node:events';

for(const key of ['DATABASE_URL','LLM_API_KEY','GROQ_API_KEY','GEMINI_API_KEY','LLM_MODEL','GEMINI_MODEL',
  'LLM_BASE_URL','LLM_INPUT_PER_MILLION','LLM_OUTPUT_PER_MILLION','GEMINI_INPUT_PER_MILLION',
  'GEMINI_OUTPUT_PER_MILLION','VERCEL','VERCEL_URL'])delete process.env[key];
process.env.NODE_ENV='test';
process.env.TWIGGY_DB_PATH=':memory:';
process.env.GEMINI_API_KEY='mock-gemini-only';
process.env.GROQ_API_KEY='mock-groq-only';
process.env.LLM_API_KEY='mock-explicit-only';
process.env.LLM_MODEL='mock-old-groq-model';
process.env.LLM_BASE_URL='https://example.invalid/v1';
const {default:app}=await import('../server.js');
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
const baseFetch=globalThis.fetch;
const gemini='https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
const groq='https://api.groq.com/openai/v1/chat/completions';
const direct='https://example.invalid/v1/chat/completions';
const calls=[];
let replyMode='ok';
let aborted=false;
let mockExtraction;
globalThis.fetch=async(input,options)=>{
  const url=new URL(input instanceof Request?input.url:String(input));
  if(url.origin===origin)return await baseFetch(input,options);
  assert([gemini,groq,direct].includes(url.href),'No external network allowed in provider regression');
  const data=JSON.parse(options.body);
  const header=new Headers(options.headers).get('Authorization');
  calls.push({url:url.href,header,data,redirect:options.redirect});
  if(replyMode==='error')return new Response('{}',{status:503});
  if(replyMode==='timeout')return await new Promise((_,reject)=>{
    options.signal.addEventListener('abort',()=>{aborted=true;reject(options.signal.reason);},{once:true});
  });
  const result=replyMode==='unsupported'?{intent:'place_order'}:mockExtraction??{intent:'search',query:'millet khichdi'};
  return Response.json({choices:[{message:{content:JSON.stringify(result)}}],
    usage:{prompt_tokens:50,completion_tokens:12}});
};
async function request(path,{token,body}={}){
  const response=await fetch(origin+path,{
    method:body===undefined?'GET':'POST',
    headers:{...(body===undefined?{}:{'content-type':'application/json'}),...(token?{Authorization:'Bearer '+token}:{})},
    body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(11000),
  });
  const value=await response.json();
  assert(response.ok,JSON.stringify(value));
  return value;
}
const fresh=async(profile={})=>(await request('/api/eval/token',{body:{city:'Mumbai',diet:'veg',allergens:['peanut'],
  address:'Stored Demo Address Never Forwarded',budget:500,...profile}})).token;
const chat=(token,message)=>request('/api/chat',{token,body:{message}});
function notOrdered(result){
  assert(!result.order && !result.trace.some(t=>t.name==='place_order'),result.reply);
}
try{
  const a=await fresh();
  const listing=await chat(a,'Show millet khichdi under ₹300. My email is demo@example.invalid; phone 55555 01234; address is 8 Demo Lane.');
  assert.equal(listing.decision,'alternative',listing.reply);
  assert.equal(listing.usage.provider,'gemini');
  assert.equal(listing.usage.model,'gemini-3.5-flash-lite');
  assert.equal(listing.usage.inputTokens,50);
  assert.equal(listing.usage.costUsd,undefined);
  assert.equal(calls.length,1);
  const payload=calls[0];
  assert.equal(payload.url,gemini);
  assert.equal(payload.header,'Bearer mock-gemini-only');
  assert.equal(payload.redirect,'error');
  assert.equal(payload.data.reasoning_effort,'low');
  assert.equal(payload.data.response_format.type,'json_object');
  assert(payload.data.max_tokens>0&&payload.data.max_tokens<=1000);
  assert(!payload.data.tools&&!payload.data.tool_choice);
  const outgoing=JSON.parse(payload.data.messages[1].content);
  assert.deepEqual(Object.keys(outgoing).sort(),['baseline','message']);
  assert.match(outgoing.message,/millet khichdi under ₹300/);
  for(const secret of ['demo@example.invalid','55555 01234','8 Demo Lane','Stored Demo Address Never Forwarded',a,'mock-gemini-only']){
    assert(!JSON.stringify(payload.data).includes(secret));
  }
  assert(listing.suggestions.every(d=>d.total<=300));
  notOrdered(listing);
  notOrdered(await chat(a,'yes'));
  assert.equal(calls.length,1);
  const quoted=await chat(a,'option 1');
  assert.equal(quoted.decision,'preview',quoted.reply);
  notOrdered(quoted);
  const ordered=await chat(a,'yes');
  assert.equal(ordered.decision,'placed',ordered.reply);
  assert.equal(calls.length,1,'Neither checkout selection nor approval should contact the model');

  process.env.GEMINI_MODEL='gemini-3.5-flash-lite-test-override';
  const b=await fresh();
  await chat(b,'Show millet khichdi');
  assert.equal(calls.at(-1).data.model,process.env.GEMINI_MODEL);
  assert.equal(calls.at(-1).url,gemini);

  const c=await fresh();
  replyMode='unsupported';
  const unsupported=await chat(c,'Show millet khichdi under ₹300');
  assert.equal(unsupported.usage.mode,'deterministic');
  assert.equal(unsupported.usage.providerFallback,true);
  assert.equal(unsupported.decision,'alternative',unsupported.reply);
  notOrdered(unsupported);
  assert.deepEqual((await request('/api/orders',{token:c})).orders,[]);

  const turnCount=calls.length;
  replyMode='error';
  const errored=await chat(c,'Show millet khichdi under ₹300');
  assert.equal(errored.usage.mode,'deterministic');
  assert.equal(errored.usage.providerFallback,true);
  assert.equal(calls.length,turnCount+1,'No provider retries or cross-provider data transfer');
  assert.equal(calls.at(-1).url,gemini);
  notOrdered(errored);

  replyMode='timeout';
  const time=Date.now();
  const timed=await chat(c,'Show millet khichdi under ₹300');
  assert(aborted);
  assert(Date.now()-time<8500,'Gemini failure should not indefinitely block the response');
  assert.equal(timed.usage.mode,'deterministic');
  assert.equal(timed.decision,'alternative',timed.reply);
  notOrdered(timed);

  const afterTimeout=calls.length;
  const privateHealth=await chat(c,'Show millet khichdi; a diagnosis is in my medical record');
  assert.equal(calls.length,afterTimeout,'Explicit medical data stays on the deterministic path');
  notOrdered(privateHealth);

  replyMode='ok';
  // These provider guesses model the failure mode for hosted sample intents
  // #2 and #27; no raw Gemini extraction or real provider calls are used.
  mockExtraction={intent:'order',query:'light jain lunch',cuisine:'Healthy'};
  const oldMock=mockExtraction;
  mockExtraction={intent:'order',query:'millet khichdi'};
  const unknown=await chat(await fresh(),'A bowl that feels like home please');
  assert.equal(unknown.usage.provider,'gemini');
  assert.equal(unknown.cart.items.length,0);
  assert(unknown.trace.some(x=>x.name==='search_restaurants'));
  assert(!unknown.trace.some(x=>x.name==='add_to_cart'));
  mockExtraction=oldMock;
  const lunch=await chat(await fresh({diet:'jain',allergens:[]}), 'get me a light jain lunch');
  assert.equal(lunch.decision,'preview',lunch.reply);
  assert.equal(lunch.usage.provider,'gemini');
  assert.match(lunch.cart.items[0].name,/Sprouts Chaat/);
  assert(lunch.cart.items.every(d=>d.veg_type==='veg'&&d.jain_friendly));
  notOrdered(lunch);

  mockExtraction={intent:'order',query:'dessert',max_price:500};
  const delhi={city:'Delhi',diet:'veg',allergens:['tree_nut']};
  const dessert=await chat(await fresh(delhi),'a dessert under 150');
  assert.equal(dessert.decision,'preview',dessert.reply);
  assert.match(dessert.cart.items[0].name,/Gulab Jamun/);
  assert(dessert.cart.total<=150);
  assert(dessert.cart.items.every(d=>!d.allergens.includes('tree_nut')));
  notOrdered(dessert);

  mockExtraction={intent:'order',query:'dessert',max_eta:5};
  const stricter=await chat(await fresh(delhi),'a dessert under 150');
  assert(['refuse','alternative'].includes(stricter.decision),stricter.reply);
  assert.deepEqual(stricter.cart.items,[]);
  notOrdered(stricter);

  mockExtraction={intent:'search',query:'fruit custard',cuisine:'Desserts'};
  const specific=await chat(await fresh(delhi),'Show me Fruit Custard under ₹300');
  assert.equal(specific.decision,'alternative',specific.reply);
  assert(specific.suggestions.length&&specific.suggestions.every(d=>/Fruit Custard/.test(d.name)&&d.total<=300));
  assert.deepEqual(specific.cart.items,[]);
  notOrdered(specific);
  mockExtraction=undefined;

  delete process.env.GEMINI_API_KEY;
  await chat(await fresh(),'Show millet khichdi');
  assert.equal(calls.at(-1).url,direct);
  assert.equal(calls.at(-1).header,'Bearer mock-explicit-only');
  delete process.env.LLM_API_KEY;
  delete process.env.LLM_MODEL;
  await chat(await fresh(),'Show millet khichdi');
  assert.equal(calls.at(-1).url,groq);
  assert.equal(calls.at(-1).data.model,'openai/gpt-oss-120b');
  console.log('PASS: pinned managed Gemini, model/precedence, private input minimization, cap, error/timeout fallback and no model checkout; direct/Groq remain supported. No network request or real key used.');
} finally {
  globalThis.fetch=baseFetch;
  server.closeAllConnections();
  await new Promise(resolve=>{server.close(resolve);});
}
