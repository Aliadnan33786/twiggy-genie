// Optional browser dependency: npm install --no-save playwright-core.
// CHROMIUM_EXECUTABLE=/path/to/chromium node scripts/owner-insights-smoke.mjs
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright-core');
const snapshot = JSON.parse(await readFile(new URL('../public/owner-insights-data.json', import.meta.url), 'utf8'));
for (const key of ['DATABASE_URL', 'LLM_API_KEY', 'GROQ_API_KEY', 'LLM_MODEL', 'VERCEL', 'VERCEL_URL']) delete process.env[key];
process.env.NODE_ENV = 'test';
process.env.TWIGGY_DB_PATH = ':memory:';
const { default: app } = await import('../server.js');
const server = app.listen(0, '127.0.0.1');
await once(server, 'listening');
const base = 'http://127.0.0.1:' + server.address().port;
let browser;
try {
  browser = await chromium.launch({
    headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'],
    ...(process.env.CHROMIUM_EXECUTABLE ? { executablePath: process.env.CHROMIUM_EXECUTABLE } : {}),
  });
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(10000);
  const errors = [], requests = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', e => { if (e.type() === 'error') errors.push(e.text()); });
  page.on('request', request => requests.push({ url: request.url(), method: request.method() }));
  await page.goto(base + '/owner-insights.html');
  await page.locator('#dashboard').waitFor();
  assert.equal(await page.getByRole('heading', {name:'Owner insights.'}).count(), 1);
  assert.equal(await page.locator('#city-table tr').count(), snapshot.cities.length);
  assert.equal(await page.locator('#coverage-metrics .metric-value').first().textContent(), snapshot.all.open + '/' + snapshot.all.restaurants);
  assert.match(await page.locator('#test-words').textContent(), /unverified cases are not counted as successes/);
  assert.equal(await page.locator('#test-metrics .metric-value').first().textContent(), snapshot.synthetic.intents.counts.pass + '/' + snapshot.synthetic.intents.attempted);
  assert.equal(await page.locator('a.go-app').getAttribute('href'), '/');
  const chennai = snapshot.cities.find(city => city.city === 'Chennai');
  await page.locator('#city').selectOption(chennai.city);
  assert.equal(await page.locator('#coverage-metrics .metric-value').first().textContent(), chennai.open + '/' + chennai.restaurants);
  assert.equal(await page.locator('#city-table tr.is-selected th').textContent(), chennai.city);
  assert.match(await page.locator('#signal-scope').textContent(), /^Chennai/);
  const cityButton = page.getByRole('button', { name: new RegExp('^' + chennai.city + ':') });
  assert.equal(await cityButton.getAttribute('aria-pressed'), 'true');
  await cityButton.click();
  assert.equal(await page.locator('#city').inputValue(), '');
  assert.equal(await cityButton.getAttribute('aria-pressed'), 'false');
  await page.locator('#allergen').selectOption('dairy');
  assert.match(await page.locator('#allergen-result').textContent(), /no dairy match/);
  const layout=[];
  for (const width of [1366, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const metrics = await page.evaluate(() => ({
      width: innerWidth,
      content: document.documentElement.scrollWidth,
      columns: getComputedStyle(document.querySelector('.metric-grid')).gridTemplateColumns.split(' ').length,
      tableScrollable: document.querySelector('.table-wrap').scrollWidth > document.querySelector('.table-wrap').clientWidth,
    }));
    assert.equal(metrics.content, width, 'No viewport overflow');
    assert.equal(metrics.columns, width >= 661 ? 4 : 2);
    if (width < 661) assert(metrics.tableScrollable, 'Wide comparison scrolls inside its container');
    layout.push(metrics);
    if (process.env.SMOKE_SCREENSHOTS) {
      await page.screenshot({ path: process.env.SMOKE_SCREENSHOTS + '/owner-insights-' + width + '.png', fullPage: true });
      if (width === 1366) await page.screenshot({ path: process.env.SMOKE_SCREENSHOTS + '/owner-insights-preview.png' });
    }
  }
  assert.deepEqual(errors, []);
  assert(requests.length > 3);
  assert(requests.every(({url, method}) => url.startsWith(base + '/') && method === 'GET' && !url.startsWith(base + '/api/')));
  console.log(JSON.stringify({layout, catalogue:true, cityFilter:true, allergenFilter:true, syntheticScopeLabel:true, readOnlyRequests:requests.length, errors}));
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
}
