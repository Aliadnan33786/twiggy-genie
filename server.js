import express from 'express';
import {fileURLToPath} from 'node:url';
import {z} from 'zod';
import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js';
import {StreamableHTTPServerTransport} from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {InMemoryTransport} from '@modelcontextprotocol/sdk/inMemory.js';
import {authenticate,createUser,login,revokeToken,cities,withChat,SESSION_MS,StoreError,takeRateBucket} from './src/store.js';
import {reviseChatLimits,execute,CommerceError,guestMenu,guestRestaurants,UNVERIFIED_MANUAL_ALLERGY} from './src/commerce.js';
import {chat} from './src/genie.js';
import {inputSchema,outputSchema,parseRestaurantQuery} from './src/mcp-schemas.js';
import {createOrderSupport,getOrderSupport,SupportError} from './src/support.js';
import {streamOrderStatus} from './src/order-stream.js';
import {PAYMENT_METHODS} from './src/payment.js';
import {createPartnerRouter} from './src/partner-routes.js';
import {applySecurityHeaders,cookieToken,originPermitted,rateKey,requestIp,requestToken,
  secureDeployment,sessionCookie,withinJsonLimits} from './src/security.js';

const app=express();
app.disable('x-powered-by');
const profile=z.object({diet:z.enum(['veg','jain','eggetarian','nonveg']),allergens:z.array(z.string().trim().min(1).max(50)).max(25),city:z.string().trim().min(1).max(40),budget:z.number().min(1).max(100000),address:z.string().trim().max(300).optional(),lat:z.number().min(-90).max(90).optional(),lng:z.number().min(-180).max(180).optional()});
const credentials=z.object({email:z.string().trim().email().max(254),password:z.string().min(8).max(100)});
const jsonError=(res,status,message)=>res.status(status).json({error:message});
const cookieOptions={httpOnly:true,secure:secureDeployment(),sameSite:'strict',path:'/'};
const writes = new Set(['POST','PUT','PATCH','DELETE']);
app.use(applySecurityHeaders);
app.use(['/api','/mcp'],(_,res,next)=>{res.set('Cache-Control','no-store');next();});
app.use('/api',(req,res,next)=>{
  if(writes.has(req.method)&&!originPermitted(req))return jsonError(res,403,'Origin not allowed.');
  next();
});
app.use('/mcp',(req,res,next)=>{
  if(!originPermitted(req,{mcp:true}))return jsonError(res,403,'Origin not allowed.');
  next();
});
const parseWrite=express.json({limit:'48kb',strict:true,inflate:false});
app.use((req,res,next)=>{
  const path=req.path.toLowerCase().replace(/\/$/,'');
  if(!writes.has(req.method)||!(path.startsWith('/api/')||path==='/api'||path==='/mcp'))return next();
  const optionalBody = path==='/api/auth/logout' || path==='/api/partner/auth/logout' ||
    (req.method==='DELETE'&&/^\/api\/cart\/items\/[^/]+$/.test(path)) ||
    (req.method==='POST'&&/^\/api\/orders\/[^/]+\/cancel$/.test(path));
  if(optionalBody&&!req.get('transfer-encoding')&&!(Number(req.get('content-length'))>0))return next();
  if(!req.is('application/json'))return jsonError(res,415,'Send an application/json request body.');
  return parseWrite(req,res,error=>{
    if(error)return next(error);
    if(!withinJsonLimits(req.body))return jsonError(res,400,'Request JSON is too complex.');
    next();
  });
});
async function issueCookie(req,res,token){
  const prior=cookieToken(req);
  if(prior&&prior!==token)await revokeToken(prior);
  res.cookie(sessionCookie,token,{...cookieOptions,maxAge:SESSION_MS});
}
async function user(req,res,bearerOnly=false){
  const token=requestToken(req,bearerOnly);
  const session=token&&await authenticate(token);
  if(!session){ if(bearerOnly)res.set('WWW-Authenticate','Bearer');jsonError(res,401,'Sign in or provide a valid bearer token.');return null; }
  return {...session,token};
}
async function permitRate(res,bucket,identity,max){
  const now=Date.now(), start=Math.floor(now/60_000)*60_000, end=start+60_000;
  if(await takeRateBucket(rateKey(bucket,identity,start),end,max))return true;
  res.set('Retry-After',String(Math.max(1,Math.ceil((end-now)/1000))));
  jsonError(res,429,'Try again in a minute.');
  return false;
}
function limit(bucket,max){
  return async(req,res,next)=>{
    if(await permitRate(res,bucket,requestIp(req),max))next();
  };
}
app.use('/api/partner',createPartnerRouter({limit,permitRate}));
app.post('/api/eval/token',limit('eval',120),async(req,res)=>{
  const p=profile.parse(req.body);
  const {token}=await createUser(p);
  res.status(201).json({token});
});
app.get('/api/catalog/cities',(_,res)=>res.json({cities}));
const guestLocation={
  city:z.string().trim().min(1).max(40),
  limit:z.string().regex(/^[1-9]\d?$/).transform(Number).pipe(z.number().int().max(50)).optional(),
};
const guestSearch=z.object({...guestLocation,cuisine:z.string().trim().max(64).optional(),
  query:z.string().trim().max(120).optional()}).strict();
