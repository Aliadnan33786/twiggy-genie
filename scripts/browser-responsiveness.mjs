// Install Playwright locally or set PLAYWRIGHT_MODULE to its optional absolute module path.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
import {createServer} from 'node:http';import {readFileSync} from 'node:fs';import assert from 'node:assert/strict';
const cart={items:[{name:'Dosa',price:145}],subtotal:145,delivery_fee:20,platform_fee:5,total:170};
const profile={city:'Bengaluru',diet:'veg',budget:500,allergens:[]};
const posted=[];let orderReads=0,finalOpenClosed=false;
function json(res,value){res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(value))}
const server=createServer(async (req,res)=>{
 const asset={'/':['index.html','text/html'],'/app.js':['app.js','text/javascript'],'/style.css':['style.css','text/css']}[req.url];
 if(asset){res.writeHead(200,{'content-type':asset[1]});res.end(readFileSync(new URL('../public/'+asset[0],import.meta.url)));return;}
 if(req.url==='/api/session')return json(res,{profile,cart:{items:[]}});
 if(req.url==='/api/catalog/cities')return json(res,{cities:['Bengaluru']});
 if(req.url==='/api/orders?limit=5'){orderReads++;return json(res,{orders:[]});}
 if(req.url==='/api/chat'){
  let text='';for await(const piece of req) text+=piece;
  const {message}=JSON.parse(text); posted.push(message);
  res.writeHead(200,{'content-type':'text/event-stream'});res.flushHeaders();
  const ev=(name,data)=>res.write('event: '+name+'\ndata: '+JSON.stringify(data)+'\n\n');
  if(message==='sample with real tool'){
   res.on('close',()=>{finalOpenClosed=true;});
   setTimeout(()=>{if(!res.destroyed)ev('tool',{tool:'search_restaurants'});},350);
   setTimeout(()=>{if(!res.destroyed)ev('final',{reply:'Final preview from open stream.',trace:[{tool:'search_restaurants'}],cart,preview:{total:170}});},1950);
  } else if(message==='sample recovery') {
   setTimeout(()=>{if(!res.destroyed){ev('error',{message:'Synthetic upstream failure'});res.end();}},200);
  }
  return;
 }
 res.writeHead(404);res.end();
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const baseUrl='http://127.0.0.1:'+server.address().port;
let browser;
try{
 browser=await chromium.launch({...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const page=await browser.newPage({viewport:{width:390,height:844}});page.setDefaultTimeout(9000);
 const errors=[];page.on('pageerror',error=>errors.push(String(error)));await page.goto(baseUrl+'/#chat');
 await page.getByRole('button',{name:'Sign out'}).waitFor();
 const send=async text=>{await page.locator('#message').fill(text);await page.locator('#send').click();};
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
 await send('sample with real tool');
 await page.getByText('sample with real tool',{exact:true}).waitFor();
 await page.getByText('Finding meals that match…',{exact:true}).first().waitFor();
 await page.getByText('Final preview from open stream.',{exact:true}).waitFor({timeout:5000});
 assert.equal(await page.locator('#send').isEnabled(),true);
 for(let i=0;i<20&&!finalOpenClosed;i++)await new Promise(r=>setTimeout(r,50));
 assert.equal(finalOpenClosed,true);
 await page.getByRole('button',{name:'Review cart and total'}).click();
 await Promise.all([page.waitForResponse(response=>response.url()===baseUrl+'/api/chat'),page.getByRole('button',{name:'Place demo order'}).click()]);
 await page.getByRole('button',{name:'Stop waiting'}).click();
 await page.getByText(/This doesn’t cancel a demo order/).waitFor();
 assert.equal(await page.locator('#message').inputValue(),'');
 const reads=orderReads;
 await Promise.all([page.waitForResponse(response=>response.url()===baseUrl+'/api/orders?limit=5'),page.getByRole('button',{name:'Check recent orders'}).click()]);
 assert.ok(orderReads>reads);
 assert.deepEqual(posted,['sample with real tool','yes']);
 await page.setViewportSize({width:1366,height:900});
 await page.locator('.main-nav [data-nav=chat]').click();
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),1366);
 await send('sample recovery');await page.getByText(/Couldn’t finish this request/).waitFor();
 assert.equal(await page.locator('#message').inputValue(),'sample recovery');
 await page.getByRole('button',{name:'Edit message'}).click();
 assert.deepEqual(posted,['sample with real tool','yes','sample recovery']);
 await send('sample actual timeout');
 await page.getByText('Still waiting for Genie…',{exact:true}).first().waitFor({timeout:13000});
 await page.getByText(/Genie took too long to reply/).waitFor({timeout:21000});
 assert.equal(await page.locator('#send').isEnabled(),true);
 assert.equal(await page.locator('#message').inputValue(),'sample actual timeout');
 assert.deepEqual(posted,['sample with real tool','yes','sample recovery','sample actual timeout']);
 assert.deepEqual(errors,[]);
 console.log('Chromium PASS: mobile/desktop, actual stage, final without EOF, checkout wait cancellation without replay, upstream failure editable recovery, 24s bounded wait.');
}finally{await browser?.close();server.closeAllConnections();server.close();}
