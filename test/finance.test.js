// Worked examples for the deal maths. Inputs are fixtures, not records of real properties.
const test = require('node:test');
const assert = require('node:assert/strict');
const finance = require('../finance');

test('a $300,000 loan at 6.5% for 30 years is $1,896.20 a month', () => {
  const out = finance.monthlyPrincipalAndInterest(300000, 6.5, 30);
  assert.equal(out.payment, 1896.2);
  assert.equal(out.totalInterest, 382632);
  assert.equal(out.months, 360);
});

test('cap rate, cash-on-cash, and debt coverage match the worked examples', () => {
  assert.equal(finance.capRate(18000, 240000).percent, 7.5);
  assert.equal(finance.cashOnCash(6000, 60000).percent, 10);
  assert.equal(finance.debtCoverageRatio(18000, 14400).ratio, 1.25);
});

test('a flip and the 70% rule match the worked examples', () => {
  const flip = finance.flipProfit({ arv: 400000, purchase: 250000, repairs: 60000, buyingAndHolding: 15000, sellingCostRate: 0.06 });
  assert.equal(flip.sellingCosts, 24000);
  assert.equal(flip.profit, 51000);
  assert.equal(finance.maxOfferByRule(400000, 60000).offer, 220000);
});

test('a size adjustment adds $50 for each extra square foot', () => {
  const out = finance.adjustComp({ soldPrice: 350000, compSqft: 1800, subjectSqft: 2000, perSqft: 50 });
  assert.equal(out.sizeAdjustment, 10000);
  assert.equal(out.adjusted, 360000);
});

test('zero interest charges no interest, and a cash purchase has no payment', () => {
  const free = finance.monthlyPrincipalAndInterest(360000, 0, 30);
  assert.equal(free.payment, 1000);
  assert.equal(free.totalInterest, 0);
  assert.equal(free.totalPaid, 360000);
  const cash = finance.monthlyPrincipalAndInterest(0, 6.5, 30);
  assert.equal(cash.payment, 0);
  assert.equal(cash.totalInterest, 0);
});

test('zero rent is a zero net, not a made-up income', () => {
  const noi = finance.netOperatingIncome({ rentAnnual: 0, vacancyRate: 0.05, operatingExpenses: 0 });
  assert.equal(noi.amount, 0);
  assert.equal(finance.capRate(0, 240000).percent, 0);
  assert.equal(finance.netOperatingIncome({ rentAnnual: 18000 }), null);
  assert.equal(finance.netOperatingIncome({ rentAnnual: 18000, vacancyRate: 0.05 }), null);
});

test('a missing size says what is missing, and a supplied rate is not blamed', () => {
  const noRate = finance.adjustComp({ soldPrice: 350000, compSqft: 1800, subjectSqft: 2000 });
  assert.equal(noRate.adjusted, 350000);
  assert.match(noRate.formula, /size rate/);
  const noSize = finance.adjustComp({ soldPrice: 350000, perSqft: 50, compSqft: 1800 });
  assert.equal(noSize.adjusted, 350000);
  assert.match(noSize.formula, /square feet/);
  assert.doesNotMatch(noSize.formula, /size rate was not supplied/);
});

test('one comp is the whole range, and no comps leave the value blank', () => {
  const one = finance.valueFromComps([360000]);
  assert.equal(one.count, 1);
  assert.equal(one.low, 360000);
  assert.equal(one.likely, 360000);
  assert.equal(one.high, 360000);
  const none = finance.valueFromComps([]);
  assert.equal(none.count, 0);
  assert.equal(none.likely, null);
  assert.match(none.note, /Source unavailable/);
});

test('a missing input is null, never a silent zero or NaN', () => {
  assert.equal(finance.monthlyPrincipalAndInterest(null, 6.5, 30), null);
  assert.equal(finance.capRate(18000, 0), null);
  assert.equal(finance.cashOnCash(6000, 0), null);
  assert.equal(finance.debtCoverageRatio(18000, 0), null);
  assert.equal(finance.flipProfit({ arv: 400000 }), null);
  assert.equal(finance.adjustComp({}), null);
  const text = JSON.stringify(finance.monthlyPrincipalAndInterest(100000, 5, 15));
  assert.equal(text.includes('NaN'), false);
});

test('the maths module does not mention a protected characteristic', () => {
  const fs = require('fs');
  const src = fs.readFileSync(require('path').join(__dirname, '..', 'finance.js'), 'utf8');
  assert.doesNotMatch(src, /\b(race|ethnicity|religion|family|disability|age|empty nesters?)\b/i);
});
