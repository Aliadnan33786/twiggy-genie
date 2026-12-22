import assert from 'node:assert/strict';
import {once} from 'node:events';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';

// Test only the local app with synthetic accounts and in-memory storage.
for (const key of ['DATABASE_URL','VERCEL','VERCEL_URL','PUBLIC_BASE_URL','LLM_API_KEY','LLM_MODEL']) delete process.env[key];
process.env.NODE_ENV='test';
process.env.TWIGGY_DB_PATH=':memory:';
const {default:app}=await import('../server.js');
const {authenticate,takeRateBucket}=await import('../src/store.js');
const {withinJsonLimits}=await import('../src/security.js');
const {execute}=await import('../src/commerce.js');
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const base='http://127.0.0.1:'+server.address().port;
const profile={diet:'veg',allergens:['peanut'],city:'Bengaluru',budget:999.999,address:'Fixture apartment'};
const creds={email:'security-demo@example.test',password:'general test passphrase'};
const client=new Client({name:'local-perimeter-smoke',version:'1.0.0'});
const request=(path,{method='GET',cookie,body,raw,origin,contentType='application/json'}={})=>fetch(base+path,{
  method,
  headers:{
    ...(cookie?{Cookie:cookie}:{}),...(origin?{Origin:origin}:{}),
    ...(body!==undefined||raw!==undefined?{'Content-Type':contentType}:{}),
  },
  ...(body!==undefined||raw!==undefined?{body:raw??JSON.stringify(body)}:{}),signal:AbortSignal.timeout(10_000),
});
try {
  const index=await request('/');
  assert.equal(index.status,200);
  assert.match(index.headers.get('content-security-policy'),/script-src 'self'/);
  assert.match(index.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.match(index.headers.get('permissions-policy'),/microphone=\(self\)/);
  assert.equal(index.headers.get('x-content-type-options'),'nosniff');

  const wrongOrigin=await request('/api/auth/signup',{method:'POST',body:{...profile,...creds},origin:'https://example.invalid'});
  assert.equal(wrongOrigin.status,403);
  assert.equal(wrongOrigin.headers.get('cache-control'),'no-store');
  const malformed=await request('/api/auth/login',{method:'POST',raw:'{'});
  assert.equal(malformed.status,400);
  assert.equal(malformed.headers.get('cache-control'),'no-store');
  assert.deepEqual(await malformed.json(),{error:'Invalid JSON request.'});
  const wrongType=await request('/api/auth/login',{method:'POST',raw:'plain sample',contentType:'text/plain'});
  assert.equal(wrongType.status,415);
  const tooLarge=await request('/api/auth/login',{method:'POST',body:{value:'a'.repeat(49_152)}});
  assert.equal(tooLarge.status,413);
  assert.match(tooLarge.headers.get('content-security-policy'),/frame-ancestors/);
  assert.equal(withinJsonLimits(Array.from({length:2_048},()=>0)),false);
  assert.equal(withinJsonLimits(JSON.parse('['.repeat(15)+'0'+']'.repeat(15))),false);

  const signup=await request('/api/auth/signup',{method:'POST',body:{...profile,...creds},origin:base});
  assert.equal(signup.status,201);
  assert.equal((await signup.json()).profile.budget,profile.budget);
  const firstSetCookie=signup.headers.get('set-cookie');
  assert.match(firstSetCookie,/HttpOnly/);
  assert.match(firstSetCookie,/SameSite=Strict/i);
  assert.match(firstSetCookie,/Max-Age=604800/);
  assert.doesNotMatch(firstSetCookie,/Domain=/i);
  const oldCookie=firstSetCookie.split(';')[0];
  assert.equal((await request('/api/session',{cookie:oldCookie})).status,200);
  assert.equal((await request('/api/session',{cookie:oldCookie+'; '+oldCookie})).status,401);
  const badLogin=await request('/api/auth/login',{method:'POST',body:{...creds,password:'incorrect example password'}});
  assert.equal(badLogin.status,401);
  assert.deepEqual(await badLogin.json(),{error:'Invalid email or password.'});
  const login=await request('/api/auth/login',{method:'POST',cookie:oldCookie,body:creds,origin:base});
  assert.equal(login.status,200);
  const cookie=login.headers.get('set-cookie').split(';')[0];
  assert.notEqual(cookie,oldCookie);
  assert.equal((await request('/api/session',{cookie:oldCookie})).status,401);
  const {id}=await authenticate(cookie.split('=')[1]);

  const onlyCookie=await request('/mcp',{method:'POST',cookie,body:{jsonrpc:'2.0',id:1,method:'ping'}});
  assert.equal(onlyCookie.status,401);
  assert.equal(onlyCookie.headers.get('www-authenticate'),'Bearer');
  const newToken=await request('/api/eval/token',{method:'POST',body:profile});
  assert.equal(newToken.status,201);
  const {token}=await newToken.json();
  await client.connect(new StreamableHTTPClientTransport(new URL('/mcp',base),{
    requestInit:{headers:{Authorization:'Bearer '+token}},
  }));
  assert.ok((await client.listTools()).tools.some(tool=>tool.name==='preview_order'));
  assert.ok((await client.callTool({name:'view_cart',arguments:{}})).structuredContent.ok);

  const {dishes}=await execute(id,'search_restaurants',{limit:1});
  await execute(id,'add_to_cart',{dish_id:dishes[0].id});
  const {confirmation_id}=await execute(id,'preview_order');
  const {order}=await execute(id,'place_order',{confirmation_id});
  const detail=`/api/orders/${order.id}`;
  assert.equal((await request(detail,{cookie})).status,200);
  for(const path of [detail,'/api/orders/not-an-order']){
    const other=await fetch(base+path,{headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(10_000)});
    assert.equal(other.status,404);
    assert.deepEqual(await other.json(),{error:'Order not found for this user.'});
  }
  const counts=await Promise.all(Array.from({length:3},()=>takeRateBucket('test-rate-bucket',Date.now()+60_000,2)));
  assert.equal(counts.filter(Boolean).length,2);

  assert.equal((await request('/api/auth/logout',{method:'POST',cookie,origin:base})).status,200);
  assert.equal((await request('/api/session',{cookie})).status,401);
  console.log('Perimeter smoke passed: headers, origin, JSON bounds, session rotation, generic auth, MCP bearer, owner scoping, atomic quota and revocation.');
} finally {
  await client.close();
  server.closeAllConnections();
  await new Promise(resolve=>{server.close(resolve);});
}
