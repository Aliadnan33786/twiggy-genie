import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';

for(const key of ['DATABASE_URL','LLM_API_KEY','GROQ_API_KEY','LLM_MODEL','VERCEL','VERCEL_URL'])delete process.env[key];
process.env.NODE_ENV='test';
process.env.TWIGGY_DB_PATH=':memory:';
const {default:app}=await import('../server.js');
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const origin='http://127.0.0.1:'+server.address().port;
process.env.PUBLIC_BASE_URL=origin;
const dir=await mkdtemp(join(tmpdir(),'twiggy-order-browser-'));
const browser=spawn(process.env.CHROMIUM_EXECUTABLE||'/usr/bin/chromium',[
  '--headless=new','--no-sandbox','--disable-dev-shm-usage','--remote-debugging-address=127.0.0.1',
  '--remote-debugging-port=0','--user-data-dir='+dir,'about:blank',
],{stdio:'ignore'});
const {promise:exited,resolve:exit}=Promise.withResolvers();
browser.once('exit',exit);
browser.once('error',exit);
async function wait(fn,timeout=14000){
  const before=Date.now();
  let error;
  while(Date.now()-before<timeout){
    try{const result=await fn();if(result)return result;}catch(e){error=e;}
    await delay(90);
  }
  throw new Error('Browser assertion timed out'+(error?': '+error.message:''));
}
let socket;
try{
  const endpoint=await wait(async()=>{
    const [port]=(await readFile(join(dir,'DevToolsActivePort'),'utf8')).split('\n');
    const targets=await (await fetch('http://127.0.0.1:'+port+'/json/list')).json();
    return targets.find(t=>t.type==='page')?.webSocketDebuggerUrl;
  });
  socket=new WebSocket(endpoint);
  await once(socket,'open');
  let sequence=0;
  const pending=new Map(),errors=[];
  socket.addEventListener('message',event=>{
    const x=JSON.parse(event.data);
    if(x.id){
      const p=pending.get(x.id);pending.delete(x.id);
      if(x.error)p?.reject(new Error(x.error.message));else p?.resolve(x.result);
    }else if(x.method==='Runtime.exceptionThrown')errors.push(x.params.exceptionDetails.text);
  });
  const call=(method,params={})=>new Promise((resolve,reject)=>{
    const id=++sequence;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params}));
  });
  const js=async expression=>{
    const response=await call('Runtime.evaluate',{expression,awaitPromise:true,returnByValue:true});
    if(response.exceptionDetails)throw new Error(response.exceptionDetails.exception?.description??response.exceptionDetails.text);
    return response.result.value;
  };
  const until=(x,t)=>wait(()=>js(x),t);
  await call('Runtime.enable');
  await call('Page.enable');
  await call('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.orderTrackingProbe={opens:0,active:0,max:0,closes:0,events:[],forceFallback:false,gets:0};
    const tracked=new WeakSet(), oldES=window.EventSource, oldFetch=window.fetch;
    window.fetch=(route,...args)=>{
      if(typeof route==='string'&&/^\\/api\\/orders\\/[0-9a-f-]{36}$/.test(route))orderTrackingProbe.gets++;
      return oldFetch(route,...args);
    };
    window.EventSource=class extends oldES {
      constructor(url,...args){
        const isOrder=String(url).includes('/events');
        if(isOrder&&orderTrackingProbe.forceFallback)throw new Error('Simulated unavailable EventSource in browser test');
        super(url,...args);
        if(isOrder){
          orderTrackingProbe.opens++;orderTrackingProbe.active++;
          orderTrackingProbe.max=Math.max(orderTrackingProbe.max,orderTrackingProbe.active);
          tracked.add(this);
          this.addEventListener('status',e=>orderTrackingProbe.events.push(JSON.parse(e.data).status));
        }
      }
      close(){
        if(tracked.delete(this)){orderTrackingProbe.active--;orderTrackingProbe.closes++;}
        return super.close();
      }
    };`});
  await call('Page.navigate',{url:origin});
  await until("!!document.getElementById('account')");
  await js(`(async()=>{
    const response=await fetch('/api/auth/signup',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({email:'tracking-smoke@example.test',password:'example-test-only-8243',
        city:'Mumbai',diet:'veg',allergens:[],budget:600,address:'Demo address'})});
    if(!response.ok)throw new Error(await response.text());
  })()`);
  await call('Page.navigate',{url:origin+'/?tracking-smoke#orders'});
  await until("document.getElementById('account').textContent==='Sign out'");
  const place=()=>js(`(async()=>{
    const post=async(path,data)=>{
      const r=await fetch('/api/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
      if(!r.ok)throw new Error(await r.text());
      return r.json();
    };
    await post('cart/items',{dish_id:'D0326',quantity:1});
    const quote=await post('cart/preview',{payment_method:'card'});
    const result=await post('orders/place',{confirmation_id:quote.confirmation_id});
    return result.order.id;
  })()`);
  const openLatest=async()=>{
    await js("document.querySelector('#history-refresh').click()");
    await until("document.querySelector('#history-list .history-card button')!==null && !document.querySelector('#history-refresh').disabled");
    await js("document.querySelector('#history-list .history-card button').click()");
  };
  const id=await place();
  await openLatest();
  await until("orderTrackingProbe.events.includes('PLACED')");
  await js("for(let i=0;i<3;i++)document.querySelector('#history-list .history-card button').click()");
  await until("orderTrackingProbe.events.includes('ACCEPTED')");
  await until("document.getElementById('order-state').textContent==='Accepted'");
  assert.equal(await js("orderTrackingProbe.opens"),1);
  assert.equal(await js("orderTrackingProbe.max"),1);
  assert(await js("document.getElementById('messages').textContent.includes('Demo order update: Accepted')"));

  await place();
  await js("orderTrackingProbe.forceFallback=true");
  await openLatest();
  await until("document.getElementById('order-state').textContent==='Placed'");
  const reads=await js("orderTrackingProbe.gets");
  await until("document.getElementById('order-state').textContent==='Accepted'",12000);
  assert(await js("orderTrackingProbe.gets")>reads,'Fallback must read the actual GET order endpoint');
  assert.equal(await js("orderTrackingProbe.active"),0,'Previous order stream must close when selection changed');
  assert.equal(await js("orderTrackingProbe.max"),1);

  await place();
  await js("orderTrackingProbe.forceFallback=false");
  await openLatest();
  await until("orderTrackingProbe.opens===2 && orderTrackingProbe.active===1");
  await js("document.getElementById('account').click()");
  await until("document.getElementById('account').textContent==='Sign in' && orderTrackingProbe.active===0");
  assert.equal(await js("document.getElementById('order-card').hidden"),true);
  assert.equal(await js(`fetch('/api/orders/${id}/events',{headers:{Accept:'text/event-stream'}}).then(r=>r.status)`),401);
  assert.deepEqual(errors,[]);
  console.log('PASS: Chromium confirmed one EventSource, pushed status into Orders and chat, closed on selection/signout, used authenticated GET fallback, and denied reconnect after signout.');
} finally {
  socket?.close();
  browser.kill();
  await Promise.race([exited,delay(1500)]);
  server.closeAllConnections();
  await new Promise(resolve=>{server.close(resolve);});
  await rm(dir,{recursive:true,force:true}).catch(()=>{});
}
