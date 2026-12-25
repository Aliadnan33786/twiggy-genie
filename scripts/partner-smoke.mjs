import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

// Run only against this synthetic local database, never a hosted database.
delete process.env.DATABASE_URL;
delete process.env.VERCEL;
process.env.NODE_ENV='test';
const folder=await mkdtemp(join(tmpdir(),'twiggy-partner-smoke-'));
const path=join(folder,'fixture.sqlite');
process.env.TWIGGY_DB_PATH=path;
const {default:app}=await import('../server.js');
const {takeRateBucket,closeTestDatabase}=await import('../src/store.js');
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const scope='/api/partner';
const profile={diet:'veg',allergens:[],city:'Bengaluru',budget:1000,address:'Test delivery address'};
const a={restaurant_name:'North Yard Test Kitchen',city:'Bengaluru',email:'north-yard@example.test',password:'a sample passphrase'};
const b={restaurant_name:'South Yard Test Kitchen',city:'Mumbai',email:'south-yard@example.test',password:'a different passphrase'};
async function request(url,{method='GET',body,cookie,bearer}={}){
  const r=await fetch(base+url,{method,signal:AbortSignal.timeout(10_000),headers:{
    ...(body!==undefined?{'Content-Type':'application/json'}:{}),...(cookie?{Cookie:cookie}:{}),
    ...(bearer?{Authorization:'Bearer '+bearer}:{}),
  },...(body!==undefined?{body:JSON.stringify(body)}:{})});
  const setCookie=r.headers.get('set-cookie');
  return {status:r.status,data:await r.json(),setCookie,cookie:setCookie?.split(';')[0],cache:r.headers.get('cache-control')};
}
const get=(url,cookie)=>request(scope+url,{cookie});
const post=(url,body,cookie)=>request(scope+url,{method:'POST',body,cookie});
const patch=(id,body,cookie)=>request(scope+'/menu/'+id,{method:'PATCH',body,cookie});
const action=(id,action,cookie)=>post('/orders/'+id+'/status',{action},cookie);
const receipt=(id,cookie)=>get('/orders/'+id+'/receipt',cookie);
const dashboard=cookie=>get('/dashboard',cookie);

