// New-build figures are the published NAHB 2024 averages, not a quote for a real house.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const finance = require('../finance');
const screen = require('../build-screen');

test('the 2024 survey totals are the published figures', () => {
  const ref = finance.NEW_HOME_BUILD;
  assert.equal(ref.constructionTotal, 428215);
  assert.equal(ref.salePrice, 665298);
  assert.equal(ref.averageSqft, 2647);
  assert.equal(ref.averageLotSqft, 20907);
  assert.equal(ref.builders, 41);
  assert.equal(ref.perSqftNote, 'about $162 per square foot');
  assert.equal(ref.stages.find(s => s.id === 'framing').amount, 70982);
  assert.equal(ref.stages.find(s => s.id === 'exterior').items.find(i => i.label === 'Roofing').amount, 16732);
  assert.equal(ref.reviewed, '2026-12-15');
  assert.ok(ref.sourceUrl.startsWith('https://www.nahb.org/'));
});

test('this parcel stays blank until a budget is entered, and a blank extra line is not zero', () => {
  assert.equal(finance.buildBudget({}).total, null);
  assert.match(finance.buildBudget({}).note, /No build cost for this parcel/);
  assert.equal(finance.buildBudget({ budget: '$' }).total, null);
  const chosen = finance.buildBudget({ budget: 428215 });
  assert.equal(chosen.total, 428215);
  const open = finance.buildBudget({ budget: 428215, lines: [{ label: 'Well', amount: '' }] });
  assert.equal(open.total, null);
  assert.ok(open.missing.includes('Well'));
  const both = finance.buildBudget({ budget: '428,215', lines: [{ label: 'Well', amount: '8000,50' }] });
  assert.equal(both.total, 436215.5);
  assert.equal(finance.entered('428215.50,'), 428215.5);
  assert.equal(finance.entered('428,215.50,'), 428215.5);
  assert.equal(finance.entered('1.234,'), 1234);
  assert.equal(finance.entered('1.234.567,'), 1234567);
  assert.equal(finance.entered('1.234,56'), 1234.56);
  assert.equal(finance.entered('2500,50.'), 2500.5);
  assert.equal(finance.entered('1.234,56.'), 1234.56);
});

test('the screen cites the survey and does not scale it to this house', () => {
  const parcel = { address: 'Sample home, Hovey Rd', demo: true, sqft: 2650 };
  const result = finance.buildBudget({});
  const html = screen.page(parcel, { budget: null, lines: [] }, result, finance.NEW_HOME_BUILD);
  assert.match(html, /id="buildNational">\$428,215\.00/);
  assert.match(html, /id="buildYours">—/);
  assert.match(html, /Not this parcel/);
  assert.match(html, /does not multiply/);
  assert.match(html, /2,650/);
  assert.match(html, /about \$162 per square foot/);
  assert.doesNotMatch(html, /\$429,300/);
  assert.doesNotMatch(html, /Get a contractor quote before you rely on them/);
  assert.doesNotMatch(html, /DRAFT_DISCLAIMERS/);
});

test('the build scripts do not mention a protected characteristic', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'build-screen.js'), 'utf8');
  assert.doesNotMatch(src, /race|ethnicity|religion|disability|family status|empty nester/i);
});

test('reloading the sample set keeps a typed budget on the same sample address', () => {
  const oldParcels = [{ id: 'old', demo: true, address: 'Sample home, Hovey Rd', town: 'Sample town' }, { id: 'real', demo: false, address: '1 Main', town: 'Town' }];
  const newParcels = [{ id: 'real', demo: false, address: '1 Main', town: 'Town' }, { id: 'new', demo: true, address: 'Sample home, Hovey Rd', town: 'Sample town' }];
  const next = finance.carryParcelStore({ old: { budget: 428215 }, real: { budget: 10 }, gone: { budget: 1 } }, oldParcels, newParcels);
  assert.equal(next.new.budget, 428215);
  assert.equal(next.real.budget, 10);
  assert.equal(next.old, undefined);
  assert.equal(next.gone, undefined);
});

test('the native bundle copies the build script', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'mobile', 'scripts', 'sync-www.mjs'), 'utf8');
  assert.match(src, /build-screen\.js/);
});
