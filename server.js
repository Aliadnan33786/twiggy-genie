import express from 'express';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {z} from 'zod';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {authenticate,createUser,login,revokeToken,cities,withChat} from './src/store.js';
import {execute,CommerceError} from './src/commerce.js';
import {chat} from './src/genie.js';
import {outputSchema} from './src/mcp-schemas.js';

const app=express();
app.disable('x-powered-by');
app.use(express.json({limit:'48kb'}));
app.use((req,res,next)=>{res.set('X-Content-Type-Options','nosniff');res.set('Referrer-Policy','same-origin');next();});
const sessionCookie='twiggy_session';
const profile=z.object({diet:z.enum(['veg','jain','eggetarian','nonveg']),allergens:z.array(z.string().trim().min(1).max(50)).max(30),city:z.string().trim().min(1).max(40),budget:z.number().positive().max(100000),address:z.string().trim().max(300).optional(),lat:z.number().min(-90).max(90).optional(),lng:z.number().min(-180).max(180).optional()});
const credentials=z.object({email:z.string().trim().email().max(254),password:z.string().min(8).max(100)});
const jsonError=(res,status,message)=>res.status(status).json({error:message});
const cookies={httpOnly:true,secure:!!process.env.VERCEL,sameSite:'strict',path:'/',maxAge:7*86400000};
function getToken(req,bearerOnly=false){
  const a=req.get('authorization');
  if(a) return /^Bearer ([A-Za-z0-9_.-]+)$/i.exec(a)?.[1] || '';
  if(bearerOnly)return '';
  return new RegExp('(?:^|; *)'+sessionCookie+'=([A-Za-z0-9_.-]+)').exec(req.get('cookie')||'')?.[1]||'';
}
async function user(req,res,bearerOnly=false){
  const token=getToken(req,bearerOnly);
  const session=token&&await authenticate(token);
  if(!session){ if(bearerOnly)res.set('WWW-Authenticate','Bearer');jsonError(res,401,'Sign in or provide a valid bearer token.');return null; }
  return {...session,token};
}
const windows=new Map();
function limit(bucket,max){
  return (req,res,next)=>{
    const now=Date.now(); if(windows.size>5000)for(const [k,v] of windows)if(v.end<=now)windows.delete(k);
    if(windows.size>10000)windows.clear();
    const ip=process.env.VERCEL ? (req.get('x-real-ip')||req.socket.remoteAddress) : req.socket.remoteAddress;
    const hash=createHash('sha256').update(String(ip)).digest('hex');
    const key=bucket+hash;
    let v=windows.get(key);if(!v||v.end<=now){v={n:0,end:now+60000};windows.set(key,v);}
    if(++v.n>max){res.set('Retry-After',String(Math.ceil((v.end-now)/1000)));return jsonError(res,429,'Try again in a minute.');}
    next();
  };
}
app.use(['/api','/mcp'],(_,res,next)=>{res.set('Cache-Control','no-store');next();});
app.post('/api/eval/token',limit('eval',120),async(req,res)=>{
  const p=profile.parse(req.body);
  const {token}=await createUser(p);
  res.status(201).json({token});
});
app.get('/api/catalog/cities',(_,res)=>res.json({cities}));
app.get('/api/health',(_,res)=>res.json({ok:true,service:'Twiggy Genie',orders:'simulated'}));
app.post('/api/auth/signup',limit('signup',12),async(req,res)=>{
  const p=profile.extend({address:z.string().trim().min(4).max(300)}).parse(req.body);
  const c=credentials.parse(req.body);
  const x=await createUser(p,c);
  if(x.token)res.cookie(sessionCookie,x.token,cookies);
  res.status(201).json({profile:x.profile});
});
app.post('/api/auth/login',limit('login',20),async(req,res)=>{
  const {email,password}=credentials.parse(req.body);
  const x=await login(email,password);if(!x)return jsonError(res,401,'Email or password is incorrect.');
  res.cookie(sessionCookie,x.token,cookies).json({profile:x.profile});
});
app.post('/api/auth/logout',async(req,res)=>{
  const token=getToken(req);if(token)await revokeToken(token);
  res.clearCookie(sessionCookie,{path:'/',sameSite:'strict',secure:cookies.secure,httpOnly:true}).json({ok:true});
});
app.get('/api/session',async(req,res)=>{const x=await user(req,res);if(!x)return;const cart=await execute(x.id,'view_cart');res.json({profile:x.profile,cart});});

