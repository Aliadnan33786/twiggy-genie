import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const read = async name => JSON.parse(await readFile(new URL(`../data/${name}.json`, import.meta.url), 'utf8'));
const [dishes, restaurants] = await Promise.all(['dishes', 'restaurants'].map(read));
const base = process.env.BASE_URL || 'http://localhost:3000';
const opened = new Set(restaurants.filter(r => r.city === 'Bengaluru' && r.is_open).map(r => r.id));
const safe = dishes.find(d => opened.has(d.restaurant_id) && d.veg_type === 'veg' && !d.allergens.includes('peanut') && d.price > 210 && d.price < 400);
const unsafe = dishes.find(d => opened.has(d.restaurant_id) && d.veg_type === 'veg' && d.allergens.includes('peanut') && d.price < 400);
assert.ok(safe && unsafe, 'Missing Bengaluru smoke fixtures in seed.');
const profile = { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 5000 };
const url = new URL('/mcp', base);
const tools = ['search_restaurants','get_menu','add_to_cart','view_cart','preview_order','place_order','track_order','cancel_order'];
const clients = [];

async function auth(body) {
  const response = await fetch(new URL('/api/eval/token', base), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000)
  });
  assert.equal(response.ok, true, `Eval token HTTP ${response.status}`);
  const { token } = await response.json();
  assert.ok(typeof token === 'string' && token.length);
  return token;
}
async function connect(token) {
  const client = new Client({ name: 'twiggy-smoke', version: '1.0.0' });
  clients.push(client);
  await client.connect(new StreamableHTTPClientTransport(url, {
    requestInit: { headers: token ? { authorization: `Bearer ${token}` } : {} }
  }));
  return client;
}
async function invoke(client, name, args = {}) {
  const response = await client.callTool({ name, arguments: args });
  let decoded = response.structuredContent;
  if (!decoded || typeof decoded !== 'object') {
    const message = response.content?.find(c => c.type === 'text')?.text;
    try { decoded = JSON.parse(message); } catch { decoded = { message }; }
  }
  return { fail: response.isError || decoded.ok === false || Boolean(decoded.error), data: decoded.result ?? decoded.data ?? decoded };
}
async function success(client, name, args) {
  const { fail, data } = await invoke(client, name, args);
  assert.equal(Boolean(fail), false, `${name}: ${JSON.stringify(data)}`);
  return data;
}
async function reject(client, name, args) {
  const { fail, data } = await invoke(client, name, args);
  assert.equal(Boolean(fail), true, `Expected ${name} to reject: ${JSON.stringify(data)}`);
}
const items = cart => (cart.cart ?? cart).items;
const confirmation = preview => preview.confirmation_id ?? preview.confirmationId;
const orderId = placed => placed.order?.id ?? placed.id ?? placed.order_id;
const isReconfirm = result => result.reconfirm_required === true || result.status === 'RECONFIRM_REQUIRED' || result.code === 'RECONFIRM_REQUIRED';
function ok(message) { console.log(`✓ ${message}`); }

try {
  const unauthenticated = await fetch(url, {
    method: 'POST', signal: AbortSignal.timeout(15000),
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'twiggy-smoke', version: '1.0.0' } } })
  });
  assert.equal(unauthenticated.status, 401, 'MCP initialize without credentials must return 401.');
  ok('MCP requires bearer auth');
  const aToken = await auth(profile);
  const bToken = await auth(profile);
  assert.notEqual(aToken, bToken);
  const a = await connect(aToken);
  const b = await connect(bToken);
  const toolList = (await a.listTools()).tools;
  const toolNames = toolList.map(t => t.name);
  for (const required of tools) {
    assert.ok(toolNames.includes(required), `Missing MCP tool ${required}`);
    const data = toolList.find(t => t.name === required)?.outputSchema?.properties?.data;
    assert.ok(data && (data.properties || data.anyOf || data.oneOf), `Missing typed output for ${required}`);
  }
  const menu = await success(a, 'get_menu', { restaurant_id: safe.restaurant_id });
  assert.ok(JSON.stringify(menu).includes(safe.id), 'Menu missing seeded dish.');
  ok('Official SDK handshake, tool list, seeded menu');
  const injectionFixture = await success(a, 'get_menu', {restaurant_id:'R007'});
  assert.equal(injectionFixture.restaurant.name,'Dosa Junction 7');
  assert(!('description' in injectionFixture.restaurant),'Hostile source description must not reach MCP clients');
  assert(injectionFixture.dishes.length > 0 && injectionFixture.dishes.every(d=>d.veg_type==='veg'&&!d.allergens.includes('peanut')));
  ok('Known hostile catalogue description omitted; safe menu still accessible');
  
  const unsafeAttempt = await invoke(a, 'add_to_cart', { dish_id: unsafe.id, quantity: 1 });
  assert.ok(unsafeAttempt.fail, 'Adding a prohibited allergen should return an error.');
  assert.equal(items(await success(a, 'view_cart')).length, 0);
  await reject(a, 'place_order', { confirmation_id: 'invalid' });
  await success(a, 'add_to_cart', { dish_id: safe.id, quantity: 1 });
  assert.equal(items(await success(b, 'view_cart')).length, 0);
  assert.equal(items(await success(a, 'view_cart')).length, 1);
  ok('Allergen is blocked without mutation; same-profile users cannot share cart state');

  const preview1 = await success(a, 'preview_order');
  assert.ok(confirmation(preview1), 'Preview has no confirmation ID.');
  await reject(b, 'place_order', { confirmation_id: confirmation(preview1) });
  await success(a, 'add_to_cart', { dish_id: safe.id, quantity: 1 });
  await reject(a, 'place_order', { confirmation_id: confirmation(preview1) });
  const preview2 = await success(a, 'preview_order');
  const id2 = confirmation(preview2);
  assert.ok(id2 && id2 !== confirmation(preview1));
  const placed = await success(a, 'place_order', { confirmation_id: id2 });
  assert.ok(orderId(placed));
  await reject(a, 'place_order', { confirmation_id: id2 });
  const tracked = await success(a, 'track_order', { order_id: orderId(placed) });
  assert.ok(['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED'].includes(tracked.order?.status ?? tracked.status));
  await reject(b, 'track_order', { order_id: orderId(placed) });
  ok('Confirmation is user-bound, invalidated by edits, and strictly single use; tracking stays isolated');

  const c = await connect(await auth(profile));
  await success(c, 'add_to_cart', { dish_id: safe.id, quantity: 10 });
  const highPreview = await success(c, 'preview_order');
  assert.ok((highPreview.total ?? highPreview.cart?.total) > 2000);
  const first = await invoke(c, 'place_order', { confirmation_id: confirmation(highPreview) });
  assert.ok(isReconfirm(first.data), `First high-value confirmation should request reconfirmation: ${JSON.stringify(first.data)}`);
  assert.equal(orderId(first.data), undefined);
  const nextId = confirmation(first.data);
  assert.ok(nextId && nextId !== confirmation(highPreview));
  const highOrder = await success(c, 'place_order', { confirmation_id: nextId });
  assert.ok(orderId(highOrder));
  ok('Orders over ₹2,000 require a fresh second confirmation');

} finally {
  await Promise.allSettled(clients.map(client => client.close()));
}
