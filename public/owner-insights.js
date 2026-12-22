'use strict';

const find = id => document.getElementById(id);
const fmt = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });
const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat('en-IN', { style: 'percent', maximumFractionDigits: 1 });
const names = { dairy: 'Dairy', egg: 'Egg', gluten: 'Gluten', peanut: 'Peanut', shellfish: 'Shellfish', soy: 'Soy', tree_nut: 'Tree nut' };
const matches = (value, units, printer = fmt) => value === null ? 'Not available' : printer.format(value) + units;
const number = value => fmt.format(value);

function el(tag, content = null, className = null) {
  const n = document.createElement(tag);
  if (content !== null) n.textContent = content;
  if (className) n.className = className;
  return n;
}
function metric(value, title, caption) {
  const card = el('article', null, 'metric');
  card.append(el('strong', value, 'metric-value'), el('h3', title, 'metric-title'), el('p', caption, 'metric-caption'));
  return card;
}
function meter(value, max, label) {
  const item = el('meter');
  item.min = 0;
  item.max = Math.max(max, 1);
  item.value = value;
  item.setAttribute('aria-label', label);
  return item;
}
function option(value, text) {
  const o = el('option', text);
  o.value = value;
  return o;
}
function tableCell(tag, value) { return el(tag, value); }
function signal(i, title, text) {
  const row = el('div', null, 'signal'), index = el('span', '0' + i, 'signal-index'), copy = el('div');
  index.setAttribute('aria-hidden', 'true');
  copy.append(el('strong', title), el('p', text));
  row.append(index, copy);
  return row;
}
function updateAllergens(data) {
  const selected = data.cities.find(x => x.city === find('city').value) || data.all;
  const key = find('allergen').value;
  const label = names[key] || key;
  const sub = selected.openMenu;
  const count = sub.noDeclared[key] ?? 0;
  const result = find('allergen-result');
  result.replaceChildren(el('strong', number(count) + ' of ' + number(sub.dishes)), document.createTextNode(' open dishes have a recorded allergen list with no ' + label.toLowerCase() + ' match.'));
  if (sub.allergenTagsMissing > 0) {
    result.append(document.createTextNode(' ' + number(sub.allergenTagsMissing) + ' missing lists excluded from the count.'));
  }
}
function drawScope(data) {
  const city = find('city').value;
  const scope = data.cities.find(x => x.city === city) || data.all;
  const title = city || 'All cities';
  const menus = scope.openMenu;
  find('scope-total').textContent = title + ': ' + number(scope.open) + ' seed-open restaurants and ' + number(menus.dishes) + ' open dishes.';
  find('coverage-metrics').replaceChildren(
    metric(number(scope.open) + '/' + number(scope.restaurants), 'Restaurants open', number(scope.closed) + ' marked closed in the seed'),
    metric(number(menus.dishes), 'Dishes on open menus', number(scope.menu.dishes) + ' dishes in full catalogue'),
    metric(matches(menus.medianPrice, '', rupees), 'Median menu price', 'Open dishes, before fees'),
    metric(matches(menus.medianPrepMinutes, ' min'), 'Median prep time', 'Open dishes, not delivery ETA'),
  );
  find('city-list').replaceChildren(...data.cities.map(row => {
    const button = el('button', null, 'city-row');
    button.type = 'button';
    button.setAttribute('aria-pressed', String(city === row.city));
    button.setAttribute('aria-label', row.city + ': ' + row.open + ' of ' + row.restaurants + ' restaurants open; filter by this city');
    button.addEventListener('click', () => {
      find('city').value = city === row.city ? '' : row.city;
      drawScope(data);
      // Reused display is rebuilt after selection; restore keyboard focus.
      [...find('city-list').children].find(node => node.firstChild?.textContent === row.city)?.focus();
    });
    button.append(el('span', row.city), meter(row.open, row.restaurants, 'Open restaurants'), el('small', row.open + '/' + row.restaurants + ' open'));
    return button;
  }));
  find('city-table').replaceChildren(...data.cities.map(row => {
    const tr = el('tr', null, row.city === city ? 'is-selected' : null);
    const heading = tableCell('th', row.city);
    heading.scope = 'row';
    tr.append(heading, ...[
      row.open + ' / ' + row.restaurants, row.closed, row.openCuisines, number(row.openMenu.dishes),
      matches(row.openMenu.medianPrice, '', rupees), matches(row.openMenu.medianPrepMinutes, ' min'),
    ].map(x => tableCell('td', x)));
    return tr;
  }));

  const sorted = [...scope.categories].sort((a, b) => b.openDishes - a.openDishes || a.label.localeCompare(b.label, 'en'));
  const peak = sorted[0]?.openDishes ?? 0;
  find('cuisines').replaceChildren(...sorted.map(c => {
    const row = el('div', null, 'rank-row');
    row.append(
      el('strong', c.label),
      meter(c.openDishes, peak, c.label + ' open dishes'),
      el('small', number(c.openDishes) + ' / ' + number(c.dishes) + ' dishes'),
    );
    return row;
  }));
  find('diet-list').replaceChildren(...[
    ['veg', 'Vegetarian'], ['jain', 'Jain'], ['eggetarian', 'Eggetarian'],
  ].map(([id, label]) => {
    const node = el('div', null, 'diet-cell');
    node.append(el('strong', number(menus.diet[id])), el('small', label));
    return node;
  }));
  updateAllergens(data);

  const fewest = sorted.filter(c => c.openDishes > 0).sort((a, b) => a.openDishes - b.openDishes || a.label.localeCompare(b.label, 'en'))[0];
  const missing = data.all.categories.filter(ent => !scope.categories.some(c => c.label === ent.label && c.open > 0)).map(c => c.label).sort();
  const availabilityRatio = Math.min(...data.cities.map(c => c.open / c.restaurants));
  const lowCities = data.cities.filter(c => c.open / c.restaurants === availabilityRatio).map(c => c.city);
  find('signal-scope').textContent = title + ' · Seed observations to validate with demand data.';
  find('signals').replaceChildren(
    city
      ? signal(1, 'Check offline coverage', scope.closed + ' of ' + scope.restaurants + ' restaurants are marked closed. Confirm partner hours before interpreting this as a supply gap.')
      : signal(1, 'Verify availability in the lowest-coverage cities', lowCities.join(', ') + ' each have ' + percent.format(availabilityRatio) + ' shown open. Compare against partner hours before acting.'),
    missing.length
      ? signal(2, 'Check unrepresented cuisines', missing.join(', ') + ' have no open restaurants in this view. Test for unmet searches before recruiting more partners.')
      : signal(2, 'Look at the thinnest cuisine', fewest ? fewest.label + ' has ' + number(fewest.openDishes) + ' open dishes. Validate demand before widening the menu.' : 'No open menu data in this scope.'),
    signal(3, 'Make special diets easier to find', menus.dishes ? number(menus.diet.jain) + ' of ' + number(menus.dishes) + ' open dishes are Jain-friendly. Compare this supply to zero-result searches; request verified tags first.' : 'No open menu data in this scope.'),
  );
}

