import assert from 'node:assert/strict';
import {once} from 'node:events';
import {sessionCookie} from '../src/security.js';

for(const key of ['DATABASE_URL','LLM_API_KEY','GROQ_API_KEY','LLM_MODEL','VERCEL','VERCEL_URL'])delete process.env[key];
process.env.NODE_ENV='test';
process.env.TWIGGY_DB_PATH=':memory:';
const {default:app}=await import('../server.js');
const {authenticate,transact}=await import('../src/store.js');
const fastMode=process.env.TWIGGY_TEST_FAST_ORDER_STREAM==='1';
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
const profile={city:'Mumbai',diet:'veg',allergens:[],budget:600,lat:19.13108,lng:72.85999};
async function json(path,{token,body,status=200}={}){
  const res=await fetch(origin+path,{method:body===undefined?'GET':'POST',
    headers:{...(body===undefined?{}:{'content-type':'application/json'}),...(token?{Authorization:'Bearer '+token}:{})},
    body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  const value=await res.json();
  assert.equal(res.status,status,JSON.stringify(value));
  return value;
}
const guest=async()=>(await json('/api/eval/token',{body:profile,status:201})).token;
async function order(token) {
  await json('/api/cart/items',{token,body:{dish_id:'D0326',quantity:1}});
  const preview=await json('/api/cart/preview',{token,body:{payment_method:'upi'}});
  return (await json('/api/orders/place',{token,body:{confirmation_id:preview.confirmation_id}})).order;
}
const stream=(id,token,cookie=false)=>fetch(origin+'/api/orders/'+id+'/events',{
  headers:{Accept:'text/event-stream',...(token?cookie?{Cookie:sessionCookie+'='+token}:{Authorization:'Bearer '+token}:{})},
  signal:AbortSignal.timeout(55000),
});
async function events(res,onEvent) {
  assert.equal(res.status,200);
  assert.match(res.headers.get('content-type')??'',/text\/event-stream/);
  assert.match(res.headers.get('cache-control')??'',/no-store/);
  const decoder=new TextDecoder();
  let buffer='';
  const list=[];
  for await(const chunk of res.body){
    buffer+=decoder.decode(chunk,{stream:true});
    const parts=buffer.split(/\r?\n\r?\n/);
    buffer=parts.pop()??'';
    for(const block of parts){
      const kind=block.match(/^event:\s*(\S+)/m)?.[1];
      const data=block.match(/^data:\s*(.+)$/m)?.[1];
      if(!kind||!data)continue;
      const frame={kind,...JSON.parse(data)};
      list.push(frame);
      await onEvent?.(frame);
    }
  }
  return list;
}
try {
  const [owner,other,canceller,revoked]=await Promise.all([guest(),guest(),guest(),guest()]);
  const [tracked,toCancel,toRevoke]=await Promise.all([order(owner),order(canceller),order(revoked)]);
  const start=Date.now();
  const ownerId=fastMode?(await authenticate(owner)).id:null;
  const full=stream(tracked.id,owner,true).then(r=>events(r,async frame=>{
    // For npm test, advance only this synthetic order's age after observing
    // each SSE frame. The same live HTTP stream and real simulator determine
    // statuses; standalone invocation still measures the full 42-second run.
    if(!fastMode||frame.kind!=='status')return;
    const nextAge={PLACED:6,ACCEPTED:23,PREPARING:31,OUT_FOR_DELIVERY:43}[frame.status];
    if(nextAge===undefined)return;
    await transact(ownerId,state=>{
      const record=state.orders.find(o=>o.id===tracked.id);
      assert(record);
      record.created_at=new Date(Date.now()-nextAge*1000).toISOString();
    });
  }));
  const cancelled=stream(toCancel.id,canceller).then(r=>events(r,async e=>{
    if(e.kind==='status'&&e.status==='PLACED'){
      await json('/api/orders/'+toCancel.id+'/cancel',{token:canceller,body:{}});
    }
  }));
  const signedOut=stream(toRevoke.id,revoked).then(r=>events(r,async e=>{
    if(e.kind==='status'&&e.status==='PLACED')await json('/api/auth/logout',{token:revoked,body:{}});
  }));
  const [foreign,anonymous,invalid]=await Promise.all([
    stream(tracked.id,other),stream(tracked.id),stream('not-an-order-id',owner),
  ]);
  assert.equal(foreign.status,404);
  assert.equal(anonymous.status,401);
  assert.equal(invalid.status,400);
  for(const r of [foreign,anonymous,invalid]){
    assert.doesNotMatch(r.headers.get('content-type')??'',/text\/event-stream/);
    assert(!JSON.stringify(await r.json()).includes(tracked.id));
  }
  const [lifecycle,cancelEvents,endEvents]=await Promise.all([full,cancelled,signedOut]);
  assert.deepEqual(lifecycle.filter(e=>e.kind==='status').map(e=>e.status),
    ['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED']);
  assert(lifecycle.filter(e=>e.kind==='status').every(e=>e.order_id===tracked.id &&
    Object.keys(e).sort().join(',')==='kind,order_id,status'));
  assert.equal(lifecycle.at(-1)?.reason,'terminal');
  if(!fastMode)assert(Date.now()-start>=40000 && Date.now()-start<53000);
  assert.deepEqual(cancelEvents.filter(e=>e.kind==='status').map(e=>e.status),['PLACED','CANCELLED']);
  assert.equal(cancelEvents.at(-1)?.reason,'terminal');
  assert.deepEqual(endEvents.filter(e=>e.kind==='status').map(e=>e.status),['PLACED']);
  assert.equal(endEvents.at(-1)?.reason,'session-ended');
  console.log('PASS: authenticated SSE delivered all simulator transitions, closed at terminal, isolated foreign orders, and stopped after cancellation and token revocation.'+(fastMode?' Synthetic fixture age advanced; standalone run measures wall-clock timing.':''));
} finally {
  server.closeAllConnections();
  await new Promise(resolve=>{server.close(resolve);});
}
