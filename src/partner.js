import {randomBytes,randomUUID,scrypt,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import dishes from '../data/dishes.json' with {type:'json'};
import restaurants from '../data/restaurants.json' with {type:'json'};
import {normalizeCity,partnerStorage,SESSION_MS,StoreError,tokenHash} from './store.js';

const derived=promisify(scrypt);
const demoSessionMs=24*60*60*1000;
const maxOrders=100;
const tokenPattern=/^[A-Za-z0-9_-]{43}$/;
const issueToken=()=>randomBytes(32).toString('base64url');
const invalidLogin=()=>new StoreError(401,'Invalid email or password.');
const missingWorkspace=()=>new StoreError(401,'Sign in to your partner workspace.');
const transitions=Object.freeze({
  accept:['NEW','ACCEPTED'],reject:['NEW','REJECTED'],
  prepare:['ACCEPTED','PREPARING'],ready:['PREPARING','READY'],complete:['READY','COMPLETED'],
});
export const ORDER_ACTIONS=Object.freeze(Object.keys(transitions));
const working=new Set(['ACCEPTED','PREPARING','READY']);
const cents=value=>Math.round(value*100);
const sum=value=>value.reduce((acc,n)=>acc+cents(n),0)/100;
const normalizedEmail=value=>value.trim().toLowerCase();

function seedMenu(city){
  const source=restaurants.find(r=>r.city===city&&r.is_open)??restaurants.find(r=>r.city===city);
  const unique=new Map();
  for(const dish of dishes){
    if(dish.restaurant_id===source?.id&&!unique.has(dish.name))unique.set(dish.name,dish);
    if(unique.size===12)break;
  }
  return [...unique.values()].map(dish=>({
    // IDs are local to this workspace, not the ids used by customer menus.
    id:randomUUID(),name:dish.name,price:dish.price,available:true,veg_type:dish.veg_type,
  }));
}
function newOrder(state,status='NEW',now=Date.now()){
  const available=state.menu.filter(item=>item.available);
  if(!available.length)throw new StoreError(409,'Make at least one menu item available before creating a demo order.');
  const index=state.orders.length%available.length;
  const picked=available.slice(index,index+2);
  const items=picked.map((item,i)=>({id:item.id,name:item.name,price:item.price,quantity:i===0?1+index%2:1}));
  const created_at=new Date(now).toISOString();
  const sequence=['NEW','ACCEPTED','PREPARING','READY','COMPLETED'];
  const history=sequence.slice(0,sequence.indexOf(status)+1)
    .map((stage,i)=>({status:stage,at:new Date(now+i*1000).toISOString()}));
  return {id:randomUUID(),status,total:sum(items.map(item=>item.price*item.quantity)),
    currency:'INR',items,created_at,updated_at:history.at(-1)?.at??created_at,history,simulated:true};
}
function seedWorkspace(partner){
  const state={partner,menu:seedMenu(partner.city),orders:[]};
  const now=Date.now();
  for(const [status,age] of [['COMPLETED',300_000],['ACCEPTED',90_000],['NEW',10_000]]){
    state.orders.push(newOrder(state,status,now-age));
  }
  return state;
}
export async function createPartner({restaurant_name,city,email,password},ephemeral=false){
  city=normalizeCity(city);
  if(!city)throw new StoreError(400,'Please choose a supported city.');
  let accountEmail=null,passwordHash=null;
  if(!ephemeral){
    accountEmail=normalizedEmail(email);
    if(Buffer.byteLength(password)>256)throw new StoreError(400,'Password must be at most 256 bytes.');
    const salt=randomBytes(16).toString('hex');
    passwordHash=salt+':'+(await derived(password,salt,64)).toString('hex');
  }
  const partner={id:randomUUID(),restaurant_name,city,simulated:true,ephemeral};
  const state=seedWorkspace(partner);
  const token=issueToken(),maxAge=ephemeral?demoSessionMs:SESSION_MS;
  try{
    await (await partnerStorage()).create(partner.id,accountEmail,passwordHash,state,tokenHash(token),Date.now()+maxAge);
  }catch(error){
    if(accountEmail&&(error.code==='23505'||/UNIQUE constraint failed: twiggy_partner_accounts.email/i.test(error.message))){
      throw new StoreError(409,'Could not create the workspace. If you have a partner account, sign in.');
    }
    throw error;
  }
  return {partner,token,maxAge};
}
export async function loginPartner(email,password){
  if(Buffer.byteLength(password)>256)throw invalidLogin();
  const storage=await partnerStorage();
  const row=await storage.findEmail(normalizedEmail(email));
  const [salt,hex]=(row?.password_hash??('0'.repeat(32)+':'+'0'.repeat(128))).split(':');
  const actual=await derived(password,salt,64);
  if(!timingSafeEqual(actual,Buffer.from(hex,'hex'))||!row)throw invalidLogin();
  const token=issueToken();
  await storage.addSession(row.id,tokenHash(token),Date.now()+SESSION_MS);
  return {partner:row.partner,token,maxAge:SESSION_MS};
}
export async function authenticatePartner(token){
  if(!tokenPattern.test(token??''))return null;
  return (await partnerStorage()).lookup(tokenHash(token),Date.now());
}
export async function revokePartner(token){
  if(tokenPattern.test(token??''))await (await partnerStorage()).revoke(tokenHash(token));
}
export async function partnerDashboard(partnerId){
  const state=await (await partnerStorage()).read(partnerId);
  if(!state)throw missingWorkspace();
  const completed=state.orders.filter(order=>order.status==='COMPLETED');
  return {partner:state.partner,menu:state.menu,orders:state.orders.slice().reverse(),summary:{
    new_orders:state.orders.filter(order=>order.status==='NEW').length,
    active_orders:state.orders.filter(order=>working.has(order.status)).length,
    completed_orders:completed.length,rejected_orders:state.orders.filter(order=>order.status==='REJECTED').length,
    completed_revenue:sum(completed.map(order=>order.total)),
    menu_items:state.menu.length,available_items:state.menu.filter(item=>item.available).length,
  }};
}
export async function partnerReceipt(partnerId,orderId){
  const state=await (await partnerStorage()).read(partnerId);
  if(!state)throw missingWorkspace();
  const order=state.orders.find(row=>row.id===orderId);
  if(!order)throw new StoreError(404,'Order not found.');
  // Customer-style view of this synthetic order only: no workspace metrics,
  // auth identities, or data from the actual customer flow.
  return {...order,restaurant_name:state.partner.restaurant_name,city:state.partner.city};
}
async function mutate(partnerId,fn){
  const result=await (await partnerStorage()).transact(partnerId,fn);
  if(result===undefined)throw missingWorkspace();
  return result;
}
export function editPartnerMenu(partnerId,itemId,patch){
  return mutate(partnerId,state=>{
    const item=state.menu.find(row=>row.id===itemId);
    if(!item)throw new StoreError(404,'Menu item not found.');
    if(patch.price!==undefined)item.price=cents(patch.price)/100;
    if(patch.available!==undefined)item.available=patch.available;
    return item;
  });
}
export function createPartnerOrder(partnerId){
  return mutate(partnerId,state=>{
    if(state.orders.length>=maxOrders)throw new StoreError(409,'This workspace has reached its demo order limit.');
    const order=newOrder(state);
    state.orders.push(order);
    return order;
  });
}
export function transitionPartnerOrder(partnerId,orderId,action){
  return mutate(partnerId,state=>{
    const order=state.orders.find(row=>row.id===orderId);
    if(!order)throw new StoreError(404,'Order not found.');
    const [from,to]=transitions[action];
    if(order.status===to)return order; // Safe retry of an already applied action.
    if(order.status!==from)throw new StoreError(409,'This order changed, or that action is not available at its current stage.');
    order.status=to;
    order.updated_at=new Date().toISOString();
    order.history.push({status:to,at:order.updated_at});
    return order;
  });
}