function drawReports(reports) {
  const { intents, guardrails, checkout } = reports;
  const review = intents.counts['manual-review'];
  find('test-metrics').replaceChildren(
    metric(intents.counts.pass + '/' + intents.attempted, 'Sample intents verified', review + ' still require manual review'),
    metric(number(intents.constraintViolations), 'Constraint violations', 'Observed in these sample intents only'),
    metric(guardrails.passed + '/' + guardrails.attempted, 'Judge-style MCP checks', 'Local stress suite, not hidden tests'),
    metric(checkout.passed + '/' + checkout.attempted, 'Manual checkout checks', 'Simulated UPI, card and cash'),
  );
  find('test-words').textContent = 'This run verified ' + percent.format(intents.verifiedSuccessRate) + ' of samples; unverified cases are not counted as successes. Results come from synthetic, deterministic tests, not real orders or a live-model load test.';
  find('test-stats').replaceChildren(...[
    ['Mean tool calls', number(intents.meanToolCalls)],
    ['Mean end-to-end', matches(intents.meanEndToEndMs, ' ms')],
    ['Provider spend', intents.measuredProviderUsd === 0 && intents.rulesOnlySamples === intents.attempted ? '$0 (no model)' : 'See report'],
  ].map(([label, value]) => {
    const node = el('div');
    node.append(el('dt', label), el('dd', value));
    return node;
  }));
}

async function init() {
  const status = find('load-status');
  try {
    const response = await fetch('/owner-insights-data.json', { credentials: 'omit' });
    if (!response.ok) throw new Error('Snapshot unavailable');
    const data = await response.json();
    if (data.version !== 1 || !data.cities.length || !data.all) throw new Error('Unsupported snapshot');
    find('city').append(...data.cities.map(x => option(x.city, x.city)));
    find('allergen').append(...data.allergenKeys.map(x => option(x, names[x] || x)));
    if (data.allergenKeys.includes('peanut')) find('allergen').value = 'peanut';
    find('city').addEventListener('change', () => drawScope(data));
    find('allergen').addEventListener('change', () => updateAllergens(data));
    drawScope(data);
    drawReports(data.synthetic);
    find('dashboard').hidden = false;
    status.hidden = true;
  } catch {
    status.textContent = 'The catalogue snapshot is unavailable. Refresh to try again or return to the ordering demo.';
  }
}
init();
