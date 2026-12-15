const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const board = require('../compare-screen');

test('a missing portfolio list does not share the default array', () => {
  const shared = [];
  const first = board.copyHeld(shared, shared);
  first.push('p1');
  assert.deepEqual(shared, []);
  assert.deepEqual(board.copyHeld(shared, shared), []);
  const kept = board.copyHeld(['p2'], shared);
  kept.push('p3');
  assert.deepEqual(board.copyHeld(['p2'], shared), ['p2']);
  assert.deepEqual(board.copyHeld(null, shared), []);
});

test('a stage is only the one the user stored', () => {
  const parcel = { id: 'p1', owner: 'Sample estate (not a real owner)', year_acquired: 1961, how_acquired: 'inherit' };
  assert.equal(board.stageFor(parcel, {}), '');
  assert.equal(board.stageFor(parcel, { p1: 'heir' }), '');
  assert.equal(board.stageFor(parcel, { p1: 'offer' }), 'offer');
  assert.equal(board.stageLabel('offer'), 'Offer');
});

test('a portfolio total stays blank when any figure is missing', () => {
  const parcels = [{ assessed_total: 590000 }, { assessed_total: 0 }, { assessed_total: 120000 }];
  const sum = board.sumKnown(board.assessedAmounts(parcels));
  assert.equal(sum.total, null);
  assert.equal(sum.missing, 1);
  assert.equal(board.assessedAmounts([{ assessed_total: 0, assessed_land: 88000 }])[0], null);
  assert.match(sum.note, /did not fill one in/);
  const complete = board.sumKnown(board.assessedAmounts([{ assessed_total: 100 }, { assessed_total: 50.5 }]));
  assert.equal(complete.total, 150.5);
  const values = board.sumKnown(board.valueAmounts([{ count: 1, likely: 360000 }, { count: 0, likely: null }]));
  assert.equal(values.total, null);
});

test('the boards name an empty pipeline and an empty portfolio', () => {
  const pipeline = board.page('pipeline', { pipeline: [] });
  assert.match(pipeline, /does not assign one/);
  const portfolio = board.page('portfolio', { portfolio: { rows: [], assessed: board.sumKnown([]), value: board.sumKnown([]) } });
  assert.match(portfolio, /does not decide what you hold/);
  const held = board.page('portfolio', {
    portfolio: {
      rows: [{ id: 'a', address: 'Hovey', town: 'Sample town', assessedText: '$590,000.00', valueText: 'No comps. Source unavailable.' }],
      assessed: board.sumKnown([590000]),
      value: board.sumKnown([null]),
    },
  });
  assert.match(held, /not a sale/i);
  assert.match(held, /did not fill one in/);
  assert.doesNotMatch(held, /DRAFT_DISCLAIMERS/);
});

test('the compare scripts do not mention a protected characteristic', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'compare-screen.js'), 'utf8');
  assert.doesNotMatch(src, /race|religion|familial|disability|national origin|ethnicity/i);
  const sync = fs.readFileSync(path.join(__dirname, '..', 'mobile', 'scripts', 'sync-www.mjs'), 'utf8');
  assert.match(sync, /compare-screen\.js/);
});
