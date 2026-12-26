'use strict';
const $ = id => document.getElementById(id);
const dom = {
  auth: $('auth'), form: $('auth-form'), messages: $('messages'),
  input: $('message'), send: $('send'), cart: $('cart-body'),
  error: $('auth-error'), account: $('account')
};
const path = '/api/';
const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
let profile, mode = 'login', queuedDraft = '', currentOrder = null;
let accountVersion = 0, activeChat, leaving = false;
let latestCart, manualQuote, cartOperation, menuRequest = 0, paymentMethod = 'upi', cancelReview;
let currentScreen = 'restaurants', loadedCatalogue = '', readyCatalogue = false, cataloguePending = false;
let tracking = null, lastStatus = null, lastOrderData = null;
const CHAT_TIMEOUT_MS = 24000;
function pauseTracking(session) {
  if (!session) return;
  clearTimeout(session.timer);
  clearTimeout(session.lease);
  session.timer = 0;
  session.lease = 0;
  const source = session.source;
  session.source = null;
  source?.close();
  const poll = session.poll;
  session.poll = null;
  poll?.abort();
}
function stopTracking() {
  const session = tracking;
  tracking = null;
  pauseTracking(session);
}
const el = (tag, classes, content) => {
  const node = document.createElement(tag);
  if (classes) node.className = classes;
  if (content != null) node.textContent = String(content);
  return node;
};
const isNumber = v => v !== null && v !== '' && v !== undefined && Number.isFinite(Number(v));
const currency = v => isNumber(v) ? money.format(Number(v)) : null;
async function api(route, method = 'GET', data, signal) {
  const version = accountVersion;
  const r = await fetch(path + route, {
    method, credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal,
    ...(data === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
  });
  const json = await r.json().catch(() => ({}));
  if (r.status === 401 && profile && version === accountVersion && !route.startsWith('auth/')) {
    clearAccount('Your session ended. Sign in to start a new chat.');
  }
  if (!r.ok) throw Object.assign(new Error(json.error?.message || (typeof json.error === 'string' && json.error) || json.message || 'Something didn’t work. Please try again.'), { status: r.status });
  return json;
}
async function chatRequest(message, onDelta, onTool, signal) {
  const r = await fetch(path + 'chat', {
    method: 'POST',
    credentials: 'same-origin', redirect: 'error', cache: 'no-store', signal,
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json' },
    body: JSON.stringify({ message })
  });
  if (!r.ok || !r.headers.get('Content-Type')?.includes('text/event-stream') || !r.body) {
    const json = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(json.error?.message || (typeof json.error === 'string' && json.error) || json.message || 'Something didn’t work. Please try again.'), { status: r.status });
    if (typeof json?.reply !== 'string') throw new Error('Genie did not return a reply.');
    return json;
  }
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '', final;
  function event(block) {
    const lines = block.split(/\r?\n/);
    const type = lines.find(line => line.startsWith('event:'))?.slice(6).trim();
    const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).replace(/^ /, '')).join('\n');
    if (!data) return;
    let value;
    try { value = JSON.parse(data); } catch { value = data; }
    const kind = type || value?.type;
    if (kind === 'delta' || kind === 'text-delta') onDelta(typeof value === 'string' ? value : value?.delta || value?.text || '');
    if (kind === 'tool') onTool?.(value);
    if (kind === 'final' || (value && typeof value === 'object' && 'reply' in value)) final = value.result || value;
    if (kind === 'error') throw new Error(value?.error?.message || (typeof value?.error === 'string' ? value.error : '') || value?.message || 'The reply ended early. Please try again.');
  }
  try {
    while (!final) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const chunks = buffer.split(/\r?\n\r?\n/);
      buffer = chunks.pop();
      for (const chunk of chunks) {
        event(chunk);
        if (final) break;
      }
    }
    if (!final && buffer.trim()) event(buffer);
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (typeof final?.reply !== 'string') throw new Error('The reply ended early.');
  return final;
}
let sessionNotice;
function account(p) {
  if (p && sessionNotice) {
    sessionNotice.remove();
    sessionNotice = null;
  }
  stopTracking();
  profile = p;
  accountVersion++;
  dom.account.textContent = profile ? 'Sign out' : 'Sign in';
  $('city-tag').textContent = profile?.city || 'Demo ordering';
  const summary = $('profile-summary');
  summary.hidden = !profile;
  if (profile) {
    const diets = {veg:'Vegetarian',jain:'Jain',eggetarian:'Eggetarian',nonveg:'No diet restriction'};
    summary.textContent = [profile.city, diets[profile.diet], currency(profile.budget) && currency(profile.budget) + ' default budget', profile.allergens?.length ? 'Avoid: ' + profile.allergens.join(', ') : 'No declared allergens'].filter(Boolean).join(' · ');
  } else {
    summary.textContent = '';
    lastStatus = null; lastOrderData = null;
    if ($('support').open) $('support').close();
  }
  void loadHistory();
  if (profile && readyCatalogue) showScreen(true);
}
function clearAccount(message) {
  const oldChat = activeChat;
  activeChat = null;
  account(null);
  oldChat?.abort();
  stopVoice();
  stopReading();
  voiceNotice('');
  currentOrder = null;
  queuedDraft = '';
  dom.input.value = '';
  dom.send.disabled = false;
  dom.messages.removeAttribute('aria-busy');
  $('request-status').textContent = '';
  dom.messages.replaceChildren();
  $('order-card').hidden = true;
  menuRequest++; cartOperation = null; manualQuote = null; latestCart = null; cancelReview = null; paymentMethod = 'upi';
  $('menu-results').replaceChildren(); $('venue-results').replaceChildren(); $('venue-status').textContent = '';
  $('menu-query').value = ''; $('menu-submit').disabled = false; loadedCatalogue = '';
  setNotice('menu-status','Search or browse what’s available in your city.');
  setNotice('cart-status','');
  $('order-state').textContent = '';
  $('order-payment').textContent = '';
  $('order-progress').replaceChildren();
  $('support-case').replaceChildren();
  $('support-error').textContent = '';
  $('support-form').reset();
  dom.form.reset();
  clearDemoCredentials();
  if ($('cart-sheet').open) $('cart-sheet').close();
  renderCart();
  sessionNotice = message ? bubble('genie', message) : null;
  if (readyCatalogue) showScreen(true);
}
const accountChanges = (() => {
  try { return typeof window.BroadcastChannel === 'function' ? new window.BroadcastChannel('twiggy-account') : null; }
  catch { return null; }
})();
accountChanges?.addEventListener('message', event => {
  if (profile && event.data === 'session-changed') clearAccount('Your session changed in another tab. Sign in to continue.');
});
function setMode(next) {
  if (!$('demo-credentials').hidden) dom.form.reset();
  clearDemoCredentials();
  mode = next;
  const signup = mode === 'signup', fields = $('signup-fields');
  fields.hidden = !signup;
  fields.disabled = !signup;
  dom.form.elements.password.autocomplete = signup ? 'new-password' : 'current-password';
  $('auth-title').textContent = signup ? 'Create your account' : 'Sign in';
  $('auth-submit').textContent = signup ? 'Create account' : 'Sign in';
  $('auth-mode').textContent = signup ? 'I already have an account' : 'Create a demo account';
  dom.error.textContent = '';
}
function openAuth() {
  if (dom.auth.open) return;
  setMode('login');
  dom.auth.showModal();
}
let followConversation = true, scrollFrame = 0;
dom.messages.addEventListener('scroll', () => {
  followConversation = dom.messages.scrollHeight - dom.messages.clientHeight - dom.messages.scrollTop < 56;
}, { passive:true });
function moveToLatest(force = false) {
  if (force) followConversation = true;
  if (!followConversation || scrollFrame) return;
  scrollFrame = window.requestAnimationFrame(() => {
    scrollFrame = 0;
    if (followConversation) dom.messages.scrollTop = dom.messages.scrollHeight;
  });
}
function bubble(kind, value) {
  const b = el('article', 'bubble ' + kind);
  b.append(el('span', null, kind === 'you' ? 'YOU' : kind === 'error' ? 'NOT SENT' : 'GENIE'), el('p', null, value));
  dom.messages.append(b);
  moveToLatest(kind === 'you');
  return b;
}
function traceDetail(parent, trace) {
  if (!Array.isArray(trace) || trace.length === 0) return;
  const d = el('details', 'trace');
  d.append(el('summary', null, trace.length + (trace.length === 1 ? ' MCP tool call' : ' MCP tool calls')));
  d.open = true;
  const list = el('ol', 'trace-list');
  for (const entry of trace) {
    const name = typeof entry === 'string' ? entry : entry?.tool || entry?.name || entry?.toolName || 'Tool';
    const item=el('li');
    item.append(el('strong',null,String(name).replaceAll('_',' ')));
    const fields=Object.entries(entry.args ?? {}).map(([k,v])=>k.replaceAll('_',' ')+' '+v);
    const summary=entry.status==='error'?'Could not complete':entry.summary;
    if (fields.length) item.append(el('span',null,fields.join(' · ')));
    if (summary) item.append(el('span','trace-result',summary));
    list.append(item);
  }
  d.append(list);
  parent.append(d);
}
function recommendationCards(parent, suggestions) {
  if (!Array.isArray(suggestions)) return;
  const items = suggestions.filter(item => Number.isInteger(item?.option) && item.option > 0 && typeof item.name === 'string' && item.name.length && currency(item.total)).slice(0, 6);
  if (!items.length) return;
  const group = el('div', 'recommendations');
  const heading = el('h3', null, 'Choose an option');
  group.append(heading);
  const list = el('ol', 'rec-list');
  const version = accountVersion;
  for (const item of items) {
    const li = el('li');
    const button = el('button', 'rec-card');
    button.type = 'button';
    const title = el('div', 'rec-title');
    title.append(el('span', 'rec-number', item.option), el('span', 'rec-name', item.name));
    button.append(title);
    if (item.restaurant_name) button.append(el('span', 'rec-restaurant', item.restaurant_name));
    const featureLabel = item.comparison_label ?? item.mood_label;
    if (typeof featureLabel === 'string') button.append(el('span','rec-comparison',featureLabel));
    const details = el('div', 'rec-meta');
    details.append(el('span', 'rec-price', currency(item.total) + ' incl. fees'));
    if (isNumber(item.eta_minutes)) details.append(el('span', null, item.eta_minutes + ' min'));
    if (isNumber(item.rating)) details.append(el('span',null,'★ ' + Number(item.rating).toFixed(1)));
    if (Number(item.quantity) > 1) details.append(el('span', null, 'Qty ' + Number(item.quantity)));
    button.append(details, el('span', 'rec-arrow', 'Preview option'));
    button.addEventListener('click', () => {
      if (button.disabled || dom.send.disabled || version !== accountVersion) return;
      void submitChat(String(item.option));
    });
    li.append(button);
    list.append(li);
  }
  group.append(list);
  parent.append(group);
}
const catalogId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value) ? value : null;
const paymentNames = Object.freeze({upi:'UPI',card:'Card',cash:'Cash on delivery',demo:'Demo'});
function setNotice(id, message, error = false) {
  const node = $(id);
  node.textContent = message;
  node.classList.toggle('error', error);
}
function beginManual() {
  if (!profile) { openAuth(); return null; }
  if (cartOperation || activeChat || leaving) {
    setNotice('cart-status','Wait for the current request to finish.');
    return null;
  }
  const task = {version:accountVersion};
  cartOperation = task;
  dom.cart.setAttribute('aria-busy','true');
  return task;
}
const manualCurrent = task => task === cartOperation && task.version === accountVersion;
function finishManual(task) {
  if (!manualCurrent(task)) return;
  cartOperation = null;
  dom.cart.removeAttribute('aria-busy');
}
function disableRecommendations() {
  for (const card of dom.messages.querySelectorAll('.rec-card')) card.disabled = true;
}
function clearQuote() {
  manualQuote = null;
  dom.cart.querySelector('.confirmation-actions')?.remove();
  dom.cart.querySelector('.notice')?.remove();
  dom.cart.querySelector('.manual-review')?.remove();
}
async function editCart(method, route, data, menuLabel) {
  const task = beginManual();
  if (!task) {
    if (menuLabel && profile) setNotice('menu-status','Wait for the current request to finish.');
    return;
  }
  disableRecommendations();
  clearQuote();
  setNotice('cart-status','Updating your cart…');
  if (menuLabel) setNotice(currentScreen === 'menu' ? 'venue-status' : 'menu-status','Adding to your cart…');
  try {
    const result = await api(route,method,data);
    if (!manualCurrent(task)) return;
    renderCart(result.cart);
    setNotice('cart-status','Cart updated.');
    if (menuLabel) setNotice(currentScreen === 'menu' ? 'venue-status' : 'menu-status',menuLabel + ' added to your cart.');
  } catch(error) {
    if (manualCurrent(task)) {
      renderCart(latestCart);
      setNotice('cart-status',error.message,true);
      if (menuLabel) setNotice(currentScreen === 'menu' ? 'venue-status' : 'menu-status',error.message,true);
    }
  } finally { finishManual(task); }
}
function renderManualCheckout(cart) {
  const section = el('div','manual-checkout');
  const field = el('fieldset','manual-payment');
  field.append(el('legend',null,'Simulated payment method'));
  const methods = el('div','method-options');
  for (const key of ['upi','card','cash']) {
    const label = el('label');
    const input = el('input');
    input.type = 'radio'; input.name = 'checkout-method'; input.value = key;
    input.checked = key === paymentMethod;
    input.addEventListener('change',() => {
      if (cartOperation || activeChat || !profile) {
        const prior = Array.from(methods.querySelectorAll('input')).find(control => control.value === paymentMethod);
        if (prior) prior.checked = true;
        return;
      }
      paymentMethod = key;
      const wasQuoted = !!manualQuote;
      if (wasQuoted) { manualQuote = null; renderCart(latestCart); }
      setNotice('cart-status',wasQuoted ? 'Payment method changed. Review the total again.' : '');
    });
    label.append(input,el('span',null,paymentNames[key]));
    methods.append(label);
  }
  field.append(methods);
  section.append(field,el('p','quote-detail','Demo only. No payment details or actual charge.'));
  const actions = el('div','manual-checkout-actions');
  if (manualQuote) {
    const quote = manualQuote;
    const needsSecond = !quote.reconfirm_required && (quote.high_value || Number(quote.total) > 2000);
    const review = el('div','manual-review');
    const summary = [currency(quote.total ?? cart?.total), paymentNames[quote.payment_method || paymentMethod]].filter(Boolean).join(' · ');
    review.append(el('p','notice',quote.reconfirm_required ? 'Second approval required for this demo order.' : 'Review your demo order'),el('p','quote-detail',summary));
    actions.append(button(needsSecond ? 'Continue to second confirmation' : quote.reconfirm_required ? 'Confirm and place demo order' : 'Place demo order','primary',() => void placeManual(quote)));
    actions.append(button('Back to cart','ghost',() => {
      if (cartOperation) return;
      manualQuote=null;
      renderCart(latestCart);
      setNotice('cart-status','Checkout review closed. Your items are unchanged.');
    }));
    review.append(actions);
    section.append(review);
  } else {
    actions.append(button('Review demo checkout','primary',reviewManual));
    section.append(actions);
  }
  dom.cart.append(section);
}
async function reviewManual() {
  if (!latestCart?.items?.length) return;
  const task = beginManual();
  if (!task) return;
  clearQuote();
  setNotice('cart-status','Calculating your full total…');
  try {
    const quote = await api('cart/preview','POST',{payment_method:paymentMethod});
    if (!manualCurrent(task)) return;
    if (typeof quote?.confirmation_id !== 'string' || !quote.cart) throw new Error('Couldn’t get a checkout preview. Try again.');
    manualQuote = quote;
    renderCart(quote.cart);
    setNotice('cart-status','Check your items and fees before confirming.');
  } catch(error) {
    if (manualCurrent(task)) { renderCart(latestCart); setNotice('cart-status',error.message,true); }
  } finally { finishManual(task); }
}
async function placeManual(quote) {
  if (quote !== manualQuote) return;
  const task = beginManual();
  if (!task) return;
  const confirmation = quote.confirmation_id;
  disableRecommendations();
  clearQuote();
  setNotice('cart-status','Checking the demo order…');
  try {
    const result = await api('orders/place','POST',{confirmation_id:confirmation});
    if (!manualCurrent(task)) return;
    if (result.reconfirm_required && typeof result.confirmation_id === 'string' && result.cart) {
      manualQuote = result;
      renderCart(result.cart);
      setNotice('cart-status','One more approval is required because the total is above ₹2,000.');
      return;
    }
    if (!orderId(result.order) || !result.cart) throw new Error('Didn’t receive an order receipt.');
    renderCart(result.cart);
    setNotice('cart-status','Demo order placed. No actual charge.');
    renderOrder(result.order);
    void loadHistory();
    if ($('cart-sheet').open) $('cart-sheet').close();
    navigate('#orders');
    $('order-card').scrollIntoView({block:'nearest'});
  } catch(error) {
    if (!manualCurrent(task)) return;
    renderCart(latestCart);
    void loadHistory();
    setNotice('cart-status',error.message + ' Check Recent orders before placing another demo order.',true);
    const check = button('Check recent orders','ghost recovery-button',() => {
      if (!profile) return;
      if ($('cart-sheet').open) $('cart-sheet').close();
      navigate('#orders');
      void loadHistory(); $('order-history').scrollIntoView({block:'nearest'});
    });
    dom.cart.append(check);
  } finally { finishManual(task); }
}
function routeScreen() {
  const hash = location.hash.slice(1);
  if (hash.startsWith('menu-') && catalogId(hash.slice(5))) return {screen:'menu',id:hash.slice(5)};
  if (hash === 'chat' || hash === 'genie') return {screen:'chat'};
  if (hash === 'orders' || hash === 'cart') return {screen:'orders'};
  return {screen:'restaurants',hash};
}
function navigate(hash) {
  if (location.hash !== hash) history.pushState(null,'',hash);
  showScreen();
}
function showScreen(refresh = false) {
  const route = routeScreen();
  const changed = currentScreen !== route.screen;
  if (changed) {
    menuRequest++;
    if (cataloguePending) loadedCatalogue = '';
    cataloguePending = false;
    $('menu-submit').disabled = false;
  }
  currentScreen = route.screen;
  syncCartLocation();
  for (const panel of document.querySelectorAll('[data-screen-panel]')) panel.hidden = panel.dataset.screenPanel !== currentScreen;
  const active = currentScreen === 'menu' ? 'restaurants' : currentScreen;
  for (const link of document.querySelectorAll('[data-nav]')) {
    if (link.dataset.nav === active) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  }
  $('guest-tools').hidden = Boolean(profile);
  $('menu-sort').disabled = !profile;
  $('menu-search').classList.toggle('guest-search',!profile);
  $('browse-heading-note').textContent = profile ? 'Restaurants in ' + profile.city + ' · matched to your profile' : 'Browse the demo catalogue before signing in.';
  if (changed) {
    window.scrollTo({top:0,behavior:'instant'});
    const heading = ({restaurants:'browse-title',menu:'venue-title',chat:'chat',orders:'orders-title'})[currentScreen];
    $(heading).focus({preventScroll:true});
  }
  if (route.hash === 'browse') $('browse').scrollIntoView({block:'start'});
  if (!readyCatalogue) return;
  if (currentScreen === 'menu') {
    const signature = 'menu:' + route.id + ':' + accountVersion + ':' + $('guest-city').value;
    if (refresh || loadedCatalogue !== signature) {
      loadedCatalogue = signature;
      $('venue-title').textContent = 'Restaurant menu';
      $('venue-meta').textContent = '';
      $('venue-art').hidden = true;
      $('venue-results').replaceChildren();
      const query = new URLSearchParams({city:$('guest-city').value,limit:'25'});
      const base = profile ? 'restaurants/' : 'catalog/restaurants/';
      void loadMenu(base + encodeURIComponent(route.id) + '/menu' + (profile ? '' : '?' + query.toString()),'menu');
    }
  } else if (currentScreen === 'restaurants') {
    const signature = 'list:' + accountVersion + ':' + $('guest-city').value;
    if (refresh || loadedCatalogue !== signature) {
      loadedCatalogue = signature;
      if (refresh) $('menu-results').replaceChildren();
      void findCatalogue(true);
    }
  }
}
window.addEventListener('hashchange',() => showScreen());
function visibleCuisine(entry) {
  return [entry.cuisine,entry.city].filter(Boolean).join(' · ');
}
function cuisineImage(cuisine) {
  const label = typeof cuisine === 'string' ? cuisine.toLowerCase() : '';
  const key = label.includes('biryani') ? 'biryani'
    : label.includes('dessert') ? 'desserts'
    : label.includes('south indian') ? 'south-indian'
    : label.includes('north indian') ? 'north-indian' : 'thali';
  return '/assets/category-' + key + '.webp?v=photo1';
}
function renderRestaurantCard(entry) {
  const id = catalogId(entry.restaurant_id || entry.id);
  if (!id) return null;
  const tile = button('','restaurant-card',() => navigate('#menu-' + id));
  tile.classList.remove('button');
  tile.setAttribute('aria-label','View menu: ' + entry.name);
  const top = el('span','restaurant-top');
  const art = el('img','restaurant-art');
  art.alt = '';
  art.width = 52; art.height = 52;
  art.loading = 'lazy';
  art.decoding = 'async';
  art.src = cuisineImage(entry.cuisine);
  top.append(art,el('span','restaurant-title',entry.name),el('span','restaurant-badge'+(entry.is_open === false ? ' closed' : ''),entry.is_open === false ? 'Closed' : 'Open'));
  const sub = [visibleCuisine(entry),isNumber(entry.rating) ? '★ '+Number(entry.rating).toFixed(1) : null].filter(Boolean).join(' · ');
  const total = currency(entry.min_total);
  const quote = [isNumber(entry.eta_minutes) && entry.is_open !== false ? entry.eta_minutes + ' min est.' : null, total ? 'From ' + total + ' incl. fees' : null].filter(Boolean).join(' · ');
  const bottom = el('span','restaurant-bottom');
  bottom.append(el('span','restaurant-quote',quote),el('span','restaurant-action','View menu'));
  tile.append(top,el('span','restaurant-meta',sub),bottom);
  return tile;
}
function renderMenuResults(result, mode) {
  const isMenu = mode === 'menu';
  const area = $(isMenu ? 'venue-results' : 'menu-results');
  const status = isMenu ? 'venue-status' : 'menu-status';
  area.replaceChildren();
  if (isMenu) {
    const venue = result?.restaurant || {};
    const art = $('venue-art');
    art.src = cuisineImage(venue.cuisine);
    art.hidden = false;
    $('venue-title').textContent = venue.name || 'Restaurant menu';
    $('venue-meta').textContent = [visibleCuisine(venue),isNumber(venue.rating) ? '★ '+Number(venue.rating).toFixed(1) : null,venue.is_open === false ? 'Closed' : 'Open'].filter(Boolean).join(' · ');
  }
  const entries = mode === 'restaurants' ? result?.restaurants : result?.dishes;
  if (!Array.isArray(entries) || !entries.length) { setNotice(status,profile ? 'No matches with your current preferences. Try another search.' : 'No catalogue matches here. Try another city or search.'); return; }
  setNotice(status,mode === 'restaurants' ? entries.length + ' restaurants' + (profile ? ' matching your profile' : ' in ' + ($('guest-city').value || 'this city'))
    : isMenu ? (profile ? 'Choose items to add. Final fees are shown in your cart.' : 'Preview menu · sign in to add dishes.') : 'Matching dishes');
  for (const entry of entries) {
    if (mode === 'restaurants') {
      const tile = renderRestaurantCard(entry);
      if (tile) area.append(tile);
      continue;
    }
    const price = currency(entry.price), total = currency(entry.total);
    const eta = isNumber(entry.eta_minutes) ? entry.eta_minutes + ' min estimated' : '';
    const tile = el('article','menu-tile');
    tile.append(el('h3',null,entry.name));
    const diet = entry.jain_friendly === true ? 'Jain-friendly' : ({veg:'Vegetarian',nonveg:'Non-vegetarian',egg:'Contains egg',eggetarian:'Contains egg'})[entry.veg_type];
    const meta = [isMenu ? null : entry.restaurant_name,diet,eta,price ? price + ' item price' : null,total ? total + ' est. incl. fees' : null];
    tile.append(el('p',null,meta.filter(Boolean).join(' · ')));
    const id = catalogId(entry.dish_id || entry.id);
    if (id && result.restaurant?.is_open !== false) {
      const add = button(profile ? 'Add' : 'Sign in to add','primary',() => {
        if (profile) void editCart('POST','cart/items',{dish_id:id,quantity:1},entry.name);
        else openAuth();
      });
      add.setAttribute('aria-label',(profile ? 'Add ' : 'Sign in to add ') + entry.name);
      tile.append(add);
    }
    if (!isMenu) {
      const rid = catalogId(entry.restaurant_id);
      if (rid) tile.append(button('View menu','ghost',() => navigate('#menu-' + rid)));
    }
    area.append(tile);
  }
}
async function loadMenu(route, mode) {
  const isMenu = mode === 'menu', panel = isMenu ? 'menu' : 'restaurants';
  const status = isMenu ? 'venue-status' : 'menu-status';
  const request = ++menuRequest, version = accountVersion;
  cataloguePending = true;
  if (!isMenu) $('menu-submit').disabled = true;
  setNotice(status,isMenu ? 'Loading menu…' : 'Finding restaurants…');
  try {
    const result = await api(route);
    if (request !== menuRequest || version !== accountVersion || currentScreen !== panel) return;
    renderMenuResults(result,mode);
  } catch(error) {
    if (request === menuRequest && version === accountVersion && currentScreen === panel) {
      setNotice(status,profile ? error.message : 'Couldn’t load this catalogue. Try another search or sign in.',true);
    }
  } finally {
    if (request === menuRequest && version === accountVersion && currentScreen === panel) {
      cataloguePending = false; $('menu-submit').disabled = false;
    }
  }
}
function findCatalogue(defaultList = false) {
  const text = defaultList ? '' : $('menu-query').value.trim();
  const kind = defaultList ? 'restaurants' : $('menu-kind').value === 'restaurant_name' ? 'restaurants' : 'dishes';
  if (!profile && kind === 'dishes') {
    setNotice('menu-status','Sign in for dish search matched to your food preferences.');
    openAuth(); return;
  }
  const params=new URLSearchParams({limit:'25'});
  if (text) params.set(profile ? (kind === 'restaurants' ? 'restaurant_name' : 'dish_name') : 'query',text);
  if (!profile) params.set('city',$('guest-city').value || 'Bengaluru');
  const sort = defaultList ? '' : $('menu-sort').value;
  if (sort && profile) params.set('sort',sort);
  return loadMenu((profile ? 'restaurants?' : 'catalog/restaurants?') + params.toString(),kind);
}
$('menu-search').addEventListener('submit',event => { event.preventDefault(); void findCatalogue(); });
$('menu-kind').addEventListener('change',() => { $('menu-query').placeholder = $('menu-kind').value === 'restaurant_name' ? 'Search for a restaurant' : 'Search dishes, e.g. masala dosa'; });
$('guest-city').addEventListener('change',() => { loadedCatalogue=''; void findCatalogue(true); });
$('guest-signin').addEventListener('click',openAuth);
function renderCart(cart, preview) {
  latestCart = cart;
  const rows = cart?.items || cart?.lines || (Array.isArray(cart) ? cart : []);
  dom.cart.replaceChildren();
  const indicator = $('dock-cart-total');
  $('menu-cart').hidden = !rows.length;
  indicator.textContent = rows.length ? '· ' + (currency(cart?.total ?? preview?.total) || rows.length) : '';
  if (!rows.length) { dom.cart.append(el('p', 'empty', 'Nothing in your cart yet.'), el('p', 'cart-empty-note', 'Once you pick a dish, you’ll see the food, fees, and total here.')); return; }
  const ul = el('ul', 'cart-list');
  for (const item of rows) {
    const quantity = item.quantity ?? item.qty ?? 1;
    const name = item.name || item.dishName || item.dish_name || item.dish?.name || item.item?.name || 'Menu item';
    const total = currency(item.lineTotal ?? item.line_total ?? item.subtotal ?? (isNumber(item.price ?? item.unitPrice) ? Number(item.price ?? item.unitPrice) * quantity : null));
    const line = el('li','cart-line');
    const title = el('div','cart-line-title');
    title.append(el('strong',null,quantity + ' × ' + name));
    if (total) title.append(el('span',null,total));
    line.append(title);
    const id = catalogId(item.dish_id || item.id);
    if (id && profile) {
      const controls = el('div','cart-line-actions');
      const route = 'cart/items/' + encodeURIComponent(id);
      const unit = Number(quantity);
      const minus = button('−','ghost cart-step',() => void editCart(unit === 1 ? 'DELETE' : 'PATCH',route,unit === 1 ? undefined : {quantity:unit-1}));
      minus.setAttribute('aria-label','Decrease quantity of ' + name);
      const plus = button('+','ghost cart-step',() => void editCart('PATCH',route,{quantity:unit+1}));
      plus.disabled = unit >= 50;
      plus.setAttribute('aria-label','Increase quantity of ' + name);
      const remove = button('Remove','ghost cart-remove',() => void editCart('DELETE',route));
      remove.setAttribute('aria-label','Remove ' + name);
      controls.append(minus,el('span','item-summary',quantity),plus,remove);
      line.append(controls);
    }
    ul.append(line);
  }
  dom.cart.append(ul);
  const breakdown = el('dl', 'cart-breakdown');
  const addAmount = (label, value, final = false) => {
    const amount = currency(value);
    if (amount === null) return;
    const row = el('div', final ? 'cart-amount total' : 'cart-amount');
    row.append(el('dt', null, label), el('dd', null, amount));
    breakdown.append(row);
  };
  addAmount('Items subtotal', cart?.subtotal);
  addAmount('Delivery fee', cart?.delivery_fee);
  addAmount('Platform fee', cart?.platform_fee);
  addAmount('Total to pay', cart?.total ?? preview?.total ?? preview?.totalPrice ?? cart?.totalPrice ?? cart?.total_amount, true);
  if (breakdown.childElementCount) {
    dom.cart.append(breakdown, el('p', 'demo-note', 'Demo pricing only. No actual charge.'));
  }
  if (preview) {
    const reconfirm = preview.reconfirm_required === true;
    dom.cart.append(el('p', 'notice', reconfirm ? 'This order needs a second confirmation.' : 'Review the total before you confirm.'));
    const actions = el('div', 'confirmation-actions');
    const requiresSecond = !reconfirm && Number(cart.total ?? preview.total) > 2000;
    const yesLabel = requiresSecond ? 'Continue to confirmation' : 'Place demo order';
    for (const [label, message, cls] of [[yesLabel, 'yes', 'primary'], ['Not now', 'no', 'ghost']]) {
      const button = el('button', 'button ' + cls, label);
      button.type = 'button';
      button.addEventListener('click', () => {
        if (dom.send.disabled) return;
        for (const sibling of actions.children) sibling.disabled = true;
        if ($('cart-sheet').open) $('cart-sheet').close();
        $('chat').scrollIntoView({block:'nearest'});
        void submitChat(message);
      });
      actions.append(button);
    }
    dom.cart.append(actions);
  }
  if (profile) renderManualCheckout(cart);
}
function orderId(order) {
  const id = order?.id || order?.order_id || order?.orderId;
  return typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id) ? id : null;
}
const orderStatus = order => String(order?.status || order?.state || '').toLowerCase().replaceAll('_', ' ');
const displayStatus = status => status ? status[0].toUpperCase() + status.slice(1) : 'Status unavailable';
function draftMessage(text) {
  navigate('#chat');
  dom.input.value = text;
  $('chat').scrollIntoView({block:'start'});
  dom.input.focus({preventScroll:true});
}
function button(label, classes, onClick) {
  const b = el('button', 'button ' + classes, label);
  b.type = 'button';
  b.addEventListener('click', onClick);
  return b;
}
let historyFetch = 0, historyPending = null, historyAgain = false;
async function loadHistory() {
  const section = $('order-history'), list = $('history-list');
  if (!profile) {
    historyFetch++;
    historyPending = null;
    historyAgain = false;
    section.hidden = true;
    list.replaceChildren();
    return;
  }
  const version = accountVersion;
  if (historyPending === version) { historyAgain = true; return; }
  const sequence = ++historyFetch;
  historyPending = version;
  section.hidden = false;
  if (!list.childElementCount) list.append(el('p', 'history-meta', 'Loading recent orders…'));
  $('history-refresh').disabled = true;
  try {
    const {orders} = await api('orders?limit=5');
    if (sequence !== historyFetch || version !== accountVersion) return;
    list.replaceChildren();
    if (!Array.isArray(orders) || !orders.length) {
      list.append(el('p', 'history-meta', 'Your demo orders will appear here so you can track or repeat them.'));
      return;
    }
    for (const order of orders) {
      const id = orderId(order);
      if (!id) continue;
      const status = orderStatus(order);
      const card = el('article', 'history-card');
      const top = el('div', 'history-title-row');
      top.append(el('h3', null, order.restaurant_name || 'Twiggy order'), el('span', 'history-status' + (status === 'delivered' ? ' delivered' : ''), displayStatus(status)));
      card.append(top);
      const names = (Array.isArray(order.items) ? order.items : []).map(item => ((Number(item.quantity) > 1 ? item.quantity + ' × ' : '') + (item.name || item.dish?.name || 'Menu item')));
      if (names.length) card.append(el('p', 'history-items', names.slice(0, 3).join(' · ') + (names.length > 3 ? ' +' + (names.length - 3) + ' more' : '')));
      const date = new Date(order.created_at);
      const meta = el('p', 'history-meta');
      if (currency(order.total)) meta.append(el('strong', null, currency(order.total)));
      if (Number.isFinite(date.getTime())) meta.append(el('span', null, (currency(order.total) ? ' · ' : '') + new Intl.DateTimeFormat('en-IN', { day:'numeric', month:'short', year:'numeric' }).format(date)));
      card.append(meta);
      const actions = el('div', 'history-actions');
      actions.append(button('View tracking', 'ghost', async () => {
        try {
          const result = await api('orders/' + encodeURIComponent(id));
          if (version !== accountVersion || !result.order) return;
          renderOrder(result.order);
          $('order-card').focus({preventScroll:true});
          $('order-card').scrollIntoView({block:'nearest'});
        } catch (error) { if (version === accountVersion) bubble('error', error.message); }
      }));
      if (status && status !== 'cancelled') actions.append(button('Repeat order', 'ghost', () => draftMessage('repeat order ' + id)));
      if (status === 'delivered') actions.append(button('Get help', 'ghost', () => openSupport(id)));
      card.append(actions);
      list.append(card);
    }
  } catch {
    if (sequence === historyFetch && version === accountVersion) list.replaceChildren(el('p', 'history-meta', 'Couldn’t load your orders. Try Refresh.'));
  } finally {
    if (sequence === historyFetch && version === accountVersion) {
      $('history-refresh').disabled = false;
      historyPending = null;
      if (historyAgain) { historyAgain = false; void loadHistory(); }
    }
  }
}
$('history-refresh').addEventListener('click', loadHistory);
let supportOrder = null, supportFetch = 0;
const supportRoute = id => 'orders/' + encodeURIComponent(id) + '/support';
function renderSupport(result) {
  const panel = $('support-case'), form = $('support-form');
  panel.replaceChildren();
  const ticket = result?.case;
  form.hidden = !result?.eligible || !!ticket;
  $('support-refresh').hidden = !ticket;
  $('support-refresh').textContent = 'Refresh ticket status';
  if (ticket) {
    const state = ({RECEIVED:'Received',UNDER_REVIEW:'Under review',REVIEW_COMPLETE:'Review complete'})[ticket.status] || 'Status unavailable';
    const receipt = el('div','support-receipt');
    receipt.append(el('strong',null,state),el('span',null,'Demo ticket ' + String(ticket.id)));
    panel.append(receipt);
  } else if (!result?.eligible) {
    panel.append(el('p',null,'You can report an issue after a demo order is delivered.'));
  }
}
async function loadSupport() {
  const id = supportOrder;
  const route = ++supportFetch, version = accountVersion;
  if (!id) return;
  $('support-error').textContent = '';
  $('support-refresh').disabled = true;
  try {
    const result = await api(supportRoute(id));
    if (route === supportFetch && version === accountVersion && $('support').open) renderSupport(result);
  } catch (error) {
    if (route === supportFetch && version === accountVersion && $('support').open) {
      if ($('support-case').textContent === 'Loading order help…') $('support-case').replaceChildren();
      $('support-error').textContent = error.message;
      $('support-refresh').textContent = 'Try again';
      $('support-refresh').hidden = false;
    }
  } finally {
    if (route === supportFetch && version === accountVersion) $('support-refresh').disabled = false;
  }
}
function openSupport(id) {
  if (!profile || !id) return;
  if ($('support').open) return;
  supportOrder = id;
  $('support-form').reset();
  $('support-form').hidden = true;
  $('support-case').textContent = 'Loading order help…';
  $('support-refresh').hidden = true;
  $('support-send').disabled = false;
  $('support').showModal();
  void loadSupport();
}
$('support-close').addEventListener('click', () => $('support').close());
$('support').addEventListener('close', () => { supportOrder = null; supportFetch++; });
$('support-refresh').addEventListener('click', loadSupport);
$('tracked-support').addEventListener('click', () => openSupport(currentOrder));
$('support-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!supportOrder || $('support-send').disabled) return;
  const route = ++supportFetch, version = accountVersion, id = supportOrder;
  $('support-send').disabled = true;
  $('support-error').textContent = '';
  const payload = Object.fromEntries(new FormData(event.currentTarget));
  try {
    const result = await api(supportRoute(id), 'POST', payload);
    if (route === supportFetch && version === accountVersion && $('support').open) renderSupport(result);
  } catch (error) {
    if (route === supportFetch && version === accountVersion && $('support').open) {
      if (error.status === 409) { await loadSupport(); }
      else $('support-error').textContent = error.message;
    }
  } finally {
    if (id === supportOrder && version === accountVersion) $('support-send').disabled = false;
  }
});

