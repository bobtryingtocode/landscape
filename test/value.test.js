// Value range fixtures. These are made-up sales, not records of real properties.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const finance = require('../finance');
const value = require('../value-screen');

test('a size adjustment adds $50 for each extra square foot', () => {
  const out = finance.adjustComp({ soldPrice: 350000, compSqft: 1800, subjectSqft: 2000, perSqft: 50 });
  assert.equal(out.sizeAdjustment, 10000);
  assert.equal(out.adjusted, 360000);
});

test('one comp is the whole range, and no comps leave the value blank', () => {
  const one = finance.valueFromComps([360000]);
  assert.equal(one.low, 360000);
  assert.equal(one.likely, 360000);
  assert.equal(one.high, 360000);
  const none = finance.valueFromComps([]);
  assert.equal(none.likely, null);
  assert.match(none.note, /Source unavailable/);
});

test('a typed sale is adjusted, and the parcel roll is not added as a comp', () => {
  const parcel = { sqft: 2000, assessed_total: 590000, price_paid: 310000, year_acquired: 2001 };
  const sheet = { perSqft: '50', comps: [{ label: 'Nearby', soldPrice: '$350,000', sqft: '1,800', soldDate: '2024-06', miles: '0.4' }] };
  const out = finance.valueSheet(parcel, sheet);
  assert.equal(out.rows[0].adjusted, 360000);
  assert.equal(out.range.likely, 360000);
  assert.equal(out.range.count, 1);
  assert.equal(out.rows.some(r => r.soldPrice === 590000 || r.soldPrice === 310000), false);
});

test('a blank sold price and a missing size stay out of a made-up adjustment', () => {
  const out = finance.valueSheet({ sqft: 0 }, { perSqft: 50, comps: [{ soldPrice: '', sqft: 1800 }, { soldPrice: 350000, sqft: 1800 }] });
  assert.equal(out.rows[0].included, false);
  assert.equal(out.rows[1].adjusted, 350000);
  assert.match(out.rows[1].formula, /square feet/);
  assert.equal(out.range.count, 1);
});

test('the screen names a missing comp and does not show the draft legal sentence', () => {
  const parcel = { address: 'Sample home, Hovey Rd', demo: true, assessed_total: 590000, assessed_land: 0, sqft: 2650, price_paid: 310000, year_acquired: 2001 };
  const result = finance.valueSheet(parcel, { comps: [] });
  const html = value.page(parcel, { comps: [] }, result, {});
  assert.match(html, /No comps\. Source unavailable/);
  assert.match(html, /id="valueLikely">—/);
  assert.match(html, /Assessed total \$590,000\.00/);
  assert.match(html, /made up/);
  assert.match(html, /not a comp/);
  assert.match(html, /No Regrid record/);
  assert.doesNotMatch(html, /not an appraisal/);
  assert.doesNotMatch(html, /DRAFT_DISCLAIMERS/);
  assert.equal(html.includes('590000') && html.includes('valueLikely">$590,000.00'), false);
});

test('a Regrid roll is cited, and a town rate is not treated as a sale', () => {
  const parcel = { source: 'regrid', source_name: 'Regrid', source_as_of: '2026-01-02', pulled_at: '2026-12-01', assessed_total: 100000, sqft: 2000 };
  const result = finance.valueSheet(parcel, { comps: [] });
  const html = value.page(parcel, { comps: [] }, result, { townPerSqft: 310 });
  assert.match(html, /Regrid county roll/);
  assert.match(html, /2026-01-02/);
  assert.doesNotMatch(html, /No Regrid record/);
  assert.match(html, /not a sale/);
  assert.match(html, /id="valueLikely">—/);
});

test('the value scripts do not mention a protected characteristic', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'finance.js'), 'utf8')
    + fs.readFileSync(path.join(__dirname, '..', 'value-screen.js'), 'utf8');
  const text = src.replace(/https?:\/\/\S+/g, '');
  assert.doesNotMatch(text, /race|ethnicity|religion|disability|family status|empty nester/i);
});

test('the native bundle copies the value scripts', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'mobile', 'scripts', 'sync-www.mjs'), 'utf8');
  assert.match(src, /finance\.js/);
  assert.match(src, /value-screen\.js/);
});
