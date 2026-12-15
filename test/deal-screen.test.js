const test = require('node:test');
const assert = require('node:assert/strict');
const deal = require('../deal-screen');
const finance = require('../finance');

test('the payment screen shows an estimate and does not show the draft legal sentences', () => {
  const result = finance.dealPayment({
    price: 300000, downPercent: 0, years: 30, annualRatePercent: 6.5,
    taxAnnual: null, insuranceMonthly: null, mortgageInsuranceMonthly: null, hoaMonthly: null, floodMonthly: null,
    closingCosts: null, prepaids: null, reserves: null, sellerCredits: null, points: null,
  });
  const html = deal.paymentForm({
    preset: 'conventional', price: 300000, priceSource: 'Listing ask', downPercent: 0, annualRatePercent: 6.5, years: 30,
    taxAnnual: null, assessedTotal: 100000,
  }, result, finance.LOAN_PRESETS);
  assert.match(html, /Estimate/);
  assert.match(html, /\$1,896\.20/);
  assert.match(html, /Cash you need at closing/);
  assert.match(html, /Source unavailable on this record/);
  assert.doesNotMatch(html, /not a loan offer/i);
  assert.doesNotMatch(html, /DRAFT_DISCLAIMERS/);
  assert.doesNotMatch(html, /not an appraisal/i);
});

test('a missing price is named, and a copied assessor total says so', () => {
  const result = finance.dealPayment({ price: null, downPercent: 20, years: 30, annualRatePercent: 6.5 });
  const html = deal.paymentForm({
    preset: 'conventional', price: null, priceSource: '', downPercent: 20, annualRatePercent: 6.5, years: 30, assessedTotal: 120000,
  }, result, finance.LOAN_PRESETS);
  assert.match(html, /purchase price/);
  assert.doesNotMatch(html, /Type an interest rate/);
  const copied = deal.paymentForm({
    preset: 'conventional', price: 120000, priceSource: 'You, copied from the assessor total', downPercent: 20, annualRatePercent: null, years: 30, assessedTotal: 120000,
  }, finance.dealPayment({ price: 120000, downPercent: 20, years: 30 }), finance.LOAN_PRESETS);
  assert.match(copied, /purchase price is the assessed total you copied/);
  const edited = deal.syncDeal({ price: 100, priceSource: 'Listing ask', assessedTotal: 1 }, { listed: true, ask: 250000, assessed_total: 90000 });
  assert.equal(edited.price, 250000);
  assert.equal(edited.assessedTotal, 90000);
  const later = deal.syncDeal({ price: null, priceSource: '', assessedTotal: 1 }, { listed: true, ask: 400000, assessed_total: 1 });
  assert.equal(later.price, 400000);
  assert.equal(later.priceSource, 'Listing ask');
  const changed = deal.paymentForm({
    preset: 'conventional', price: 100000, priceSource: 'You', downPercent: 20, annualRatePercent: null, years: 30, assessedTotal: 120000,
  }, finance.dealPayment({ price: 100000, downPercent: 20, years: 30 }), finance.LOAN_PRESETS);
  assert.match(changed, /id="dealAssessedNote"/);
  assert.doesNotMatch(changed, /purchase price is the assessed total you copied/);
});

test('the native bundle copies the payment scripts', () => {
  const fs = require('fs');
  const src = fs.readFileSync(require('path').join(__dirname, '..', 'mobile', 'scripts', 'sync-www.mjs'), 'utf8');
  assert.match(src, /finance\.js/);
  assert.match(src, /deal-screen\.js/);
});

test('other deal tabs say they are empty', () => {
  const html = deal.otherTab('value');
  assert.match(html, /Not in this version/);
  assert.match(html, /No numbers are filled in/);
});