const statuses = ['placed','accepted','preparing','out for delivery','delivered'];
const terminalStatus = status => status==='delivered'||status==='cancelled';
function canAdvance(previous,next) {
  if (!previous || previous===next) return true;
  if (terminalStatus(previous)) return false;
  return next==='cancelled'||statuses.indexOf(next)>=statuses.indexOf(previous);
}
function renderOrder(order) {
  const newId = orderId(order);
  if (!newId) return;
  const status = orderStatus(order) || 'placed';
  if (newId !== currentOrder) {
    stopTracking();
    lastStatus = null;
    lastOrderData = null;
  } else if (!canAdvance(lastStatus,status)) return;
  currentOrder = newId;
  lastOrderData = {...lastOrderData,...order};
  $('order-card').hidden = false;
  $('order-state').textContent = displayStatus(status);
  if (lastOrderData.simulated_payment === true) $('order-payment').textContent = (paymentNames[lastOrderData.payment_method] || 'Demo') + ' · No actual charge';
  else $('order-payment').textContent = '';
  renderCancel(newId,status);
  $('tracked-help').hidden = status !== 'delivered';
  $('refresh-order').hidden = !currentOrder;
  const steps = ['Placed', 'Accepted', 'Preparing', 'Out for delivery', 'Delivered'];
  const stepIndex = steps.findIndex(step => step.toLowerCase() === status);
  const progress = $('order-progress');
  progress.replaceChildren();
  progress.hidden = stepIndex === -1;
  if (stepIndex >= 0) steps.forEach((step, i) => {
    const item = el('li', i < stepIndex ? 'is-past' : null, step);
    if (i === stepIndex) item.setAttribute('aria-current', 'step');
    progress.append(item);
  });
  if (lastStatus !== status && terminalStatus(status)) void loadHistory();
  lastStatus = status;
  if (terminalStatus(status)) stopTracking();
  else if (profile && !tracking) {
    const session={id:newId,version:accountVersion,source:null,timer:0,lease:0,poll:null,sseAttempts:0,pollAttempts:0,mode:'sse'};
    tracking=session;
    resumeTracking(session);
  }
}
function renderCancel(id,status) {
  const controls = $('tracked-cancel');
  const allowed = ['placed','accepted'].includes(status);
  controls.hidden = !allowed;
  controls.replaceChildren();
  if (!allowed) { if (cancelReview === id) cancelReview = null; return; }
  if (cancelReview !== id) {
    controls.append(button('Cancel demo order','ghost',() => { cancelReview=id; renderCancel(id,status); }));
    return;
  }
  controls.append(button('Confirm cancellation','ghost',async () => {
    if (cancelReview !== id || currentOrder !== id) return;
    const task = beginManual();
    if (!task) return;
    cancelReview=null;
    renderCancel(id,status);
    try {
      const result=await api('orders/' + encodeURIComponent(id) + '/cancel','POST',{});
      if (manualCurrent(task) && currentOrder===id) renderOrder(result.order);
    } catch(error) {
      if (manualCurrent(task) && currentOrder===id) $('order-state').textContent=error.message;
    } finally { finishManual(task); }
  }),button('Keep order','ghost',() => { cancelReview=null; renderCancel(id,status); }));
}
function currentTracking(s) {
  return tracking===s&&s.version===accountVersion&&s.id===currentOrder&&Boolean(profile);
}
function applyTrackingStatus(s,order) {
  if(!currentTracking(s)||orderId(order)!==s.id)return;
  const next=orderStatus(order);
  if(![...statuses,'cancelled'].includes(next)||next===lastStatus||!canAdvance(lastStatus,next))return;
  bubble('genie','Demo order update: '+displayStatus(next)+'.');
  renderOrder(order);
}
function pollTracking(s,delay=5500) {
  if(!currentTracking(s)||document.hidden||s.timer||s.poll)return;
  if(s.pollAttempts>=32){stopTracking();return;}
  s.timer=setTimeout(async()=>{
    s.timer=0;
    if(!currentTracking(s)||document.hidden)return;
    if(activeChat){pollTracking(s,4500);return;}
    s.pollAttempts++;
    const controller=new AbortController();
    s.poll=controller;
    const deadline=setTimeout(()=>controller.abort(),8000);
    let nextDelay=5500;
    try{
      const result=await api('orders/'+encodeURIComponent(s.id),'GET',undefined,controller.signal);
      if(currentTracking(s)&&result.order)applyTrackingStatus(s,result.order);
    }catch(error){
      nextDelay=9000;
      if(currentTracking(s)&&[400,401,404].includes(error.status))stopTracking();
    }finally{
      clearTimeout(deadline);
      if(s.poll===controller)s.poll=null;
    }
    if(currentTracking(s))pollTracking(s,nextDelay);
  },delay);
}
function fallbackTracking(s) {
  if(!currentTracking(s))return;
  pauseTracking(s);
  s.mode='poll';
  pollTracking(s,1000);
}
function resumeTracking(s) {
  if(!currentTracking(s)||document.hidden||s.source||s.timer||s.poll)return;
  if(s.mode==='poll'||typeof EventSource!=='function'||s.sseAttempts>=3){
    s.mode='poll';
    pollTracking(s);
    return;
  }
  s.sseAttempts++;
  let source;
  try { source=new EventSource(path+'orders/'+encodeURIComponent(s.id)+'/events'); }
  catch { fallbackTracking(s);return; }
  s.source=source;
  const active=()=>currentTracking(s)&&s.source===source;
  s.lease=setTimeout(()=>{if(active())fallbackTracking(s);},7500);
  source.onopen=()=>{
    if(!active())return;
    clearTimeout(s.lease);
    s.lease=setTimeout(()=>{if(active())fallbackTracking(s);},56000);
  };
  source.addEventListener('status',event=>{
    if(!active())return;
    try{
      const value=JSON.parse(event.data);
      if(value.order_id===s.id)applyTrackingStatus(s,{...lastOrderData,id:s.id,status:value.status});
    }catch {fallbackTracking(s);}
  });
  source.addEventListener('end',event=>{
    if(!active())return;
    let reason;
    try{reason=JSON.parse(event.data).reason;}catch{fallbackTracking(s);return;}
    if(reason==='session-ended'){clearAccount('Your session ended. Sign in to start a new chat.');return;}
    if(reason==='terminal'){stopTracking();return;}
    if(reason==='reconnect'&&s.sseAttempts<3){
      pauseTracking(s);
      s.timer=setTimeout(()=>{s.timer=0;resumeTracking(s);},900);
    }else fallbackTracking(s);
  });
  // EventSource retries by default; explicitly close it so routing/network
  // failure has a bounded polling fallback instead of an endless live loop.
  source.onerror=()=>{if(active())fallbackTracking(s);};
}
document.addEventListener('visibilitychange',()=>{
  if(!tracking)return;
  if(document.hidden)pauseTracking(tracking);
  else resumeTracking(tracking);
});
const progressLabels = Object.freeze({
  view_cart:'Reading your cart…',
  search_restaurants:'Finding meals that match…',
  get_menu:'Checking the menu…',
  add_to_cart:'Updating your cart…',
  preview_order:'Calculating the full total…',
  place_order:'Checking the demo order…',
  track_order:'Checking order status…',
  cancel_order:'Checking the cancellation…'
});
const orderSensitive = text => /\b(?:yes|confirm|place (?:it|the order)|go ahead|cancel|haan(?:ji)?|han|ha|kar do|pakka|laga do)\b|हाँ|हां|कर दो/i.test(text);
function pendingTurn(controller) {
  const bubbleNode = bubble('genie pending', 'Sending to Genie…');
  const phase = bubbleNode.querySelector('p');
  const footer = el('div','pending-footer');
  const elapsed = el('span','pending-elapsed');
  elapsed.setAttribute('aria-hidden','true');
  const stop = button('Stop waiting','ghost stop-waiting', () => controller.abort('user'));
  stop.setAttribute('title','Stops waiting in this browser, not the demo order');
  footer.append(elapsed,stop);
  bubbleNode.append(footer);
  const live = $('request-status');
  live.textContent = 'Sending to Genie.';
  const started = performance.now();
  let lastPhase = 'Sending to Genie…';
  let streaming = false;
  const tick = setInterval(() => {
    const seconds = Math.floor((performance.now() - started) / 1000);
    elapsed.textContent = seconds < 2 ? '' : seconds + 's elapsed';
    if (seconds >= 8 && !streaming && lastPhase === 'Sending to Genie…') {
      lastPhase = 'Still waiting for Genie…';
      phase.textContent = lastPhase;
      live.textContent = lastPhase;
    }
  }, 1000);
  return {
    tool(tool) {
      if (streaming) return;
      const phaseName = progressLabels[tool?.name || tool?.tool];
      if (typeof phaseName !== 'string' || phaseName === lastPhase) return;
      lastPhase = phaseName;
      phase.textContent = phaseName;
      live.textContent = phaseName;
    },
    partial(text) {
      if (!streaming) { streaming = true; live.textContent = 'Reply arriving.'; }
      phase.textContent = text;
      moveToLatest();
    },
    close(clearLive) { clearInterval(tick); if (clearLive) live.textContent = ''; bubbleNode.remove(); }
  };
}
function offerRecovery(error, reason, message, checkoutRisk) {
  const explanation = reason === 'user' ? 'Stopped waiting for a reply.'
    : reason === 'timeout' ? 'Genie took too long to reply.'
    : error.status === 429 ? 'Genie is busy. Wait a moment before trying again.'
    : 'Couldn’t finish this request.';
  const notice = bubble('error', explanation + (checkoutRisk
    ? ' This doesn’t cancel a demo order. Check Recent orders before trying again. If it isn’t shown yet, refresh before placing another order.'
    : ' Review your message before trying again.'));
  if (checkoutRisk) {
    const check = button('Check recent orders','ghost recovery-button', () => {
      if (!profile) return;
      navigate('#orders');
      void loadHistory();
      $('order-history').scrollIntoView({block:'nearest'});
    });
    notice.append(check);
    if (/^\s*(?:yes|confirm)\s*$/i.test(dom.input.value)) dom.input.value = '';
  } else {
    notice.append(button('Edit message','ghost recovery-button', () => {
      if (profile) draftMessage(message);
    }));
    if (!dom.input.value) dom.input.value = message;
  }
  moveToLatest();
}
async function submitChat(message) {
  if (dom.send.disabled || leaving) return;
  if (cartOperation) { setNotice('cart-status','Finish the current cart update first.'); return; }
  if (!profile) { queuedDraft = message; openAuth(); return; }
  const version = accountVersion;
  const controller = new AbortController();
  activeChat = controller;
  const previousActions = dom.cart.querySelector('.confirmation-actions');
  const checkoutRisk = Boolean(previousActions || manualQuote) || orderSensitive(message);
  clearQuote();
  if (latestCart?.items?.length) renderCart(latestCart);
  disableRecommendations();
  dom.input.value = '';
  dom.send.disabled = true;
  dom.messages.setAttribute('aria-busy', 'true');
  bubble('you', message);
  const pending = pendingTurn(controller);
  const deadline = setTimeout(() => controller.abort('timeout'), CHAT_TIMEOUT_MS);
  try {
    let partial = '';
    const result = await chatRequest(message, delta => {
      if (version !== accountVersion || controller.signal.aborted || typeof delta !== 'string' || !delta) return;
      partial += delta;
      pending.partial(partial);
    }, tool => {
      if (version === accountVersion && !controller.signal.aborted) pending.tool(tool);
    }, controller.signal);
    if (version !== accountVersion) return;
    if (controller.signal.aborted) throw new Error('Request stopped');
    const reply = bubble('genie', result.reply || 'No reply yet.');
    recommendationCards(reply, result.suggestions);
    traceDetail(reply, result.trace);
    addListen(reply, result.reply);
    if ('cart' in result) renderCart(result.cart, result.preview);
    if (result.order) {
      renderOrder(result.order);
      reply.append(button('View in Orders','ghost order-link',() => navigate('#orders')));
      if (!['delivered','cancelled'].includes(orderStatus(result.order))) void loadHistory();
    }
    if (result.preview) {
      const review = el('button', 'button ghost review-link', 'Review cart and total');
      review.type = 'button';
      review.addEventListener('click', openCart);
      reply.append(review);
      moveToLatest();
    }
  } catch (e) {
    if (version !== accountVersion) return;
    if (e.status === 401) {
      clearAccount('Your session ended. Sign in to start a new chat.');
      openAuth();
      return;
    }
    offerRecovery(e,controller.signal.reason,message,checkoutRisk);
  } finally {
    clearTimeout(deadline);
    pending.close(activeChat === controller && accountVersion === version);
    if (activeChat === controller && accountVersion === version) {
      activeChat = null;
      dom.send.disabled = false;
      dom.messages.removeAttribute('aria-busy');
      moveToLatest();
    }
  }
}
$('chat-form').addEventListener('submit', e => {
  e.preventDefault();
  const msg = dom.input.value.trim();
  if (msg) void submitChat(msg);
});
const wideChat = window.matchMedia('(min-width: 900px)');
function syncCartLocation() {
  if ($('cart-sheet').open) return;
  const host = currentScreen === 'chat' && wideChat.matches ? $('chat-cart') : $('cart-home');
  if ($('cart').parentElement !== host) host.append($('cart'));
}
wideChat.addEventListener('change',syncCartLocation);
const mobile = window.matchMedia('(max-width: 650px)');
function openCart() {
  if (!mobile.matches) {
    if (currentScreen !== 'chat' || !wideChat.matches) navigate('#orders');
    $('cart').scrollIntoView({block:'nearest'});
    $('cart-title').setAttribute('tabindex', '-1');
    $('cart-title').focus({preventScroll:true});
    return;
  }
  if ($('cart-sheet').open) return;
  $('cart-sheet-body').append($('cart'));
  $('cart-sheet').showModal();
  $('close-cart').focus();
}
$('open-cart').addEventListener('click', openCart);
$('menu-cart').addEventListener('click', openCart);
$('venue-cart').addEventListener('click', openCart);
$('close-cart').addEventListener('click', () => $('cart-sheet').close());
$('cart-sheet').addEventListener('close', syncCartLocation);
mobile.addEventListener('change', event => { if (!event.matches && $('cart-sheet').open) $('cart-sheet').close(); });
for (const button of document.querySelectorAll('[data-prompt]')) {
  button.addEventListener('click', () => draftMessage(button.dataset.prompt));
}
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let reading = null;
function stopReading() {
  const previous = reading;
  reading = null;
  if (!previous) return;
  previous.button.textContent = 'Listen';
  previous.button.setAttribute('aria-pressed','false');
  try { window.speechSynthesis.cancel(); } catch {}
}
function addListen(reply, text) {
  if (typeof text !== 'string' || !text.trim() || !window.speechSynthesis || !window.SpeechSynthesisUtterance) return;
  const listen = button('Listen', 'ghost listen-button', () => {
    const same = reading?.button === listen;
    stopReading();
    if (same) return;
    try {
      const utterance = new window.SpeechSynthesisUtterance(text);
      const record = { utterance, button:listen };
      utterance.lang = 'en-IN';
      const finish = failed => {
        if (reading !== record) return;
        reading = null;
        listen.textContent = 'Listen';
        listen.setAttribute('aria-pressed','false');
        if (failed) voiceNotice('Read-aloud wasn’t available. You can read Genie’s message in the chat.');
      };
      utterance.onend = () => finish(false);
      utterance.onerror = () => finish(true);
      reading = record;
      listen.textContent = 'Stop listening';
      listen.setAttribute('aria-pressed','true');
      window.speechSynthesis.speak(utterance);
    } catch { stopReading(); voiceNotice('Read-aloud wasn’t available in this browser.'); }
  });
  listen.setAttribute('aria-pressed','false');
  listen.title = 'Read this Genie reply aloud using your browser';
  reply.append(listen);
}
let recognition;
function stopVoice() {
  const session = recognition;
  recognition = null;
  try { session?.abort(); } catch {}
  $('voice').setAttribute('aria-pressed','false');
  $('voice').setAttribute('aria-label','Dictate a message');
}
window.addEventListener?.('pagehide', () => { stopVoice(); stopReading(); });
document.addEventListener?.('visibilitychange', () => {
  if (!document.hidden) return;
  if (recognition) { stopVoice(); voiceNotice('Dictation stopped when this tab became inactive.'); }
  stopReading();
});
function voiceNotice(text) { $('voice-status').textContent = text; }
$('voice').addEventListener('click', () => {
  if (recognition) { try { recognition.stop(); } catch {} return; }
  if (!SpeechRecognition) { voiceNotice('Voice input isn’t available in this browser. You can still type.'); return; }
  stopReading();
  const session = new SpeechRecognition();
  const version = accountVersion;
  session.lang = 'en-IN';
  session.continuous = false;
  session.interimResults = false;
  session.onresult = event => {
    if (version !== accountVersion || recognition !== session) return;
    const words = event.results[event.resultIndex]?.[0]?.transcript?.trim();
    if (!words) return;
    const draft = [dom.input.value.trim(), words].filter(Boolean).join(' ').slice(0,1200);
    draftMessage(draft);
    voiceNotice('Transcript added. Review it, then tap Send.');
  };
  session.onerror = event => {
    if (version !== accountVersion || recognition !== session) return;
    voiceNotice(event.error === 'not-allowed' || event.error === 'service-not-allowed'
      ? 'Microphone access wasn’t allowed. You can type instead.'
      : 'Voice input didn’t finish. Try again or type your request.');
  };
  session.onend = () => {
    if (recognition !== session) return;
    recognition = null;
    $('voice').setAttribute('aria-pressed','false');
    $('voice').setAttribute('aria-label','Dictate a message');
    if ($('voice-status').textContent.startsWith('Listening')) voiceNotice('No words captured. Try again or type your request.');
  };
  try {
    recognition = session;
    session.start();
    $('voice').setAttribute('aria-pressed','true');
    $('voice').setAttribute('aria-label','Stop dictation');
    voiceNotice('Listening using your browser’s speech service. Tap the mic again to stop.');
  } catch { stopVoice(); voiceNotice('Couldn’t start voice input. You can still type.'); }
});
for (const img of document.querySelectorAll('.discovery-card img')) {
  const failed = () => { img.hidden = true; };
  img.addEventListener('error', failed);
  if (img.complete && !img.naturalWidth) failed();
}
dom.account.addEventListener('click', async () => {
  if (leaving) return;
  if (!profile) { openAuth(); return; }
  const version = accountVersion;
  leaving = true;
  pauseTracking(tracking);
  dom.account.disabled = true;
  try {
    await api('auth/logout', 'POST', {});
    if (version === accountVersion) clearAccount('You’re signed out. Sign back in to keep ordering.');
    accountChanges?.postMessage('session-changed');
  } catch (e) {
    if (version !== accountVersion) return;
    if (e.status === 401) {
      clearAccount('Your session ended. Sign in to continue.');
      accountChanges?.postMessage('session-changed');
    } else bubble('error', e.message);
  } finally {
    leaving = false;
    dom.account.disabled = false;
    if (tracking) resumeTracking(tracking);
  }
});
function clearDemoCredentials() {
  $('demo-credentials').hidden = true;
  $('demo-email').textContent = '';
  $('demo-password').textContent = '';
  $('demo-password').hidden = false;
  $('demo-toggle-password').textContent = 'Hide password';
  $('demo-copy-status').textContent = '';
}
function randomHex(length) {
  return Array.from(window.crypto.getRandomValues(new Uint8Array(length)), n => n.toString(16).padStart(2,'0')).join('');
}
$('demo-account').addEventListener('click', () => {
  if ($('auth-submit').disabled) return;
  try {
    const email = 'twiggy-demo-' + randomHex(12) + '@example.test';
    const password = 'Twiggy!' + randomHex(16);
    setMode('signup');
    const fields = dom.form.elements;
    const cities = Array.from($('cities').options, option => option.value);
    fields.email.value = email;
    fields.password.value = password;
    fields.city.value = cities.find(city => city.toLowerCase() === 'bengaluru') || cities[0] || 'Bengaluru';
    fields.address.value = '1 Demo Street';
    fields.diet.value = 'veg';
    fields.allergens.value = '';
    fields.budget.value = '500';
    $('demo-email').textContent = email;
    $('demo-password').textContent = password;
    $('demo-credentials').hidden = false;
    $('demo-copy-status').textContent = 'Example details are filled in. Select Create account to sign in.';
  } catch { $('demo-copy-status').textContent = 'Couldn’t generate credentials. You can create an account manually.'; }
});
$('demo-copy').addEventListener('click', async () => {
  if ($('demo-credentials').hidden) return;
  const version = accountVersion;
  const text = 'Email: ' + $('demo-email').textContent + '\nPassword: ' + $('demo-password').textContent;
  try {
    await navigator.clipboard.writeText(text);
    if (version === accountVersion && !$('demo-credentials').hidden) $('demo-copy-status').textContent = 'Credentials copied. Keep them private.';
  } catch {
    if (version === accountVersion && !$('demo-credentials').hidden) $('demo-copy-status').textContent = 'Clipboard unavailable. You can select and copy the details.';
  }
});
$('demo-toggle-password').addEventListener('click', () => {
  $('demo-password').hidden = !$('demo-password').hidden;
  $('demo-toggle-password').textContent = $('demo-password').hidden ? 'Show password' : 'Hide password';
});
for (const name of ['email','password']) {
  dom.form.elements.namedItem(name).addEventListener('input', clearDemoCredentials);
}
function authBusy(busy) {
  for (const id of ['auth-submit','auth-mode','close-auth','demo-account']) $(id).disabled = busy;
  if (busy) dom.form.setAttribute('aria-busy','true');
  else dom.form.removeAttribute('aria-busy');
}
dom.account.textContent = 'Sign in';
dom.account.disabled = false;
$('auth-mode').addEventListener('click', () => setMode(mode === 'login' ? 'signup' : 'login'));
$('close-auth').addEventListener('click', () => dom.auth.close());
dom.auth.addEventListener('cancel', event => { if ($('auth-submit').disabled) event.preventDefault(); });
dom.auth.addEventListener('close', () => {
  dom.form.reset();
  clearDemoCredentials();
});
dom.form.addEventListener('submit', async e => {
  e.preventDefault();
  if ($('auth-submit').disabled) return;
  dom.error.textContent = '';
  const data = Object.fromEntries(new FormData(dom.form));
  if (mode === 'signup') {
    data.allergens = data.allergens.split(',').map(x => x.trim()).filter(Boolean);
    data.budget = Number(data.budget);
  }
  authBusy(true);
  clearDemoCredentials();
  try {
    let result = await api('auth/' + mode, 'POST', data);
    if (!result.profile) result = await api('session');
    if (!result.profile) throw new Error('Your session wasn’t restored. Try signing in.');
    stopVoice();
    stopReading();
    voiceNotice('');
    account(result.profile);
    accountChanges?.postMessage('session-changed');
    if (result.cart) renderCart(result.cart, result.preview);
    dom.auth.close();
    if (queuedDraft) { dom.input.value = queuedDraft; queuedDraft = ''; }
    dom.input.focus();
  } catch (e) { dom.error.textContent = e.message; }
  finally { authBusy(false); }
});
$('refresh-order').addEventListener('click', async () => {
  if (!currentOrder) return;
  const version = accountVersion, id = currentOrder;
  try {
    const result = await api('orders/' + encodeURIComponent(id));
    if (accountVersion === version && id === currentOrder) renderOrder(result.order);
  } catch (e) { if (accountVersion === version && id === currentOrder) $('order-state').textContent = e.message; }
});
function bootstrapAccount() {
  const version = accountVersion;
  api('session').then(r => {
    if (r.profile && !profile && accountVersion === version) {
      account(r.profile);
      if (r.cart) renderCart(r.cart, r.preview);
    }
  }).catch(() => {}).finally(() => {
    if (!readyCatalogue) { readyCatalogue = true; showScreen(true); }
  });
}
window.addEventListener?.('pagehide', event => {
  stopTracking();
  if (event.persisted && profile) clearAccount('Your previous chat was cleared. Continue with this browser session.');
});
window.addEventListener?.('pageshow', event => {
  if (!event.persisted) return;
  if (profile) clearAccount('Your previous chat was cleared. Continue with this browser session.');
  bootstrapAccount();
});
showScreen();
bootstrapAccount();
api('catalog/cities').then(r => {
  for (const option of (r.cities || [])) {
    const name = typeof option === 'string' ? option : option?.name;
    if (!name) continue;
    const node = document.createElement('option');
    node.value = name;
    $('cities').append(node);
    if (!Array.from($('guest-city').options).some(option => option.value === name)) {
      const city = document.createElement('option');
      city.value = name; city.textContent = name;
      $('guest-city').append(city);
    }
  }
}).catch(() => {});