try {
  assert.equal((await dashboard()).status,401);
  const customer=await request('/api/auth/signup',{method:'POST',body:{...profile,email:a.email,password:a.password}});
  assert.equal(customer.status,201);
  assert.equal((await dashboard(customer.cookie)).status,401);
  assert.equal((await post('/auth/login',{email:a.email,password:a.password})).status,401);
  const unaffiliated=await request('/api/catalog/restaurants?city=Bengaluru');
  const left=await post('/auth/signup',a);
  const right=await post('/auth/signup',b);
  assert.equal(left.status,201,JSON.stringify(left.data));
  assert.equal(right.status,201,JSON.stringify(right.data));
  assert.notEqual(left.data.partner.id,right.data.partner.id);
  assert.equal(left.data.partner.simulated,true);
  assert.match(left.setCookie,/^twiggy_partner=/);
  assert.match(left.setCookie,/Path=\/api\/partner/);
  assert.match(left.setCookie,/HttpOnly/);
  assert.match(left.setCookie,/SameSite=Strict/i);
  assert.match(left.cache,/no-store/);
  assert.equal((await request('/api/session',{cookie:left.cookie})).status,401);
  assert.equal((await request('/api/session',{bearer:left.cookie.split('=')[1]})).status,401);
  assert.equal((await request(scope+'/session',{bearer:customer.cookie.split('=')[1]})).status,401);

  const initial=(await dashboard(left.cookie)).data;
  const isolated=(await dashboard(right.cookie)).data;
  assert.equal(initial.partner.restaurant_name,a.restaurant_name);
  assert.equal(initial.menu.length,12);
  assert.equal(initial.summary.available_items,12);
  assert.equal(initial.summary.new_orders,1);
  assert.equal(initial.summary.active_orders,1);
  assert.equal(initial.summary.completed_orders,1);
  assert.ok(initial.summary.completed_revenue>0);
  assert.ok(isolated.menu.every(item=>!initial.menu.some(existing=>existing.id===item.id)));
  const item=initial.menu[0];
  const queued=initial.orders.find(order=>order.status==='NEW');
  assert.equal((await patch(item.id,{available:false},right.cookie)).status,404);
  assert.equal((await action(queued.id,'accept',right.cookie)).status,404);
  assert.equal((await receipt(queued.id,right.cookie)).status,404);
  assert.equal((await action(queued.id,'ready',left.cookie)).status,409);
  assert.equal((await patch(item.id,{price:-1},left.cookie)).status,400);
  assert.equal((await patch(item.id,{price:275.555},left.cookie)).status,400);
  assert.equal((await patch(item.id,{},left.cookie)).status,400);
  const hidden=await patch(item.id,{price:275.50,available:false},left.cookie);
  assert.equal(hidden.data.item.price,275.50);
  assert.equal(hidden.data.item.available,false);
  assert.deepEqual((await dashboard(right.cookie)).data.menu,isolated.menu);
  assert.deepEqual((await request('/api/catalog/restaurants?city=Bengaluru')).data,unaffiliated.data);

  const incoming=await post('/orders/demo',{},left.cookie);
  assert.equal(incoming.status,201);
  assert.ok(incoming.data.order.items.every(row=>row.id!==item.id));
  const orderId=incoming.data.order.id;
  for(const [move,status] of [['accept','ACCEPTED'],['prepare','PREPARING'],['ready','READY'],['complete','COMPLETED']]){
    const changed=await action(orderId,move,left.cookie);
    assert.equal(changed.status,200,JSON.stringify(changed.data));
    assert.equal(changed.data.order.status,status);
    const paired=await receipt(orderId,left.cookie);
    assert.equal(paired.status,200);
    assert.equal(paired.data.receipt.status,status);
    assert.equal(paired.data.receipt.restaurant_name,a.restaurant_name);
    assert.ok(paired.data.receipt.simulated&&!Object.hasOwn(paired.data.receipt,'email')&&!Object.hasOwn(paired.data.receipt,'address'));
  }
  assert.equal((await action(orderId,'complete',left.cookie)).data.order.history.length,5);
  const races=await Promise.all([action(queued.id,'accept',left.cookie),action(queued.id,'reject',left.cookie)]);
  assert.deepEqual(races.map(r=>r.status).sort(),[200,409]);
  const updated=(await dashboard(left.cookie)).data;
  assert.equal(updated.summary.completed_orders,2);
  assert.equal(Math.round(updated.summary.completed_revenue*100),
    Math.round((initial.summary.completed_revenue+incoming.data.order.total)*100));
  assert.equal(updated.summary.available_items,11);

  assert.equal((await post('/auth/logout',{},left.cookie)).status,200);
  assert.equal((await dashboard(left.cookie)).status,401);
  assert.equal((await request('/api/session',{cookie:customer.cookie})).status,200);
  const relogged=await post('/auth/login',{email:a.email,password:a.password});
  assert.equal(relogged.status,200);
  assert.notEqual(relogged.cookie,left.cookie);
  assert.deepEqual((await dashboard(relogged.cookie)).data,updated);

  const demo=await post('/auth/demo',{city:'Pune'});
  assert.equal(demo.status,201);
  assert.equal(demo.data.partner.city,'Pune');
  assert.equal(demo.data.partner.ephemeral,true);
  assert.equal((await dashboard(demo.cookie)).status,200);
  const db=new DatabaseSync(path);
  try {
    db.prepare('UPDATE twiggy_partner_sessions SET expires_at=? WHERE partner_id=?')
      .run(Date.now()-120_000,demo.data.partner.id);
    assert.equal((await dashboard(demo.cookie)).status,401);
    const wallClock=Date.now;
    try {
      Date.now=()=>wallClock()+11*60_000;
      await takeRateBucket('partner-fixture-prune',Date.now()+60_000,5);
    } finally { Date.now=wallClock; }
    assert.equal(db.prepare('SELECT id FROM twiggy_partner_accounts WHERE id=?').get(demo.data.partner.id),undefined);
    assert.ok(db.prepare('SELECT id FROM twiggy_partner_accounts WHERE id=?').get(left.data.partner.id));
  } finally { db.close(); }
  console.log('Partner HTTP smoke passed: separate roles, scoped menu and receipts, immutable public data, state transitions and race/retry handling, persistent login, and demo expiry cleanup.');
} finally {
  server.closeAllConnections();
  await new Promise(resolve=>{server.close(resolve);});
  await closeTestDatabase();
  await rm(folder,{recursive:true,force:true});
}
