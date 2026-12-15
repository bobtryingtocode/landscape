// Repair totals. The new-home figures are the published NAHB averages, not a quote for a real house.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const finance = require('../finance');
const cost = require('../cost-screen');

test('typed repair lines add up, and a blank line is not treated as zero', () => {
  const full = finance.repairTotal([{ label: 'Roof', amount: '10000' }, { label: 'Septic', amount: '$2,500' }]);
  assert.equal(full.total, 12500);
  assert.equal(full.count, 2);
  const blank = finance.repairTotal([{ label: 'Roof', amount: 10000 }, { label: 'Kitchen', amount: '' }]);
  assert.equal(blank.total, null);
  assert.deepEqual(blank.missing, ['Kitchen']);
  assert.equal(finance.repairTotal([]).total, null);
  assert.match(finance.repairTotal([]).note, /Source unavailable/);
});

test('a symbol with no digits stays missing, and zero is a real zero', () => {
  assert.equal(finance.entered('$'), null);
  assert.equal(finance.entered('%'), null);
  assert.equal(finance.entered('   '), null);
  assert.equal(finance.entered('0'), 0);
  assert.equal(finance.entered('2500,50'), 2500.5);
  assert.equal(finance.entered('400,000'), 400000);
  assert.equal(finance.entered('1,234.56'), 1234.56);
  assert.equal(finance.entered('428215.50,'), 428215.5);
  assert.equal(finance.entered('428,215.50,'), 428215.5);
  assert.equal(finance.entered('1.234,'), 1234);
  assert.equal(finance.entered('1.234.567,'), 1234567);
  assert.equal(finance.entered('1.234,56'), 1234.56);
  assert.equal(finance.entered('2500,50.'), 2500.5);
  assert.equal(finance.entered('1.234,56.'), 1234.56);
  assert.equal(finance.repairTotal([{ label: 'Paint', amount: '0' }]).total, 0);
  assert.equal(finance.repairTotal([{ label: 'Paint', amount: '-20' }]).total, null);
});

test('the published new-home table is cited and is not the repair total', () => {
  const ref = finance.NEW_HOME_COSTS;
  assert.equal(ref.total, 428215);
  assert.equal(ref.lines.find(l => l.id === 'exterior').amount, 57510);
  assert.equal(ref.averageSqft, 2647);
  assert.equal(ref.builders, 41);
  assert.equal(ref.reviewed, '2026-12-15');
  assert.ok(ref.sourceUrl.startsWith('https://www.nahb.org/'));
  const parcel = { address: 'Sample home, Hovey Rd', demo: true };
  const result = finance.repairTotal([]);
  const html = cost.page(parcel, { lines: [] }, result, ref);
  assert.match(html, /id="costTotal">—/);
  assert.match(html, /No repair costs\. Source unavailable/);
  assert.match(html, /not a repair quote/);
  assert.match(html, /\$428,215\.00/);
  assert.match(html, /not added to your total/);
  assert.match(html, /No repair figure on this parcel/);
  assert.doesNotMatch(html, /id="costTotal">\$428,215\.00/);
  assert.doesNotMatch(html, /DRAFT_DISCLAIMERS/);
  assert.doesNotMatch(html, /Get a contractor quote before you rely on them/);
});

test('the cost scripts do not mention a protected characteristic', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'finance.js'), 'utf8')
    + fs.readFileSync(path.join(__dirname, '..', 'cost-screen.js'), 'utf8');
  const text = src.replace(/https?:\/\/\S+/g, '');
  assert.doesNotMatch(text, /race|ethnicity|religion|disability|family status|empty nester/i);
});

test('reloading the sample set keeps typed repairs on the same sample address', () => {
  const oldParcels = [{ id: 'old', demo: true, address: 'Sample home, Hovey Rd', town: 'Sample town' }];
  const newParcels = [{ id: 'new', demo: true, address: 'Sample home, Hovey Rd', town: 'Sample town' }];
  const next = finance.carryParcelStore({ old: { lines: [{ label: 'Roof', amount: 10000 }] }, gone: { lines: [] } }, oldParcels, newParcels);
  assert.equal(next.new.lines[0].label, 'Roof');
  assert.equal(next.old, undefined);
  assert.equal(next.gone, undefined);
});

test('the native bundle copies the cost scripts', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'mobile', 'scripts', 'sync-www.mjs'), 'utf8');
  assert.match(src, /finance\.js/);
  assert.match(src, /cost-screen\.js/);
});
