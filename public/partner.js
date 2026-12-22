'use strict';
const $ = id => document.getElementById(id);
const auth = $('partner-auth');
const editor = $('menu-editor');
const rejectDialog = $('reject-dialog');
const receiptDialog = $('receipt-dialog');
const formatter = new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',maximumFractionDigits:2});
const dateFormatter = new Intl.DateTimeFormat('en-IN',{day:'numeric',month:'short',hour:'numeric',minute:'2-digit'});
const states = Object.freeze({NEW:'New',ACCEPTED:'Accepted',PREPARING:'Preparing',READY:'Ready',COMPLETED:'Completed',REJECTED:'Rejected'});
const progression = Object.freeze({NEW:['accept','Accept order'],ACCEPTED:['prepare','Start preparing'],PREPARING:['ready','Mark ready'],READY:['complete','Complete order']});
let partner, snapshot, mode='login', version=0, inFlight, editId, rejectId, receiptId, receiptGeneration=0;
const sessionChanges=(()=>{
  try{return typeof window.BroadcastChannel==='function'?new BroadcastChannel('twiggy-partner-session'):null;}
  catch{return null;}
})();
const node = (tag, className, text) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined && text !== null) element.textContent = String(text);
  return element;
};
const button = (text, tone, click) => {
  const control = node('button','action '+tone,text);
  control.type = 'button';
  control.addEventListener('click',click);
  return control;
};
const usableId = id => typeof id === 'string' && /^[a-z0-9_-]{1,90}$/i.test(id) ? id : null;
const money = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 ? formatter.format(value) : '—';
function notice(target,text,error=false) {
  const element = $(target);
  element.textContent = text;
  element.classList.toggle('error',error);
}
async function request(route, method='GET', data) {
  const before = version;
  const response = await fetch('/api/partner/'+route,{
    method,credentials:'same-origin',redirect:'error',cache:'no-store',
    signal:AbortSignal.timeout?.(12000),
    ...(data === undefined ? {} : {headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
  });
  const body = await response.json().catch(()=>({}));
  if (response.status === 401 && before === version && partner && !route.startsWith('auth/')) {
    reset('Your partner session ended. Sign in to continue.');
  }
  if (!response.ok) throw Object.assign(new Error(typeof body?.error === 'string' ? body.error : typeof body?.error?.message === 'string' ? body.error.message : 'This partner request did not complete.'),{status:response.status});
  return body;
}
function setMode(next) {
  mode = next;
  const register = next === 'signup';
  const details = $('register-fields');
  details.hidden = !register;
  details.disabled = !register;
  auth.elements.password.autocomplete = register?'new-password':'current-password';
  $('auth-title').textContent = register?'Create partner workspace':'Sign in';
  $('auth-submit').textContent = register?'Create workspace':'Sign in';
  $('auth-switch').textContent = register?'Use existing account':'Create workspace';
  notice('auth-status','');
}
function setAuthBusy(busy) {
  for (const id of ['auth-submit','auth-switch','auth-demo']) $(id).disabled=busy;
  if (busy) auth.setAttribute('aria-busy','true'); else auth.removeAttribute('aria-busy');
}
function showTab(name, focus=false) {
  if (!['overview','orders','menu'].includes(name)) return;
  for (const panel of document.querySelectorAll('[data-partner-panel]')) panel.hidden=panel.dataset.partnerPanel!==name;
  for (const control of document.querySelectorAll('.workspace-nav [data-partner-tab]')) {
    if(control.dataset.partnerTab===name)control.setAttribute('aria-current','page');else control.removeAttribute('aria-current');
  }
  if (focus) {
    const panel=document.querySelector('[data-partner-panel="'+name+'"] h2');
    panel.setAttribute('tabindex','-1');panel.focus({preventScroll:true});
  }
}
function reset(message='') {
  version++;
  partner=null;snapshot=null;inFlight=null;editId=null;rejectId=null;
  if (editor.open) editor.close();
  if (rejectDialog.open) rejectDialog.close();
  if (receiptDialog.open) receiptDialog.close();
  receiptId=null;receiptGeneration++;$('receipt-body').replaceChildren();
  $('partner-workspace').hidden=true;$('partner-gate').hidden=false;$('partner-logout').hidden=true;
  $('partner-workspace').removeAttribute('aria-busy');$('edit-submit').disabled=false;$('edit-close').disabled=false;
  $('workspace-title').textContent='Partner workspace';$('workspace-location').textContent='Simulated restaurant';
  for (const id of ['partner-menu','partner-orders','partner-metrics']) $(id).replaceChildren();
  $('partner-order-filter').value='';$('partner-menu-search').value='';
  $('edit-menu').reset();auth.reset(); setAuthBusy(false);setMode('login');
  $('partner-logout').disabled=false;$('partner-demo-order').disabled=false;$('partner-refresh').disabled=false;
  $('workspace-status').textContent='';$('edit-title').textContent='Edit menu item';
  notice('auth-status',message);
}
sessionChanges?.addEventListener('message',event=>{if(partner && event.data==='changed')reset('Your partner session changed in another tab. Sign in to continue.');});
function setPartner(next) {
  if (!usableId(next?.id) || typeof next.restaurant_name !== 'string') throw new Error('The partner session could not be restored.');
  version++;
  partner=next;
  $('partner-gate').hidden=true;$('partner-workspace').hidden=false;$('partner-logout').hidden=false;
  $('workspace-title').textContent=next.restaurant_name;
  $('workspace-location').textContent=(next.city ? next.city+' · ' : '')+'Simulated partner workspace';
  auth.reset();
  showTab('overview');
  $('workspace-title').focus({preventScroll:true});
  void refresh(true);
}
async function authenticate(route, fields) {
  if ($('auth-submit').disabled) return;
  const before=version;
  setAuthBusy(true);
  notice('auth-status',route==='demo'?'Preparing your isolated demo workspace…':'Connecting to the partner workspace…');
  try {
    const body=await request('auth/'+route,'POST',fields);
    if(before===version){setPartner(body.partner);sessionChanges?.postMessage('changed');}
  } catch(error) {
    if(before===version)notice('auth-status',error.message,true);
  } finally { if(before===version || partner) setAuthBusy(false); }
}
$('auth-switch').addEventListener('click',()=>setMode(mode==='login'?'signup':'login'));
$('auth-demo').addEventListener('click',()=>void authenticate('demo',{city:auth.elements.city.value || 'Bengaluru'}));
auth.addEventListener('submit',event=>{
  event.preventDefault();
  const fields=Object.fromEntries(new FormData(auth));
  void authenticate(mode,fields);
});
$('partner-logout').addEventListener('click',async()=>{
  const before=version;
  if($('partner-logout').disabled)return;
  $('partner-logout').disabled=true;
  try {await request('auth/logout','POST',{});if(before===version){reset('Signed out of the partner workspace.');sessionChanges?.postMessage('changed');}}
  catch(error){if(before===version){if(error.status===401)reset('Signed out of the partner workspace.');else notice('workspace-status',error.message,true);}}
  finally{$('partner-logout').disabled=false;}
});
function metrics(summary={}) {
  const wrap=$('partner-metrics');wrap.replaceChildren();
  const cards=[
    ['New orders',summary.new_orders,'Awaiting a kitchen decision'],
    ['In progress',summary.active_orders,'Accepted, preparing or ready'],
    ['Completed',summary.completed_orders,'Practice orders handed off'],
    ['Rejected',summary.rejected_orders,'Not included in revenue'],
    ['Simulated revenue',money(summary.completed_revenue),'Completed practice orders only'],
    ['Items available',typeof summary.available_items==='number'&&typeof summary.menu_items==='number'?summary.available_items+' of '+summary.menu_items:null,'Current workspace menu']
  ];
  for(const [label,value,context] of cards){
    const card=node('article','metric');
    card.append(node('h3',null,label),node('strong',null,value??'—'),node('p',null,context));
    wrap.append(card);
  }
}
function renderMenu() {
  const wrap=$('partner-menu');wrap.replaceChildren();
  const term=$('partner-menu-search').value.toLowerCase().trim();
  const entries=(Array.isArray(snapshot?.menu)?snapshot.menu:[]).filter(item=>typeof item.name==='string' && (!term || item.name.toLowerCase().includes(term)));
  if(!entries.length){wrap.append(node('p','muted',term?'No items match that filter.':'There are no menu items in this workspace yet.'));return;}
  for(const item of entries){
    if(!usableId(item.id))continue;
    const card=node('article','entity');
    const top=node('div','entity-top');
    top.append(node('h3',null,item.name),node('span','badge '+(item.available?'live':'reject'),item.available?'Available':'Unavailable'));
    const diet=({veg:'Vegetarian',nonveg:'Non-vegetarian',eggetarian:'Contains egg',egg:'Contains egg'})[item.veg_type];
    const action=node('div','inline-actions');
    action.append(button('Edit item','quiet',()=>openEditor(item)));
    card.append(top,node('p',null,[money(item.price),diet].filter(Boolean).join(' · ')),action);
    wrap.append(card);
  }
}
function renderOrders() {
  const wrap=$('partner-orders');wrap.replaceChildren();
  const status=$('partner-order-filter').value;
  const orders=(Array.isArray(snapshot?.orders)?snapshot.orders:[]).filter(order=>!status || order.status===status);
  if(!orders.length){wrap.append(node('p','muted',status?'No practice orders with that status.':'Create a practice order to populate your queue.'));return;}
  for(const order of orders){
    if(!usableId(order.id))continue;
    const card=node('article','entity');
    const heading=node('div','entity-top');
    const badge=order.status==='REJECTED'?'reject':order.status==='COMPLETED'?'complete':'live';
    heading.append(node('h3',null,'Order '+order.id.slice(-8).toUpperCase()),node('span','badge '+badge,states[order.status]||'Status unavailable'));
    const date=new Date(order.created_at);
    const items=node('ul');
    for(const item of (Array.isArray(order.items)?order.items:[]))items.append(node('li',null,(item.quantity??1)+' × '+item.name));
    card.append(heading,node('p',null,[money(order.total),Number.isFinite(date.getTime())?dateFormatter.format(date):null,'Demo total'].filter(Boolean).join(' · ')),items);
    const step=progression[order.status];
    const group=node('div','inline-actions');
    if(Array.isArray(step)){
      group.append(button(step[1],'primary',()=>void sendStatus(order.id,step[0])));
      if(order.status==='NEW')group.append(button('Reject','quiet',()=>{
        if(inFlight || !partner)return;
        rejectId=order.id;rejectDialog.showModal();$('reject-keep').focus();
      }));
    }
    group.append(button('Preview receipt','quiet',()=>openReceipt(order.id)));
    card.append(group);
    wrap.append(card);
  }
}
function openReceipt(id){
  if(!partner || !usableId(id))return;
  receiptId=id;
  $('receipt-body').replaceChildren();
  receiptDialog.showModal();
  $('receipt-close').focus();
  void loadReceipt();
}
function renderReceipt(receipt) {
  const wrap=$('receipt-body');
  const title=node('div','receipt-heading');
  title.append(node('strong',null,receipt.restaurant_name),node('span','badge live',states[receipt.status]||'Status unavailable'));
  const orderRef=node('p','muted','Practice order '+String(receipt.id).slice(-8).toUpperCase());
  const list=node('ul','receipt-items');
  for(const entry of (Array.isArray(receipt.items)?receipt.items:[]))list.append(node('li',null,(entry.quantity??1)+' × '+entry.name));
  const total=node('p','receipt-total');
  total.append(node('span',null,'Simulated order total'),node('strong',null,money(receipt.total)));
  wrap.replaceChildren(title,orderRef,list,total);
  if(Array.isArray(receipt.history)&&receipt.history.length){
    const timeline=node('ol','receipt-timeline');
    for(const event of receipt.history){
      const date=new Date(event.at);
      timeline.append(node('li',null,(states[event.status]||'Status unavailable')+(Number.isFinite(date.getTime())?' · '+dateFormatter.format(date):'')));
    }
    wrap.append(node('h3',null,'Status timeline'),timeline);
  }
}
async function loadReceipt(){
  const id=receiptId, before=version, generation=++receiptGeneration;
  if(!id || !partner)return;
  $('receipt-refresh').disabled=true;
  $('receipt-body').textContent='Loading this practice receipt…';
  try {
    const result=await request('orders/'+encodeURIComponent(id)+'/receipt');
    if(version!==before || generation!==receiptGeneration || !receiptDialog.open)return;
    if(result.receipt?.id!==id || result.receipt.simulated!==true)throw new Error('No matching practice receipt was returned.');
    renderReceipt(result.receipt);
  }catch(error){if(version===before&&generation===receiptGeneration&&receiptDialog.open)$('receipt-body').textContent=error.message;}
  finally{if(version===before&&generation===receiptGeneration)$('receipt-refresh').disabled=false;}
}
$('receipt-close').addEventListener('click',()=>receiptDialog.close());
$('receipt-refresh').addEventListener('click',()=>void loadReceipt());
receiptDialog.addEventListener('close',()=>{receiptId=null;receiptGeneration++;$('receipt-body').replaceChildren();$('receipt-refresh').disabled=false;});
function apply(body) {
  if(body?.partner?.id!==partner?.id)throw new Error('The partner workspace did not match your session.');
  snapshot=body;
  metrics(snapshot.summary);renderOrders();renderMenu();
}
function start() {
  if(!partner || inFlight)return null;
  const task={version};
  inFlight=task;
  $('partner-workspace').setAttribute('aria-busy','true');
  $('partner-demo-order').disabled=true;$('partner-refresh').disabled=true;
  return task;
}
function current(task) {return task===inFlight && task.version===version;}
function finish(task) {
  if(!current(task))return;
  inFlight=null;
  $('partner-workspace').removeAttribute('aria-busy');
  $('partner-demo-order').disabled=false;$('partner-refresh').disabled=false;
}
async function refresh(initial=false) {
  const task=start();if(!task)return;
  notice('workspace-status',initial?'Loading your menu and practice orders…':'Refreshing workspace…');
  try {const body=await request('dashboard');if(current(task)){apply(body);notice('workspace-status','');}}
  catch(error){if(current(task))notice('workspace-status',error.message,true);}
  finally{finish(task);}
}
async function mutation(route,method,data,success,progress='Updating workspace…') {
  const task=start();if(!task)return false;
  notice('workspace-status',progress);
  try {
    await request(route,method,data);
    if(!current(task))return false;
    notice('workspace-status',success);
    try {
      const refreshed=await request('dashboard');
      if(current(task))apply(refreshed);
    }catch{
      if(current(task))notice('workspace-status',success+' Refresh to load the latest figures.',true);
    }
    return current(task);
  }catch(error){if(current(task))notice('workspace-status',error.message,true);return false;}
  finally{finish(task);}
}
$('partner-refresh').addEventListener('click',()=>void refresh());
$('partner-demo-order').addEventListener('click',async()=>{
  const before=version;
  const ok=await mutation('orders/demo','POST',{},'Practice order created.','Creating practice order…');
  if(ok&&before===version){$('partner-order-filter').value='';renderOrders();showTab('orders',true);}
});
async function sendStatus(id,action) {
  if(!usableId(id))return false;
  return mutation('orders/'+encodeURIComponent(id)+'/status','POST',{action},'Practice order updated.');
}
$('reject-keep').addEventListener('click',()=>rejectDialog.close());
$('reject-confirm').addEventListener('click',()=>{
  if(inFlight || !rejectId)return;
  const id=rejectId;
  rejectDialog.close();
  void sendStatus(id,'reject');
});
rejectDialog.addEventListener('close',()=>{rejectId=null;});
function openEditor(item){
  if(!partner || inFlight || !usableId(item.id))return;
  editId=item.id;
  const form=$('edit-menu');
  form.elements.price.value=item.price;
  form.elements.available.checked=item.available===true;
  $('edit-title').textContent=item.name;
  notice('edit-status','');
  editor.showModal();
  form.elements.price.focus();
}
$('edit-close').addEventListener('click',()=>editor.close());
editor.addEventListener('close',()=>{editId=null;$('edit-menu').reset();notice('edit-status','');});
$('edit-menu').addEventListener('submit',async event=>{
  event.preventDefault();
  if(!usableId(editId) || inFlight)return;
  const chosen=editId, before=version;
  const task=start();if(!task)return;
  const fields=event.currentTarget.elements;
  $('edit-submit').disabled=true;$('edit-close').disabled=true;
  notice('edit-status','Saving your menu item…');
  try {
    await request('menu/'+encodeURIComponent(chosen),'PATCH',{price:Number(fields.price.value),available:fields.available.checked});
    if(!current(task))return;
    editor.close();
    notice('workspace-status','Menu item saved.');
    try {const value=await request('dashboard');if(current(task))apply(value);}
    catch{if(current(task))notice('workspace-status','Menu item saved. Refresh to see its updated details.',true);}
  }catch(error){if(current(task) && editor.open && editId===chosen)notice('edit-status',error.message,true);}
  finally{
    finish(task);
    if(before===version || !partner){$('edit-submit').disabled=false;$('edit-close').disabled=false;}
  }
});
editor.addEventListener('cancel',event=>{if($('edit-submit').disabled)event.preventDefault();});
$('partner-order-filter').addEventListener('change',renderOrders);
$('partner-menu-search').addEventListener('input',renderMenu);
for(const control of document.querySelectorAll('[data-partner-tab]'))control.addEventListener('click',()=>showTab(control.dataset.partnerTab,true));
fetch('/api/catalog/cities',{credentials:'omit',redirect:'error'}).then(r=>r.json()).then(body=>{
  const sel=$('partner-city');
  for(const name of body.cities||[])if(typeof name==='string'&&!Array.from(sel.options).some(x=>x.value===name)){
    const item=node('option',null,name);item.value=name;sel.append(item);
  }
}).catch(()=>{});
const initialVersion=version;
request('session').then(body=>{if(version===initialVersion&&!partner)setPartner(body.partner);}).catch(()=>{});
window.addEventListener('pagehide',event=>{if(event.persisted&&partner)reset();});
window.addEventListener('pageshow',event=>{if(event.persisted&&!partner){const before=version;request('session').then(body=>{if(before===version&&!partner)setPartner(body.partner);}).catch(()=>{});}});
