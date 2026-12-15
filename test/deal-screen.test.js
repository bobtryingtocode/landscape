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

test('other deal tabs say they are empty', () => {
  const html = deal.otherTab('value');
  assert.match(html, /Not in this version/);
  assert.match(html, /No numbers are filled in/);
});
