// Optional browser dependency: npm install --no-save playwright-core.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
import {spawn} from 'node:child_process'; import {mkdtempSync, rmSync} from 'node:fs'; import assert from 'node:assert/strict';
const root=mkdtempSync('/tmp/twiggy-ui-'); const p=Number(process.env.SMOKE_PORT || 6289), url='http://127.0.0.1:'+p;
const server=spawn(process.execPath,['server.js'],{stdio:'ignore',env:{...process.env,DATABASE_URL:'',VERCEL:'',VERCEL_URL:'',LLM_API_KEY:'',GROQ_API_KEY:'',OPENAI_API_KEY:'',LLM_MODEL:'',NODE_ENV:'development',PUBLIC_BASE_URL:url,TWIGGY_DB_PATH:root+'/db.sqlite',PORT:String(p)}});
let browser;
try {
 for(let i=0;i<60;i++){try{if((await fetch(url+'/api/catalog/cities')).ok)break}catch{};await new Promise(r=>setTimeout(r,100))}
 browser=await chromium.launch({headless:true,args:['--no-sandbox', '--disable-dev-shm-usage'], ...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{})});
 const page = await browser.newPage({ viewport:{width:1366,height:900}});
 page.setDefaultTimeout(9000);
 await page.emulateMedia({reducedMotion:'reduce'}); const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 const geo=()=>page.evaluate(()=>({viewport:innerWidth,body:document.documentElement.scrollWidth,columns:getComputedStyle(document.querySelector('.workspace')).gridTemplateColumns,hero:getComputedStyle(document.querySelector('.hero-image'),'::after').backgroundImage}));
 await page.goto(url);
 await page.locator('#cities option').first().waitFor({state:'attached'});
 await page.waitForFunction(()=>[...document.querySelectorAll('.discovery-card img')].every(x=>x.complete&&x.naturalWidth>0)); const desktop=await geo(); assert.equal(desktop.body,1366);assert.equal(desktop.columns.split(' ').length,2);
 if (process.env.SMOKE_SCREENSHOTS) await page.screenshot({path:process.env.SMOKE_SCREENSHOTS+'/twiggy-desktop-preview.png',fullPage:true});
 await page.setViewportSize({width:390,height:844});const mobile=await geo();assert.equal(mobile.body,390);assert.equal(mobile.columns.split(' ').length,1);
 if (process.env.SMOKE_SCREENSHOTS) await page.screenshot({path:process.env.SMOKE_SCREENSHOTS+'/twiggy-mobile-preview.png',fullPage:true});
 await page.locator('.discovery-card').first().click();assert.match(await page.inputValue('#message'),/North Indian/);
 await page.locator('#account').click();await page.locator('#auth-mode').click();await page.locator('[name=email]').fill('twiggy-ui-'+Date.now()+'@example.test');await page.locator('[name=password]').fill('demo12345678');await page.locator('[name=city]').fill('Bengaluru');await page.locator('[name=address]').fill('Fictional demo address');await page.locator('[name=budget]').fill('900');await page.locator('#auth-submit').click();await page.getByRole('button',{name:'Sign out'}).waitFor();
 await page.locator('#message').fill('Show me South Indian vegetarian dishes under ₹900 including fees');await page.locator('#send').click();
 const recommendation=page.locator('.rec-card').first(); await recommendation.waitFor();assert.match(await recommendation.innerText(),/incl\. fees/);
 await recommendation.click();await page.locator('.review-link').last().waitFor();assert.equal(await recommendation.isDisabled(),true);
 await page.locator('.review-link').last().click();await page.locator('#cart-sheet[open]').waitFor();
 const checkout=await page.locator('#cart-sheet').innerText();assert.match(checkout,/Items subtotal/i);assert.match(checkout,/Platform fee/i);assert.match(checkout,/Total to pay/i);assert.match(checkout,/No actual charge/i);
 await page.getByRole('button',{name:'Not now'}).click();
 await page.getByText('No order placed. Your cart is still here.').waitFor();
 assert.equal(await page.locator('#order-card').isVisible(),false);
 await page.locator('#message').fill('preview order');await page.locator('#send').click();await page.locator('.review-link').nth(1).waitFor();await page.locator('#open-cart').click();await page.locator('#cart-sheet[open] .confirmation-actions').waitFor();await page.getByRole('button',{name:'Place demo order'}).click();
 await page.locator('#order-card').waitFor();assert.match(await page.locator('#order-card').innerText(),/Placed/i);assert.deepEqual(errors,[]);
 console.log(JSON.stringify({desktop,mobile,categoryDraft:true,signUp:true,realRecommendation:true,reviewCheckout:true,declineAndReapprove:true,tracking:true,browserErrors:errors}));
} finally {await browser?.close();server.kill(); await new Promise(r=>setTimeout(r,200));try{rmSync(root,{recursive:true,force:true})}catch{}}
