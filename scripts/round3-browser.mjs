// Optional local-only Chromium smoke. No live provider, external database or real user.
import assert from 'node:assert/strict';
import { once } from 'node:events';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
for(const k of ['DATABASE_URL','VERCEL','VERCEL_URL','PUBLIC_BASE_URL','LLM_API_KEY','GROQ_API_KEY','GEMINI_API_KEY']) delete process.env[k];
process.env.NODE_ENV='test';
process.env.TWIGGY_DB_PATH=':memory:';
const {default:app}=await import('../server.js');
const server=app.listen(0,'127.0.0.1');
await once(server,'listening');
const url='http://127.0.0.1:'+server.address().port;
let browser;
try{
  browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_EXECUTABLE});
  const page=await browser.newPage({reducedMotion:'reduce',viewport:{width:1366,height:900}});
  page.setDefaultTimeout(8000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  // Hold the deferred script to cover a first click on a slow connection.
  let release;
  const hold=new Promise(resolve=>{release=resolve});
  await page.route('**/app.js',async route=>{await hold;await route.continue()},{times:1});
  await page.goto(url+'/#chat',{waitUntil:'commit'});
  await page.locator('#account').waitFor();
  assert(await page.locator('#account').isDisabled());
  release();
  await page.click('#account');
  await page.locator('dialog[open]').waitFor();
  await page.click('#close-auth');
  await page.locator('#cities option').first().waitFor({state:'attached'});
  await page.click('#account');
  await page.click('#demo-account');
  await page.click('#auth-submit');
  await page.waitForSelector('#auth-submit',{state:'hidden'});
  const checkSession=async()=>{
    await page.waitForFunction(()=>document.querySelector('#account').textContent==='Sign out');
    const stale=/signed out|session ended|sign back in/i.test(await page.locator('#messages').innerText());
    console.log('Signed-in chat contains obsolete session notice:',stale);
    assert.equal(stale,false);
  };
  await checkSession();
  await page.click('#account');
  await page.waitForFunction(()=>document.querySelector('#account').textContent==='Sign in');
  await page.click('#account');
  await page.click('#demo-account');
  await page.click('#auth-submit');
  await page.waitForSelector('#auth-submit',{state:'hidden'});
  await checkSession();
  await page.goto(url+'/#chat');
  await page.fill('#message','200 रुपये में कुछ तीखा चाहिए');
  await page.click('#send');
  await page.locator('#chat-cart .cart-line').first().waitFor();
  await page.locator('.trace-result').first().waitFor();
  assert.match(await page.locator('#chat-cart').innerText(),/₹/);
  for(const [width,height] of [[1366,900],[390,844],[500,800],[390,667]]){
    await page.setViewportSize({width,height});
    await page.waitForFunction(()=>document.querySelector('#cart').parentElement.id===(innerWidth>=900?'chat-cart':'cart-home'));
    const layout=await page.evaluate(()=>{
      const rect=s=>document.querySelector(s).getBoundingClientRect();
      return {overflow:document.documentElement.scrollWidth-innerWidth,
        gap:(innerWidth<=650?rect('.mobile-dock').top:innerHeight)-rect('#send').bottom,
        height:rect('#messages').height};
    });
    console.log(width,height,layout);
    if(process.env.SMOKE_SCREENSHOTS)await page.screenshot({path:process.env.SMOKE_SCREENSHOTS+'/chat-'+width+'-'+height+'.png'});
    assert.equal(layout.overflow,0);
    assert(layout.gap>=8 && layout.height>=100);
    if(width<=650){
      await page.click('#open-cart');
      await page.locator('#cart-sheet .cart-line').first().waitFor();
      await page.click('#close-cart');
    }
  }
  await page.setViewportSize({width:1366,height:900});
  await page.click('#chat-cart .cart-step');
  await page.locator('#chat-cart .empty').waitFor();
  assert.deepEqual(errors,[]);
  console.log('PASS: responsive Genie, Hindi, trace and live cart controls');
}finally{
  await browser?.close();
  server.closeAllConnections();
  server.close();
}