const guestMenuQuery=z.object(guestLocation).strict();
const guestRestaurantId=z.string().trim().regex(/^R\d{3}$/i);
function guestJson(res,data){
  // Only these profile-free seed projections may be shared by a cache.
  res.set('Cache-Control','public, max-age=120, s-maxage=600');
  return res.json(data);
}
app.get('/api/catalog/restaurants',(req,res)=>guestJson(res,guestRestaurants(guestSearch.parse(req.query))));
app.get('/api/catalog/restaurants/:id/menu',(req,res)=>guestJson(res,
  guestMenu(guestRestaurantId.parse(req.params.id),guestMenuQuery.parse(req.query))));
app.get('/api/health',(_,res)=>res.json({ok:true,service:'Twiggy Genie',orders:'simulated'}));
app.post('/api/auth/signup',limit('signup',12),async(req,res)=>{
  const p=profile.extend({address:z.string().trim().min(4).max(300)}).parse(req.body);
  const c=credentials.parse(req.body);
  const x=await createUser(p,c);
  await issueCookie(req,res,x.token);
  res.status(201).json({profile:x.profile});
});
app.post('/api/auth/login',limit('login',20),async(req,res)=>{
  const {email,password}=credentials.parse(req.body);
  const x=await login(email,password);
  await issueCookie(req,res,x.token);
  res.json({profile:x.profile});
});
app.post('/api/auth/logout',async(req,res)=>{
  const token=requestToken(req);if(token)await revokeToken(token);
  res.clearCookie(sessionCookie,cookieOptions).json({ok:true});
});
app.get('/api/session',async(req,res)=>{const x=await user(req,res);if(!x)return;const cart=await execute(x.id,'view_cart');res.json({profile:x.profile,cart});});