const num=z.number(), str=z.string(), bool=z.boolean(), list=z.array(str);
const shape=(spec)=>Object.fromEntries(Object.entries(spec).map(([k,v])=>[k,v.optional()]));
const find={query:str,cuisine:str,city:str,diet:str,veg:bool,jain_friendly:bool,allergens:list,exclude_allergens:list,max_price:num,maxPrice:num,budget:num,min_rating:num,max_eta:num,max_eta_minutes:num,maxEta:num,spice_min:num,spice_max:num,min_spice:num,max_spice:num,restaurant_id:str,restaurantId:str,restaurant_name:str,quantity:num,append_to_cart:bool,replace_dish_id:str,limit:num};
const patch={dish_id:str,dishId:str,item_id:str,quantity:num,diet:str,allergens:list,exclude_allergens:list,max_total:num,budget:num,max_price:num,max_eta:num,replace_dish_id:str,replaceDishId:str,remove_dish_id:str,replace_with:str};
const toolSpecs={
search_restaurants:['Search open restaurants and matching dishes. Use structured price, diet, allergen, rating, spice and ETA filters.',find],
get_menu:['See eligible dishes for a restaurant by restaurant_id.',find],
add_to_cart:['Add dish_id and quantity. Server checks diet, allergies, and total.',patch],
update_cart:['Set quantity (0 removes) or replace a dish in the cart.',patch],
view_cart:['Inspect the current cart and payable total.',{}],
preview_order:['Get an expiring checkout confirmation for the current cart. Does not place the order.',{max_total:num,budget:num,max_eta:num,diet:str,exclude_allergens:list}],
place_order:['Place only after user approval using confirmation_id; another approval is required above ₹2,000.',{confirmation_id:str,confirmationId:str}],
track_order:['Read the simulated order status using order_id.',{order_id:str,orderId:str}],
cancel_order:['Cancel an eligible order using order_id.',{order_id:str,orderId:str}],
};
// Both external HTTP clients and Genie use the same authenticated MCP tool server.
function createMcpServerForUser(userId){
  const server=new McpServer({name:'twiggy',version:'1.0.0'});
  for(const [name,[description,spec]] of Object.entries(toolSpecs)){
    server.registerTool(name,{description,inputSchema:shape(spec),outputSchema:outputSchema(name)},async(args)=>{
      try{
        const data=await execute(userId,name,args);
        return {content:[{type:'text',text:JSON.stringify(data)}],structuredContent:{ok:true,data}};
      }catch(e){
        const error=publicError(e);return {content:[{type:'text',text:error}],structuredContent:{ok:false,error},isError:true};
      }
    });
  }
  return server;
}
app.post('/mcp',async(req,res)=>{
  const x=await user(req,res,true);if(!x)return;
  const origin=req.get('origin');
  if(origin){const allowed=new Set([process.env.PUBLIC_BASE_URL,process.env.VERCEL_URL&&'https://'+process.env.VERCEL_URL,'http://localhost:6274','http://127.0.0.1:6274'].filter(Boolean));if(!allowed.has(origin))return jsonError(res,403,'Origin not allowed.');}
  const server=createMcpServerForUser(x.id);
  const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
  res.on('close',()=>{void server.close().catch(()=>{});});
  await server.connect(transport);
  await transport.handleRequest(req,res,req.body);
});
app.all('/mcp',async(req,res)=>{if(!await user(req,res,true))return;res.set('Allow','POST').status(405).end();});
app.get('/api/cart',async(req,res)=>{const x=await user(req,res);if(x)res.json({cart:await execute(x.id,'view_cart')});});
app.get('/api/restaurants',async(req,res)=>{const x=await user(req,res);if(!x)return;
 const args={};for(const [k,v] of Object.entries(req.query))if(typeof v==='string'&&k in find){args[k]=find[k]===num?Number(v):find[k]===bool?v==='true':find[k]===list?v.split(','):v;}
 res.json(await execute(x.id,'search_restaurants',args));
});
app.get('/api/restaurants/:id/menu',async(req,res)=>{const x=await user(req,res);if(x)res.json(await execute(x.id,'get_menu',{restaurant_id:req.params.id}));});
app.get('/api/orders/:id',async(req,res)=>{const x=await user(req,res);if(x){const y=await execute(x.id,'track_order',{order_id:req.params.id});res.json(y?.order?y:{order:y});}});
app.post('/api/chat',async(req,res)=>{
  const x=await user(req,res);if(!x)return;
  const {message}=z.object({message:z.string().trim().min(1).max(1500)}).parse(req.body);
  const baseUrl=process.env.PUBLIC_BASE_URL||(process.env.VERCEL_URL?'https://'+process.env.VERCEL_URL:'http://127.0.0.1:'+(process.env.PORT||3000));
  const streaming=String(req.get('accept')).includes('text/event-stream');
  function event(name,value){if(!res.writableEnded)res.write('event: '+name+'\ndata: '+JSON.stringify(value)+'\n\n');}
  if(streaming){res.set({'Content-Type':'text/event-stream; charset=utf-8','X-Accel-Buffering':'no'});res.flushHeaders();}
  try {
    const result=await withChat(x.id,async state=>{
      const [clientTransport,serverTransport]=InMemoryTransport.createLinkedPair();
      const server=createMcpServerForUser(x.id);
      await server.connect(serverTransport);
      try {
        return await chat({token:x.token,profile:x.profile,message,baseUrl,state,mcpTransport:clientTransport,onTrace:streaming?(trace)=>event('tool',trace):undefined});
      } finally { await server.close().catch(()=>{}); }
    });
    if(streaming){event('final',result);res.end();}else res.json(result);
  }catch(e){if(streaming){event('error',{error:publicError(e)});res.end();}else throw e;}
});
app.get('/',(_req,res)=>res.sendFile(fileURLToPath(new URL('./public/index.html',import.meta.url))));
app.use(express.static(fileURLToPath(new URL('./public',import.meta.url)),{index:'index.html'}));
app.use((req,res)=>jsonError(res,404,'Not found.'));
function publicError(e){
  if(e instanceof CommerceError)return e.message;
  if(e instanceof z.ZodError)return 'Invalid request: '+e.issues.map(i=>i.path.join('.')||'input').join(', ');
  if(typeof e?.message==='string'&&!e.code&&/^[^\n\r]{2,180}$/.test(e.message)&&!/fetch|password authentication|connect|postgres|sqlite|http|database|timeout|token.*secret/i.test(e.message))return e.message;
  console.error('Request failed',e?.code||e?.name||'Error');
  return 'Request could not be completed.';
}
app.use((e,req,res,next)=>{
  if(res.headersSent)return next(e);
  const message=publicError(e);
  return jsonError(res,e instanceof z.ZodError||e?.status===400?400:/already exists|already registered|duplicate email/i.test(message)?409:message==='Request could not be completed.'?500:400,message);
});
if(!process.env.VERCEL&&process.argv[1]===fileURLToPath(import.meta.url)){
 const port=Number(process.env.PORT||3000); app.listen(port,()=>console.log('Twiggy Genie on http://localhost:'+port));
}
export default app;
