import assert from 'node:assert/strict';
import {once} from 'node:events';

// Never run the test against a configured deployment database.
delete process.env.DATABASE_URL;
delete process.env.VERCEL;
process.env.NODE_ENV='test';
process.env.TWIGGY_DB_PATH=':memory:';
const {default:app}=await import('../server.js');
const {authenticate,transact}=await import('../src/store.js');
const {execute}=await import('../src/commerce.js');

const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const request=(path,{method='GET',cookie,body}={})=>fetch(base+path,{
  method, headers:{...(cookie?{Cookie:cookie}:{}),...(body?{'Content-Type':'application/json'}:{})},
  ...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(5_000),
});
async function signup(email) {
  const response=await request('/api/auth/signup',{method:'POST',body:{
    email,password:'support-test-passphrase',diet:'veg',allergens:[],city:'Bengaluru',budget:1000,address:'Demo customer address',
  }});
  assert.equal(response.status,201);
  const cookie=response.headers.get('set-cookie').split(';')[0];
  const {id}=await authenticate(cookie.split('=')[1]);
  return {cookie,id};
}
async function place(userId) {
  const {dishes}=await execute(userId,'search_restaurants',{limit:1});
  await execute(userId,'add_to_cart',{dish_id:dishes[0].id});
  const {confirmation_id}=await execute(userId,'preview_order');
  return (await execute(userId,'place_order',{confirmation_id})).order;
}
try {
  const owner=await signup('owner@example.test');
  const other=await signup('other@example.test');
  const order=await place(owner.id);
  const path=`/api/orders/${order.id}/support`;
  const report={issue_type:'missing',note:'The side dish was missing.'};
  const read=(cookie)=>request(path,{cookie});
  const post=(cookie,body=report)=>request(path,{method:'POST',cookie,body});
  assert.equal((await read()).status,401);
  assert.equal((await read(other.cookie)).status,404);
  assert.equal((await post(other.cookie)).status,404);
  assert.deepEqual(await (await read(owner.cookie)).json(),{case:null,eligible:false});
  assert.equal((await post(owner.cookie)).status,409);
  await transact(owner.id,state=>{state.orders[0].created_at=new Date(Date.now()-160_000).toISOString();});
  assert.deepEqual(await (await read(owner.cookie)).json(),{case:null,eligible:true});
  assert.equal((await post(owner.cookie,{issue_type:'refund',note:''})).status,400);
  assert.equal((await post(owner.cookie,{issue_type:'wrong',note:'x'.repeat(301)})).status,400);

  const submissions=await Promise.all([post(owner.cookie),post(owner.cookie,{...report,note:' '+report.note+' '})]);
  assert.deepEqual(submissions.map(r=>r.status).sort(),[200,201]);
  const [first,second]=await Promise.all(submissions.map(r=>r.json()));
  assert.equal(first.case.id,second.case.id);
  assert.match(first.case.id,/^TG-[A-F0-9]{16}$/);
  assert.equal(first.case.status,'RECEIVED');
  assert.equal(first.case.simulated,true);
  assert.equal(first.case.order_id,order.id);
  assert.equal(first.case.note,report.note);
  assert.equal(first.eligible,false);
  assert.equal((await post(owner.cookie,{issue_type:'wrong',note:'Another issue'})).status,409);
  assert.equal((await read(other.cookie)).status,404);
  assert.equal(JSON.stringify(await (await request(`/api/orders/${order.id}`,{cookie:owner.cookie})).json()).includes(report.note),false);
  for (const [ms,status] of [[9_000,'UNDER_REVIEW'],[23_000,'REVIEW_COMPLETE']]) {
    await transact(owner.id,state=>{state.supportCases[order.id].created_at=new Date(Date.now()-ms).toISOString();});
    const views=await (await read(owner.cookie)).json();
    assert.equal(views.case.id,first.case.id);
    assert.equal(views.case.status,status);
    if(status==='REVIEW_COMPLETE')assert.match(views.case.resolution,/No refund was issued/);
  }
  const cancelled=await place(owner.id);
  await execute(owner.id,'cancel_order',{order_id:cancelled.id});
  const cancelledPath=`/api/orders/${cancelled.id}/support`;
  assert.deepEqual(await (await request(cancelledPath,{cookie:owner.cookie})).json(),{case:null,eligible:false});
  assert.equal((await request(cancelledPath,{method:'POST',body:report,cookie:owner.cookie})).status,409);
  console.log('Support smoke passed: cookie auth, ownership, delivered-only eligibility, validation, simultaneous retry, conflict, tracked review and no payment.');
} finally {
  server.closeAllConnections();
  await new Promise(resolve=>{server.close(resolve)});
}
