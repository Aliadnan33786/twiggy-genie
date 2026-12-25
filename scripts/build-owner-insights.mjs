import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const root = new URL('../', import.meta.url);
const source = name => {
  const bytes = readFileSync(new URL(name, root));
  return { data: JSON.parse(bytes), sha256: createHash('sha256').update(bytes).digest('hex') };
};
const paths = {
  restaurants: 'data/restaurants.json',
  dishes: 'data/dishes.json',
  intents: 'reports/dec25-local-eval.json',
  guardrails: 'reports/product-regression.json',
  checkout: 'reports/manual-api-regression.json',
};
const inData = Object.fromEntries(Object.entries(paths).map(([key, path]) => [key, source(path)]));
const restaurants = inData.restaurants.data;
const dishes = inData.dishes.data;
const byId = new Map(restaurants.map(r => [r.id, r]));
if (byId.size !== restaurants.length || dishes.some(d => !byId.has(d.restaurant_id))) {
  throw new Error('Catalogue has duplicate restaurant IDs or a dish references an unknown restaurant.');
}
const allergenKeys = [...new Set(dishes.flatMap(d => Array.isArray(d.allergens) ? d.allergens : []))].sort();
const ascending = (a, b) => a.localeCompare(b, 'en');
const median = xs => {
  const sorted = xs.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const i = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[i] : (sorted[i - 1] + sorted[i]) / 2;
};
const diet = (key, row) => {
  if (key === 'jain') return row.veg_type === 'veg' && row.jain_friendly === true;
  if (key === 'veg') return row.veg_type === 'veg';
  return ['veg', 'egg'].includes(row.veg_type);
};
function summarize(rs, ds) {
  const open = new Set(rs.filter(r => r.is_open === true).map(r => r.id));
  const categories = new Map(rs.map(r => [r.cuisine, { label: r.cuisine, restaurants: 0, open: 0, dishes: 0, openDishes: 0 }]));
  for (const r of rs) {
    const c = categories.get(r.cuisine);
    c.restaurants++;
    if (open.has(r.id)) c.open++;
  }
  const openDishes = ds.filter(d => open.has(d.restaurant_id));
  for (const row of ds) {
    const c = categories.get(byId.get(row.restaurant_id).cuisine);
    c.dishes++;
    if (open.has(row.restaurant_id)) c.openDishes++;
  }
  const matrix = scoped => ({
    dishes: scoped.length,
    medianPrice: median(scoped.map(d => d.price)),
    medianPrepMinutes: median(scoped.map(d => d.prep_minutes)),
    diet: Object.fromEntries(['veg', 'jain', 'eggetarian'].map(key => [key, scoped.filter(d => diet(key, d)).length])),
    allergenTagsMissing: scoped.filter(d => !Array.isArray(d.allergens)).length,
    // Match commerce's structured egg rule, and exclude missing arrays from the count.
    noDeclared: Object.fromEntries(allergenKeys.map(key => [key, scoped.filter(d =>
      Array.isArray(d.allergens) && !d.allergens.includes(key) && !(key === 'egg' && d.veg_type === 'egg'),
    ).length])),
  });
  return {
    restaurants: rs.length,
    open: open.size,
    closed: rs.length - open.size,
    cuisines: categories.size,
    openCuisines: [...categories.values()].filter(c => c.open > 0).length,
    menu: matrix(ds),
    openMenu: matrix(openDishes),
    categories: [...categories.values()].sort((a, b) => b.dishes - a.dishes || ascending(a.label, b.label)),
  };
}
const cityNames = [...new Set(restaurants.map(r => r.city))].sort(ascending);
const cities = cityNames.map(city => ({
  city,
  ...summarize(restaurants.filter(r => r.city === city), dishes.filter(d => byId.get(d.restaurant_id).city === city)),
}));
const summary = inData.intents.data.summary;
const guardrail = inData.guardrails.data.judge.summary;
const checkout = inData.checkout.data;
const output = {
  version: 1,
  cities,
  all: summarize(restaurants, dishes),
  allergenKeys,
  synthetic: {
    intents: { attempted: summary.attempted, counts: summary.counts,
      verifiedSuccessRate: summary.verifiedSuccessRate,
      constraintViolations: summary.constraintViolations,
      meanToolCalls: summary.meanToolCalls.average,
      meanEndToEndMs: summary.meanEndToEndMs.average,
      rulesOnlySamples: summary.modeCounts.deterministic,
      measuredProviderUsd: summary.estimatedMeanUsd.average,
    },
    guardrails: { attempted: guardrail.attempted, passed: guardrail.passed, failed: guardrail.failed },
    checkout: { attempted: checkout.passed + checkout.failed, passed: checkout.passed, failed: checkout.failed },
  },
  provenance: Object.fromEntries(Object.entries(paths).map(([key, path]) => [key, { path, sha256: inData[key].sha256 }])),
};
const dest = new URL('public/owner-insights-data.json', root);
const result = JSON.stringify(output, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (readFileSync(dest, 'utf8') !== result) throw new Error('Owner insights are stale. Run node scripts/build-owner-insights.mjs.');
  console.log('Owner insight snapshot matches the input files.');
} else {
  writeFileSync(dest, result);
  console.log('Wrote aggregate owner snapshot: ' + cities.length + ' cities, ' + restaurants.length + ' restaurants, ' + dishes.length + ' dishes.');
}
