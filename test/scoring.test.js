// Fixture parcels. These are made-up inputs, not records of real properties.
const test = require('node:test');
const assert = require('node:assert/strict');
const score = require('../scoring');

const weights = { price: 25, build: 25, util: 20, access: 20, acres: 10 };

test('a vacant parcel priced at the town per-acre comp scores 88, and a long hold is not a life stage', () => {
  const search = { ppa: 50000, ppsf: 0, ratio: 1, budget: 0, minac: 0, maxac: 0, beds: 0, sqft: 0, musts: [] };
  const parcel = {
    acres: 10, sqft: 0, assessed_total: 100000, zoning: 'res', wetlands: 'none', utilities: 'public',
    road: 'paved', conservation: 'no', listed: false, year_acquired: 1990, how_acquired: 'purchase',
    tax: 'current', price_paid: 40000, absentee: false, town: 'Sample town', owner_mail: 'Other City ST',
  };
  const out = score.score(parcel, search, weights, { year: 2026 });
  assert.equal(out.d.total, 88);
  assert.equal(out.d.sub.price, 65);
  assert.equal(out.d.mv.basis, 'town $/acre comp');
  assert.equal(out.sl.total, 72);
  assert.equal(out.combo, 82);
  assert.ok(out.sl.why.some(w => w.includes('long hold on the public record')));
  assert.equal(out.sl.why.join(' ').match(/life-stage|empty nester|young family/i), null);
});

test('a listed home with no town comp is scored from the assessment, and a listing is already a seller', () => {
  const search = { ppa: 0, ppsf: 0, ratio: 1, budget: 500000, minac: 0, maxac: 0, beds: 4, sqft: 2500, musts: ['paved'] };
  const parcel = {
    listed: true, ask: 400000, sqft: 2000, beds: 3, acres: 0.5, zoning: 'res', wetlands: 'none',
    utilities: 'public', road: 'paved', conservation: 'no', assessed_total: 350000,
  };
  const out = score.score(parcel, search, weights, { year: 2026 });
  assert.equal(out.d.total, 78);
  assert.equal(out.d.sub.price, 41);
  assert.equal(out.d.sub.acres, 25);
  assert.ok(out.d.flags.some(f => f.includes('above market estimate')));
  assert.ok(out.d.flags.some(f => f.includes('Fewer bedrooms')));
  assert.equal(out.d.flags.some(f => f.includes('Must-have missed: paved')), false);
  assert.equal(out.sl.total, 100);
  assert.deepEqual(out.sl.why, ['Already listed for sale']);
  assert.equal(out.combo, 87);
});

test('missing facts stay unknown and pull the score down instead of being filled in', () => {
  const search = { ppa: 0, ppsf: 0, ratio: 1, budget: 0, minac: 0, maxac: 0, beds: 0, sqft: 0, musts: [] };
  const parcel = { acres: 1, sqft: 0, zoning: '', wetlands: '', utilities: '', road: '', conservation: 'no' };
  const out = score.score(parcel, search, weights, { year: 2026 });
  assert.equal(out.d.total, 44);
  assert.equal(out.d.sub.price, 45);
  assert.equal(out.d.mv.basis, 'unknown');
  assert.ok(out.d.flags.some(f => f.startsWith('No market comp')));
  assert.ok(out.d.flags.some(f => f.includes('Zoning unknown')));
  assert.equal(out.sl.total, 32);
  assert.ok(out.sl.why.includes('Acquisition year unknown'));
  assert.ok(out.sl.why.some(w => w.startsWith('Vacant land')));
});

test('user weights change the deal total and do not change the sell score', () => {
  const search = { ppa: 50000, ratio: 1, budget: 0, minac: 0, maxac: 0, beds: 0, sqft: 0, musts: [] };
  const parcel = {
    acres: 10, sqft: 0, assessed_total: 100000, zoning: 'res', wetlands: 'none', utilities: 'public',
    road: 'paved', conservation: 'no', year_acquired: 1990, price_paid: 40000, absentee: false,
  };
  const priceOnly = score.score(parcel, search, { price: 100, build: 0, util: 0, access: 0, acres: 0 }, { year: 2026 });
  assert.equal(priceOnly.d.total, 65);
  assert.equal(priceOnly.sl.total, 72);
});
