import assert from 'node:assert/strict';
import {once} from 'node:events';

// Exercise the ordinary chat entry point without external providers or a
// configured hosted database.
for(const key of ['DATABASE_URL','VERCEL','VERCEL_URL','PUBLIC_BASE_URL','LLM_API_KEY','LLM_MODEL','GROQ_API_KEY'])delete process.env[key];
process.env.NODE_ENV='test';
process.env.TWIGGY_DB_PATH=':memory:';
const {default:app}=await import('../server.js');
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const profile={diet:'veg',allergens:['peanut'],city:'Bengaluru',budget:500};
const post=(path,body,headers={})=>fetch(base+path,{method:'POST',headers:{'Content-Type':'application/json',...headers},
  body:JSON.stringify(body),signal:AbortSignal.timeout(10_000)});
try {
  const anonymous=await post('/api/chat',{message:'Show my cart'},{Accept:'text/event-stream'});
  assert.equal(anonymous.status,401);
  assert.match(anonymous.headers.get('content-type'),/application\/json/i);
  const issued=await post('/api/eval/token',profile);
  assert.equal(issued.status,201);
  const {token}=await issued.json();
  const headers={Authorization:'Bearer '+token,Accept:'text/event-stream'};
  for(const message of ['Show my cart','i need something under 400 with high protien and low caloeries']){
    const response=await post('/api/chat',{message},headers);
    assert.equal(response.status,200);
    assert.match(response.headers.get('content-type'),/^text\/event-stream/);
    assert.equal(response.headers.get('cache-control'),'no-store, no-transform');
    assert.match(response.headers.get('server-timing'),/^admission;dur=\d+(\.\d+)?$/);
    const chunks=(await response.text()).trim().split('\n\n');
    assert.equal(chunks[0],': connected');
    const final=chunks.at(-1);
    assert.match(final,/^event: final\ndata: /);
    assert.ok(JSON.parse(final.split('\ndata: ')[1]).reply);
  }
  const art=await fetch(base+'/assets/food-hero.webp',{signal:AbortSignal.timeout(10_000)});
  assert.equal(art.status,200);
  assert.match(art.headers.get('cache-control'),/s-maxage=86400/);
  await art.body.cancel();
  const script=await fetch(base+'/app.js',{signal:AbortSignal.timeout(10_000)});
  assert.doesNotMatch(script.headers.get('cache-control')??'',/s-maxage=86400/);
  await script.body.cancel();
  console.log('Chat stream smoke passed: auth, connected comment, tool/final protocol, no-transform and static-only caching.');
} finally {
  server.closeAllConnections();
  await new Promise(resolve=>{server.close(resolve);});
}