const toolSpecs={
search_restaurants:'Search open restaurants and matching dishes. Use structured price, diet, allergen, rating, spice and ETA filters.',
get_menu:'See eligible dishes for a restaurant by restaurant_id.',
add_to_cart:'Add dish_id and quantity. Server checks diet, allergies, and total.',
update_cart:'Set quantity (0 removes) or replace a dish in the cart.',
view_cart:'Inspect the current cart and payable total.',
preview_order:'Get an expiring checkout confirmation for the cart. Optional payment_method labels the simulated receipt only; never accept payment details. Does not place the order.',
place_order:'Place only after user approval using confirmation_id; another approval is required above ₹2,000.',
track_order:'Read the simulated order status using order_id.',
list_orders:'Read this authenticated user’s order history, newest first.',
repeat_order:'Put a previous order into an empty cart at current prices, with current restrictions. Does not preview or place the order.',
cancel_order:'Cancel an eligible order using order_id.',
};
// Both external HTTP clients and Genie use the same authenticated MCP tool server.
function createMcpServerForUser(userId){
  const server=new McpServer({name:'twiggy',version:'1.0.0'});
  for(const [name,description] of Object.entries(toolSpecs)){
    server.registerTool(name,{description,inputSchema:inputSchema(name),outputSchema:outputSchema(name)},async(args)=>{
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
app.post('/mcp',limit('mcp-ip',600),async(req,res)=>{
  const x=await user(req,res,true);if(!x)return;
  if(!await permitRate(res,'mcp-user',x.id,180))return;
  const server=createMcpServerForUser(x.id);
  const transport=new StreamableHTTPServerTransport({sessionIdGenerator:undefined,enableJsonResponse:true});
  res.on('close',()=>{void server.close().catch(()=>{});});
  await server.connect(transport);
  await transport.handleRequest(req,res,req.body);
});
app.all('/mcp',async(req,res)=>{if(!await user(req,res,true))return;res.set('Allow','POST').status(405).end();});
app.get('/api/cart',async(req,res)=>{const x=await user(req,res);if(x)res.json({cart:await execute(x.id,'view_cart')});});
const dishId=z.string().trim().regex(/^D\d{4}$/i);
const orderId=z.string().trim().uuid();
const quantity=z.number().int().min(0).max(50);
const itemAdd=z.object({dish_id:dishId,quantity:quantity.min(1)}).strict();
const itemUpdate=z.object({quantity}).strict();
const checkoutPreview=z.object({payment_method:z.enum(PAYMENT_METHODS).optional()}).strict();
const checkoutPlace=z.object({confirmation_id:z.string().regex(/^[A-Za-z0-9_-]{32}$/)}).strict();
const emptyBody=z.object({}).strict();
async function manualCommerce(req,res,next){
  const x=await user(req,res);if(!x)return;
  if(!await permitRate(res,'manual-user',x.id,90))return;
  res.locals.commerceUserId=x.id;next();
}
async function manualCartAction(userId,tool,args){
  // Serialize the temporary per-account shopping instructions with Genie
  // turns. The domain transaction retains independent profile and cart guards.
  return await withChat(userId,async state=>{
    if(tool!=='update_cart'&&state.unverifiedAllergy){
      throw new CommerceError('ALLERGEN_UNVERIFIED',UNVERIFIED_MANUAL_ALLERGY);
    }
    const declared=state.constraints??{};
    const safety={
      budget:declared.max_price,max_eta:declared.max_eta,diet:declared.diet,
      exclude_allergens:declared.extra_allergens,
    };
    const result=tool==='update_cart'
      ? await execute(userId,tool,args,{manualSafety:{constraints:safety,unverifiedAllergy:state.unverifiedAllergy}})
      : await execute(userId,tool,{...args,...safety});
    delete state.pending;
    delete state.options;
    if(tool==='place_order'&&result.order){
      state.lastOrder=result.order.id;
      delete state.constraints;
      delete state.mealDraft;
      delete state.paymentMethod;
    }
    return result;
  });
}
app.post('/api/cart/items',manualCommerce,async(req,res)=>{
  const args=itemAdd.parse(req.body);
  res.json({cart:await manualCartAction(res.locals.commerceUserId,'add_to_cart',args)});
});
app.patch('/api/cart/items/:id',manualCommerce,async(req,res)=>{
  const args=itemUpdate.parse(req.body);
  res.json({cart:await manualCartAction(res.locals.commerceUserId,'update_cart',{dish_id:dishId.parse(req.params.id),...args})});
});
app.delete('/api/cart/items/:id',manualCommerce,async(req,res)=>{
  emptyBody.parse(req.body??{});
  res.json({cart:await manualCartAction(res.locals.commerceUserId,'update_cart',{dish_id:dishId.parse(req.params.id),quantity:0})});
});
app.post('/api/cart/preview',manualCommerce,async(req,res)=>{
  res.json(await manualCartAction(res.locals.commerceUserId,'preview_order',checkoutPreview.parse(req.body)));
});
app.post('/api/orders/place',manualCommerce,async(req,res)=>{
  res.json(await manualCartAction(res.locals.commerceUserId,'place_order',checkoutPlace.parse(req.body)));
});
app.post('/api/orders/:id/cancel',manualCommerce,async(req,res)=>{
  emptyBody.parse(req.body??{});
  res.json(await execute(res.locals.commerceUserId,'cancel_order',{order_id:orderId.parse(req.params.id)}));
});
app.get('/api/restaurants',async(req,res)=>{const x=await user(req,res);if(!x)return;
 const args=parseRestaurantQuery(req.query);
 res.json(await execute(x.id,'search_restaurants',args));
});
app.get('/api/restaurants/:id/menu',async(req,res)=>{const x=await user(req,res);if(x)res.json(await execute(x.id,'get_menu',{restaurant_id:req.params.id}));});
app.get('/api/orders',async(req,res)=>{
  const x=await user(req,res);if(!x)return;
  const raw=req.query.limit;
  const args=inputSchema('list_orders').parse(raw===undefined?{}:{limit:typeof raw==='string'&&/^\d+$/.test(raw)?Number(raw):raw});
  res.json(await execute(x.id,'list_orders',args));
});
app.get('/api/orders/:id',async(req,res)=>{const x=await user(req,res);if(x){const y=await execute(x.id,'track_order',{order_id:req.params.id});res.json(y?.order?y:{order:y});}});
app.get('/api/orders/:id/events',limit('order-stream-ip',40),async(req,res)=>{
  const x=await user(req,res);if(!x)return;
  if(!await permitRate(res,'order-stream-user',x.id,10))return;
  const id=orderId.parse(req.params.id);
  const read=async()=> (await execute(x.id,'track_order',{order_id:id})).order;
  // Resolve ownership before upgrading to SSE; missing/foreign orders receive
  // the same normal JSON error and never open an authenticated status stream.
  const first=await read();
  const authorized=async()=> (await authenticate(x.token))?.id===x.id;
  await streamOrderStatus(res,{first,read,authorized});
});
app.get('/api/orders/:id/support',async(req,res)=>{
  const x=await user(req,res);if(!x)return;
  try { res.json(await getOrderSupport(x.id,req.params.id)); }
  catch(e){ if(e instanceof SupportError)return jsonError(res,e.status,e.message);throw e; }
});
app.post('/api/orders/:id/support',limit('support',30),async(req,res)=>{
  const x=await user(req,res);if(!x)return;
  try {
    const {created,...payload}=await createOrderSupport(x.id,req.params.id,req.body);
    res.status(created?201:200).json(payload);
  } catch(e){ if(e instanceof SupportError)return jsonError(res,e.status,e.message);throw e; }
});
app.post('/api/chat',async(req,res)=>{
  const admittedAt=performance.now();
  const x=await user(req,res);if(!x)return;
  const {message}=z.object({message:z.string().trim().min(1).max(1500)}).strict().parse(req.body);
  if(!await permitRate(res,'chat-user',x.id,24))return;
  const baseUrl=process.env.PUBLIC_BASE_URL||(process.env.VERCEL_URL?'https://'+process.env.VERCEL_URL:'http://127.0.0.1:'+(process.env.PORT||3000));
  const streaming=String(req.get('accept')).includes('text/event-stream');
  const writable=()=>!res.writableEnded&&!res.destroyed;
  function event(name,value){if(writable())res.write('event: '+name+'\ndata: '+JSON.stringify(value)+'\n\n');}
  let heartbeat;
  const stopHeartbeat=()=>clearInterval(heartbeat);
  res.set('Server-Timing',`admission;dur=${(performance.now()-admittedAt).toFixed(1)}`);
  res.vary('Accept');
  if(streaming){
    res.set({'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no'});
    res.flushHeaders();
    if(writable())res.write(': connected\n\n');
    heartbeat=setInterval(()=>{if(writable())res.write(': keepalive\n\n');},4_000);
    heartbeat.unref();
    res.once('close',stopHeartbeat);
  }
  try {
    const result=await withChat(x.id,async state=>{
      const [clientTransport,serverTransport]=InMemoryTransport.createLinkedPair();
      const server=createMcpServerForUser(x.id);
      await server.connect(serverTransport);
      try {
        return await chat({token:x.token,profile:x.profile,message,baseUrl,state,mcpTransport:clientTransport,reviseLimits:limits=>reviseChatLimits(x.id,limits),onTrace:streaming?(trace)=>event('tool',trace):undefined});
      } finally { await server.close().catch(()=>{}); }
    });
    if(streaming){event('final',result);if(writable())res.end();}else if(writable())res.json(result);
  }catch(e){if(streaming){event('error',{error:publicError(e)});if(writable())res.end();}else throw e;}
  finally{stopHeartbeat();res.off('close',stopHeartbeat);}
});
app.get('/partner',(_req,res)=>res.sendFile(fileURLToPath(new URL('./public/partner.html',import.meta.url))));
app.get('/',(_req,res)=>res.sendFile(fileURLToPath(new URL('./public/index.html',import.meta.url))));
const assetRoot=fileURLToPath(new URL('./public/assets/',import.meta.url));
app.use(express.static(fileURLToPath(new URL('./public',import.meta.url)),{
  index:'index.html',
  setHeaders(res,file){
    // These illustrations are public and identical for all visitors. Do not
    // apply the same policy to unversioned JS, HTML, or private API responses.
    if(file.startsWith(assetRoot)&&/\.(svg|webp)$/i.test(file))res.setHeader('Cache-Control','public, max-age=3600, s-maxage=86400');
  },
}));
app.use((req,res)=>jsonError(res,404,'Not found.'));
function publicError(e){
  if(e instanceof CommerceError||e instanceof StoreError||e instanceof SupportError)return e.message;
  if(e instanceof z.ZodError)return 'Invalid request: '+e.issues.map(i=>i.path.join('.')||'input').join(', ');
  if(e?.type==='entity.parse.failed')return 'Invalid JSON request.';
  if(e?.type==='entity.too.large')return 'Request body is too large.';
  if([415,400].includes(e?.status)&&typeof e?.type==='string')return e.status===415?'Unsupported request body.':'Invalid request body.';
  const tag=e?.code||e?.name;
  console.error('Request failed',typeof tag==='string'&&/^[A-Z0-9_]{1,64}$/i.test(tag)?tag:'Error');
  return 'Request could not be completed.';
}
app.use((e,req,res,next)=>{
  if(res.headersSent)return next(e);
  let status=500;
  if(e instanceof StoreError||e instanceof SupportError)status=e.status;
  else if(e instanceof CommerceError)status=e.code?.endsWith('_NOT_FOUND')?404:400;
  else if(e instanceof z.ZodError)status=400;
  else if(e?.type==='entity.too.large')status=413;
  else if([400,415].includes(e?.status)&&typeof e?.type==='string')status=e.status;
  return jsonError(res,status,publicError(e));
});
if(!process.env.VERCEL&&process.argv[1]===fileURLToPath(import.meta.url)){
 const port=Number(process.env.PORT||3000); app.listen(port,()=>console.log('Twiggy Genie on http://localhost:'+port));
}
export default app;
