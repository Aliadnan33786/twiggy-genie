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
let accountVersion = 0;
let tracker = 0, lastStatus = null;
function stopTracking() { clearTimeout(tracker); tracker = 0; }
const el = (tag, classes, content) => {
  const node = document.createElement(tag);
  if (classes) node.className = classes;
  if (content != null) node.textContent = String(content);
  return node;
};
const isNumber = v => v !== null && v !== '' && v !== undefined && Number.isFinite(Number(v));
const currency = v => isNumber(v) ? money.format(Number(v)) : null;
async function api(route, method = 'GET', data) {
  const r = await fetch(path + route, {
    method, credentials: 'same-origin',
    ...(data === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
  });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(json.error?.message || (typeof json.error === 'string' && json.error) || json.message || 'Something didn’t work. Please try again.'), { status: r.status });
  return json;
}
async function chatRequest(message, onDelta, onTool) {
  const r = await fetch(path + 'chat', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream, application/json' },
    body: JSON.stringify({ message })
  });
  if (!r.ok || !r.headers.get('Content-Type')?.includes('text/event-stream') || !r.body) {
    const json = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(json.error?.message || (typeof json.error === 'string' && json.error) || json.message || 'Something didn’t work. Please try again.'), { status: r.status });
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
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const chunks = buffer.split(/\r?\n\r?\n/);
      buffer = chunks.pop();
      for (const chunk of chunks) event(chunk);
    }
    if (buffer.trim()) event(buffer);
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  if (!final) throw new Error('The reply ended early. Please try again.');
  return final;
}
function account(p) {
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
    stopTracking(); lastStatus = null;
    if ($('support').open) $('support').close();
  }
  void loadHistory();
}
function setMode(next) {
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
function moveToLatest() {
  dom.messages.scrollTop = dom.messages.scrollHeight;
}
function bubble(kind, value) {
  const b = el('article', 'bubble ' + kind);
  b.append(el('span', null, kind === 'you' ? 'YOU' : kind === 'error' ? 'NOT SENT' : 'GENIE'), el('p', null, value));
  dom.messages.append(b);
  moveToLatest();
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
    list.append(el('li', null, String(name).replaceAll('_', ' ')));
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
    const details = el('div', 'rec-meta');
    details.append(el('span', 'rec-price', currency(item.total) + ' incl. fees'));
    if (isNumber(item.eta_minutes)) details.append(el('span', null, item.eta_minutes + ' min'));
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
function renderCart(cart, preview) {
  const rows = cart?.items || cart?.lines || (Array.isArray(cart) ? cart : []);
  dom.cart.replaceChildren();
  const indicator = $('dock-cart-total');
  indicator.textContent = rows.length ? '· ' + (currency(cart?.total ?? preview?.total) || rows.length) : '';
  if (!rows.length) { dom.cart.append(el('p', 'empty', 'Nothing in your cart yet.'), el('p', 'cart-empty-note', 'Once you pick a dish, you’ll see the food, fees, and total here.')); return; }
  const ul = el('ul', 'cart-list');
  for (const item of rows) {
    const quantity = item.quantity ?? item.qty ?? 1;
    const name = item.name || item.dishName || item.dish_name || item.dish?.name || item.item?.name || 'Menu item';
    const total = currency(item.lineTotal ?? item.line_total ?? item.subtotal ?? (isNumber(item.price ?? item.unitPrice) ? Number(item.price ?? item.unitPrice) * quantity : null));
    ul.append(el('li', null, quantity + ' × ' + name + (total ? ' · ' + total : '')));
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
}
const orderId = order => order?.id || order?.order_id || order?.orderId;
const orderStatus = order => String(order?.status || order?.state || '').toLowerCase().replaceAll('_', ' ');
const displayStatus = status => status ? status[0].toUpperCase() + status.slice(1) : 'Status unavailable';
function draftMessage(text) {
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
let historyFetch = 0;
async function loadHistory() {
  const section = $('order-history'), list = $('history-list');
  if (!profile) {
    historyFetch++;
    section.hidden = true;
    list.replaceChildren();
    return;
  }
  const sequence = ++historyFetch, version = accountVersion;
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
    if (sequence === historyFetch && version === accountVersion) $('history-refresh').disabled = false;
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

function renderOrder(order) {
  if (!order) return;
  const newId = order.id || order.order_id || order.orderId || currentOrder;
  if (newId !== currentOrder) lastStatus = null;
  currentOrder = newId;
  const status = orderStatus(order) || 'placed';
  $('order-card').hidden = false;
  $('order-state').textContent = displayStatus(status);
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
  if (lastStatus !== status && ['delivered','cancelled'].includes(status)) void loadHistory();
  lastStatus = status;
  stopTracking();
  if (profile && currentOrder && !['delivered','cancelled'].includes(status)) {
    const version = accountVersion, id = currentOrder;
    tracker = setTimeout(async () => {
      if (version !== accountVersion || id !== currentOrder || !profile) return;
      try {
        const r = await api('orders/' + encodeURIComponent(id));
        if (version === accountVersion && id === currentOrder && r.order) {
          const next = String(r.order.status || '').toLowerCase().replaceAll('_',' ');
          if (next && next !== lastStatus) bubble('genie', 'Order update: ' + next + '.');
          renderOrder(r.order);
        }
      } catch { /* The manual refresh remains available after a network error. */ }
    }, 5000);
  }
}
async function submitChat(message) {
  if (dom.send.disabled) return;
  if (!profile) { queuedDraft = message; openAuth(); return; }
  const version = accountVersion;
  for (const button of dom.messages.querySelectorAll('.rec-card')) button.disabled = true;
  dom.input.value = '';
  dom.send.disabled = true;
  dom.messages.setAttribute('aria-busy', 'true');
  bubble('you', message);
  const pending = bubble('genie pending', 'Checking your request…');
  try {
    let partial = '';
    const result = await chatRequest(message, delta => {
      if (version !== accountVersion || !delta) return;
      partial += delta;
      pending.querySelector('p').textContent = partial;
      moveToLatest();
    }, tool => {
      if (version !== accountVersion || partial) return;
      const name = String(tool?.name || tool?.tool || '').replaceAll('_', ' ');
      if (name) pending.querySelector('p').textContent = 'Genie: ' + name + '…';
    });
    if (version !== accountVersion) return;
    pending.remove();
    const reply = bubble('genie', result.reply || 'No reply yet.');
    recommendationCards(reply, result.suggestions);
    traceDetail(reply, result.trace);
    addListen(reply, result.reply);
    if ('cart' in result) renderCart(result.cart, result.preview);
    if (result.order) { renderOrder(result.order); void loadHistory(); }
    if (result.preview) {
      const review = el('button', 'button ghost review-link', 'Review cart and total');
      review.type = 'button';
      review.addEventListener('click', openCart);
      reply.append(review);
      moveToLatest();
    }
  } catch (e) {
    pending.remove();
    if (version !== accountVersion) return;
    if (e.status === 401) {
      account(null);
      queuedDraft = message;
      openAuth();
    }
    bubble('error', e.message);
    dom.input.value = message;
  } finally {
    dom.send.disabled = false;
    dom.messages.removeAttribute('aria-busy');
    for (const button of dom.cart.querySelectorAll('.confirmation-actions button')) button.disabled = false;
    moveToLatest();
  }
}
$('chat-form').addEventListener('submit', e => {
  e.preventDefault();
  const msg = dom.input.value.trim();
  if (msg) void submitChat(msg);
});
const mobile = window.matchMedia('(max-width: 650px)');
function openCart() {
  if (!mobile.matches) {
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
$('close-cart').addEventListener('click', () => $('cart-sheet').close());
$('cart-sheet').addEventListener('close', () => $('cart-home').append($('cart')));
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
    if (version !== accountVersion) return;
    const words = event.results[event.resultIndex]?.[0]?.transcript?.trim();
    if (!words) return;
    const draft = [dom.input.value.trim(), words].filter(Boolean).join(' ').slice(0,1200);
    draftMessage(draft);
    voiceNotice('Transcript added. Review it, then tap Send.');
  };
  session.onerror = event => {
    if (version !== accountVersion) return;
    voiceNotice(event.error === 'not-allowed' || event.error === 'service-not-allowed'
      ? 'Microphone access wasn’t allowed. You can type instead.'
      : 'Voice input didn’t finish. Try again or type your request.');
  };
  session.onend = () => {
    recognition = null;
    $('voice').setAttribute('aria-pressed','false');
    $('voice').setAttribute('aria-label','Dictate a message');
    if ($('voice-status').textContent.startsWith('Listening')) voiceNotice('No words captured. Try again or type your request.');
  };
  try {
    session.start();
    recognition = session;
    $('voice').setAttribute('aria-pressed','true');
    $('voice').setAttribute('aria-label','Stop dictation');
    voiceNotice('Listening using your browser’s speech service. Tap the mic again to stop.');
  } catch { voiceNotice('Couldn’t start voice input. You can still type.'); }
});
for (const img of document.querySelectorAll('.discovery-card img')) {
  const failed = () => { img.hidden = true; };
  img.addEventListener('error', failed);
  if (img.complete && !img.naturalWidth) failed();
}
dom.account.addEventListener('click', async () => {
  if (!profile) { openAuth(); return; }
  try {
    await api('auth/logout', 'POST', {});
    recognition?.abort();
    stopReading();
    voiceNotice('');
    account(null);
    currentOrder = null;
    queuedDraft = '';
    dom.input.value = '';
    dom.messages.replaceChildren();
    bubble('genie', 'You’re signed out. Sign back in to keep ordering.');
    $('order-card').hidden = true;
    renderCart();
  } catch (e) { bubble('error', e.message); }
});
$('auth-mode').addEventListener('click', () => setMode(mode === 'login' ? 'signup' : 'login'));
$('close-auth').addEventListener('click', () => dom.auth.close());
dom.auth.addEventListener('close', () => dom.form.elements.password.value = '');
dom.form.addEventListener('submit', async e => {
  e.preventDefault();
  dom.error.textContent = '';
  const data = Object.fromEntries(new FormData(dom.form));
  if (mode === 'signup') {
    data.allergens = data.allergens.split(',').map(x => x.trim()).filter(Boolean);
    data.budget = Number(data.budget);
  }
  $('auth-submit').disabled = true;
  try {
    let result = await api('auth/' + mode, 'POST', data);
    if (!result.profile) result = await api('session');
    if (!result.profile) throw new Error('Your session wasn’t restored. Try signing in.');
    account(result.profile);
    if (result.cart) renderCart(result.cart, result.preview);
    dom.auth.close();
    if (queuedDraft) { dom.input.value = queuedDraft; queuedDraft = ''; }
    dom.input.focus();
  } catch (e) { dom.error.textContent = e.message; }
  finally { $('auth-submit').disabled = false; }
});
$('refresh-order').addEventListener('click', async () => {
  if (!currentOrder) return;
  const version = accountVersion;
  try {
    const result = await api('orders/' + encodeURIComponent(currentOrder));
    if (accountVersion === version) renderOrder(result.order);
  } catch (e) { if (accountVersion === version) $('order-state').textContent = e.message; }
});
api('session').then(r => {
  if (r.profile && !profile && accountVersion === 0) {
    account(r.profile);
    if (r.cart) renderCart(r.cart, r.preview);
  }
}).catch(() => {});
api('catalog/cities').then(r => {
  for (const option of (r.cities || [])) {
    const name = typeof option === 'string' ? option : option?.name;
    if (!name) continue;
    const node = document.createElement('option');
    node.value = name;
    $('cities').append(node);
  }
}).catch(() => {});
